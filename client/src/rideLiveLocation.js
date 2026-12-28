// Active-ride GPS must be measured, fresh and sufficiently precise. A browser's
// network estimate (especially on a laptop) must not replace a driver's phone.
export const MAX_RIDE_ACCURACY_M = 100;
export const MAX_RIDE_FIX_AGE_MS = 60000;

const numeric = (value) =>
  value === null || value === undefined || value === "" ? NaN : Number(value);
const radians = (value) => value * Math.PI / 180;

export function normalizeRideFix(value, now = Date.now()) {
  if (!value) return null;
  const source = value.coords || value;
  const geo = source.geo || source.geometry ||
    (source.type === "Point" ? source : null);
  const latitude = numeric(source.latitude ?? source.lat ?? geo?.coordinates?.[1]);
  const longitude = numeric(source.longitude ?? source.lng ?? source.lon ?? geo?.coordinates?.[0]);
  const accuracy = numeric(source.accuracy);
  const rawTime = value.timestamp ?? source.updatedAt ?? value.updatedAt;
  const timestamp = typeof rawTime === "number" ? rawTime : Date.parse(rawTime);
  if (![latitude, longitude, accuracy, timestamp].every(Number.isFinite) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180 ||
    accuracy <= 0 || accuracy > MAX_RIDE_ACCURACY_M ||
    timestamp > now + 5000 || now - timestamp > MAX_RIDE_FIX_AGE_MS) return null;
  const heading = numeric(source.heading);
  const speed = numeric(source.speed);
  return {
    latitude, longitude, accuracy, timestamp,
    heading: Number.isFinite(heading) && heading >= 0 ? heading % 360 : null,
    speed: Number.isFinite(speed) && speed >= 0 ? speed : null,
  };
}

export function rideFixDistanceM(a, b) {
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) *
    Math.sin(dLng / 2) ** 2;
  return 6371008.8 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function compatibleRideFixes(a, b) {
  // Be generous about normal GPS error and road speeds; reject impossible
  // cross-device jumps rather than reject a valid genuinely distant driver.
  const elapsedSeconds = Math.abs(a.timestamp - b.timestamp) / 1000;
  return rideFixDistanceM(a, b) <= Math.max(
    300, elapsedSeconds * 70 + a.accuracy + b.accuracy
  );
}

export function keepTrustedRideFix(previous, incoming, now = Date.now()) {
  const old = normalizeRideFix(previous, now);
  const next = normalizeRideFix(incoming, now);
  if (!next) return old;
  if (!old) return next;
  if (next.timestamp <= old.timestamp || !compatibleRideFixes(old, next)) return old;
  return next;
}

export function chooseRideFix(local, remote, now = Date.now()) {
  const browser = normalizeRideFix(local, now);
  const assigned = normalizeRideFix(remote, now);
  if (!browser) return assigned;
  if (!assigned) return browser;
  // Remote belongs to the assigned ride (e.g. phone). Don't let a conflicting
  // browser location take over the route or be uploaded over it.
  if (!compatibleRideFixes(browser, assigned)) return assigned;
  return browser.timestamp > assigned.timestamp ? browser : assigned;
}

export function rideLocationEvent(payload, bookingId, now = Date.now()) {
  const id = String(payload?.bookingId || payload?.data?.bookingId || "");
  if (!bookingId || id !== String(bookingId)) return null;
  const location = payload?.data?.location || payload?.location || payload?.driverLocation;
  if (!location) return null;
  return normalizeRideFix({
    ...location,
    updatedAt: location.updatedAt || payload.timestamp || payload?.data?.timestamp,
  }, now);
}
