const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const Booking = require("../models/Booking");
const User = require("../models/User");
const lifecycle=require("../utils/rideLifecyclePolicy");
const {withActorLock}=require("./actorRideLock");
const { sendPushToUser } = require("./pushNotificationService");

// Phase 2: high-volume ride notifications Redis queue par ja sakti hain.
// Queue unavailable ho to helper original direct push ko fallback karta hai.
const {
  queuePushToUser
} = require("./backgroundNotificationService");

// Phase 2: Redis live-location fast path. Redis unavailable ho to existing
// MongoDB code below bilkul waise hi execute hota rahega.
const {
  updateRideLocationScalable
} = require("./liveLocationCacheService");

// Phase 3: Redis GEO prefilter + distributed driver availability registry.
// MongoDB remains final source-of-truth, so Redis stale/unavailable hone par
// existing $geoNear + atomic ride flow safely continue karta hai.
const {
  findNearestAvailableDriverIds,
  syncDriverAvailabilityById
} = require(
  "./distributedDriverAvailabilityService"
);

const {
  acquireRideAcceptLock,
  releaseRideAcceptLock
} = require(
  "./distributedLockService"
);

const socketEvents = require("./socketEventService");
const walletService = require("./walletService");
/* V113 ADD-ONLY: seat based dispatch (hatchback+sedan together, SUV / Traveller only on their own booking) */
const {
  driverVehicleQueryForBooking: v113DriverVehicleQueryForBooking,
  bookingVehicleQueryForDriver: v113BookingVehicleQueryForDriver
} = require("../utils/vehicleDispatch");

const {
  emitRideRequest,
  emitRideRequestCancelled,
  emitRideAccepted,
  emitRideRejected,
  emitDriverArriving,
  emitDriverArrived,
  emitRideOtpGenerated,
  emitRideOtpVerified,
  emitRideStarted,
  emitRideCompleted,
  emitRideCancelled,
  emitRideStatusUpdated,
  emitDriverLocationUpdated
} = socketEvents;

const DEFAULT_DRIVER_SEARCH_RADIUS_METERS = 15000;
const DEFAULT_DRIVER_LIMIT = 10;
const DEFAULT_DISPATCH_TIMEOUT_SECONDS = 30;
const DEFAULT_RIDE_EXPIRY_MINUTES = 15;
const DEFAULT_OTP_EXPIRY_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

/*
|------------------------------------------------------------------------
| V62 — 10 Minute No-Response Safety Window
|------------------------------------------------------------------------
| Driver accept ke baad pre-confirmation negotiation ke har response stage
| ko maximum 10 minutes milte hain. Existing acceptedAt/fareOfferedAt fields
| hi authoritative anchor hain, isliye desktop/mobile/refresh sab same timer
| dekhte hain aur extra client-only state ki zarurat nahi padti.
|------------------------------------------------------------------------
*/
const NO_RESPONSE_TIMEOUT_MINUTES = 10;
const NO_RESPONSE_TIMEOUT_MS = NO_RESPONSE_TIMEOUT_MINUTES * 60 * 1000;
const NO_RESPONSE_SWEEP_LIMIT = 100;

function getNoResponseStage(booking) {
  const status = String(booking?.status || "").toLowerCase();
  const fareStatus = String(booking?.fareStatus || "not_offered").toLowerCase();

  if (["accepted", "driver_assigned"].includes(status) && fareStatus === "not_offered") {
    return {
      waitingFor: "driver",
      stage: "driver_initial_fare",
      anchor: booking?.acceptedAt || null
    };
  }

  if (status === "fare_offered" && fareStatus === "driver_offered") {
    return {
      waitingFor: "customer",
      stage: "customer_initial_response",
      anchor: booking?.fareOfferedAt || null
    };
  }

  if (status === "negotiating" && fareStatus === "customer_countered") {
    return {
      waitingFor: "driver",
      stage: "driver_counter_response",
      anchor: booking?.fareOfferedAt || null
    };
  }

  if (status === "negotiating" && fareStatus === "driver_final") {
    return {
      waitingFor: "customer",
      stage: "customer_final_response",
      anchor: booking?.fareOfferedAt || null
    };
  }

  return null;
}

/* Cash commission due ledger me rahega, par next ride acceptance ko block nahi karega. */
const COMMISSION_DUE_BLOCKS_NEW_RIDES = false;

const ACTIVE_RIDE_STATUSES = [
  "pending",
  "searching_driver",
  "driver_assigned",
  "accepted",
  "fare_offered",
  "negotiating",
  "fare_accepted",
  "driver_arriving",
  "driver_arrived",
  "started"
];

const CUSTOMER_CANCELLABLE_STATUSES = [
  "pending",
  "searching_driver",
  "driver_assigned",
  "accepted",
  "fare_offered",
  "negotiating",
  "fare_accepted",
  "driver_arriving",
  "driver_arrived"
];

const DRIVER_CANCELLABLE_STATUSES = [
  "driver_assigned",
  "accepted",
  "fare_offered",
  "negotiating",
  "fare_accepted",
  "driver_arriving",
  "driver_arrived"
];

class RideServiceError extends Error {
  constructor(
    message,
    statusCode = 400,
    code = "RIDE_SERVICE_ERROR"
  ) {
    super(message);

    this.name = "RideServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;

    Error.captureStackTrace(
      this,
      this.constructor
    );
  }
}

function safeEmit(emitter, payload) {
  try {
    if (typeof emitter === "function") {
      emitter(payload);
    }
  } catch (error) {
    console.error(
      "[RideService socket error]",
      error.message
    );
  }
}

function userIdOf(value) {
  return String(value?._id || value?.id || value || "");
}

function safePush(userId, options) {
  const id = userIdOf(userId);

  if (!id) {
    return;
  }

  queuePushToUser(id, options).catch((error) => {
    console.error(
      "[RideService push error]",
      error?.message || error
    );
  });
}

/* V115 ADD-ONLY: person name for English notifications ("Jaspal accepted your ride") */
function v115NameOf(person, fallback) {
  const name =
    person && typeof person === "object"
      ? String(person.name || person.fullName || "").trim()
      : "";
  return name || fallback;
}

function objectId(value, fieldName = "ID") {
  if (
    !value ||
    !mongoose.Types.ObjectId.isValid(value)
  ) {
    throw new RideServiceError(
      `${fieldName} is invalid`,
      400,
      "INVALID_OBJECT_ID"
    );
  }

  return new mongoose.Types.ObjectId(value);
}

function text(value, fallback = "") {
  if (
    value === undefined ||
    value === null
  ) {
    return fallback;
  }

  return String(value).trim();
}

function numberValue(
  value,
  fieldName,
  {
    required = false,
    minimum = null,
    maximum = null,
    fallback = null
  } = {}
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    if (required) {
      throw new RideServiceError(
        `${fieldName} is required`,
        400,
        "INVALID_NUMBER"
      );
    }

    return fallback;
  }

  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    throw new RideServiceError(
      `${fieldName} must be a valid number`,
      400,
      "INVALID_NUMBER"
    );
  }

  if (
    minimum !== null &&
    parsed < minimum
  ) {
    throw new RideServiceError(
      `${fieldName} must be at least ${minimum}`,
      400,
      "NUMBER_TOO_SMALL"
    );
  }

  if (
    maximum !== null &&
    parsed > maximum
  ) {
    throw new RideServiceError(
      `${fieldName} cannot exceed ${maximum}`,
      400,
      "NUMBER_TOO_LARGE"
    );
  }

  return parsed;
}

function addMinutes(date, minutes) {
  return new Date(
    date.getTime() + minutes * 60 * 1000
  );
}

function addSeconds(date, seconds) {
  return new Date(
    date.getTime() + seconds * 1000
  );
}

function generateOtp(length = 4) {
  const minimum = 10 ** (length - 1);
  const maximum = 10 ** length;

  return crypto
    .randomInt(minimum, maximum)
    .toString();
}

function getRideOtpRecoveryKey() {
  const secret =
    process.env.RIDE_OTP_RECOVERY_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    process.env.ACCESS_TOKEN_SECRET ||
    process.env.JWT_SECRET ||
    "";

  if (!secret) {
    throw new RideServiceError(
      "Ride OTP recovery secret is not configured",
      500,
      "OTP_RECOVERY_SECRET_MISSING"
    );
  }

  return crypto
    .createHash("sha256")
    .update(
      `himrideg:ride-otp-recovery:${secret}`
    )
    .digest();
}

function encryptRideOtpForCustomer({
  bookingId,
  otp
}) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    getRideOtpRecoveryKey(),
    iv
  );

  cipher.setAAD(
    Buffer.from(
      String(bookingId),
      "utf8"
    )
  );

  const ciphertext = Buffer.concat([
    cipher.update(
      String(otp),
      "utf8"
    ),
    cipher.final()
  ]);

  const tag = cipher.getAuthTag();

  return {
    recoveryCiphertext:
      ciphertext.toString("base64"),
    recoveryIv:
      iv.toString("base64"),
    recoveryTag:
      tag.toString("base64")
  };
}

function decryptRideOtpForCustomer({
  bookingId,
  recoveryCiphertext,
  recoveryIv,
  recoveryTag
}) {
  if (
    !recoveryCiphertext ||
    !recoveryIv ||
    !recoveryTag
  ) {
    return "";
  }

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getRideOtpRecoveryKey(),
    Buffer.from(
      recoveryIv,
      "base64"
    )
  );

  decipher.setAAD(
    Buffer.from(
      String(bookingId),
      "utf8"
    )
  );

  decipher.setAuthTag(
    Buffer.from(
      recoveryTag,
      "base64"
    )
  );

  return Buffer.concat([
    decipher.update(
      Buffer.from(
        recoveryCiphertext,
        "base64"
      )
    ),
    decipher.final()
  ]).toString("utf8");
}

async function generateBookingNumber() {
  for (
    let attempt = 0;
    attempt < 10;
    attempt += 1
  ) {
    const timePart = Date.now()
      .toString(36)
      .toUpperCase();

    const randomPart = crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase();

    const bookingNumber =
      `HRG-${timePart}-${randomPart}`;

    const exists = await Booking.exists({
      bookingNumber
    });

    if (!exists) {
      return bookingNumber;
    }
  }

  throw new RideServiceError(
    "Could not generate booking number",
    500,
    "BOOKING_NUMBER_FAILED"
  );
}

function normalizeLocation(
  value,
  fallbackCoordinates,
  fieldName
) {
  const source =
    value &&
    typeof value === "object"
      ? value
      : {
          address: value
        };

  const coordinates =
    source.coordinates &&
    typeof source.coordinates === "object"
      ? source.coordinates
      : fallbackCoordinates &&
          typeof fallbackCoordinates ===
            "object"
        ? fallbackCoordinates
        : {};

  const latitude = numberValue(
    coordinates.latitude ??
      coordinates.lat ??
      source.latitude ??
      source.lat,
    `${fieldName} latitude`,
    {
      required: true,
      minimum: -90,
      maximum: 90
    }
  );

  const longitude = numberValue(
    coordinates.longitude ??
      coordinates.lng ??
      coordinates.lon ??
      source.longitude ??
      source.lng ??
      source.lon,
    `${fieldName} longitude`,
    {
      required: true,
      minimum: -180,
      maximum: 180
    }
  );

  const address = text(
    source.address ??
      source.label ??
      source.name
  );

  if (!address) {
    throw new RideServiceError(
      `${fieldName} address is required`,
      400,
      "LOCATION_ADDRESS_REQUIRED"
    );
  }

  return {
    address,
    landmark: text(source.landmark),
    city: text(source.city),
    state: text(source.state),

    postalCode: text(
      source.postalCode ??
        source.pincode
    ),

    coordinates: {
      latitude,
      longitude,

      geo: {
        type: "Point",
        coordinates: [
          longitude,
          latitude
        ]
      }
    }
  };
}

/*
|--------------------------------------------------------------------------
| Haversine Distance
|--------------------------------------------------------------------------
| Do coordinates ke beech ki seedhi doori (km mein).
| Client se distance na aaye toh yeh fallback use hota hai.
| Road distance seedhi doori se zyada hoti hai, isliye 1.35x
| ka realistic multiplier lagaya hai (Himachal ki pahaadi sadko ke liye).
*/

