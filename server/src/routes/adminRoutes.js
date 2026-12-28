const express =
  require("express");

const {
  protect
} = require(
  "../middlewares/auth"
);

const {
  loginAdmin,
  getAdminProfile,
  getAdminDashboard,
  getDrivers,
  updateDriver,
  getCustomers,
  updateCustomer,
  getDriverDocument,
  verifyDriverDocument,
  updateDriverLegalName,  // NEW
  setDriverRouteAccount
} = require(
  "../controllers/adminController"
);

const {
  getAdminBookingDetails
} = require(
  "../controllers/adminBookingController"
);

const {
  listWithdrawals,
  updateWithdrawal
} = require(
  "../controllers/adminWithdrawalController"
);

const {
  listDriverTestModes,
  updateDriverTestMode,
  resetDriverTestPlatformFee,
  resetDriverTestHistory
} = require(
  "../controllers/adminDriverTestModeController"
);

const {
  adminLoginLimiter
} = require("../middlewares/rateLimits");

const commissionAdmin = require("../controllers/adminCommissionController");

const router =
  express.Router();

/*
|--------------------------------------------------------------------------
| Public Admin Login
|--------------------------------------------------------------------------
*/

router.post(
  "/login",
  adminLoginLimiter,
  loginAdmin
);

/*
|--------------------------------------------------------------------------
| Protect Remaining Admin Routes
|--------------------------------------------------------------------------
*/

router.use(protect);
const trialHistory = require("../controllers/trialHistoryArchiveController");
router.get("/trial-history/preview", trialHistory.preview);
router.get("/trial-history/batches", trialHistory.listBatches);
router.post("/trial-history/archive", trialHistory.archive);
router.post("/trial-history/batches/:batchId/restore", trialHistory.restore);
const appReleases = require("../controllers/appReleaseController");
router.get("/app-releases", appReleases.listReleases);
router.put("/app-releases/:appRole", appReleases.saveRelease);
router.post("/app-releases/:appRole/notify", appReleases.notifyRelease);

router.get("/drivers/:driverId/payout-methods/:methodId/qr",require("../controllers/driverQrUploadController").reviewDriverQr);
router.get("/drivers/:driverId/payout-methods",require("../controllers/verifiedRideMediaController").listPayouts);
router.patch("/drivers/:driverId/payout-methods/:methodId/verify",require("../controllers/verifiedRideMediaController").verifyPayout);
router.get("/commission", commissionAdmin.getCommissionSettings);
router.put("/commission", commissionAdmin.saveCommissionSettings);
router.post("/commission/preview", commissionAdmin.previewCommission);
router.get("/commission/history", commissionAdmin.getCommissionHistory); // V93

/*
|--------------------------------------------------------------------------
| Admin Profile
|--------------------------------------------------------------------------
*/

router.get(
  "/me",
  getAdminProfile
);

/*
|--------------------------------------------------------------------------
| Admin Dashboard
|--------------------------------------------------------------------------
*/

router.get(
  "/dashboard",
  getAdminDashboard
);

/*
|--------------------------------------------------------------------------
| Wallet Withdrawal Management
|--------------------------------------------------------------------------
*/

router.get(
  "/withdrawals",
  listWithdrawals
);

router.patch(
  "/withdrawals/:id/:action",
  updateWithdrawal
);

/*
|--------------------------------------------------------------------------
| Driver Test Mode Management
|--------------------------------------------------------------------------
*/

router.get(
  "/driver-test-modes",
  listDriverTestModes
);

router.patch(
  "/drivers/:driverId/test-mode",
  updateDriverTestMode
);

router.post(
  "/drivers/:driverId/test-mode/reset-platform-fee",
  resetDriverTestPlatformFee
);

router.post(
  "/drivers/:driverId/test-mode/reset-history",
  resetDriverTestHistory
);

/*
|--------------------------------------------------------------------------
| Razorpay Route Linked Account Mapping
|--------------------------------------------------------------------------
*/

router.patch(
  "/drivers/:driverId/route-account",
  setDriverRouteAccount
);

/*
|--------------------------------------------------------------------------
| Driver Management
|--------------------------------------------------------------------------
*/

router.get(
  "/drivers",
  getDrivers
);

