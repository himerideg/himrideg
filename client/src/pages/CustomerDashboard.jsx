/* V117_RIDE_WORKFLOW */
/* V116_TRUSTED_ACTIVE_RIDE_GPS */
import { useAssignedRideFix } from "../hooks/useRideGps";
import { normalizeRideFix } from "../rideLiveLocation";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import api from "../api";
import socket from "../socket";
import RideMap from "../RideMap";
import CustomerBookRide from "../components/CustomerBookRide";
import RideSettlementModal from "../components/RideSettlementModal";
import AssignedVehiclePhoto from "../components/AssignedVehiclePhoto";
import { isUpcomingScheduled,customerReleased,directPending,cashReported,onRoad,canOpenSettlement,scheduleLabel,scheduleReminderLabel,lockedFare as v117LockedFare } from "../rideWorkflow";
// V113 ADD-ONLY: "Driver ne payment confirm ki" + "Payment nahi di" report
import V113CustomerPaymentNotice from "../components/V113CustomerPaymentNotice";
// ADD-ONLY V91: official personal details (Gender + DOB lock)
import V91PersonalDetails from "../components/V91PersonalDetails";
// ADD-ONLY V92: driver complaint + account delete request
import { ReportDriverButton, AccountDeletionSection } from "../components/V92Support";
import ResponseTimeoutBadge from "../components/ResponseTimeoutBadge";
import CustomerSafetyPage from "../components/CustomerSafetyPage";
import { playHimRideGEventSound } from "../utils/himridegSounds";

import "../dashboard.css";
import "../customer-dashboard-v2.css";
import "../customer-mobile-app-parity.css";
// V90_CUSTOMER_IMPORTS
import WebLanguagePicker from "../i18n/WebLanguagePicker";
import { useAppLanguage } from "../i18n/AppLanguageProvider";
import "../i18n/v90-dashboard-language.css";
import "../payment-modal.css";
import "../fare-negotiation.css";
// ADD-ONLY V91: visibility + profile styles (loads last)
import "../v91-visibility.css";

const ACTIVE_STATUSES = [
  "pending",
  "searching",
  "searching_driver",
  "driver_assigned",
  "accepted",
  "fare_offered",
  "negotiating",
  "fare_accepted",
  "driver_arriving",
  "driver_arrived",
  "arrived",
  "started",
  "payment_pending",
];

const money = (value) =>
  new Intl.NumberFormat("en-IN").format(Number(value) || 0);

/* V63 ADD-ONLY: requested booking vehicle ko customer-friendly label me dikhana. */
const vehicleTypeText = (value) => {
  const normalized = String(value || "").trim().toLowerCase();

  return (
    {
      hatchback: "Mini / Hatchback",
      mini: "Mini / Hatchback",
      sedan: "Sedan",
      suv: "SUV",
      traveller: "Traveller",
      traveler: "Traveller",
    }[normalized] ||
    (normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : "Sedan")
  );
};

const idOf = (value) =>
  String(value?._id || value?.id || value || "");

const addressOf = (value, fallback) =>
  value?.address ||
  (typeof value === "string" ? value : "") ||
  fallback;

const pickupOf = (ride) =>
  addressOf(ride?.pickup || ride?.pickupAddress, "Pickup");

const dropOf = (ride) =>
  addressOf(ride?.dropoff || ride?.drop || ride?.dropAddress, "Destination");

const fareOf = (ride) => v117LockedFare(ride)||
  (ride?.fareStatus!=="fare_accepted"?Math.max(0,Number(ride?.driverOfferedFare||0)):0);

/*
|--------------------------------------------------------------------------
| Locked Fare Helper — Payment ke liye ONLY final locked fare
|--------------------------------------------------------------------------
| Display ke kuch purane sections driver offered fare dikha sakte hain,
| lekin actual payment amount kabhi estimated/offer se nahi banega.
| Customer payment ke liye sirf finalFare / fare.finalFare valid hai.
*/
const lockedFareOf = v117LockedFare;

const advancePaidOf = (ride) => Math.max(0, Number(ride?.advancePaidAmount || 0) || 0);

const paymentDueOf = (ride) => {
  const explicit = Number(ride?.paymentDueAmount);
  if (Number.isFinite(explicit) && explicit >= 0) return explicit;
  return Math.max(0, lockedFareOf(ride) - advancePaidOf(ride));
};

const isRidePaid = (ride, paidBookingIds = new Set()) =>
  ride?.paymentStatus === "paid" ||
  ride?.payment?.status === "paid" ||
  paidBookingIds.has(idOf(ride));

const paymentPlanOf = (ride) => {
  const explicit = String(ride?.paymentPlan || "").trim();

  if (["online_after_ride", "advance", "scheduled"].includes(explicit)) {
    return explicit;
  }

  if (ride?.paymentTiming === "pay_now") {
    return "advance";
  }

  return null;
};

/*
|--------------------------------------------------------------------------
| Full-code safety switch: no automatic payment popup on dashboard load
|--------------------------------------------------------------------------
| Payment modal sirf customer ke explicit Pay/Wallet action se khulega.
| Existing socket/hydration auto-popup code preserve hai, bas disabled hai.
*/
const AUTO_PAYMENT_MODAL_ENABLED = true;

const isFinalFareLocked = (ride) =>
  Boolean(
    ride &&
      ride.fareStatus === "fare_accepted" &&
      lockedFareOf(ride) > 0
  );

/*
|--------------------------------------------------------------------------
| Customer Payment Page Gate — HARD COMPLETED-RIDE RULE
|--------------------------------------------------------------------------
| 1) Ride COMPLETED honi chahiye.
| 2) Final fare locked hona chahiye.
| 3) Already-paid ride dobara payment ke liye open nahi hogi.
| Legacy paymentPlan/paymentTiming fields preserve hain.
|--------------------------------------------------------------------------
*/
const hasActiveAdvanceRequest = (ride) =>
  Boolean(
    ride &&
      String(ride.advanceStatus || "").toLowerCase() === "requested" &&
      Number(ride.advanceRequestedAmount || 0) > 0 &&
      Number(ride.advancePaidAmount || 0) <= 0 &&
      !["started", "payment_pending", "completed", "cancelled"].includes(
        String(ride.status || "").toLowerCase()
      )
  );

const canCustomerPayRide = (ride, paidBookingIds = new Set()) => Boolean(
  ride && !isRidePaid(ride,paidBookingIds) && (canOpenSettlement(ride)||directPending(ride)||cashReported(ride))
);
const canAutoOpenPayment = (ride, paidBookingIds) => canCustomerPayRide(ride,paidBookingIds)
  && !customerReleased(ride) && !directPending(ride) && !cashReported(ride);

const distanceOf = (ride) =>
  Number(
    ride?.distanceKm ??
      ride?.distance ??
      ride?.route?.distanceKm ??
      ride?.fare?.distanceKm ??
      0
  ) || 0;

const dateOf = (ride) =>
  new Date(
    ride?.travelDate || ride?.scheduledAt || ride?.createdAt || Date.now()
  );

const statusText = (status) =>
  ({
    pending: "Searching driver",
    searching: "Searching driver",
    searching_driver: "Searching driver",
    driver_assigned: "Driver assigned",
    accepted: "Accepted",
    negotiating: "Fare Negotiation",
    fare_offered: "Driver ne fare offer kiya",
    fare_accepted: "Fare Lock ho gaya ✅",
    driver_arriving: "Driver arriving",
    driver_arrived: "Driver arrived",
    arrived: "Driver arrived",
    started: "Ride started",
    payment_pending: "Payment pending",
    completed: "Completed",
    cancelled: "Cancelled",
  })[status] || "Pending";

/* V75_CUSTOMER_CONTACT_GATE */
const canUseV75RideContact = (ride) =>
  ["driver_arriving", "driver_arrived", "arrived", "started", "payment_pending"].includes(
    String(ride?.status || "").trim().toLowerCase()
  );

function initials(name = "Customer") {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

async function resizeProfileImage(file) {
  if (!file?.type?.startsWith("image/")) {
    throw new Error("Sirf image file select karein");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("Image 8 MB se chhoti honi chahiye");
  }
  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = reject;
    element.src = source;
  });
  const size = 480;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const crop = Math.min(image.width, image.height);
  const sx = (image.width - crop) / 2;
  const sy = (image.height - crop) / 2;
  context.drawImage(image, sx, sy, crop, crop, 0, 0, size, size);
  return canvas.toDataURL("image/jpeg", 0.78);
}

/* ==========================================================================
   Fare Negotiation UI Component — Fixed flow
   ========================================================================== */
function FareNegotiationUI({ ride, onAccept, onCounter, onReject }) {
  const [counterInput, setCounterInput] = useState("");
  const [showCounterInput, setShowCounterInput] = useState(false);
  const [counterSent, setCounterSent] = useState(false);

  const bookingId = ride?._id || ride?.id;
  const fareStatus = String(ride?.fareStatus || "not_offered").toLowerCase();
  const responseTimeoutBadge = (
    <ResponseTimeoutBadge
      ride={ride}
      role="customer"
    />
  );
  const rideStatus = String(ride?.status || "").toLowerCase();
  const driverOffer = Number(ride?.driverOfferedFare || 0);
  const customerCounter = Number(ride?.customerCounterFare || 0);
  const driverFinalFare = Number(ride?.driverFinalFareProposal || 0);
  const finalFare = Number(ride?.finalFare || ride?.fare?.finalFare || 0);

  if (!bookingId) {
    return null;
  }

  /*
  |--------------------------------------------------------------------------
  | Authoritative Fare Stage Resolver
  |--------------------------------------------------------------------------
  | Socket reconnect ke baad fareStatus kabhi stale ho sakta hai. Persisted
  | amounts + accepted status se app aur website same stage dikhayenge.
  | Customer Accept ke bina fare kabhi locked nahi maana jayega.
  |--------------------------------------------------------------------------
  */

  const accepted =
    fareStatus === "fare_accepted" ||
    rideStatus === "fare_accepted";

  const finalFareSyncPending =
    !accepted &&
    fareStatus === "driver_final" &&
    driverFinalFare <= 0 &&
    customerCounter > 0;

  const hasDriverFinal =
    !accepted &&
    !finalFareSyncPending &&
    driverFinalFare > 0;

  const hasCustomerCounter =
    !accepted &&
    !hasDriverFinal &&
    customerCounter > 0;

  const hasDriverOffer =
    !accepted &&
    !hasCustomerCounter &&
    !hasDriverFinal &&
    driverOffer > 0;

  if (accepted) {
    return (
      <div className="fareLockedBox">
        <div className="fareLockedIcon">🔒</div>

        <div>
          <small>Fare Locked</small>

          <strong>
            ₹{money(finalFare || driverFinalFare || driverOffer)}
          </strong>

          <p>
            Fare accept ho gaya. Driver ka GO TO PICKUP ab enabled hai.
          </p>
        </div>
      </div>
    );
  }

  /* Corrupt/stale final status: never expose ₹0 as an actionable final fare. */
  if (finalFareSyncPending) {
    return (
      <div className="fareWaitBox">
        {responseTimeoutBadge}
        <div className="fareWaitIcon">⚠</div>

        <div>
          <small>Final Fare Sync Recovery</small>

          <strong>₹{money(customerCounter)}</strong>

          <p>
            Driver final fare amount sync nahi hua. Driver ko FINAL fare resend karna hoga. ₹0 ko Accept/Reject ke liye kabhi show nahi kiya jayega.
          </p>
        </div>
      </div>
    );
  }

  /* Driver FINAL Fare -> only Accept / Reject */
  if (hasDriverFinal) {
    return (
      <div className="fareNegotiateBox fareFinalDecisionBox">
        {responseTimeoutBadge}
        <div className="fareOfferHeader">
          <span>🔐 Driver FINAL Fare</span>

          <strong>
            ₹{money(driverFinalFare)}
          </strong>
        </div>

        <p
          style={{
            fontSize: "13px",
            color: "#aaa",
            margin: "8px 0"
          }}
        >
          Ye driver ka final offer hai. Ab sirf Accept ya Reject kar sakte hain.
          Accept par fare lock hoga aur driver ka GO TO PICKUP enable hoga.
        </p>

        <div className="fareActions">
          <button
            className="fareBtn fareAccept"
            onClick={() =>
              onAccept(
                bookingId,
                driverFinalFare
              )
            }
          >
            ✅ Accept ₹{money(driverFinalFare)}
          </button>

          <button
            className="fareBtn fareReject"
            onClick={() =>
              onReject(
                bookingId
              )
            }
          >
            ❌ Reject
          </button>
        </div>
      </div>
    );
  }

  /* Customer counter is one-time; now wait for driver FINAL fare. */
  if (hasCustomerCounter || counterSent) {
    return (
      <div className="fareWaitBox">
        {responseTimeoutBadge}
        <div className="fareWaitIcon">⏳</div>

        <div>
          <small>One-Time Counter Sent</small>

          <strong>
            ₹{money(customerCounter || counterInput)}
          </strong>

          <p>
            Waiting for driver FINAL fare... Counter Offer ab dobara available nahi hoga.
          </p>
        </div>
      </div>
    );
  }

  /*
  |--------------------------------------------------------------------------
  | Driver Initial Fare -> Accept / Reject / ONE Counter Offer
  |--------------------------------------------------------------------------
  */
  if (hasDriverOffer) {
    return (
      <div className="fareNegotiateBox">
        {responseTimeoutBadge}
        <div className="fareOfferHeader">
          <span>🚖 Driver Fare</span>

          <strong>
            ₹{money(driverOffer)}
          </strong>
        </div>

        <p
          style={{
            fontSize: "13px",
            color: "#aaa",
            margin: "8px 0"
          }}
        >
          Fare pasand hai to Accept karein. Reject kar sakte hain, ya ek baar Counter Offer bhej sakte hain.
        </p>

        {!showCounterInput ? (
          <div className="fareActions">
            <button
              className="fareBtn fareAccept"
              onClick={() =>
                onAccept(
                  bookingId,
                  driverOffer
                )
              }
            >
              ✅ Accept ₹{money(driverOffer)}
            </button>

            <button
              className="fareBtn fareReject"
              onClick={() =>
                onReject(
                  bookingId
                )
              }
            >
              ❌ Reject
            </button>

            <button
              className="fareBtn fareCounter"
              onClick={() =>
                setShowCounterInput(true)
              }
            >
              💬 Your Offer
            </button>
          </div>
        ) : (
          <div className="fareCounterInput">
            <input
              type="number"
              placeholder="Your offer (₹)" inputMode="numeric"
              value={counterInput}
              onChange={(event) =>
                setCounterInput(
                  event.target.value
                )
              }
              min={50}
              max={10000}
              autoFocus
            />

            <div className="fareCounterActions">
              <button
                className="fareBtn fareCounterSend"
                onClick={() => {
                  const amount = Number(counterInput);

                  if (
                    !Number.isFinite(amount) ||
                    amount < 50 ||
                    amount > 10000
                  ) {
                    return;
                  }

                  onCounter(
                    bookingId,
                    amount
                  );

                  setCounterSent(true);
                  setShowCounterInput(false);
                }}
              >
                Send Your Offer ₹{counterInput || "?"}
              </button>

              <button
                className="fareBtn fareBtnCancel"
                onClick={() => {
                  setShowCounterInput(false);
                  setCounterInput("");
                }}
              >
                Back
              </button>
            </div>
          </div>
        )}

        <small className="fareWarning">
          Counter sirf ek baar bhej sakte hain. Counter ke baad driver ek FINAL fare bhejega.
        </small>
      </div>
    );
  }

  if (fareStatus === "fare_rejected") {
    return (
      <div className="fareWaitBox">
        {responseTimeoutBadge}
        <div className="fareWaitIcon">↻</div>

        <div>
          <small>Fare Rejected</small>
          <p>Naya nearby driver search ho raha hai.</p>
        </div>
      </div>
    );
  }

  if (
    rideStatus === "accepted" ||
    rideStatus === "driver_assigned"
  ) {
    return (
      <div className="fareWaitBox">
        {responseTimeoutBadge}
        <div className="fareWaitIcon">₹</div>

        <div>
          <small>Waiting for Driver Fare</small>
          <p>Driver initial fare bhejte hi Accept / Reject / Counter yahin dikhega.</p>
        </div>
      </div>
    );
  }

  return null;
}