function haversineDistanceKm(
  fromLatitude,
  fromLongitude,
  toLatitude,
  toLongitude
) {
  const EARTH_RADIUS_KM = 6371;

  const toRadians = (degrees) =>
    (degrees * Math.PI) / 180;

  const deltaLatitude = toRadians(
    toLatitude - fromLatitude
  );

  const deltaLongitude = toRadians(
    toLongitude - fromLongitude
  );

  const a =
    Math.sin(deltaLatitude / 2) *
      Math.sin(deltaLatitude / 2) +
    Math.cos(toRadians(fromLatitude)) *
      Math.cos(toRadians(toLatitude)) *
      Math.sin(deltaLongitude / 2) *
      Math.sin(deltaLongitude / 2);

  const c =
    2 *
    Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a)
    );

  const straightLineKm =
    EARTH_RADIUS_KM * c;

  /*
  | Road factor - pahaadi raste seedhe nahi hote
  */
  const ROAD_FACTOR = 1.35;

  return (
    Math.round(
      straightLineKm * ROAD_FACTOR * 10
    ) / 10
  );
}

function pickupGeo(booking) {
  const geo =
    booking?.pickup
      ?.coordinates
      ?.geo;

  if (
    !geo ||
    geo.type !== "Point" ||
    !Array.isArray(
      geo.coordinates
    ) ||
    geo.coordinates.length !== 2
  ) {
    throw new RideServiceError(
      "Pickup coordinates are invalid",
      400,
      "INVALID_PICKUP_COORDINATES"
    );
  }

  return geo;
}

async function getBookingOrThrow(
  bookingId,
  {
    includeOtpHash = false,
    populate = false
  } = {}
) {
  let query = Booking.findById(
    objectId(
      bookingId,
      "Booking ID"
    )
  );

  if (includeOtpHash) {
    query = query.select(
      "+rideStartOtp.otpHash"
    );
  }

  if (populate) {
    query = query
      .populate(
        "customer",
        "name phone profileImage role"
      )
      .populate(
        "driver",
        [
          "name",
          "phone",
          "profileImage",
          "role",
          "driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides",
          "currentLocation",
          "isOnline",
          "isAvailable"
        ].join(" ")
      );
  }

  const booking = await query;

  if (!booking) {
    throw new RideServiceError(
      "Booking not found",
      404,
      "BOOKING_NOT_FOUND"
    );
  }

  return booking;
}

async function getDriverOrThrow(
  driverId
) {
  const driver = await User.findOne({
    _id: objectId(
      driverId,
      "Driver ID"
    ),

    role: "driver",
    isActive: true,
    accountStatus: "active"
  });

  if (!driver) {
    throw new RideServiceError(
      "Driver not found or inactive",
      404,
      "DRIVER_NOT_FOUND"
    );
  }

  return driver;
}

async function releaseDriver(
  driverId,
  bookingId = null
) {
  if (!driverId) {
    return null;
  }

  const filter = {
    _id: objectId(
      driverId,
      "Driver ID"
    ),

    role: "driver"
  };

  if (bookingId) {
    filter.currentRide = objectId(
      bookingId,
      "Booking ID"
    );
  }

  const releasedDriver =
    await User.findOneAndUpdate(
      filter,

      {
        $set: {
          isAvailable: true,
          currentRide: null,
          lastSeenAt: new Date()
        }
      },

      {
        new: true
      }
    );

  if (releasedDriver) {
    syncDriverAvailabilityById(
      releasedDriver._id
    ).catch((error) => {
      console.error(
        "[RideService availability resync error]",
        error?.message || error
      );
    });
  }

  return releasedDriver;
}

async function markDriverBusy(
  driverId,
  bookingId
) {
  return User.findOneAndUpdate(
    {
      _id: objectId(
        driverId,
        "Driver ID"
      ),

      role: "driver",
      isActive: true,
      accountStatus: "active",
      isOnline: true,
      isAvailable: true,
      currentRide: null,
      "driverProfile.isApproved": true
    },

    {
      $set: {
        isAvailable: false,

        currentRide: objectId(
          bookingId,
          "Booking ID"
        ),

        lastSeenAt: new Date()
      }
    },

    {
      new: true
    }
  );
}

/*
|--------------------------------------------------------------------------
| Create Ride
|--------------------------------------------------------------------------
*/

async function createRideUnlocked({
  customerId,
  pickup,
  dropoff,
  pickupCoordinates = null,
  dropCoordinates = null,
  travelDate = null,
  bookingMode = "now",
  tripType = "one_way",
  riderFor = "self",
  riderName = "",
  riderPhone = "",
  paymentTiming = "pay_later",
  passengers = 1,
  vehicleType = "hatchback",
  distanceKm = null,
  distance = null,
  estimatedDurationMinutes = 0,
  routePolyline = "",
  fare = null,
  estimatedFare = null,
  paymentMethod = "cash",
  note = ""
}) {
  const customerObjectId = objectId(
    customerId,
    "Customer ID"
  );

  const customer =
    await User.findOne({
      _id: customerObjectId,
      role: "customer",
      isActive: true,
      accountStatus: "active"
    }).select("_id");

  if (!customer) {
    throw new RideServiceError(
      "Customer not found or inactive",
      404,
      "CUSTOMER_NOT_FOUND"
    );
  }

  const requestedSchedule=String(bookingMode).toLowerCase()==="schedule";
  // Future reservations must not prevent a Ride Now, and bookings released
  // by customer cash/UPI reporting are not physical active rides.
  if(!requestedSchedule) {
    const activeRide=await Booking.findOne(lifecycle.activeForCustomer(customerObjectId)).select("_id");
    if(activeRide) throw new RideServiceError("You already have an active ride",409,"ACTIVE_RIDE_EXISTS");
  }

  const normalizedPickup =
    normalizeLocation(
      pickup,
      pickupCoordinates,
      "Pickup"
    );

  const normalizedDropoff =
    normalizeLocation(
      dropoff,
      dropCoordinates,
      "Dropoff"
    );

  const date = travelDate
    ? new Date(travelDate)
    : new Date();

  if (
    Number.isNaN(date.getTime())
  ) {
    throw new RideServiceError(
      "Travel date is invalid",
      400,
      "INVALID_TRAVEL_DATE"
    );
  }

  const normalizedBookingMode =
    ["now", "schedule"].includes(String(bookingMode || "").toLowerCase())
      ? String(bookingMode).toLowerCase()
      : "now";

  const normalizedRiderFor =
    ["self", "other"].includes(String(riderFor || "").toLowerCase())
      ? String(riderFor).toLowerCase()
      : "self";

  // Added: rider details are kept only for "other" bookings.
  const normalizedRiderName =
    normalizedRiderFor === "other"
      ? String(riderName || "").replace(/\s+/g, " ").trim().slice(0, 100)
      : "";

  const riderPhoneDigits =
    String(riderPhone || "").replace(/\D/g, "").slice(-10);

  const normalizedRiderPhone =
    normalizedRiderFor === "other" && /^[6-9]\d{9}$/.test(riderPhoneDigits)
      ? riderPhoneDigits
      : "";

  let normalizedPaymentTiming =
    ["pay_now", "pay_later", "scheduled"].includes(String(paymentTiming || "").toLowerCase())
      ? String(paymentTiming).toLowerCase()
      : "pay_later";

  if (normalizedBookingMode === "schedule" && !travelDate) {
    throw new RideServiceError(
      "Scheduled ride ke liye date/time required hai",
      400,
      "SCHEDULE_DATE_REQUIRED"
    );
  }

  if (normalizedBookingMode === "schedule" && !lifecycle.scheduleValid(date)) {
    throw new RideServiceError(
      "Scheduled ride date must be in the future",
      400,
      "INVALID_SCHEDULE_DATE"
    );
  }

  /* Scheduled Payment sirf scheduled booking ke saath valid hai. */
  if (normalizedPaymentTiming === "scheduled" && normalizedBookingMode !== "schedule") {
    normalizedPaymentTiming = "pay_later";
  }

  const passengerCount =
    numberValue(
      passengers,
      "Passengers",
      {
        required: true,
        minimum: 1,
        maximum: 20
      }
    );

  if (
    !Number.isInteger(
      passengerCount
    )
  ) {
    throw new RideServiceError(
      "Passengers must be a whole number",
      400,
      "INVALID_PASSENGERS"
    );
  }

  const allowedVehicles = [
    "hatchback",
    "sedan",
    "suv",
    "traveller",
    "bike",
    "other"
  ];

  const normalizedVehicleType =
    text(
      vehicleType,
      "hatchback"
    ).toLowerCase();

  if (
    !allowedVehicles.includes(
      normalizedVehicleType
    )
  ) {
    throw new RideServiceError(
      "Vehicle type is invalid",
      400,
      "INVALID_VEHICLE_TYPE"
    );
  }

  /*
  | Client se distance aayi ya nahi - dono handle karo
  */
  const clientDistance = numberValue(
    distanceKm ?? distance,
    "Distance",
    {
      minimum: 0,
      fallback: 0
    }
  );

  /*
  | Distance missing ya 0 hai toh coordinates se khud calculate karo
  */
  const normalizedDistance =
    clientDistance > 0
      ? clientDistance
      : haversineDistanceKm(
          normalizedPickup.coordinates
            .latitude,
          normalizedPickup.coordinates
            .longitude,
          normalizedDropoff.coordinates
            .latitude,
          normalizedDropoff.coordinates
            .longitude
        );

  if (clientDistance <= 0) {
    console.log(
      `[createRide] Distance client se nahi aayi - coordinates se calculate kiya: ${normalizedDistance} km`
    );
  }

  const duration =
    numberValue(
      estimatedDurationMinutes,
      "Estimated duration",
      {
        minimum: 0,
        fallback: 0
      }
    );

  const fareData =
    fare &&
    typeof fare === "object"
      ? fare
      : {};

  const clientFare = numberValue(
    fareData.estimatedFare ??
      estimatedFare,
    "Estimated fare",
    {
      minimum: 0,
      fallback: 0
    }
  );

  /*
  | Fare estimate na aaye toh distance se calculate karo.
  | Base fare + per-km rate (Himachal ke hisaab se).
  */
  const BASE_FARE = 50;
  const PER_KM_RATE = 18;

  /*
  | ADD-ONLY: HimRideG driver-only fare mode. Legacy auto calculator preserve
  | hai, lekin production booking me customer ko automatic fare assign nahi hota.
  | Driver initial fare -> customer counter -> driver accepts counter OR driver final -> customer accept.
  */
  const DRIVER_ONLY_FARE_MODE = true;

  const legacyFareEstimate =
    clientFare > 0
      ? clientFare
      : Math.round(
          BASE_FARE +
            normalizedDistance *
              PER_KM_RATE
        );

  const fareEstimate =
    DRIVER_ONLY_FARE_MODE
      ? 0
      : legacyFareEstimate;

  if (clientFare <= 0) {
    console.log(
      DRIVER_ONLY_FARE_MODE
        ? `[createRide] Driver-only fare mode active - estimated fare intentionally Rs.0`
        : `[createRide] Fare estimate client se nahi aaya - distance se calculate kiya: Rs.${fareEstimate}`
    );
  }

  const normalizedPaymentMethod =
    text(
      paymentMethod,
      "cash"
    ).toLowerCase();

  if (
    ![
      "cash",
      "online",
      "wallet"
    ].includes(
      normalizedPaymentMethod
    )
  ) {
    throw new RideServiceError(
      "Payment method is invalid",
      400,
      "INVALID_PAYMENT_METHOD"
    );
  }

  const booking =
    await Booking.create({
      bookingNumber:
        await generateBookingNumber(),

      customer: customerObjectId,

      pickup:
        normalizedPickup,

      dropoff:
        normalizedDropoff,

      travelDate: date,

      bookingMode:
        normalizedBookingMode,
      rideWorkflowVersion: lifecycle.WORKFLOW_VERSION,
      tripType: tripType === "round_trip" ? "round_trip" : "one_way",

      riderFor:
        normalizedRiderFor,

      riderName:
        normalizedRiderName,

      riderPhone:
        normalizedRiderPhone,

      paymentTiming:
        normalizedPaymentTiming,

      passengers:
        passengerCount,

      vehicleType:
        normalizedVehicleType,

      distanceKm:
        normalizedDistance,

      estimatedDurationMinutes:
        duration,

      routePolyline:
        text(routePolyline),

      fare: {
        ...fareData,

        estimatedFare:
          fareEstimate,

        finalFare:
          numberValue(
            fareData.finalFare,
            "Final fare",
            {
              minimum: 0,
              fallback: 0
            }
          )
      },

      payment: {
        method:
          normalizedPaymentMethod,

        status: "pending"
      },

      status: "pending",

      note: text(note),

      expiresAt: lifecycle.expireAt(normalizedBookingMode,date)
    });

  let dispatchResult = null;

  try {
    dispatchResult =
      await dispatchRide({
        bookingId:
          booking._id
      });
  } catch (error) {
    console.error(
      "[createRide dispatch]",
      error.message
    );
  }

  const finalBooking =
    await getBookingOrThrow(
      booking._id,
      {
        populate: true
      }
    );

  return {
    booking: finalBooking,
    dispatch:
      dispatchResult
  };
}

