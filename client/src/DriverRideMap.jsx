import { LOCATION_FOCUS_ZOOM } from "./mapZoom";
import React, {
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";

import L from "leaflet";

import "leaflet/dist/leaflet.css";
import "./driver-ride-map.css";

import {
  isRequestCanceled,
} from "./api";

import { getRoadRoute } from "./locationService";
// V102 ADD-ONLY: Google map base layer
import V102GoogleBaseLayer from "./components/V102GoogleBaseLayer";
// V104 ADD-ONLY: Google-style live car
import V104LiveCar from "./components/V104LiveCar";
// V113 ADD-ONLY: navigation map (rotate + follow + zoom 18 + map type + ETA)
import V113NavMap from "./components/V113NavMap";

const DEFAULT_CENTER = [32.1109, 76.5363];

const pickupIcon = L.divIcon({
  className: "driverMapCustomIcon",
  html: '<div class="driverMapPin pickupPin"><span>P</span></div>',
  iconSize: [50, 50],
  iconAnchor: [25, 50],
  popupAnchor: [0, -45],
});

const dropIcon = L.divIcon({
  className: "driverMapCustomIcon",
  html: '<div class="driverMapPin dropPin"><span>D</span></div>',
  iconSize: [50, 50],
  iconAnchor: [25, 50],
  popupAnchor: [0, -45],
});

const driverIcon = L.divIcon({
  className: "driverMapCustomIcon",
  html: '<div class="driverCarMarker"><img src="/HimRideG_map_car.png" alt="HimRideG car" /></div>',
  iconSize: [42, 65],
  iconAnchor: [21, 32],
  popupAnchor: [0, -50],
});

function getCoordinates(value) {
  const point = value?.type === "Point" ? value : value?.geometry;
  if (point?.type === "Point" && Array.isArray(point.coordinates)) {
    const [lng, lat] = point.coordinates;
    if ([lat, lng].every(n => typeof n === "number" && Number.isFinite(n)) &&
        Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lat, lng];
    return null;
  }
  if (!value) {
    return null;
  }

  if (Array.isArray(value) && value.length >= 2) {
    const first = Number(value[0]);
    const second = Number(value[1]);

    if (
      Number.isFinite(first) &&
      Number.isFinite(second)
    ) {
      if (
        Math.abs(first) <= 90 &&
        Math.abs(second) <= 180
      ) {
        return [first, second];
      }

      if (
        Math.abs(second) <= 90 &&
        Math.abs(first) <= 180
      ) {
        return [second, first];
      }
    }
  }

  const source =
    value?.coordinates &&
    typeof value.coordinates === "object"
      ? value.coordinates
      : value;

  const geo =
    source?.geo ||
    value?.geo;

  if (
    geo?.type === "Point" &&
    Array.isArray(geo.coordinates) &&
    geo.coordinates.length >= 2
  ) {
    const longitude = Number(
      geo.coordinates[0]
    );

    const latitude = Number(
      geo.coordinates[1]
    );

    if (
      Number.isFinite(latitude) &&
      Number.isFinite(longitude)
    ) {
      return [latitude, longitude];
    }
  }

  const latitude = Number(
    source?.latitude ??
      source?.lat
  );

  const longitude = Number(
    source?.longitude ??
      source?.lng ??
      source?.lon
  );

  if (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude)
  ) {
    return [latitude, longitude];
  }

  return null;
}

function getPickupPosition(ride) {
  return (
    getCoordinates(
      ride?.pickupCoordinates
    ) ||
    getCoordinates(
      ride?.pickup?.coordinates
    ) ||
    getCoordinates(ride?.pickup) ||
    null
  );
}

function getDropPosition(ride) {
  return (
    getCoordinates(
      ride?.dropCoordinates
    ) ||
    getCoordinates(
      ride?.dropoff?.coordinates
    ) ||
    getCoordinates(
      ride?.drop?.coordinates
    ) ||
    getCoordinates(ride?.dropoff) ||
    getCoordinates(ride?.drop) ||
    null
  );
}

