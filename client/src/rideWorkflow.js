export const rideId = (r) => String(r?._id || r?.id || r?.bookingId || "");
export const statusOf = (r) => String(r?.status || "").toLowerCase();
export const paymentStatusOf = (r) => String(r?.paymentStatus || r?.payment?.status || "pending").toLowerCase();
export const terminalRide = (r) => ["completed", "cancelled", "expired"].includes(statusOf(r));
export const scheduleTime = (r) => Date.parse(r?.travelDate || r?.scheduledAt || "");
export const isUpcomingScheduled = (r, now = Date.now()) => r?.bookingMode === "schedule" &&
  !terminalRide(r) && !r?.scheduleActivatedAt && Number.isFinite(scheduleTime(r)) &&
  !["driver_arriving","driver_arrived","arrived","started","payment_pending"].includes(statusOf(r));
export const isReservedScheduled = (r, now = Date.now()) => isUpcomingScheduled(r, now) &&
  scheduleTime(r) - now <= 3600000 && ["fare_accepted","driver_arriving","driver_arrived","accepted"].includes(statusOf(r));
export const directPending = (r) => paymentStatusOf(r) !== "paid" &&
  String(r?.payment?.gateway || "").toLowerCase() === "driver_upi";
export const cashReported = (r) => paymentStatusOf(r) !== "paid" && Boolean(r?.cashReportedAt || r?.payment?.cashReportedAt);
export const customerReleased = (r) => Boolean(r?.customerReleased || r?.customerReleasedAt ||
  r?.payment?.customerReleasedAt || r?.rideReleased || r?.cashReportedAt && r?.driverReleased ||
  r?.customerPayLaterAt);
export const driverReleased = (r) => Boolean(r?.rideReleased || r?.driverReleased || r?.driverReleasedUnpaidAt);
export const onRoad = (r) => ["fare_accepted","driver_arriving","driver_arrived","arrived","started"].includes(statusOf(r));
const positiveFare = (...values) => values.map(Number).find(v=>Number.isFinite(v)&&v>0)||0;
// A legacy zero estimate or mirror field must not mask an actual positive final fare.
export const lockedFare = (r) => positiveFare(r?.finalFare,r?.fare?.finalFare);
export function adminFareLabel(r) {
  const final=lockedFare(r);
  const format=v=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(v);
  if(final>0)return format(final);
  if(r?.fareStatus==="fare_accepted"||["fare_accepted","driver_arriving","driver_arrived","started","completed","payment_pending"].includes(statusOf(r)))return "Final fare unavailable";
  const estimate=positiveFare(r?.estimatedFare,r?.fare?.estimatedFare,r?.fare?.totalFare);
  return estimate>0?"Estimated "+format(estimate):"Fare not set";
}
export const adminReceiptLabel=(r)=>paymentStatusOf(r)==="paid"?"Paid":cashReported(r)?"Cash reported · receipt pending":directPending(r)?"Online · receipt pending":"Not confirmed";
export const explicitTestRide=(r)=>r?.isTestRide===true||r?.testMode===true||r?.testModeSnapshot?.enabled===true;
export function dueFare(r) {
  const amt = r?.paymentDueAmount;
  return amt !== null && amt !== undefined && amt !== "" && Number.isFinite(Number(amt)) && Number(amt) >= 0
    ? Number(amt) : Math.max(0,lockedFare(r)-Math.max(0,Number(r?.advancePaidAmount||0)));
}
export function isCashSelected(r) {
  return !directPending(r) && Boolean(r?.cashSelectedAt || r?.payment?.cashSelectedAt ||
    String(r?.paymentChoiceAfterRide || r?.payment?.choiceAfterRide || "").toLowerCase() === "cash");
}
export function canOpenSettlement(r) {
  return ["completed","payment_pending"].includes(statusOf(r)) && paymentStatusOf(r)!=="paid" &&
    r?.fareStatus==="fare_accepted" && lockedFare(r)>0 && dueFare(r)>0;
}
const offset = 330 * 60000;
export function istInput(value) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t+offset).toISOString().slice(0,16) : "";
}
export function isoFromIstInput(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value || "")) return "";
  const t = Date.parse(value+":00+05:30");
  return Number.isFinite(t) && istInput(new Date(t).toISOString())===value ? new Date(t).toISOString() : "";
}
export function isFutureSchedule(value, now = Date.now()) {
  const t = Date.parse(value || "");
  return Number.isFinite(t) && t > now;
}
export function scheduleLabel(r) {
  const t=scheduleTime(r);
  return Number.isFinite(t) ? new Date(t).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"})+" IST":"Scheduled time unavailable";
}
export function scheduleReminderLabel(r, now=Date.now()) {
  const t=scheduleTime(r);
  if (!Number.isFinite(t)) return "";
  if(t<=now)return "Pickup time reached · awaiting activation";
  const ms=t-now;
  return ms<=3600000?"Pickup within 1 hour":ms<=18000000?"Pickup within 5 hours":"Reminders at 5 hours and 1 hour before pickup";
}
