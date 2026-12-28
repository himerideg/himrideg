const fs=require("node:fs");const path=require("node:path");
const root=path.join(__dirname,"..","src");const marker="V117_RIDE_WORKFLOW";
const rules={
  "pages/CustomerDashboard.jsx": [
    [
      "import PaymentModal from \"../components/paymentmodal\";",
      "import RideSettlementModal from \"../components/RideSettlementModal\";\nimport AssignedVehiclePhoto from \"../components/AssignedVehiclePhoto\";\nimport { isUpcomingScheduled,customerReleased,directPending,cashReported,onRoad,canOpenSettlement,scheduleLabel,scheduleReminderLabel } from \"../rideWorkflow\";"
    ],
    [
      "const canCustomerPayRide = (ride, paidBookingIds = new Set()) => {\n  const status = String(ride?.status || \"\").toLowerCase();\n  return Boolean(\n    ride &&\n      isFinalFareLocked(ride) &&\n      (\n        hasActiveAdvanceRequest(ride) ||\n        status === \"payment_pending\" ||\n        (status === \"completed\" && !isRidePaid(ride, paidBookingIds))\n      )\n  );\n};\n",
      "const canCustomerPayRide = (ride, paidBookingIds = new Set()) => Boolean(\n  ride && !isRidePaid(ride,paidBookingIds) && (canOpenSettlement(ride)||directPending(ride)||cashReported(ride))\n);\nconst canAutoOpenPayment = (ride, paidBookingIds) => canCustomerPayRide(ride,paidBookingIds)\n  && !customerReleased(ride) && !directPending(ride) && !cashReported(ride);\n"
    ],
    [
      "  const payLaterIdsRef = useRef(new Set());",
      "  const payLaterIdsRef = useRef(new Set());\n  const releasedRideIdsRef=useRef(new Set());\n  const [workflowNotice,setWorkflowNotice]=useState(\"\");\n  const [workflowNow,setWorkflowNow]=useState(Date.now);\n  useEffect(()=>{const timer=window.setInterval(()=>setWorkflowNow(Date.now()),15000);return()=>window.clearInterval(timer)},[]);\n  const [otpDismissed,setOtpDismissed]=useState(false);"
    ],
    [
      "  const activeRide = useMemo(\n    () => localBookings.find((ride) => ACTIVE_STATUSES.includes(ride.status)) || null,\n    [localBookings]\n  );\n\n  const completedRides = useMemo(\n    () => localBookings.filter((ride) => ride.status === \"completed\"),\n    [localBookings]\n  );\n\n  const scheduledRides = useMemo(\n    () =>\n      localBookings.filter(\n        (ride) =>\n          ![\"completed\", \"cancelled\"].includes(ride.status) &&\n          dateOf(ride).getTime() > Date.now() + 5 * 60 * 1000\n      ),\n    [localBookings]\n  );\n\n  const activeRides = useMemo(\n    () => localBookings.filter((ride) => ACTIVE_STATUSES.includes(ride.status)),\n    [localBookings]\n  );\n\n",
      "  const selectableActive = (ride) => ACTIVE_STATUSES.includes(ride.status)\n    && !isUpcomingScheduled(ride,workflowNow) && !customerReleased(ride)\n    && !releasedRideIdsRef.current.has(idOf(ride));\n  const activeRide = useMemo(()=>localBookings.find(selectableActive)||null,[localBookings,workflowNow]);\n  const completedRides = useMemo(()=>localBookings.filter(ride=>[\"completed\",\"cancelled\",\"expired\"].includes(ride.status)||customerReleased(ride)||releasedRideIdsRef.current.has(idOf(ride))),[localBookings]);\n  const scheduledRides = useMemo(()=>localBookings.filter(ride=>isUpcomingScheduled(ride,workflowNow)).sort((a,b)=>dateOf(a)-dateOf(b)),[localBookings,workflowNow]);\n  const activeRides = useMemo(()=>localBookings.filter(selectableActive),[localBookings,workflowNow]);\n\n"
    ],
    [
      "  const canCancel =\n    activeRide &&\n    ![\"started\", \"completed\", \"cancelled\"].includes(activeRide.status);",
      "  const canCancel = activeRide && [\"pending\",\"searching\",\"searching_driver\",\"driver_assigned\",\"accepted\",\"fare_offered\",\"negotiating\",\"fare_accepted\",\"driver_arriving\",\"driver_arrived\",\"arrived\"].includes(activeRide.status);\n  const otpAvailable=Boolean(rideOtpPopup && rideOtpPopup.bookingId===idOf(activeRide) &&\n    [\"driver_arrived\",\"arrived\"].includes(activeRide?.status) && !activeRide?.startOtpVerified &&\n    !activeRide?.rideStartOtp?.verified && !activeRide?.otpVerified &&\n    Date.parse(rideOtpPopup.expiresAt)>workflowNow);\n  const activeTitle=activeRide?.status===\"driver_arriving\"?`${driverName} is on the way to pick you up`:\n    [\"driver_arrived\",\"arrived\"].includes(activeRide?.status)?`${driverName} has arrived`:\n      activeRide?.status===\"started\"?`On your way with ${driverName}`:statusText(activeRide?.status);"
    ],
    [
      "        expiresAt: payload?.data?.expiresAt || payload?.expiresAt || null\n      });",
      "        expiresAt: payload?.data?.expiresAt || payload?.expiresAt || new Date(Date.now()+600000).toISOString()\n      });\n      setOtpDismissed(false);"
    ],
    [
      "      if (!canCustomerPayRide(mergedRide, paidBookingIds)) {\n        return;\n      }",
      "      if (!canAutoOpenPayment(mergedRide, paidBookingIds)||releasedRideIdsRef.current.has(bid)||payLaterIdsRef.current.has(bid)) {\n        return;\n      }"
    ],
    [
      "      if (canCustomerPayRide(mergedRide, paidBookingIds)) {\n        setPaymentBooking(mergedRide);\n        setShowPaymentModal(true);\n      }",
      "      if (canAutoOpenPayment(mergedRide, paidBookingIds)&&!releasedRideIdsRef.current.has(bid)&&!payLaterIdsRef.current.has(bid)) {\n        setPaymentBooking(mergedRide);\n        setShowPaymentModal(true);\n      }"
    ],
    [
      "    const handlePaidAwaitingDriver = (data = {}) => {\n      const bid = String(data?.bookingId || \"\");\n      if (!bid) return;\n      playHimRideGEventSound(\"online_payment_success\").catch(() => {});\n      setLocalBookings((prev) =>\n        prev.map((ride) =>\n          idOf(ride) === bid\n            ? { ...ride, ...data, status: \"completed\", paymentStatus: \"paid\", paymentMethod: \"online\" }\n            : ride\n        )\n      );\n      setPaymentBooking((current) =>\n        current && idOf(current) === bid\n          ? { ...current, ...data, status: \"completed\", paymentStatus: \"paid\", paymentMethod: \"online\" }\n          : current\n      );\n      setShowPaymentModal(true);\n    };\n\n",
      "    const handlePaidAwaitingDriver = () => {\n      // Await canonical receipt state; a payment intent/pre-confirm isn't Paid.\n      loadBookings?.();\n    };\n\n"
    ],
    [
      "      const bid = String(data?.bookingId || \"\");\n      if (!bid) return;\n\n      /*\n      | Cash confirmation compatibility",
      "      const bid = String(data?.bookingId || \"\");\n      if (!bid) return;\n      if(String(data?.paymentStatus||data?.payment?.status||data?.booking?.paymentStatus||\"\").toLowerCase()!==\"paid\"){\n        loadBookings?.();return;\n      }\n\n      /*\n      | Cash confirmation compatibility"
    ],
    [
      "      canCustomerPayRide(ride, paidBookingIds) &&\n      // ADD-ONLY V91: pay-later ride auto-popup nahi kholti",
      "      canAutoOpenPayment(ride, paidBookingIds) &&\n      !releasedRideIdsRef.current.has(idOf(ride)) &&\n      // ADD-ONLY V91: pay-later ride auto-popup nahi kholti"
    ],
    [
      "    if (!paymentFlowRide) {\n      const currentStatus = String(paymentBooking?.status || \"\").toLowerCase();\n      if (showPaymentModal && currentStatus === \"completed\") {\n        setShowPaymentModal(false);\n        setPaymentBooking(null);\n      }\n      return;\n    }",
      "    if (!paymentFlowRide) return; // a manually reopened pending receipt stays visible\n    if (showPaymentModal && idOf(paymentBooking)!==idOf(paymentFlowRide)) return;"
    ],
    [
      "      setPaymentBooking(ride);\n      setShowPaymentModal(true);\n    },\n    [paidBookingIds]",
      "      setPaymentBooking(ride);\n      setShowPaymentModal(true);\n    },\n    [paidBookingIds]"
    ],
    [
      "      <main className=\"cvMain\">",
      "      <main className={`cvMain ${onRoad(activeRide)&&customerPage===\"dashboard\"?\"hrgV117CustomerActive\":\"\"}`}>\n        {workflowNotice&&<p role=\"status\" className=\"hrgV117Notice\">{workflowNotice}</p>}"
    ],
    [
      "              <h2>Your Active Ride</h2>",
      "              <h2>{onRoad(activeRide)?activeTitle:\"Your Active Ride\"}</h2>"
    ],
    [
      "                      {[\"driver_arriving\", \"driver_arrived\", \"arrived\", \"started\", \"ongoing\", \"in_progress\"].includes(\n                        String(activeRide?.status || \"\").toLowerCase()\n                      )\n                        ? vehicleNumber\n                        : \"Number: driver pickup ke liye chalega tab dikhega\"}",
      "                      {onRoad(activeRide) ? vehicleNumber : \"Vehicle number appears after fare acceptance\"}"
    ],
    [
      "                    <p>{vehicleName}</p>",
      "                    <p>{vehicleName}</p>\n                    {onRoad(activeRide)&&<AssignedVehiclePhoto bookingId={idOf(activeRide)} plate={vehicleNumber}/>}"
    ],
    [
      "                  {canCancel && (\n                    <button className=\"danger\" onClick={cancelActiveRide}>",
      "                  {[\"driver_arrived\",\"arrived\"].includes(activeRide.status)&&<button type=\"button\" disabled={!otpAvailable} onClick={()=>setOtpDismissed(false)}>{otpAvailable?\"Show ride OTP\":\"Waiting for driver to generate OTP\"}</button>}\n                  {canCancel && (\n                    <button className=\"danger\" onClick={cancelActiveRide}>"
    ],
    [
      "              <h2>Live Route</h2>",
      "              <h2>{onRoad(activeRide)?activeTitle:\"Live Route\"}</h2>"
    ],
    [
      "                  ? waitingForDriverGps\n                    ? `${statusText(activeRide.status)} • GPS connecting`\n                    : `${statusText(activeRide.status)}${",
      "                  ? waitingForDriverGps\n                    ? `${activeTitle} • GPS connecting`\n                    : `${activeTitle}${"
    ],
    [
      "                    {tab[0].toUpperCase() + tab.slice(1)}",
      "                    {tab===\"scheduled\"?\"Upcoming Scheduled\":tab[0].toUpperCase()+tab.slice(1)}"
    ],
    [
      "                  <span className={`cvRideStatus ${ride.status}`}>\n                    {statusText(ride.status)}\n                  </span>",
      "                  <span className={`cvRideStatus ${ride.status}`}>\n                    {cashReported(ride)?\"Cash reported · receipt pending\":directPending(ride)?\"Online · receipt pending\":statusText(ride.status)}\n                  </span>\n                  {isUpcomingScheduled(ride,workflowNow)&&<div className=\"hrgV117ScheduleNotice\"><strong>{scheduleLabel(ride)}</strong><small>{scheduleReminderLabel(ride,workflowNow)}</small><button type=\"button\" onClick={async()=>{if(!window.confirm(\"Cancel this scheduled ride?\"))return;try{await api.patch(`/rides/${idOf(ride)}/cancel`,{reason:\"Customer cancelled scheduled ride\",cancellationCharge:0});await loadBookings?.()}catch(e){window.alert(e?.response?.data?.message||e.message)}}}>Cancel scheduled ride</button></div>}"
    ],
    [
      "      {rideOtpPopup && (",
      "      {otpAvailable && !otpDismissed && ("
    ],
    [
      "              OTP verify hote hi ye popup automatically close ho jayega.\n            </small>",
      "              OTP closes automatically after verification.\n            </small>\n            <button type=\"button\" onClick={()=>setOtpDismissed(true)} className=\"hrgV117OtpClose\">Close · reopen from active ride</button>"
    ],
    [
      "      {showPaymentModal && paymentBooking && (\n        <PaymentModal\n          booking={paymentBooking}\n          onSuccess={handlePaymentSuccess}\n          onBookingUpdate={handlePaymentBookingUpdate}\n          onPayLater={async () => {\n            // ADD-ONLY V91: customer independent — driver par depend nahi\n            const bid = idOf(paymentBooking);\n            if (!bid) return;\n            payLaterIdsRef.current.add(bid);\n            setLocalBookings((previous) =>\n              previous.map((ride) =>\n                idOf(ride) === bid\n                  ? { ...ride, customerPayLaterAt: new Date().toISOString() }\n                  : ride\n              )\n            );\n            setShowPaymentModal(false);\n            setPaymentBooking(null);\n            try {\n              await api.post(\"/payments/customer-pay-later\", { bookingId: bid });\n            } catch {}\n          }}\n          onClose={() => {\n            // ADD-ONLY V91: pay-later chuni ride ka popup band ho sakta hai\n            if (payLaterIdsRef.current.has(idOf(paymentBooking))) {\n              setShowPaymentModal(false);\n              setPaymentBooking(null);\n              return;\n            }\n            if (canCustomerPayRide(paymentBooking, paidBookingIds)) return;\n            setShowPaymentModal(false);\n            setPaymentBooking(null);\n          }}\n        />\n      )}\n\n",
      "      {showPaymentModal && paymentBooking && (\n        <RideSettlementModal booking={paymentBooking} onBookingUpdate={handlePaymentBookingUpdate}\n          onReleased={(bid,message)=>{releasedRideIdsRef.current.add(bid);payLaterIdsRef.current.add(bid);setWorkflowNotice(message);setShowPaymentModal(false);setPaymentBooking(null);setCustomerPage(\"dashboard\");loadBookings?.();}}\n          onClose={()=>{payLaterIdsRef.current.add(idOf(paymentBooking));setShowPaymentModal(false);setPaymentBooking(null);}}\n          onPayLater={async()=>{const bid=idOf(paymentBooking);if(!bid)return;try{const {data}=await api.post(\"/payments/customer-pay-later\",{bookingId:bid});if(!data?.success)throw new Error(data?.message||\"Pay later not saved\");releasedRideIdsRef.current.add(bid);payLaterIdsRef.current.add(bid);setLocalBookings(previous=>previous.map(ride=>idOf(ride)===bid?{...ride,...data.data?.booking,customerPayLaterAt:data.data?.customerPayLaterAt||new Date().toISOString()}:ride));setShowPaymentModal(false);setPaymentBooking(null);loadBookings?.();}catch(e){window.alert(e?.response?.data?.message||e.message)}}}\n        />\n      )}\n\n"
    ],
    [
      "              💬 Counter Offer",
      "              💬 Your Offer"
    ],
    [
      "placeholder=\"One-time counter fare (₹)\"",
      "placeholder=\"Your offer (₹)\" inputMode=\"numeric\""
    ],
    [
      "Send Counter ₹{counterInput || \"?\"}",
      "Send Your Offer ₹{counterInput || \"?\"}"
    ],
    [
      "💳 Pay ₹{money(lockedFareOf(ride))}",
      "{directPending(ride)||cashReported(ride)?\"View payment status\":`Pay ₹${money(lockedFareOf(ride))}`}"
    ],
    [
      "                  activeRide?.pickup?.coordinates ||\n                  activeRide?.pickupCoordinates ||\n                  mapData?.pickup ||\n                  null",
      "                  activeRide ? activeRide?.pickup?.coordinates || activeRide?.pickupCoordinates || null : mapData?.pickup || null"
    ],
    [
      "                  activeRide?.dropoff?.coordinates ||\n                  activeRide?.drop?.coordinates ||\n                  activeRide?.dropCoordinates ||\n                  mapData?.drop ||\n                  null",
      "                  activeRide ? activeRide?.dropoff?.coordinates || activeRide?.drop?.coordinates || activeRide?.dropCoordinates || null : mapData?.drop || null"
    ],
    [
      "  const activeTitle=activeRide?.status===\"driver_arriving\"?",
      "  useEffect(()=>{\n    const onCashReported=(e)=>{const bid=String(e?.bookingId||\"\");if(!bid||e.rideReleased!==true)return;releasedRideIdsRef.current.add(bid);payLaterIdsRef.current.add(bid);setLocalBookings(old=>old.map(r=>idOf(r)===bid?{...r,...e}:r));setPaymentBooking(old=>idOf(old)===bid?null:old);if(idOf(paymentBooking)===bid)setShowPaymentModal(false);loadBookings?.();};\n    socket.on(\"payment:cash-reported\",onCashReported);return()=>socket.off(\"payment:cash-reported\",onCashReported);\n  },[paymentBooking,loadBookings]);\n  const activeTitle=activeRide?.status===\"driver_arriving\"?"
    ],
    [
      "            <button onClick={loadBookings}>↻ Refresh</button>\n          </header>",
      "            <div className=\"hrgV117RidesActions\"><button type=\"button\" onClick={()=>{setBooking(current=>({...current,bookingMode:\"schedule\",travelDate:\"\",customerPhone:current.customerPhone||user?.phone||\"\"}));setBookOpen(true);}}>Book Scheduled Ride</button><button onClick={loadBookings}>↻ Refresh</button></div>\n          </header>"
    ],
    [
      "{dateOf(ride).toLocaleString(\"en-IN\", {\n                        dateStyle: \"medium\",\n                        timeStyle: \"short\",\n                      })}",
      "{isUpcomingScheduled(ride,workflowNow)?scheduleLabel(ride):dateOf(ride).toLocaleString(\"en-IN\",{timeZone:\"Asia/Kolkata\",dateStyle:\"medium\",timeStyle:\"short\"})}"
    ],
    [
      "    if (!paymentFlowRide) return; // a manually reopened pending receipt stays visible",
      "    if (!paymentFlowRide) return; // a manually reopened pending receipt stays visible"
    ],
    [
      "scheduleLabel,scheduleReminderLabel } from \"../rideWorkflow\";",
      "scheduleLabel,scheduleReminderLabel,lockedFare as v117LockedFare } from \"../rideWorkflow\";"
    ],
    [
      "const lockedFareOf = (ride) =>\n  Number(\n    ride?.finalFare ??\n      ride?.fare?.finalFare ??\n      0\n  ) || 0;",
      "const lockedFareOf = v117LockedFare;"
    ],
    [
      "const fareOf = (ride) =>\n  Number(\n    ride?.finalFare ??\n      ride?.fare?.finalFare ??\n      ride?.driverOfferedFare ??\n      0\n  ) || 0;",
      "const fareOf = (ride) => v117LockedFare(ride)||\n  (ride?.fareStatus!==\"fare_accepted\"?Math.max(0,Number(ride?.driverOfferedFare||0)):0);"
    ]
  ],
  "pages/DriverDashboard.jsx": [
    [
      "import DriverRideMap from \"../DriverRideMap\";",
      "import DriverRideMap from \"../DriverRideMap\";\nimport DriverDirectPaymentQueue from \"../components/DriverDirectPaymentQueue\";\nimport { isUpcomingScheduled,isReservedScheduled,driverReleased,directPending,cashReported,onRoad,scheduleLabel,scheduleReminderLabel } from \"../rideWorkflow\";"
    ],
    [
      "  if (ride?.driverReleasedUnpaidAt) {",
      "  if (driverReleased(ride) || directPending(ride) || isUpcomingScheduled(ride)) {"
    ],
    [
      "function canConfirmCashForRide(ride) {",
      "function canConfirmCashForRide(ride) {\n  if(directPending(ride)||isRidePaymentPaid(ride))return false;\n  if(cashReported(ride)&&String(ride?.status)===\"completed\")return true;"
    ],
    [
      "  const liveAssignedRide = displayBookings.find((ride) =>\n    ACTIVE_RIDE_STATUSES.includes(String(ride?.status || \"\").toLowerCase()) &&\n      String(ride?.status || \"\").toLowerCase() !== \"payment_pending\" &&\n      getAssignedDriverId(ride) === currentUserId\n  ) || null;",
      "  const [workflowNow,setWorkflowNow]=useState(Date.now);\n  useEffect(()=>{const timer=window.setInterval(()=>setWorkflowNow(Date.now()),15000);return()=>window.clearInterval(timer)},[]);\n  const reservedScheduled=displayBookings.find(ride=>getAssignedDriverId(ride)===currentUserId&&isReservedScheduled(ride,workflowNow))||null;\n  const liveAssignedRide=displayBookings.find(ride=>ACTIVE_RIDE_STATUSES.includes(String(ride?.status||\"\").toLowerCase())&&ride.status!==\"payment_pending\"&&!isUpcomingScheduled(ride,workflowNow)&&!driverReleased(ride)&&getAssignedDriverId(ride)===currentUserId)||null;\n  const [otpGeneratedRideIds,setOtpGeneratedRideIds]=useState(()=>new Set());\n  useEffect(()=>{\n    const handle=(event)=>{const bid=String(event?.bookingId||\"\");if(!bid)return;setLocalBookings(old=>old.map(r=>getId(r)===bid?{...r,...event}:r));setDriverPaymentModalRide(old=>getId(old)===bid?null:old);loadBookings?.();};\n    socket.on(\"payment:cash-reported\",handle);return()=>socket.off(\"payment:cash-reported\",handle);\n  },[loadBookings]);"
    ],
    [
      "              \"completed\",\n              \"cancelled\",\n              \"expired\"\n            ].includes(\n              ride.status\n            )\n        ),\n      [displayBookings]\n    );\n\n  /*\n  |--------------------------------------------------------------------------\n  | Explicit Ride Selection",
      "              \"completed\",\n              \"cancelled\",\n              \"expired\",\n              \"payment_pending\"\n            ].includes(ride.status) && !driverReleased(ride)\n        ),\n      [displayBookings]\n    );\n\n  /*\n  |--------------------------------------------------------------------------\n  | Explicit Ride Selection"
    ],
    [
      "      if (activeTab === \"scheduled\") {\n        const now = Date.now();\n\n        return displayBookings.filter(\n          (ride) => {\n            const bookingMode = String(\n              ride?.bookingMode ||\n                \"\"\n            )\n              .trim()\n              .toLowerCase();\n\n            const travelTime = new Date(\n              ride?.travelDate ||\n                ride?.scheduledAt ||\n                0\n            ).getTime();\n\n            const terminal = [\n              \"completed\",\n              \"cancelled\",\n              \"expired\"\n            ].includes(\n              String(\n                ride?.status ||\n                  \"\"\n              ).toLowerCase()\n            );\n\n            return (\n              bookingMode ===\n                \"schedule\" &&\n              Number.isFinite(\n                travelTime\n              ) &&\n              travelTime > now &&\n              !terminal\n            );\n          }\n        );\n      }\n\n",
      "      if (activeTab === \"scheduled\") return displayBookings.filter(ride=>isUpcomingScheduled(ride,workflowNow)).sort((a,b)=>new Date(a.travelDate)-new Date(b.travelDate));\n\n"
    ],
    [
      "            ACTIVE_RIDE_STATUSES.includes(\n              ride.status\n            )\n        );",
      "            ACTIVE_RIDE_STATUSES.includes(ride.status)&&!isUpcomingScheduled(ride,workflowNow)&&!driverReleased(ride)\n        );"
    ],
    [
      "      displayBookings,\n      liveAssignedRide\n    ]);",
      "      displayBookings,\n      liveAssignedRide,\n      workflowNow\n    ]);"
    ],
    [
      "  const blockingCurrentRide =\n    displayBookings.find(\n      (ride) =>\n        ACTIVE_RIDE_STATUSES.includes(",
      "  const blockingCurrentRide =\n    displayBookings.find(\n      (ride) =>\n        !isUpcomingScheduled(ride,workflowNow)&&!driverReleased(ride)&&\n        ACTIVE_RIDE_STATUSES.includes("
    ],
    [
      "    if (!blockingCurrentRideId) {\n      return;\n    }",
      "    if (!blockingCurrentRideId || blockingCurrentRide?.status===\"payment_pending\") {\n      return;\n    }"
    ],
    [
      "  }, [blockingCurrentRideId, selectedRideId]);",
      "  }, [blockingCurrentRideId, selectedRideId,blockingCurrentRide?.status]);"
    ],
    [
      "  const selectedRideActionsEnabled =\n    canUseDriverRideActions(selectedRide);",
      "  const selectedRideActionsEnabled = canUseDriverRideActions(selectedRide) && !isUpcomingScheduled(selectedRide,workflowNow);\n  const mapFirstDriver=Boolean(selectedAssignedToMe&&onRoad(selectedRide)&&!isUpcomingScheduled(selectedRide,workflowNow));\n  const activeDriverTitle=selectedRide?.status===\"driver_arriving\"?`Going to pick up ${getCustomerName(selectedRide)}`:\n    selectedRide?.status===\"driver_arrived\"?`Arrived for ${getCustomerName(selectedRide)}`:\n    selectedRide?.status===\"started\"?`Ride in progress · ${getCustomerName(selectedRide)}`:`Pickup ${getCustomerName(selectedRide)}`;\n  const generatedOtp=Boolean(otpGeneratedRideIds.has(selectedRideIdValue)||selectedRide?.rideStartOtp?.expiresAt||selectedRide?.otpExpiresAt||selectedRide?.rideStartOtpGeneratedAt);"
    ],
    [
      "      !selectedPreviewLocked &&\n      (\n        !selectedAssignedDriverId",
      "      !selectedPreviewLocked &&\n      (!reservedScheduled||isUpcomingScheduled(selectedRide,workflowNow)) &&\n      (\n        !selectedAssignedDriverId"
    ],
    [
      "  const acceptRide =\n    async (ride) => {",
      "  const acceptRide =\n    async (ride) => {\n      if(reservedScheduled&&!isUpcomingScheduled(ride,workflowNow)){showNotice(\"error\",\"Your upcoming scheduled pickup reserves this hour. Ride Now is unavailable.\");return;}"
    ],
    [
      "        setOtpRide(\n          updatedRide || ride\n        );",
      "        setOtpGeneratedRideIds(old=>new Set([...old,bookingId]));\n        setOtpRide(updatedRide || ride);"
    ],
    [
      "            <section className=\"driverCustomerGrid\">",
      "            {reservedScheduled&&!mapFirstDriver&&<p className=\"hrgV117ScheduleNotice\">Scheduled pickup within one hour · {scheduleLabel(reservedScheduled)}. Ride Now requests unavailable.</p>}\n            <section className=\"driverCustomerGrid\">"
    ],
    [
      "<main className=\"driverDashboardContent driverCustomerStylePage\">",
      "<main className={`driverDashboardContent driverCustomerStylePage ${mapFirstDriver&&activeTab===\"dashboard\"?\"hrgV117DriverActive\":\"\"}`}>"
    ],
    [
      "<h2>{selectedRide ? \"Pickup to Destination\" : latestWaitingPaymentRide ? (isCashSelectedForRide(latestWaitingPaymentRide) ? \"Cash Payment Selected\" : \"Waiting for Payment\") : \"Route Map\"}</h2>",
      "<h2>{mapFirstDriver?activeDriverTitle:selectedRide?\"Pickup to Destination\":latestWaitingPaymentRide?\"Waiting for Payment\":\"Route Map\"}</h2>"
    ],
    [
      "                  {selectedRide && <span>{getDriverRideStatusLabel(selectedRide)}</span>}",
      "                  {mapFirstDriver&&[\"driver_arriving\",\"driver_arrived\",\"started\"].includes(selectedRide.status)&&getCustomerPhone(selectedRide)!==\"Not available\"?<a className=\"hrgV117Call\" href={`tel:${getCustomerPhone(selectedRide)}`}>Call Customer</a>:selectedRide&&<span>{getDriverRideStatusLabel(selectedRide)}</span>}"
    ],
    [
      "                    {selectedFareLocked && selectedAdvancePending && (",
      "                    {false && selectedFareLocked && selectedAdvancePending && ("
    ],
    [
      "selectedRide.status === \"fare_accepted\" && !v113StepDone(selectedRide, \"arriving\")",
      "selectedRide.status === \"fare_accepted\" && !isUpcomingScheduled(selectedRide,workflowNow)"
    ],
    [
      "selectedRide.status === \"driver_arriving\" && !v113StepDone(selectedRide, \"arrived\")",
      "selectedRide.status === \"driver_arriving\""
    ],
    [
      "                    {selectedRide.status === \"driver_arrived\" && (\n                      <>\n                        <button",
      "                    {selectedRide.status === \"driver_arrived\" && (\n                      <>\n                        {!generatedOtp&&<button"
    ],
    [
      "                          🔐 Generate OTP (Customer Saamne Ho)\n                        </button>\n                        <button",
      "                          Generate OTP (customer present)\n                        </button>}\n                        {generatedOtp&&<button"
    ],
    [
      "                          ✅ Enter Customer OTP\n                        </button>\n                      </>",
      "                          Enter Customer OTP\n                        </button>}\n                      </>"
    ],
    [
      "                    {[\"fare_accepted\", \"driver_arriving\", \"driver_arrived\", \"arrived\", \"started\"].includes(",
      "                    {false && [\"fare_accepted\", \"driver_arriving\", \"driver_arrived\", \"arrived\", \"started\"].includes("
    ],
    [
      "                    {selectedRide.status === \"started\" && (",
      "                    {selectedFareLocked&&[\"fare_accepted\",\"driver_arriving\",\"driver_arrived\"].includes(selectedRide.status)&&<button type=\"button\" className=\"danger\" disabled={Boolean(loadingAction)} onClick={async()=>{if(!window.confirm(\"Cancel this ride?\"))return;await performRideAction({ride:selectedRide,actionName:\"cancel\",request:bid=>api.patch(`/rides/${bid}/cancel`,{reason:\"Driver cancelled\",cancellationCharge:0}),successMessage:\"Ride cancelled\"});}}>Cancel Ride</button>}\n                    {selectedRide.status === \"started\" && ("
    ],
    [
      "        {driverPaymentModalRide && (",
      "        <DriverDirectPaymentQueue rides={displayBookings} driverId={currentUserId} activeRideId={getId(liveAssignedRide)} onReceipt={loadBookings}/>\n        {driverPaymentModalRide && !directPending(driverPaymentModalRide) && !driverReleased(driverPaymentModalRide) && ("
    ],
    [
      "                        [\"completed\", \"payment\"].includes(activeTab)\n                      ) {",
      "                        [\"completed\", \"payment\",\"history\"].includes(activeTab)\n                      ) {"
    ],
    [
      "[[\"requests\",\"New Requests\"],[\"scheduled\",\"Scheduled\"],[\"active\",\"Active\"],[\"payment\",\"Waiting Payment\"],[\"completed\",\"Completed\"]]",
      "[[\"requests\",\"New Requests\"],[\"scheduled\",\"Upcoming Scheduled\"],[\"active\",\"Active\"],[\"payment\",\"Waiting Payment\"],[\"completed\",\"Completed\"]]"
    ],
    [
      "                    <button\n                      type=\"button\"\n                    >\n                      {",
      "                    {isUpcomingScheduled(ride,workflowNow)&&<div className=\"hrgV117ScheduleNotice\"><strong>{scheduleLabel(ride)}</strong><small>{scheduleReminderLabel(ride,workflowNow)}</small></div>}\n                    {cashReported(ride)&&<small>Cash reported · Receipt pending</small>}\n                    <button\n                      type=\"button\"\n                    >\n                      {"
    ],
    [
      "                      {canConfirmCashForRide(latestWaitingPaymentRide) ? (",
      "                      {canConfirmCashForRide(latestWaitingPaymentRide) ? ("
    ],
    [
      "                Cancel\n              </button>\n              <button\n                type=\"button\"\n                className=\"driverOtpVerify\"",
      "                Close\n              </button>\n              <button\n                type=\"button\"\n                className=\"driverOtpVerify\""
    ],
    [
      "    const handlePaymentCompleted = (payload = {}) => {\n      const paidPayload",
      "    const handlePaymentCompleted = (payload = {}) => {\n      if(String(payload?.paymentStatus||payload?.payment?.status||payload?.booking?.paymentStatus||\"\").toLowerCase()!==\"paid\"){loadBookings?.();return;}\n      const paidPayload"
    ],
    [
      "        const previewOnly =\n          Boolean(",
      "        const assignedActive=localBookings.find(r=>ACTIVE_RIDE_STATUSES.includes(String(r.status))&&!isUpcomingScheduled(r)&&!driverReleased(r)&&getAssignedDriverId(r)===currentUserId);\n        if(assignedActive&&getId(assignedActive)!==getId(ride))return;\n        const previewOnly =\n          Boolean("
    ],
    [
      "        playRequestSound();\n\n        showNotice(\n          \"success\",\n          previewOnly",
      "        if(previewOnly)return;\n        playRequestSound();\n\n        showNotice(\n          \"success\",\n          previewOnly"
    ],
    [
      "if(cashReported(ride)&&String(ride?.status)===\"completed\")return true;",
      "if(cashReported(ride)&&String(ride?.status)===\"completed\"&&isFinalFareLocked(ride))return true;"
    ],
    [
      "type=\"number\"\n                                min=\"50\"",
      "type=\"number\" inputMode=\"numeric\"\n                                min=\"50\""
    ],
    [
      "type=\"number\"\n                                  min=\"50\"",
      "type=\"number\" inputMode=\"numeric\"\n                                  min=\"50\""
    ],
    [
      "type=\"number\"\n                              min=\"50\"",
      "type=\"number\" inputMode=\"numeric\"\n                              min=\"50\""
    ],
    [
      "scheduleLabel,scheduleReminderLabel } from \"../rideWorkflow\";",
      "scheduleLabel,scheduleReminderLabel,lockedFare as v117LockedFare } from \"../rideWorkflow\";"
    ],
    [
      "function getFinalFare(ride) {\n  const fare =\n    ride?.finalFare ??\n    ride?.fare?.finalFare ??\n    ride?.driverOfferedFare ??\n    ride?.customerCounterFare ??\n    0;\n\n  const numericFare = Number(fare);\n\n  return Number.isFinite(numericFare)\n    ? numericFare\n    : 0;\n}",
      "function getFinalFare(ride){return v117LockedFare(ride);}"
    ]
  ],
  "components/CustomerBookRide.jsx": [
    [
      "import GoogleBookingMap, { bookingPoint } from \"./GoogleBookingMap\";",
      "import GoogleBookingMap, { bookingPoint } from \"./GoogleBookingMap\";\nimport SchedulePicker from \"./SchedulePicker\";\nimport RouteChoices from \"./RouteChoices\";\nimport {normalizeRouteOptions} from \"../routeAlternatives\";\nimport {isFutureSchedule} from \"../rideWorkflow\";"
    ],
    [
      "  const [mapPickField, setMapPickField] = useState(\"\");",
      "  const [mapPickField, setMapPickField] = useState(\"\");\n  const [routeOptions,setRouteOptions]=useState([]);\n  const [routeChoice,setRouteChoice]=useState(0);\n  const chooseRoute=(i)=>{const selected=routeOptions[i];if(!selected)return;setRouteChoice(i);setMapData(current=>({...current,distance:Number(selected.distanceKm.toFixed(1)),duration:Number(selected.durationMinutes.toFixed(1)),routeCoordinates:selected.coordinates,routeProvider:selected.provider}));};"
    ],
    [
      "    if (!open || aLat == null || bLat == null) return;\n    const controller",
      "    setRouteOptions([]);setRouteChoice(0);\n    if (!open || aLat == null || bLat == null) return;\n    const controller"
    ],
    [
      "getRoadRoute([aLat, aLng], [bLat, bLng], { signal: controller.signal }).then((result) => {\n      if (!controller.signal.aborted) setMapData",
      "getRoadRoute([aLat, aLng], [bLat, bLng], { signal: controller.signal,alternatives:true }).then((result) => {\n      if (!controller.signal.aborted) setRouteOptions(normalizeRouteOptions(result));\n      if (!controller.signal.aborted) setMapData"
    ],
    [
      "    createBooking(\n      event\n    );",
      "    if(booking.bookingMode===\"schedule\"&&!isFutureSchedule(booking.travelDate)){\n      event.preventDefault();setLocationMessage(\"Choose a future scheduled pickup time.\");return;\n    }\n    createBooking(event);"
    ],
    [
      "            {booking.bookingMode ===\n              \"schedule\" && (\n              <label>\n                Schedule Date\n                &amp; Time\n\n                <b>*</b>\n\n                <input\n                  type=\"datetime-local\"\n                  value={\n                    booking.travelDate ||\n                    \"\"\n                  }\n                  min={\n                    minimumScheduleTime\n                  }\n                  required\n                  onChange={(\n                    event\n                  ) => {\n                    changeBooking({\n                      travelDate:\n                        event\n                          .target\n                          .value,\n                    });\n                  }}\n                />\n              </label>\n            )}\n\n",
      "            {booking.bookingMode===\"schedule\"&&<SchedulePicker value={booking.travelDate} onChange={travelDate=>changeBooking({travelDate})}/>}\n\n"
    ],
    [
      "              disabled={Boolean(\n                activeRide\n              )}\n            >\n              {activeRide\n                ? \"Active ride already exists\"",
      "              disabled={Boolean(activeRide&&booking.bookingMode!==\"schedule\")||Boolean(booking.bookingMode===\"schedule\"&&!isFutureSchedule(booking.travelDate))}\n            >\n              {activeRide&&booking.bookingMode!==\"schedule\"\n                ? \"Active ride already exists\""
    ],
    [
      "              onMyLocation={myLocationBusy ? undefined : useMyLocation}\n            />",
      "              onMyLocation={myLocationBusy ? undefined : useMyLocation}\n            />\n            <RouteChoices routes={routeOptions} selected={routeChoice} onSelect={chooseRoute}/>"
    ]
  ],
  "components/HomeBookRide.jsx": [
    [
      "import React, {",
      "import SchedulePicker from \"./SchedulePicker\";\nimport {isFutureSchedule} from \"../rideWorkflow\";\nimport React, {"
    ],
    [
      "              <input\n                type=\"datetime-local\"\n                min={\n                  getMinimumScheduleTime()\n                }\n                value={\n                  form.scheduledAt\n                }\n                onChange={(\n                  event\n                ) =>\n                  setForm(\n                    (current) => ({\n                      ...current,\n\n                      scheduledAt:\n                        event.target\n                          .value,\n                    })\n                  )\n                }\n              />\n\n",
      "              <SchedulePicker value={form.scheduledAt} onChange={scheduledAt=>setForm(current=>({...current,scheduledAt}))}/>\n\n"
    ],
    [
      "        !form.scheduledAt\n      )",
      "        !isFutureSchedule(form.scheduledAt)\n      )"
    ]
  ],
  "App.jsx": [
    [
      "new Date(travelDate).getTime() < Date.now() - 5 * 60 * 1000",
      "new Date(travelDate).getTime() <= Date.now()"
    ],
    [
      "selectedTravelDate.getTime() < Date.now() - 5 * 60 * 1000",
      "selectedTravelDate.getTime() <= Date.now()"
    ],
    [
      "? travelDate.slice(0, 16)",
      "? travelDate"
    ]
  ],
  "pages/AdminDashboard.jsx": [
    [
      "import AdminControlCenter from\"../components/AdminControlCenter\";",
      "import AdminControlCenter from\"../components/AdminControlCenter\";\nimport AdminDriverUpiVerification from\"../components/AdminDriverUpiVerification\";"
    ],
    [
      "            {/* Documents list */}",
      "            <AdminDriverUpiVerification driverId={docDriver._id}/>\n            {/* Documents list */}"
    ],
    [
      "    const verified=docs.filter(d=>REQUIRED_DOC_TYPES.includes(d.documentType)&&d.verificationStatus===\"verified\");\n    const allVerified=verified.length>=REQUIRED_DOC_TYPES.length&&missing.length===0&&rejected.length===0;\n    return{missing,rejected,pending,verified,allVerified};",
      "    const expired=docs.filter(d=>d.expiryDate&&Number.isFinite(Date.parse(d.expiryDate))&&Date.parse(d.expiryDate)<Date.now());\n    const verified=docs.filter(d=>REQUIRED_DOC_TYPES.includes(d.documentType)&&d.verificationStatus===\"verified\"&&!expired.includes(d));\n    const allVerified=verified.length>=REQUIRED_DOC_TYPES.length&&missing.length===0&&rejected.length===0;\n    return{missing,rejected,pending,verified,expired,allVerified};"
    ],
    [
      "label:health.rejected.length>0?\"⚠ Docs Rejected\":\"⚠ Docs Pending\",",
      "label:health.expired.length>0?\"⚠ Docs Expired\":health.rejected.length>0?\"⚠ Docs Rejected\":\"⚠ Docs Pending\","
    ],
    [
      "                    ● {doc.verificationStatus||\"pending\"}\n                  </div>",
      "                    ● {doc.verificationStatus||\"pending\"}\n                    {doc.expiryDate&&Number.isFinite(Date.parse(doc.expiryDate))&&<span> · Expires {new Date(doc.expiryDate).toLocaleDateString(\"en-IN\",{timeZone:\"Asia/Kolkata\"})}{Date.parse(doc.expiryDate)<Date.now()?\" · Expired\":\"\"}</span>}\n                  </div>"
    ],
    [
      "import AdminDriverUpiVerification from\"../components/AdminDriverUpiVerification\";",
      "import AdminDriverUpiVerification from\"../components/AdminDriverUpiVerification\";\nimport {adminFareLabel,adminReceiptLabel,explicitTestRide} from \"../rideWorkflow\";"
    ],
    [
      "function getRideFare(ride){\n  const value=\n    ride?.estimatedFare??\n    ride?.fare?.estimatedFare??\n    ride?.fare?.totalFare??\n    ride?.fare?.finalFare??\n    0;\n\n  const number=Number(value);\n  return Number.isFinite(number)?number:0;\n}",
      "function getRideFare(ride){return adminFareLabel(ride);}"
    ],
    [
      "₹{getRideFare(ride)}",
      "{getRideFare(ride)}"
    ],
    [
      "Fare: ₹{getRideFare(ride)}",
      "Fare: {getRideFare(ride)}"
    ],
    [
      "                        {ride.status||\"pending\"}\n                      </em>\n\n                      <button",
      "                        {ride.status||\"pending\"}{explicitTestRide(ride)?\" · TEST\":\"\"}\n                      </em>\n                      <small>{adminReceiptLabel(ride)}</small>\n\n                      <button"
    ],
    [
      "                            Fare: {getRideFare(ride)}\n                          </p>",
      "                            Fare: {getRideFare(ride)}\n                          </p>\n                          <p>Receipt: {adminReceiptLabel(ride)}</p>\n                          {explicitTestRide(ride)&&<p>TEST ONLY</p>}"
    ]
  ]
};
const pending=[];
for(const [name,changes] of Object.entries(rules)){
  const file=path.join(root,name);let source=fs.readFileSync(file,"utf8");
  if(source.includes(marker))continue;
  for(const [before,after] of changes){
    if(!source.includes(before))throw Error("V117 anchor missing: "+name+" "+before.slice(0,100));
    source=source.replace(before,after);
  }
  pending.push([file,"/* "+marker+" */\n"+source]);
}
for(const [file,source] of pending)fs.writeFileSync(file,source);
console.log("HimRideG V117 website booking workflow applied");
