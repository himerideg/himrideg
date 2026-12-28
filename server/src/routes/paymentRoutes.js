const express = require("express");
const router = express.Router();

const {
  createPaymentOrder,
  verifyPayment,
  markPaymentFailed,
  selectCashPayment,
  getPaymentStatus,
  confirmCashPayment,
  confirmOnlinePaymentReceipt,
  rejectLegacyAdvancePayment,
  getPaymentReceipt,
  // ADD-ONLY V91
  driverCloseRide,
  customerPayLater
} = require("../controllers/paymentController");

const {
  getDirectDriverPaymentDetails,
  claimDirectDriverPayment,
  requestDirectDriverPayment,
  confirmDirectDriverPayment,
  confirmDirectDriverCash,
  getDirectPaymentHistory
} = require("../controllers/directDriverPaymentController");

const {
  selectPaymentPlan,
  selectPaymentMethod,
  retrySettlement
} = require("../controllers/launchPaymentController");

const { protect } = require("../middlewares/auth");

const {
  paymentLimiter
} = require(
  "../middlewares/rateLimits"
);

router.use(protect);

/*
|--------------------------------------------------------------------------
| Payment Capacity Guard — ADD-ONLY
|--------------------------------------------------------------------------
| Existing controllers/webhooks unchanged. Authenticated POST bursts only.
*/

router.use(
  (req, res, next) => {
    if (req.method !== "POST") {
      return next();
    }

    return paymentLimiter(
      req,
      res,
      next
    );
  }
);

/*
|--------------------------------------------------------------------------
| Create Razorpay Order
| POST /api/v2/payments/create-order
|--------------------------------------------------------------------------
*/
router.post("/create-order", createPaymentOrder);

/*
|--------------------------------------------------------------------------
| Verify Razorpay Payment
| POST /api/v2/payments/verify
|--------------------------------------------------------------------------
*/
router.post("/verify", verifyPayment);

/* ADD-ONLY: fare-lock payment plan compatibility */
router.post("/select-plan", (req,res)=>res.status(409).json({success:false,code:"DIRECT_DRIVER_PAYMENT_REQUIRED",message:"Choose payment after ride completion. Advance payment is disabled."}));
router.post("/select-method", (req,res)=>{
 if(req.body?.method==="cash")return selectCashPayment(req,res);
 if(req.body?.method==="online")return requestDirectDriverPayment({...req,params:{...req.params,bookingId:req.body.bookingId}},res);
 return res.status(400).json({success:false,code:"PAYMENT_METHOD_REQUIRED",message:"Choose cash or online."});
});

/* Payment failure audit */
router.post("/failed", markPaymentFailed);

/* Customer selects cash; driver will confirm after receiving cash */
router.post("/cash-select", selectCashPayment);
const { reportCashPayment } = require("../controllers/cashReportController");
router.post("/cash-report", reportCashPayment);
const { remindDriverForCash } = require("../controllers/cashReminderController");
router.post("/cash-reminder", remindDriverForCash);

/*
|--------------------------------------------------------------------------
| Cash Payment Confirm
| POST /api/v2/payments/cash-confirm
|--------------------------------------------------------------------------
*/
router.post("/cash-confirm", confirmCashPayment);

/*
|--------------------------------------------------------------------------
| ADD-ONLY V91: Driver independent ride close
| POST /api/v2/payments/driver-close-ride
|--------------------------------------------------------------------------
| Driver customer ke payment action par depend nahi karta.
*/
router.post("/driver-close-ride", driverCloseRide);

/* ADD-ONLY V91: customer pay later — customer bhi independent */
router.post("/customer-pay-later", customerPayLater);

/*
|--------------------------------------------------------------------------
| ADD-ONLY V113: Driver Confirm Payment (Online / Offline) + customer report
| POST /api/v2/payments/driver-confirm-payment   { bookingId, mode }
| POST /api/v2/payments/customer-report-not-paid { bookingId, note }
|--------------------------------------------------------------------------
*/
const v113DriverPaymentConfirm = require("../controllers/v113DriverPaymentConfirmController");
router.post("/driver-confirm-payment", v113DriverPaymentConfirm.driverConfirmPayment);
router.post("/customer-report-not-paid", v113DriverPaymentConfirm.customerReportNotPaid);

/*
|--------------------------------------------------------------------------
| Temporary Direct-to-Driver UPI — RazorpayX pending
|--------------------------------------------------------------------------
| Fare goes to driver's own saved UPI. Customer claim alone never marks the
| ride paid; assigned driver must verify money in their account and confirm.
| Financial settlement is intentionally cash-like so the distance-based
| HimRideG fee is recorded as due/paid (0-15 km = 8%, above 15 km = 5%).
| No bank credentials are exposed to the customer.
*/
router.get("/direct-driver/history", getDirectPaymentHistory);
router.get("/:bookingId/direct-driver", getDirectDriverPaymentDetails);
router.post("/:bookingId/direct-driver/intent", requestDirectDriverPayment);
router.post("/:bookingId/direct-driver/claim", claimDirectDriverPayment);
router.post("/:bookingId/direct-driver/confirm", confirmDirectDriverPayment);
router.post("/:bookingId/direct-driver/confirm-cash", confirmDirectDriverCash);

/* Legacy web/app compatibility: online verification is already authoritative. */
router.post("/receive-confirm", confirmOnlinePaymentReceipt);

/* Legacy advance calls return a clear launch-safe response instead of 404. */
router.post("/advance/request", rejectLegacyAdvancePayment);
router.post("/advance/pay-later", rejectLegacyAdvancePayment);

/* Admin retry for legacy Route settlement; instant wallet settlement remains separate. */
router.post("/:bookingId/retry-settlement", retrySettlement);

/*
|--------------------------------------------------------------------------
| Get Payment Status
| GET /api/v2/payments/:bookingId/status
|--------------------------------------------------------------------------
*/
router.get("/:bookingId/status", getPaymentStatus);

/* Legacy client compatibility for older /payments/status/:bookingId callers. */
router.get("/status/:bookingId", getPaymentStatus);

/*
|--------------------------------------------------------------------------
| Get Payment Receipt
| GET /api/v2/payments/:bookingId/receipt
|--------------------------------------------------------------------------
*/
router.get("/:bookingId/receipt", getPaymentReceipt);

module.exports = router;
