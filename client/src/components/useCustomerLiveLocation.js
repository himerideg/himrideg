import { useCallback, useEffect, useRef, useState } from "react";

// Only start watching after My Location supplied the first GPS fix. Updates stay
// in this booking view and don't change the selected pickup or move the camera.
export default function useCustomerLiveLocation(enabled = true) {
  const [position, setPosition] = useState(null);
  const allowed = useRef(false);
  const watch = useRef(null);
  const stop = useCallback(() => {
    if (watch.current !== null) {
      navigator.geolocation?.clearWatch(watch.current);
      watch.current = null;
    }
  }, []);
  useEffect(() => {
    allowed.current = enabled;
    if (!enabled) {
      setPosition(null);
      return undefined;
    }
    return () => { allowed.current = false; stop(); };
  }, [enabled, stop]);
  const start = useCallback((point) => {
    if (!allowed.current) return;
    setPosition({ latitude: point.latitude, longitude: point.longitude });
    if (watch.current !== null || !navigator.geolocation) return;
    watch.current = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (allowed.current) setPosition({ latitude: coords.latitude, longitude: coords.longitude });
      },
      (error) => {
        if (error.code === 1 && allowed.current) { stop(); setPosition(null); }
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }, [stop]);
  return { position, start };
}
