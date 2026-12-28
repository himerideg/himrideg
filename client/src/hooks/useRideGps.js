import { useEffect, useState } from "react";
import socket from "../socket";
import { keepTrustedRideFix, normalizeRideFix, rideLocationEvent } from "../rideLiveLocation";

// Read only the assigned ride's server GPS. This hook is also used by the
// publisher to avoid overwriting the driver's fresh phone location.
export function useAssignedRideFix(bookingId, reportedLocation, enabled = true) {
  const [entry, setEntry] = useState(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled || !bookingId) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    const update = (payload) => {
      const fix = rideLocationEvent(payload, bookingId);
      if (!fix) return;
      setEntry((old) => ({
        id: String(bookingId),
        fix: keepTrustedRideFix(old?.id === String(bookingId) ? old.fix : null, fix),
      }));
      setNow(Date.now());
    };
    socket.on("driver:location:updated", update);
    return () => {
      window.clearInterval(timer);
      socket.off("driver:location:updated", update);
    };
  }, [bookingId, enabled]);

  useEffect(() => {
    if (!enabled || !bookingId) return;
    setEntry((old) => ({
      id: String(bookingId),
      fix: keepTrustedRideFix(
        old?.id === String(bookingId) ? old.fix : null,
        reportedLocation
      ),
    }));
    setNow(Date.now());
  }, [bookingId, enabled, reportedLocation]);

  return enabled && entry?.id === String(bookingId) && normalizeRideFix(entry.fix, now)
    ? entry.fix
    : null;
}