/*
|--------------------------------------------------------------------------
| Full Booking Details
|--------------------------------------------------------------------------
|
| GET /api/v2/admin/bookings/:bookingId
|
|--------------------------------------------------------------------------
*/

router.get(
  "/bookings/:bookingId",
  getAdminBookingDetails
);

/*
|--------------------------------------------------------------------------
| Send Driver Warning
|--------------------------------------------------------------------------
*/

router.patch(
  "/drivers/:id/warning",

  (
    req,
    res,
    next
  ) => {
    req.params.action =
      "warn";

    return updateDriver(
      req,
      res,
      next
    );
  }
);

/*
|--------------------------------------------------------------------------
| Reject Driver Unblock Request
|--------------------------------------------------------------------------
*/

router.patch(
  "/drivers/:id/unblock-request/reject",

  (
    req,
    res,
    next
  ) => {
    req.params.action =
      "reject-unblock-request";

    return updateDriver(
      req,
      res,
      next
    );
  }
);

/*
|--------------------------------------------------------------------------
| Driver Document File — Admin View
|--------------------------------------------------------------------------
| GET /api/v2/admin/drivers/:driverId/documents/:documentId/file
*/

router.get(
  "/drivers/:driverId/documents/:documentId/file",
  getDriverDocument
);

/*
|--------------------------------------------------------------------------
| Driver Document Verify / Reject
|--------------------------------------------------------------------------
| PATCH /api/v2/admin/drivers/:driverId/documents/:documentId/verify
| PATCH /api/v2/admin/drivers/:driverId/documents/:documentId/reject
*/

router.patch(
  "/drivers/:driverId/documents/:documentId/verify",
  (req, res, next) => { req.params.action = "verify"; verifyDriverDocument(req, res, next); }
);

router.patch(
  "/drivers/:driverId/documents/:documentId/reject",
  (req, res, next) => { req.params.action = "reject"; verifyDriverDocument(req, res, next); }
);

/*
|--------------------------------------------------------------------------
| Driver Generic Action
|--------------------------------------------------------------------------
|
| approve
| reject
| block
| unblock
| suspend
|
|--------------------------------------------------------------------------
*/

/*
|--------------------------------------------------------------------------
| NEW: Driver Legal Name — Admin Update & Lock
| Must be BEFORE /:id/:action to avoid conflict
|--------------------------------------------------------------------------
| PATCH /api/v2/admin/drivers/:driverId/legal-name
*/

router.patch(
  "/drivers/:driverId/legal-name",
  updateDriverLegalName
);

router.patch(
  "/drivers/:id/:action",
  updateDriver
);

/*
|--------------------------------------------------------------------------
| Customer Management
|--------------------------------------------------------------------------
*/

router.get(
  "/customers",
  getCustomers
);

router.patch(
  "/customers/:id/:action",
  updateCustomer
);

/*
|--------------------------------------------------------------------------
| ADD-ONLY V92: Admin Control Center
| Complaints (driver profile ke saath), warnings, account deletion requests,
| poori customer/driver list + CSV export, block/unblock, admin delete.
|--------------------------------------------------------------------------
*/
const adminControlCenter =
  require("../controllers/adminControlCenterController");

router.get("/control/summary", adminControlCenter.getSummary);
router.get("/control/users/export", adminControlCenter.exportUsers);
router.get("/control/users", adminControlCenter.listUsers);
router.get("/control/users/:id/overview", adminControlCenter.getUserOverview);
router.patch("/control/users/:id/block", adminControlCenter.blockUser);
router.patch("/control/users/:id/unblock", adminControlCenter.unblockUser);
router.post("/control/users/:id/warn", adminControlCenter.warnUser);
router.post("/control/users/:id/delete", adminControlCenter.adminDeleteUser);
router.get("/control/complaints", adminControlCenter.listComplaints);
router.patch("/control/complaints/:id", adminControlCenter.updateComplaint);
router.post("/control/complaints/:id/warn", adminControlCenter.warnFromComplaint);
router.get("/control/deletion-requests", adminControlCenter.listDeletionRequests);
router.patch("/control/deletion-requests/:id/approve", adminControlCenter.approveDeletion);
router.patch("/control/deletion-requests/:id/reject", adminControlCenter.rejectDeletion);

module.exports =
  router;
