const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const ID = "111111111111111111111111";
const OWNER = "222222222222222222222222";
const DRIVER = "333333333333333333333333";
let record, sockets, push, pushResult, paidOnClaim;
const matches = (object, query) => Object.entries(query).every(([key, cond]) => {
  if (key === "$or") return cond.some(q => matches(object, q));
  if (key === "$and") return cond.every(q => matches(object, q));
  const val = key.split(".").reduce((o, k) => o?.[k], object);
  if (cond === null) return val == null;
  if (typeof cond !== "object") return val === cond;
  if ("$lt" in cond) return val != null && val < cond.$lt;
  if ("$lte" in cond) return val != null && val <= cond.$lte;
  if ("$nin" in cond) return !cond.$nin.includes(val);
  if ("$ne" in cond) return cond.$ne === null ? val != null : val !== cond.$ne;
  throw new Error(`Unmodeled query: ${key}`);
});
const Booking = {
  async findOne(query) { return matches(record, query) ? structuredClone(record) : null; },
  async findOneAndUpdate(query, pipeline, options) {
    assert.equal(options.new, true);
    if (!matches(record, query)) return null;
    const [{ $set }] = pipeline;
    assert.deepEqual($set.cashReminderCount, { $add: [{ $ifNull: ["$cashReminderCount", 0] }, 1] });
    record.cashReminderCount = (record.cashReminderCount ?? 0) + 1;
    record.cashReminderLastAt = $set.cashReminderLastAt;
    const snapshot = structuredClone(record);
    if (paidOnClaim) record.paymentStatus = "paid";
    return snapshot;
  }
};
const oldLoad = Module._load;
Module._load = function(request, parent, ...rest) {
  if (request === "../models/Booking") return Booking;
  if (request.endsWith("socketEventService")) return { emitDriverEvent(...args) { sockets.push(args); } };
  if (request.endsWith("pushNotificationService")) return {
    async sendPushToUser(...args) { push.push(args); return pushResult; }
  };
  return oldLoad.call(this, request, parent, ...rest);
};
const { remindDriverForCash } = require("../src/controllers/cashReminderController");
Module._load = oldLoad;

function reset(ride = {}) {
  record = {
    _id: ID, customer: OWNER, driver: DRIVER, status: "completed",
    paymentStatus: "pending", paymentMethod: "cash", paymentChoiceAfterRide: "cash",
    cashSelectedAt: new Date(), payment: { status: "pending", gateway: "cash" },
    finalFare: 200, walletSettlementStatus: "not_settled", ...ride
  };
  sockets = [];
  push = [];
  pushResult = { sent: 1 };
  paidOnClaim = false;
}
async function run({ role = "customer", actor = OWNER, bookingId = ID } = {}) {
  const out = { status: 200 };
  const res = {
    status(value) { out.status = value; return this; },
    json(value) { out.body = value; return this; }
  };
  await remindDriverForCash({ user: { _id: actor, role }, body: { bookingId } }, res, e => { throw e; });
  return out;
}

test("only the assigned driver gets the reminder and no financial field changes", async () => {
  reset();
  const r = await run();
  assert.equal(r.status, 200);
  assert.equal(r.body.data.remaining, 2);
  assert.equal(r.body.data.notificationQueued, true);
  assert.ok(r.body.data.nextReminderAt.getTime() - r.body.data.remindedAt.getTime() === 300000);
  assert.equal(sockets.length, 1);
  assert.equal(push.length, 1);
  assert.equal(sockets[0][0], DRIVER);
  assert.equal(sockets[0][1], "payment:cash-reminder");
  assert.equal(push[0][0], DRIVER);
  assert.match(push[0][1].body, /If you received/);
  assert.equal(record.paymentStatus, "pending");
  assert.equal(record.paidAt, undefined);
  assert.equal(record.walletSettlementStatus, "not_settled");
});
test("concurrent requests compete for one slot; limit cannot be bypassed by repeated clicks", async () => {
  reset();
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(x => x.status).sort(), [200, 429]);
  assert.equal(push.length, 1);
  assert.equal(record.cashReminderCount, 1);
});
test("permits retries after five minutes and stops permanently after three", async () => {
  reset();
  assert.equal((await run()).body.data.remaining, 2);
  record.cashReminderLastAt = new Date(Date.now() - 301000);
  assert.equal((await run()).body.data.remaining, 1);
  record.cashReminderLastAt = new Date(Date.now() - 301000);
  const last = await run();
  assert.equal(last.body.data.remaining, 0);
  assert.equal(last.body.data.nextReminderAt, null);
  record.cashReminderLastAt = new Date(Date.now() - 301000);
  const blocked = await run();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.data.nextReminderAt, null);
  assert.equal(push.length, 3);
});
test("refuses other customers, non-customer roles and unrelated or paid rides", async () => {
  reset();
  assert.equal((await run({ role: "driver", actor: DRIVER })).status, 403);
  assert.equal((await run({ actor: DRIVER })).status, 404);
  assert.equal((await run({ bookingId: "invalid" })).status, 400);
  for (const override of [
    { status: "started" }, { paymentStatus: "paid" }, { cashSelectedAt: null },
    { razorpayOrderId: "test-order" }, { payment: { gateway: "driver_upi" } }, { driver: null }
  ]) {
    reset(override);
    assert.equal((await run()).status, 409);
    assert.equal(push.length, 0);
  }
});
test("stops if cash was confirmed concurrently; inactive device is not falsely marked notified", async () => {
  reset();
  paidOnClaim = true;
  assert.equal((await run()).status, 409);
  assert.equal(push.length, 0);
  reset();
  pushResult = { sent: 0, skipped: "no-registered-device" };
  assert.equal((await run()).body.data.notificationQueued, false);
  assert.equal(record.paymentStatus, "pending");
});
