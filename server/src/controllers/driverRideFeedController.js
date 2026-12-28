const mongoose = require("mongoose");
const lifecycle=require("../utils/rideLifecyclePolicy");

const Booking = require(
  "../models/Booking"
);

const User = require(
  "../models/User"
);

const rideService = require(
  "../services/rideService"
);

/* V113 ADD-ONLY: seat based dispatch filter for driver feed */
const {
  bookingVehicleQueryForDriver: v113BookingVehicleQueryForDriver
} = require(
  "../utils/vehicleDispatch"
);

// Phase 3: ride-feed/accept activity Redis availability TTL ko refresh karti
// hai. Failure kabhi existing feed/accept flow ko block nahi karta.
const {
  syncDriverAvailabilityById
} = require(
  "../services/distributedDriverAvailabilityService"
);

/*
|--------------------------------------------------------------------------
| Constants
|--------------------------------------------------------------------------
*/

const ACTIVE_DRIVER_RIDE_STATUSES = [
  "driver_assigned",
  "accepted",
  "fare_offered",
  "negotiating",
  "fare_accepted",
  "driver_arriving",
  "driver_arrived",
  "started"
];

const AVAILABLE_RIDE_STATUSES = [
  "pending",
  "searching_driver"
];

/* Latest rule: commission due is informational/recoverable, not a next-ride gate. */
const COMMISSION_DUE_BLOCKS_NEW_RIDES = false;

/*
|--------------------------------------------------------------------------
| Helpers
|--------------------------------------------------------------------------
*/

function createError(
  message,
  statusCode = 400,
  code = "REQUEST_ERROR"
) {
  const error = new Error(message);

  error.statusCode = statusCode;
  error.code = code;

  return error;
}

function getUserId(req) {
  return (
    req.user?._id ||
    req.user?.id ||
    req.user?.userId
  );
}

function getUserRole(req) {
  return String(
    req.user?.role || ""
  )
    .trim()
    .toLowerCase();
}

function getBookingId(req) {
  return (
    req.params.bookingId ||
    req.params.rideId ||
    req.params.id
  );
}

function validObjectId(value) {
  return mongoose.Types.ObjectId.isValid(
    String(value || "")
  );
}

function isDriverApproved(driver) {
  return Boolean(
    driver?.driverProfile?.isApproved === true ||
      driver?.driverProfile?.approvalStatus ===
        "approved" ||
      driver?.approved === true
  );
}

function isDriverAccountAllowed(driver) {
  if (!driver) {
    return false;
  }

  if (driver.isActive === false) {
    return false;
  }

  return ![
    "blocked",
    "suspended",
    "deleted",
    "inactive"
  ].includes(
    String(
      driver.accountStatus || "active"
    ).toLowerCase()
  );
}

/*
|--------------------------------------------------------------------------
| Repair Stale Driver Ride State
|--------------------------------------------------------------------------
*/

async function repairDriverRideState(
  driver
) {
  if (!driver?.currentRide) {
    return driver;
  }

  const activeRide =
    await Booking.findOne({
      _id: driver.currentRide,
      driver: driver._id
    }).select("_id status paymentStatus driverReleasedUnpaidAt rideReleased bookingMode travelDate scheduleActivatedAt");

  if (
    activeRide &&
    (
      (ACTIVE_DRIVER_RIDE_STATUSES.includes(activeRide.status) && !lifecycle.isUpcoming(activeRide)) ||
      (activeRide.status === "completed" && activeRide.paymentStatus !== "paid"
        // ADD-ONLY V91: independently released unpaid ride does not block.
        && !activeRide.driverReleasedUnpaidAt && !activeRide.rideReleased)
    )
  ) {
    /* Completed + unpaid is intentionally still busy until payment confirmation. */
    if (activeRide.status === "completed" && driver.isAvailable) {
      driver.isAvailable = false;
      driver.lastSeenAt = new Date();
      await driver.save();
    }

    return driver;
  }

  driver.currentRide = null;

  if (driver.isOnline) {
    driver.isAvailable = true;
  }

  driver.lastSeenAt = new Date();

  await driver.save();

  return driver;
}

