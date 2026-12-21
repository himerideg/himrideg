const Booking = require("../models/Booking");
const { emitDriverEvent } = require("../services/socketEventService");
const { sendPushToUser } = require("../services/pushNotificationService");

const CASH_REMINDER_MAX = 3;
const CASH_REMINDER_INTERVAL_MS = 5 * 60 * 1000;
const idOf = value => String(value?._id || value || "");
const fareOf = booking => Number(booking.finalFare ?? booking.fare?.finalFare ?? 0);
const disallowedGateways = ["driver_upi", "razorpay"];

function eligible(booking) {
  const fare = fareOf(booking);
  return booking.status === "completed" && Boolean(idOf(booking.driver)) &&
    booking.paymentStatus === "pending" && booking.paymentMethod === "cash" &&
    booking.paymentChoiceAfterRide === "cash" && Boolean(booking.cashSelectedAt) &&
    !booking.razorpayOrderId && !disallowedGateways.includes(booking.payment?.gateway) &&
    Number.isFinite(fare) && fare > 0;
}

function fail(res, status, code, message, data) {
  return res.status(status).json({ success: false, code, message, ...(data ? { data } : {}) });
}

function cooldown(booking) {
  const remaining = Math.max(0, CASH_REMINDER_MAX - Number(booking.cashReminderCount || 0));
  return {
    remaining,
    nextReminderAt: remaining && booking.cashReminderLastAt
      ? new Date(new Date(booking.cashReminderLastAt).getTime() + CASH_REMINDER_INTERVAL_MS)
      : null
  };
}

exports.remindDriverForCash = async (req, res, next) => {
  const customerId = idOf(req.user?._id);
  const bookingId = String(req.body?.bookingId || "");
  if (req.user?.role !== "customer" || !customerId) {
    return fail(res, 403, "CUSTOMER_ONLY", "Only the booking customer can request a reminder.");
  }
  if (!/^[a-f0-9]{24}$/i.test(bookingId)) {
    return fail(res, 400, "INVALID_BOOKING", "A valid booking ID is required.");
  }

  try {
    const ownerQuery = { _id: bookingId, customer: customerId };
    const booking = await Booking.findOne(ownerQuery);
    if (!booking) return fail(res, 404, "BOOKING_NOT_FOUND", "Booking not found.");
    if (!eligible(booking)) {
      return fail(res, 409, "CASH_REMINDER_UNAVAILABLE", "A reminder is available only for a completed ride with cash confirmation pending.");
    }
    const now = new Date();
    const driverId = idOf(booking.driver);
    const criteria = {
      ...ownerQuery,
      driver: booking.driver,
      status: "completed",
      paymentStatus: "pending",
      paymentMethod: "cash",
      paymentChoiceAfterRide: "cash",
      cashSelectedAt: { $ne: null },
      "payment.gateway": { $nin: disallowedGateways },
      $and: [
        { $or: [{ razorpayOrderId: null }, { razorpayOrderId: "" }] },
        { $or: [{ cashReminderCount: null }, { cashReminderCount: { $lt: CASH_REMINDER_MAX } }] },
        { $or: [{ cashReminderLastAt: null }, { cashReminderLastAt: { $lte: new Date(now.getTime() - CASH_REMINDER_INTERVAL_MS) } }] }
      ]
    };
    const claimed = await Booking.findOneAndUpdate(
      criteria,
      [{ $set: {
        cashReminderCount: { $add: [{ $ifNull: ["$cashReminderCount", 0] }, 1] },
        cashReminderLastAt: now
      } }],
      { new: true }
    );
    const current = await Booking.findOne(ownerQuery);
    if (!current || !eligible(current) || idOf(current.driver) !== driverId) {
      return fail(res, 409, "CASH_REMINDER_UNAVAILABLE", "This ride no longer needs a cash reminder. Refresh its status.");
    }
    if (!claimed) {
      return fail(res, 429, "CASH_REMINDER_LIMIT", "Please wait before reminding again. Each ride allows up to 3 reminders.", cooldown(current));
    }

    const data = {
      bookingId: idOf(current._id),
      amount: fareOf(current),
      paymentMethod: "cash",
      paymentStatus: "pending",
      remindedAt: claimed.cashReminderLastAt,
      ...cooldown(claimed)
    };

    const outcomes = await Promise.allSettled([
      Promise.resolve().then(() => emitDriverEvent(driverId, "payment:cash-reminder", data)),
      Promise.resolve().then(() => sendPushToUser(driverId, {
        title: "Cash receipt reminder",
        body: `If you received ₹${data.amount} in cash, confirm it from Ride History. Otherwise leave it unconfirmed.`,
        data: { type: "cash_receipt_reminder", soundEvent: "system_update", role: "driver", bookingId: data.bookingId }
      }))
    ]);
    const push = outcomes[1];
    return res.json({
      success: true,
      data: { ...data, notificationQueued: push.status === "fulfilled" && Number(push.value?.sent || 0) > 0 }
    });
  } catch (err) {
    return next(err);
  }
};
