/* V117_RIDE_WORKFLOW */
import { locationSuggestionAddress } from "../locationService";
import React, {
  useEffect,
  useRef,
  useState,
} from "react";

import GoogleBookingMap, { bookingPoint } from "./GoogleBookingMap";
import SchedulePicker from "./SchedulePicker";
import RouteChoices from "./RouteChoices";
import {normalizeRouteOptions} from "../routeAlternatives";
import {isFutureSchedule} from "../rideWorkflow";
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

import "../customer-book-ride.css";

const money = (value) =>
  new Intl.NumberFormat(
    "en-IN"
  ).format(
    Number(value) || 0
  );

/*
|--------------------------------------------------------------------------
| Booking Vehicle Options — V63 ADD-ONLY
|--------------------------------------------------------------------------
| Customer dashboard booking modal me requested vehicle type explicitly
| visible rahega. Existing App booking.vehicleType + backend field same hai.
*/
const BOOKING_VEHICLE_OPTIONS = [
  /* V113: seat based — Hatchback + Sedan booking dono 4+1 gaadiyon ko jaati hai */
  ["hatchback", "Hatchback 4+1 (Alto, WagonR, Swift…)"],
  ["sedan", "Sedan 4+1 (Dzire, Etios, Amaze…)"],
  ["suv", "SUV 6+1 (Innova, Ertiga, Scorpio…)"],
  ["traveller", "Traveller (Tempo Traveller)"],
];