async function createRide(input) {
  return withActorLock("customer:"+String(input.customerId),()=>createRideUnlocked(input));
}

/*
|--------------------------------------------------------------------------
| Ride History
|--------------------------------------------------------------------------
*/

async function getMyRides({
  userId,
  role,
  page = 1,
  limit = 20,
  status = null,
  upcoming = false
}) {
  const userObjectId =
    objectId(
      userId,
      "User ID"
    );

  const pageNumber =
    Math.max(
      Number(page) || 1,
      1
    );

  const limitNumber =
    Math.min(
      Math.max(
        Number(limit) || 20,
        1
      ),
      100
    );

  const filter = { historyArchivedAt: null };

  if (role === "customer") {
    filter.customer =
      userObjectId;
  } else if (role === "driver") {
    filter.driver =
      userObjectId;
  } else if (role !== "admin") {
    throw new RideServiceError(
      "Invalid user role",
      403,
      "INVALID_ROLE"
    );
  }

  if (status) {
    filter.status = status;
  }
  if(upcoming) Object.assign(filter,{bookingMode:"schedule",scheduleActivatedAt:null,status:{$in:lifecycle.BEFORE_START.filter(x=>!["driver_arriving","driver_arrived"].includes(x))}});

  const customerPopulateFields =
    role === "admin"
      ? "name phone alternativePhone email profileImage accountStatus isActive lastLoginAt lastSeenAt createdAt updatedAt"
      : "name phone profileImage";

  const driverPopulateFields =
    role === "admin"
      ? "name phone alternativePhone email profileImage driverProfile currentLocation isOnline isAvailable accountStatus isActive lastLoginAt lastSeenAt createdAt updatedAt"
      : "name phone profileImage driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides currentLocation";

  const [
    bookings,
    total
  ] = await Promise.all([
    Booking.find(filter)
      .sort({
        createdAt: -1
      })
      .skip(
        (pageNumber - 1) *
          limitNumber
      )
      .limit(limitNumber)
      .populate(
        "customer",
        customerPopulateFields
      )
      .populate(
        "driver",
        driverPopulateFields
      ),

    Booking.countDocuments(
      filter
    )
  ]);

  return {
    bookings,

    pagination: {
      page: pageNumber,
      limit: limitNumber,
      total,

      totalPages:
        Math.ceil(
          total /
            limitNumber
        )
    }
  };
}

/*
|--------------------------------------------------------------------------
| Get Ride By ID
|--------------------------------------------------------------------------
*/

async function getRideById({
  bookingId,
  userId,
  role
}) {
  const booking =
    await getBookingOrThrow(
      bookingId,
      {
        populate: true
      }
    );

  const currentUserId =
    objectId(
      userId,
      "User ID"
    ).toString();

  if (
    role === "customer" &&
    booking.customer?._id
      ?.toString() !==
      currentUserId
  ) {
    throw new RideServiceError(
      "You cannot access this ride",
      403,
      "RIDE_ACCESS_DENIED"
    );
  }

  if (
    role === "driver" &&
    booking.driver?._id
      ?.toString() !==
      currentUserId
  ) {
    throw new RideServiceError(
      "You cannot access this ride",
      403,
      "RIDE_ACCESS_DENIED"
    );
  }

  if (
    ![
      "customer",
      "driver",
      "admin"
    ].includes(role)
  ) {
    throw new RideServiceError(
      "Ride access denied",
      403,
      "RIDE_ACCESS_DENIED"
    );
  }

  return booking;
}

/*
|--------------------------------------------------------------------------
| Active Ride
|--------------------------------------------------------------------------
*/

async function getCustomerActiveRide(
  customerId
) {
  return Booking.findOne(lifecycle.activeForCustomer(objectId(customerId,"Customer ID")))
    .sort({
      createdAt: -1
    })
    .populate(
      "customer",
      "name phone profileImage"
    )
    .populate(
      "driver",
      "name phone profileImage driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides currentLocation"
    );
}

async function getDriverActiveRide(
  driverId
) {
  return Booking.findOne(lifecycle.activeForDriver(objectId(driverId,"Driver ID")))
    .sort({
      createdAt: -1
    })
    .populate(
      "customer",
      "name phone profileImage"
    )
    .populate(
      "driver",
      "name phone profileImage driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides currentLocation"
    );
}

/*
|--------------------------------------------------------------------------
| Find Nearest Drivers
|--------------------------------------------------------------------------
*/

async function findNearestDrivers({
  bookingId,
  radiusMeters =
    DEFAULT_DRIVER_SEARCH_RADIUS_METERS,
  limit =
    DEFAULT_DRIVER_LIMIT
}) {
  const booking =
    await getBookingOrThrow(
      bookingId
    );

  const geo =
    pickupGeo(booking);

  const radius =
    Math.max(
      Number(radiusMeters) ||
        DEFAULT_DRIVER_SEARCH_RADIUS_METERS,
      100
    );

  const driverLimit =
    Math.min(
      Math.max(
        Number(limit) ||
          DEFAULT_DRIVER_LIMIT,
        1
      ),
      50
    );

  const rejectedIds =
    booking.rejectedDrivers ||
    [];

  /*
  |------------------------------------------------------------------------
  | Phase 3 Redis GEO Prefilter
  |------------------------------------------------------------------------
  | Redis registry sirf fast candidate shortlist deta hai. Final eligibility,
  | approval, online/available/currentRide aur exact distance MongoDB $geoNear
  | dobara verify karta hai. Empty/stale Redis result par old MongoDB search
  | unchanged fallback hota hai.
  |------------------------------------------------------------------------
  */
  let redisCandidateIds = null;

  try {
    redisCandidateIds =
      await findNearestAvailableDriverIds({
        longitude:
          geo.coordinates[0],
        latitude:
          geo.coordinates[1],
        radiusMeters:
          radius,
        /* V113: wider shortlist so the seat filter still finds enough drivers */
        limit:
          Math.min(
            driverLimit * 4,
            50
          ),
        excludeIds:
          rejectedIds
      });
  } catch (error) {
    redisCandidateIds = null;

    console.error(
      "[RideService Redis driver prefilter error]",
      error?.message || error
    );
  }

  const redisObjectIds =
    Array.isArray(
      redisCandidateIds
    )
      ? redisCandidateIds
          .filter((id) =>
            mongoose.Types.ObjectId.isValid(
              id
            )
          )
          .map(
            (id) =>
              new mongoose.Types.ObjectId(
                id
              )
          )
      : [];

  const driverIdFilter =
    redisObjectIds.length > 0
      ? {
          $in:
            redisObjectIds,
          $nin:
            rejectedIds
        }
      : {
          $nin:
            rejectedIds
        };

  const drivers =
    await User.aggregate([
      {
        $geoNear: {
          near: geo,
          distanceField:
            "distanceMeters",

          spherical: true,

          maxDistance:
            radius,

          key:
            "currentLocation.geo",

          query: {
            role: "driver",
            isActive: true,
            accountStatus:
              "active",
            isOnline: true,
            isAvailable: true,
            currentRide: null,

            "driverProfile.isApproved":
              true,

            _id:
              driverIdFilter,

            /* V113 ADD-ONLY: seat based vehicle filter */
            ...v113DriverVehicleQueryForBooking(
              booking.vehicleType
            )
          }
        }
      },

      {
        $limit:
          driverLimit
      },

      {
        $project: {
          name: 1,
          phone: 1,
          profileImage: 1,
          "driverProfile.vehicle":1,
          "driverProfile.legalName":1,
          "driverProfile.rating":1,
          "driverProfile.isApproved":1,
          currentLocation: 1,

          distanceMeters: 1,

          distanceKm: {
            $divide: [
              "$distanceMeters",
              1000
            ]
          }
        }
      }
    ]);

  return drivers.map(
    (driver) => ({
      ...driver,

      etaMinutes:
        Math.max(
          Math.ceil(
            driver.distanceKm *
              3
          ),
          1
        )
    })
  );
}


/*
|--------------------------------------------------------------------------
| Find Nearby Busy Drivers For Preview-Only Notifications
|--------------------------------------------------------------------------
| Active ride ke time driver ko next nearby ride ki notification/list preview
| mil sakti hai, lekin ye drivers dispatchQueue me add nahi hote aur Accept /
| Reject authority nahi paate. Actual acceptance server-side availability gate
| se hi possible rahegi.
|--------------------------------------------------------------------------
*/

async function findNearbyBusyDriversForPreview({
  bookingId,
  radiusMeters =
    DEFAULT_DRIVER_SEARCH_RADIUS_METERS,
  limit =
    DEFAULT_DRIVER_LIMIT
}) {
  const booking =
    await getBookingOrThrow(
      bookingId
    );

  const geo =
    pickupGeo(booking);

  const radius =
    Math.max(
      Number(radiusMeters) ||
        DEFAULT_DRIVER_SEARCH_RADIUS_METERS,
      100
    );

  const driverLimit =
    Math.min(
      Math.max(
        Number(limit) ||
          DEFAULT_DRIVER_LIMIT,
        1
      ),
      50
    );

  const rejectedIds =
    booking.rejectedDrivers ||
    [];

  const drivers =
    await User.aggregate([
      {
        $geoNear: {
          near: geo,
          distanceField:
            "distanceMeters",
          spherical: true,
          maxDistance:
            radius,
          key:
            "currentLocation.geo",
          query: {
            role: "driver",
            isActive: true,
            accountStatus:
              "active",
            isOnline: true,
            "driverProfile.isApproved":
              true,
            _id: {
              $nin:
                rejectedIds
            },
            currentRide: {
              $ne: null
            },
            /* V113 ADD-ONLY: seat based vehicle filter (preview too) */
            ...v113DriverVehicleQueryForBooking(
              booking.vehicleType
            )
          }
        }
      },
      {
        $limit:
          driverLimit
      },
      {
        $project: {
          name: 1,
          phone: 1,
          profileImage: 1,
          "driverProfile.vehicle":1,
          "driverProfile.legalName":1,
          "driverProfile.rating":1,
          "driverProfile.isApproved":1,
          currentLocation: 1,
          currentRide: 1,
          isAvailable: 1,
          distanceMeters: 1,
          distanceKm: {
            $divide: [
              "$distanceMeters",
              1000
            ]
          }
        }
      }
    ]);

  return drivers.map(
    (driver) => ({
      ...driver,
      previewOnly: true,
      actionsLocked: true,
      lockReason:
        "Current ride active. Ride complete hone ke baad action available hoga.",
      etaMinutes:
        Math.max(
          Math.ceil(
            Number(
              driver.distanceKm ||
                0
            ) * 3
          ),
          1
        )
    })
  );
}

/*
|--------------------------------------------------------------------------
| Dispatch Ride
|--------------------------------------------------------------------------
*/