/* ==========================================================================
   Main CustomerDashboard Component
   ========================================================================== */
/* ==========================================================================
   Rating Modal Component
   ========================================================================== */
function RatingModal({ ride, onSubmit, onSkip }) {
  const [stars, setStars] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [review, setReview] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const driverName =
    (typeof ride?.driver === "object" ? ride?.driver?.name : null) ||
    ride?.driverName ||
    "Driver";

  const fareAmount = fareOf(ride);

  const handleSubmit = async () => {
    if (stars === 0) {
      setError("Kripya star rating zaroor dein");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      await onSubmit(stars, review.trim());
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Rating submit nahi ho saki");
      setSubmitting(false);
    }
  };

  const labels = ["", "Bahut bura", "Theek nahi tha", "Theek tha", "Achha tha", "Bahut achha!"];

  return (
    <div className="cvRatingShade">
      <div className="cvRatingModal">
        <div className="cvRatingHeader">
          <span className="cvRatingIcon">⭐</span>
          <h2>Ride Complete!</h2>
          <p>Aapki ride successfully complete ho gayi. {driverName} ko rate karein.</p>
        </div>

        {fareAmount > 0 && (
          <div className="cvRatingFare">
            <span>Total Fare</span>
            <strong>₹{money(fareAmount)}</strong>
          </div>
        )}

        <div className="cvRatingRoute">
          <span>
            <i className="cvRatingDot green" />
            {pickupOf(ride)}
          </span>
          <span>→</span>
          <span>
            <i className="cvRatingDot red" />
            {dropOf(ride)}
          </span>
        </div>

        <div className="cvStarRow">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              className={`cvStar ${n <= (hovered || stars) ? "active" : ""}`}
              onMouseEnter={() => setHovered(n)}
              onMouseLeave={() => setHovered(0)}
              onClick={() => setStars(n)}
              aria-label={`${n} star`}
            >
              ★
            </button>
          ))}
        </div>

        {(hovered || stars) > 0 && (
          <p className="cvStarLabel">{labels[hovered || stars]}</p>
        )}

        <textarea
          className="cvRatingReview"
          placeholder="Koi comment likhein (optional)..."
          value={review}
          maxLength={300}
          onChange={(e) => setReview(e.target.value)}
          rows={3}
        />

        {error && <p className="cvRatingError">{error}</p>}

        <div className="cvRatingActions">
          <button
            type="button"
            className="cvRatingSubmit"
            onClick={handleSubmit}
            disabled={submitting}
          >
            {submitting ? "Submit ho raha hai..." : "Rating Submit Karein"}
          </button>
          <button
            type="button"
            className="cvRatingSkip"
            onClick={onSkip}
            disabled={submitting}
          >
            Baad mein karein
          </button>
        </div>
      </div>
    </div>
  );
}


/* ==========================================================================
   Customer Wallet — Separate Page
   ==========================================================================

   Wallet ko dashboard card ki tarah render nahi kiya jaata. Navbar ke Wallet
   button se yeh dedicated page open hota hai. Wallet balance/add-money feature
   abhi launch nahi hua hai, isliye clearly "Available Soon" dikhaya gaya hai.

   Ride payment isi page se ki ja sakti hai, lekin sirf tab jab:
   1) driver ride ko completed kare,
   2) final fare locked ho, aur
   3) payment already paid na ho.
*/
function CustomerWalletPage({
  rides = [],
  activeRide,
  paidBookingIds,
  onPay,
  onBack,
  onBookRide,
  onShowCompleted,
  onRefresh,
}) {
  const completedUnpaid = useMemo(
    () =>
      rides.filter((ride) =>
        canCustomerPayRide(ride, paidBookingIds)
      ),
    [rides, paidBookingIds]
  );

  const completedPaid = useMemo(
    () =>
      rides
        .filter(
          (ride) =>
            ride?.status === "completed" &&
            isRidePaid(ride, paidBookingIds)
        )
        .slice(0, 5),
    [rides, paidBookingIds]
  );

  const pendingPaymentRide = useMemo(() => {
    if (completedUnpaid.length) {
      return completedUnpaid[0];
    }

    if (activeRide && !isRidePaid(activeRide, paidBookingIds)) {
      return activeRide;
    }

    return null;
  }, [completedUnpaid, activeRide, paidBookingIds]);

  const paymentEnabled = canCustomerPayRide(
    pendingPaymentRide,
    paidBookingIds
  );

  const paymentFare = paymentDueOf(pendingPaymentRide);

  return (
    <section
      aria-label="Customer Wallet"
      style={{
        display: "grid",
        gap: 20,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
          flexWrap: "wrap",
        }}
      >
        <div>
          <button
            type="button"
            onClick={onBack}
            style={{
              border: 0,
              background: "transparent",
              color: "#ffc400",
              cursor: "pointer",
              fontWeight: 800,
              padding: 0,
              marginBottom: 8,
            }}
          >
            ← Back to Dashboard
          </button>

          <h1
            style={{
              margin: 0,
              color: "#ffffff",
              fontSize: "clamp(30px, 4vw, 46px)",
            }}
          >
            HimRideG Wallet
          </h1>

          <p
            style={{
              margin: "8px 0 0",
              color: "#c7cbd1",
              maxWidth: 760,
              lineHeight: 1.6,
            }}
          >
            Wallet balance, add money aur wallet credits feature abhi launch
            ke liye prepare ho raha hai. Ride payment section abhi se available
            hai aur completed ride ka locked fare hi use karega.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          style={{
            minHeight: 44,
            padding: "0 18px",
            border: "1px solid #4b5563",
            borderRadius: 10,
            background: "#111318",
            color: "#fff",
            cursor: "pointer",
            fontWeight: 800,
          }}
        >
          ↻ Refresh Payments
        </button>
      </div>

      <div
        style={{
          padding: "28px",
          borderRadius: 18,
          border: "1px solid rgba(255,196,0,.85)",
          background:
            "linear-gradient(135deg, rgba(255,196,0,.15), rgba(255,196,0,.04)), #0a0c10",
          boxShadow: "0 18px 50px rgba(0,0,0,.35)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 18,
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              width: 72,
              height: 72,
              display: "grid",
              placeItems: "center",
              borderRadius: 18,
              background: "#ffc400",
              color: "#050608",
              fontSize: 34,
            }}
          >
            👛
          </div>

          <div style={{ flex: 1, minWidth: 240 }}>
            <small
              style={{
                color: "#ffc400",
                fontWeight: 900,
                letterSpacing: ".7px",
              }}
            >
              CUSTOMER WALLET
            </small>

            <h2
              style={{
                margin: "5px 0 2px",
                color: "#ffffff",
                fontSize: 30,
              }}
            >
              Available Soon
            </h2>

            <p style={{ margin: 0, color: "#aeb4bd", lineHeight: 1.55 }}>
              Wallet balance, add money aur wallet transaction features jaldi
              available honge. Abhi customer ride payment Online UPI ya Cash se
              kar sakta hai.
            </p>
          </div>

          <span
            style={{
              padding: "10px 15px",
              borderRadius: 999,
              background: "rgba(255,196,0,.12)",
              border: "1px solid rgba(255,196,0,.5)",
              color: "#ffc400",
              fontWeight: 900,
              whiteSpace: "nowrap",
            }}
          >
            COMING SOON
          </span>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: 16,
        }}
      >
        <article
          style={{
            padding: 20,
            borderRadius: 14,
            background: "#ffffff",
            color: "#111318",
            border: "1px solid #e4e7eb",
          }}
        >
          <div style={{ fontSize: 30 }}>📱</div>
          <h3 style={{ margin: "10px 0 6px" }}>Online — UPI</h3>
          <p style={{ margin: 0, color: "#6b7280", lineHeight: 1.55 }}>
            Mobile par UPI app open hogi. Desktop par UPI QR scan karke payment
            ki ja sakti hai. Amount customer type nahi karega — locked fare
            automatically payment order me jayega.
          </p>
        </article>

        <article
          style={{
            padding: 20,
            borderRadius: 14,
            background: "#ffffff",
            color: "#111318",
            border: "1px solid #e4e7eb",
          }}
        >
          <div style={{ fontSize: 30 }}>💵</div>
          <h3 style={{ margin: "10px 0 6px" }}>Cash</h3>
          <p style={{ margin: 0, color: "#6b7280", lineHeight: 1.55 }}>
            Ride complete hone ke baad customer Cash select kar sakta hai.
            Driver ko locked fare cash dene ke baad assigned driver payment
            receive confirm karega.
          </p>
        </article>
      </div>

      <article
        style={{
          padding: 24,
          borderRadius: 16,
          background: "#ffffff",
          color: "#111318",
          border: "1px solid #dfe3e8",
          boxShadow: "0 14px 35px rgba(0,0,0,.22)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 14,
            flexWrap: "wrap",
            marginBottom: 18,
          }}
        >
          <div>
            <small style={{ color: "#6b7280", fontWeight: 800 }}>
              RIDE PAYMENT
            </small>
            <h2 style={{ margin: "5px 0 0" }}>Pay completed ride</h2>
          </div>

          <button
            type="button"
            onClick={onShowCompleted}
            style={{
              border: 0,
              background: "transparent",
              color: "#d89600",
              cursor: "pointer",
              fontWeight: 850,
            }}
          >
            View completed rides →
          </button>
        </div>

        {pendingPaymentRide ? (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              gap: 18,
              alignItems: "center",
              padding: 18,
              border: "1px solid #f4d47b",
              borderRadius: 12,
              background: "#fffbeb",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                  marginBottom: 9,
                }}
              >
                <span
                  style={{
                    padding: "5px 9px",
                    borderRadius: 999,
                    background:
                      pendingPaymentRide.status === "completed"
                        ? "#dcfce7"
                        : "#f3f4f6",
                    color:
                      pendingPaymentRide.status === "completed"
                        ? "#166534"
                        : "#4b5563",
                    fontSize: 11,
                    fontWeight: 900,
                  }}
                >
                  {statusText(pendingPaymentRide.status)}
                </span>

                {paymentFare > 0 && (
                  <span
                    style={{
                      padding: "5px 9px",
                      borderRadius: 999,
                      background: "#111318",
                      color: "#ffc400",
                      fontSize: 11,
                      fontWeight: 900,
                    }}
                  >
                    🔒 Locked Fare ₹{money(paymentFare)}
                  </span>
                )}
              </div>

              <strong style={{ display: "block", fontSize: 16 }}>
                {pickupOf(pendingPaymentRide)}
              </strong>
              <span style={{ color: "#ef233c", fontWeight: 900 }}>↓</span>
              <strong style={{ display: "block", fontSize: 16 }}>
                {dropOf(pendingPaymentRide)}
              </strong>

              {!paymentEnabled && (
                <p
                  style={{
                    margin: "10px 0 0",
                    color: "#6b7280",
                    fontSize: 13,
                  }}
                >
                  Payment button driver ke ride complete karne ke baad hi
                  enable hoga. Final locked fare ke bina payment start nahi hogi.
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!paymentEnabled}
              onClick={() => paymentEnabled && onPay(pendingPaymentRide)}
              style={{
                minWidth: 190,
                minHeight: 50,
                padding: "0 18px",
                border: 0,
                borderRadius: 10,
                background: paymentEnabled ? "#ffc400" : "#e5e7eb",
                color: paymentEnabled ? "#111318" : "#9ca3af",
                cursor: paymentEnabled ? "pointer" : "not-allowed",
                fontWeight: 950,
              }}
            >
              {paymentEnabled
                ? `Pay ₹${money(paymentFare)}`
                : "Payment Locked"}
            </button>
          </div>
        ) : (
          <div
            style={{
              padding: 26,
              textAlign: "center",
              border: "1px dashed #d1d5db",
              borderRadius: 12,
              color: "#6b7280",
            }}
          >
            <div style={{ fontSize: 34, marginBottom: 7 }}>✅</div>
            <strong style={{ color: "#111318" }}>No pending payment</strong>
            <p style={{ margin: "5px 0 14px" }}>
              Completed unpaid ride aayegi to payment yahin enable ho jayega.
            </p>
            <button
              type="button"
              onClick={onBookRide}
              style={{
                minHeight: 42,
                padding: "0 17px",
                border: 0,
                borderRadius: 8,
                background: "#ffc400",
                color: "#111318",
                fontWeight: 900,
                cursor: "pointer",
              }}
            >
              Book a Ride
            </button>
          </div>
        )}
      </article>

      {completedUnpaid.length > 1 && (
        <article
          style={{
            padding: 22,
            borderRadius: 16,
            background: "#ffffff",
            color: "#111318",
            border: "1px solid #dfe3e8",
          }}
        >
          <h2 style={{ marginTop: 0 }}>Other pending ride payments</h2>
          <div style={{ display: "grid", gap: 10 }}>
            {completedUnpaid.slice(1, 6).map((ride) => (
              <div
                key={idOf(ride)}
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  gap: 12,
                  alignItems: "center",
                  padding: 13,
                  border: "1px solid #eceff3",
                  borderRadius: 10,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <strong>{pickupOf(ride)}</strong>
                  <small
                    style={{
                      display: "block",
                      color: "#6b7280",
                      marginTop: 3,
                    }}
                  >
                    to {dropOf(ride)} · Locked ₹{money(lockedFareOf(ride))}
                  </small>
                </div>
                <button
                  type="button"
                  onClick={() => onPay(ride)}
                  style={{
                    minHeight: 38,
                    padding: "0 13px",
                    border: 0,
                    borderRadius: 8,
                    background: "#ffc400",
                    color: "#111318",
                    fontWeight: 900,
                    cursor: "pointer",
                  }}
                >
                  Pay
                </button>
              </div>
            ))}
          </div>
        </article>
      )}

      {completedPaid.length > 0 && (
        <article
          style={{
            padding: 22,
            borderRadius: 16,
            background: "#ffffff",
            color: "#111318",
            border: "1px solid #dfe3e8",
          }}
        >
          <h2 style={{ marginTop: 0 }}>Recent paid rides</h2>
          <div style={{ display: "grid", gap: 9 }}>
            {completedPaid.map((ride) => (
              <div
                key={idOf(ride)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "11px 0",
                  borderBottom: "1px solid #f0f1f3",
                }}
              >
                <span>
                  {pickupOf(ride)} → {dropOf(ride)}
                </span>
                <strong style={{ color: "#16a34a", whiteSpace: "nowrap" }}>
                  ✅ Paid ₹{money(lockedFareOf(ride))}
                </strong>
                {/* ADD-ONLY V92 */}
                <ReportDriverButton ride={ride} compact />
              </div>
            ))}
          </div>
        </article>
      )}
    </section>
  );
}