function getAddress(value, fallback) {
  if (typeof value === "string") {
    return value;
  }

  return (
    value?.address ||
    value?.formattedAddress ||
    value?.label ||
    value?.name ||
    fallback
  );
}

function getPickupAddress(ride) {
  return getAddress(
    ride?.pickup,
    "Pickup location"
  );
}

function getDropAddress(ride) {
  return getAddress(
    ride?.dropoff || ride?.drop,
    "Destination"
  );
}

function formatDuration(seconds) {
  const minutes = Math.max(
    0,
    Math.round(
      Number(seconds || 0) / 60
    )
  );

  if (!minutes) {
    return "—";
  }

  if (minutes < 60) {
    return `${minutes} min`;
  }

  const hours = Math.floor(
    minutes / 60
  );

  const remainingMinutes =
    minutes % 60;

  return remainingMinutes
    ? `${hours} hr ${remainingMinutes} min`
    : `${hours} hr`;
}

function formatDistance(distanceKm) {
  const value = Number(
    distanceKm || 0
  );

  if (!value) {
    return "—";
  }

  if (value < 1) {
    return `${Math.round(
      value * 1000
    )} m`;
  }

  return `${value.toFixed(1)} km`;
}

function FitMapBounds({
  pickupPosition,
  dropPosition,
  driverPosition,
  pickupRoute,
  tripRoute,
}) {
  const map = useMap();

  useEffect(() => {
    /* V113: navigation mode follows the car itself */
    if (map.__v113NavActive) {
      return undefined;
    }

    if (driverPosition) return;
    const routePoints = [
      ...(pickupRoute || []),
      ...(tripRoute || []),
    ];

    const points =
      routePoints.length > 1
        ? routePoints
        : [
            pickupPosition,
            dropPosition,
            driverPosition,
          ].filter(Boolean);

    if (!points.length) {
      return;
    }

    if (points.length === 1) {
      map.setView(
        points[0],
        LOCATION_FOCUS_ZOOM
      );

      return;
    }

    map.fitBounds(points, {
      padding: [32, 32],
      maxZoom: 15,
    });

    const timer =
      window.setTimeout(() => {
        map.invalidateSize();
      }, 150);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    map,
    pickupPosition,
    dropPosition,
    driverPosition,
    pickupRoute,
    tripRoute,
  ]);

  return null;
}