function LocationSearchField({
  label,
  type,
  value,
  placeholder,
  onChange,
  onCoordinateSelect,
  onMyLocation,
  onSelectOnMap,
  mapPickerActive,
  myLocationBusy = false,
  locationMessage = "",
}) {
  const [
    focused,
    setFocused,
  ] = useState(false);

  const [
    loading,
    setLoading,
  ] = useState(false);

  const [
    suggestions,
    setSuggestions,
  ] = useState([]);

  const requestRef =
    useRef(null);

  useEffect(() => {
    const query =
      String(
        value || ""
      ).trim();

    if (
      !focused ||
      query.length < 2
    ) {
      setSuggestions([]);
      setLoading(false);

      return undefined;
    }

    requestRef.current?.abort();

    const controller =
      new AbortController();

    requestRef.current =
      controller;

    const timer =
      window.setTimeout(
        async () => {
          setLoading(true);

          try {
            const result =
              await searchLocations(
                query,
                {
                  signal:
                    controller.signal,
                  limit: 7,
                }
              );

            setSuggestions(
              Array.isArray(
                result
              )
                ? result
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

              setSuggestions(
                []
              );
            }
          } finally {
            if (
              !controller
                .signal
                .aborted
            ) {
              setLoading(
                false
              );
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
    };
  }, [
    focused,
    value,
  ]);

  const selectSuggestion = (
    item
  ) => {
    const address =
      item?.address ||
      item?.display_name ||
      "";

    const latitude =
      Number(
        item?.latitude ??
        item?.lat
      );

    const longitude =
      Number(
        item?.longitude ??
        item?.lon ??
        item?.lng
      );

    onChange(address);

    if (
      Number.isFinite(
        latitude
      ) &&
      Number.isFinite(
        longitude
      )
    ) {
      onCoordinateSelect?.([
        latitude,
        longitude,
      ]);
    }

    setSuggestions([]);
    setFocused(false);
  };

  return (
    <label className="cbrLocationField">
      <span>
        {label}

        <b>*</b>
      </span>

      <div className="cbrLocationInput">
        <i
          className={
            type
          }
        />

        <input
          type="text"
          value={String(
            value || ""
          )}
          placeholder={
            placeholder
          }
          autoComplete="off"
          required
          style={{
            boxSizing:
              "border-box",

            width: "100%",

            minHeight:
              "48px",

            padding:
              "0 14px 0 48px",

            color:
              "#111827",

            WebkitTextFillColor:
              "#111827",

            caretColor:
              "#111827",

            backgroundColor:
              "#ffffff",

            opacity: 1,

            fontSize:
              "15px",

            fontWeight:
              700,
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            window.setTimeout(
              () => {
                setFocused(
                  false
                );
              },
              180
            );
          }}
          onChange={(
            event
          ) => {
            onChange(
              event.target
                .value
            );
          }}
        />
      </div>

      {type === "pickup" && onMyLocation && (
        <>
          <button
            type="button"
            className="cbrMyLocationButton"
            onClick={onMyLocation}
            disabled={myLocationBusy}
          >
            {myLocationBusy
              ? "◎ Getting My Location…"
              : "◎ My Location"}
          </button>

          {locationMessage && (
            <small className="cbrLocationMessage">
              {locationMessage}
            </small>
          )}
        </>
      )}

      <button type="button" className="cbrMyLocationButton" aria-pressed={mapPickerActive}
        onClick={() => { setFocused(false); onSelectOnMap?.(); }}>
        {type === "pickup" ? "Set pickup on map" : "Set drop on map"}
      </button>

      {focused &&
        String(
          value || ""
        ).trim().length >=
          2 && (
          <div className="cbrSuggestions">
            {loading && (
              <p>
                Matching
                locations search
                ho rahi hain...
              </p>
            )}

            {!loading &&
              suggestions.map(
                (item) => (
                  <button
                    type="button"
                    key={
                      item.id ||
                      `${item.latitude}_${item.longitude}`
                    }
                    onMouseDown={(
                      event
                    ) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      selectSuggestion(
                        item
                      );
                    }}
                  >
                    <i>
                      ⌖
                    </i>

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
                        {
                          locationSuggestionAddress(item)
                        }
                      </small>
                    </span>
                  </button>
                )
              )}

            {!loading &&
              suggestions.length ===
                0 && (
                <p>
                  Koi matching
                  location nahi
                  mili.
                </p>
              )}
          </div>
        )}
    </label>
  );
}

function CustomerBookRide({
  open,
  onClose,
  booking,
  setBooking,
  mapData,
  setMapData,
  createBooking,
  activeRide,
}) {
  const [
    myLocationBusy,
    setMyLocationBusy,
  ] = useState(false);

  const [
    locationMessage,
    setLocationMessage,
  ] = useState("");

  const customerLocation = useCustomerLiveLocation(open);
  const [mapPickField, setMapPickField] = useState("");
  const [routeOptions,setRouteOptions]=useState([]);
  const [routeChoice,setRouteChoice]=useState(0);
  const chooseRoute=(i)=>{const selected=routeOptions[i];if(!selected)return;setRouteChoice(i);setMapData(current=>({...current,distance:Number(selected.distanceKm.toFixed(1)),duration:Number(selected.durationMinutes.toFixed(1)),routeCoordinates:selected.coordinates,routeProvider:selected.provider}));};
  const mapPickVersion = useRef(0);
  const mapRef = useRef(null);
  const cancelMapPick = () => { mapPickVersion.current += 1; setMapPickField(""); };
  const beginMapPick = (field) => {
    cancelMapPick();
    setMapPickField(field);
    mapRef.current?.scrollIntoView({ block: "nearest" });
  };
  const a = bookingPoint(mapData?.pickup), b = bookingPoint(mapData?.drop);
  const aLat = a?.lat, aLng = a?.lng, bLat = b?.lat, bLng = b?.lng;
  useEffect(() => {
    if (!open) { setMapPickField(""); return; }
    return () => { mapPickVersion.current += 1; };
  }, [open]);
  useEffect(() => {
    setRouteOptions([]);setRouteChoice(0);
    if (!open || aLat == null || bLat == null) return;
    const controller = new AbortController();
    setMapData((current) => ({ ...current, distance: 0, duration: 0, routeCoordinates: [] }));
    getRoadRoute([aLat, aLng], [bLat, bLng], { signal: controller.signal,alternatives:true }).then((result) => {
      if (!controller.signal.aborted) setRouteOptions(normalizeRouteOptions(result));
      if (!controller.signal.aborted) setMapData((current) => ({
        ...current, distance: Number(result.distanceKm.toFixed(1)), duration: Number(result.durationMinutes.toFixed(1)),
        routeCoordinates: result.coordinates, routeProvider: result.provider
      }));
    }).catch(() => {});
    return () => controller.abort();
  }, [open, aLat, aLng, bLat, bLng, setMapData]);

  if (!open) {
    return null;
  }

  const changeBooking = (
    changes
  ) => {
    setBooking(
      (current) => ({
        ...current,
        ...changes,
      })
    );
  };

  const selectMapPoint = async (field, point) => {
    const version = ++mapPickVersion.current;
    let location;
    try { location = await resolveBookingGps({ latitude: point.lat, longitude: point.lng, accuracy: 0 }); } catch { /* preserve the clicked coordinates */ }
    if (version !== mapPickVersion.current) return;
    const address = bookingPinAddress(location, { latitude: point.lat, longitude: point.lng });
    changeBooking({ [field === "pickup" ? "pickup" : "dropoff"]: address });
    setMapData((current) => ({
      ...current, [field]: [point.lat, point.lng], distance: 0, duration: 0, routeCoordinates: [],
      ...(field === "pickup" ? {
        v106PickupRiderText: address, v106PickupDriverAddress: address, pickupAccuracy: null
      } : {})
    }));
    cancelMapPick();
  };

  const useMyLocation =
    async () => {
      if (myLocationBusy) return;
      cancelMapPick();
      customerLocation.clear();
      if (mapData?.pickupAccuracy != null) {
        changeBooking({ pickup: "" });
        setMapData((current) => ({
          ...current, pickup: null, pickupAccuracy: null,
          v106PickupRiderText: "", v106PickupDriverAddress: "",
          distance: 0, duration: 0, routeCoordinates: [],
        }));
      }
      setMyLocationBusy(true);
      setLocationMessage(
        "High-accuracy GPS location li ja rahi hai…"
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

        const address =
          location?.address ||
          `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;

        const riderLabel = gpsPickupText(location, address, point.accuracy);
        changeBooking({ pickup: riderLabel });

        setMapData(
          (current) => ({
            ...current,
            pickup: [
              point.latitude,
              point.longitude,
            ],
            pickupAccuracy:
              point.accuracy,
            v106PickupRiderText: riderLabel,
            v106PickupDriverAddress: address,
          })
        );

        setLocationMessage(
          `My Location set • GPS ±${Math.round(
            point.accuracy
          )}m`
        );

        /* V110: clean status text */
        setLocationMessage(
          "Pickup set to your current location"
        );
      } catch (error) {
        setLocationMessage(
          error.message ||
          "My Location nahi mil saki"
        );
      } finally {
        setMyLocationBusy(false);
      }
    };

  const handleSubmit = (
    event
  ) => {
    if(booking.bookingMode==="schedule"&&!isFutureSchedule(booking.travelDate)){
      event.preventDefault();setLocationMessage("Choose a future scheduled pickup time.");return;
    }
    createBooking(event);
  };

  const minimumScheduleTime =
    new Date(
      Date.now() -
        new Date()
          .getTimezoneOffset() *
          60000
    )
      .toISOString()
      .slice(0, 16);

  return (
    <div
      className="cvModalShade"
      onMouseDown={(
        event
      ) => {
        if (
          event.target ===
          event.currentTarget
        ) {
          onClose();
        }
      }}
    >
      <section className="cvBookModal customerBookRideModal">
        <header>
          <div>
            <small>
              BOOK YOUR RIDE
            </small>

            <h2>
              Plan your
              journey
            </h2>
          </div>

          <button
            type="button"
            onClick={
              onClose
            }
            aria-label="Close booking"
          >
            ×
          </button>
        </header>

        <div className="cvBookingGrid">
          <form
            onSubmit={
              handleSubmit
            }
          >
            <LocationSearchField
              label="Pickup Location"
              type="pickup"
              onSelectOnMap={() => beginMapPick("pickup")}
              mapPickerActive={mapPickField === "pickup"}
              value={
                booking.pickup
              }
              placeholder="Pickup area ka naam likhein"
              onChange={(
                pickup
              ) => {
                cancelMapPick();
                changeBooking({
                  pickup,
                });

                setMapData(
                  (current) => ({
                    ...current,
                    pickup: null,
                    pickupAccuracy: null,
                    v106PickupRiderText: "",
                    v106PickupDriverAddress: "",
                    distance: 0,
                    duration: 0,
                    routeCoordinates: [],
                  })
                );
              }}
              onCoordinateSelect={(
                coordinates
              ) => {
                setMapData(
                  (current) => ({
                    ...current,
                    pickup:
                      coordinates,
                  })
                );
              }}
              onMyLocation={
                useMyLocation
              }
              myLocationBusy={
                myLocationBusy
              }
              locationMessage={
                locationMessage
              }
            />

            <LocationSearchField
              label="Drop Location"
              type="drop"
              onSelectOnMap={() => beginMapPick("drop")}
              mapPickerActive={mapPickField === "drop"}
              value={
                booking.dropoff
              }
              placeholder="Destination area ka naam likhein"
              onChange={(
                dropoff
              ) => {
                cancelMapPick();
                changeBooking({
                  dropoff,
                });

                setMapData(
                  (current) => ({
                    ...current,
                    drop: null,
                    distance: 0,
                    duration: 0,
                    routeCoordinates: [],
                  })
                );
              }}
              onCoordinateSelect={(
                coordinates
              ) => {
                setMapData(
                  (current) => ({
                    ...current,
                    drop:
                      coordinates,
                  })
                );
              }}
            />

            <div className="cvTwoFields">
              <label>
                Pickup time

                <select
                  value={
                    booking.bookingMode ||
                    "now"
                  }
                  onChange={(
                    event
                  ) => {
                    const bookingMode =
                      event.target
                        .value;

                    changeBooking({
                      bookingMode,

                      travelDate:
                        bookingMode ===
                        "now"
                          ? ""
                          : booking.travelDate ||
                            "",

                      paymentTiming:
                        bookingMode === "now" &&
                        booking.paymentTiming === "scheduled"
                          ? "pay_later"
                          : booking.paymentTiming || "pay_later",
                    });
                  }}
                >
                  <option value="now">
                    Pickup Now
                  </option>

                  <option value="schedule">
                    Schedule
                    Booking
                  </option>
                </select>
              </label>

              <label>
                Ride for

                <select
                  value={
                    booking.riderFor ||
                    "self"
                  }
                  onChange={(
                    event
                  ) => {
                    changeBooking({
                      riderFor:
                        event
                          .target
                          .value,
                    });
                  }}
                >
                  <option value="self">
                    For me
                  </option>

                  <option value="other">
                    Someone else
                  </option>
                </select>
              </label>
            </div>

            {booking.bookingMode==="schedule"&&<SchedulePicker value={booking.travelDate} onChange={travelDate=>changeBooking({travelDate})}/>}

            <div className="cvTwoFields">
              <label>
                Passengers

                <b>*</b>

                <input
                  type="number"
                  min="1"
                  max="8"
                  value={
                    booking.passengers ||
                    1
                  }
                  required
                  onChange={(
                    event
                  ) => {
                    changeBooking({
                      passengers:
                        event
                          .target
                          .value,
                    });
                  }}
                />
              </label>

              <label>
                Phone Number

                <b>*</b>

                <input
                  type="tel"
                  value={
                    booking.customerPhone ||
                    ""
                  }
                  maxLength="15"
                  required
                  onChange={(
                    event
                  ) => {
                    changeBooking({
                      customerPhone:
                        event.target.value.replace(
                          /[^0-9+]/g,
                          ""
                        ),
                    });
                  }}
                />
              </label>
            </div>

            {/*
              V63 ADD-ONLY: dashboard booking flow me vehicle type missing tha.
              Same booking.vehicleType field POST /rides me already persist hota hai.
            */}
            <label>
              Vehicle Type

              <b>*</b>

              <select
                value={
                  booking.vehicleType ||
                  "sedan"
                }
                required
                onChange={(
                  event
                ) => {
                  changeBooking({
                    vehicleType:
                      event.target.value,
                  });
                }}
              >
                {BOOKING_VEHICLE_OPTIONS.map(
                  ([value, label]) => (
                    <option
                      key={value}
                      value={value}
                    >
                      {label}
                    </option>
                  )
                )}
              </select>
            </label>

            <div className="cvPaymentTiming">
              <span>
                Payment Option
              </span>

              <div>
                <button
                  type="button"
                  className={
                    (booking.paymentTiming || "pay_later") ===
                    "pay_later"
                      ? "active"
                      : ""
                  }
                  onClick={() => {
                    changeBooking({
                      paymentTiming:
                        "pay_later",
                    });
                  }}
                >
                  Pay Later
                  <small>
                    Ride complete hone ke baad Online / Cash
                  </small>
                </button>

                <button
                  type="button"
                  className={
                    booking.paymentTiming ===
                    "pay_now"
                      ? "active"
                      : ""
                  }
                  onClick={() => {
                    /*
                    | Legacy value pay_now ko data compatibility ke liye preserve
                    | kiya gaya hai. Latest payment rule ke mutabik actual UPI
                    | payment driver ke ride complete karne ke baad hi enable hogi.
                    */
                    changeBooking({
                      paymentTiming:
                        "pay_now",
                    });
                  }}
                >
                  Online Preferred
                  <small>
                    UPI payment ride complete hone ke baad
                  </small>
                </button>

                {booking.bookingMode === "schedule" && (
                  <button
                    type="button"
                    className={
                      booking.paymentTiming === "scheduled"
                        ? "active"
                        : ""
                    }
                    onClick={() => {
                      changeBooking({
                        paymentTiming: "scheduled",
                      });
                    }}
                  >
                    Schedule Payment
                    <small>
                      Sirf scheduled booking ke liye — actual payment ride complete hone ke baad
                    </small>
                  </button>
                )}
              </div>

              <p
                style={{
                  margin: "8px 0 0",
                  padding: "9px 11px",
                  borderRadius: 8,
                  background: "#fff8db",
                  color: "#6b4b00",
                  fontSize: 11,
                  lineHeight: 1.5,
                }}
              >
                🔒 Payment button driver ke ride complete karne ke baad hi
                enable hoga. Final locked fare hi Online UPI / Cash payment
                amount hoga.
              </p>

              <div
                style={{
                  marginTop: 8,
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                <small
                  style={{
                    padding: "8px 9px",
                    border: "1px solid #dbeafe",
                    borderRadius: 7,
                    background: "#eff6ff",
                    color: "#1e3a8a",
                    lineHeight: 1.4,
                  }}
                >
                  📱 Online: completed ride ke baad UPI App / QR Scanner se
                  locked fare pay hoga.
                </small>

                <small
                  style={{
                    padding: "8px 9px",
                    border: "1px solid #fde68a",
                    borderRadius: 7,
                    background: "#fffbeb",
                    color: "#713f12",
                    lineHeight: 1.4,
                  }}
                >
                  💵 Cash: completed ride ke baad driver ko locked fare dein;
                  driver receive confirm karega.
                </small>
              </div>
            </div>

            <label>
              Note

              <textarea
                value={
                  booking.note ||
                  ""
                }
                placeholder="Landmark, luggage, special instructions..."
                onChange={(
                  event
                ) => {
                  changeBooking({
                    note:
                      event
                        .target
                        .value,
                  });
                }}
              />
            </label>

            <div className="cvFare">
              <span>
                Distance

                <strong>
                  {mapData.distance
                    ? `${mapData.distance} km`
                    : "—"}
                </strong>
              </span>

              <span>
                Est. Time

                <strong>
                  {mapData.duration
                    ? `${Math.max(
                        1,
                        Math.round(
                          mapData.duration
                        )
                      )} min`
                    : "—"}
                </strong>
              </span>

              <span>
                Fare

                <strong>
                  Driver offer karega
                </strong>
              </span>
            </div>

            <button
              type="submit"
              className="cvBookSubmit"
              disabled={Boolean(activeRide&&booking.bookingMode!=="schedule")||Boolean(booking.bookingMode==="schedule"&&!isFutureSchedule(booking.travelDate))}
            >
              {activeRide&&booking.bookingMode!=="schedule"
                ? "Active ride already exists"
                : "Book Ride →"}
            </button>
          </form>

          <div ref={mapRef} className="cvBookingMap">
            <GoogleBookingMap
              pickup={mapData.pickup}
              dropoff={mapData.drop}
              route={mapData.routeCoordinates || []}
              customerLocation={customerLocation.position}
              customerFocus={customerLocation.focus}
              customerLocality={customerLocation.locality}
              pickField={mapPickField}
              onPick={selectMapPoint}
              onCancel={cancelMapPick}
              onMyLocation={myLocationBusy ? undefined : useMyLocation}
            />
            <RouteChoices routes={routeOptions} selected={routeChoice} onSelect={chooseRoute}/>
          </div>
        </div>
      </section>
    </div>
  );
}

export default CustomerBookRide;