/*
|--------------------------------------------------------------------------
| Verify Driver
|--------------------------------------------------------------------------
*/

async function getApprovedDriver(req) {
  const driverId = getUserId(req);

  const role =
    getUserRole(req);

  if (
    role !== "driver" ||
    !validObjectId(driverId)
  ) {
    throw createError(
      "Only drivers can access ride requests",
      403,
      "DRIVER_ONLY"
    );
  }

  const driver =
    await User.findOne({
      _id: driverId,
      role: "driver"
    });

  if (!driver) {
    throw createError(
      "Driver account nahi mila",
      404,
      "DRIVER_NOT_FOUND"
    );
  }

  if (
    !isDriverAccountAllowed(
      driver
    )
  ) {
    throw createError(
      "Driver account active nahi hai",
      403,
      "DRIVER_ACCOUNT_INACTIVE"
    );
  }

  if (!isDriverApproved(driver)) {
    throw createError(
      "Approved driver account required hai",
      403,
      "DRIVER_NOT_APPROVED"
    );
  }

  /*
  |--------------------------------------------------------------------------
  | Legacy Approval Compatibility
  |--------------------------------------------------------------------------
  */

  let needsSave = false;

  if (
    driver.driverProfile &&
    driver.driverProfile.isApproved !==
      true
  ) {
    driver.driverProfile.isApproved =
      true;

    needsSave = true;
  }

  if (
    driver.driverProfile &&
    driver.driverProfile.approvalStatus !==
      "approved"
  ) {
    driver.driverProfile.approvalStatus =
      "approved";

    needsSave = true;
  }

  if (
    driver.accountStatus !==
    "active"
  ) {
    driver.accountStatus =
      "active";

    needsSave = true;
  }

  if (needsSave) {
    await driver.save();
  }

  await repairDriverRideState(
    driver
  );

  syncDriverAvailabilityById(
    driver._id
  ).catch((error) => {
    console.error(
      "[DriverRideFeed availability refresh error]",
      error?.message || error
    );
  });

  return driver;
}

/*
|--------------------------------------------------------------------------
| Add Driver To Dispatch Queue
|--------------------------------------------------------------------------
*/

async function prepareDriverRequest({
  bookingId,
  driver
}) {
  if (!validObjectId(bookingId)) {
    throw createError(
      "Invalid booking ID",
      400,
      "INVALID_BOOKING_ID"
    );
  }

  await repairDriverRideState(
    driver
  );

  if (
    !driver.isOnline ||
    !driver.isAvailable ||
    driver.currentRide
  ) {
    throw createError(
      "Ride accept karne ke liye driver online aur available hona chahiye",
      409,
      "DRIVER_NOT_AVAILABLE"
    );
  }

  const booking =
    await Booking.findOne({
      _id: bookingId,
      ...lifecycle.notExpired(),

      driver: null,

      status: {
        $in:
          AVAILABLE_RIDE_STATUSES
      },

      rejectedDrivers: {
        $ne: driver._id
      }
    });

  if (!booking) {
    throw createError(
      "Ride request ab available nahi hai",
      409,
      "RIDE_NOT_AVAILABLE"
    );
  }

  const now =
    new Date();

  const expiresAt =
    new Date(
      now.getTime() +
        2 * 60 * 1000
    );

  const existingRequest =
    booking.dispatchQueue.find(
      (request) =>
        String(
          request.driver
        ) ===
        String(
          driver._id
        )
    );

  if (existingRequest) {
    existingRequest.status =
      "pending";

    existingRequest.notifiedAt =
      now;

    existingRequest.expiresAt =
      expiresAt;
  } else {
    booking.dispatchQueue.push({
      driver:
        driver._id,

      notifiedAt:
        now,

      expiresAt,

      status:
        "pending",

      distanceKm:
        0,

      etaMinutes:
        0
    });
  }

  booking.status =
    "searching_driver";

  await booking.save();

  return booking;
}

