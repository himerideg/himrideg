/* V117_RIDE_WORKFLOW */
import { locationSuggestionAddress } from "../locationService";
import SchedulePicker from "./SchedulePicker";
import {isFutureSchedule} from "../rideWorkflow";
import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import "./home-book-ride.css";
import GoogleBookingMap from "./GoogleBookingMap";
import useCustomerLiveLocation, { gpsPickupText, bookingPinAddress, resolveBookingGps } from "./useCustomerLiveLocation";

import {
  isRequestCanceled,
} from "../api";

import {
  searchLocations,
  getRoadRoute,
  getHighAccuracyBrowserLocation,
  reverseLocation
} from "../locationService";
/*
|--------------------------------------------------------------------------
| Location Object
|--------------------------------------------------------------------------
*/

function createLocation(item) {
  return {
    ...item,

    address:
      item.address ||
      item.display_name ||
      item.formatted ||
      "",

    shortName:
      item.shortName ||
      item.name ||
      item.address?.split(",")?.[0] ||
      "Location",

    latitude:
      Number(
        item.latitude ??
          item.lat
      ),

    longitude:
      Number(
        item.longitude ??
          item.lon ??
          item.lng
      ),
  };
}

/*
|--------------------------------------------------------------------------
| Read Saved Guest Booking
|--------------------------------------------------------------------------
*/

function getSavedBooking() {
  try {
    const savedBooking =
      localStorage.getItem(
        "himrideg_pending_booking"
      );

    if (!savedBooking) {
      return {};
    }

    return (
      JSON.parse(
        savedBooking
      ) || {}
    );
  } catch {
    return {};
  }
}

/*
|--------------------------------------------------------------------------
| Minimum Schedule Time
|--------------------------------------------------------------------------
*/

function getMinimumScheduleTime() {
  const date =
    new Date();

  date.setMinutes(
    date.getMinutes() -
      date.getTimezoneOffset()
  );

  return date
    .toISOString()
    .slice(0, 16);
}

/*
|--------------------------------------------------------------------------
| Home Book Ride
|--------------------------------------------------------------------------
*/

