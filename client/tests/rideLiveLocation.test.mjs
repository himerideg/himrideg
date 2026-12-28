import test from "node:test";
import assert from "node:assert/strict";
import { chooseRideFix, keepTrustedRideFix, normalizeRideFix,
  rideLocationEvent, rideFixDistanceM } from "../src/rideLiveLocation.js";

const now = Date.parse("2026-12-28T06:00:00Z");
const phone = {
  latitude: 32.1102, longitude: 76.572, accuracy: 18, heading: 90,
  speed: 5, updatedAt: new Date(now - 2000).toISOString()
};
const laptop = {
  coords: { latitude: 31.023043, longitude: 77.191025, accuracy: 212 },
  timestamp: now
};

test("weak laptop network geolocation cannot replace fresh assigned phone fix", () => {
  assert.equal(normalizeRideFix(laptop, now), null);
  assert.deepEqual(chooseRideFix(laptop, phone, now), normalizeRideFix(phone, now));
  assert.ok(rideFixDistanceM(laptop.coords, phone) > 100000);
});
test("stale, missing, zero or out-of-range accuracy is not live GPS", () => {
  assert.equal(normalizeRideFix({...phone, updatedAt:new Date(now-61000).toISOString()},now),null);
  for(const accuracy of [undefined,null,0,101]) {
    assert.equal(normalizeRideFix({...phone,accuracy},now),null);
  }
  assert.equal(normalizeRideFix({...phone, latitude:null},now),null);
});
test("a genuinely distant accurate location is allowed when no trusted conflicting fix exists", () => {
  const precise = {...laptop, coords:{...laptop.coords,accuracy:18}};
  assert.equal(chooseRideFix(precise,null,now).latitude,laptop.coords.latitude);
  assert.equal(chooseRideFix(precise,phone,now).latitude,phone.latitude);
});
test("recent fix cannot tele-jump to a distant place, but expiry allows reacquisition", () => {
  const precise = {...laptop,coords:{...laptop.coords,accuracy:18}};
  assert.equal(keepTrustedRideFix(phone,precise,now).latitude,phone.latitude);
  assert.equal(keepTrustedRideFix({...phone,updatedAt:new Date(now-65000).toISOString()},precise,now).latitude,laptop.coords.latitude);
});
test("plausible road movement uses the newer point; old socket events cannot roll it back", () => {
  const next = {...phone, latitude:32.11035, updatedAt:new Date(now).toISOString()};
  assert.equal(keepTrustedRideFix(phone,next,now).latitude,next.latitude);
  assert.equal(keepTrustedRideFix(next,phone,now).latitude,next.latitude);
  assert.equal(chooseRideFix(next,phone,now).latitude,next.latitude);
});
test("socket events are isolated to the matching assigned booking and parse GeoJSON", () => {
  const point = { type:"Point",coordinates:[76.572,32.1102],accuracy:18 };
  const payload = { bookingId:"ride-a",location:point,timestamp:new Date(now).toISOString() };
  assert.equal(rideLocationEvent(payload,"ride-b",now),null);
  assert.equal(rideLocationEvent(payload,"ride-a",now).longitude,76.572);
  assert.equal(rideLocationEvent({data:{bookingId:"ride-a",location:phone}},"ride-a",now).latitude,phone.latitude);
});