/*
|--------------------------------------------------------------------------
| Mobile Customer Navigation Icon
|--------------------------------------------------------------------------
| Inline SVG icons intentionally local rakhe gaye hain taaki mobile navbar
| kisi external icon library, CDN ya font par depend na kare.
*/
function MobileNavIcon({ type }) {
  const commonProps = {
    viewBox: "0 0 24 24",
    width: 22,
    height: 22,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  };

  if (type === "home") {
    return (
      <svg {...commonProps}>
        <path d="M3 10.8 12 3l9 7.8" />
        <path d="M5.5 9.5V21h13V9.5" />
        <path d="M9.5 21v-6h5v6" />
      </svg>
    );
  }

  if (type === "rides") {
    return (
      <svg {...commonProps}>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="M7 9h10" />
        <path d="M7 13h7" />
        <path d="M7 17h4" />
      </svg>
    );
  }

  if (type === "book") {
    return (
      <svg {...commonProps} width="28" height="28">
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </svg>
    );
  }

  if (type === "safety") {
    return (
      <svg {...commonProps}>
        <path d="M12 3 20 6v5c0 5.1-3.4 8.6-8 10-4.6-1.4-8-4.9-8-10V6z" />
        <path d="m9.2 12 1.8 1.8 4-4" />
      </svg>
    );
  }

  if (type === "wallet") {
    return (
      <svg {...commonProps}>
        <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18a2 2 0 0 1 2 2v2H15a3 3 0 0 0 0 6h5v2a2 2 0 0 1-2 2H6.5A2.5 2.5 0 0 1 4 16.5z" />
        <path d="M20 9v6h-5a3 3 0 0 1 0-6z" />
        <circle cx="15.5" cy="12" r=".7" fill="currentColor" stroke="none" />
      </svg>
    );
  }

  return (
    <svg {...commonProps}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 21a7.5 7.5 0 0 1 15 0" />
    </svg>
  );
}


