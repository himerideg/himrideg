import { useEffect, useRef, useState } from "react";
import api from "../api";
import "./google-booking-map.css";
import { BOOKING_VILLAGES } from "../bookingVillages";
import { HRG_GOOGLE_MAPS_KEY, HRG_MAP_TYPES, hrgGetMapType, hrgSetMapType } from "../v102GoogleBase";

const PALAMPUR = { lat: 32.1109, lng: 76.5363 };
const POLL_MS = 6000;
const MAX_BOOKING_ZOOM = 20;
export const customerFocusZoom = (accuracy) => accuracy <= 50 ? MAX_BOOKING_ZOOM : accuracy <= 200 ? 17 : 14;

export function bookingPoint(value) {
  const lat = Array.isArray(value) ? value[0] : value?.latitude ?? value?.lat;
  const lng = Array.isArray(value) ? value[1] : value?.longitude ?? value?.lng ?? value?.lon;
  if (lat == null || lng == null || lat === "" || lng === "" ||
      !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng)) ||
      Math.abs(Number(lat)) > 90 || Math.abs(Number(lng)) > 180) return null;
  return { lat: Number(lat), lng: Number(lng) };
}

// Share the script and callback with ride tracking, which can open later in the same SPA.
function subscribeToMaps(init, fail) {
  const w = window;
  w.__hrgGmapWaiters ||= [];
  w.__hrgGmapFailHandlers ||= [];
  w.__hrgGmapFailHandlers.push(fail);
  if (!w.__hrgGmapAuthHooked) {
    const previous = w.gm_authFailure;
    w.__hrgGmapAuthHooked = true;
    w.gm_authFailure = () => {
      w.__hrgGmapAuthFailed = true;
      [...w.__hrgGmapFailHandlers].forEach((fn) => fn("auth"));
      previous?.();
    };
  }
  if (w.__hrgGmapAuthFailed || !HRG_GOOGLE_MAPS_KEY) fail();
  else if (w.google?.maps?.Map) init();
  else {
    w.__hrgGmapWaiters.push(init);
    if (!w.__hrgGmapScriptAdded) {
      w.__hrgGmapScriptAdded = true;
      w.__hrgGmapLoaded = () => {
        const waiters = w.__hrgGmapWaiters.splice(0);
        waiters.forEach((fn) => fn());
      };
      const script = document.createElement("script");
      script.async = true;
      script.src = "https://maps.googleapis.com/maps/api/js?" + new URLSearchParams({
        key: HRG_GOOGLE_MAPS_KEY, v: "weekly", loading: "async",
        callback: "__hrgGmapLoaded", region: "IN"
      }).toString();
      script.onerror = () => {
        script.remove();
        w.__hrgGmapScriptAdded = false;
        w.__hrgGmapWaiters.length = 0;
        [...w.__hrgGmapFailHandlers].forEach((fn) => fn("script"));
      };
      document.head.appendChild(script);
    }
  }
  return () => {
    for (const [list, fn] of [[w.__hrgGmapWaiters, init], [w.__hrgGmapFailHandlers, fail]]) {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
  };
}

export default function GoogleBookingMap({ pickup, dropoff, route = [], customerLocation, customerFocus, customerLocality, pickField, onPick, onCancel, onMyLocation }) {
  const host = useRef(null);
  const customerMarker = useRef(null);
  const previousCamera = useRef({});
  const listeners = useRef({});
  listeners.current = { pickField, onPick };
  const [map, setMap] = useState(null);
  const [status, setStatus] = useState("loading");
  const [count, setCount] = useState(null);
  const [retry, setRetry] = useState(0);
  const [type, setType] = useState(hrgGetMapType);

  useEffect(() => {
    let active = true, instance, readyListener, clickListener;
    setStatus("loading");
    const fail = () => { if (active) setStatus("error"); };
    const timer = window.setTimeout(fail, 15000);
    const cancel = subscribeToMaps(() => {
      if (!active) return;
      try {
        const g = window.google.maps;
        instance = new g.Map(host.current, {
          center: PALAMPUR, zoom: 10, mapTypeId: hrgGetMapType(), clickableIcons: false,
          mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
          zoomControl: true, gestureHandling: "greedy", maxZoom: MAX_BOOKING_ZOOM
        });
        clickListener = instance.addListener("click", (e) => {
          const field = listeners.current.pickField;
          if (field && e.latLng) listeners.current.onPick(field, e.latLng.toJSON());
        });
        readyListener = g.event.addListenerOnce(instance, "tilesloaded", () => {
          window.clearTimeout(timer);
          if (active && !window.__hrgGmapAuthFailed) {
            setMap(instance);
            setStatus("ready");
          }
        });
      } catch {
        fail();
      }
    }, fail);
    return () => {
      active = false;
      window.clearTimeout(timer);
      cancel();
      clickListener?.remove();
      readyListener?.remove();
      if (host.current) host.current.replaceChildren();
    };
  }, [retry]);

  useEffect(() => {
    if (!map || status !== "ready") return;
    map.setMapTypeId(type);
  }, [map, status, type]);

  useEffect(() => {
    if (!map || status !== "ready") return;
    const g = window.google.maps;
    const markers = BOOKING_VILLAGES.map((village) => new g.Marker({
      position: bookingPoint(village), title: village.shortName, clickable: false, zIndex: 1,
      icon: { path: g.SymbolPath.CIRCLE, scale: 1, fillOpacity: 0, strokeOpacity: 0 },
      label: { text: village.localityName ? `${village.localityName} (${village.shortName})` : village.shortName, className: "hbrVillageLabel", color: "#fff" }
    }));
    const refresh = () => markers.forEach((marker) => marker.setMap(map.getZoom() >= 10 ? map : null));
    const listener = map.addListener("zoom_changed", refresh);
    refresh();
    return () => { listener.remove(); markers.forEach((marker) => marker.setMap(null)); };
  }, [map, status]);

  const gps = bookingPoint(customerLocation);
  const gpsLat = gps?.lat, gpsLng = gps?.lng;
  useEffect(() => {
    return () => {
      customerMarker.current?.setMap(null);
      customerMarker.current = null;
    };
  }, [map, status]);
  useEffect(() => {
    if (!map || status !== "ready") return;
    if (gpsLat == null || gpsLng == null) {
      customerMarker.current?.setMap(null);
      customerMarker.current = null;
      return;
    }
    const position = { lat: gpsLat, lng: gpsLng };
    const g = window.google.maps;
    if (customerMarker.current) customerMarker.current.setPosition(position);
    else customerMarker.current = new g.Marker({
      map, position, clickable: false, zIndex: 2000,
      icon: {
        url: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#1779ff" opacity=".25"/><circle cx="16" cy="16" r="9" fill="#1779ff" stroke="white" stroke-width="3"/></svg>'),
        scaledSize: new g.Size(32, 32), anchor: new g.Point(16, 16), labelOrigin: new g.Point(16, -11)
      }
    });
    customerMarker.current.setTitle(customerLocality || "Your live location");
    customerMarker.current.setLabel(customerLocality ? {
      text: customerLocality, className: "hbrCustomerLocality", color: "#fff"
    } : null);
  }, [map, status, gpsLat, gpsLng, customerLocality]);

  const from = bookingPoint(pickup), to = bookingPoint(dropoff);
  const fromLat = from?.lat, fromLng = from?.lng, toLat = to?.lat, toLng = to?.lng;
  useEffect(() => {
    if (!map || status !== "ready") return;
    const g = window.google.maps;
    const makePin = (position, label, name, color) => new g.Marker({
      map, position, label: { text: label, color: "#fff", fontWeight: "bold" }, title: name, clickable: false,
      icon: {
        url: "data:image/svg+xml," + encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 34"><path d="M13 32C10 27 1 19 1 13a12 12 0 1 1 24 0c0 6-9 14-12 19z" fill="${color}" stroke="white" stroke-width="2"/></svg>`
        ),
        scaledSize: new g.Size(26, 34), anchor: new g.Point(13, 34), labelOrigin: new g.Point(13, 13)
      }
    });
    const a = fromLat == null ? null : { lat: fromLat, lng: fromLng };
    const b = toLat == null ? null : { lat: toLat, lng: toLng };
    const p1 = a && makePin(a, "P", "Pickup", "#146d3b");
    const p2 = b && makePin(b, "D", "Drop", "#ac2733");
    return () => { p1?.setMap(null); p2?.setMap(null); };
  }, [map, status, fromLat, fromLng, toLat, toLng]);

  useEffect(() => {
    if (!map || status !== "ready") return;
    const previous = previousCamera.current;
    previousCamera.current = { map, focus: customerFocus, toLat, toLng };
    const target = bookingPoint(customerFocus);
    if (target && (previous.focus !== customerFocus || previous.map !== map)) {
      map.setCenter(target);
      map.setZoom(customerFocusZoom(customerFocus.accuracy));
      return;
    }
    // The GPS pickup may arrive after reverse geocoding; don't undo the focus.
    if (target && fromLat === target.lat && fromLng === target.lng &&
        previous.toLat === toLat && previous.toLng === toLng) return;
    const g = window.google.maps;
    const a = fromLat == null ? null : { lat: fromLat, lng: fromLng };
    const b = toLat == null ? null : { lat: toLat, lng: toLng };
    if (a && b && (a.lat !== b.lat || a.lng !== b.lng)) {
      const bounds = new g.LatLngBounds();
      bounds.extend(a);
      bounds.extend(b);
      map.fitBounds(bounds, 48);
    } else if (a || b) {
      map.setCenter(a || b);
      map.setZoom(16);
    }
  }, [map, status, fromLat, fromLng, toLat, toLng, customerFocus]);

  useEffect(() => {
    if (!map || status !== "ready") return;
    const path = route.map(bookingPoint).filter(Boolean);
    if (path.length < 2) return;
    const line = new window.google.maps.Polyline({
      map, path, clickable: false, strokeColor: "#ffc400", strokeWeight: 5, strokeOpacity: 0.9
    });
    return () => line.setMap(null);
  }, [map, status, route]);

  useEffect(() => {
    if (!map || status !== "ready") return;
    const g = window.google.maps;
    const cars = new Map();
    let disposed = false, timer, controller, lastOk = 0;
    const clear = (car) => { window.cancelAnimationFrame(car.frame); car.marker.setMap(null); };
    const renderCars = (rows) => {
      const seen = new Set();
      for (const row of rows) {
        const point = bookingPoint(row);
        if (!row?.id || !point) continue;
        seen.add(row.id);
        let car = cars.get(row.id);
        if (!car) {
          car = { marker: new g.Marker({
            map, position: point, clickable: false, title: String(row.carName || "Nearby car"),
            icon: { url: "/HimRideG_map_car.png", scaledSize: new g.Size(19, 29), anchor: new g.Point(9.5, 14.5) }
          }) };
          cars.set(row.id, car);
        } else {
          const start = car.marker.getPosition().toJSON();
          if (Math.hypot(start.lat - point.lat, start.lng - point.lng) < 0.000035) continue;
          window.cancelAnimationFrame(car.frame);
          const t0 = performance.now();
          const frame = (t) => {
            const p = Math.min(1, (t - t0) / (POLL_MS - 400));
            car.marker.setPosition({ lat: start.lat + (point.lat - start.lat) * p, lng: start.lng + (point.lng - start.lng) * p });
            if (p < 1) car.frame = window.requestAnimationFrame(frame);
          };
          car.frame = window.requestAnimationFrame(frame);
        }
      }
      for (const [id, car] of cars) if (!seen.has(id)) { clear(car); cars.delete(id); }
    };
    const poll = async () => {
      if (disposed) return;
      const center = fromLat != null ? { lat: fromLat, lng: fromLng } : map.getCenter()?.toJSON();
      if (center && !document.hidden) {
        controller = new AbortController();
        try {
          const result = await api.get("/maps/nearby-drivers", { params: { lat: center.lat, lon: center.lng }, signal: controller.signal });
          if (!disposed) {
            const data = result.data?.data || {};
            const rows = Array.isArray(data.drivers) ? data.drivers : [];
            lastOk = Date.now();
            renderCars(rows);
            setCount(Number.isFinite(Number(data.count)) ? Number(data.count) : rows.length);
          }
        } catch {
          if (!disposed && (!lastOk || Date.now() - lastOk > 30000)) { renderCars([]); setCount(null); }
        }
      }
      if (!disposed) timer = window.setTimeout(poll, POLL_MS);
    };
    poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      controller?.abort();
      cars.forEach(clear);
    };
  }, [map, status, fromLat, fromLng]);

  const applyType = (e) => { setType(e.target.value); hrgSetMapType(e.target.value); };
  return (
    <div className="hbrGoogleMap">
      <div ref={host} className="hbrGoogleMapCanvas" role="region" aria-label="Google booking map" />
      {status === "ready" ? (
        <>
          <div className="hbrGoogleMapTools">
            <select value={type} onChange={applyType} aria-label="Map type">
              {HRG_MAP_TYPES.map((id) => <option key={id} value={id}>{({ hybrid: "Satellite", roadmap: "Road", terrain: "Terrain" })[id]}</option>)}
            </select>
            <button type="button" onClick={onMyLocation}>My location</button>
            {gps && <span className="hbrGpsLegend"><i aria-hidden="true" /> {customerLocality || "Your location"}</span>}
            {count != null && <span>{count} nearby {count === 1 ? "car" : "cars"}</span>}
          </div>
          {pickField && (
            <div className="hbrGoogleMapPrompt">
              <span role="status">Tap the map to set {pickField === "pickup" ? "pickup" : "drop"}.</span>
              <button type="button" onClick={onCancel}>Cancel</button>
            </div>
          )}
        </>
      ) : (
        <div className="hbrGoogleMapPrompt" role="status">
          {status === "error" ? <>Google Maps is unavailable. You can still search for locations. <button type="button" onClick={() => { setMap(null); setRetry((n) => n + 1); }}>Retry</button></> : "Loading Google Maps…"}
        </div>
      )}
    </div>
  );
}