function HomeBookRide({
  onBack,
  onContinue,
  language = "en",
}) {
  /* V80_FULL_BILINGUAL_HOME_BOOKING */
  const hi = language === "hi";
  const savedBooking =
    useMemo(
      getSavedBooking,
      []
    );

  /*
  |--------------------------------------------------------------------------
  | Booking Form
  |--------------------------------------------------------------------------
  */

  const [form, setForm] =
    useState({
      pickup:
        savedBooking.pickup ||
        null,

      dropoff:
        savedBooking.dropoff ||
        null,

      bookingMode:
        savedBooking.bookingMode ||
        "now",

      scheduledAt:
        savedBooking.scheduledAt ||
        savedBooking.time ||
        "",

      riderFor:
        savedBooking.riderFor ||
        "self",

      passengers:
        Number(
          savedBooking.passengers
        ) || 1,

      vehicleType:
        savedBooking.vehicleType ||
        "sedan",
    });

  /*
  |--------------------------------------------------------------------------
  | Location Input Text
  |--------------------------------------------------------------------------
  */

  const [
    locationText,
    setLocationText,
  ] = useState({
    pickup:
      savedBooking.pickup
        ?.address || "",

    dropoff:
      savedBooking.dropoff
        ?.address || "",
  });

  /*
  |--------------------------------------------------------------------------
  | Location Search State
  |--------------------------------------------------------------------------
  */

  const [
    focusedField,
    setFocusedField,
  ] = useState("");

  const [
    suggestions,
    setSuggestions,
  ] = useState([]);

  const [
    searching,
    setSearching,
  ] = useState(false);

  const [
    myLocationBusy,
    setMyLocationBusy,
  ] = useState(false);

  const [
    gpsAccuracy,
    setGpsAccuracy,
  ] = useState(null);

  const [
    locationMessage,
    setLocationMessage,
  ] = useState("");

  /*
  |--------------------------------------------------------------------------
  | Route State
  |--------------------------------------------------------------------------
  */

  const [
    route,
    setRoute,
  ] = useState([]);

  const [
    trip,
    setTrip,
  ] = useState({
    distance: 0,
    duration: 0,
    fare: 0,
  });

  /*
  |--------------------------------------------------------------------------
  | Validation
  |--------------------------------------------------------------------------
  */

  const [
    errors,
    setErrors,
  ] = useState({});

  /*
  |--------------------------------------------------------------------------
  | {hi ? "यात्री" : "Rider"} Modal
  |--------------------------------------------------------------------------
  */

  const [
    riderModalOpen,
    setRiderModalOpen,
  ] = useState(false);

  const [
    selectedRider,
    setSelectedRider,
  ] = useState(
    form.riderFor
  );

  const customerLocation = useCustomerLiveLocation();
  const [mapPickField, setMapPickField] = useState("");
  const [mapPickBusy, setMapPickBusy] = useState(false);
  const mapPickVersion = useRef(0);
  const bookingMapRef = useRef(null);

  const cancelMapPick = () => {
    mapPickVersion.current += 1;
    setMapPickField("");
    setMapPickBusy(false);
  };

  const beginMapPick = (field) => {
    cancelMapPick();
    setSuggestions([]);
    setFocusedField("");
    setMapPickField(field);
    bookingMapRef.current?.scrollIntoView({ block: "nearest" });
  };

  const selectMapPoint = async (field, point) => {
    const version = ++mapPickVersion.current;
    setMapPickBusy(true);
    const coords = { latitude: point.lat, longitude: point.lng };
    let info;
    try { info = await resolveBookingGps({ ...coords, accuracy: 0 }); } catch { /* coordinates still work */ }
    if (version !== mapPickVersion.current) return;
    const address = bookingPinAddress(info, coords);
    const location = createLocation({ ...info, ...coords, address });
    setForm((current) => ({ ...current, [field]: location }));
    setLocationText((current) => ({ ...current, [field]: address }));
    setErrors((current) => ({ ...current, [field]: "" }));
    cancelMapPick();
  };

  useEffect(() => () => { mapPickVersion.current += 1; }, []);

  const searchAbortRef =
    useRef(null);

  /*
  |--------------------------------------------------------------------------
  | Location Suggestions
  |--------------------------------------------------------------------------
  */

  useEffect(() => {
    const query =
      locationText[
        focusedField
      ]?.trim();

    if (
      !focusedField ||
      !query ||
      query.length < 2
    ) {
      setSuggestions([]);
      setSearching(false);

      return undefined;
    }

    /*
    |--------------------------------------------------------------------------
    | Cancel Previous Autocomplete Immediately
    |--------------------------------------------------------------------------
    |
    | Naya text/focus aate hi purani request ko turant cancel karna stale
    | response aur needless in-flight requests dono ko rokta hai.
    |
    */

    searchAbortRef.current
      ?.abort();

    const controller =
      new AbortController();

    searchAbortRef.current =
      controller;

    const timer =
      window.setTimeout(
        async () => {
          setSearching(true);

          try {
            const data =
              await searchLocations(
                query,
                {
                  signal:
                    controller.signal,

                  latitude:
                    form.pickup
                      ?.latitude,

                  longitude:
                    form.pickup
                      ?.longitude,

                  limit: 12,
                }
              );

            if (
              controller.signal
                .aborted
            ) {
              return;
            }

            setSuggestions(
              Array.isArray(data)
                ? data
                : []
            );
          } catch (error) {
            if (
              !isRequestCanceled(
                error
              )
            ) {
              console.error(
                "Location search error:",
                error
              );

              setSuggestions([]);
            }
          } finally {
            if (
              searchAbortRef.current ===
                controller &&
              !controller.signal
                .aborted
            ) {
              setSearching(false);
            }
          }
        },
        350
      );

    return () => {
      window.clearTimeout(
        timer
      );

      controller.abort();

      if (
        searchAbortRef.current ===
        controller
      ) {
        searchAbortRef.current =
          null;
      }
    };
  }, [
    focusedField,
    locationText,
  ]);

  /*
  |--------------------------------------------------------------------------
  | Route, Distance And {hi ? "किराया" : "Fare"}
  |--------------------------------------------------------------------------
  */

  useEffect(() => {
    if (
      !form.pickup ||
      !form.dropoff
    ) {
      setRoute([]);

      setTrip({
        distance: 0,
        duration: 0,
        fare: 0,
      });

      return undefined;
    }

    const controller =
      new AbortController();

    const loadRoute =
      async () => {
        try {
          const pickup =
            form.pickup;

          const dropoff =
            form.dropoff;

          const foundRoute =
            await getRoadRoute(
              pickup,
              dropoff,
              {
                signal:
                  controller.signal,
              }
            );

          const distance =
            Number(
              foundRoute.distanceKm ||
                0
            );

          const duration =
            Number(
              foundRoute.durationMinutes ||
                0
            );

          const coordinates =
            Array.isArray(
              foundRoute.coordinates
            )
              ? foundRoute.coordinates
              : [];

          setRoute(
            coordinates
          );

          setTrip({
            distance,
            duration,
            fare: 0,
          });
        } catch (error) {
          if (
            !isRequestCanceled(
              error
            )
          ) {
            console.error(
              "Route loading error:",
              error
            );
          }
        }
      };

    loadRoute();

    return () => {
      controller.abort();
    };
  }, [
    form.pickup,
    form.dropoff,
  ]);

  /*
  |--------------------------------------------------------------------------
  | My Location — High Accuracy Pickup
  |--------------------------------------------------------------------------
  |
  | Customer My Location tap kare:
  | 1. high-accuracy GPS
  | 2. reverse geocoding
  | 3. pickup field auto fill
  | 4. map pickup marker auto center
  |
  */

  const useMyLocation =
    async () => {
      if (myLocationBusy) return;
      cancelMapPick();
      customerLocation.clear();
      if (form.pickup?.isCurrentLocation) {
        setForm((current) => ({ ...current, pickup: null }));
        setLocationText((current) => ({ ...current, pickup: "" }));
        setGpsAccuracy(null);
      }
      setMyLocationBusy(
        true
      );

      setLocationMessage(
        hi ? "उच्च सटीकता वाली GPS जगह ली जा रही है…" : "Getting high-accuracy GPS location…"
      );
      /* V110: professional status text */
      setLocationMessage(
        "Getting your current location…"
      );

      try {
        let point =
          await getHighAccuracyBrowserLocation({
            targetAccuracy: 30,
            maxWaitMs: 20000,
          });

        const location = await customerLocation.start(point);
        point = location?.gpsPoint || point;
        setGpsAccuracy(point.accuracy);

        const pickup =
          createLocation({
            ...(location || {}),
            latitude:
              point.latitude,
            longitude:
              point.longitude,
            address:
              location?.address ||
              `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`,
            shortName:
              location?.shortName ||
              (hi ? "मेरी वर्तमान जगह" : "My Location"),
          });

        setForm((current) => ({
          ...current,
          pickup: { ...pickup, isCurrentLocation: true },
        }));
        setLocationText((current) => ({
          ...current,
          pickup: gpsPickupText(location, pickup.address, point.accuracy),
        }));

        setErrors(
          (current) => ({
            ...current,
            pickup: "",
          })
        );

        setFocusedField(
          ""
        );

        setSuggestions(
          []
        );

        setLocationMessage(
          point.accuracy <= 30
            ? (hi ? `मेरी वर्तमान जगह तय • GPS ±${Math.round(point.accuracy)}m` : `My Location set • GPS ±${Math.round(point.accuracy)}m`)
            : (hi ? `मेरी वर्तमान जगह तय • GPS सटीकता ±${Math.round(point.accuracy)}m` : `My Location set • GPS accuracy ±${Math.round(point.accuracy)}m`)
        );
      } catch (error) {
        setLocationMessage(
          error.message ||
            (hi ? "मेरी वर्तमान जगह नहीं मिल सकी" : "My Location could not be detected")
        );
      } finally {
        setMyLocationBusy(
          false
        );
      }
    };

  /*
  |--------------------------------------------------------------------------
  | Location Select
  |--------------------------------------------------------------------------
  */

  const selectSuggestion =
    (item) => {
      cancelMapPick();
      const location =
        createLocation(item);

      const field =
        focusedField;

      if (!field) {
        return;
      }

      setForm(
        (current) => ({
          ...current,
          [field]: location,
        })
      );

      setLocationText(
        (current) => ({
          ...current,

          [field]:
            location.address,
        })
      );

      setErrors(
        (current) => ({
          ...current,
          [field]: "",
        })
      );

      setSuggestions([]);
      setFocusedField("");
    };

  /*
  |--------------------------------------------------------------------------
  | Location Input Change
  |--------------------------------------------------------------------------
  */

  const changeLocation = (
    field,
    value
  ) => {
    cancelMapPick();
    setLocationText(
      (current) => ({
        ...current,
        [field]: value,
      })
    );

    setForm(
      (current) => ({
        ...current,
        [field]: null,
      })
    );

    setFocusedField(
      field
    );
  };

  /*
  |--------------------------------------------------------------------------
  | Change Booking Mode
  |--------------------------------------------------------------------------
  */

  const changeBookingMode =
    (event) => {
      const bookingMode =
        event.target.value;

      setForm(
        (current) => ({
          ...current,

          bookingMode,

          scheduledAt:
            bookingMode ===
            "now"
              ? ""
              : current.scheduledAt,
        })
      );

      if (
        bookingMode ===
        "now"
      ) {
        setErrors(
          (current) => ({
            ...current,
            scheduledAt: "",
          })
        );
      }
    };

  /*
  |--------------------------------------------------------------------------
  | Open Rider Modal
  |--------------------------------------------------------------------------
  */

  const openRiderModal =
    () => {
      setSelectedRider(
        form.riderFor
      );

      setRiderModalOpen(
        true
      );
    };

  /*
  |--------------------------------------------------------------------------
  | Save Rider Selection
  |--------------------------------------------------------------------------
  */

  const confirmRider =
    () => {
      setForm(
        (current) => ({
          ...current,

          riderFor:
            selectedRider,
        })
      );

      setRiderModalOpen(
        false
      );
    };

  /*
  |--------------------------------------------------------------------------
  | Submit Guest Booking
  |--------------------------------------------------------------------------
  */

  const submitBooking =
    (event) => {
      event.preventDefault();

      const validationErrors =
        {};

      if (!form.pickup) {
        validationErrors.pickup =
          hi ? "सुझावों में से यात्रा शुरू करने की जगह चुनें" : "Select a pickup from the suggestion list";
      }

      if (!form.dropoff) {
        validationErrors.dropoff =
          hi ? "सुझावों में से गंतव्य चुनें" : "Select a destination from the suggestion list";
      }

      /*
      |--------------------------------------------------------------------------
      | Time Is Required Only For Scheduled Ride
      |--------------------------------------------------------------------------
      */

      if (
        form.bookingMode ===
          "schedule" &&
        !isFutureSchedule(form.scheduledAt)
      ) {
        validationErrors.scheduledAt =
          hi ? "निर्धारित यात्रा के लिए तारीख और समय चुनें" : "Select a date and time for the scheduled booking";
      }

      if (
        !form.passengers ||
        form.passengers < 1
      ) {
        validationErrors.passengers =
          hi ? "यात्रियों की संख्या जरूरी है" : "Number of passengers is required";
      }

      setErrors(
        validationErrors
      );

      if (
        Object.keys(
          validationErrors
        ).length > 0
      ) {
        return;
      }

      const bookingDraft = {
        pickup:
          form.pickup,

        dropoff:
          form.dropoff,

        bookingMode:
          form.bookingMode,

        /*
        |--------------------------------------------------------------------------
        | {hi ? "अभी यात्रा" : "Pickup Now"} Uses Current Time
        |--------------------------------------------------------------------------
        */

        time:
          form.bookingMode ===
          "schedule"
            ? form.scheduledAt
            : new Date()
                .toISOString(),

        scheduledAt:
          form.bookingMode ===
          "schedule"
            ? form.scheduledAt
            : "",

        riderFor:
          form.riderFor,

        passengers:
          form.passengers,

        vehicleType:
          form.vehicleType,

        distance:
          trip.distance,

        estimatedDurationMinutes:
          trip.duration,

        estimatedFare:
          0,

        paymentTiming:
          savedBooking.paymentTiming ||
          "pay_later",
      };

      localStorage.setItem(
        "himrideg_pending_booking",
        JSON.stringify(
          bookingDraft
        )
      );

      localStorage.setItem(
        "himrideg_auth_account_type",
        "customer"
      );

      onContinue?.(
        bookingDraft
      );
    };

  return (
    <div className="hbrPage">
      <header className="hbrTopbar">
        <button
          type="button"
          onClick={onBack}
        >
          {hi ? "← मुखपृष्ठ पर वापस" : "← Back to Home"}
        </button>

        <strong>
          Him<span>Ride</span>G
        </strong>

        <small>
          {hi ? "सुरक्षित स्थानीय टैक्सी बुकिंग" : "Secure local taxi booking"}
        </small>
      </header>

      <main className="hbrLayout">
        <form
          className="hbrForm"
          onSubmit={
            submitBooking
          }
        >
          <p className="hbrEyebrow">
            {hi ? "अपनी यात्रा बुक करें" : "BOOK YOUR RIDE"}
          </p>

          <h1>
            {hi ? "आप कहाँ जा रहे हैं?" : "Where are you going?"}
          </h1>

          <p className="hbrIntro">
            {hi
              ? "कम से कम 2 अक्षर लिखें और सही स्थान चुनें।"
              : "Type at least 2 letters and select the correct location."}
          </p>

          {[
            [
              "pickup",
              hi ? "यात्रा शुरू करने की जगह" : "Pickup location",
            ],

            [
              "dropoff",
              hi ? "गंतव्य" : "Drop location",
            ],
          ].map(
            ([
              field,
              label,
            ]) => (
              <label
                className="hbrField"
                key={field}
              >
                <span>
                  {label}{" "}
                  <b>*</b>
                </span>

                <div
                  className={`hbrInput ${
                    errors[field]
                      ? "error"
                      : ""
                  }`}
                >
                  <i
                    className={
                      field
                    }
                  />

                  <input
                    type="text"
                    value={
                      locationText[
                        field
                      ]
                    }
                    placeholder={
                      field ===
                      "pickup"
                        ? (hi ? "यात्रा शुरू करने की जगह लिखें" : "Enter pickup location")
                        : (hi ? "गंतव्य लिखें" : "Enter destination")
                    }
                    autoComplete="off"
                    onFocus={() =>
                      setFocusedField(
                        field
                      )
                    }
                    onChange={(
                      event
                    ) =>
                      changeLocation(
                        field,
                        event.target
                          .value
                      )
                    }
                  />
                </div>

                {field === "pickup" && (
                  <>
                    <button
                      type="button"
                      className="hbrMyLocationButton"
                      onClick={
                        useMyLocation
                      }
                      disabled={
                        myLocationBusy
                      }
                    >
                      {myLocationBusy
                        ? (hi ? "◎ मेरी जगह ली जा रही है…" : "◎ Getting My Location…")
                        : (hi ? "◎ मेरी वर्तमान जगह" : "◎ My Location")}
                    </button>

                    {locationMessage && (
                      <small className="hbrLocationMessage">
                        {locationMessage}
                        {gpsAccuracy
                          ? ``
                          : ""}
                      </small>
                    )}
                  </>
                )}

                <button
                  type="button"
                  className="hbrMyLocationButton hbrMapPickButton"
                  aria-pressed={mapPickField === field}
                  onClick={() => beginMapPick(field)}
                >
                  {mapPickBusy && mapPickField === field
                    ? "Finding address…"
                    : field === "pickup" ? "Set pickup on map" : "Set drop on map"}
                </button>

                {errors[field] && (
                  <em>
                    {
                      errors[
                        field
                      ]
                    }
                  </em>
                )}

                {focusedField ===
                  field &&
                  locationText[
                    field
                  ]
                    .trim()
                    .length >= 2 && (
                    <div className="hbrSuggestions">
                      {searching && (
                        <p>
                          {hi ? "स्थान खोजे जा रहे हैं…" : "Searching locations…"}
                        </p>
                      )}

                      {!searching &&
                        suggestions.map(
                          (item) => (
                            <button
                              type="button"
                              key={
                                item.id ||
                                `${item.latitude}_${item.longitude}`
                              }
                              onClick={() =>
                                selectSuggestion(
                                  item
                                )
                              }
                            >
                              <i>⌖</i>

                              <span>
                                <strong>
                                  {item.shortName ||
                                    item.name ||
                                    item.address?.split(
                                      ","
                                    )[0] ||
                                    "Location"}
                                  {/* V113: pin code next to the place name */}
                                  {item.pinCode || item.postcode ? (
                                    <em style={{ fontStyle: "normal", opacity: 0.7, marginLeft: 6 }}>
                                      {item.pinCode || item.postcode}
                                    </em>
                                  ) : null}
                                </strong>

                                <small>
                                  {locationSuggestionAddress(item)}
                                </small>

                                <small className="hbrSuggestionMeta">
                                  {[
                                    item.type && item.type !== "place"
                                      ? item.type.replace(/_/g, " ")
                                      : "",
                                    Number.isFinite(Number(item.distanceKm))
                                      ? `${Number(item.distanceKm).toFixed(1)} km away`
                                      : ""
                                  ].filter(Boolean).join(" • ")}
                                </small>
                              </span>
                            </button>
                          )
                        )}

                      {!searching &&
                        suggestions.length ===
                          0 && (
                          <p>
                            {hi ? "कोई मिलता-जुलता स्थान नहीं मिला" : "No matching location"}
                          </p>
                        )}
                    </div>
                  )}
              </label>
            )
          )}

          {/*
          |--------------------------------------------------------------------------
          | Pickup Now And Rider Selection
          |--------------------------------------------------------------------------
          */}

          <div className="hbrOptionGrid">
            <label className="hbrField">
              <span>
                {hi ? "यात्रा का समय" : "Pickup time"}
              </span>

              <select
                value={
                  form.bookingMode
                }
                onChange={
                  changeBookingMode
                }
              >
                <option value="now">
                  Pickup Now
                </option>

                <option value="schedule">
                  {hi ? "यात्रा निर्धारित करें" : "Schedule Booking"}
                </option>
              </select>
            </label>

            <div className="hbrField">
              <span>
                {hi ? "यात्रा किसके लिए" : "Ride for"}
              </span>

              <button
                type="button"
                className="hbrRiderButton"
                onClick={
                  openRiderModal
                }
              >
                <span>
                  {form.riderFor ===
                  "self"
                    ? (hi ? "मेरे लिए" : "For me")
                    : (hi ? "किसी और के लिए" : "Someone else")}
                </span>

                <strong>⌄</strong>
              </button>
            </div>
          </div>

          {/*
          |--------------------------------------------------------------------------
          | Calendar And Time Appear Only For Scheduled Booking
          |--------------------------------------------------------------------------
          */}

          {form.bookingMode ===
            "schedule" && (
            <label className="hbrField hbrScheduleField">
              <span>
                {hi ? "निर्धारित तारीख और समय" : "Schedule date and time"}{" "}
                <b>*</b>
              </span>

              <SchedulePicker value={form.scheduledAt} onChange={scheduledAt=>setForm(current=>({...current,scheduledAt}))}/>

              {errors.scheduledAt && (
                <em>
                  {
                    errors.scheduledAt
                  }
                </em>
              )}
            </label>
          )}

          <label className="hbrField">
            <span>
              {hi ? "यात्रियों की संख्या" : "Passengers"}{" "}
              <b>*</b>
            </span>

            <input
              type="number"
              min="1"
              max="20"
              value={
                form.passengers
              }
              onChange={(
                event
              ) =>
                setForm(
                  (current) => ({
                    ...current,

                    passengers:
                      Number(
                        event.target
                          .value
                      ),
                  })
                )
              }
            />

            {errors.passengers && (
              <em>
                {
                  errors.passengers
                }
              </em>
            )}
          </label>

          <label className="hbrField">
            <span>
              {hi ? "वाहन का प्रकार" : "Vehicle type"}{" "}
              <b>*</b>
            </span>

            <select
              value={
                form.vehicleType
              }
              onChange={(
                event
              ) =>
                setForm(
                  (current) => ({
                    ...current,

                    vehicleType:
                      event.target
                        .value,
                  })
                )
              }
            >
              <option value="hatchback">
                Hatchback 4+1 (Alto, WagonR, Swift…)
              </option>

              <option value="sedan">
                Sedan 4+1 (Dzire, Etios, Amaze…)
              </option>

              <option value="suv">
                SUV 6+1 (Innova, Ertiga, Scorpio…)
              </option>

              <option value="traveller">
                Traveller (Tempo Traveller)
              </option>
            </select>
          </label>

          <button
            type="submit"
            className="hbrSubmit"
          >
            {hi ? "यात्रा खोजें" : "Search Ride"}
            <span>→</span>
          </button>

          <p className="hbrLoginNote">
            {hi
              ? "🔒 लॉगिन या खाता बनाने के बाद यही बुकिंग आगे जारी रहेगी।"
              : "🔒 This booking will continue after you log in or sign up."}
          </p>
        </form>

        {/*
        |--------------------------------------------------------------------------
        | Map And Booking Summary
        |--------------------------------------------------------------------------
        */}

        <section className="hbrSide">
          <div ref={bookingMapRef} className="hbrMap">
            <GoogleBookingMap
              pickup={form.pickup}
              dropoff={form.dropoff}
              route={route}
              customerLocation={customerLocation.position}
              customerFocus={customerLocation.focus}
              customerLocality={customerLocation.locality}
              pickField={mapPickField}
              onPick={selectMapPoint}
              onCancel={cancelMapPick}
              onMyLocation={myLocationBusy ? undefined : useMyLocation}
            />
          </div>

          <div className="hbrSummary">
            <div>
              <b className="green" />

              <span>
                {hi ? "यात्रा शुरू" : "Pickup"}
              </span>

              <strong>
                {form.pickup
                  ?.address ||
                  hi ? "शुरुआती स्थान चुनें" : "Select pickup"}
              </strong>
            </div>

            <div>
              <b className="red" />

              <span>
                {hi ? "गंतव्य" : "Drop"}
              </span>

              <strong>
                {form.dropoff
                  ?.address ||
                  hi ? "गंतव्य चुनें" : "Select destination"}
              </strong>
            </div>

            <hr />

            <p>
              <span>
                {hi ? "बुकिंग का समय" : "Booking time"}
              </span>

              <strong>
                {form.bookingMode ===
                "now"
                  ? (hi ? "अभी यात्रा" : "Pickup Now")
                  : form.scheduledAt ||
                    (hi ? "समय चुनें" : "Select time")}
              </strong>
            </p>

            <p>
              <span>
                Rider
              </span>

              <strong>
                {form.riderFor ===
                "self"
                  ? "For me"
                  : "Someone else"}
              </strong>
            </p>

            <p>
              <span>
                {hi ? "अनुमानित दूरी" : "Estimated distance"}
              </span>

              <strong>
                {trip.distance
                  ? `${trip.distance.toFixed(
                      1
                    )} km`
                  : "—"}
              </strong>
            </p>

            <p>
              <span>
                {hi ? "अनुमानित समय" : "Estimated time"}
              </span>

              <strong>
                {trip.duration
                  ? `${Math.max(
                      1,
                      Math.round(
                        trip.duration
                      )
                    )} min`
                  : "—"}
              </strong>
            </p>

            <p>
              <span>
                Fare
              </span>

              <strong>
                {hi ? "चालक किराया बताएगा" : "Driver will offer the fare"}
              </strong>
            </p>
          </div>
        </section>
      </main>

      {/*
      |--------------------------------------------------------------------------
      | Choose Rider Modal
      |--------------------------------------------------------------------------
      */}

      {riderModalOpen && (
        <div
          className="hbrModalBackdrop"
          onMouseDown={(
            event
          ) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              setRiderModalOpen(
                false
              );
            }
          }}
        >
          <section
            className="hbrRiderModal"
            role="dialog"
            aria-modal="true"
          >
            <header>
              <h2>
                {hi ? "यात्री चुनें" : "Choose a rider"}
              </h2>

              <button
                type="button"
                aria-label={hi ? "बंद करें" : "Close"}
                onClick={() =>
                  setRiderModalOpen(
                    false
                  )
                }
              >
                ×
              </button>
            </header>

            <button
              type="button"
              className={`hbrRiderOption ${
                selectedRider ===
                "self"
                  ? "selected"
                  : ""
              }`}
              onClick={() =>
                setSelectedRider(
                  "self"
                )
              }
            >
              <i>{hi ? "मैं" : "ME"}</i>

              <span>
                {hi ? "मैं" : "Me"}
              </span>

              <b>
                {selectedRider ===
                "self"
                  ? "●"
                  : "○"}
              </b>
            </button>

            <button
              type="button"
              className={`hbrRiderOption ${
                selectedRider ===
                "other"
                  ? "selected"
                  : ""
              }`}
              onClick={() =>
                setSelectedRider(
                  "other"
                )
              }
            >
              <i>＋</i>

              <span>
                {hi ? "किसी और के लिए यात्रा बुक करें" : "Order ride for someone else"}
              </span>

              <b>
                {selectedRider ===
                "other"
                  ? "●"
                  : "○"}
              </b>
            </button>

            <button
              type="button"
              className="hbrModalDone"
              onClick={
                confirmRider
              }
            >
              {hi ? "पूरा करें" : "Done"}
            </button>
          </section>
        </div>
      )}

      {/*
      |--------------------------------------------------------------------------
      | New Booking Option And Modal Styling
      |--------------------------------------------------------------------------
      */}

      <style>
        {`
          .hbrOptionGrid {
            display: grid;
            grid-template-columns:
              minmax(0, 1fr)
              minmax(0, 1fr);
            gap: 16px;
          }

          .hbrRiderButton {
            box-sizing: border-box;
            width: 100%;
            height: 54px;
            padding: 0 15px;
            display: flex;
            align-items: center;
            justify-content:
              space-between;
            color: #ffffff;
            background: #171b22;
            border: 1px solid #333b47;
            border-radius: 12px;
            font-family: inherit;
            font-size: 15px;
            cursor: pointer;
          }

          .hbrRiderButton strong {
            color: #ffffff;
          }

          .hbrScheduleField {
            padding: 16px;
            border: 1px solid
              rgba(
                255,
                196,
                0,
                0.3
              );
            border-radius: 14px;
            background:
              rgba(
                255,
                196,
                0,
                0.05
              );
          }

          .hbrModalBackdrop {
            position: fixed;
            inset: 0;
            z-index: 5000;
            padding: 18px;
            display: grid;
            place-items: center;
            background:
              rgba(
                0,
                0,
                0,
                0.75
              );
            backdrop-filter:
              blur(5px);
          }

          .hbrRiderModal {
            width: min(
              500px,
              100%
            );
            overflow: hidden;
            color: #ffffff;
            background: #101319;
            border: 1px solid
              #303641;
            border-radius: 18px;
            box-shadow:
              0 30px 90px
              rgba(
                0,
                0,
                0,
                0.75
              );
          }

          .hbrRiderModal header {
            padding: 20px;
            display: flex;
            align-items: center;
            justify-content:
              space-between;
            border-bottom:
              1px solid #2b3039;
          }

          .hbrRiderModal h2 {
            margin: 0;
            font-size: 22px;
          }

          .hbrRiderModal
          header button {
            width: 42px;
            height: 42px;
            display: grid;
            place-items: center;
            color: #ffffff;
            background: #292e37;
            border: 0;
            border-radius: 50%;
            font-size: 25px;
            cursor: pointer;
          }

          .hbrRiderOption {
            box-sizing: border-box;
            width: 100%;
            min-height: 72px;
            padding: 0 20px;
            display: grid;
            grid-template-columns:
              42px 1fr auto;
            align-items: center;
            gap: 14px;
            color: #ffffff;
            background: #13171d;
            border: 0;
            border-bottom:
              1px solid #2b3039;
            font-family: inherit;
            font-size: 16px;
            text-align: left;
            cursor: pointer;
          }

          .hbrRiderOption:hover,
          .hbrRiderOption.selected {
            background: #1b2028;
          }

          .hbrRiderOption i {
            width: 38px;
            height: 38px;
            display: grid;
            place-items: center;
            color: #ffc400;
            background: #050608;
            border-radius: 50%;
            font-size: 12px;
            font-style: normal;
            font-weight: 900;
          }

          .hbrRiderOption b {
            color: #ffc400;
            font-size: 18px;
          }

          .hbrModalDone {
            width:
              calc(
                100% - 40px
              );
            height: 52px;
            margin: 20px;
            color: #080808;
            background: #ffc400;
            border: 0;
            border-radius: 10px;
            font-family: inherit;
            font-size: 16px;
            font-weight: 900;
            cursor: pointer;
          }

          @media (
            max-width: 560px
          ) {
            .hbrOptionGrid {
              grid-template-columns:
                1fr;
            }
          }
        `}
      </style>
    </div>
  );
}

export default HomeBookRide;