async function dispatchRide({
  bookingId,
  radiusMeters =
    DEFAULT_DRIVER_SEARCH_RADIUS_METERS,
  limit =
    DEFAULT_DRIVER_LIMIT,
  timeoutSeconds =
    DEFAULT_DISPATCH_TIMEOUT_SECONDS
}) {
  const booking =
    await getBookingOrThrow(
      bookingId
    );

  if (
    ![
      "pending",
      "searching_driver"
    ].includes(
      booking.status
    )
  ) {
    throw new RideServiceError(
      "Ride cannot be dispatched in its current status",
      409,
      "DISPATCH_NOT_ALLOWED"
    );
  }

  if(!await Booking.exists({_id:booking._id,...lifecycle.notExpired()})) throw new RideServiceError("Ride request expired",409,"RIDE_REQUEST_UNAVAILABLE");
  const drivers =
    await findNearestDrivers({
      bookingId:
        booking._id,

      radiusMeters,
      limit
    });

  const previewDrivers =
    await findNearbyBusyDriversForPreview({
      bookingId:
        booking._id,
      radiusMeters,
      limit
    }).catch(
      () => []
    );

  const emitPreviewRequests = () => {
    for (const driver of previewDrivers) {
      safeEmit(
        emitRideRequest,
        {
          booking,
          driverId:
            driver._id,
          driver,
          data: {
            previewOnly: true,
            actionsLocked: true,
            lockReason:
              "Current ride active. Ride complete hone ke baad Accept / Reject available hoga.",
            distanceKm:
              driver.distanceKm ||
              0,
            etaMinutes:
              driver.etaMinutes ||
              0
          }
        }
      );
    }
  };

  if (!drivers.length) {
    booking.status =
      "searching_driver";

    if(!await Booking.findOneAndUpdate({_id:booking._id,driver:null,status:{$in:lifecycle.unaccepted},...lifecycle.notExpired()},{$set:{status:"searching_driver"}},{new:true}))throw new RideServiceError("Ride request changed",409,"RIDE_REQUEST_UNAVAILABLE");

    safeEmit(
      emitRideStatusUpdated,
      {
        booking,
        status:
          booking.status
      }
    );

    emitPreviewRequests();

    return {
      booking,
      drivers: [],
      previewDrivers,
      previewCount:
        previewDrivers.length,
      count: 0,

      message:
        "No available drivers found"
    };
  }

  const now =
    new Date();

  const expiresAt =
    addSeconds(
      now,
      Math.max(
        Number(timeoutSeconds) ||
          DEFAULT_DISPATCH_TIMEOUT_SECONDS,
        5
      )
    );

  booking.status =
    "searching_driver";

  booking.dispatchQueue =
    drivers.map(
      (driver) => ({
        driver:
          driver._id,

        notifiedAt:
          now,

        expiresAt,

        status:
          "pending",

        distanceKm:
          driver.distanceKm ||
          0,

        etaMinutes:
          driver.etaMinutes ||
          0
      })
    );

  if(!await Booking.findOneAndUpdate({_id:booking._id,driver:null,status:{$in:lifecycle.unaccepted},...lifecycle.notExpired()},{$set:{status:"searching_driver",dispatchQueue:booking.dispatchQueue}},{new:true}))throw new RideServiceError("Ride request changed",409,"RIDE_REQUEST_UNAVAILABLE");

  for (
    const driver of drivers
  ) {
    safeEmit(
      emitRideRequest,
      {
        booking,
        driverId:
          driver._id,

        driver
      }
    );

    /*
    |--------------------------------------------------------------------
    | Native Driver Ride Notification
    |--------------------------------------------------------------------
    | Socket foreground speed ke liye hai; Expo push background/killed app
    | ke liye. Category app me Accept / Reject action buttons register karti
    | hai. Push failure dispatch ko kabhi fail nahi karta.
    |--------------------------------------------------------------------
    */

    const pickupName =
      booking?.pickup?.address ||
      booking?.pickup?.name ||
      "Pickup";

    const dropName =
      booking?.dropoff?.address ||
      booking?.dropoff?.name ||
      "Drop";

    sendPushToUser(
      driver._id,
      {
        /* V115: customer name in the ride request (when known) */
        title: v115NameOf(booking?.customer, "")
          ? `🚕 New ride from ${v115NameOf(booking?.customer, "")}`
          : "🚕 New HimRideG Ride",
        body: `${pickupName} → ${dropName}`,
        categoryId: "HIMRIDEG_RIDE_REQUEST",
        data: {
          type: "ride_request",
          soundEvent: "ride_request",
          bookingId: String(booking._id),
          pickup: pickupName,
          drop: dropName
        }
      }
    ).catch((error) => {
      console.error(
        "[RideService push error]",
        error.message
      );
    });
  }

  emitPreviewRequests();

  safeEmit(
    emitRideStatusUpdated,
    {
      booking,
      status:
        booking.status
    }
  );

  return {
    booking,
    drivers,
    previewDrivers,
    previewCount:
      previewDrivers.length,
    count:
      drivers.length,

    expiresAt,

    message:
      "Ride dispatched successfully"
  };
}

/*
|--------------------------------------------------------------------------
| Driver Accept
|--------------------------------------------------------------------------
*/

