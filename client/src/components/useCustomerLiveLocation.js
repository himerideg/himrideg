import { useCallback, useEffect, useRef, useState } from "react";
import { reverseLocation } from "../locationService";

const pointOf = ({ latitude, longitude, accuracy }) => ({ latitude, longitude, accuracy });
const distanceM = (a, b) => 111200 * Math.hypot(a.latitude - b.latitude,
  (a.longitude - b.longitude) * Math.cos(b.latitude * Math.PI / 180));
export const liveLocalityName = (result) =>
  [result?.hamlet, result?.village, result?.locality, result?.suburb, result?.town, result?.city]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .find((value) => value && /\p{L}/u.test(value)) || "";

// Keep the rider label separate from the navigation address and GPS point.
export function gpsPickupText(location, address, accuracy) {
  return (accuracy <= 200 ? liveLocalityName(location) : "") ||
    String(address || "").replace(/^Near\s+/i, "");
}

export default function useCustomerLiveLocation(enabled = true) {
  const [position, setPosition] = useState(null);
  const [focus, setFocus] = useState(null);
  const [locality, setLocality] = useState("");
  const allowed = useRef(false);
  const watch = useRef(null);
  const pending = useRef(null);
  const lastLookup = useRef(null);
  const stop = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    lastLookup.current = null;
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
      if (allowed.current && !controller.signal.aborted) {
        setLocality(point.accuracy <= 200 ? liveLocalityName(result) : "");
      }
      return controller.signal.aborted ? null : result;
    } catch {
      return null;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);
  const start = useCallback(async (fix) => {
    if (!allowed.current) return null;
    const point = pointOf(fix);
    setPosition(point);
    setFocus(point);
    setLocality("");
    const initial = lookup(point);
    if (watch.current === null && navigator.geolocation) {
      watch.current = navigator.geolocation.watchPosition(
        ({ coords }) => {
          if (!allowed.current) return;
          const next = pointOf(coords);
          const previous = lastLookup.current;
          if (previous?.point.accuracy <= 200 && next.accuracy > 200) return;
          setPosition(next);
          const improved = previous?.point.accuracy > 200 && next.accuracy <= 200;
          const moved = previous && distanceM(next, previous.point) >= Math.max(120, 2 * next.accuracy);
          if (!pending.current && next.accuracy <= 200 &&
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
    return initial;
  }, [lookup, stop]);
  return { position, focus, locality, start };
}
