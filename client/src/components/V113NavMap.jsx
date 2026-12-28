import { LOCATION_FOCUS_ZOOM } from "../mapZoom";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import { useMap } from "react-leaflet";
import { hrgGetMapType, hrgSetMapType } from "../v102GoogleBase";

// North-up navigation keeps every Google/Leaflet label upright and the map
// rectangular. The single V104 marker rotates to the GPS travel bearing.
const NAV_ZOOM = LOCATION_FOCUS_ZOOM;
const STYLE_ID = "hrg-v113-nav-style";

const MAP_TYPE_BUTTONS = [
  ["hybrid", "🛰️", "Satellite"],
  ["roadmap", "🗺️", "Road"],
  ["terrain", "⛰️", "Terrain"]
];

function ensureStyle() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .hrg-v113-parent {
      position: relative;
      overflow: hidden !important;
    }
    div.leaflet-container.leaflet-container.hrg-v113-nav {
      transform: none !important;
    }
    div.leaflet-container.hrg-v113-nav .leaflet-control-container {
      display: none !important;
    }
    .hrg-v113-ui {
      position: absolute;
      inset: 0;
      z-index: 1200;
      pointer-events: none;
      font-family: inherit;
    }
    .hrg-v113-types {
      position: absolute;
      top: 58px;
      right: 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      pointer-events: auto;
    }
    .hrg-v113-types button,
    .hrg-v113-navbtn {
      border: 0;
      border-radius: 10px;
      padding: 7px 9px;
      font-size: 11px;
      font-weight: 800;
      line-height: 1.1;
      background: rgba(17, 17, 17, 0.86);
      color: #fff;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
    }
    .hrg-v113-types button.active {
      background: #f5c518;
      color: #111;
    }
    .hrg-v113-navbtn {
      position: absolute;
      right: 10px;
      bottom: 12px;
      pointer-events: auto;
    }
    .hrg-v113-navbtn.on {
      background: #f5c518;
      color: #111;
    }
    .hrg-v113-eta {
      position: absolute;
      left: 10px;
      bottom: 12px;
      max-width: calc(100% - 150px);
      padding: 8px 12px;
      border-radius: 12px;
      background: rgba(17, 17, 17, 0.9);
      color: #fff;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
      pointer-events: none;
    }
    .hrg-v113-eta strong {
      display: block;
      font-size: 15px;
      color: #f5c518;
      font-weight: 900;
    }
    .hrg-v113-eta small {
      display: block;
      font-size: 11px;
      font-weight: 700;
      opacity: 0.9;
    }
  `;
  document.head.appendChild(style);
}

export default function V113NavMap({
  active = false,
  etaTitle = "",
  etaSub = "",
  defaultNav = true,
  overviewPositions = []
}) {
  const map = useMap();
  const [parentEl, setParentEl] = useState(null);
  const [navOn, setNavOn] = useState(Boolean(defaultNav));
  const [mapType, setMapType] = useState(() => hrgGetMapType());
  const saved = useRef(null);
  const overview = useRef(overviewPositions);
  overview.current = overviewPositions;

  const navActive = Boolean(active && navOn);

  useEffect(() => {
    ensureStyle();
    const container = map?.getContainer?.();
    const parent = container?.parentElement || null;
    if (parent) parent.classList.add("hrg-v113-parent");
    setParentEl(parent);
    const onType = (event) => {
      if (event?.detail) setMapType(event.detail);
    };
    window.addEventListener("hrg:maptype", onType);
    return () => {
      window.removeEventListener("hrg:maptype", onType);
    };
  }, [map]);

  /* navigation mode on / off */
  useEffect(() => {
    const container = map?.getContainer?.();
    const parent = container?.parentElement;
    if (!container || !parent) return undefined;

    if (!navActive) {
      return undefined;
    }

    map.__v113NavActive = true;

    saved.current = { dragging: map.dragging?.enabled?.() ?? true };
    container.classList.add("hrg-v113-nav");
    try { map.dragging?.disable?.(); } catch {}

    // Marker animation continues at display frame rate. Camera movement is
    // throttled and only pans when needed, so Google tiles aren't redrawn
    // for every marker frame and scrolling stays responsive.
    let lastCameraAt = 0;
    const followCar = (point, force = false) => {
      if (!point) return;
      const now = performance.now();
      if (!force && now - lastCameraAt < 120) return;
      try {
        const zoom = force ? NAV_ZOOM : map.getZoom();
        const pixel = map.project(point, zoom);
        const center = map.unproject(L.point(pixel.x, pixel.y - map.getSize().y * 0.18), zoom);
        if (!force && map.latLngToContainerPoint(center).distanceTo(map.getSize().divideBy(2)) < 8) return;
        if (map.getZoom() !== zoom) map.setView(center, zoom, { animate: false });
        else map.panTo(center, { animate: false });
        lastCameraAt = now;
      } catch {}
    };

    const layout = () => {
      try { map.invalidateSize({ pan: false, animate: false }); } catch {}
      followCar(map.__hrgCarLatLng, true);
    };
    layout();
    const onMove = (event) => followCar(event?.detail?.latlng);
    container.addEventListener("hrg:car-move", onMove);
    let observer;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(layout);
      observer.observe(parent);
    }
    window.addEventListener("resize", layout);
    return () => {
      container.removeEventListener("hrg:car-move", onMove);
      window.removeEventListener("resize", layout);
      observer?.disconnect();
      container.classList.remove("hrg-v113-nav");
      map.__v113NavActive = false;
      try {
        if (saved.current?.dragging !== false) map.dragging?.enable?.();
        map.invalidateSize({ pan: false, animate: false });
      } catch {}
    };
  }, [map, navActive]);

  useEffect(() => {
    if (!active || navOn) return;
    const points = [...overview.current, map.__hrgCarLatLng].filter(Boolean);
    if (points.length >= 2) {
      try { map.fitBounds(points, { padding: [32, 32], maxZoom: NAV_ZOOM, animate: false }); } catch {}
    }
  }, [map, active, navOn]);

  if (!parentEl) return null;

  return createPortal(
    <div className="hrg-v113-ui">
      <div className="hrg-v113-types">
        {MAP_TYPE_BUTTONS.map(([type, icon, label]) => (
          <button
            key={type}
            type="button"
            className={mapType === type ? "active" : ""}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMapType(type);
              hrgSetMapType(type);
            }}
          >
            <span>{icon}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>

      {active && (etaTitle || etaSub) && (
        <div className="hrg-v113-eta">
          {etaTitle && <strong>{etaTitle}</strong>}
          {etaSub && <small>{etaSub}</small>}
        </div>
      )}

      {active && (
        <button
          type="button"
          className={`hrg-v113-navbtn${navOn ? " on" : ""}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setNavOn((value) => !value);
          }}
        >
          {navOn ? "🗺️ Poora route" : "🧭 Navigation"}
        </button>
      )}
    </div>,
    parentEl
  );
}
