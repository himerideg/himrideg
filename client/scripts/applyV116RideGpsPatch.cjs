// Keep new ride GPS/active selection changes AFTER the repository's older
// generated parity patches. Their historical patch anchors remain unchanged.
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..", "src", "pages");
const marker = "V116_TRUSTED_ACTIVE_RIDE_GPS";
function patch(file, transform) {
  const target = path.join(root, file);
  let source = fs.readFileSync(target, "utf8");
  if (source.includes(marker)) return;
  const replace = (before, after) => {
    if (!source.includes(before)) throw new Error("V116 anchor missing in " + file + ": " + before.slice(0, 90));
    source = source.replace(before, after);
  };
  transform(replace);
  fs.writeFileSync(target, "/* " + marker + " */\n" + source);
}
patch("DriverDashboard.jsx", (replace) => {
  replace("  const requestRides =\n", `  const liveAssignedRide = displayBookings.find((ride) =>
    ACTIVE_RIDE_STATUSES.includes(String(ride?.status || "").toLowerCase()) &&
      String(ride?.status || "").toLowerCase() !== "payment_pending" &&
      getAssignedDriverId(ride) === currentUserId
  ) || null;

  useEffect(() => {
    if (liveAssignedRide && activeTab === "requests") setActiveTab("dashboard");
  }, [liveAssignedRide, activeTab]);

  const requestRides =
`);
  replace('        if (!selectedRideId) {\n          return null;\n        }',
    '        if (liveAssignedRide) return liveAssignedRide;\n        if (!selectedRideId) {\n          return null;\n        }');
  replace('        requestRides,\n        selectedRideId\n      ]',
    '        requestRides,\n        selectedRideId,\n        liveAssignedRide\n      ]');
  replace('  const tabRides =\n    useMemo(() => {',
    '  const tabRides =\n    useMemo(() => {\n      if (liveAssignedRide && ["dashboard", "requests", "active"].includes(activeTab)) return [liveAssignedRide];');
  replace('      activeTab,\n      historyFilter,\n      displayBookings\n    ]);',
    '      activeTab,\n      historyFilter,\n      displayBookings,\n      liveAssignedRide\n    ]);');
  replace('<DriverRideMap ride={selectedRide}/>', '<DriverRideMap ride={selectedRide} assignedToMe={selectedAssignedToMe}/>');
  replace('rideStatus={locationTrackingRide.status}', 'rideStatus={locationTrackingRide.status}\n            reportedLocation={locationTrackingRide.driverLocation}');
  replace('className={activeTab === "requests" ? "active" : ""} type="button" onClick={() => setActiveTab("requests")}>Requests</button>',
    'className={activeTab === "requests" ? "active" : ""} type="button" disabled={Boolean(liveAssignedRide)} onClick={() => setActiveTab("requests")}>Requests</button>');
  replace('aria-label="Ride notifications" onClick={() => setActiveTab("requests")}>🔔{pendingRides > 0 && <b>{pendingRides}</b>}',
    'aria-label="Ride notifications" disabled={Boolean(liveAssignedRide)} onClick={() => setActiveTab("requests")}>🔔{!liveAssignedRide && pendingRides > 0 && <b>{pendingRides}</b>}');
  replace('className={activeTab === value ? "active" : ""} onClick={() => setActiveTab(value)}>{label}</button>)}',
    'className={activeTab === value ? "active" : ""} disabled={value === "requests" && Boolean(liveAssignedRide)} onClick={() => setActiveTab(value)}>{label}</button>)}');
  replace('className={activeTab === "requests" && !profileOpen ? "active" : ""} onClick={() => { setProfileOpen(false); setActiveTab("requests"); }}>',
    'className={activeTab === "requests" && !profileOpen ? "active" : ""} disabled={Boolean(liveAssignedRide)} onClick={() => { setProfileOpen(false); setActiveTab("requests"); }}>');
  replace('<small>Requests</small>{pendingRides > 0 ?', '<small>Requests</small>{!liveAssignedRide && pendingRides > 0 ?');
});
patch("CustomerDashboard.jsx", (replace) => {
  replace('import React, {', 'import { useAssignedRideFix } from "../hooks/useRideGps";\nimport { normalizeRideFix } from "../rideLiveLocation";\nimport React, {');
  replace(`  const driverLocation =
    activeRide?.driverLocation ||
    activeRide?.currentDriverLocation ||
    driver?.currentLocation ||
    null;`,
    `  const reportedDriverLocation =
    [activeRide?.driverLocation, activeRide?.currentDriverLocation, driver?.currentLocation]
      .find((location) => normalizeRideFix(location)) || null;
  const driverLocation = useAssignedRideFix(
    idOf(activeRide), reportedDriverLocation, Boolean(activeRide)
  );`);
});
console.log("HimRideG V116 trusted active ride GPS and request visibility applied");
