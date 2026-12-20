import { useCallback, useEffect, useRef, useState } from "react";
import { reverseLocation } from "../locationService";

const pointOf = ({ latitude, longitude, accuracy }) => ({ latitude, longitude, accuracy });
const distanceM = (a, b) => 111200 * Math.hypot(a.latitude - b.latitude,
  (a.longitude - b.longitude) * Math.cos(b.latitude * Math.PI / 180));
export const liveLocalityName = (result) =>
  [result?.hamlet, result?.village, result?.locality, result?.suburb, result?.town, result?.city]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .find((value) => value && /\p{L}/u.test(value) && !/^(p\.?\s*o\.?|teh|na|unknown)$/i.test(value)) || "";

// Survey of India village 011860, published by NWIC (converted EPSG:7755 to WGS84):
// https://nwdp.nwic.gov.in/dataset/village-boundary/resource/5e83ba19-b3bc-4dbc-be5f-33b0d229b1b3
const RACHHIARA_RING = [[76.5767875,32.1231877],[76.575504,32.1199267],[76.5739354,32.1167864],[76.5721528,32.1152766],[76.5678032,32.1126797],[76.5643806,32.1103846],[76.5630259,32.1120757],[76.5624554,32.1143707],[76.5635963,32.1163637],[76.5654502,32.1181754],[76.5653789,32.1200475],[76.5652836,32.1205316],[76.5649511,32.1222215],[76.5678032,32.1231877],[76.5713462,32.1233678],[76.5744345,32.1233085],[76.5767875,32.1231877]];
function rachhiaraMatch(point) {
  if (!point || !Number.isFinite(point.accuracy) || point.accuracy > 50) return null;
  const { latitude, longitude, accuracy } = point;
  if (latitude < 32.108 || latitude > 32.126 || longitude < 76.560 || longitude > 76.5795) return null;
  const mx = 111200 * Math.cos(latitude * Math.PI / 180);
  let inside = false, edgeDistance = Infinity;
  for (let i = 0; i < RACHHIARA_RING.length - 1; i++) {
    const [a, b] = RACHHIARA_RING[i], [c, d] = RACHHIARA_RING[i + 1];
    const ax = (a - longitude) * mx, ay = (b - latitude) * 111200;
    const dx = (c - a) * mx, dy = (d - b) * 111200;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)));
    edgeDistance = Math.min(edgeDistance, Math.hypot(ax + t * dx, ay + t * dy));
    if ((b > latitude) !== (d > latitude) && longitude < a + (c - a) * (latitude - b) / (d - b)) inside = !inside;
  }
  return { confirmed: inside && edgeDistance > Math.max(20, accuracy + 10), edgeDistance, inside };
}

export function confirmedGpsLocality(result, point) {
  if (!(point?.accuracy <= 50)) return "";
  const match = rachhiaraMatch(point);
  const provider = liveLocalityName(result);
  if (match?.confirmed) return "Rachhiara";
  // Near the mapped edge, only name the village outright if the map confirms it too.
  if (match && match.edgeDistance <= point.accuracy + 15) {
    if (/^rachh?i(?:y)?ara$/i.test(provider)) return "Rachhiara";
    if (!provider || /^(kand(?:b|w)ari|palampur|saperu|bari khas)$/i.test(provider)) return "Near Rachhiara";
  }
  if (match && match.edgeDistance <= 200 &&
      (match.inside || /^(rachh?i(?:y)?ara|kand(?:b|w)ari|palampur)$/i.test(provider))) return "";
  return provider;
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
  const locality = confirmedGpsLocality(location, { ...point, accuracy: 0 });
  const precisePoint = `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
  const roadFromAddress = namedRoad(address);
  if (locality === "Rachhiara") return [locality, roadFromAddress || namedRoad(location?.shortName)].filter(Boolean).join(" · ");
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
      const result = await reverseLocation(point.latitude, point.longitude, { signal: controller.signal });
      if (!allowed.current || controller.signal.aborted) return null;
      const gpsLocality = confirmedGpsLocality(result, point);
      setLocality(gpsLocality);
      return { ...result, gpsLocality };
    } catch {
      if (!allowed.current || controller.signal.aborted) return null;
      const gpsLocality = confirmedGpsLocality(null, point);
      setLocality(gpsLocality);
      return { gpsLocality };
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