async function acceptRideLegacy({
  bookingId,
  driverId
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  await getDriverOrThrow(
    driverObjectId
  );

  const booking =
    await Booking.findOne({
      _id: bookingObjectId,
      status: "searching_driver",

      driver: null,

      dispatchQueue: {
        $elemMatch: {
          driver:
            driverObjectId,

          status:
            "pending",

          expiresAt: {
            $gt: new Date()
          }
        }
      }
    }).select(
      "+rideStartOtp.otpHash"
    );

  if (!booking) {
    throw new RideServiceError(
      "Ride request is unavailable or expired",
      409,
      "RIDE_REQUEST_UNAVAILABLE"
    );
  }

  const busyDriver =
    await markDriverBusy(
      driverObjectId,
      bookingObjectId
    );

  if (!busyDriver) {
    throw new RideServiceError(
      "Driver is no longer available",
      409,
      "DRIVER_NOT_AVAILABLE"
    );
  }

  try {
    booking.driver =
      driverObjectId;

    booking.status =
      "accepted";

    booking.acceptedAt =
      new Date();

    // OTP must not exist at acceptance. The assigned driver generates it
    // only after reaching pickup and explicitly tapping Generate OTP.
    booking.rideStartOtp = null;

    booking.dispatchQueue.forEach(
      (request) => {
        if (
          request.driver
            .toString() ===
          driverObjectId.toString()
        ) {
          request.status =
            "accepted";
        } else if (
          request.status ===
          "pending"
        ) {
          request.status =
            "ignored";
        }
      }
    );

    await booking.save();

    const populated =
      await getBookingOrThrow(
        booking._id,
        {
          populate: true
        }
      );

    safeEmit(
      emitRideAccepted,
      {
        booking:
          populated,

        driverId:
          driverObjectId
      }
    );

    safeEmit(
      emitRideStatusUpdated,
      {
        booking:
          populated,

        status:
          populated.status
      }
    );

    safePush(populated.customer, {
      /* V115: English + driver name */
      title: `${v115NameOf(populated.driver, "Your driver")} accepted your ride 🚕`,
      body: `${v115NameOf(populated.driver, "Your driver")} will send the fare shortly.`,
      data: {
        type: "ride_accepted",
        soundEvent: "driver_accepted_customer",
        role: "customer",
        bookingId: String(populated._id),
        status: populated.status
      }
    });

    safePush(driverObjectId, {
      /* V115: English + customer name */
      title: `Ride accepted — ${v115NameOf(populated.customer, "Customer")}`,
      body: `Send your fare to ${v115NameOf(populated.customer, "the customer")}.`,
      data: {
        type: "ride_accepted",
        soundEvent: "fare_initial",
        role: "driver",
        bookingId: String(populated._id),
        status: populated.status
      }
    });

    return {
      booking:
        populated
    };
  } catch (error) {
    await releaseDriver(
      driverObjectId,
      bookingObjectId
    );

    throw error;
  }
}

/*
|--------------------------------------------------------------------------
| Driver Reject
|--------------------------------------------------------------------------
*/

async function rejectRide({
  bookingId,
  driverId
}) {
  const booking =
    await getBookingOrThrow(
      bookingId
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  if (
    booking.status !==
    "searching_driver"
  ) {
    throw new RideServiceError(
      "Ride request cannot be rejected now",
      409,
      "REJECTION_NOT_ALLOWED"
    );
  }

  const request =
    booking.dispatchQueue.find(
      (item) =>
        item.driver
          .toString() ===
        driverObjectId.toString()
    );

  if (!request) {
    throw new RideServiceError(
      "Ride request was not sent to this driver",
      404,
      "DRIVER_REQUEST_NOT_FOUND"
    );
  }

  request.status =
    "rejected";

  booking.addRejectedDriver(
    driverObjectId
  );

  await booking.save();

  safeEmit(
    emitRideRejected,
    {
      booking,
      driverId:
        driverObjectId
    }
  );

  return {
    booking,
    driverId:
      driverObjectId
  };
}

/*
|--------------------------------------------------------------------------
| Expire Driver Requests
|--------------------------------------------------------------------------
*/

async function expireDriverRequests(
  bookingId
) {
  const booking =
    await getBookingOrThrow(
      bookingId
    );

  if (
    booking.status !==
    "searching_driver"
  ) {
    return null;
  }

  const now =
    new Date();

  let changed =
    false;

  booking.dispatchQueue.forEach(
    (request) => {
      if (
        request.status ===
          "pending" &&
        request.expiresAt &&
        request.expiresAt <=
          now
      ) {
        request.status =
          "expired";

        changed = true;
      }
    }
  );

  if (!changed) {
    return {
      booking,
      expiredCount: 0
    };
  }

  await booking.save();

  const expiredCount =
    booking.dispatchQueue.filter(
      (request) =>
        request.status ===
        "expired"
    ).length;

  return {
    booking,
    expiredCount
  };
}

/*
|--------------------------------------------------------------------------
| Driver Arriving
|--------------------------------------------------------------------------
*/

async function markDriverArriving({
  bookingId,
  driverId
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  const booking =
    await Booking.findOne({
      _id: bookingObjectId,
      driver: driverObjectId,

      status: {
        $in: [
          "driver_assigned",
          "accepted",
          "fare_offered",
          "negotiating",
          "fare_accepted"
        ]
      }
    });

  if (!booking) {
    throw new RideServiceError(
      "Driver cannot mark arriving for this ride",
      409,
      "ARRIVING_NOT_ALLOWED"
    );
  }

  if(lifecycle.isUpcoming(booking)) throw new RideServiceError("Scheduled ride is not activated yet",409,"SCHEDULE_NOT_ACTIVE");
  if(booking.fareStatus!=="fare_accepted") throw new RideServiceError("Final fare must be accepted",409,"FINAL_FARE_NOT_ACCEPTED");
  const finalFare = Number(
    booking.fare?.finalFare ||
      booking.finalFare ||
      booking.negotiatedFare ||
      booking.driverOfferedFare ||
      0
  );

  if (
    !Number.isFinite(finalFare) ||
    finalFare <= 0
  ) {
    throw new RideServiceError(
      "Final fare accept hone ke baad hi pickup ke liye ja sakte ho",
      409,
      "FINAL_FARE_NOT_ACCEPTED"
    );
  }

  booking.status =
    "driver_arriving";

  booking.driverArrivingAt =
    new Date();

  await booking.save();

  const populatedBooking =
    await Booking.findById(
      booking._id
    )
      .populate(
        "customer",
        "name phone profileImage"
      )
      .populate(
        "driver",
        "name phone profileImage driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides currentLocation"
      );

  safeEmit(
    emitDriverArriving,
    {
      booking:
        populatedBooking
    }
  );

  safeEmit(
    emitRideStatusUpdated,
    {
      booking:
        populatedBooking,

      status:
        populatedBooking.status
    }
  );

  safePush(populatedBooking.customer, {
    /* V115: English + driver name */
    title: `${v115NameOf(populatedBooking.driver, "Your driver")} is coming to pickup 🚕`,
    body: `Fare locked. ${v115NameOf(populatedBooking.driver, "Your driver")} is on the way to your pickup point.`,
    data: {
      type: "driver_arriving",
      soundEvent: "driver_arriving",
      role: "customer",
      bookingId: String(populatedBooking._id),
      status: populatedBooking.status
    }
  });

  return populatedBooking;
}

/*
|--------------------------------------------------------------------------
| Driver Arrived
|--------------------------------------------------------------------------
*/

async function markDriverArrived({
  bookingId,
  driverId
}) {
  /*
  | Arrival only moves the ride into driver_arrived state and clears any stale
  | legacy OTP. A fresh OTP is created only when the assigned driver explicitly
  | taps Generate OTP after reaching the customer.
  */

  const booking =
    await Booking.findOneAndUpdate(
      {
        _id: objectId(
          bookingId,
          "Booking ID"
        ),

        driver: objectId(
          driverId,
          "Driver ID"
        ),

        status: {
          $in: [
            "driver_arriving"
          ]
        }
      },

      {
        $set: {
          status:
            "driver_arrived",

          driverArrivedAt:
            new Date(),

          rideStartOtp: null
        }
      },

      {
        new: true,
        runValidators: true
      }
    )
      .populate(
        "customer",
        "name phone profileImage"
      )
      .populate(
        "driver",
        "name phone profileImage driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides currentLocation"
      );

  if (!booking) {
    throw new RideServiceError(
      "Driver cannot mark arrived for this ride",
      409,
      "ARRIVED_NOT_ALLOWED"
    );
  }

  /* Arrival notification is status-only. No plain OTP exists until the
     assigned driver explicitly generates one after arrival. */
  safeEmit(
    emitDriverArrived,
    {
      booking
    }
  );

  safeEmit(
    emitRideStatusUpdated,
    {
      booking,
      status:
        booking.status
    }
  );

  safePush(booking.customer, {
    /* V115: English + driver name */
    title: `${v115NameOf(booking.driver, "Your driver")} has arrived`,
    body: `${v115NameOf(booking.driver, "Your driver")} is at your pickup point. Share the ride OTP when you meet.`,
    data: {
      type: "driver_arrived",
      soundEvent: "driver_arrived",
      role: "customer",
      bookingId: String(booking._id),
      status: booking.status
    }
  });

  return booking;
}

/*
|--------------------------------------------------------------------------
| Verify Start OTP
|--------------------------------------------------------------------------
*/

async function verifyRideStartOtp({
  bookingId,
  driverId,
  otp
}) {
  const booking =
    await getBookingOrThrow(
      bookingId,
      {
        includeOtpHash:
          true
      }
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  if (
    !booking.driver ||
    booking.driver.toString() !==
      driverObjectId.toString()
  ) {
    throw new RideServiceError(
      "You are not assigned to this ride",
      403,
      "DRIVER_NOT_ASSIGNED"
    );
  }

  if (
    booking.status !==
    "driver_arrived"
  ) {
    throw new RideServiceError(
      "OTP can only be verified after driver arrival",
      409,
      "OTP_VERIFICATION_NOT_ALLOWED"
    );
  }

  if (
    booking.rideStartOtp
      ?.verified
  ) {
    return booking;
  }

  if (
    !booking.rideStartOtp
      ?.otpHash
  ) {
    throw new RideServiceError(
      "Ride OTP has not been generated",
      409,
      "OTP_NOT_GENERATED"
    );
  }

  if (
    !booking.rideStartOtp
      .expiresAt ||
    booking.rideStartOtp
      .expiresAt <
      new Date()
  ) {
    throw new RideServiceError(
      "Ride OTP has expired",
      410,
      "OTP_EXPIRED"
    );
  }

  if (
    booking.rideStartOtp
      .attempts >=
    booking.rideStartOtp
      .maxAttempts
  ) {
    throw new RideServiceError(
      "Maximum OTP attempts exceeded",
      429,
      "OTP_ATTEMPTS_EXCEEDED"
    );
  }

  const suppliedOtp =
    text(otp);

  if (!suppliedOtp) {
    throw new RideServiceError(
      "OTP is required",
      400,
      "OTP_REQUIRED"
    );
  }

  const matched =
    await bcrypt.compare(
      suppliedOtp,
      booking.rideStartOtp
        .otpHash
    );

  if (!matched) {
    booking.rideStartOtp
      .attempts += 1;

    await booking.save();

    throw new RideServiceError(
      "Incorrect ride OTP",
      400,
      "INVALID_RIDE_OTP"
    );
  }

  booking.rideStartOtp
    .verified = true;

  booking.rideStartOtp
    .verifiedAt =
    new Date();

  booking.rideStartOtp
    .recoveryCiphertext =
    null;

  booking.rideStartOtp
    .recoveryIv =
    null;

  booking.rideStartOtp
    .recoveryTag =
    null;

  await booking.save();

  const safeBooking =
    await getBookingOrThrow(
      booking._id,
      {
        populate: true
      }
    );

  safeEmit(
    emitRideOtpVerified,
    {
      booking:
        safeBooking,
      driverId:
        driverObjectId
    }
  );

  /*
  | V95: OTP sahi = ride turant start (Ola/Uber jaisa). Customer ko
  | ride:started + "Ride Started" push turant milta hai, OTP popup band.
  | Start fail ho to purana flow (driver Start dabaye) waise hi chalega.
  */
  try {
    const startedBooking =
      await startRide({
        bookingId: safeBooking._id,
        driverId: driverObjectId
      });

    if (startedBooking) {
      return startedBooking;
    }
  } catch (autoStartError) {
    console.warn("[V95] auto start after OTP failed:", autoStartError?.message || autoStartError);
  }

  return safeBooking;
}

/*
|--------------------------------------------------------------------------
| Customer OTP Recovery
|--------------------------------------------------------------------------
|
| This endpoint never generates or regenerates an OTP. It returns the SAME
| already-generated OTP only to the booking customer while the driver is at
| pickup, the OTP is unverified, and it is still valid.
|--------------------------------------------------------------------------
*/

async function getCustomerRideStartOtp({
  bookingId,
  customerId
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const customerObjectId =
    objectId(
      customerId,
      "Customer ID"
    );

  const booking =
    await Booking.findOne({
      _id:
        bookingObjectId,
      customer:
        customerObjectId,
      status: {
        $in: [
          "driver_arrived",
          "arrived"
        ]
      }
    }).select(
      [
        "customer",
        "driver",
        "status",
        "rideStartOtp.expiresAt",
        "rideStartOtp.verified",
        "rideStartOtp.verifiedAt",
        "+rideStartOtp.recoveryCiphertext",
        "+rideStartOtp.recoveryIv",
        "+rideStartOtp.recoveryTag"
      ].join(" ")
    );

  if (!booking) {
    throw new RideServiceError(
      "Ride OTP is not available for this customer",
      404,
      "OTP_RECOVERY_NOT_AVAILABLE"
    );
  }

  if (
    booking.rideStartOtp
      ?.verified
  ) {
    return {
      otpGenerated: true,
      verified: true,
      expired: false,
      otp: "",
      otpExpiresAt:
        booking.rideStartOtp
          ?.expiresAt ||
        null
    };
  }

  const otpExpiresAt =
    booking.rideStartOtp
      ?.expiresAt ||
    null;

  const expired =
    Boolean(
      otpExpiresAt &&
      new Date(
        otpExpiresAt
      ).getTime() <=
        Date.now()
    );

  if (expired) {
    return {
      otpGenerated: true,
      verified: false,
      expired: true,
      otp: "",
      otpExpiresAt
    };
  }

  const plainOtp =
    decryptRideOtpForCustomer({
      bookingId:
        booking._id,
      recoveryCiphertext:
        booking.rideStartOtp
          ?.recoveryCiphertext,
      recoveryIv:
        booking.rideStartOtp
          ?.recoveryIv,
      recoveryTag:
        booking.rideStartOtp
          ?.recoveryTag
    });

  return {
    otpGenerated:
      Boolean(plainOtp),
    verified: false,
    expired: false,
    otp:
      plainOtp,
    otpExpiresAt
  };
}

/*
|--------------------------------------------------------------------------
| Regenerate Start OTP
|--------------------------------------------------------------------------
*/

async function regenerateRideStartOtp({
  bookingId,
  userId,
  role
}) {
  const booking =
    await getBookingOrThrow(
      bookingId,
      {
        includeOtpHash:
          true
      }
    );

  const currentUserId =
    objectId(
      userId,
      "User ID"
    );

  if (
    role !== "driver" ||
    !booking.driver ||
    booking.driver
      .toString() !==
      currentUserId.toString()
  ) {
    throw new RideServiceError(
      "OTP regeneration access denied",
      403,
      "OTP_ACCESS_DENIED"
    );
  }

  if (
    ![
      "driver_arrived",
      "arrived"
    ].includes(
      booking.status
    )
  ) {
    throw new RideServiceError(
      "OTP cannot be regenerated at this stage",
      409,
      "OTP_REGENERATION_NOT_ALLOWED"
    );
  }

  const otp =
    generateOtp(4);

  const otpHash =
    await bcrypt.hash(
      otp,
      10
    );

  const otpExpiresAt =
    addMinutes(
      new Date(),
      DEFAULT_OTP_EXPIRY_MINUTES
    );

  const recoveryPayload =
    encryptRideOtpForCustomer({
      bookingId:
        booking._id,
      otp
    });

  booking.rideStartOtp = {
    otpHash,
    ...recoveryPayload,
    expiresAt:
      otpExpiresAt,
    attempts: 0,
    maxAttempts:
      MAX_OTP_ATTEMPTS,
    verified: false,
    verifiedAt: null
  };

  await booking.save();

  const safeBooking =
    await getBookingOrThrow(
      booking._id,
      {
        populate: true
      }
    );

  safeEmit(
    emitRideOtpGenerated,
    {
      booking:
        safeBooking,
      rideStartOtp:
        otp,
      otpExpiresAt
    }
  );

  if (String(safeBooking.status || "").toLowerCase() === "driver_arrived") {
    safePush(safeBooking.customer, {
      title: `Ride Start OTP: ${otp}`,
      body: `Share OTP ${otp} with ${v115NameOf(safeBooking.driver, "your driver")} when you meet.`,
      data: {
        type: "ride_otp",
        role: "customer",
        bookingId: String(safeBooking._id),
        otp,
        otpExpiresAt
      }
    });
  }

  // Never return the plain OTP or encrypted recovery material to the driver.
  return {
    booking:
      safeBooking,
    otpGenerated: true,
    otpExpiresAt
  };
}

/*
|--------------------------------------------------------------------------
| Start Ride
|--------------------------------------------------------------------------
*/

async function startRide({
  bookingId,
  driverId
}) {
  const booking =
    await Booking.findOne({
      _id: objectId(
        bookingId,
        "Booking ID"
      ),

      driver: objectId(
        driverId,
        "Driver ID"
      ),

      status:
        "driver_arrived"
    }).select(
      "+rideStartOtp.otpHash"
    );

  if (!booking) {
    /*
    | V95: OTP verify par ride auto-start ho chuki ho to (website/app ka
    | baad wala /start call) error nahi, wahi started ride wapas do.
    */
    const alreadyStarted =
      await Booking.findOne({
        _id: objectId(bookingId, "Booking ID"),
        driver: objectId(driverId, "Driver ID"),
        status: "started"
      });

    if (alreadyStarted) {
      return getBookingOrThrow(alreadyStarted._id, { populate: true });
    }

    throw new RideServiceError(
      "Ride cannot be started",
      409,
      "RIDE_START_NOT_ALLOWED"
    );
  }

  if (
    !booking.rideStartOtp
      ?.verified
  ) {
    throw new RideServiceError(
      "Verify customer OTP before starting ride",
      409,
      "OTP_NOT_VERIFIED"
    );
  }

  booking.status =
    "started";

  booking.startedAt =
    new Date();

  await booking.save();

  const populated =
    await getBookingOrThrow(
      booking._id,
      {
        populate: true
      }
    );

  safeEmit(
    emitRideStarted,
    {
      booking:
        populated
    }
  );

  safeEmit(
    emitRideStatusUpdated,
    {
      booking:
        populated,

      status:
        populated.status
    }
  );

  safePush(populated.customer, {
    title: "Ride Started 🚕",
    /* V115: English */
    body: `Your ride with ${v115NameOf(populated.driver, "your driver")} has started. Track it live to your drop.`,
    data: {
      type: "ride_started",
      soundEvent: "ride_started",
      role: "customer",
      bookingId: String(populated._id),
      status: populated.status
    }
  });

  return populated;
}

/*
|--------------------------------------------------------------------------
| Update Driver Location
|--------------------------------------------------------------------------
*/

async function updateDriverLocation({
  bookingId,
  driverId,
  latitude,
  longitude,
  heading = null,
  speed = null,
  accuracy = null
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  const lat =
    numberValue(
      latitude,
      "Latitude",
      {
        required: true,
        minimum: -90,
        maximum: 90
      }
    );

  const lng =
    numberValue(
      longitude,
      "Longitude",
      {
        required: true,
        minimum: -180,
        maximum: 180
      }
    );

  const now =
    new Date();

  const location = {
    latitude: lat,
    longitude: lng,

    geo: {
      type: "Point",
      coordinates: [
        lng,
        lat
      ]
    },

    heading:
      heading === null
        ? null
        : Number(heading),

    speed:
      speed === null
        ? null
        : Number(speed),

    accuracy:
      accuracy === null
        ? null
        : Number(accuracy),

    updatedAt: now
  };

  /*
  |--------------------------------------------------------------------------
  | Phase 2 Redis Live-Location Fast Path — SAFE FALLBACK
  |--------------------------------------------------------------------------
  | Redis ready ho to every 5-second GPS ping par MongoDB ko write nahi karte.
  | Latest point Redis me cache hota hai aur MongoDB persistence interval par
  | hoti hai. Redis/cache error par result null aata hai aur original MongoDB
  | implementation immediately below unchanged fallback ke roop me chalti hai.
  */

  const scalableAllowedStatuses = [
    "accepted",
    "fare_offered",
    "negotiating",
    "fare_accepted",
    "driver_arriving",
    "driver_arrived",
    "started"
  ];

  const scalableLocationResult =
    await updateRideLocationScalable({
      bookingId:
        bookingObjectId,

      driverId:
        driverObjectId,

      location,

      allowedStatuses:
        scalableAllowedStatuses
    });

  if (
    scalableLocationResult?.handled
  ) {
    if (
      !scalableLocationResult.allowed ||
      !scalableLocationResult.booking
    ) {
      throw new RideServiceError(
        "Driver cannot update this ride location",
        409,
        "LOCATION_UPDATE_NOT_ALLOWED"
      );
    }

    safeEmit(
      emitDriverLocationUpdated,
      {
        booking:
          scalableLocationResult.booking,

        driverId:
          driverObjectId,

        location
      }
    );

    return scalableLocationResult.booking;
  }

  const booking =
    await Booking.findOneAndUpdate(
      {
        _id:
          bookingObjectId,

        driver:
          driverObjectId,

        status: {
          $in: [
            "accepted",
            "fare_offered",
            "negotiating",
            "fare_accepted",
            "driver_arriving",
            "driver_arrived",
            "started"
          ]
        }
      },

      {
        $set: {
          driverLocation:
            location
        }
      },

      {
        new: true,
        runValidators: true
      }
    );

  if (!booking) {
    throw new RideServiceError(
      "Driver cannot update this ride location",
      409,
      "LOCATION_UPDATE_NOT_ALLOWED"
    );
  }

  await User.updateOne(
    {
      _id:
        driverObjectId,

      role:
        "driver"
    },

    {
      $set: {
        currentLocation:
          location,

        lastSeenAt:
          now
      }
    }
  );

  safeEmit(
    emitDriverLocationUpdated,
    {
      booking,
      driverId:
        driverObjectId,
      location
    }
  );

  return booking;
}

/*
|--------------------------------------------------------------------------
| Complete Ride
|--------------------------------------------------------------------------
*/

async function completeRide({
  bookingId,
  driverId,
  actualDistanceKm = null,
  actualDurationMinutes = null,
  finalFare = null
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  const update = {
    status:
      "completed",

    completedAt:
      new Date()
  };

  if (
    actualDistanceKm !==
      null &&
    Number.isFinite(
      Number(
        actualDistanceKm
      )
    ) &&
    Number(
      actualDistanceKm
    ) >= 0
  ) {
    update.actualDistanceKm =
      Number(
        actualDistanceKm
      );
  }

  if (
    actualDurationMinutes !==
      null &&
    Number.isFinite(
      Number(
        actualDurationMinutes
      )
    ) &&
    Number(
      actualDurationMinutes
    ) >= 0
  ) {
    update.actualDurationMinutes =
      Number(
        actualDurationMinutes
      );
  }

  // Legacy clients may still send finalFare; ignore it. Accepted locked fare is authoritative.

  const booking =
    await Booking.findOneAndUpdate(
      {
        _id:
          bookingObjectId,

        driver:
          driverObjectId,

        status:
          "started"
      },

      {
        $set:
          update
      },

      {
        new: true,
        runValidators: true
      }
    )
      .populate(
        "customer",
        "name phone profileImage"
      )
      .populate(
        "driver",
        "name phone profileImage driverProfile.vehicle driverProfile.legalName driverProfile.isApproved driverProfile.approvalStatus driverProfile.rating driverProfile.ratingCount driverProfile.completedRides currentLocation"
      );

  if (!booking) {
    throw new RideServiceError(
      "Only a started ride can be completed",
      409,
      "RIDE_COMPLETION_NOT_ALLOWED"
    );
  }

  await User.findOneAndUpdate(
    {
      _id:
        driverObjectId,

      role:
        "driver",

      currentRide:
        bookingObjectId
    },

    {
      $set: {
        /*
        | ADD-ONLY payment gate: completed but unpaid ride remains the driver's
        | currentRide, so refresh/reconnect cannot unlock a new ride early.
        | walletService.settleRidePayment() releases it after PAID.
        */
        currentRide: bookingObjectId,
        isAvailable: false,
        lastSeenAt:
          new Date()
      },

      $inc: {
        "driverProfile.totalRides":
          1,

        "driverProfile.completedRides":
          1
      }
    },

    {
      new: true
    }
  );

  /*
  |--------------------------------------------------------------------------
  | Wallet Settlement
  |--------------------------------------------------------------------------
  | Ride completion sirf ride status complete karta hai. Wallet tabhi settle
  | hoga jab online payment verify ho ya cash payment backend-authoritatively
  | customer Payment Done / driver Cash Received se confirm ho.
  | Isse failed/unpaid payment par fake earning/duplicate balance nahi banta.
  */

  // ADD-ONLY: Advance/Scheduled Pay Now ride pe payment pehle ho sakti hai.
  // Driver earning ride complete hone se pehle credit nahi hoti; completion
  // ke waqt paid booking ko idempotent wallet settlement milta hai.
  if (booking.paymentStatus === "paid") {
    try {
      await walletService.settleRidePayment(booking._id);
    } catch (settlementError) {
      console.error("[completeRide prepaid settlement]", settlementError.message);
    }
  }

  safeEmit(
    emitRideCompleted,
    {
      booking
    }
  );

  safeEmit(
    emitRideStatusUpdated,
    {
      booking,
      status:
        booking.status
    }
  );

  const completedFare = Number(
    booking.finalFare || booking?.fare?.finalFare || booking.driverOfferedFare || 0
  );

  safePush(booking.customer, {
    title: "Ride Completed ✅",
    body: booking.paymentStatus === "paid"
      ? `Ride completed. Payment of ₹${completedFare} was successful.`
      : `Ride completed. Final fare ₹${completedFare}. Please choose a payment method.`,
    data: {
      type: "ride_completed",
      soundEvent: booking.paymentStatus === "paid" ? "ride_completed" : "payment_required",
      role: "customer",
      bookingId: String(booking._id),
      status: booking.status,
      fare: completedFare,
      paymentStatus: booking.paymentStatus
    }
  });

  safePush(booking.driver, {
    title: "Ride Completed",
    body: booking.paymentStatus === "paid"
      ? `₹${completedFare} payment received.`
      : `Ride completed. ₹${completedFare} payment confirmation is pending.`,
    data: {
      type: "ride_completed",
      soundEvent: "ride_completed",
      role: "driver",
      bookingId: String(booking._id),
      status: booking.status,
      fare: completedFare,
      paymentStatus: booking.paymentStatus
    }
  });

  return booking;
}

/*
|--------------------------------------------------------------------------
| Launch V3 — Driver Release Unconfirmed Ride
|--------------------------------------------------------------------------
|
| Driver ne request accept kar li lekin customer response nahi de raha,
| final fare lock nahi hui, ya ride confirm nahi hui. Is endpoint se poori
| customer booking cancel nahi hoti. Current driver release hota hai aur
| booking dobara nearest available drivers ko dispatch hoti hai.
|
*/
async function driverReleaseRide({
  bookingId,
  driverId,
  reason = ""
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  const booking =
    await Booking.findOne({
      _id:
        bookingObjectId,

      driver:
        driverObjectId,

      status: {
        $in: [
          "driver_assigned",
          "accepted",
          "fare_offered",
          "negotiating"
        ]
      }
    }).select(
      "+rideStartOtp.otpHash"
    );

  if (!booking) {
    throw new RideServiceError(
      "Sirf unconfirmed accepted ride ko release kar sakte ho",
      409,
      "DRIVER_RELEASE_NOT_ALLOWED"
    );
  }

  const cleanReason =
    text(
      reason,
      "Customer not responding"
    );

  booking.driverReleaseHistory.push({
    driver:
      driverObjectId,

    reason:
      cleanReason,

    releasedAt:
      new Date()
  });

  booking.addRejectedDriver(
    driverObjectId
  );

  booking.driver =
    null;

  booking.status =
    "searching_driver";

  booking.acceptedAt =
    null;

  booking.driverArrivingAt =
    null;

  booking.driverArrivedAt =
    null;

  booking.rideStartOtp = {
    otpHash:
      null,

    expiresAt:
      null,

    attempts:
      0,

    maxAttempts:
      MAX_OTP_ATTEMPTS,

    verified:
      false,

    verifiedAt:
      null
  };

  /*
  |--------------------------------------------------------------------------
  | Active fare proposal reset
  |--------------------------------------------------------------------------
  |
  | History fields object me rahe sakte hain, lekin next driver ke saath
  | current negotiation zero se start hogi.
  |
  */

  booking.driverOfferedFare =
    null;

  booking.customerCounterFare =
    null;

  booking.driverFinalFareProposal =
    null;

  booking.finalFare =
    null;

  booking.fareStatus =
    "not_offered";

  booking.fareOfferedBy =
    null;

  booking.fareOfferCount =
    0;

  booking.fareOfferedAt =
    null;

  booking.fareAcceptedAt =
    null;

  booking.commissionPolicyLockedAt =
    null;

  if (booking.fare) {
    booking.fare.finalFare =
      0;

    booking.fare.platformFee =
      0;
  }

  booking.platformCommissionAmount =
    0;

  booking.driverPayableAmount =
    0;

  booking.dispatchQueue.forEach(
    (request) => {
      if (
        String(
          request.driver
        ) ===
        String(
          driverObjectId
        )
      ) {
        request.status =
          "rejected";
      }
    }
  );

  booking.expiresAt = lifecycle.expireAt(booking.bookingMode,booking.travelDate,booking.createdAt);

  await booking.save();

  await releaseDriver(
    driverObjectId,
    bookingObjectId
  );

  await User.updateOne(
    {
      _id:
        driverObjectId,

      role:
        "driver"
    },

    {
      $inc: {
        "driverProfile.cancelledRides":
          1
      }
    }
  );

  socketEvents.emitBookingEvent({
    booking,

    eventName:
      "ride:driver-released",

    message:
      "Driver ne unconfirmed ride release ki. Naya driver search ho raha hai.",

    status:
      booking.status,

    metadata: {
      previousDriverId:
        driverObjectId,

      reason:
        cleanReason
    },

    sendToDriver:
      true,

    sendToCustomer:
      true,

    sendToAdmins:
      true
  });

  safeEmit(
    emitRideStatusUpdated,
    {
      booking,

      status:
        booking.status
    }
  );

  let dispatchResult =
    null;

  try {
    dispatchResult =
      await dispatchRide({
        bookingId:
          booking._id
      });
  } catch (dispatchError) {
    console.error(
      "[driverReleaseRide re-dispatch]",
      dispatchError.message
    );
  }

  const populated =
    await getBookingOrThrow(
      booking._id,
      {
        populate: true
      }
    );

  return {
    booking:
      populated,

    dispatch:
      dispatchResult
  };
}


/*
|--------------------------------------------------------------------------
| Cancel Ride
|--------------------------------------------------------------------------
*/

async function cancelRide({
  bookingId,
  userId,
  role,
  reason = "",
  cancellationCharge = 0
}) {
  const booking =
    await getBookingOrThrow(
      bookingId
    );

  const currentUserId =
    objectId(
      userId,
      "User ID"
    );

  if (
    [
      "completed",
      "cancelled",
      "expired"
    ].includes(
      booking.status
    )
  ) {
    throw new RideServiceError(
      "This ride cannot be cancelled",
      409,
      "CANCELLATION_NOT_ALLOWED"
    );
  }

  let cancelledBy;

  if (role === "customer") {
    if (
      booking.customer
        .toString() !==
      currentUserId.toString()
    ) {
      throw new RideServiceError(
        "You cannot cancel this ride",
        403,
        "CANCELLATION_ACCESS_DENIED"
      );
    }

    if (
      !CUSTOMER_CANCELLABLE_STATUSES
        .includes(
          booking.status
        )
    ) {
      throw new RideServiceError(
        "Customer cannot cancel ride at this stage",
        409,
        "CUSTOMER_CANCELLATION_NOT_ALLOWED"
      );
    }

    cancelledBy =
      "customer";
  } else if (
    role === "driver"
  ) {
    if (
      !booking.driver ||
      booking.driver
        .toString() !==
        currentUserId.toString()
    ) {
      throw new RideServiceError(
        "You are not assigned to this ride",
        403,
        "DRIVER_NOT_ASSIGNED"
      );
    }

    if (
      !DRIVER_CANCELLABLE_STATUSES
        .includes(
          booking.status
        )
    ) {
      throw new RideServiceError(
        "Driver cannot cancel ride at this stage",
        409,
        "DRIVER_CANCELLATION_NOT_ALLOWED"
      );
    }

    cancelledBy =
      "driver";
  } else if (
    role === "admin"
  ) {
    cancelledBy =
      "admin";
  } else {
    throw new RideServiceError(
      "Invalid cancellation role",
      403,
      "INVALID_ROLE"
    );
  }

  const assignedDriver =
    booking.driver;

  booking.status =
    "cancelled";

  booking.cancellation = {
    cancelledBy,

    reason:
      text(reason),

    charge: 0,

    cancelledAt:
      new Date()
  };

  const cancelled=await Booking.findOneAndUpdate({_id:booking._id,status:{$in:lifecycle.BEFORE_START},driver:booking.driver,paymentStatus:{$ne:"paid"}},{$set:{status:"cancelled",cancellation:booking.cancellation,platformCommissionPercent:0,platformCommissionAmount:0,driverPayableAmount:0,"fare.platformFee":0}},{new:true});
  if(!cancelled)throw new RideServiceError("Ride changed; refresh before cancelling",409,"CANCELLATION_NOT_ALLOWED");

  if (assignedDriver) {
    await releaseDriver(
      assignedDriver,
      booking._id
    );

    if (
      cancelledBy ===
      "driver"
    ) {
      await User.updateOne(
        {
          _id:
            assignedDriver,

          role:
            "driver"
        },

        {
          $inc: {
            "driverProfile.cancelledRides":
              1
          }
        }
      );
    }
  }

  safeEmit(
    emitRideCancelled,
    {
      booking:cancelled,
      cancelledBy,
      reason:
        booking.cancellation
          .reason
    }
  );

  safeEmit(
    emitRideStatusUpdated,
    {
      booking:cancelled,
      status:
        cancelled.status
    }
  );

  return cancelled;
}

/*
|--------------------------------------------------------------------------
| V62 — Auto Cancel Pre-Confirmation Ride On 10 Minute No Response
|--------------------------------------------------------------------------
| Any side can disappear, close browser, lose network, or simply not answer.
| The backend is authoritative: after 10 minutes of inactivity in the current
| negotiation stage the booking is cancelled and the assigned driver is
| released automatically. Multiple server instances are safe because each
| candidate is claimed with an atomic status/fareStatus/timestamp match.
|--------------------------------------------------------------------------
*/
async function sweepNoResponseRides({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - NO_RESPONSE_TIMEOUT_MS);

  const candidates = await Booking.find({
    bookingMode:{$ne:"schedule"},
    driver: { $ne: null },
    status: { $in: ["accepted", "driver_assigned", "fare_offered", "negotiating"] },
    fareStatus: { $ne: "fare_accepted" },
    $or: [
      {
        status: { $in: ["accepted", "driver_assigned"] },
        fareStatus: "not_offered",
        acceptedAt: { $lte: cutoff }
      },
      {
        status: "fare_offered",
        fareStatus: "driver_offered",
        fareOfferedAt: { $lte: cutoff }
      },
      {
        status: "negotiating",
        fareStatus: { $in: ["customer_countered", "driver_final"] },
        fareOfferedAt: { $lte: cutoff }
      }
    ]
  })
    .select("_id customer driver status fareStatus acceptedAt fareOfferedAt cancellation")
    .limit(NO_RESPONSE_SWEEP_LIMIT);

  let cancelled = 0;

  for (const candidate of candidates) {
    const stage = getNoResponseStage(candidate);
    const anchor = stage?.anchor ? new Date(stage.anchor) : null;

    if (!stage || !anchor || !Number.isFinite(anchor.getTime())) {
      continue;
    }

    if (anchor.getTime() > cutoff.getTime()) {
      continue;
    }

    const driverId = candidate.driver;
    const customerId = candidate.customer;
    const reason =
      stage.waitingFor === "customer"
        ? `${NO_RESPONSE_TIMEOUT_MINUTES} minute tak customer response nahi aaya. Ride automatically cancel ho gayi.`
        : `${NO_RESPONSE_TIMEOUT_MINUTES} minute tak driver response nahi aaya. Ride automatically cancel ho gayi.`;

    const exactAnchorField =
      stage.stage === "driver_initial_fare" ? "acceptedAt" : "fareOfferedAt";

    const claimed = await Booking.findOneAndUpdate(
      {
        _id: candidate._id,
        driver: driverId,
        status: candidate.status,
        fareStatus: candidate.fareStatus,
        [exactAnchorField]: anchor
      },
      {
        $set: {
          status: "cancelled",
          "cancellation.cancelledBy": "system",
          "cancellation.reason": reason,
          "cancellation.charge": 0,
          "cancellation.cancelledAt": now
        }
      },
      { new: true }
    );

    if (!claimed) {
      continue;
    }

    if (driverId) {
      await releaseDriver(driverId, claimed._id);
    }

    safeEmit(emitRideCancelled, {
      booking: claimed,
      cancelledBy: "system",
      reason
    });

    safeEmit(emitRideStatusUpdated, {
      booking: claimed,
      status: claimed.status
    });

    safePush(customerId, {
      title: "Ride Auto Cancelled",
      body: reason,
      data: {
        type: "ride_cancelled",
        soundEvent: "ride_cancelled",
        role: "customer",
        bookingId: String(claimed._id),
        status: "cancelled",
        reason: "no_response_timeout"
      }
    });

    safePush(driverId, {
      title: "Ride Released",
      body: `${reason} Aap next ride ke liye available hain.`,
      data: {
        type: "ride_cancelled",
        soundEvent: "ride_cancelled",
        role: "driver",
        bookingId: String(claimed._id),
        status: "cancelled",
        reason: "no_response_timeout"
      }
    });

    cancelled += 1;
  }

  return {
    scanned: candidates.length,
    cancelled,
    timeoutMinutes: NO_RESPONSE_TIMEOUT_MINUTES
  };
}

/*
|--------------------------------------------------------------------------
| Expire Booking
|--------------------------------------------------------------------------
*/

// One-day lifetime only for unaccepted Ride Now or scheduled rides not started.
async function expireBooking(bookingId,now=new Date()) {
  const booking=await Booking.findOneAndUpdate({_id:objectId(bookingId,"Booking ID"),...lifecycle.dueForExpiration(now),paymentStatus:{$ne:"paid"}},{$set:{status:"expired",platformCommissionPercent:0,platformCommissionAmount:0,driverPayableAmount:0,"fare.platformFee":0,"cancellation.cancelledBy":"system","cancellation.reason":"Pickup window expired","cancellation.charge":0,"cancellation.cancelledAt":now}},{new:true});
  if(booking){
    if(booking.driver) await releaseDriver(booking.driver,booking._id);
    safeEmit(emitRideRequestCancelled,{booking,reason:"Ride request expired"});
    safeEmit(emitRideStatusUpdated,{booking,status:"expired"});
  }
  return booking;
}

async function sweepBookingLifecycle({now=new Date()}={}) {
  const expired=await Booking.find({...lifecycle.dueForExpiration(now),paymentStatus:{$ne:"paid"}}).select("_id").limit(100);
  for(const row of expired) await expireBooking(row._id,now);
  const candidates=await Booking.find({rideWorkflowVersion:lifecycle.WORKFLOW_VERSION,bookingMode:"schedule",status:{$in:lifecycle.BEFORE_START},travelDate:{$gt:new Date(+now-lifecycle.DAY),$lte:new Date(+now+5*lifecycle.HOUR)}}).sort({travelDate:1}).limit(100);
  for(const row of candidates) {
    const remaining=+new Date(row.travelDate)-+now;
    if(remaining>0){
      const hour=remaining<=lifecycle.HOUR;
      for(const role of ["customer","driver"]){
        if(!row[role]) continue;
        const key=role==="customer" ? (hour?"scheduleCustomer1hAt":"scheduleCustomer5hAt"):(hour?"scheduleDriver1hFor":"scheduleDriver5hFor");
        const value=role==="customer"?now:row.driver;
        const filter={_id:row._id,status:{$in:lifecycle.BEFORE_START},travelDate:row.travelDate,[role]:row[role],[key]:role==="customer"?null:{$ne:row.driver}};
        const changed=await Booking.findOneAndUpdate(filter,{$set:{[key]:value}},{new:true});
        if(changed){
          const time=new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"}).format(new Date(changed.travelDate));
          safePush(changed[role],{title:hour?"Scheduled pickup in less than one hour":"Scheduled ride reminder",body:`Your pickup is booked for ${time} IST.`,data:{type:"scheduled_ride_reminder",bookingId:String(changed._id),travelDate:new Date(changed.travelDate).toISOString(),hoursBefore:hour?1:5,role}});
        }
      }
      continue;
    }
    if(!lifecycle.isUpcoming(row)) continue;
    try{
      await withActorLock("customer:"+String(row.customer),async()=>{
        const activate=async()=>{
          const fresh=await Booking.findOne({_id:row._id,bookingMode:"schedule",scheduleActivatedAt:null,status:{$in:lifecycle.BEFORE_START},driver:row.driver,travelDate:row.travelDate});
          if(!fresh || await Booking.exists(lifecycle.activeForCustomer(row.customer,row._id)))return;
          if(fresh.driver){
            const driver=await User.findById(fresh.driver).select("currentRide");
            if(!driver || (driver.currentRide && String(driver.currentRide)!==String(fresh._id)))return;
            if(!driver.currentRide && !await markDriverBusy(fresh.driver,fresh._id))return;
          }
          const claimed=await Booking.findOneAndUpdate({_id:fresh._id,driver:fresh.driver,status:fresh.status,scheduleActivatedAt:null},{$set:{scheduleActivatedAt:now}},{new:true});
          if(!claimed){if(fresh.driver)await releaseDriver(fresh.driver,fresh._id);return;}
          safeEmit(emitRideStatusUpdated,{booking:claimed,status:claimed.status});
          for(const role of ["customer","driver"])if(claimed[role])safePush(claimed[role],{title:"Scheduled pickup is ready",body:"Open your scheduled ride to continue.",data:{type:"scheduled_ride_activated",bookingId:String(claimed._id),role}});
          if(!claimed.driver)await dispatchRide({bookingId:claimed._id}).catch(()=>{});
        };
        if(row.driver)await withActorLock("driver:"+String(row.driver),activate);else await activate();
      });
    }catch(error){if(error.code!=="RIDE_RESERVATION_BUSY")console.error("[ScheduledRide]",error.message);}
  }
  return {expired:expired.length,scanned:candidates.length};
}

/*
|--------------------------------------------------------------------------
| Rate Driver
|--------------------------------------------------------------------------
*/

async function rateDriver({
  bookingId,
  customerId,
  rating,
  review = ""
}) {
  const ratingValue =
    Number(rating);

  if (
    !Number.isInteger(
      ratingValue
    ) ||
    ratingValue < 1 ||
    ratingValue > 5
  ) {
    throw new RideServiceError(
      "Rating must be between 1 and 5",
      400,
      "INVALID_RATING"
    );
  }

  const booking =
    await Booking.findOneAndUpdate(
      {
        _id: objectId(
          bookingId,
          "Booking ID"
        ),

        customer: objectId(
          customerId,
          "Customer ID"
        ),

        status:
          "completed",

        "rating.customerRating":
          null
      },

      {
        $set: {
          "rating.customerRating":
            ratingValue,

          "rating.customerReview":
            text(review)
        }
      },

      {
        new: true,
        runValidators: true
      }
    );

  if (!booking) {
    throw new RideServiceError(
      "Ride is not completed or already rated",
      409,
      "RATING_NOT_ALLOWED"
    );
  }

  if (booking.driver) {
    const driver =
      await User.findById(
        booking.driver
      );

    if (driver) {
      if (
        !driver.driverProfile
      ) {
        driver.driverProfile =
          {};
      }

      const oldRating =
        Number(
          driver.driverProfile
            .rating
        ) || 0;

      const oldCount =
        Number(
          driver.driverProfile
            .ratingCount
        ) || 0;

      const newCount =
        oldCount + 1;

      const newRating =
        (
          oldRating *
            oldCount +
          ratingValue
        ) / newCount;

      driver.driverProfile
        .rating =
        Number(
          newRating.toFixed(
            2
          )
        );

      driver.driverProfile
        .ratingCount =
        newCount;

      await driver.save();
    }
  }

  return booking;
}

/*
|--------------------------------------------------------------------------
| Rate Customer
|--------------------------------------------------------------------------
*/

async function rateCustomer({
  bookingId,
  driverId,
  rating,
  review = ""
}) {
  const ratingValue =
    Number(rating);

  if (
    !Number.isInteger(
      ratingValue
    ) ||
    ratingValue < 1 ||
    ratingValue > 5
  ) {
    throw new RideServiceError(
      "Rating must be between 1 and 5",
      400,
      "INVALID_RATING"
    );
  }

  const booking =
    await Booking.findOneAndUpdate(
      {
        _id: objectId(
          bookingId,
          "Booking ID"
        ),

        driver: objectId(
          driverId,
          "Driver ID"
        ),

        status:
          "completed",

        "rating.driverRating":
          null
      },

      {
        $set: {
          "rating.driverRating":
            ratingValue,

          "rating.driverReview":
            text(review)
        }
      },

      {
        new: true,
        runValidators: true
      }
    );

  if (!booking) {
    throw new RideServiceError(
      "Ride is not completed or already rated",
      409,
      "RATING_NOT_ALLOWED"
    );
  }

  return booking;
}

async function acceptRide(input) { return acceptRideDistributedSafe(input); }

async function checkReservation(driverId,booking) {
  if(!booking) throw new RideServiceError("Ride request unavailable",409,"RIDE_REQUEST_UNAVAILABLE");
  if(booking.bookingMode!=="schedule") {
    if(await Booking.exists(lifecycle.reserveFilter(driverId))) throw new RideServiceError("A scheduled ride reserves you within one hour.",409,"SCHEDULED_RIDE_RESERVED");
  } else if(lifecycle.isUpcoming(booking)) {
    const date=new Date(booking.travelDate);
    if(await Booking.exists({driver:driverId,bookingMode:"schedule",_id:{$ne:booking._id},status:{$in:lifecycle.BEFORE_START},travelDate:{$gte:new Date(+date-lifecycle.HOUR),$lte:new Date(+date+lifecycle.HOUR)}}))
      throw new RideServiceError("Another scheduled ride conflicts with this time.",409,"SCHEDULED_RIDE_CONFLICT");
  }
}

async function acceptRideAtomicUnlocked({
  bookingId,
  driverId
}) {
  const bookingObjectId =
    objectId(
      bookingId,
      "Booking ID"
    );

  const driverObjectId =
    objectId(
      driverId,
      "Driver ID"
    );

  /* V113: driver doc kept to check seat category */
  const v113AcceptDriver =
    await getDriverOrThrow(
      driverObjectId
    );

  const candidate=await Booking.findOne({_id:bookingObjectId,driver:null,status:{$in:lifecycle.unaccepted},...lifecycle.notExpired()});
  await checkReservation(driverObjectId,candidate);
  const futureSchedule=lifecycle.isUpcoming(candidate) && +new Date(candidate.travelDate)>Date.now();
  if(!futureSchedule && await Booking.exists(lifecycle.activeForCustomer(candidate.customer,candidate._id))) throw new RideServiceError("Customer already has an active ride",409,"ACTIVE_RIDE_EXISTS");
  if(futureSchedule && !v113AcceptDriver?.driverProfile?.isApproved) throw new RideServiceError("Driver is not approved",403,"DRIVER_NOT_APPROVED");
  // Reserve future assignment only; never mark the driver physically busy early.
  if(futureSchedule && (!v113AcceptDriver.isOnline || !v113AcceptDriver.isAvailable || v113AcceptDriver.currentRide)) throw new RideServiceError("Driver not available",409,"DRIVER_NOT_AVAILABLE");
  const busyDriver=futureSchedule ? v113AcceptDriver : await markDriverBusy(driverObjectId,bookingObjectId);
  if(!busyDriver) throw new RideServiceError("Driver is no longer available",409,"DRIVER_NOT_AVAILABLE");
  try {
    const now = new Date();
    const photo=(v113AcceptDriver?.driverProfile?.documents||[]).find(d=>d.documentType==="vehicle_photo"&&d.verificationStatus==="verified"&&d.documentUrl);
    const booking = await Booking.findOneAndUpdate(
        {
          _id:
            bookingObjectId,

          driver:
            null,

          status: {
            $in: [
              "pending",
              "searching_driver"
            ]
          },

          rejectedDrivers: {
            $ne:
              driverObjectId
          },

          $and: [lifecycle.notExpired(now)],
          /* V113 ADD-ONLY: SUV / Traveller booking only for matching driver */
          ...v113BookingVehicleQueryForDriver(
            v113AcceptDriver
              ?.driverProfile
              ?.vehicle
              ?.vehicleType
          ),

          $or: [
            {
              dispatchQueue: {
                $elemMatch: {
                  driver:
                    driverObjectId,

                  status:
                    "pending",

                  expiresAt: {
                    $gt:
                      now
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
        },

        {
          $set: {
            driver:
              driverObjectId,

            status:
              "accepted",

            acceptedAt:
              now,
            ...(candidate.bookingMode==="schedule" && !futureSchedule ? {scheduleActivatedAt:now}:{}),
            vehiclePhotoDocumentId:photo?._id||null,verifiedVehiclePhotoAvailable:Boolean(photo),

            fareStatus:
              "not_offered",

            fareOfferedBy:
              null,

            driverOfferedFare:
              null,

            customerCounterFare:
              null,

            driverFinalFareProposal:
              null,

            finalFare:
              null,

            fareOfferCount:
              0,

            fareAcceptedAt:
              null,

            // OTP is generated only after arrival + explicit driver action.
            rideStartOtp:
              null
          }
        },

        {
          new: true,
          runValidators: true
        }
      ).select(
        "+rideStartOtp.otpHash"
      );

    if (!booking) {
      if(!futureSchedule) await releaseDriver(driverObjectId,bookingObjectId);

      throw new RideServiceError(
        "Ride request ab kisi aur driver ne accept kar li ya expire ho gayi",
        409,
        "RIDE_REQUEST_UNAVAILABLE"
      );
    }

    booking.dispatchQueue.forEach(
      (request) => {
        if (
          String(
            request.driver
          ) ===
          String(
            driverObjectId
          )
        ) {
          request.status =
            "accepted";
        } else if (
          request.status ===
          "pending"
        ) {
          request.status =
            "ignored";
        }
      }
    );

    await booking.save();

    const populated =
      await getBookingOrThrow(
        booking._id,
        {
          populate: true
        }
      );

    safeEmit(
      emitRideAccepted,
      {
        booking:
          populated,

        driverId:
          driverObjectId
      }
    );

    safeEmit(
      emitRideStatusUpdated,
      {
        booking:
          populated,

        status:
          populated.status
      }
    );

    safePush(populated.customer, {
      /* V115: English + driver name */
      title: `${v115NameOf(populated.driver, "Your driver")} accepted your ride 🚕`,
      body: `${v115NameOf(populated.driver, "Your driver")} will send the fare shortly.`,
      data: {
        type: "ride_accepted",
        soundEvent: "driver_accepted_customer",
        role: "customer",
        bookingId: String(populated._id),
        status: populated.status
      }
    });

    safePush(driverObjectId, {
      /* V115: English + customer name */
      title: `Ride accepted — ${v115NameOf(populated.customer, "Customer")}`,
      body: `Send your fare to ${v115NameOf(populated.customer, "the customer")}.`,
      data: {
        type: "ride_accepted",
        soundEvent: "fare_initial",
        role: "driver",
        bookingId: String(populated._id),
        status: populated.status
      }
    });

    return {
      booking:
        populated
    };
  } catch (error) {
    if(!futureSchedule) await releaseDriver(driverObjectId,bookingObjectId);

    throw error;
  }
}

/*
|--------------------------------------------------------------------------
| Phase 3 Distributed-Safe Ride Accept Wrapper
|--------------------------------------------------------------------------
| Redis lock same ride par multi-instance accept stampede ko short-circuit
| karta hai. Existing MongoDB atomic update final authority hi rehta hai.
| Redis unavailable ho to lock helper fallback permission deta hai.
|--------------------------------------------------------------------------
*/
async function acceptRideAtomic(input){
  const candidate=await Booking.findById(input.bookingId).select("customer");
  if(!candidate)throw new RideServiceError("Ride request unavailable",409,"RIDE_REQUEST_UNAVAILABLE");
  return withActorLock("customer:"+String(candidate.customer),()=>withActorLock("driver:"+String(input.driverId),()=>acceptRideAtomicUnlocked(input)));
}

async function acceptRideDistributedSafe({
  bookingId,
  driverId
}) {
  const lock =
    await acquireRideAcceptLock(
      bookingId
    );

  if (!lock.acquired) {
    throw new RideServiceError(
      "Ride accept process already in progress hai. Request refresh karo.",
      409,
      "RIDE_ACCEPT_IN_PROGRESS"
    );
  }

  try {
    return await acceptRideAtomic({
      bookingId,
      driverId
    });
  } finally {
    await releaseRideAcceptLock(
      lock
    ).catch((error) => {
      console.error(
        "[RideService distributed accept lock release error]",
        error?.message || error
      );
    });

    syncDriverAvailabilityById(
      driverId
    ).catch((error) => {
      console.error(
        "[RideService post-accept availability sync error]",
        error?.message || error
      );
    });
  }
}

async function driverCanAcceptNewRide(
  driverId
) {
  const driver =
    await User.findOne({
      _id:
        objectId(
          driverId,
          "Driver ID"
        ),

      role:
        "driver"
    }).select(
      "wallet.commissionDue wallet.cashCommissionDue wallet.balance isOnline isAvailable currentRide"
    );

  if (!driver) {
    return {
      allowed:
        false,

      reason:
        "Driver not found"
    };
  }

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

  if (
    COMMISSION_DUE_BLOCKS_NEW_RIDES &&
    commissionDue > 0
  ) {
    return {
      allowed:
        false,

      reason:
        `₹${commissionDue} platform commission due hai`,

      commissionDue
    };
  }

  return {
    allowed:
      Boolean(
        driver.isOnline &&
          driver.isAvailable &&
          !driver.currentRide
      ),

    commissionDue
  };
}

module.exports = {
  RideServiceError,

  createRide,
  getMyRides,
  getRideById,

  getCustomerActiveRide,
  getDriverActiveRide,

  findNearestDrivers,
  findNearbyBusyDriversForPreview,
  dispatchRide,
  acceptRide,
  acceptRideAtomic,
  acceptRideDistributedSafe,
  rejectRide,
  driverReleaseRide,
  driverCanAcceptNewRide,

  expireDriverRequests,
  expireBooking,
  sweepBookingLifecycle,

  // V62 ADD-ONLY: server-authoritative 10 minute no-response auto cancel.
  sweepNoResponseRides,
  getNoResponseStage,

  markDriverArriving,
  markDriverArrived,

  verifyRideStartOtp,
  getCustomerRideStartOtp,
  regenerateRideStartOtp,

  startRide,
  updateDriverLocation,
  completeRide,
  cancelRide,

  rateDriver,
  rateCustomer,

  releaseDriver
};
