const Booking = require("../models/Booking");
const { freeDriverSeat } = require("../services/driverIndependentReleaseService");
const { emitCustomerEvent, emitDriverEvent } = require("../services/socketEventService");

const idOf = value => String(value?._id || value || "");
const fareOf = booking => Number(Number(booking.finalFare)>0?booking.finalFare:booking.fare?.finalFare??0);
const paid = booking => booking.paymentStatus === "paid";
const pendingOnline = booking => Boolean(booking.razorpayOrderId ||
  ["driver_upi", "razorpay"].includes(booking.payment?.gateway));

function error(res, status, code, message) {
  return res.status(status).json({ success: false, code, message });
}

function payloadOf(booking) {
  return {
    bookingId: idOf(booking._id),
    status: "completed",
    paymentMethod: booking.paymentMethod,
    paymentStatus: booking.paymentStatus || "pending",
    cashReportedAt: booking.cashReportedAt || null,
    rideReleased: true,
    driverReleased: true
  };
}

// This is a customer declaration, not a receipt. No wallet or Paid mutation here.
exports.reportCashPayment = async (req, res, next) => {
  const customerId = idOf(req.user?._id);
  const bookingId = String(req.body?.bookingId || "");
  if (req.user?.role !== "customer" || !customerId) {
    return error(res, 403, "CUSTOMER_ONLY", "Only the booking customer can report cash.");
  }
  if (!/^[a-f0-9]{24}$/i.test(bookingId)) {
    return error(res, 400, "INVALID_BOOKING", "A valid booking ID is required.");
  }

  try {
    const rideQuery = { _id: bookingId, customer: customerId };
    const original = await Booking.findOne(rideQuery);
    if (!original) return error(res, 404, "BOOKING_NOT_FOUND", "Booking not found.");
    if (original.status !== "completed" || !idOf(original.driver)) {
      return error(res, 409, "RIDE_NOT_COMPLETED", "The assigned ride must be completed first.");
    }
    if (paid(original)) {
      await freeDriverSeat(original.driver, original._id);
      return res.json({ success: true, data: payloadOf(original) });
    }
    if (original.cashReportedAt && original.rideReleased) {
      return res.json({ success: true, data: payloadOf(original) });
    }
    if (pendingOnline(original) || original.paymentMethod !== "cash" ||
        original.paymentChoiceAfterRide !== "cash" || !original.cashSelectedAt ||
        !Number.isFinite(fareOf(original)) || fareOf(original) <= 0) {
      return error(res, 409, "CASH_NOT_REPORTABLE", "Select cash for this completed ride first. If you already paid online, don't pay again.");
    }

    const now = new Date();
    const allowed = {
      ...rideQuery,
      driver: original.driver,
      status: "completed",
      paymentStatus: { $ne: "paid" },
      paymentMethod: "cash",
      paymentChoiceAfterRide: "cash",
      cashSelectedAt: { $ne: null },
      "payment.gateway": { $nin: ["driver_upi", "razorpay"] },
      $or: [{ razorpayOrderId: null }, { razorpayOrderId: "" }]
    };
    const reported = original.cashReportedAt ? original : await Booking.findOneAndUpdate(
      { ...allowed, cashReportedAt: null },
      { $set: { cashReportedAt: now } },
      { new: true }
    );
    const current = reported || await Booking.findOne(rideQuery);
    if (!current) return error(res, 404, "BOOKING_NOT_FOUND", "Booking not found.");
    if (paid(current) || (current.cashReportedAt && current.rideReleased)) {
      return res.json({ success: true, data: payloadOf(current) });
    }
    if (!current.cashReportedAt || current.status !== "completed" ||
        idOf(current.driver) !== idOf(original.driver) || pendingOnline(current) ||
        current.paymentMethod !== "cash" || current.paymentChoiceAfterRide !== "cash") {
      return error(res, 409, "PAYMENT_CHANGED", "The payment changed. Refresh the ride and try again.");
    }

    // Guarded by the exact driver and currentRide. Never touches a newer ride.
    await freeDriverSeat(current.driver, current._id);
    const updated = await Booking.findOneAndUpdate(
      { ...allowed, cashReportedAt: { $ne: null }, rideReleased: { $ne: true } },
      { $set: { rideReleased: true } },
      { new: true }
    );
    const result = updated || await Booking.findOne(rideQuery);
    if (!result || (!result.rideReleased && !paid(result))) {
      return error(res, 409, "PAYMENT_CHANGED", "The payment changed. Refresh the ride and try again.");
    }
    const data = payloadOf(result);
    if (updated) {
      // Same persisted outcome is available from status and history if realtime is missed.
      await Promise.allSettled([
        Promise.resolve().then(() => emitCustomerEvent(customerId, "payment:cash-reported", data)),
        Promise.resolve().then(() => emitDriverEvent(idOf(result.driver), "payment:cash-reported", data))
      ]);
    }
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
};
