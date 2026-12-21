const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const rideId = "111111111111111111111111";
const owner = "222222222222222222222222";
const driverId = "333333333333333333333333";
const nextRideId = "444444444444444444444444";
let ride, driver, events, failRelease;
const clone = value => value ? structuredClone(value) : null;

function matches(row, criteria) {
  return Object.entries(criteria).every(([key, condition]) => {
    if (key === "$or") return condition.some(query => matches(row, query));
    const value = key.split(".").reduce((v, k) => v?.[k], row);
    if (condition === null) return value == null;
    if (Object.hasOwn(Object(condition), "$nin")) return !condition.$nin.includes(value);
    if (Object.hasOwn(Object(condition), "$ne")) {
      return condition.$ne === null ? value != null : value !== condition.$ne;
    }
    return value === condition;
  });
}

const Booking = {
  async findOne(query) {
    return matches(ride, query) ? clone(ride) : null;
  },
  async findOneAndUpdate(query, { $set }) {
    if (!matches(ride, query)) return null;
    Object.assign(ride, $set);
    return clone(ride);
  }
};
const User = {
  async updateOne(query, { $set }) {
    if (failRelease) throw Error("simulated driver database interruption");
    if (!matches(driver, query)) return { modifiedCount: 0 };
    Object.assign(driver, $set);
    return { modifiedCount: 1 };
  }
};
const socket = {
  emitCustomerEvent(id, event, data) { events.push({ id, event, data }); },
  emitDriverEvent(id, event, data) { events.push({ id, event, data }); }
};

const load = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === "../models/Booking") return Booking;
  if (request === "../models/User") return User;
  if (request.endsWith("socketEventService")) return socket;
  if (request.endsWith("distributedDriverAvailabilityService")) return {};
  if (request.endsWith("pushNotificationService") || request.endsWith("walletService")) {
    return new Proxy({}, { get() { throw Error("cash report attempted financial settlement or push"); } });
  }
  return load.call(this, request, parent, ...rest);
};
const { reportCashPayment } = require("../src/controllers/cashReportController");
Module._load = load;

function reset(overrides = {}, driverOverrides = {}) {
  ride = {
    _id: rideId, customer: owner, driver: driverId, status: "completed",
    paymentMethod: "cash", paymentChoiceAfterRide: "cash", paymentStatus: "pending",
    cashSelectedAt: new Date(), payment: { gateway: "cash", status: "pending" },
    finalFare: 200, walletSettlementStatus: "not_settled", ...overrides
  };
  driver = {
    _id: driverId, role: "driver", isOnline: true, isAvailable: false,
    currentRide: rideId, ...driverOverrides
  };
  events = [];
  failRelease = false;
}
async function post(user = { _id: owner, role: "customer" }, bookingId = rideId) {
  const result = { status: 200 };
  const res = {
    status(value) { result.status = value; return this; },
    json(data) { result.body = data; return this; }
  };
  await reportCashPayment({ user, body: { bookingId } }, res, err => { result.err = err; });
  return result;
}

test("completed cash report releases both UI roles and frees online driver without collecting money", async () => {
  reset();
  const result = await post();
  assert.equal(result.status, 200);
  assert.equal(result.body.data.rideReleased, true);
  assert.ok(result.body.data.cashReportedAt instanceof Date);
  assert.equal(ride.paymentStatus, "pending");
  assert.equal(ride.payment.status, "pending");
  assert.equal(ride.paidAt, undefined);
  assert.equal(ride.walletSettlementStatus, "not_settled");
  assert.equal(driver.currentRide, null);
  assert.equal(driver.isAvailable, true);
  assert.deepEqual(events.map(e => e.id).sort(), [owner, driverId]);
  assert.ok(events.every(e => e.event === "payment:cash-reported" && e.data.paymentStatus === "pending"));
});
test("retries use the original report and do not notify twice", async () => {
  reset();
  const first = await post();
  const second = await post();
  assert.deepEqual(second.body, first.body);
  assert.equal(events.length, 2);
});
test("offline driver stays offline; reporting an old ride does not alter a next ride", async () => {
  reset({}, { isOnline: false });
  await post();
  assert.equal(driver.isOnline, false);
  assert.equal(driver.isAvailable, false);
  assert.equal(driver.currentRide, null);
  reset({}, { currentRide: nextRideId });
  assert.equal((await post()).body.data.rideReleased, true);
  assert.equal(driver.currentRide, nextRideId);
  assert.equal(driver.isAvailable, false);
});
test("other roles, other customers, invalid IDs and uncompleted rides are refused", async () => {
  reset();
  assert.equal((await post({ _id: driverId, role: "driver" })).status, 403);
  assert.equal((await post({ _id: driverId, role: "customer" })).status, 404);
  assert.equal((await post(undefined, "not-a-booking")).status, 400);
  reset({ status: "started" });
  assert.equal((await post()).status, 409);
  assert.equal(driver.currentRide, rideId);
  assert.equal(ride.cashReportedAt, undefined);
});
test("open online payment, direct UPI, and an unselected cash option cannot be reported", async () => {
  for (const overrides of [
    { razorpayOrderId: "order_test" },
    { payment: { gateway: "driver_upi" } },
    { paymentMethod: "online" },
    { cashSelectedAt: null }
  ]) {
    reset(overrides);
    assert.equal((await post()).status, 409);
    assert.equal(ride.cashReportedAt, undefined);
    assert.equal(driver.currentRide, rideId);
  }
});
test("an already paid ride is never downgraded or paid again", async () => {
  reset({ paymentStatus: "paid", payment: { gateway: "cash", status: "paid" } });
  const result = await post();
  assert.equal(result.body.data.paymentStatus, "paid");
  assert.equal(ride.cashReportedAt, undefined);
  assert.equal(events.length, 0);
});
test("transient driver release failure retries and does not falsely report ride released", async () => {
  reset();
  failRelease = true;
  const failed = await post();
  assert.match(failed.err.message, /interruption/);
  assert.ok(ride.cashReportedAt);
  assert.notEqual(ride.rideReleased, true);
  assert.equal(events.length, 0);
  failRelease = false;
  assert.equal((await post()).body.data.rideReleased, true);
  assert.equal(events.length, 2);
});