function CustomerDashboard({
  user,
  booking,
  setBooking,
  bookings = [],
  mapData,
  setMapData,
  createBooking,
  loadBookings,
  updateBooking,
  logout,
  onUserUpdate,
}) {
  const [bookOpen, setBookOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  // V90_CUSTOMER_LANGUAGE_HOOK
  const v90Language = useAppLanguage();

  /*
  |--------------------------------------------------------------------------
  | Customer Page State
  |--------------------------------------------------------------------------
  | Wallet ab dashboard ke andar scroll section nahi hai. Yeh dedicated
  | customer page/view hai jo top navbar se open hota hai.
  */
  const [customerPage, setCustomerPage] = useState("dashboard");

  /*
  |--------------------------------------------------------------------------
  | Dashboard Wallet Visibility
  |--------------------------------------------------------------------------
  | Wallet sirf top navbar ke Wallet button se dedicated page me khulega.
  | Main dashboard/hero me duplicate Wallet shortcut intentionally hidden hai.
  | Existing shortcut code preserve kiya gaya hai taaki future me zarurat ho
  | to bina functionality lose kiye enable kiya ja sake.
  */
  const showDashboardWalletShortcut = false;

  const [rideTab, setRideTab] = useState("active");

  /*
  |------------------------------------------------------------------------
  | V63 Live Route Summary
  |------------------------------------------------------------------------
  | Active RideMap driver->pickup / driver->destination route ka live
  | distance + ETA yahan return karta hai, desktop/mobile dono ke liye.
  */
  const [liveRouteInfo, setLiveRouteInfo] = useState({
    pickup: null,
    drop: null,
    distance: 0,
    duration: 0,
    routeCoordinates: [],
    routeProvider: "",
    routeMode: "pickup_to_drop",
    driverLocationAvailable: false,
  });

  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");

  /*
  |--------------------------------------------------------------------------
  | Customer Wallet
  |--------------------------------------------------------------------------
  | User model me wallet already available hai. Customer dashboard par sirf
  | customer-useful balance dikhaya ja raha hai; driver commission fields ko
  | intentionally expose nahi kiya gaya.
  */
  const customerWalletBalance = Number(user?.wallet?.balance || 0);
  // Balance intentionally dashboard/wallet UI me expose nahi ho raha jab tak feature launch na ho.
  void customerWalletBalance;

  // Payment states
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  // ADD-ONLY V91: customer "Baad me pay karunga" — popup baar-baar nahi khulega
  const payLaterIdsRef = useRef(new Set());
  const releasedRideIdsRef=useRef(new Set());
  const [workflowNotice,setWorkflowNotice]=useState("");
  const [workflowNow,setWorkflowNow]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setWorkflowNow(Date.now()),15000);return()=>window.clearInterval(timer)},[]);
  const [otpDismissed,setOtpDismissed]=useState(false);
  const [paymentBooking, setPaymentBooking] = useState(null);
  const [paidBookingIds, setPaidBookingIds] = useState(new Set());

  // Rating states
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [ratingRide, setRatingRide] = useState(null);
  /*
  | Rated/skipped ride IDs localStorage mein rakho taaki page
  | refresh karne par popup dobara na aaye
  */
  const RATED_STORAGE_KEY = "himrideg_rated_rides";

  const loadRatedIds = () => {
    try {
      const saved = localStorage.getItem(RATED_STORAGE_KEY);
      return new Set(saved ? JSON.parse(saved) : []);
    } catch {
      return new Set();
    }
  };

  const ratedRideIdsRef = useRef(loadRatedIds());

  const markRideHandled = useCallback((rideId) => {
    if (!rideId) return;
    ratedRideIdsRef.current.add(String(rideId));
    try {
      // Sirf last 50 IDs rakho taaki storage na bhare
      const ids = Array.from(ratedRideIdsRef.current).slice(-50);
      localStorage.setItem(RATED_STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // storage fail ho toh ignore karo
    }
  }, []);

  // Local bookings state (socket updates ke liye)
  const [localBookings, setLocalBookings] = useState(bookings);

  /* ADD-ONLY: foreground customer OTP popup shown when driver marks arrived. */
  const [rideOtpPopup, setRideOtpPopup] = useState(null);
  const rideOtpRecoveryRef = useRef(new Set());

  const fileInputRef = useRef(null);
  const paymentShownRef = useRef(new Set());
  const paymentCompletedSeenRef = useRef(new Set());

  const [profile, setProfile] = useState({
    name: user?.name || "Customer",
    phone: user?.phone || "",
    alternativePhone: user?.alternativePhone || "",
    email: user?.email || "",
    profileImage: user?.profileImage || "",
    // V90_CUSTOMER_PROFILE_STATE — same fields as the app profile
    gender: user?.gender || "",
    dateOfBirth: String(user?.dateOfBirth || "").slice(0, 10),
  });

  // Sync localBookings with prop
  useEffect(() => {
    setLocalBookings(bookings);
  }, [bookings]);

  const selectableActive = (ride) => ACTIVE_STATUSES.includes(ride.status)
    && !isUpcomingScheduled(ride,workflowNow) && !customerReleased(ride)
    && !releasedRideIdsRef.current.has(idOf(ride));
  const activeRide = useMemo(()=>localBookings.find(selectableActive)||null,[localBookings,workflowNow]);
  const completedRides = useMemo(()=>localBookings.filter(ride=>["completed","cancelled","expired"].includes(ride.status)||customerReleased(ride)||releasedRideIdsRef.current.has(idOf(ride))),[localBookings]);
  const scheduledRides = useMemo(()=>localBookings.filter(ride=>isUpcomingScheduled(ride,workflowNow)).sort((a,b)=>dateOf(a)-dateOf(b)),[localBookings,workflowNow]);
  const activeRides = useMemo(()=>localBookings.filter(selectableActive),[localBookings,workflowNow]);

  const tabRides =
    rideTab === "completed"
      ? completedRides
      : rideTab === "scheduled"
      ? scheduledRides
      : activeRides;

  const driver =
    typeof activeRide?.driver === "object" ? activeRide.driver : {};

  const driverName =
    driver?.name || activeRide?.driverName || "Driver will be assigned";
  const driverPhone = driver?.phone || activeRide?.driverPhone || "";
  const vehicle = driver?.driverProfile?.vehicle || driver?.vehicle || {};
  const vehicleName =
    [vehicle?.brand, vehicle?.model].filter(Boolean).join(" ") ||
    activeRide?.vehicleName ||
    "HimRideG Taxi";
  const vehicleNumber =
    vehicle?.registrationNumber ||
    driver?.driverProfile?.vehicleNumber ||
    activeRide?.vehicleNumber ||
    "Number pending";
  const driverPhoto =
    driver?.profileImage || driver?.photo || activeRide?.driverPhoto || "";
  const reportedDriverLocation =
    [activeRide?.driverLocation, activeRide?.currentDriverLocation, driver?.currentLocation]
      .find((location) => normalizeRideFix(location)) || null;
  const driverLocation = useAssignedRideFix(
    idOf(activeRide), reportedDriverLocation, Boolean(activeRide)
  );

  const requestedVehicleType =
    vehicleTypeText(
      activeRide?.vehicleType ||
      booking?.vehicleType ||
      "sedan"
    );

  const liveRouteIsDriverBased =
    ["driver_to_pickup", "driver_to_drop"].includes(
      String(liveRouteInfo?.routeMode || "")
    ) && Boolean(liveRouteInfo?.driverLocationAvailable);

  const liveEtaMinutes =
    liveRouteIsDriverBased &&
    Number(liveRouteInfo?.duration || 0) > 0
      ? Math.max(1, Math.round(Number(liveRouteInfo.duration)))
      : 0;

  const liveDistanceKm =
    liveRouteIsDriverBased &&
    Number(liveRouteInfo?.distance || 0) > 0
      ? Number(liveRouteInfo.distance)
      : 0;

  const waitingForDriverGps =
    Boolean(activeRide) &&
    [
      "accepted",
      "fare_offered",
      "negotiating",
      "fare_accepted",
      "driver_arriving",
      "driver_arrived",
      "arrived"
    ].includes(String(activeRide?.status || "").toLowerCase()) &&
    !driverLocation;

  const canCancel = activeRide && ["pending","searching","searching_driver","driver_assigned","accepted","fare_offered","negotiating","fare_accepted","driver_arriving","driver_arrived","arrived"].includes(activeRide.status);
  const otpAvailable=Boolean(rideOtpPopup && rideOtpPopup.bookingId===idOf(activeRide) &&
    ["driver_arrived","arrived"].includes(activeRide?.status) && !activeRide?.startOtpVerified &&
    !activeRide?.rideStartOtp?.verified && !activeRide?.otpVerified &&
    Date.parse(rideOtpPopup.expiresAt)>workflowNow);
  useEffect(()=>{
    const onCashReported=(e)=>{const bid=String(e?.bookingId||"");if(!bid||e.rideReleased!==true)return;releasedRideIdsRef.current.add(bid);payLaterIdsRef.current.add(bid);setLocalBookings(old=>old.map(r=>idOf(r)===bid?{...r,...e}:r));setPaymentBooking(old=>idOf(old)===bid?null:old);if(idOf(paymentBooking)===bid)setShowPaymentModal(false);loadBookings?.();};
    socket.on("payment:cash-reported",onCashReported);return()=>socket.off("payment:cash-reported",onCashReported);
  },[paymentBooking,loadBookings]);
  const activeTitle=activeRide?.status==="driver_arriving"?`${driverName} is on the way to pick you up`:
    ["driver_arrived","arrived"].includes(activeRide?.status)?`${driverName} has arrived`:
      activeRide?.status==="started"?`On your way with ${driverName}`:statusText(activeRide?.status);


  /*
  |------------------------------------------------------------------------
  | V63 Driver Live Location — customer realtime bridge
  |------------------------------------------------------------------------
  | Backend do compatible payload shapes emit karta hai:
  | 1) REST/service: { bookingId, data: { location } }
  | 2) socket handler: { bookingId, location }
  | Dono ko normalize karke matching active booking me merge karte hain.
  */
  useEffect(() => {
    const handleDriverLocationUpdated = (payload = {}) => {
      const bookingId = String(
        payload?.bookingId ||
        payload?.data?.bookingId ||
        ""
      );

      const location =
        payload?.data?.location ||
        payload?.location ||
        payload?.driverLocation ||
        null;

      if (!bookingId || !location) {
        return;
      }

      setLocalBookings((current) =>
        current.map((ride) =>
          idOf(ride) === bookingId
            ? {
                ...ride,
                driverLocation: location,
                currentDriverLocation: location,
                ...(payload?.rideStatus || payload?.status
                  ? { status: payload?.rideStatus || payload?.status }
                  : {}),
              }
            : ride
        )
      );
    };

    socket.on(
      "driver:location:updated",
      handleDriverLocationUpdated
    );

    return () => {
      socket.off(
        "driver:location:updated",
        handleDriverLocationUpdated
      );
    };
  }, []);

  /*
  |------------------------------------------------------------------------
  | V63 Active Ride Room Join — reconnect-safe live map
  |------------------------------------------------------------------------
  | Customer default room ke saath active ride room bhi join karta hai,
  | taaki reconnect / cross-instance socket event me live GPS miss na ho.
  */
  useEffect(() => {
    const activeRideId = idOf(activeRide);

    if (!activeRideId) {
      return undefined;
    }

    const joinActiveRideRoom = () => {
      socket.emit(
        "ride:join",
        { bookingId: activeRideId },
        () => {}
      );
    };

    if (socket.connected) {
      joinActiveRideRoom();
    }

    socket.on("connect", joinActiveRideRoom);

    return () => {
      socket.off("connect", joinActiveRideRoom);

      if (socket.connected) {
        socket.emit(
          "ride:leave",
          { bookingId: activeRideId },
          () => {}
        );
      }
    };
  }, [idOf(activeRide)]);

  /*
  |------------------------------------------------------------------------
  | Phase 4 — Map-first Fare Negotiation Sheet
  |------------------------------------------------------------------------
  | Negotiation map ke upar bottom sheet me dikhegi. Ride started/completed
  | hote hi sheet hat jayegi; existing fare state/handlers unchanged hain.
  */
  const showMapFareSheet = Boolean(
    activeRide &&
      String(
        activeRide.fareStatus || ""
      ).toLowerCase() !== "fare_accepted" &&
      ![
        "fare_accepted",
        "started",
        "completed",
        "cancelled",
        "expired"
      ].includes(
        String(
          activeRide.status || ""
        ).toLowerCase()
      )
  );

  /* ──────────────────────────────────────────────────────────────────
     Ride Start OTP — customer popup + automatic close after verification
  ────────────────────────────────────────────────────────────────── */
  useEffect(() => {
    const handleOtpGenerated = (payload = {}) => {
      const otp = String(
        payload?.data?.otp ||
        payload?.otp ||
        payload?.data?.rideStartOtp ||
        payload?.rideStartOtp ||
        ""
      ).trim();
      const status = String(
        payload?.status || payload?.data?.booking?.status || ""
      ).toLowerCase();

      if (
        !/^\d{4,6}$/.test(otp) ||
        !["driver_arrived", "arrived"].includes(status)
      ) {
        return;
      }

      setRideOtpPopup({
        bookingId: String(payload?.bookingId || payload?.data?.booking?._id || ""),
        otp,
        expiresAt: payload?.data?.expiresAt || payload?.expiresAt || new Date(Date.now()+600000).toISOString()
      });
      setOtpDismissed(false);
    };

    const handleOtpVerified = (payload = {}) => {
      const bid = String(payload?.bookingId || payload?.data?.booking?._id || "");

      setRideOtpPopup((current) =>
        current && (!bid || current.bookingId === bid)
          ? null
          : current
      );
    };

    socket.on("ride:otp-generated", handleOtpGenerated);
    socket.on("ride:otp-verified", handleOtpVerified);

    return () => {
      socket.off("ride:otp-generated", handleOtpGenerated);
      socket.off("ride:otp-verified", handleOtpVerified);
    };
  }, []);

  /* ──────────────────────────────────────────────────────────────────
     OTP recovery after refresh/relogin/socket miss
     Backend stores only the secure OTP hash, so when the plain OTP socket
     packet is missed the customer requests one fresh OTP after a short grace.
  ────────────────────────────────────────────────────────────────── */
  useEffect(() => {
    const bookingId = idOf(activeRide);
    const status = String(activeRide?.status || "").toLowerCase();
    const verified = Boolean(
      activeRide?.startOtpVerified ||
      activeRide?.rideStartOtp?.verified ||
      activeRide?.otpVerified
    );

    // Manual OTP rule: customer must never generate/recover OTP merely because
    // the driver marked arrived. Driver explicitly generates it face-to-face.
    if (
      true ||
      !bookingId ||
      !["driver_arrived", "arrived"].includes(status) ||
      verified ||
      (rideOtpPopup && rideOtpPopup.bookingId === bookingId)
    ) {
      return undefined;
    }

    let cancelled = false;

    const timer = window.setTimeout(async () => {
      if (
        cancelled ||
        rideOtpRecoveryRef.current.has(bookingId)
      ) {
        return;
      }

      rideOtpRecoveryRef.current.add(bookingId);

      try {
        const response = await api.post(
          `/rides/${bookingId}/regenerate-start-otp`,
          { recovery: true }
        );

        if (cancelled) return;

        const result = response?.data?.data || response?.data || {};
        const otp = String(
          result?.rideStartOtp ||
          result?.otp ||
          result?.data?.rideStartOtp ||
          result?.data?.otp ||
          ""
        ).trim();

        if (/^\d{4,6}$/.test(otp)) {
          setRideOtpPopup({
            bookingId,
            otp,
            expiresAt:
              result?.otpExpiresAt ||
              result?.expiresAt ||
              result?.data?.otpExpiresAt ||
              result?.data?.expiresAt ||
              null
          });

          playHimRideGEventSound("otp").catch(() => {});
        }
      } catch {
        // Socket event or next dashboard hydration can still recover the OTP.
      } finally {
        rideOtpRecoveryRef.current.delete(bookingId);
      }
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      rideOtpRecoveryRef.current.delete(bookingId);
    };
  }, [
    activeRide?._id,
    activeRide?.status,
    activeRide?.startOtpVerified,
    activeRide?.rideStartOtp?.verified,
    activeRide?.otpVerified,
    rideOtpPopup
  ]);

  /* ──────────────────────────────────────────────────────────────────
     Socket Event Listeners — Fare Negotiation + Payment
  ────────────────────────────────────────────────────────────────── */
  useEffect(() => {
    // Fare offered by driver
    const handleFareOffered = (data) => {
      playHimRideGEventSound("fare_initial").catch(() => {});

      setLocalBookings((prev) =>
        prev.map((b) =>
          idOf(b) === String(data.bookingId)
            ? { ...b, fareStatus: "driver_offered", driverOfferedFare: data.driverOfferedFare, fareOfferCount: data.fareOfferCount }
            : b
        )
      );
    };

    // Driver final fare — customer Accept / Reject decision
    const handleFinalFareOffered = (data) => {
      const incomingFinalFare = Number(
        data?.driverFinalFareProposal || 0
      );

      if (incomingFinalFare > 0) {
        playHimRideGEventSound("fare_final").catch(() => {});
      }

      setLocalBookings((prev) =>
        prev.map((b) =>
          idOf(b) === String(data.bookingId)
            ? {
                ...b,
                fareStatus: "driver_final",
                driverFinalFareProposal: incomingFinalFare,
                customerCounterFare: Number(
                  data.customerCounterFare ||
                  b.customerCounterFare ||
                  0
                ),
                status: data.status || "negotiating"
              }
            : b
        )
      );
    };

    // Fare accepted (final customer confirmation)
    const handleFareAccepted = (data) => {
      playHimRideGEventSound("fare_locked").catch(() => {});

      const bid = String(data?.bookingId || "");
      let mergedRide = null;

      setLocalBookings((prev) =>
        prev.map((b) => {
          if (idOf(b) !== bid) {
            return b;
          }

          mergedRide = {
            ...b,
            ...data,
            fareStatus: "fare_accepted",
            finalFare: Number(data?.finalFare || lockedFareOf(b) || 0),
            status: "fare_accepted",
          };

          return mergedRide;
        })
      );

      if (AUTO_PAYMENT_MODAL_ENABLED && bid && String(data?.status || data?.rideStatus || "").toLowerCase() === "completed") {
        const currentRide = localBookings.find((ride) => idOf(ride) === bid);
        const paymentRide = {
          ...(currentRide || {}),
          ...(data || {}),
          _id: currentRide?._id || data?._id || bid,
          fareStatus: "fare_accepted",
          finalFare: Number(data?.finalFare || lockedFareOf(currentRide) || 0),
          status: "fare_accepted",
        };

        const stageKey = `${bid}:fare-plan`;
        if (!paymentShownRef.current.has(stageKey)) {
          paymentShownRef.current.add(stageKey);
          setPaymentBooking(paymentRide);
          setShowPaymentModal(true);
        }
      }
    };

    // Final fare rejected — current driver release + re-dispatch
    const handleFareRejected = (data) => {
      const bid =
        String(
          data?.bookingId ||
            data?._id ||
            ""
        );

      if (!bid) {
        return;
      }

      playHimRideGEventSound("ride_cancelled").catch(() => {});

      setLocalBookings((prev) =>
        prev.map((b) =>
          idOf(b) === bid
            ? {
                ...b,
                ...data,
                fareStatus: "fare_rejected",
                status:
                  data?.status ||
                  data?.rideStatus ||
                  "searching_driver",
                driver: null
              }
            : b
        )
      );

      loadBookings?.();
    };

    // Payment requested
    const handlePaymentRequested = (data) => {
      const bid = String(data?.bookingId || "");

      if (!bid) {
        return;
      }

      playHimRideGEventSound("payment_required").catch(() => {});

      // Dashboard/socket se payment popup auto-open nahi karna.
      if (!AUTO_PAYMENT_MODAL_ENABLED) {
        return;
      }

      /*
      |--------------------------------------------------------------------
      | HARD RULE: payment only after driver completes ride
      |--------------------------------------------------------------------
      | Fare lock/pay-now socket event payment modal ko early open nahi karega.
      | Existing local ride ka status completed hona compulsory hai.
      */
      const currentRide = localBookings.find(
        (ride) => idOf(ride) === bid
      );

      const mergedRide = {
        ...(currentRide || {}),
        ...(data || {}),
        _id: currentRide?._id || data?._id || bid,
      };

      if (!canAutoOpenPayment(mergedRide, paidBookingIds)||releasedRideIdsRef.current.has(bid)||payLaterIdsRef.current.has(bid)) {
        return;
      }

      const stageKey = `${bid}:requested:${mergedRide.status || "unknown"}:${paymentPlanOf(mergedRide) || "choose"}`;

      if (!paymentShownRef.current.has(stageKey)) {
        paymentShownRef.current.add(stageKey);
        setPaymentBooking(mergedRide);
        setShowPaymentModal(true);
      }
    };

    const handleAdvanceRequested = (data = {}) => {
      const bid = String(data?.bookingId || "");
      if (!bid) return;
      playHimRideGEventSound("popup").catch(() => {});

      const currentRide = localBookings.find((ride) => idOf(ride) === bid);
      const mergedRide = {
        ...(currentRide || {}),
        ...(data || {}),
        _id: currentRide?._id || data?._id || bid,
        advanceStatus: "requested",
      };

      setLocalBookings((prev) =>
        prev.map((ride) => (idOf(ride) === bid ? { ...ride, ...mergedRide } : ride))
      );

      // Launch-safe: advance events are preserved as data, but payment UI opens
      // only after the backend-authoritative completed + unpaid state.
      if (canAutoOpenPayment(mergedRide, paidBookingIds)&&!releasedRideIdsRef.current.has(bid)&&!payLaterIdsRef.current.has(bid)) {
        setPaymentBooking(mergedRide);
        setShowPaymentModal(true);
      }
    };

    const handlePaidAwaitingDriver = () => {
      // Await canonical receipt state; a payment intent/pre-confirm isn't Paid.
      loadBookings?.();
    };

    const handlePaymentPlanUpdated = (data = {}) => {
      const bid = String(data?.bookingId || "");
      if (!bid) return;

      setLocalBookings((prev) =>
        prev.map((ride) =>
          idOf(ride) === bid
            ? { ...ride, ...data }
            : ride
        )
      );

      setPaymentBooking((current) =>
        current && idOf(current) === bid
          ? { ...current, ...data }
          : current
      );
    };

    const handlePaymentCompleted = (data = {}) => {
      const paymentMethod = String(data?.paymentMethod || "").toLowerCase();
      const bid = String(data?.bookingId || "");
      if (!bid) return;
      if(String(data?.paymentStatus||data?.payment?.status||data?.booking?.paymentStatus||"").toLowerCase()!=="paid"){
        loadBookings?.();return;
      }

      /*
      | Cash confirmation compatibility me server payment:confirmed aur
      | payment:completed dono emit kar sakta hai. Same payment ka sound ek hi
      | baar play ho; state updates idempotent rehne diye gaye hain.
      */
      const completionKey = `${bid}:${paymentMethod || "unknown"}:${String(data?.paidAt || "paid")}`;
      if (!paymentCompletedSeenRef.current.has(completionKey)) {
        paymentCompletedSeenRef.current.add(completionKey);
        playHimRideGEventSound(
          paymentMethod === "cash" ? "cash_payment_success" : "online_payment_success"
        ).catch(() => {});
      }

      setLocalBookings((prev) =>
        prev.map((ride) =>
          idOf(ride) === bid
            ? { ...ride, ...data, paymentStatus: "paid" }
            : ride
        )
      );

      setPaidBookingIds((prev) => new Set([...prev, bid]));

      setPaymentBooking((current) =>
        current && idOf(current) === bid
          ? { ...current, ...data, paymentStatus: "paid" }
          : current
      );

      if (idOf(paymentBooking) === bid) {
        setShowPaymentModal(false);
        setPaymentBooking(null);
      }
    };

    /*
    |--------------------------------------------------------------------------
    | Cross-client fare status fallback
    |--------------------------------------------------------------------------
    | REST/mobile action ka canonical status event miss na ho. Isse app me
    | fare bhejne par website customer dashboard turant same state dikhata hai.
    */
    const handleFareStatusUpdated = (data = {}) => {
      const bid = String(data?.bookingId || "");
      if (!bid) return;

      setLocalBookings((prev) =>
        prev.map((ride) =>
          idOf(ride) === bid
            ? {
                ...ride,
                ...data,
                status:
                  data?.rideStatus ||
                  data?.status ||
                  ride.status,
                fareStatus:
                  data?.fareStatus ||
                  ride.fareStatus
              }
            : ride
        )
      );
    };

    const handleReconnect = () => {
      loadBookings?.();
    };

    socket.on("connect", handleReconnect);
    socket.on("fare:offered", handleFareOffered);
    socket.on("fare:driver-offered", handleFareOffered);
    socket.on("fare:final-offered", handleFinalFareOffered);
    socket.on("fare:accepted", handleFareAccepted);
    socket.on("fare:status:updated", handleFareStatusUpdated);
    socket.on("fare:final-rejected", handleFareRejected);
    socket.on("fare:rejected", handleFareRejected);
    socket.on("payment:requested", handlePaymentRequested);
    socket.on("payment:advance-requested", handleAdvanceRequested);
    socket.on("payment:paid-awaiting-driver", handlePaidAwaitingDriver);
    socket.on("payment:plan-updated", handlePaymentPlanUpdated);
    socket.on("payment:method-updated", handlePaymentPlanUpdated);
    socket.on("payment:completed", handlePaymentCompleted);
    socket.on("payment:confirmed", handlePaymentCompleted);

    return () => {
      socket.off("connect", handleReconnect);
      socket.off("fare:offered", handleFareOffered);
      socket.off("fare:driver-offered", handleFareOffered);
      socket.off("fare:final-offered", handleFinalFareOffered);
      socket.off("fare:accepted", handleFareAccepted);
      socket.off("fare:status:updated", handleFareStatusUpdated);
      socket.off("fare:final-rejected", handleFareRejected);
      socket.off("fare:rejected", handleFareRejected);
      socket.off("payment:requested", handlePaymentRequested);
      socket.off("payment:advance-requested", handleAdvanceRequested);
      socket.off("payment:paid-awaiting-driver", handlePaidAwaitingDriver);
      socket.off("payment:plan-updated", handlePaymentPlanUpdated);
      socket.off("payment:method-updated", handlePaymentPlanUpdated);
      socket.off("payment:completed", handlePaymentCompleted);
      socket.off("payment:confirmed", handlePaymentCompleted);
    };
  }, [localBookings, paidBookingIds, loadBookings]);

  useEffect(() => {
    const handleOnline = () => {
      loadBookings?.();

      if (!socket.connected) {
        socket.connect();
      }
    };

    window.addEventListener("online", handleOnline);

    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [loadBookings]);

  /* ──────────────────────────────────────────────────────────────────
     Persistent Payment Modal — Advance Request + Post-Ride Payment Pending
     Backend state is authoritative, so refresh/login/socket miss ke baad bhi
     account load hote hi required popup dobara khul jayega.
  ────────────────────────────────────────────────────────────────── */
  useEffect(() => {
    if (!AUTO_PAYMENT_MODAL_ENABLED) return;

    const paymentFlowRide = localBookings.find((ride) =>
      canAutoOpenPayment(ride, paidBookingIds) &&
      !releasedRideIdsRef.current.has(idOf(ride)) &&
      // ADD-ONLY V91: pay-later ride auto-popup nahi kholti
      !ride?.customerPayLaterAt &&
      !payLaterIdsRef.current.has(idOf(ride))
    );

    if (!paymentFlowRide) return; // a manually reopened pending receipt stays visible
    if (showPaymentModal && idOf(paymentBooking)!==idOf(paymentFlowRide)) return;

    const bid = idOf(paymentFlowRide);
    if (!bid) return;

    setPaymentBooking((current) => {
      if (current && idOf(current) === bid) {
        return { ...current, ...paymentFlowRide };
      }
      return paymentFlowRide;
    });
    setShowPaymentModal(true);
  }, [localBookings, paidBookingIds, paymentBooking?.status, showPaymentModal]);

  /* ──────────────────────────────────────────────────────────────────
     Auto Rating Modal — Ride Complete + Payment Done ke baad
  ────────────────────────────────────────────────────────────────── */
  useEffect(() => {
    // Modal already khula hai toh kuch mat karo
    if (showRatingModal) return;

    const TWO_HOURS = 2 * 60 * 60 * 1000;
    const now = Date.now();

    // Sirf HAAL HI MEIN complete hui ride ke liye popup dikhao.
    // Purani rides ke liye customer ko baar-baar pareshan mat karo.
    const unratedCompleted = localBookings.find((ride) => {
      if (ride.status !== "completed") return false;
      if (ride.rating?.customerRating) return false;
      if (ratedRideIdsRef.current.has(String(idOf(ride)))) return false;

      const completedTime = new Date(
        ride.completedAt || ride.updatedAt || ride.createdAt || 0
      ).getTime();

      // 2 ghante se purani ride ke liye popup nahi
      if (!completedTime || now - completedTime > TWO_HOURS) {
        // Purani ride ko permanently skip mark kar do
        markRideHandled(idOf(ride));
        return false;
      }

      return true;
    });

    if (!unratedCompleted) return;

    // Payment wali ride ke liye payment complete hone ka wait karo
    const fare = fareOf(unratedCompleted);
    const isPaid =
      unratedCompleted.paymentStatus === "paid" ||
      unratedCompleted.payment?.status === "paid" ||
      /*
      |--------------------------------------------------------------------------
      | Cash payment backend-authoritative confirmation ke baad hi PAID
      |--------------------------------------------------------------------------
      |
      | Customer Payment Done ya assigned driver Cash Received me se jo pehle
      | backend confirm kare, wahi payment ko paid banata hai aur ride release hoti hai.
      |
      */
      fare === 0;

    if (!isPaid) return;

    // 2.5 second delay taaki payment modal pehle close ho sake
    const timer = setTimeout(() => {
      if (!ratedRideIdsRef.current.has(String(idOf(unratedCompleted)))) {
        setRatingRide(unratedCompleted);
        setShowRatingModal(true);
      }
    }, 2500);

    return () => clearTimeout(timer);
  }, [localBookings, showRatingModal, markRideHandled]);

  /* ──────────────────────────────────────────────────────────────────
     Rating Submit Handler
  ────────────────────────────────────────────────────────────────── */
  const handleRatingSubmit = useCallback(
    async (stars, review) => {
      if (!ratingRide) return;
      const bookingId = idOf(ratingRide);
      await api.post(`/rides/${bookingId}/rate-driver`, {
        rating: stars,
        review,
      });
      // Mark as rated taaki dobara na aaye (localStorage mein bhi)
      markRideHandled(bookingId);
      // Local state bhi update karo
      setLocalBookings((prev) =>
        prev.map((b) =>
          idOf(b) === bookingId
            ? { ...b, rating: { ...b.rating, customerRating: stars, customerReview: review } }
            : b
        )
      );
      setShowRatingModal(false);
      setRatingRide(null);
    },
    [ratingRide, markRideHandled]
  );

  const handleRatingSkip = useCallback(() => {
    if (ratingRide) {
      // Skip karne par bhi permanently mark karo -
      // page refresh ke baad dobara popup nahi aayega
      markRideHandled(idOf(ratingRide));
    }
    setShowRatingModal(false);
    setRatingRide(null);
  }, [ratingRide, markRideHandled]);

  /* ──────────────────────────────────────────────────────────────────
     Fare Negotiation Handlers
  ────────────────────────────────────────────────────────────────── */
  const handleFareAccept = useCallback(
    async (bookingId, amount) => {
      try {
        const { data } =
          await api.post(
            `/fares/${bookingId}/customer-accept-final`,
            {}
          );

        const result =
          data?.data ||
          data ||
          {};

        const acceptedFare =
          Number(
            result.finalFare ||
            amount ||
            0
          );

        setLocalBookings(
          (
            previous
          ) =>
            previous.map(
              (
                booking
              ) =>
                idOf(
                  booking
                ) ===
                String(
                  bookingId
                )
                  ? {
                      ...booking,
                      fareStatus:
                        "fare_accepted",
                      status:
                        "fare_accepted",
                      finalFare:
                        acceptedFare,
                      driverFinalFareProposal:
                        acceptedFare
                    }
                  : booking
            )
        );

        const paymentRide = {
          ...(localBookings.find((ride) => idOf(ride) === String(bookingId)) || {}),
          bookingId,
          fareStatus: "fare_accepted",
          status: "fare_accepted",
          finalFare: acceptedFare,
          driverFinalFareProposal: acceptedFare,
          paymentPlan: result.paymentPlan || null,
          paymentTiming: result.paymentTiming || "pay_later",
          paymentStatus: result.paymentStatus || "pending",
        };

        if (canCustomerPayRide(paymentRide, paidBookingIds)) {
          paymentShownRef.current.add(`${bookingId}:completed-payment`);
          setPaymentBooking(paymentRide);
          setShowPaymentModal(true);
        }

        /*
        |--------------------------------------------------------------------------
        | Fare Lock -> Payment Plan Popup
        |--------------------------------------------------------------------------
        | Final fare accept hote hi customer ko payment-plan popup milta hai.
        | Legacy pay_now booking ko Advance plan ki tarah treat karte hain.
        | Nayi booking me customer popup se Online / Advance / Scheduled choose
        | karta hai. Scheduled option me Pay Now hamesha available rehta hai.
        */

        if (result.paymentRequiredNow) {
          setLocalBookings((previous) =>
            previous.map((ride) =>
              idOf(ride) === String(bookingId)
                ? {
                    ...ride,
                    paymentTiming: "pay_now",
                    paymentPlan:
                      ride.paymentPlan ||
                      result.paymentPlan ||
                      "advance",
                    paymentStatus:
                      ride.paymentStatus === "paid"
                        ? "paid"
                        : result.paymentStatus ||
                          ride.paymentStatus ||
                          "pending",
                  }
                : ride
            )
          );
        }

        await loadBookings?.();
      } catch (error) {
        alert(
          error?.response?.data?.message ||
            error?.message ||
            "Final fare accept nahi ho saka"
        );
      }
    },
    [
      loadBookings,
      localBookings
    ]
  );

  const handleFareCounter = useCallback(
    async (bookingId, counterAmount) => {
      const amount =
        Number(counterAmount);

      if (
        !Number.isFinite(amount) ||
        amount < 50 ||
        amount > 10000
      ) {
        alert(
          "Valid counter fare ₹50 se ₹10,000 ke beech enter karo"
        );
        return;
      }

      try {
        /*
        |------------------------------------------------------------------
        | One-time customer counter — REST write authority
        |------------------------------------------------------------------
        | Mobile aur website dono same protected endpoint use karenge.
        | Backend second counter ko reject karega, isliye state dono clients
        | me deterministic rahegi.
        |------------------------------------------------------------------
        */

        const { data } =
          await api.post(
            `/fares/${bookingId}/customer-counter`,
            {
              fare: amount
            }
          );

        const result =
          data?.data ||
          data ||
          {};

        setLocalBookings((prev) =>
          prev.map((b) =>
            idOf(b) === String(bookingId)
              ? {
                  ...b,
                  fareStatus:
                    result.fareStatus ||
                    "customer_countered",
                  customerCounterFare:
                    Number(
                      result.counterFare ||
                        amount
                    ),
                  fareOfferCount:
                    Number(
                      result.fareOfferCount ||
                        2
                    ),
                  status: "negotiating"
                }
              : b
          )
        );

        await loadBookings?.();
      } catch (error) {
        alert(
          error?.response?.data?.message ||
            error?.message ||
            "Counter offer nahi ho saka"
        );
      }
    },
    [
      loadBookings
    ]
  );

  const handleFareReject = useCallback(
    async (bookingId) => {
      try {
        await api.post(
          `/fares/${bookingId}/customer-reject-final`,
          {}
        );

        setLocalBookings(
          (
            previous
          ) =>
            previous.map(
              (
                booking
              ) =>
                idOf(
                  booking
                ) ===
                String(
                  bookingId
                )
                  ? {
                      ...booking,
                      fareStatus:
                        "fare_rejected",
                      driver:
                        null,
                      status:
                        "searching_driver"
                    }
                  : booking
            )
        );

        await loadBookings?.();
      } catch (error) {
        alert(
          error?.response?.data?.message ||
            error?.message ||
            "Final fare reject nahi hua"
        );
      }
    },
    [
      loadBookings
    ]
  );

  const handlePaymentBookingUpdate = useCallback((update = {}) => {
    const bid = String(update?.bookingId || idOf(paymentBooking) || "");
    if (!bid) return;

    setLocalBookings((previous) =>
      previous.map((ride) =>
        idOf(ride) === bid
          ? { ...ride, ...update }
          : ride
      )
    );

    setPaymentBooking((current) =>
      current && idOf(current) === bid
        ? { ...current, ...update }
        : current
    );
  }, [paymentBooking]);

  /* ──────────────────────────────────────────────────────────────────
     Payment Success Handler
  ────────────────────────────────────────────────────────────────── */
  const handlePaymentSuccess = useCallback((paymentData) => {
    const bid = idOf(paymentBooking);
    const method = String(paymentData?.paymentMethod || "").toLowerCase();

    /*
    |--------------------------------------------------------------------------
    | Independent payment completion
    |--------------------------------------------------------------------------
    | Online verification, customer Cash Payment Done, ya driver Receive Cash
    | me se authoritative backend paid response aate hi ride paid hai. Customer
    | aur driver ko ek-dusre ke UI acknowledgement ka wait nahi karna.
    */

    if (
      bid &&
      String(paymentData?.paymentStatus || "").toLowerCase() === "paid" &&
      String(paymentData?.status || paymentData?.booking?.status || "").toLowerCase() === "completed"
    ) {
      setPaidBookingIds((prev) => new Set([...prev, bid]));
    }

    loadBookings?.();

    if (
      String(
        paymentData?.paymentStatus ||
          ""
      ).toLowerCase() === "paid"
    ) {
      /*
      |--------------------------------------------------------------------------
      | Manual Paid Receipt Close — Phase 13
      |--------------------------------------------------------------------------
      | PaymentModal me existing Done ✓ / Close button already hai. Paid receipt
      | ko 3 second me force-close nahi karenge; customer apni marzi se close
      | karega. Purana auto-close path compatibility/reference ke liye preserve
      | hai but intentionally disabled.
      |--------------------------------------------------------------------------
      */

      const autoClosePaidReceipt =
        false;

      if (
        autoClosePaidReceipt
      ) {
        setTimeout(() => {
          setShowPaymentModal(
            false
          );

          setPaymentBooking(
            null
          );
        }, 3000);
      }
    }
  }, [paymentBooking, loadBookings]);

  /* ──────────────────────────────────────────────────────────────────
     Other Handlers
  ────────────────────────────────────────────────────────────────── */
  const openBookRide = () => {
    setBooking((current) => ({
      ...current,
      customerPhone: current.customerPhone || user?.phone || "",
      bookingMode: current.bookingMode || "now",
      riderFor: current.riderFor || "self",
    }));
    setBookOpen(true);
  };

  const saveProfile = async (event) => {
    event.preventDefault();
    setProfileMessage("");
    setProfileSaving(true);
    try {
      const { data } = await api.patch("/auth/customer/profile", {
        name: profile.name.trim(),
        alternativePhone: profile.alternativePhone.trim(),
        email: profile.email.trim(),
        profileImage: profile.profileImage,
        // V90_CUSTOMER_PROFILE_SEND
        gender: profile.gender || "",
        dateOfBirth: profile.dateOfBirth || "",
      });
      const updatedUser = data?.data?.user || data?.user || data?.data;
      if (updatedUser?._id) {
        localStorage.setItem("himrideg_user", JSON.stringify(updatedUser));
        sessionStorage.setItem("himrideg_user", JSON.stringify(updatedUser));
        setProfile({
          name: updatedUser.name || "Customer",
          phone: updatedUser.phone || "",
          alternativePhone: updatedUser.alternativePhone || "",
          email: updatedUser.email || "",
          profileImage: updatedUser.profileImage || "",
          // V90_CUSTOMER_PROFILE_SAVED — show what the server saved
          gender: updatedUser.gender || "",
          dateOfBirth: String(updatedUser.dateOfBirth || "").slice(0, 10),
        });
        onUserUpdate?.(updatedUser);
      }
      setProfileMessage(data?.message || "Profile successfully update ho gayi");
    } catch (error) {
      setProfileMessage(
        error?.response?.data?.message || error?.message || "Profile update nahi hui"
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const choosePhoto = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const profileImage = await resizeProfileImage(file);
      setProfile((current) => ({ ...current, profileImage }));
      setProfileMessage("");
    } catch (error) {
      setProfileMessage(error.message);
    } finally {
      event.target.value = "";
    }
  };

  const cancelActiveRide = () => {
    if (
      !activeRide ||
      !window.confirm("Kya aap ride cancel karna chahte hain?")
    ) return;
    updateBooking(idOf(activeRide), "cancelled");
  };

  const openDashboardPage = useCallback(() => {
    setCustomerPage("dashboard");

    window.requestAnimationFrame(() => {
      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    });
  }, []);

  const openWalletPage = useCallback(() => {
    setCustomerPage("wallet");

    window.requestAnimationFrame(() => {
      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    });
  }, []);

  const scrollToRides = (tab) => {
    setCustomerPage("rides");
    setRideTab(tab);

    window.setTimeout(() => {
      document
        .getElementById("customer-rides")
        ?.scrollIntoView({ behavior: "smooth" });
    }, 0);
  };

  const openBookingsFromNav = () => {
    setCustomerPage("dashboard");
    openBookRide();
  };

  const openPaymentForRide = useCallback(
    (ride) => {
      if (!canCustomerPayRide(ride, paidBookingIds)) {
        window.alert(
          "Payment driver ke ride complete karne aur final fare lock hone ke baad hi enable hoga."
        );
        return;
      }

      setPaymentBooking(ride);
      setShowPaymentModal(true);
    },
    [paidBookingIds]
  );

  /*
  |--------------------------------------------------------------------------
  | Book Ride -> Back To Main Dashboard
  |--------------------------------------------------------------------------
  | Parent createBooking success par ride object/true return karta hai. Sirf
  | successful booking par modal close hota hai; validation/API error par form
  | wahi khula rehta hai taaki customer details correct kar sake.
  */
  const createBookingAndReturnToDashboard = async (event) => {
    const result = await createBooking(event);

    if (!result) {
      return;
    }

    setBookOpen(false);
    setCustomerPage("dashboard");

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  /* ──────────────────────────────────────────────────────────────────
     Render
  ────────────────────────────────────────────────────────────────── */
  return (
    <div className={`customerV2 customerPage-${customerPage}`}>
      {/* V113: driver payment confirm notice + report */}
      <V113CustomerPaymentNotice />
      <header className="cvTopbar">
        <button
          className="cvBrand"
          type="button"
          onClick={openDashboardPage}
        >
          <span>HG</span>
          <strong>
            Him<span>Ride</span>G<small>Customer</small>
          </strong>
        </button>

        <nav>
          <button
            className={customerPage === "dashboard" ? "active" : ""}
            onClick={openDashboardPage}
          >
            Dashboard
          </button>
          <button onClick={() => scrollToRides("active")}>My Rides</button>
          <button onClick={openBookingsFromNav}>Bookings</button>
          <button
            className={customerPage === "wallet" ? "active" : ""}
            onClick={openWalletPage}
          >
            Wallet
          </button>
          <button onClick={() => setProfileOpen(true)}>Profile</button>
          <button onClick={() => window.alert("Support: HimRideG team se contact karein")}>
            Support
          </button>
        </nav>

        <div className="cvTopActions">
          <button className="cvBell" type="button" aria-label="Notifications">
            ♧<b>{activeRides.length}</b>
          </button>

          <button
            className="cvUserButton"
            type="button"
            onClick={() => setProfileOpen(true)}
          >
            <span className="cvAvatar">
              {profile.profileImage ? (
                <img src={profile.profileImage} alt={profile.name} />
              ) : (
                initials(profile.name)
              )}
            </span>
            <strong>{profile.name}</strong>
            <span>⌄</span>
          </button>

          <button className="cvLogout" type="button" onClick={logout}>
            ⇥ Logout
          </button>
        </div>
      </header>

      <main className={`cvMain ${onRoad(activeRide)&&customerPage==="dashboard"?"hrgV117CustomerActive":""}`}>
        {workflowNotice&&<p role="status" className="hrgV117Notice">{workflowNotice}</p>}
        {customerPage === "wallet" ? (
          <CustomerWalletPage
            rides={localBookings}
            activeRide={activeRide}
            paidBookingIds={paidBookingIds}
            onPay={openPaymentForRide}
            onBack={openDashboardPage}
            onBookRide={openBookingsFromNav}
            onShowCompleted={() => scrollToRides("completed")}
            onRefresh={loadBookings}
          />
        ) : customerPage === "safety" ? (
          <CustomerSafetyPage activeRide={activeRide} onBack={openDashboardPage} />
        ) : (
          <>
        <section className="cvAppMobileHome">
          <div className="cvAppLocationRow">
            <span>⌾</span>
            <strong>{activeRide ? pickupOf(activeRide).split(",")[0] : "Himachal Pradesh"}</strong>
            <button type="button" onClick={() => scrollToRides("active")}>🔔{activeRides.length > 0 ? <b>{activeRides.length > 9 ? "9+" : activeRides.length}</b> : null}</button>
          </div>
          <div className="cvAppBanner">
            <div className="cvAppBannerShade" />
            <div className="cvAppBannerCopy">
              <small>Hello,</small>
              <h2>{String(profile.name || "Customer").trim().split(/\s+/)[0]}</h2>
              {activeRide ? (
                <>
                  <p><span>{pickupOf(activeRide)}</span><b>→</b><strong>{dropOf(activeRide)}</strong></p>
                  <button type="button" onClick={() => document.getElementById("customer-active-ride")?.scrollIntoView({ behavior: "smooth" })}>{statusText(activeRide.status)} · Open ride →</button>
                </>
              ) : (
                <>
                  <p className="cvAppTravel">Travel <strong>With Us</strong></p>
                  <button type="button" className="cvAppGo" onClick={openBookRide}>GO <b>›</b></button>
                </>
              )}
            </div>
          </div>
        </section>

        <section className="cvHero">
          <div>
            <h1>
              Namaste, <span>{profile.name}</span>
            </h1>
            <p>Aapki ride, aapke apne pahadon mein.</p>

            <div
              style={{
                display: "flex",
                gap: 12,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <button onClick={openBookRide}>🚕 &nbsp; Book New Ride</button>

              {showDashboardWalletShortcut && (
                <button
                  type="button"
                  onClick={openWalletPage}
                  style={{
                    background: "#ffffff",
                    color: "#111318",
                    border: "1px solid #ffc400",
                  }}
                >
                  💰 Wallet
                </button>
              )}
            </div>
          </div>
          <div className="cvMountains" aria-hidden="true" />
        </section>

        <section className="cvOverview">
          <article className="cvActiveRide" id="customer-active-ride">
            <header>
              <h2>{onRoad(activeRide)?activeTitle:"Your Active Ride"}</h2>
              <span className={activeRide ? "live" : "idle"}>
                ● {activeRide ? "Live" : "No active ride"}
              </span>
            </header>

            {activeRide ? (
              <>
                <div className="cvRideBody">
                  <div className="cvRouteInfo">
                    <div className="cvStop pickup">
                      <i />
                      <span>
                        Pickup
                        <strong>{pickupOf(activeRide)}</strong>
                      </span>
                    </div>

                    <div className="cvStop drop">
                      <i />
                      <span>
                        Drop
                        <strong>{dropOf(activeRide)}</strong>
                      </span>
                    </div>

                    <div className="cvRideNumbers">
                      <span>
                        Fare
                        <strong>
                          {fareOf(activeRide) > 0 ? (
                            <>
                              ₹{money(fareOf(activeRide))}
                              {activeRide.fareStatus === "fare_accepted" && (
                                <small
                                  style={{
                                    color: "#22c55e",
                                    marginLeft: 4,
                                  }}
                                >
                                  🔒 Locked
                                </small>
                              )}
                            </>
                          ) : (
                            "Waiting for driver"
                          )}
                        </strong>
                      </span>
                      <span>
                        Distance
                        <strong>
                          {distanceOf(activeRide)
                            ? `${distanceOf(activeRide).toFixed(1)} km`
                            : "—"}
                        </strong>
                      </span>
                      <span>
                        Status
                        <strong>{statusText(activeRide.status)}</strong>
                      </span>
                    </div>

                    {/*
                      Legacy source position preserved for full-code safety.
                      Phase 4 CSS hides this slot because the same component
                      now renders as a map bottom-sheet below.
                    */}
                    <div className="fareNegotiationLegacySlot">
                      {!showMapFareSheet && (
                        <FareNegotiationUI
                          ride={activeRide}
                          onAccept={handleFareAccept}
                          onCounter={handleFareCounter}
                          onReject={handleFareReject}
                        />
                      )}
                    </div>
                  </div>

                  <div className="cvDriverInfo">
                    <div className="cvDriverHead">
                      <span className="cvDriverPhoto">
                        {driverPhoto ? (
                          <img src={driverPhoto} alt={driverName} />
                        ) : (
                          initials(driverName)
                        )}
                      </span>
                      <div>
                        <strong>{driverName}</strong>
                        <small>
                          ⭐{" "}
                          {driver?.driverProfile?.rating || driver?.rating || "5.0"}
                        </small>
                      </div>
                    </div>
                    {/* V114: gaadi number sirf "Go to Pickup" ke baad */}
                    <p>
                      {onRoad(activeRide) ? vehicleNumber : "Vehicle number appears after fare acceptance"}
                    </p>
                    <p>{vehicleName}</p>
                    {onRoad(activeRide)&&<AssignedVehiclePhoto bookingId={idOf(activeRide)} plate={vehicleNumber}/>}
                    <p className="cvRequestedVehicle">
                      <strong>Requested:</strong> {requestedVehicleType}
                    </p>
                    {liveEtaMinutes > 0 && (
                      <p className="cvDriverEta">
                        <strong>ETA:</strong> {liveEtaMinutes} min
                        {liveDistanceKm > 0
                          ? ` • ${liveDistanceKm.toFixed(1)} km`
                          : ""}
                      </p>
                    )}
                    {waitingForDriverGps && (
                      <p className="cvDriverEta cvDriverGpsWaitingV64">
                        🔵 Waiting for driver live location…
                      </p>
                    )}
                    <b className="cvStatusPill">● {statusText(activeRide.status)}</b>
                  </div>
                </div>

                <div className="cvRideActions">
                  <button
                    disabled={!driverPhone || !canUseV75RideContact(activeRide)}
                    onClick={() => {
                      if (driverPhone && canUseV75RideContact(activeRide)) window.location.href = `tel:${driverPhone}`;
                    }}
                  >
                    ☎ Call Driver
                  </button>

                  <button
                    disabled={!driverPhone || !canUseV75RideContact(activeRide)}
                    onClick={() => {
                      if (!driverPhone || !canUseV75RideContact(activeRide)) return;

                      const message = encodeURIComponent(
                        `Namaste, main HimRideG booking ${activeRide?.bookingNumber || idOf(activeRide) || ""} ke baare mein message kar raha/rahi hoon.`
                      );

                      window.location.href = `sms:${driverPhone}?body=${message}`;
                    }}
                    title={driverPhone ? "Message driver" : "Driver number abhi available nahi hai"}
                  >
                    ▤ Message
                  </button>

                  {/* Manual Payment Button — ride complete hone pe */}
                  {canCustomerPayRide(activeRide, paidBookingIds) && (
                      <button
                        className="payNowBtn"
                        style={{
                          background: "linear-gradient(135deg, #fbbf24, #f59e0b)",
                          color: "#000",
                          fontWeight: 700,
                          border: "none",
                          borderRadius: 10,
                          padding: "10px 16px",
                          cursor: "pointer",
                        }}
                        onClick={() => openPaymentForRide(activeRide)}
                      >
                        💳 Pay ₹{money(lockedFareOf(activeRide))}
                      </button>
                    )}

                  {["driver_arrived","arrived"].includes(activeRide.status)&&<button type="button" disabled={!otpAvailable} onClick={()=>setOtpDismissed(false)}>{otpAvailable?"Show ride OTP":"Waiting for driver to generate OTP"}</button>}
                  {canCancel && (
                    <button className="danger" onClick={cancelActiveRide}>
                      Cancel Ride
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="cvEmpty">
                <span>🚕</span>
                <h3>Abhi koi active ride nahi hai</h3>
                <p>Pickup aur destination select karke ride book karein.</p>
                <button onClick={openBookRide}>Book a Ride</button>
              </div>
            )}
          </article>

          <article className="cvLiveMap">
            <header>
              <h2>{onRoad(activeRide)?activeTitle:"Live Route"}</h2>
              <span>
                {activeRide
                  ? waitingForDriverGps
                    ? `${activeTitle} • GPS connecting`
                    : `${activeTitle}${
                        liveEtaMinutes > 0
                          ? ` • ${liveEtaMinutes} min`
                          : ""
                      }`
                  : "Ready"}
              </span>
            </header>

            <div className="cvMapFrame">
              <RideMap
                key={activeRide ? idOf(activeRide) : "booking-map"}
                ride={activeRide}
                onLocationChange={setLiveRouteInfo}
                onAddressChange={() => {}}
                pickupAddress={
                  activeRide
                    ? pickupOf(activeRide)
                    : booking.pickup
                }
                dropAddress={
                  activeRide
                    ? dropOf(activeRide)
                    : booking.dropoff
                }
                pickupCoordinates={
                  activeRide ? activeRide?.pickup?.coordinates || activeRide?.pickupCoordinates || null : mapData?.pickup || null
                }
                dropCoordinates={
                  activeRide ? activeRide?.dropoff?.coordinates || activeRide?.drop?.coordinates || activeRide?.dropCoordinates || null : mapData?.drop || null
                }
                driverLocation={driverLocation}
                readOnly={Boolean(activeRide)}
              />

              {showMapFareSheet && (
                <div
                  className="cvMapFareSheet"
                  role="region"
                  aria-label="Fare negotiation"
                >
                  <FareNegotiationUI
                    ride={activeRide}
                    onAccept={handleFareAccept}
                    onCounter={handleFareCounter}
                    onReject={handleFareReject}
                  />
                </div>
              )}
            </div>

            <footer>
              <span><i className="green" />Pickup</span>
              <span><i className="red" />Destination</span>
              {driverLocation && (
                <span style={{ color: "#3b82f6" }}>
                  <i style={{ background: "#3b82f6" }} />Driver Live
                </span>
              )}
            </footer>
          </article>

          <aside className="cvStats">
            <button onClick={() => scrollToRides("active")}>
              <i>🚕</i>
              <span>
                Total Rides
                <strong>{localBookings.length}</strong>
                <small>View all →</small>
              </span>
            </button>

            <button onClick={() => scrollToRides("scheduled")}>
              <i>📅</i>
              <span>
                Upcoming
                <strong>{scheduledRides.length}</strong>
                <small>View all →</small>
              </span>
            </button>

            <button onClick={() => scrollToRides("completed")}>
              <i>✓</i>
              <span>
                Completed
                <strong>{completedRides.length}</strong>
                <small>View all →</small>
              </span>
            </button>
          </aside>
        </section>

        <section className="cvMyRides" id="customer-rides">
          <header>
            <div>
              <h2>My Rides</h2>
              <nav>
                {["active", "scheduled", "completed"].map((tab) => (
                  <button
                    key={tab}
                    className={rideTab === tab ? "active" : ""}
                    onClick={() => setRideTab(tab)}
                  >
                    {tab==="scheduled"?"Upcoming Scheduled":tab[0].toUpperCase()+tab.slice(1)}
                  </button>
                ))}
              </nav>
            </div>
            <div className="hrgV117RidesActions"><button type="button" onClick={()=>{setBooking(current=>({...current,bookingMode:"schedule",travelDate:"",customerPhone:current.customerPhone||user?.phone||""}));setBookOpen(true);}}>Book Scheduled Ride</button><button onClick={loadBookings}>↻ Refresh</button></div>
          </header>

          <div className="cvRideList">
            {!tabRides.length ? (
              <div className="cvNoRides">Is list mein abhi koi ride nahi hai.</div>
            ) : (
              tabRides.map((ride) => (
                <article key={idOf(ride)}>
                  <time>
                    <strong>
                      {String(dateOf(ride).getDate()).padStart(2, "0")}
                    </strong>
                    <span>
                      {dateOf(ride).toLocaleString("en-IN", {
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  </time>

                  <div>
                    <small>Pickup</small>
                    <strong>{pickupOf(ride)}</strong>
                  </div>

                  <b className="cvArrow">→</b>

                  <div>
                    <small>Drop</small>
                    <strong>{dropOf(ride)}</strong>
                  </div>

                  <div>
                    <small>Date & Time</small>
                    <strong>
                      {isUpcomingScheduled(ride,workflowNow)?scheduleLabel(ride):dateOf(ride).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"})}
                    </strong>
                  </div>

                  <div>
                    <small>Fare</small>
                    <strong>
                      {fareOf(ride) > 0
                        ? `₹${money(fareOf(ride))}`
                        : "Waiting for driver"}
                    </strong>
                  </div>

                  <div>
                    <small>Distance</small>
                    <strong>
                      {distanceOf(ride)
                        ? `${distanceOf(ride).toFixed(1)} km`
                        : "—"}
                    </strong>
                  </div>

                  <span className={`cvRideStatus ${ride.status}`}>
                    {cashReported(ride)?"Cash reported · receipt pending":directPending(ride)?"Online · receipt pending":statusText(ride.status)}
                  </span>
                  {isUpcomingScheduled(ride,workflowNow)&&<div className="hrgV117ScheduleNotice"><strong>{scheduleLabel(ride)}</strong><small>{scheduleReminderLabel(ride,workflowNow)}</small><button type="button" onClick={async()=>{if(!window.confirm("Cancel this scheduled ride?"))return;try{await api.patch(`/rides/${idOf(ride)}/cancel`,{reason:"Customer cancelled scheduled ride",cancellationCharge:0});await loadBookings?.()}catch(e){window.alert(e?.response?.data?.message||e.message)}}}>Cancel scheduled ride</button></div>}

                  {/* Pay button in ride list */}
                  {canCustomerPayRide(ride, paidBookingIds) && (
                      <button
                        style={{
                          background: "#fbbf24",
                          border: "none",
                          borderRadius: 8,
                          padding: "6px 12px",
                          fontWeight: 700,
                          fontSize: 12,
                          cursor: "pointer",
                          color: "#000",
                        }}
                        onClick={() => openPaymentForRide(ride)}
                      >
                        {directPending(ride)||cashReported(ride)?"View payment status":`Pay ₹${money(lockedFareOf(ride))}`}
                      </button>
                    )}

                  {ride.status === "completed" && ride.paymentStatus === "paid" && (
                    <span style={{ color: "#22c55e", fontSize: 12, fontWeight: 600 }}>
                      ✅ Paid
                    </span>
                  )}
                  {/* ADD-ONLY V92 */}
                  <ReportDriverButton ride={ride} />
                </article>
              ))
            )}
          </div>
        </section>
          </>
        )}
      </main>


      <CustomerBookRide
        open={bookOpen}
        onClose={() => setBookOpen(false)}
        booking={booking}
        setBooking={setBooking}
        mapData={mapData}
        setMapData={setMapData}
        createBooking={createBookingAndReturnToDashboard}
        activeRide={activeRide}
        driverLocation={driverLocation}
      />

      {profileOpen && (
        <div
          className="cvProfileShade"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setProfileOpen(false);
          }}
        >
          <aside className="cvProfilePanel">
            <button className="cvProfileClose" onClick={() => setProfileOpen(false)}>
              ×
            </button>

            <div className="cvMobileProfileHeader">
              <small>PROFILE</small>
              <h2>HimRideG Account</h2>
            </div>
            <div className="cvMobileProfileMenu">
              <button type="button" onClick={() => { setProfileOpen(false); openWalletPage(); }}><span>▣</span><div><strong>Wallet & Payments</strong><small>Wallet, UPI, cash, QR and passbook</small></div><b>›</b></button>
              <button type="button" onClick={() => { setProfileOpen(false); scrollToRides("active"); }}><span>↺</span><div><strong>My Rides</strong><small>Active and previous ride history</small></div><b>›</b></button>
              <button type="button" onClick={() => { setProfileOpen(false); setCustomerPage("safety"); window.scrollTo({top:0,behavior:"smooth"}); }}><span>◇</span><div><strong>Safety</strong><small>Trusted contacts, SOS and live trip safety</small></div><b>›</b></button>
              <button type="button" onClick={() => window.alert("Support: HimRideG team se contact karein")}><span>?</span><div><strong>Help</strong><small>Support, FAQs and emergency help</small></div><b>›</b></button>
              <button type="button" onClick={() => window.alert("Refer & Earn feature live service ke saath enable hoga.")}><span>↗</span><div><strong>Refer and Earn</strong><small>Invite friends to HimRideG</small></div><b>›</b></button>
              <button type="button" onClick={() => window.alert("My Rewards coming soon.")}><span>★</span><div><strong>My Rewards</strong><small>Offers and ride rewards</small></div><b>›</b></button>
              <button type="button" onClick={() => window.alert("Ride Pass coming soon.")}><span>▤</span><div><strong>Ride Pass</strong><small>Future ride passes and benefits</small></div><b>›</b></button>
              <button type="button" onClick={() => window.alert("HimRideG Coins coming soon.")}><span>◉</span><div><strong>HimRideG Coins</strong><small>Coins and reward balance</small></div><b>›</b></button>
              <button type="button" onClick={() => { setProfileOpen(false); scrollToRides("active"); }}><span>🔔</span><div><strong>Notifications</strong><small>Ride, fare and payment updates</small></div><b>›</b></button>
              <button type="button" onClick={() => window.alert("Claims feature coming soon.")}><span>✓</span><div><strong>Claims</strong><small>Ride and payment claim support</small></div><b>›</b></button>
              <button type="button" onClick={() => { document.querySelector(".cvProfilePanel form")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}><span>⚙</span><div><strong>Account Settings</strong><small>Name, mobile, email and profile photo</small></div><b>›</b></button>
            </div>

            {/* V90_CUSTOMER_LANGUAGE_CARD — language in Profile, like app Settings */}
            <WebLanguagePicker variant="card" language={v90Language.language} setLanguage={v90Language.setLanguage} />

            <div className="cvProfilePhotoWrap">
              <span className="cvProfilePhoto">
                {profile.profileImage ? (
                  <img src={profile.profileImage} alt={profile.name} />
                ) : (
                  initials(profile.name)
                )}
              </span>
              <button type="button" onClick={() => fileInputRef.current?.click()}>
                📷
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={choosePhoto}
              />
              <small>Change Photo</small>
            </div>

            {/* ADD-ONLY V91 */}
            <V91PersonalDetails
              user={user}
              name={profile.name}
              onUserUpdate={onUserUpdate}
            />

            <form onSubmit={saveProfile}>
              <h2>Edit Profile</h2>

              <label>
                Full Name
                <input
                  value={profile.name}
                  maxLength="100"
                  required
                  onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                />
              </label>

              <label>
                Primary Mobile Number
                <div className="cvVerifiedInput">
                  <input value={profile.phone} readOnly />
                  <span>Verified ✓</span>
                </div>
              </label>

              <label>
                Alternative Mobile Number
                <input
                  type="tel"
                  maxLength="15"
                  value={profile.alternativePhone}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      alternativePhone: e.target.value.replace(/[^0-9+]/g, ""),
                    })
                  }
                />
              </label>

              <label>
                Email Address
                <input
                  type="email"
                  maxLength="150"
                  value={profile.email}
                  onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                />
              </label>

              {/* V90_CUSTOMER_PROFILE_FIELDS — Gender buttons + Date of Birth calendar */}
              <div className="v90GenderField">
                <span>Gender</span>
                <div className="v90GenderOptions" role="radiogroup">
                  {[["male", "Male"], ["female", "Female"], ["other", "Other"]].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={profile.gender === value}
                      className={profile.gender === value ? "isSelected" : ""}
                      onClick={() => setProfile({ ...profile, gender: value })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <label>
                Date of Birth
                <input
                  type="date"
                  className="v90DobInput"
                  max={new Date().toISOString().slice(0, 10)}
                  min="1920-01-01"
                  value={profile.dateOfBirth}
                  onChange={(e) => setProfile({ ...profile, dateOfBirth: e.target.value })}
                />
              </label>

              {profileMessage && (
                <p className="cvProfileMessage">{profileMessage}</p>
              )}

              <button className="cvSaveProfile" disabled={profileSaving}>
                {profileSaving ? "Saving..." : "Save Changes"}
              </button>

              <button
                className="cvCancelProfile"
                type="button"
                onClick={() => setProfileOpen(false)}
              >
                Cancel
              </button>

              <button className="cvProfileLogout" type="button" onClick={logout}>
                Logout
              </button>
            </form>

            {/* V89_APP_LEGAL_WEB_PAGES */}
            <section
              aria-label="Legal and support"
              style={{
                marginTop: 18,
                paddingTop: 16,
                borderTop: "1px solid rgba(255,255,255,.10)"
              }}
            >
              <div style={{ marginBottom: 10 }}>
                <strong style={{ display: "block", fontSize: 15 }}>Legal & Support</strong>
                <small style={{ color: "#9aa3ad" }}>Live pages from himrideg.com</small>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 9
                }}
              >
                {[
                  ["Terms & Conditions", "https://www.himrideg.com/terms"],
                  ["Privacy Policy", "https://www.himrideg.com/privacy"],
                  ["Cancellation & Refund", "https://www.himrideg.com/refund-cancellation"],
                  ["Safety", "https://www.himrideg.com/safety"],
                  ["Help & Support", "https://www.himrideg.com/help"],
                  ["Contact Us", "https://www.himrideg.com/contact"],
                  ["Business", "https://www.himrideg.com/business"]
                ].map(([label, url]) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => window.location.assign(url)}
                    style={{
                      minHeight: 44,
                      borderRadius: 11,
                      border: "1px solid rgba(255,255,255,.12)",
                      background: "rgba(255,255,255,.05)",
                      color: "inherit",
                      padding: "9px 10px",
                      textAlign: "left",
                      cursor: "pointer",
                      fontWeight: 650
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <small
                style={{
                  display: "block",
                  marginTop: 10,
                  color: "#8d96a0",
                  lineHeight: 1.45
                }}
              >
                In pages ka content website se live load hota hai, isliye website update hote hi yahan bhi latest content dikhega.
              </small>
            </section>

            {/* ADD-ONLY V92: account delete request */}
            <AccountDeletionSection />
          </aside>
        </div>
      )}


      {/*
        Mobile Customer Bottom Navigation
        Desktop/tablet top navigation 1250px se neeche hidden hoti hai, isliye
        yeh dedicated mobile navigation uska functional replacement hai.
      */}
      <nav className="cvMobileBottomNav cvMobileBottomNavAppParity" aria-label="Customer mobile navigation">
        <button
          type="button"
          className={customerPage === "dashboard" && !profileOpen ? "active" : ""}
          onClick={openDashboardPage}
          aria-label="Ride"
        >
          <MobileNavIcon type="home" />
          <span>Ride</span>
        </button>

        <button
          type="button"
          className={customerPage === "rides" && !profileOpen ? "active" : ""}
          onClick={() => scrollToRides(activeRides.length ? "active" : "completed")}
          aria-label="My Rides"
        >
          <MobileNavIcon type="rides" />
          <span>My Rides</span>
          {activeRides.length > 0 ? <b className="cvMobileNavBadge">{activeRides.length > 9 ? "9+" : activeRides.length}</b> : null}
        </button>

        <button
          type="button"
          className={customerPage === "safety" && !profileOpen ? "active" : ""}
          onClick={() => {
            setProfileOpen(false);
            setCustomerPage("safety");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          aria-label="Safety"
        >
          <MobileNavIcon type="safety" />
          <span>Safety</span>
        </button>

        <button
          type="button"
          className={profileOpen ? "active" : ""}
          onClick={() => setProfileOpen(true)}
          aria-label="Profile"
        >
          <MobileNavIcon type="profile" />
          <span>Profile</span>
        </button>
      </nav>

      {/* Payment Modal */}
      {otpAvailable && !otpDismissed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ride start OTP"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 10080,
            background: "rgba(0,0,0,.72)",
            display: "grid",
            placeItems: "center",
            padding: 18
          }}
        >
          <div
            style={{
              width: "min(92vw,390px)",
              borderRadius: 22,
              padding: "24px 22px",
              background: "#101318",
              color: "#fff",
              border: "1px solid rgba(245,197,24,.45)",
              boxShadow: "0 24px 70px rgba(0,0,0,.5)",
              textAlign: "center"
            }}
          >
            <div style={{ fontSize: 36 }}>🔐</div>
            <h2 style={{ margin: "8px 0 4px", color: "#f5c518" }}>
              Ride Start OTP
            </h2>
            <p style={{ margin: "0 0 16px", color: "#c7cbd1", lineHeight: 1.5 }}>
              Driver arrive ho gaya hai. Driver ko saamne milne ke baad ye OTP batayein.
            </p>
            <div
              style={{
                fontSize: 42,
                fontWeight: 900,
                letterSpacing: 12,
                padding: "14px 12px",
                borderRadius: 14,
                background: "#f5c518",
                color: "#050505"
              }}
            >
              {rideOtpPopup.otp}
            </div>
            <small style={{ display: "block", marginTop: 12, color: "#9aa3ad" }}>
              OTP closes automatically after verification.
            </small>
            <button type="button" onClick={()=>setOtpDismissed(true)} className="hrgV117OtpClose">Close · reopen from active ride</button>
          </div>
        </div>
      )}

      {showPaymentModal && paymentBooking && (
        <RideSettlementModal booking={paymentBooking} onBookingUpdate={handlePaymentBookingUpdate}
          onReleased={(bid,message)=>{releasedRideIdsRef.current.add(bid);payLaterIdsRef.current.add(bid);setWorkflowNotice(message);setShowPaymentModal(false);setPaymentBooking(null);setCustomerPage("dashboard");loadBookings?.();}}
          onClose={()=>{payLaterIdsRef.current.add(idOf(paymentBooking));setShowPaymentModal(false);setPaymentBooking(null);}}
          onPayLater={async()=>{const bid=idOf(paymentBooking);if(!bid)return;try{const {data}=await api.post("/payments/customer-pay-later",{bookingId:bid});if(!data?.success)throw new Error(data?.message||"Pay later not saved");releasedRideIdsRef.current.add(bid);payLaterIdsRef.current.add(bid);setLocalBookings(previous=>previous.map(ride=>idOf(ride)===bid?{...ride,...data.data?.booking,customerPayLaterAt:data.data?.customerPayLaterAt||new Date().toISOString()}:ride));setShowPaymentModal(false);setPaymentBooking(null);loadBookings?.();}catch(e){window.alert(e?.response?.data?.message||e.message)}}}
        />
      )}

      {/* Rating Modal */}
      {showRatingModal && ratingRide && (
        <RatingModal
          ride={ratingRide}
          onSubmit={handleRatingSubmit}
          onSkip={handleRatingSkip}
        />
      )}
    </div>
  );
}

export default CustomerDashboard;