/*
|--------------------------------------------------------------------------
| Driver Ride Feed
|--------------------------------------------------------------------------
*/

async function getDriverRideFeed(
  req,
  res,
  next
) {
  try {
    const driver =
      await getApprovedDriver(
        req
      );

    const page =
      Math.max(
        Number(
          req.query.page
        ) || 1,
        1
      );

    const limit =
      Math.min(
        Math.max(
          Number(
            req.query.limit
          ) || 50,
          1
        ),
        100
      );

    const requestedStatus =
      String(
        req.query.status || ""
      ).trim();

    /*
    |--------------------------------------------------------------------------
    | Driver ki apni rides
    |--------------------------------------------------------------------------
    */

    const assignedRideFilter = {
      driver:
        driver._id
    };

    /*
    |--------------------------------------------------------------------------
    | Customer ki new unassigned rides
    |--------------------------------------------------------------------------
    */

    const commissionDue =
      Math.max(
        Number(
          driver.wallet
            ?.commissionDue ||
            0
        ),
        Number(
          driver.wallet
            ?.cashCommissionDue ||
            0
        )
      );

    const scheduledReservation=await Booking.findOne(lifecycle.reserveFilter(driver._id)).select("_id travelDate").sort({travelDate:1});
    const driverCanReceiveRequests =
      Boolean(
        !scheduledReservation && driver.isOnline &&
          driver.isAvailable &&
          !driver.currentRide &&
          (
            !COMMISSION_DUE_BLOCKS_NEW_RIDES ||
            commissionDue <= 0
          )
      );

    const driverHasActiveRide =
      Boolean(
        driver.isOnline &&
          driver.currentRide
      );

    const driverGeoCoordinates =
      Array.isArray(
        driver.currentLocation
          ?.geo
          ?.coordinates
      )
        ? driver.currentLocation.geo.coordinates
        : [];

    const canLoadPreviewRides =
      Boolean(
        driverHasActiveRide &&
          driverGeoCoordinates.length === 2 &&
          Number.isFinite(
            Number(
              driverGeoCoordinates[0]
            )
          ) &&
          Number.isFinite(
            Number(
              driverGeoCoordinates[1]
            )
          ) &&
          (!requestedStatus ||
            AVAILABLE_RIDE_STATUSES.includes(
              requestedStatus
            ))
      );

    const availableRideFilter =
      driverCanReceiveRequests
        ? {
            driver: null,
            $and:[lifecycle.notExpired()],

            status: {
              $in:
                AVAILABLE_RIDE_STATUSES
            },

            rejectedDrivers: {
              $ne:
                driver._id
            },

            /* V113 ADD-ONLY: SUV / Traveller requests only to matching drivers */
            ...v113BookingVehicleQueryForDriver(
              driver.driverProfile
                ?.vehicle
                ?.vehicleType
            ),

            /*
            |--------------------------------------------------------------------------
            | Nearest / Targeted Driver Feed
            |--------------------------------------------------------------------------
            |
            | Dispatch queue me jis driver ko request bheji gayi hai sirf wahi
            | request dekhe. Queue empty ho to later-online driver fallback se
            | request dikh sakti hai.
            |
            */
            $or: [
              {
                dispatchQueue: {
                  $elemMatch: {
                    driver:
                      driver._id,

                    status:
                      "pending",

                    expiresAt: {
                      $gt:
                        new Date()
                    }
                  }
                }
              },

              {
                dispatchQueue: {
                  $size: 0
                }
              }
            ]
          }
        : {
            _id: {
              $exists:
                false
            }
          };

    const filter = {
      historyArchivedAt: null,
      $or: [
        assignedRideFilter,
        availableRideFilter
      ]
    };

    if (requestedStatus) {
      filter.status =
        requestedStatus;
    }

    const [
      bookings,
      total
    ] =
      await Promise.all([
        Booking.find(
          filter
        )
          .sort({
            updatedAt: -1,
            createdAt: -1
          })
          .skip(
            (page - 1) *
              limit
          )
          .limit(
            limit
          )
          .populate(
            "customer",
            [
              "name",
              "phone",
              "alternativePhone",
              "profileImage"
            ].join(" ")
          )
          .populate(
            "driver",
            [
              "name",
              "phone",
              "alternativePhone",
              "profileImage",
              "driverProfile",
              "currentLocation",
              "isOnline",
              "isAvailable"
            ].join(" ")
          ),

        Booking.countDocuments(
          filter
        )
      ]);

    /*
    |------------------------------------------------------------------------
    | Preview-only nearby rides while current ride is active
    |------------------------------------------------------------------------
    | Busy driver ko next nearby requests list me dikhen, lekin ye records
    | dispatch queue authority nahi dete. Accept/Reject endpoint bhi current
    | ride ke dauran server-side blocked rahega.
    |------------------------------------------------------------------------
    */

    let previewBookings = [];

    if (canLoadPreviewRides) {
      const previewDocs =
        await Booking.find({
          driver: null,
          $and:[lifecycle.notExpired()],
          status: {
            $in:
              AVAILABLE_RIDE_STATUSES
          },
          rejectedDrivers: {
            $ne:
              driver._id
          },
          /* V113 ADD-ONLY: seat based vehicle filter */
          ...v113BookingVehicleQueryForDriver(
            driver.driverProfile
              ?.vehicle
              ?.vehicleType
          ),
          "pickup.coordinates.geo": {
            $near: {
              $geometry: {
                type: "Point",
                coordinates: [
                  Number(
                    driverGeoCoordinates[0]
                  ),
                  Number(
                    driverGeoCoordinates[1]
                  )
                ]
              },
              $maxDistance:
                15000
            }
          }
        })
          .limit(
            Math.min(
              limit,
              25
            )
          )
          .populate(
            "customer",
            [
              "name",
              "phone",
              "alternativePhone",
              "profileImage"
            ].join(" ")
          )
          .populate(
            "driver",
            [
              "name",
              "phone",
              "alternativePhone",
              "profileImage",
              "driverProfile",
              "currentLocation",
              "isOnline",
              "isAvailable"
            ].join(" ")
          );

      previewBookings =
        previewDocs.map(
          (ride) => ({
            ...ride.toObject(),
            requestPreviewOnly: true,
            actionsLocked: true,
            actionLockReason:
              "Current ride active. Ride complete hone ke baad Accept / Reject available hoga."
          })
        );
    }

    const mergedBookingsMap =
      new Map();

    bookings.forEach(
      (ride) => {
        const object =
          typeof ride?.toObject ===
            "function"
            ? ride.toObject()
            : ride;

        mergedBookingsMap.set(
          String(object?._id || ""),
          object
        );
      }
    );

    previewBookings.forEach(
      (ride) => {
        const rideId =
          String(
            ride?._id ||
              ""
          );

        if (
          rideId &&
          !mergedBookingsMap.has(
            rideId
          )
        ) {
          mergedBookingsMap.set(
            rideId,
            ride
          );
        }
      }
    );

    const responseBookings =
      Array.from(
        mergedBookingsMap.values()
      ).sort(
        (firstRide, secondRide) =>
          new Date(
            secondRide.updatedAt ||
              secondRide.createdAt ||
              0
          ).getTime() -
          new Date(
            firstRide.updatedAt ||
              firstRide.createdAt ||
              0
          ).getTime()
      );

    const previewCount =
      responseBookings.filter(
        (ride) =>
          ride?.requestPreviewOnly ===
          true
      ).length;

    return res
      .status(200)
      .json({
        success: true,

        message:
          "Driver rides fetched successfully",

        /*
        |--------------------------------------------------------------------------
        | Direct bookings compatibility
        |--------------------------------------------------------------------------
        */

        bookings:
          responseBookings,

        data: {
          bookings:
            responseBookings,

          driver: {
            _id:
              driver._id,

            isOnline:
              Boolean(
                driver.isOnline
              ),

            isAvailable:
              Boolean(
                driver.isAvailable
              ),

            currentRide:
              driver.currentRide ||
              null,

            approved:
              true,

            commissionDue:
              Math.max(
                Number(
                  driver.wallet
                    ?.commissionDue ||
                    0
                ),
                Number(
                  driver.wallet
                    ?.cashCommissionDue ||
                    0
                )
              ),

            canReceiveRequests:
              driverCanReceiveRequests,
            scheduledReservation: scheduledReservation ? {bookingId:String(scheduledReservation._id),travelDate:scheduledReservation.travelDate}:null,

            canPreviewRequests:
              driverHasActiveRide,

            previewCount
          },

          pagination: {
            page,

            limit,

            total:
              total +
              previewCount,

            totalPages:
              Math.ceil(
                (
                  total +
                  previewCount
                ) /
                  limit
              )
          }
        }
      });
  } catch (error) {
    return next(error);
  }
}