async function fetchRoadRoute(
  start,
  end,
  signal
) {
  if (!start || !end) {
    return null;
  }

  const [
    startLatitude,
    startLongitude,
  ] = start;

  const [
    endLatitude,
    endLongitude,
  ] = end;

  /*
  |--------------------------------------------------------------------------
  | Production Route — HimRideG Map API / Geoapify
  |--------------------------------------------------------------------------
  |
  | Public OSRM code fallback ke liye preserve hai, lekin production route
  | HimRideG backend ke managed /maps/route endpoint se aata hai.
  |
  */

  try {
    const managedRoute = await getRoadRoute(
      {
        latitude: startLatitude,
        longitude: startLongitude,
      },
      {
        latitude: endLatitude,
        longitude: endLongitude,
      },
      {
        signal,
      }
    );

    if (
      Array.isArray(managedRoute?.coordinates) &&
      managedRoute.coordinates.length >= 2
    ) {
      return {
        positions: managedRoute.coordinates.map((point) => {
          if (Array.isArray(point)) {
            return [Number(point[0]), Number(point[1])];
          }

          return [
            Number(point.latitude ?? point.lat),
            Number(point.longitude ?? point.lng ?? point.lon),
          ];
        }).filter((point) =>
          Number.isFinite(point[0]) &&
          Number.isFinite(point[1])
        ),
        distanceKm: Number(managedRoute.distanceKm || 0),
        durationSeconds: Number(managedRoute.durationMinutes || 0) * 60,
        provider: managedRoute.provider || "geoapify",
      };
    }
  } catch (managedError) {
    if (signal?.aborted) {
      throw managedError;
    }

    console.warn(
      "Managed road route unavailable, development fallback try hoga:",
      managedError?.message || managedError
    );
  }

  /*
  |--------------------------------------------------------------------------
  | Legacy OSRM Fallback
  |--------------------------------------------------------------------------
  |
  | Existing code delete nahi kiya gaya. Production me managed route fail ho
  | to visual continuity ke liye fallback available hai.
  |
  */

  const routeUrl =
    "https://router.project-osrm.org/route/v1/driving/" +
    `${startLongitude},${startLatitude};` +
    `${endLongitude},${endLatitude}` +
    "?overview=full&geometries=geojson&steps=false";

  try {
    const response = await fetch(
      routeUrl,
      {
        signal,
      }
    );

    if (!response.ok) {
      throw new Error(
        "Road route calculate nahi hua"
      );
    }

    const data =
      await response.json();

    const route =
      data?.routes?.[0];

    if (!route) {
      throw new Error(
        "Road route available nahi hai"
      );
    }

    return {
      positions:
        route.geometry.coordinates.map(
          ([
            longitude,
            latitude,
          ]) => [
            latitude,
            longitude,
          ]
        ),

      distanceKm:
        Number(route.distance || 0) /
        1000,

      durationSeconds:
        Number(route.duration || 0),

      provider: "osrm-fallback",
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    /*
    | Never make the route disappear completely. Managed Geoapify and OSRM
    | remain the road-route authorities; this direct geometry is only a visual
    | continuity fallback until the next automatic refresh succeeds.
    */
    return {
      positions: [start, end],
      distanceKm: 0,
      durationSeconds: 0,
      provider: "visual-fallback",
      approximate: true,
    };
  }
}

function openGoogleMaps(
  start,
  destination
) {
  if (!destination) {
    return;
  }

  const destinationValue =
    destination.join(",");

  const originValue =
    start
      ? `&origin=${start.join(",")}`
      : "";

  const url =
    "https://www.google.com/maps/dir/?api=1" +
    originValue +
    `&destination=${destinationValue}` +
    "&travelmode=driving";

  window.open(
    url,
    "_blank",
    "noopener,noreferrer"
  );
}

function DriverRideMap({ ride }) {
  const [
    driverPosition,
    setDriverPosition,
  ] = useState(null);

  const [
    locationError,
    setLocationError,
  ] = useState("");

  const [
    routeError,
    setRouteError,
  ] = useState("");

  const [
    pickupRoute,
    setPickupRoute,
  ] = useState([]);

  const [
    tripRoute,
    setTripRoute,
  ] = useState([]);

  const [
    pickupInfo,
    setPickupInfo,
  ] = useState({
    distanceKm: 0,
    durationSeconds: 0,
  });

  const [
    tripInfo,
    setTripInfo,
  ] = useState({
    distanceKm: 0,
    durationSeconds: 0,
  });

  const [
    routeLoading,
    setRouteLoading,
  ] = useState(false);

  const pickupPosition =
    useMemo(
      () =>
        getPickupPosition(ride),
      [ride]
    );

  const dropPosition =
    useMemo(
      () =>
        getDropPosition(ride),
      [ride]
    );

  useEffect(() => {
    if (!navigator.geolocation) {
      setLocationError(
        "Browser location support nahi karta."
      );

      return undefined;
    }

    const watchId =
      navigator.geolocation.watchPosition(
        (position) => {
          setDriverPosition([
            position.coords.latitude,
            position.coords.longitude,
          ]);

          setLocationError("");
        },

        (error) => {
          if (
            error.code ===
            error.PERMISSION_DENIED
          ) {
            setLocationError(
              "Driver location permission allow karo."
            );
          } else {
            setLocationError(
              "Current location nahi mil paayi."
            );
          }
        },

        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 5000,
        }
      );

    return () => {
      navigator.geolocation.clearWatch(
        watchId
      );
    };
  }, []);

  useEffect(() => {
    if (
      !driverPosition ||
      !pickupPosition
    ) {
      /* Keep last visible pickup route during transient GPS reconnects. */
      setPickupInfo({
        distanceKm: 0,
        durationSeconds: 0,
      });

      return undefined;
    }

    const controller =
      new AbortController();

    const loadRoute = async () => {
      try {
        setRouteLoading(true);
        setRouteError("");

        const result =
          await fetchRoadRoute(
            driverPosition,
            pickupPosition,
            controller.signal
          );

        setPickupRoute(
          result?.positions || []
        );

        setPickupInfo({
          distanceKm:
            result?.distanceKm || 0,

          durationSeconds:
            result?.durationSeconds ||
            0,
        });
      } catch (error) {
        if (
          !isRequestCanceled(
            error
          )
        ) {
          setRouteError(
            "Pickup tak ka road route calculate nahi hua."
          );
        }
      } finally {
        setRouteLoading(false);
      }
    };

    loadRoute();

    return () => {
      controller.abort();
    };
  }, [
    driverPosition?.[0],
    driverPosition?.[1],
    pickupPosition?.[0],
    pickupPosition?.[1],
  ]);

  useEffect(() => {
    if (
      !pickupPosition ||
      !dropPosition
    ) {
      setTripRoute([]);

      setTripInfo({
        distanceKm: 0,
        durationSeconds: 0,
      });

      return undefined;
    }

    const controller =
      new AbortController();

    const loadRoute = async () => {
      try {
        setRouteLoading(true);
        setRouteError("");

        const result =
          await fetchRoadRoute(
            pickupPosition,
            dropPosition,
            controller.signal
          );

        setTripRoute(
          result?.positions || []
        );

        setTripInfo({
          distanceKm:
            result?.distanceKm || 0,

          durationSeconds:
            result?.durationSeconds ||
            0,
        });
      } catch (error) {
        if (
          !isRequestCanceled(
            error
          )
        ) {
          setRouteError(
            "Destination ka road route calculate nahi hua."
          );
        }
      } finally {
        setRouteLoading(false);
      }
    };

    loadRoute();

    return () => {
      controller.abort();
    };
  }, [
    pickupPosition?.[0],
    pickupPosition?.[1],
    dropPosition?.[0],
    dropPosition?.[1],
  ]);

  const mapCenter =
    driverPosition ||
    pickupPosition ||
    dropPosition ||
    DEFAULT_CENTER;

  if (
    !pickupPosition &&
    !dropPosition
  ) {
    return (
      <div className="driverMapUnavailable">
        <strong>
          Map location available nahi hai
        </strong>

        <p>
          Is booking me pickup aur drop
          coordinates save nahi hue hain.
        </p>
      </div>
    );
  }

  return (
    <section className="driverRideMapWrapper">
      <header className="driverMapHeader">
        <div>
          <small>LIVE ROUTE</small>

          <strong>
            Selected Ride Route
          </strong>
        </div>

        <span
          className={
            driverPosition
              ? "locationActive"
              : ""
          }
        >
          {driverPosition
            ? "● Live"
            : "Location..."}
        </span>
      </header>

      <div className="driverRouteSummary">
        <article>
          <span className="summaryIcon">
            📍
          </span>

          <div>
            <small>
              Pickup tak
            </small>

            <strong>
              {routeLoading &&
              !pickupInfo.durationSeconds
                ? "Calculating..."
                : formatDuration(
                    pickupInfo.durationSeconds
                  )}
            </strong>

            <p>
              {formatDistance(
                pickupInfo.distanceKm
              )}
            </p>
          </div>
        </article>

        <article>
          <span className="summaryIcon">
            🏁
          </span>

          <div>
            <small>
              Trip time
            </small>

            <strong>
              {routeLoading &&
              !tripInfo.durationSeconds
                ? "Calculating..."
                : formatDuration(
                    tripInfo.durationSeconds
                  )}
            </strong>

            <p>
              {formatDistance(
                tripInfo.distanceKm
              )}
            </p>
          </div>
        </article>
      </div>

      {locationError && (
        <div className="driverMapMessage error">
          {locationError}
        </div>
      )}

      {routeError && (
        <div className="driverMapMessage warning">
          {routeError}
        </div>
      )}

      <div className="driverCompactMap">
        <MapContainer
          center={mapCenter}
          zoom={13}
          scrollWheelZoom
          className="driverRideMap"
        >
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {/* V102: Google map under Leaflet (OSM stays as fallback) */}
          <V102GoogleBaseLayer />

          <FitMapBounds
            pickupPosition={
              pickupPosition
            }
            dropPosition={
              dropPosition
            }
            driverPosition={
              driverPosition
            }
            pickupRoute={
              pickupRoute
            }
            tripRoute={tripRoute}
          />

          {pickupPosition && (
            <Marker
              position={
                pickupPosition
              }
              icon={pickupIcon}
            >
              <Popup>
                <strong>Pickup</strong>
                <br />
                {getPickupAddress(
                  ride
                )}
              </Popup>
            </Marker>
          )}

          {dropPosition && (
            <Marker
              position={
                dropPosition
              }
              icon={dropIcon}
            >
              <Popup>
                <strong>
                  Destination
                </strong>
                <br />
                {getDropAddress(
                  ride
                )}
              </Popup>
            </Marker>
          )}

          {/* V104LiveCar owns the single animated marker and popup. */}

          {/* V104: Google-style live car */}
          {driverPosition && (
            <V104LiveCar follow position={driverPosition} label="Aapki current location" />
          )}

          {/* V113: navigation mode (car up, map rotates, zoom 18) — pickup, then drop */}
          <V113NavMap
            active={Boolean(driverPosition && ride)}
            etaTitle={
              String(ride?.status || "").toLowerCase() === "started"
                ? `Drop tak ${formatDuration(tripInfo?.durationSeconds)}`
                : `Pickup tak ${formatDuration(pickupInfo?.durationSeconds)}`
            }
            etaSub={
              String(ride?.status || "").toLowerCase() === "started"
                ? formatDistance(tripInfo?.distanceKm)
                : formatDistance(pickupInfo?.distanceKm)
            }
          />

          {pickupRoute.length >
            1 && (
            <Polyline
              positions={
                pickupRoute
              }
              pathOptions={{
                color: "#2563eb",
                weight: 6,
                opacity: 0.95,
              }}
            />
          )}

          {tripRoute.length >
            1 && (
            <Polyline
              positions={tripRoute}
              pathOptions={{
                color: "#f5b700",
                weight: 6,
                opacity: 0.95,
              }}
            />
          )}
        </MapContainer>
      </div>

      <div className="driverMapLocations">
        <article>
          <span className="locationBadge pickup">
            P
          </span>

          <div>
            <small>Pickup</small>

            <strong>
              {getPickupAddress(
                ride
              )}
            </strong>
          </div>
        </article>

        <article>
          <span className="locationBadge drop">
            D
          </span>

          <div>
            <small>
              Destination
            </small>

            <strong>
              {getDropAddress(
                ride
              )}
            </strong>
          </div>
        </article>
      </div>

      <div className="driverMapActions">
        <button
          type="button"
          onClick={() =>
            openGoogleMaps(
              driverPosition,
              pickupPosition
            )
          }
          disabled={
            !pickupPosition
          }
        >
          Navigate to Pickup
        </button>

        <button
          type="button"
          className="secondary"
          onClick={() =>
            openGoogleMaps(
              pickupPosition,
              dropPosition
            )
          }
          disabled={
            !dropPosition
          }
        >
          View Full Trip
        </button>
      </div>
    </section>
  );
}

export default DriverRideMap;
