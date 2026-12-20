import { useCallback, useEffect, useRef, useState } from "react";
import { reverseLocation } from "../locationService";
import { mappedVillageForGps } from "../mappedVillage";

const pointOf = ({ latitude, longitude, accuracy }) => ({ latitude, longitude, accuracy });
const distanceM = (a, b) => 111200 * Math.hypot(a.latitude - b.latitude,
  (a.longitude - b.longitude) * Math.cos(b.latitude * Math.PI / 180));
export const liveLocalityName = (result) =>
  [result?.hamlet, result?.village, result?.locality, result?.suburb, result?.town, result?.city]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .find((value) => value && /\p{L}/u.test(value) && !/^(p\.?\s*o\.?|teh|na|unknown)$/i.test(value)) || "";

export function confirmedGpsLocality(result, point, boundary) {
  if (!(point?.accuracy <= 50)) return "";
  const provider = liveLocalityName(result);
  if (!boundary) return provider;
  if (!boundary.name) return "";
  if (!boundary.nearBoundary) return boundary.name;
  const normalize = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  return normalize(provider) === normalize(boundary.name) ? boundary.name : "Near " + boundary.name;
}

export async function resolveBookingGps(point, options = {}) {
  const [result, boundary] = await Promise.all([
    reverseLocation(point.latitude, point.longitude, options).catch(() => null),
    mappedVillageForGps(point).catch(() => null)
  ]);
  if (options.signal?.aborted) return null;
  return { ...result, gpsLocality: confirmedGpsLocality(result, point, boundary) };
}

function namedRoad(value) {
  if (typeof value !== "string") return "";
  const first = value.split(",")[0].trim();
  const bare = first.replace(/^Near\s+/i, "");
  return /(?:^|\s)(?:road|rd\.?|marg|lane|highway|bypass|street|sadak|gali)(?:\s|$)/i.test(bare) &&
    !/^(?:(?:main|link|village)\s+)?(?:road|rd\.?|marg|lane|highway|bypass|street|sadak|gali)$/i.test(bare)
    ? first : "";
}

// Keep the rider label separate from the navigation address and GPS point.
export function gpsPickupText(location, address, accuracy) {
  const precise = accuracy <= 50;
  const locality = precise ? location?.gpsLocality ?? liveLocalityName(location) : "";
  const addressParts = String(address || "").split(",").map((part) => part.trim());
  const villageThenRoad = locality && addressParts[0]?.toLowerCase() === locality.toLowerCase()
    ? addressParts[1] : "";
  const road = precise ? namedRoad(location?.road) || namedRoad(location?.street) ||
    namedRoad(addressParts[0]) || namedRoad(villageThenRoad) || namedRoad(location?.shortName) : "";
  return [locality, road].filter(Boolean).join(" · ") || "Current GPS location";
}

export function bookingPinAddress(location, point) {
  const address = String(location?.address || "").trim();
  const locality = location?.gpsLocality ?? liveLocalityName(location);
  const precisePoint = `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
  const roadFromAddress = namedRoad(address);
  if (locality && roadFromAddress) return [locality, roadFromAddress].join(" · ");
  if (/^(?:near\s+)?(?:p\.?\s*o\.?|teh)(?:\s*,|\s|$)/i.test(address)) {
    return [locality, precisePoint].filter(Boolean).join(" · ");
  }
  return address || precisePoint;
}

export default function useCustomerLiveLocation(enabled = true) {
  const [position, setPosition] = useState(null);
  const [focus, setFocus] = useState(null);
  const [locality, setLocality] = useState("");
  const allowed = useRef(false);
  const watch = useRef(null);
  const pending = useRef(null);
  const lastLookup = useRef(null);
  const pendingPreciseFocus = useRef(0);
  const firstFixRefinement = useRef(null);
  const stop = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    lastLookup.current = null;
    pendingPreciseFocus.current = 0;
    firstFixRefinement.current = null;
    if (watch.current !== null) {
      navigator.geolocation?.clearWatch(watch.current);
      watch.current = null;
    }
  }, []);
  useEffect(() => {
    allowed.current = enabled;
    if (!enabled) {
      setPosition(null);
      setFocus(null);
      setLocality("");
      return undefined;
    }
    return () => { allowed.current = false; stop(); };
  }, [enabled, stop]);
  const lookup = useCallback(async (point) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    lastLookup.current = { point, time: Date.now() };
    try {
      const result = await resolveBookingGps(point, { signal: controller.signal });
      if (!allowed.current || controller.signal.aborted || !result) return null;
      setLocality(result.gpsLocality);
      return result;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);
  const start = useCallback(async (fix) => {
    if (!allowed.current) return null;
    const point = pointOf(fix);
    setPosition(point);
    setFocus(point);
    pendingPreciseFocus.current = point.accuracy > 50 ? Date.now() + 20000 : 0;
    setLocality("");
    const refinement = { point: null };
    firstFixRefinement.current = refinement;
    const initial = lookup(point);
    if (watch.current === null && navigator.geolocation) {
      watch.current = navigator.geolocation.watchPosition(
        ({ coords }) => {
          if (!allowed.current) return;
          const next = pointOf(coords);
          const previous = lastLookup.current;
          if (previous?.point.accuracy <= 200 && next.accuracy > 200) return;
          setPosition(next);
          if (pendingPreciseFocus.current >= Date.now() && next.accuracy <= 50) {
            pendingPreciseFocus.current = 0;
            setFocus(next);
          }
          const improved = previous?.point.accuracy > 50 && next.accuracy <= 50;
          if (improved && pending.current && firstFixRefinement.current) firstFixRefinement.current.point = next;
          const moved = previous && distanceM(next, previous.point) >= Math.max(120, 2 * next.accuracy);
          if (!pending.current && next.accuracy <= 50 &&
              (!previous || improved || (moved && Date.now() - previous.time >= 15000))) {
            if (moved) setLocality("");
            void lookup(next);
          }
        },
        (error) => {
          if (error.code === 1 && allowed.current) {
            stop();
            setPosition(null);
            setFocus(null);
            setLocality("");
          }
        },
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
      );
    }
    const result = await initial;
    if (firstFixRefinement.current !== refinement) return null;
    firstFixRefinement.current = null;
    if (refinement.point) {
      const resolved = await lookup(refinement.point);
      return resolved ? { ...resolved, gpsPoint: refinement.point } : null;
    }
    return result;
  }, [lookup, stop]);
  const clear = useCallback(() => {
    stop();
    setPosition(null);
    setFocus(null);
    setLocality("");
  }, [stop]);
  return { position, focus, locality, start, clear };
}