/*
|--------------------------------------------------------------------------
| Accept Available Ride
|--------------------------------------------------------------------------
*/

async function acceptAvailableRide(
  req,
  res,
  next
) {
  try {
    const driver =
      await getApprovedDriver(
        req
      );

    const bookingId =
      getBookingId(
        req
      );

    await prepareDriverRequest({
      bookingId,
      driver
    });

    const availability =
      await rideService
        .driverCanAcceptNewRide(
          driver._id
        );

    if (!availability.allowed) {
      throw createError(
        availability.reason ||
          "Driver abhi new ride accept nahi kar sakta",
        409,
        "DRIVER_NOT_AVAILABLE"
      );
    }

    const result =
      // Phase 3: distributed Redis lock + existing MongoDB atomic accept.
      await rideService
        .acceptRideDistributedSafe({
          bookingId,

          driverId:
            driver._id
        });

    return res
      .status(200)
      .json({
        success: true,

        message:
          "Ride accepted successfully",

        booking:
          result?.booking ||
          null,

        data:
          result
      });
  } catch (error) {
    return next(error);
  }
}

/*
|--------------------------------------------------------------------------
| Reject Available Ride
|--------------------------------------------------------------------------
*/

async function rejectAvailableRide(
  req,
  res,
  next
) {
  try {
    const driver =
      await getApprovedDriver(
        req
      );

    const bookingId =
      getBookingId(
        req
      );

    await prepareDriverRequest({
      bookingId,
      driver
    });

    const result =
      await rideService.rejectRide({
        bookingId,

        driverId:
          driver._id
      });

    return res
      .status(200)
      .json({
        success: true,

        message:
          "Ride request rejected successfully",

        booking:
          result?.booking ||
          null,

        data:
          result
      });
  } catch (error) {
    return next(error);
  }
}

/*
|--------------------------------------------------------------------------
| Driver Release Accepted / Unconfirmed Ride
|--------------------------------------------------------------------------
|
| Customer response na de ya final fare lock na ho to driver ride release
| kar sakta hai. Customer booking cancel nahi hoti.
|
*/
async function releaseAcceptedRide(
  req,
  res,
  next
) {
  try {
    const driver =
      await getApprovedDriver(
        req
      );

    const bookingId =
      getBookingId(
        req
      );

    const reason =
      String(
        req.body?.reason ||
          "Customer not responding"
      )
        .trim()
        .slice(
          0,
          500
        );

    const result =
      await rideService
        .driverReleaseRide({
          bookingId,

          driverId:
            driver._id,

          reason
        });

    return res
      .status(200)
      .json({
        success: true,

        message:
          "Ride release ho gayi. Driver ab next ride le sakta hai.",

        booking:
          result?.booking ||
          null,

        data:
          result
      });
  } catch (error) {
    return next(error);
  }
}

/*
|--------------------------------------------------------------------------
| Export
|--------------------------------------------------------------------------
*/

module.exports = {
  getDriverRideFeed,
  acceptAvailableRide,
  rejectAvailableRide,
  releaseAcceptedRide
};
