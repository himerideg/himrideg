import api, { isRequestCanceled } from "./api";
import { bookingVillageMatches, withBookingVillages, withVillageInPinAddress } from "./bookingVillages";

const locationSearchCache = new Map();

// Keep PIN codes visible without guessing missing postal data.
export function locationSuggestionAddress(value) {
  const address = String(value?.address || value?.display_name || value?.formatted || "");
  const postcode = String(value?.postcode || value?.postalCode || value?.postal_code || "").trim();
  return postcode && !address.includes(postcode) ? `${address} • PIN ${postcode}` : address;
}

export function normalizeLocation(value) {
  if (!value) return null;

  if (Array.isArray(value) && value.length >= 2) {
    const latitude = Number(value[0]);
    const longitude = Number(value[1]);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      return {
        latitude,
        longitude,
        address: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
        shortName: "Location"
      };
    }
  }

  const latitude = Number(value.latitude ?? value.lat);
  const longitude = Number(value.longitude ?? value.lng ?? value.lon);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  return {
    ...value,
    latitude,
    longitude,
    address:
      value.address ||
      value.formatted ||
      value.display_name ||
      `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
    shortName:
      value.shortName ||
      value.name ||
      value.address?.split(",")?.[0] ||
      "Location",
    city: value.city || value.town || value.village || "",
    district: value.district || value.county || "",
    state: value.state || "",
    type: value.type || "place",
    provider: value.provider || "himrideg",
    distanceKm: Number.isFinite(Number(value.distanceKm)) ? Number(value.distanceKm) : null
  };
}

export async function searchLocations(query, options = {}) {
  const text = String(query || "").trim();
  if (text.length < 2) return [];

  const cacheKey = `${text.toLowerCase()}|${Number(options.latitude || 0).toFixed(2)}|${Number(options.longitude || 0).toFixed(2)}`;
  const cached = locationSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < 90000) return cached.results;

  const matches = bookingVillageMatches(text, options);
  const response = await api.get("/maps/autocomplete", {
    params: {
      q: text,
      limit: options.limit || 7,
      ...(Number.isFinite(Number(options.latitude))
        ? { lat: Number(options.latitude) }
        : {}),
      ...(Number.isFinite(Number(options.longitude))
        ? { lon: Number(options.longitude) }
        : {})
    },
    signal: options.signal
  }).catch((error) => {
    if (!matches.length || isRequestCanceled(error) || options.signal?.aborted) throw error;
    return null;
  });

  const rows =
    response?.data?.data?.results ||
    response?.data?.results ||
    [];

  const results = withBookingVillages(
    (Array.isArray(rows) ? rows : []).map(normalizeLocation).filter(Boolean),
    matches,
    options.limit
  );

  locationSearchCache.set(cacheKey, { savedAt: Date.now(), results });
  if (locationSearchCache.size > 30) {
    locationSearchCache.delete(locationSearchCache.keys().next().value);
  }

  return results;
}

export async function reverseLocation(latitude, longitude, options = {}) {
  const response = await api.get("/maps/reverse", {
    params: {
      lat: Number(latitude),
      lon: Number(longitude)
    },
    signal: options.signal
  });

  const location = response.data?.data?.location || response.data?.location;
  return normalizeLocation(withVillageInPinAddress(location, { latitude, longitude }));

}

export async function getRoadRoute(start, end, options = {}) {
  const from = normalizeLocation(start);
  const to = normalizeLocation(end);

  if (!from || !to) {
    throw new Error("Pickup/drop coordinates required hain");
  }

  const response = await api.get("/maps/route", {
    params: {
      fromLat: from.latitude,
      fromLon: from.longitude,
      toLat: to.latitude,
      toLon: to.longitude,
      ...(options.alternatives ? { alternatives: 1 } : {})
    },
    signal: options.signal
  });

  const data = response.data?.data || {};

  return {
    coordinates: Array.isArray(data.coordinates)
      ? data.coordinates
      : [],
    distanceKm: Number(data.distanceKm || 0),
    durationMinutes: Number(data.durationMinutes || 0),
    provider: data.provider || "geoapify",
    alternatives: Array.isArray(data.alternatives) ? data.alternatives : []
  };
}

// A timeout from one browser GPS attempt doesn't mean the other cannot
// deliver. Never turn an approximate network fix into an exact pickup.
export function getHighAccuracyBrowserLocation(options = {}) {
  return new Promise((resolve, reject) => {
    const geo = navigator.geolocation;
    if (!geo) {
      reject(new Error("Location isn't available here. Set pickup on map."));
      return;
    }

    const target = Number(options.targetAccuracy ?? 30);
    const maximum = Number(options.maxPickupAccuracy ?? 150);
    const waitMs = Number(options.maxWaitMs ?? 20000);
    let best = null, sawApproximate = false, finished = false;
    let watchId = null, deadline, fallback;
    const finish = (sample, message) => {
      if (finished) return;
      finished = true;
      if (watchId !== null) geo.clearWatch(watchId);
      window.clearTimeout(deadline);
      window.clearTimeout(fallback);
      if (sample) resolve(sample);
      else reject(new Error(message));
    };
    const onPosition = ({ coords, timestamp }) => {
      if (finished) return;
      const { latitude, longitude, accuracy, heading, speed } = coords;
      if (![latitude, longitude, accuracy].every(Number.isFinite) ||
          Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy <= 0 ||
          (Number.isFinite(timestamp) && timestamp > 0 && Date.now() - timestamp > 15000)) return;
      if (accuracy > maximum) { sawApproximate = true; return; }
      if (!best || accuracy < best.accuracy) best = {
        latitude, longitude, accuracy, heading, speed, timestamp
      };
      if (accuracy <= target) finish(best);
    };
    const onError = (error) => {
      if (error.code === 1) {
        finish(null, "Location permission is off. Allow precise location or set pickup on map.");
      }
    };
    deadline = window.setTimeout(() => finish(best, sawApproximate
      ? "Location is too approximate to set a pickup. Set pickup on map."
      : "Couldn't get your location in time. Try again or set pickup on map."), waitMs);
    fallback = window.setTimeout(() => {
      if (finished || !geo.getCurrentPosition) return;
      try {
        geo.getCurrentPosition(onPosition, onError, {
          enableHighAccuracy: false, timeout: Math.min(waitMs, 8000), maximumAge: 10000
        });
      } catch { /* the main watch can still succeed */ }
    }, Math.min(4500, waitMs / 2));
    try {
      watchId = geo.watchPosition(onPosition, onError, {
        enableHighAccuracy: true, timeout: waitMs, maximumAge: 0
      });
      if (finished && watchId !== null) geo.clearWatch(watchId);
    } catch {
      finish(null, "Location couldn't start. Set pickup on map.");
    }
  });
}
