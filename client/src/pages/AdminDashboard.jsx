import AdminTrialHistoryArchive from "../components/AdminTrialHistoryArchive";
/* V117_RIDE_WORKFLOW */
import AdminAppUpdates from "../components/AdminAppUpdates";
import React,{useEffect,useMemo,useState}from"react";
import api from"../api";
import"../admin-dashboard.css";
import"../admin-test-mode.css";
// ADD-ONLY V92: complaints, user lists, warnings, account deletion
import AdminControlCenter from"../components/AdminControlCenter";
import AdminDriverUpiVerification from"../components/AdminDriverUpiVerification";
import {adminFareLabel,adminReceiptLabel,explicitTestRide} from "../rideWorkflow";
import AdminCommissionPanel from"../components/AdminCommissionPanel";
// V94: Commission ka naya naam "Platform Fee" + 3 km range
import AdminPlatformFeePanel from"../components/AdminPlatformFeePanel";

const bookingTabs=["all","pending","accepted","started","completed","cancelled"];

function isDriverApproved(driver){
  /*
  | Canonical approval display — same meaning as Driver App.
  */
  return Boolean(
    driver?.driverProfile?.isApproved === true ||
    driver?.approved === true ||
    driver?.isApproved === true ||
    String(driver?.driverProfile?.approvalStatus || "")
      .trim()
      .toLowerCase() === "approved" ||
    (
      driver?.driverProfile?.approvedAt &&
      driver?.driverProfile?.approvedBy
    )
  );
}

function isDriverBlocked(driver){
  return driver?.accountStatus==="blocked"||Boolean(driver?.blocked);
}

function getVehicleType(driver){
  return driver?.driverProfile?.vehicle?.vehicleType||driver?.vehicleType||"Not added";
}

function getVehicleNumber(driver){
  return driver?.driverProfile?.vehicle?.registrationNumber||driver?.vehicleNumber||"Not added";
}

function getDriverWarnings(driver){
  return driver?.driverProfile?.warnings||driver?.warnings||[];
}

function getLocationName(location,fallback="Location"){
  if(!location)return fallback;

  if(typeof location==="string"){
    return location.trim()||fallback;
  }

  if(typeof location==="object"){
    return location.address||
      location.name||
      location.formattedAddress||
      location.landmark||
      location.city||
      fallback;
  }

  return fallback;
}

function getRideFare(ride){return adminFareLabel(ride);}

function AdminDashboard({
  user,
  stats,
  drivers=[],
  bookings=[],
  loadAdminData,
  loadBookings,
  notify,
  logout
}){
  const[activeSection,setActiveSection]=useState("dashboard");
  const[driverFilter,setDriverFilter]=useState("waiting");
  const[driverSearch,setDriverSearch]=useState("");
  const[bookingFilter,setBookingFilter]=useState("all");
  const[busyDriverId,setBusyDriverId]=useState("");
  const[openBookingId,setOpenBookingId]=useState("");
  const[docDriver,setDocDriver]=useState(null);
  const[docPreview,setDocPreview]=useState(null);
  const[docPreviewType,setDocPreviewType]=useState("image");
  const[docLoading,setDocLoading]=useState(false);
  const[docBusyId,setDocBusyId]=useState("");

  /* V76_ADMIN_DRIVER_TEST_MODE */
  const[testModes,setTestModes]=useState({});
  const[testDriverId,setTestDriverId]=useState("");
  const[testModeBusy,setTestModeBusy]=useState("");

  const loadDriverTestModes=async()=>{
    try{
      const{data}=await api.get("/admin/driver-test-modes");
      const rows=data?.data?.testModes||[];
      const next={};
      rows.forEach(row=>{next[String(row.driverId)]={...row};});
      setTestModes(next);
    }catch(error){
      console.error("Driver test mode list load error:",error?.response?.data?.message||error?.message);
    }
  };

  useEffect(()=>{
    loadDriverTestModes().catch(()=>{});
  },[]);

  useEffect(()=>{
    if(!testDriverId&&drivers.length){
      setTestDriverId(String(drivers[0]?._id||""));
    }
  },[drivers,testDriverId]);

  const updateDriverTestMode=async(driver,enabled)=>{
    if(!driver?._id)return;
    try{
      setTestModeBusy(String(driver._id));
      const{data}=await api.patch("/admin/drivers/"+driver._id+"/test-mode",{enabled});
      notify?.(data?.message||(enabled?"Test Mode ON":"Test Mode OFF"));
      await Promise.all([loadDriverTestModes(),loadAdminData?.()]);
    }catch(error){
      notify?.(error?.response?.data?.message||"Test Mode update nahi hua");
    }finally{
      setTestModeBusy("");
    }
  };

  const resetDriverTestPlatformFee=async(driver)=>{
    if(!driver?._id)return;
    if(!window.confirm((driver.name||"Driver")+" ki sirf TEST platform fee ₹0 karni hai? Ride history aur earnings preserve rahengi."))return;
    try{
      setTestModeBusy(String(driver._id));
      const{data}=await api.post("/admin/drivers/"+driver._id+"/test-mode/reset-platform-fee",{});
      notify?.(data?.message||"Test platform fee reset ho gayi");
      await Promise.all([loadDriverTestModes(),loadAdminData?.()]);
    }catch(error){
      notify?.(error?.response?.data?.message||"Test platform fee reset nahi hui");
    }finally{
      setTestModeBusy("");
    }
  };

  /* V79_ADMIN_TEST_HISTORY_RESET */
  const resetDriverTestHistory=async(driver)=>{
    if(!driver?._id)return;
    const typed=window.prompt((driver.name||"Driver")+" ki Test Ride, Earning, Payment aur Platform Fee history permanently साफ करनी है. Confirm karne ke liye DELETE likho:");
    if(String(typed||"").trim().toUpperCase()!=="DELETE"){
      notify?.("History reset cancel kar di gayi");
      return;
    }
    if(!window.confirm("Final confirmation: past Ride History, Earning/Payment records aur wallet totals delete/reset honge. Saved UPI/Bank/Profile safe rahenge."))return;
    try{
      setTestModeBusy(String(driver._id));
      const{data}=await api.post("/admin/drivers/"+driver._id+"/test-mode/reset-history",{confirmation:"DELETE_TEST_HISTORY"});
      notify?.(data?.message||"Test driver history reset ho gayi");
      await Promise.all([loadDriverTestModes(),loadAdminData?.(),loadBookings?.()]);
    }catch(error){
      notify?.(error?.response?.data?.message||"Test driver history reset nahi hui");
    }finally{
      setTestModeBusy("");
    }
  };

  // Launch: wallet withdrawal management
  const[withdrawals,setWithdrawals]=useState([]);
  const[withdrawalFilter,setWithdrawalFilter]=useState("all");
  const[withdrawalLoading,setWithdrawalLoading]=useState(false);
  const[withdrawalBusyId,setWithdrawalBusyId]=useState("");

  const loadWithdrawals=async(filter=withdrawalFilter)=>{
    try{
      setWithdrawalLoading(true);
      const query=filter&&filter!=="all"
        ?`?status=${encodeURIComponent(filter)}`
        :"";
      const{data}=await api.get(`/admin/withdrawals${query}`);
      setWithdrawals(data?.data?.withdrawals||data?.withdrawals||[]);
    }catch(error){
      notify?.(error?.response?.data?.message||"Withdrawal list load nahi hui");
    }finally{
      setWithdrawalLoading(false);
    }
  };

  const updateWithdrawal=async(withdrawal,action)=>{
    if(!withdrawal?._id)return;

    let note="";
    let payoutReference="";

    if(action==="reject"){
      note=window.prompt("Reject reason / admin note:")||"";
      if(!note.trim())return;
    }

    if(action==="paid"){
      payoutReference=window.prompt("Bank/UPI transfer reference / UTR enter karo:")||"";
      if(!payoutReference.trim()){
        notify?.("Paid mark karne ke liye payout reference required hai");
        return;
      }
    }

    try{
      setWithdrawalBusyId(withdrawal._id);
      const{data}=await api.patch(
        `/admin/withdrawals/${withdrawal._id}/${action}`,
        {
          note:note.trim(),
          payoutReference:payoutReference.trim()
        }
      );
      notify?.(data?.message||`Withdrawal ${action} successful`);
      await loadWithdrawals(withdrawalFilter);
      await loadAdminData?.();
    }catch(error){
      notify?.(error?.response?.data?.message||"Withdrawal update nahi hui");
    }finally{
      setWithdrawalBusyId("");
    }
  };

  useEffect(()=>{
    if(activeSection==="withdrawals"){
      loadWithdrawals(withdrawalFilter);
    }
  },[activeSection,withdrawalFilter]);

  // NEW: Admin legal name verify states
  const[nameEditValue,setNameEditValue]=useState("");
  const[nameEditMode,setNameEditMode]=useState(false);
  const[nameBusy,setNameBusy]=useState(false);

  // Document verify / reject
  const verifyDocument=async(driver,doc,action)=>{
    let reason="";
    if(action==="reject"){
      reason=window.prompt("Reject karne ka reason likho:")||"";
      if(!reason.trim()){
        notify?.("Reject reason zaroori hai");
        return;
      }
    }
    try{
      setDocBusyId(doc._id);
      const{data}=await api.patch(
        `/admin/drivers/${driver._id}/documents/${doc._id}/${action}`,
        action==="reject"?{reason:reason.trim()}:{}
      );
      notify?.(data?.message||(action==="verify"?"Document verified!":"Document rejected!"));
      await loadAdminData?.();
      // docDriver update karo local state mein
      setDocDriver(prev=>{
        if(!prev||String(prev._id)!==String(driver._id))return prev;
        const updatedDocs=(prev.driverProfile?.documents||[]).map(d=>
          String(d._id)===String(doc._id)
            ?{...d,verificationStatus:action==="verify"?"verified":"rejected",rejectionReason:action==="reject"?reason:""}
            :d
        );
        return{
          ...prev,
          driverProfile:{
            ...prev.driverProfile,
            documents:updatedDocs
          }
        };
      });
    }catch(error){
      notify?.(error.response?.data?.message||"Document action failed");
    }finally{
      setDocBusyId("");
    }
  };

  // Razorpay Route Linked Account mapping
  const configureRouteAccount=async(driver)=>{
    if(!driver?._id)return;

    const current=
      driver?.driverProfile?.razorpayLinkedAccountId||
      "";

    const linkedAccountId=
      window.prompt(
        "Razorpay Route Linked Account ID (acc_...) enter karo:",
        current
      );

    if(linkedAccountId===null)return;

    try{
      const{data}=await api.patch(
        `/admin/drivers/${driver._id}/route-account`,
        {
          razorpayLinkedAccountId:linkedAccountId.trim(),
          routeStatus:linkedAccountId.trim()?"active":"not_created"
        }
      );

      notify?.(data?.message||"Route account save ho gaya");

      setDocDriver(prev=>{
        if(!prev||String(prev._id)!==String(driver._id))return prev;

        return{
          ...prev,
          driverProfile:{
            ...prev.driverProfile,
            razorpayLinkedAccountId:data?.data?.razorpayLinkedAccountId||linkedAccountId.trim(),
            razorpayRouteStatus:data?.data?.razorpayRouteStatus||"active"
          }
        };
      });

      await loadAdminData?.();
    }catch(error){
      notify?.(error?.response?.data?.message||"Route account save nahi hua");
    }
  };

  // Auth token — correct key: "himrideg_token"
  const getAuthToken=()=>{
    return sessionStorage.getItem("himrideg_token")||
      sessionStorage.getItem("accessToken")||
      sessionStorage.getItem("token")||
      "";
  };

  // Private document ko api (axios, with auto token) se fetch karo → objectURL
  const viewDocument=async(driver,doc)=>{
    if(!doc?.documentUrl)return;
    setDocLoading(true);
    setDocPreview(null);
    try{
      // Use axios (api) with responseType blob — token auto-attached via interceptor
      const resp=await api.get(
        `/admin/drivers/${driver._id}/documents/${doc._id}/file`,
        {responseType:"blob"}
      );
      const blob=resp.data;
      const contentType=blob.type||"";
      const objectUrl=URL.createObjectURL(blob);
      setDocPreviewType(contentType.includes("pdf")?"pdf":"image");
      setDocPreview(objectUrl);
    }catch(err){
      alert("Document load nahi ho saka: "+(err.response?.data?.message||err.message));
    }finally{
      setDocLoading(false);
    }
  };

  const filteredDrivers=useMemo(()=>{
    const search=driverSearch.trim().toLowerCase();

    return drivers.filter(driver=>{
      const vehicleType=getVehicleType(driver).toLowerCase();
      const vehicleNumber=getVehicleNumber(driver).toLowerCase();

      const matchesSearch=
        !search||
        driver?.name?.toLowerCase().includes(search)||
        driver?.phone?.includes(search)||
        vehicleNumber.includes(search)||
        vehicleType.includes(search);

      const approved=isDriverApproved(driver);
      const blocked=isDriverBlocked(driver);
      const warnings=getDriverWarnings(driver);

      let matchesFilter=true;

      if(driverFilter==="approved"){
        matchesFilter=approved&&!blocked;
      }

      if(driverFilter==="waiting"){
        matchesFilter=!approved&&!blocked;
      }

      if(driverFilter==="blocked"){
        matchesFilter=blocked;
      }

      if(driverFilter==="warnings"){
        matchesFilter=warnings.length>0;
      }

      return matchesSearch&&matchesFilter;
    });
  },[drivers,driverSearch,driverFilter]);

  const filteredBookings=useMemo(()=>{
    if(bookingFilter==="all"){
      return bookings;
    }

    return bookings.filter(
      booking=>booking.status===bookingFilter
    );
  },[bookings,bookingFilter]);

  const waitingDrivers=drivers.filter(
    driver=>
      !isDriverApproved(driver)&&
      !isDriverBlocked(driver)
  );

  const approvedDrivers=drivers.filter(
    driver=>
      isDriverApproved(driver)&&
      !isDriverBlocked(driver)
  );

  const blockedDrivers=drivers.filter(
    isDriverBlocked
  );

  const refreshEverything=async()=>{
    try{
      await Promise.all([
        loadAdminData?.(),
        loadBookings?.()
      ]);

      notify?.("Data refreshed");
    }catch(error){
      notify?.(
        error.response?.data?.message||
        "Data refresh nahi ho saka"
      );
    }
  };

  const runDriverAction=async({
    driver,
    endpoint,
    body,
    successMessage
  })=>{
    try{
      setBusyDriverId(driver._id);

      const{data}=await api.patch(
        `/admin/drivers/${driver._id}/${endpoint}`,
        body
      );

      notify?.(data?.message||successMessage);
      await loadAdminData?.();
    }catch(error){
      const msg=error.response?.data?.message||"Driver action failed";
      notify?.(msg);
      // Agar approve fail hua to modal mein bhi alert dikho
      if(endpoint==="approve"){
        alert("⚠️ Approve Nahi Ho Saka:\n\n"+msg);
      }
    }finally{
      setBusyDriverId("");
    }
  };

  // NEW: Admin update & lock driver legal name
  const updateDriverLegalName=async(driver,newName,lock)=>{
    if(!newName?.trim()){notify?.("Naam khali nahi ho sakta");return;}
    try{
      setNameBusy(true);
      const{data}=await api.patch(
        `/admin/drivers/${driver._id}/legal-name`,
        {legalName:newName.trim(),lock:Boolean(lock)}
      );
      notify?.(data?.message||"Naam update ho gaya!");
      setNameEditMode(false);
      setDocDriver(prev=>{
        if(!prev||String(prev._id)!==String(driver._id))return prev;
        return{...prev,driverProfile:{...prev.driverProfile,legalName:newName.trim(),legalNameVerified:Boolean(lock)}};
      });
      await loadAdminData?.();
    }catch(error){
      notify?.(error.response?.data?.message||"Naam update nahi hua");
    }finally{setNameBusy(false);}
  };

  const approveDriver=async driver=>{
    await runDriverAction({
      driver,
      endpoint:"approve",
      successMessage:"Driver successfully approved"
    });

    setDriverFilter("waiting");
  };

  const rejectDriver=driver=>{
    const reason=window.prompt(
      `${driver.name} ki application reject karne ka reason likho:`
    );

    if(!reason?.trim()){
      notify?.("Reject reason required hai");
      return;
    }

    const confirmed=window.confirm(
      `Kya aap ${driver.name} ki application reject karna chahte hain?`
    );

    if(!confirmed)return;

    runDriverAction({
      driver,
      endpoint:"reject",
      body:{reason:reason.trim()},
      successMessage:"Driver application rejected"
    });
  };

  const warnDriver=driver=>{
    const message=window.prompt(
      `${driver.name} ko warning message likho:`
    );

    if(!message?.trim())return;

    const reason=
      window.prompt(
        "Warning ka reason likho (optional):"
      )||"";

    runDriverAction({
      driver,
      endpoint:"warning",
      body:{
        message:message.trim(),
        reason:reason.trim()
      },
      successMessage:"Warning sent"
    });
  };

  const blockDriver=driver=>{
    const reason=window.prompt(
      `${driver.name} ko block karne ka reason likho:`
    );

    if(!reason?.trim()){
      notify?.("Block reason required hai");
      return;
    }

    const confirmed=window.confirm(
      `Kya aap ${driver.name} ko block karna chahte hain?`
    );

    if(!confirmed)return;

    runDriverAction({
      driver,
      endpoint:"block",
      body:{reason:reason.trim()},
      successMessage:"Driver blocked"
    });
  };

  const unblockDriver=driver=>{
    const adminNote=
      window.prompt(
        "Unblock note likho (optional):"
      )||"";

    runDriverAction({
      driver,
      endpoint:"unblock",
      body:{adminNote:adminNote.trim()},
      successMessage:"Driver unblocked"
    });
  };

  const rejectUnblockRequest=driver=>{
    const adminNote=
      window.prompt(
        "Request reject karne ka reason likho:"
      )||"";

    if(!adminNote.trim())return;

    runDriverAction({
      driver,
      endpoint:"unblock-request/reject",
      body:{adminNote:adminNote.trim()},
      successMessage:"Unblock request rejected"
    });
  };

  const openDriverSection=(filter="waiting")=>{
    setDriverFilter(filter);
    setActiveSection("drivers");
  };

  const REQUIRED_DOC_TYPES=["aadhaar","driving_license","vehicle_rc","vehicle_photo","permit"];

  const getDocumentHealth=driver=>{
    const docs=driver?.driverProfile?.documents||[];
    const missing=REQUIRED_DOC_TYPES.filter(type=>{
      const doc=docs.find(d=>d.documentType===type&&d.documentUrl);
      return!doc;
    });
    const rejected=docs.filter(d=>d.verificationStatus==="rejected");
    const pending=docs.filter(d=>d.verificationStatus==="pending");
    const expired=docs.filter(d=>d.expiryDate&&Number.isFinite(Date.parse(d.expiryDate))&&Date.parse(d.expiryDate)<Date.now());
    const verified=docs.filter(d=>REQUIRED_DOC_TYPES.includes(d.documentType)&&d.verificationStatus==="verified"&&!expired.includes(d));
    const allVerified=verified.length>=REQUIRED_DOC_TYPES.length&&missing.length===0&&rejected.length===0;
    return{missing,rejected,pending,verified,expired,allVerified};
  };

  const getDriverStatus=driver=>{
    if(isDriverBlocked(driver)){
      return{label:"Blocked",className:"blocked"};
    }

    if(isDriverApproved(driver)){
      const health=getDocumentHealth(driver);
      if(!health.allVerified){
        return{
          label:health.expired.length>0?"⚠ Docs Expired":health.rejected.length>0?"⚠ Docs Rejected":"⚠ Docs Pending",
          className:"waiting",
          warning:true
        };
      }
      return{label:"Approved",className:"approved"};
    }

    return{label:"Waiting",className:"waiting"};
  };

  const navigationItems=[
    {
      id:"dashboard",
      icon:"⌂",
      label:"Dashboard"
    },
    {
      id:"drivers",
      icon:"🚕",
      label:"Drivers",
      onClick:()=>openDriverSection("waiting")
    },
    {
      id:"bookings",
      icon:"▣",
      label:"Bookings"
    },
    {
      id:"withdrawals",
      icon:"₹",
      label:"Withdrawals"
    },
    {
      id:"appUpdates", icon:"↑", label:"App Updates"
    },
    {
      id:"commission",
      icon:"%",
      label:"Platform Fee"
    },
    {
      id:"warnings",
      icon:"⚠",
      label:"Warnings",
      onClick:()=>openDriverSection("warnings")
    },
    {
      id:"blocked",
      icon:"⊘",
      label:"Blocked Drivers",
      onClick:()=>openDriverSection("blocked")
    },
    // ADD-ONLY V92
    {
      id:"control",
      icon:"◎",
      label:"Control Center"
    },
    {
      id:"complaints",
      icon:"✉",
      label:"Complaints"
    },
    {
      id:"customers",
      icon:"👥",
      label:"All Customers"
    },
    {
      id:"allDrivers",
      icon:"🪪",
      label:"All Drivers List"
    },
    {
      id:"deletion",
      icon:"🗑",
      label:"Delete Requests"
    }
  ];

  const DOC_LABELS={
    driving_license:"Driving License",
    aadhaar:"Aadhaar Card",
    pan:"PAN Card",
    vehicle_rc:"Vehicle RC",
    insurance:"Insurance",
    pollution_certificate:"Pollution Certificate",
    permit:"Permit",
    fitness_certificate:"Fitness Certificate",
    profile_photo:"Profile Photo",
    vehicle_photo:"Vehicle Photo",
    other:"Other Document"
  };

  return(
    <div className="adminShell">

      {/* Document Viewer Modal */}
      {docDriver&&(
        <div style={{
          position:"fixed",top:0,left:0,right:0,bottom:0,
          background:"rgba(0,0,0,0.85)",zIndex:9999,
          display:"flex",alignItems:"center",justifyContent:"center",
          padding:"20px"
        }}
          onClick={()=>{setDocDriver(null);setDocPreview(null);}}
        >
          <div style={{
            background:"#1a1a2e",border:"1px solid #f5c518",
            borderRadius:"16px",padding:"24px",maxWidth:"900px",
            width:"100%",maxHeight:"90vh",overflowY:"auto",
            color:"#fff"
          }}
            onClick={e=>e.stopPropagation()}
          >
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:"20px"}}>
              <div>
                <h3 style={{margin:0,color:"#f5c518"}}>📄 Documents — {docDriver?.driverProfile?.legalName||docDriver.name}</h3>
                <p style={{margin:"4px 0 0",color:"#999",fontSize:"13px"}}>{docDriver.phone}</p>
              </div>
              <button
                type="button"
                onClick={()=>{setDocDriver(null);setDocPreview(null);}}
                style={{background:"#333",border:"none",color:"#fff",borderRadius:"8px",padding:"8px 14px",cursor:"pointer",fontSize:"16px"}}
              >✕ Close</button>
            </div>

            {/* Driver basic info */}
            <div style={{
              display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",
              gap:"12px",marginBottom:"20px",
              background:"rgba(255,255,255,0.05)",borderRadius:"10px",padding:"14px"
            }}>
              <div><small style={{color:"#aaa"}}>License No.</small><br/><strong>{docDriver?.driverProfile?.licenseNumber||"N/A"}</strong></div>
              <div><small style={{color:"#aaa"}}>Vehicle</small><br/><strong>{docDriver?.driverProfile?.vehicle?.brand||""} {docDriver?.driverProfile?.vehicle?.model||""}</strong></div>
              <div><small style={{color:"#aaa"}}>Reg. Number</small><br/><strong>{docDriver?.driverProfile?.vehicle?.registrationNumber||"N/A"}</strong></div>
              <div><small style={{color:"#aaa"}}>Vehicle Type</small><br/><strong>{docDriver?.driverProfile?.vehicle?.vehicleType||"N/A"}</strong></div>
              <div><small style={{color:"#aaa"}}>Terms Accepted</small><br/><strong>{docDriver?.driverProfile?.termsAccepted && docDriver?.driverProfile?.termsAcceptedAt && docDriver?.driverProfile?.termsVersion === "2026-09-23"?"✅ Accepted":"Not recorded"}</strong></div>
              <div><small style={{color:"#aaa"}}>Approval Status</small><br/><strong style={{color:docDriver?.driverProfile?.approvalStatus==="approved"?"#4ade80":docDriver?.driverProfile?.approvalStatus==="rejected"?"#f87171":"#fbbf24"}}>{docDriver?.driverProfile?.approvalStatus||"pending"}</strong></div>
            </div>

            {/* NEW: Legal Name Check by Admin */}
            <div style={{
              padding:"14px 16px",borderRadius:"12px",marginBottom:"14px",
              background:docDriver?.driverProfile?.legalNameVerified?"rgba(34,197,94,0.07)":"rgba(245,197,24,0.06)",
              border:`1px solid ${docDriver?.driverProfile?.legalNameVerified?"rgba(34,197,94,0.3)":"rgba(245,197,24,0.25)"}`
            }}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:"10px"}}>
                <div style={{color:"#f5c518",fontWeight:"700",fontSize:"12px",letterSpacing:"1px"}}>👤 LEGAL NAME (AS PER AADHAAR)</div>
                {docDriver?.driverProfile?.legalNameVerified
                  ?<span style={{fontSize:"12px",color:"#4ade80",fontWeight:"600"}}>🔒 Verified & Locked</span>
                  :<span style={{fontSize:"12px",color:"#f5c518",fontWeight:"600"}}>⚠ Not Verified</span>}
              </div>
              {nameEditMode?(
                <div style={{display:"flex",flexDirection:"column",gap:"8px"}}>
                  <input type="text" value={nameEditValue} onChange={e=>setNameEditValue(e.target.value)}
                    placeholder="Aadhaar card wala naam" autoFocus
                    style={{padding:"10px 12px",background:"rgba(255,255,255,0.08)",border:"1px solid rgba(245,197,24,0.4)",borderRadius:"8px",color:"#fff",fontSize:"15px",outline:"none"}}
                  />
                  <div style={{display:"flex",gap:"8px"}}>
                    <button type="button" disabled={nameBusy}
                      onClick={()=>updateDriverLegalName(docDriver,nameEditValue,true)}
                      style={{flex:2,padding:"8px",background:"#22c55e",border:"none",borderRadius:"8px",color:"#fff",fontWeight:"700",cursor:"pointer",fontSize:"13px"}}>
                      {nameBusy?"Saving...":"✅ Save & Lock Name"}
                    </button>
                    <button type="button" disabled={nameBusy}
                      onClick={()=>{setNameEditMode(false);setNameEditValue("");}}
                      style={{flex:1,padding:"8px",background:"rgba(255,255,255,0.07)",border:"1px solid rgba(255,255,255,0.15)",borderRadius:"8px",color:"#ccc",cursor:"pointer",fontSize:"13px"}}>
                      Cancel
                    </button>
                  </div>
                </div>
              ):(
                <div style={{display:"flex",alignItems:"center",gap:"12px"}}>
                  <div style={{flex:1}}>
                    <div style={{color:docDriver?.driverProfile?.legalNameVerified?"#4ade80":"#fff",fontSize:"16px",fontWeight:"700"}}>
                      {docDriver?.driverProfile?.legalName||<span style={{color:"#888",fontStyle:"italic"}}>Driver ne naam nahi bhara</span>}
                    </div>
                    <div style={{color:docDriver?.driverProfile?.legalNameVerified?"#4ade80":"#888",fontSize:"11px",marginTop:"2px"}}>
                      {docDriver?.driverProfile?.legalNameVerified?"Verified — ab change nahi hoga":"Aadhaar se naam check karo → verify karke lock karo"}
                    </div>
                  </div>
                  {!docDriver?.driverProfile?.legalNameVerified&&(
                    <div style={{display:"flex",gap:"8px",flexShrink:0}}>
                      <button type="button" disabled={nameBusy}
                        onClick={()=>{setNameEditValue(docDriver?.driverProfile?.legalName||"");setNameEditMode(true);}}
                        style={{padding:"7px 14px",background:"rgba(245,197,24,0.12)",border:"1px solid rgba(245,197,24,0.35)",borderRadius:"8px",color:"#f5c518",fontWeight:"700",cursor:"pointer",fontSize:"12px"}}>
                        ✏️ Edit
                      </button>
                      <button type="button" disabled={nameBusy||!docDriver?.driverProfile?.legalName}
                        onClick={()=>updateDriverLegalName(docDriver,docDriver?.driverProfile?.legalName,true)}
                        style={{padding:"7px 14px",background:"#22c55e",border:"none",borderRadius:"8px",color:"#fff",fontWeight:"700",cursor:"pointer",fontSize:"12px",opacity:!docDriver?.driverProfile?.legalName?0.5:1}}>
                        {nameBusy?"...":"✅ Name Correct"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <AdminDriverUpiVerification driverId={docDriver._id}/>
            {/* Documents list */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(200px,1fr))",gap:"14px"}}>
              {(docDriver?.driverProfile?.documents||[]).length===0&&(
                <p style={{color:"#aaa",gridColumn:"1/-1"}}>⚠️ Koi document upload nahi kiya gaya hai.</p>
              )}
              {(docDriver?.driverProfile?.documents||[]).map((doc,i)=>(
                <div key={i} style={{
                  background:"rgba(255,255,255,0.06)",borderRadius:"10px",
                  padding:"12px",border:"1px solid rgba(255,255,255,0.1)"
                }}>
                  <div style={{fontSize:"12px",color:"#f5c518",marginBottom:"6px",fontWeight:"bold"}}>
                    {DOC_LABELS[doc.documentType]||doc.documentType}
                  </div>
                  {doc.documentNumber&&<div style={{fontSize:"11px",color:"#aaa",marginBottom:"4px"}}>No: {doc.documentNumber}</div>}
                  <div style={{
                    fontSize:"11px",marginBottom:"8px",
                    color:doc.verificationStatus==="verified"?"#4ade80":doc.verificationStatus==="rejected"?"#f87171":"#fbbf24"
                  }}>
                    ● {doc.verificationStatus||"pending"}
                    {doc.expiryDate&&Number.isFinite(Date.parse(doc.expiryDate))&&<span> · Expires {new Date(doc.expiryDate).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"})}{Date.parse(doc.expiryDate)<Date.now()?" · Expired":""}</span>}
                  </div>
                  {doc.documentUrl?(
                    <button
                      type="button"
                      onClick={()=>viewDocument(docDriver,doc)}
                      style={{
                        background:"#f5c518",color:"#000",border:"none",
                        borderRadius:"6px",padding:"6px 12px",
                        fontSize:"12px",cursor:"pointer",fontWeight:"bold",width:"100%"
                      }}
                    >
                      {docLoading?"Loading...":"👁 View Document"}
                    </button>
                  ):(
                    <span style={{fontSize:"12px",color:"#888"}}>Not uploaded</span>
                  )}

                  {/* Approve / Reject buttons */}
                  {doc.documentUrl&&(
                    <div style={{display:"flex",gap:"6px",marginTop:"6px"}}>
                      <button
                        type="button"
                        disabled={!!docBusyId||doc.verificationStatus==="verified"}
                        onClick={()=>verifyDocument(docDriver,doc,"verify")}
                        style={{
                          flex:1,padding:"5px 0",fontSize:"11px",fontWeight:"bold",
                          background:doc.verificationStatus==="verified"?"rgba(34,197,94,0.2)":"#22c55e",
                          color:doc.verificationStatus==="verified"?"#4ade80":"#fff",
                          border:doc.verificationStatus==="verified"?"1px solid #4ade80":"none",
                          borderRadius:"6px",cursor:doc.verificationStatus==="verified"?"default":"pointer",
                          opacity:docBusyId===doc._id?0.6:1
                        }}
                      >
                        {doc.verificationStatus==="verified"?"✓ Verified":"✅ Approve"}
                      </button>
                      <button
                        type="button"
                        disabled={!!docBusyId||doc.verificationStatus==="rejected"}
                        onClick={()=>verifyDocument(docDriver,doc,"reject")}
                        style={{
                          flex:1,padding:"5px 0",fontSize:"11px",fontWeight:"bold",
                          background:doc.verificationStatus==="rejected"?"rgba(239,68,68,0.2)":"#ef4444",
                          color:doc.verificationStatus==="rejected"?"#f87171":"#fff",
                          border:doc.verificationStatus==="rejected"?"1px solid #f87171":"none",
                          borderRadius:"6px",cursor:doc.verificationStatus==="rejected"?"default":"pointer",
                          opacity:docBusyId===doc._id?0.6:1
                        }}
                      >
                        {doc.verificationStatus==="rejected"?"✗ Rejected":"❌ Reject"}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Razorpay Route settlement account */}
            <div style={{
              marginTop:"20px",
              padding:"14px",
              border:"1px solid rgba(245,197,24,0.22)",
              borderRadius:"10px",
              background:"rgba(245,197,24,0.05)"
            }}>
              <div style={{color:"#f5c518",fontWeight:"800",fontSize:"12px"}}>
                Razorpay Route — Driver Bank Settlement
              </div>

              <div style={{color:"#aaa",fontSize:"11px",marginTop:"5px"}}>
                Linked Account: {docDriver?.driverProfile?.razorpayLinkedAccountId||"Not configured"}
              </div>

              <button
                type="button"
                onClick={()=>configureRouteAccount(docDriver)}
                style={{
                  marginTop:"10px",
                  background:"#172033",
                  color:"#f5c518",
                  border:"1px solid rgba(245,197,24,0.35)",
                  borderRadius:"7px",
                  padding:"7px 12px",
                  cursor:"pointer",
                  fontWeight:"700"
                }}
              >
                {docDriver?.driverProfile?.razorpayLinkedAccountId
                  ?"Update Route Account"
                  :"Set Route Account ID"}
              </button>
            </div>

            {/* Approve/Reject from modal */}
            <div style={{display:"flex",gap:"12px",marginTop:"24px",justifyContent:"flex-end"}}>
              {!docDriver?.driverProfile?.isApproved&&!isDriverBlocked(docDriver)&&(
                <>
                  <button
                    type="button"
                    onClick={()=>{
                      approveDriver(docDriver);
                      setDocDriver(null);
                    }}
                    style={{
                      background:"#22c55e",color:"#fff",border:"none",
                      borderRadius:"8px",padding:"10px 24px",cursor:"pointer",fontWeight:"bold"
                    }}
                  >✅ Approve Driver</button>
                  <button
                    type="button"
                    onClick={()=>{
                      rejectDriver(docDriver);
                      setDocDriver(null);
                    }}
                    style={{
                      background:"#ef4444",color:"#fff",border:"none",
                      borderRadius:"8px",padding:"10px 24px",cursor:"pointer",fontWeight:"bold"
                    }}
                  >❌ Reject Driver</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Document Image Preview Modal */}
      {docPreview&&(
        <div style={{
          position:"fixed",top:0,left:0,right:0,bottom:0,
          background:"rgba(0,0,0,0.95)",zIndex:10000,
          display:"flex",alignItems:"center",justifyContent:"center"
        }}
          onClick={()=>{
            URL.revokeObjectURL(docPreview);
            setDocPreview(null);
          }}
        >
          <div style={{position:"relative",maxWidth:"90vw",maxHeight:"90vh"}}
            onClick={e=>e.stopPropagation()}
          >
            <button
              type="button"
              onClick={()=>{
                URL.revokeObjectURL(docPreview);
                setDocPreview(null);
              }}
              style={{
                position:"absolute",top:"-40px",right:0,
                background:"#333",border:"none",color:"#fff",
                borderRadius:"8px",padding:"6px 14px",cursor:"pointer"
              }}
            >✕ Close</button>
            {docPreviewType==="pdf"?(
              <iframe
                src={docPreview}
                style={{width:"80vw",height:"80vh",border:"none",borderRadius:"8px"}}
                title="Document Preview"
              />
            ):(
              <img
                src={docPreview}
                alt="Document"
                style={{maxWidth:"90vw",maxHeight:"85vh",borderRadius:"8px",objectFit:"contain"}}
              />
            )}
          </div>
        </div>
      )}
      <aside className="adminSidebar">
        <div className="adminBrand">
          <div className="adminBrandLogo">
            HG
          </div>

          <div>
            <small>
              HIMACHAL KI APNI RIDE
            </small>

            <strong>
              Admin Control
            </strong>
          </div>
        </div>

        <nav className="adminNavigation">
          {navigationItems.map(item=>(
            <button
              type="button"
              key={item.id}
              className={`adminNavItem ${
                activeSection===item.id||
                (item.id==="warnings"&&driverFilter==="warnings")||
                (item.id==="blocked"&&driverFilter==="blocked")
                  ?"active"
                  :""
              }`}
              onClick={()=>{
                if(item.onClick){
                  item.onClick();
                }else{
                  setActiveSection(item.id);
                }
              }}
            >
              <span>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="adminSidebarFooter">
          <div className="adminMiniProfile">
            <div>
              {user?.name?.charAt(0)?.toUpperCase()||"A"}
            </div>

            <span>
              <strong>
                {user?.name||"Admin"}
              </strong>

              <small>
                Super Admin
              </small>
            </span>
          </div>

          <button
            type="button"
            className="adminLogout"
            onClick={logout}
          >
            Logout
          </button>
        </div>
      </aside>

      <div className="adminMain">
        <header className="adminTopbar">
          <div>
            <p>HIMRIDEG MANAGEMENT</p>

            <h1>
              {activeSection==="dashboard"&&"Admin Dashboard"}
              {activeSection==="drivers"&&"Driver Management"}
              {activeSection==="bookings"&&"Ride Management"}
              {activeSection==="withdrawals"&&"Wallet Withdrawals"}
              {activeSection==="commission"&&"Platform Fee"}
              {activeSection==="appUpdates"&&"App Updates"}
              {activeSection==="control"&&"Control Center"}
              {activeSection==="complaints"&&"Customer Complaints"}
              {activeSection==="customers"&&"All Customers"}
              {activeSection==="allDrivers"&&"All Drivers"}
              {activeSection==="deletion"&&"Account Delete Requests"}
            </h1>
          </div>

          <div className="adminTopActions">
            <button
              type="button"
              className="adminRefresh"
              onClick={refreshEverything}
            >
              ↻ Refresh data
            </button>

            <div className="adminProfileBadge">
              <span>
                {user?.name?.charAt(0)?.toUpperCase()||"A"}
              </span>

              <div>
                <strong>
                  {user?.name||"Admin"}
                </strong>

                <small>
                  Administrator
                </small>
              </div>
            </div>
          </div>
        </header>

        <main className="adminContent">
          {activeSection==="appUpdates"&&<AdminAppUpdates />}
          {activeSection==="commission"&&false&&<AdminCommissionPanel />}
          {activeSection==="commission"&&<AdminPlatformFeePanel />}
          {/* ADD-ONLY V92 */}
          {["control","complaints","customers","allDrivers","deletion"].includes(activeSection)&&(
            <AdminControlCenter
              section={activeSection}
              onNavigate={setActiveSection}
            />
          )}
          {activeSection==="dashboard"&&(
            <>
              <section className="adminHero">
                <div>
                  <span>PLATFORM OVERVIEW</span>

                  <h2>
                    Namaste, {user?.name||"Admin"} 👋
                  </h2>

                  <p>
                    Drivers, bookings aur platform activity ko
                    ek hi jagah se manage karo.
                  </p>
                </div>

                <div className="adminHeroStatus">
                  <i />
                  System online
                </div>
              </section>

              <section className="adminStatsGrid">
                <StatCard
                  icon="👥"
                  label="Customers"
                  value={stats?.customers}
                />

                <StatCard
                  icon="🚕"
                  label="Waiting Drivers"
                  value={waitingDrivers.length}
                  onClick={()=>openDriverSection("waiting")}
                />

                <StatCard
                  icon="✓"
                  label="Approved"
                  value={approvedDrivers.length}
                  onClick={()=>openDriverSection("approved")}
                />

                <StatCard
                  icon="⊘"
                  label="Blocked"
                  value={blockedDrivers.length}
                  onClick={()=>openDriverSection("blocked")}
                />

                <StatCard
                  icon="▣"
                  label="Total Bookings"
                  value={stats?.bookings}
                  onClick={()=>setActiveSection("bookings")}
                />

                <StatCard
                  icon="⏳"
                  label="Pending Rides"
                  value={stats?.pendingBookings}
                />

                <StatCard
                  icon="🛣"
                  label="Active Rides"
                  value={stats?.activeBookings}
                />

                <StatCard
                  icon="🏁"
                  label="Completed"
                  value={stats?.completedBookings}
                />
              </section>

              <section className="adminDashboardGrid">
                <div className="adminPanel">
                  <div className="adminPanelHeading">
                    <div>
                      <span>DRIVER STATUS</span>
                      <h3>Waiting Drivers</h3>
                    </div>

                    <button
                      type="button"
                      onClick={()=>openDriverSection("waiting")}
                    >
                      View all
                    </button>
                  </div>

                  <div className="adminCompactList">
                    {waitingDrivers
                      .slice(0,5)
                      .map(driver=>{
                        const status=getDriverStatus(driver);

                        return(
                          <div
                            className="adminCompactRow"
                            key={driver._id}
                          >
                            <div className="adminDriverAvatar">
                              {driver.name?.charAt(0)?.toUpperCase()||"D"}
                            </div>

                            <div>
                              <strong>{driver.name}</strong>
                              <span>{getVehicleNumber(driver)}</span>
                            </div>

                            <em
                              className={`adminStatusBadge ${status.className}`}
                            >
                              {status.label}
                            </em>
                          </div>
                        );
                      })}

                    {waitingDrivers.length===0&&(
                      <p className="adminEmptyText">
                        No waiting drivers.
                      </p>
                    )}
                  </div>
                </div>

                <div className="adminPanel">
                  <div className="adminPanelHeading">
                    <div>
                      <span>RIDE ACTIVITY</span>
                      <h3>Latest Bookings</h3>
                    </div>

                    <button
                      type="button"
                      onClick={()=>setActiveSection("bookings")}
                    >
                      View all
                    </button>
                  </div>

                  <div className="adminCompactList">
                    {bookings.slice(0,5).map(ride=>(
                      <div
                        className="adminCompactRow booking"
                        key={ride._id}
                      >
                        <div className="adminDriverAvatar">
                          ↗
                        </div>

                        <div>
                          <strong>
                            {getLocationName(ride.pickup,"Pickup")}
                            {" → "}
                            {getLocationName(ride.dropoff,"Destination")}
                          </strong>

                          <span>
                            {ride.customer?.name||"Customer"}
                          </span>
                        </div>

                        <em
                          className={`adminRideBadge ${
                            ride.status||"pending"
                          }`}
                        >
                          {ride.status||"pending"}
                        </em>
                      </div>
                    ))}

                    {bookings.length===0&&(
                      <p className="adminEmptyText">
                        No bookings found.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}

          {activeSection==="withdrawals"&&(
            <section className="adminPanel adminFullPanel">
              <div className="adminPanelHeading driverHeading">
                <div>
                  <span>DRIVER WALLET</span>
                  <h3>Withdrawal Requests</h3>
                  <p>
                    Approve, reject aur bank/UPI transfer complete hone ke baad
                    Paid mark karo.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={()=>loadWithdrawals(withdrawalFilter)}
                  disabled={withdrawalLoading}
                >
                  {withdrawalLoading?"Loading...":"↻ Refresh"}
                </button>
              </div>

              <div className="adminFilterTabs">
                {["all","pending","approved","paid","rejected"].map(status=>(
                  <button
                    type="button"
                    key={status}
                    className={withdrawalFilter===status?"active":""}
                    onClick={()=>setWithdrawalFilter(status)}
                  >
                    {status}
                  </button>
                ))}
              </div>

              <div className="adminCompactList">
                {withdrawals.length?withdrawals.map(item=>{
                  const payout=item?.payoutSnapshot||{};
                  const busy=withdrawalBusyId===item._id;

                  return(
                    <div className="adminCompactRow booking adminWithdrawalRow" key={item._id}>
                      <div className="adminDriverAvatar">₹</div>

                      <div style={{flex:1}}>
                        <strong>
                          {item?.driver?.name||"Driver"} — ₹{Number(item.amount||0).toFixed(0)}
                        </strong>

                        <span>
                          {item.payoutMethod==="upi"
                            ?`UPI: ${payout.upiId||"Not available"}`
                            :`Bank: ${payout.bankName||""} ${payout.accountNumberMasked||""} • ${payout.ifscCode||""}`}
                        </span>

                        <span>
                          Requested: {item.requestedAt?new Date(item.requestedAt).toLocaleString("en-IN"):"—"}
                        </span>

                        {item.payoutReference&&(
                          <span>
                            Ref: {item.payoutReference}
                          </span>
                        )}
                      </div>

                      <em className={`adminRideBadge ${item.status||"pending"}`}>
                        {item.status||"pending"}
                      </em>

                      <div className="adminWithdrawalActions">
                        {item.status==="pending"&&(
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={()=>updateWithdrawal(item,"approve")}
                            >
                              Approve
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={()=>updateWithdrawal(item,"reject")}
                            >
                              Reject
                            </button>
                          </>
                        )}

                        {item.status==="approved"&&(
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={()=>updateWithdrawal(item,"paid")}
                            >
                              Mark Transferred
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={()=>updateWithdrawal(item,"reject")}
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                }):(
                  <p className="adminEmptyText">
                    {withdrawalLoading
                      ?"Withdrawal requests load ho rahi hain..."
                      :"Is filter me koi withdrawal request nahi hai."}
                  </p>
                )}
              </div>
            </section>
          )}

          {activeSection==="drivers"&&(
            <section className="adminPanel adminFullPanel">
              <div className="adminPanelHeading driverHeading">
                <div>
                  <span>DRIVER CONTROL</span>
                  <h3>Manage Drivers</h3>

                  <p>
                    Approve, warn, block aur unblock drivers.
                  </p>
                </div>

                <div className="adminDriverTools">
                  <input
                    type="search"
                    value={driverSearch}
                    placeholder="Search name, phone, vehicle..."
                    onChange={event=>
                      setDriverSearch(event.target.value)
                    }
                  />

                  <select
                    value={driverFilter}
                    onChange={event=>
                      setDriverFilter(event.target.value)
                    }
                  >
                    <option value="waiting">
                      Waiting approval
                    </option>

                    <option value="approved">
                      Approved drivers
                    </option>

                    <option value="all">
                      All drivers
                    </option>

                    <option value="blocked">
                      Blocked
                    </option>

                    <option value="warnings">
                      With warnings
                    </option>
                  </select>
                </div>
              </div>

              <section className="adminTestModePanel">
                <div className="adminTestModeHead">
                  <div>
                    <small>परीक्षण खाता नियंत्रण</small>
                    <h3>Driver Test Mode</h3>
                    <p>टेस्ट Driver पर प्लेटफॉर्म फीस का ₹100 लॉक बंद रहेगा। जरूरत हो तो केवल टेस्ट बकाया फीस ₹0 करें; Ride history और कुल कमाई नहीं मिटेगी।</p>
                  </div>
                  <span className="adminTestBadge">ADMIN ONLY</span>
                </div>

                <div className="adminTestModeControls">
                  <label>
                    टेस्ट Driver चुनें
                    <select value={testDriverId} onChange={event=>setTestDriverId(event.target.value)}>
                      <option value="">Driver चुनें</option>
                      {drivers.map(driver=>(
                        <option key={driver._id} value={driver._id}>
                          {driver.name||"Driver"} {driver.phone?("• "+driver.phone):""}
                        </option>
                      ))}
                    </select>
                  </label>

                  {(()=>{
                    const selectedDriver=drivers.find(driver=>String(driver._id)===String(testDriverId));
                    if(!selectedDriver)return null;
                    const mode=testModes[String(selectedDriver._id)]||{enabled:false};
                    const due=Math.max(0,Number(selectedDriver?.wallet?.commissionDue||0),Number(selectedDriver?.wallet?.cashCommissionDue||0));
                    const busy=testModeBusy===String(selectedDriver._id);
                    return(
                      <div className="adminTestModeSelected">
                        <div className="adminTestModeStatus">
                          <strong>{selectedDriver.name||"Driver"}</strong>
                          <span className={mode.enabled?"on":"off"}>{mode.enabled?"TEST MODE ON":"TEST MODE OFF"}</span>
                          <b>बकाया प्लेटफॉर्म फीस: ₹{Math.ceil(due)}</b>
                        </div>
                        <div className="adminTestModeButtons">
                          <button
                            type="button"
                            className={mode.enabled?"testOff":"testOn"}
                            disabled={busy}
                            onClick={()=>updateDriverTestMode(selectedDriver,!mode.enabled)}
                          >
                            {busy?"अपडेट हो रहा है…":mode.enabled?"Test Mode बंद करें":"Test Mode चालू करें"}
                          </button>
                          <button
                            type="button"
                            className="testReset"
                            disabled={busy||!mode.enabled||due<=0}
                            onClick={()=>resetDriverTestPlatformFee(selectedDriver)}
                          >
                            टेस्ट प्लेटफॉर्म फीस ₹0 करें
                          </button>
                          <button
                            type="button"
                            className="testHistoryReset"
                            disabled={busy||!mode.enabled}
                            onClick={()=>resetDriverTestHistory(selectedDriver)}
                          >
                            सारी Test History साफ करें
                          </button>
                        </div>
                        <small>Fee Reset केवल बकाया फीस ₹0 करता है। “सारी Test History साफ करें” past Ride/Earning/Payment records और wallet totals reset करता है; saved UPI/Bank/Profile सुरक्षित रहते हैं।</small>
                      </div>
                    );
                  })()}
                </div>
              </section>

              <div className="adminDriverGrid">
                {filteredDrivers.map(driver=>{
                  const status=getDriverStatus(driver);
                  const warnings=getDriverWarnings(driver);
                  const latestWarning=warnings[warnings.length-1];

                  const unblockPending=
                    driver?.unblockRequest?.status==="pending";

                  const isBusy=
                    busyDriverId===driver._id;

                  return(
                    <article
                      className="adminDriverCard"
                      key={driver._id}
                    >
                      <div className="adminDriverCardTop">
                        <div className="adminDriverIdentity">
                          <div className="adminLargeAvatar">
                            {driver.name?.charAt(0)?.toUpperCase()||"D"}
                          </div>

                          <div>
                            <h4>{driver.name}</h4>
                            <p>{driver.phone}</p>
                          </div>
                        </div>

                        <span
                          className={`adminStatusBadge ${status.className}`}
                        >
                          {status.label}
                        </span>
                      </div>

                      <div className="adminDriverMeta">
                        <div>
                          <span>Vehicle</span>
                          <strong>{getVehicleType(driver)}</strong>
                        </div>

                        <div>
                          <span>Number</span>
                          <strong>{getVehicleNumber(driver)}</strong>
                        </div>

                        <div>
                          <span>Warnings</span>
                          <strong>{warnings.length}</strong>
                        </div>

                        <div>
                          <span>Terms</span>

                          <strong>
                            {driver?.driverProfile?.termsAccepted && driver?.driverProfile?.termsAcceptedAt && driver?.driverProfile?.termsVersion === "2026-09-23"
                              ?"Accepted"
                              :"Not recorded"}
                          </strong>
                        </div>
                      </div>

                      {isDriverBlocked(driver)&&(
                        <div className="adminAlertBox blocked">
                          <strong>Block reason</strong>
                          <p>
                            {driver.blockReason||
                              "Reason not available"}
                          </p>
                        </div>
                      )}

                      {/* Warning: approved but docs not verified */}
                      {isDriverApproved(driver)&&!isDriverBlocked(driver)&&(()=>{
                        const h=getDocumentHealth(driver);
                        if(h.allVerified)return null;
                        return(
                          <div style={{
                            padding:"10px 12px",borderRadius:"8px",
                            background:"rgba(249,115,22,0.1)",
                            border:"1px solid rgba(249,115,22,0.35)",
                            fontSize:"12px",color:"#fb923c",marginBottom:"4px"
                          }}>
                            <strong>⚠ Documents Verified Nahi Hain</strong>
                            {h.missing.length>0&&<p style={{margin:"4px 0 0",fontSize:"11px",color:"#aaa"}}>Missing: {h.missing.join(", ")}</p>}
                            {h.rejected.length>0&&<p style={{margin:"4px 0 0",fontSize:"11px",color:"#f87171"}}>Rejected: {h.rejected.map(d=>d.documentType).join(", ")}</p>}
                            {h.pending.length>0&&<p style={{margin:"4px 0 0",fontSize:"11px",color:"#f5c518"}}>Pending review: {h.pending.length} document(s)</p>}
                          </div>
                        );
                      })()}

                      {latestWarning&&(
                        <div className="adminAlertBox warning">
                          <strong>Latest warning</strong>
                          <p>{latestWarning.message}</p>

                          <small>
                            {latestWarning.acknowledged
                              ?"Acknowledged"
                              :"Not acknowledged"}
                          </small>
                        </div>
                      )}

                      {unblockPending&&(
                        <div className="adminAlertBox request">
                          <strong>Unblock request</strong>

                          <p>
                            {driver.unblockRequest?.message||
                              "Driver requested unblock"}
                          </p>
                        </div>
                      )}

                      <div className="adminDriverActions">
                        <button
                          type="button"
                          disabled={isBusy}
                          style={{
                            background:"#2563eb",color:"#fff",
                            border:"none",borderRadius:"8px",
                            padding:"8px 14px",cursor:"pointer",
                            fontWeight:"bold",fontSize:"13px"
                          }}
                          onClick={()=>setDocDriver(driver)}
                        >
                          {(()=>{
                            const docs=driver?.driverProfile?.documents||[];
                            const verified=docs.filter(d=>d.verificationStatus==="verified").length;
                            const total=docs.length;
                            if(total===0)return"📄 Documents";
                            return`📄 Documents (${verified}/${total} verified)`;
                          })()}
                        </button>

                        {!isDriverApproved(driver)&&
                        !isDriverBlocked(driver)&&(
                          <>
                          <button
                            type="button"
                            disabled={isBusy}
                            className="approve"
                            onClick={()=>approveDriver(driver)}
                          >
                            {isBusy
                              ?"Approving..."
                              :"Approve"}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            className="reject"
                            onClick={()=>rejectDriver(driver)}
                          >
                            Reject
                          </button>
                          </>
                        )}

                        {/* Revoke if approved but docs not verified */}
                        {isDriverApproved(driver)&&!isDriverBlocked(driver)&&!getDocumentHealth(driver).allVerified&&(
                          <button
                            type="button"
                            disabled={isBusy}
                            style={{background:"#f97316",color:"#fff",border:"none",borderRadius:"8px",padding:"8px 14px",cursor:"pointer",fontWeight:"bold",fontSize:"13px"}}
                            onClick={()=>runDriverAction({
                              driver,
                              endpoint:"reject",
                              body:{reason:"Documents verify nahi hain — approval revoke kiya gaya."},
                              successMessage:"Approval revoke ho gaya"
                            })}
                          >
                            ⚠ Revoke Approval
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          className="warning"
                          onClick={()=>warnDriver(driver)}
                        >
                          Send Warning
                        </button>

                        {!isDriverBlocked(driver)?(
                          <button
                            type="button"
                            disabled={isBusy}
                            className="block"
                            onClick={()=>blockDriver(driver)}
                          >
                            Block
                          </button>
                        ):(
                          <button
                            type="button"
                            disabled={isBusy}
                            className="unblock"
                            onClick={()=>unblockDriver(driver)}
                          >
                            Unblock
                          </button>
                        )}

                        {unblockPending&&(
                          <button
                            type="button"
                            disabled={isBusy}
                            className="reject"
                            onClick={()=>
                              rejectUnblockRequest(driver)
                            }
                          >
                            Reject Request
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              {filteredDrivers.length===0&&(
                <div className="adminEmptyState">
                  <div>🚕</div>

                  <h3>
                    {driverFilter==="waiting"
                      ?"No drivers waiting for approval"
                      :"No matching drivers"}
                  </h3>

                  <p>
                    {driverFilter==="waiting"
                      ?"Sabhi drivers approve ho chuke hain."
                      :"Search ya filter change karke dobara dekho."}
                  </p>
                </div>
              )}
            </section>
          )}

          {activeSection==="bookings"&&(
            <section className="adminPanel adminFullPanel">
              <AdminTrialHistoryArchive onChanged={()=>Promise.all([loadAdminData?.(),loadBookings?.()])}/>
              <div className="adminPanelHeading bookingHeading">
                <div>
                  <span>RIDE MANAGEMENT</span>
                  <h3>All Bookings</h3>

                  <p>
                    Booking status aur assigned users dekho.
                  </p>
                </div>

                <div className="adminBookingFilters">
                  {bookingTabs.map(tab=>(
                    <button
                      type="button"
                      key={tab}
                      className={
                        bookingFilter===tab
                          ?"active"
                          :""
                      }
                      onClick={()=>setBookingFilter(tab)}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              <div className="adminBookingsTable">
                <div className="adminTableHeader">
                  <span>Route</span>
                  <span>Customer</span>
                  <span>Driver</span>
                  <span>Fare</span>
                  <span>Status</span>
                </div>

                {filteredBookings.map(ride=>(
                  <article
                    className="adminBookingRow"
                    key={ride._id}
                  >
                    <div>
                      <strong>
                        {getLocationName(ride.pickup,"Pickup")}
                        {" → "}
                        {getLocationName(ride.dropoff,"Destination")}
                      </strong>

                      <small>
                        {ride.travelDate
                          ?new Date(
                            ride.travelDate
                          ).toLocaleString("en-IN")
                          :"Date unavailable"}
                      </small>
                    </div>

                    <span>
                      {ride.customer?.name||"Unknown"}

                      <small>
                        {ride.customer?.phone||
                          ride.customerPhone||
                          ""}
                      </small>
                    </span>

                    <span>
                      {ride.driver?.name||"Not assigned"}

                      <small>
                        {ride.driver?.driverProfile?.vehicle
                          ?.registrationNumber||
                          ride.driver?.vehicleNumber||
                          ""}
                      </small>
                    </span>

                    <strong>
                      {getRideFare(ride)}
                    </strong>

                    <div>
                      <em
                        className={`adminRideBadge ${
                          ride.status||"pending"
                        }`}
                      >
                        {ride.status||"pending"}{explicitTestRide(ride)?" · TEST":""}
                      </em>
                      <small>{adminReceiptLabel(ride)}</small>

                      <button
                        type="button"
                        onClick={()=>
                          setOpenBookingId(
                            openBookingId===ride._id
                              ?""
                              :ride._id
                          )
                        }
                        style={{
                          display:"block",
                          marginTop:"8px",
                          cursor:"pointer"
                        }}
                      >
                        {openBookingId===ride._id
                          ?"Hide Details"
                          :"Full Details"}
                      </button>
                    </div>

                    {openBookingId===ride._id&&(
                      <div
                        style={{
                          gridColumn:"1 / -1",
                          display:"grid",
                          gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))",
                          gap:"14px",
                          width:"100%",
                          padding:"16px",
                          marginTop:"10px",
                          borderRadius:"14px",
                          background:"rgba(255,255,255,0.04)"
                        }}
                      >
                        <div>
                          <strong>
                            Customer Details
                          </strong>

                          <p>
                            Name: {ride.customer?.name||"Unknown"}
                          </p>

                          <p>
                            Phone: {ride.customer?.phone||ride.customerPhone||"Not available"}
                          </p>

                          <p>
                            Alternative Phone: {ride.customer?.alternativePhone||"Not available"}
                          </p>

                          <p>
                            Email: {ride.customer?.email||"Not available"}
                          </p>

                          <p>
                            Account: {ride.customer?.accountStatus||"active"}
                          </p>
                        </div>

                        <div>
                          <strong>
                            Driver Details
                          </strong>

                          <p>
                            Name: {ride.driver?.name||"Not assigned"}
                          </p>

                          <p>
                            Phone: {ride.driver?.phone||"Not available"}
                          </p>

                          <p>
                            Alternative Phone: {ride.driver?.alternativePhone||"Not available"}
                          </p>

                          <p>
                            Email: {ride.driver?.email||"Not available"}
                          </p>

                          <p>
                            Online: {ride.driver?.isOnline?"Yes":"No"}
                          </p>

                          <p>
                            Available: {ride.driver?.isAvailable?"Yes":"No"}
                          </p>

                          <p>
                            Vehicle: {ride.driver?getVehicleType(ride.driver):"Not assigned"}
                          </p>

                          <p>
                            Vehicle No.: {ride.driver?getVehicleNumber(ride.driver):"Not assigned"}
                          </p>
                        </div>

                        <div>
                          <strong>
                            Ride Details
                          </strong>

                          <p>
                            Booking ID: {ride._id}
                          </p>

                          <p>
                            Pickup: {getLocationName(ride.pickup,"Pickup")}
                          </p>

                          <p>
                            Drop: {getLocationName(ride.dropoff,"Destination")}
                          </p>

                          <p>
                            Passengers: {ride.passengers||ride.passengerCount||1}
                          </p>

                          <p>
                            Status: {ride.status||"pending"}
                          </p>

                          <p>
                            Fare: {getRideFare(ride)}
                          </p>
                          <p>Receipt: {adminReceiptLabel(ride)}</p>
                          {explicitTestRide(ride)&&<p>TEST ONLY</p>}

                          <p>
                            Date: {ride.travelDate?new Date(ride.travelDate).toLocaleString("en-IN"):"Date unavailable"}
                          </p>

                          <p>
                            Note: {ride.note||ride.customerNote||"No note"}
                          </p>
                        </div>
                      </div>
                    )}
                  </article>
                ))}

                {filteredBookings.length===0&&(
                  <div className="adminEmptyState">
                    <div>▣</div>
                    <h3>No bookings found</h3>

                    <p>
                      Is filter me koi booking available nahi hai.
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  onClick
}){
  const Tag=onClick?"button":"article";

  return(
    <Tag
      type={onClick?"button":undefined}
      className="adminStatCard"
      onClick={onClick}
    >
      <div>{icon}</div>

      <span>
        <small>{label}</small>
        <strong>{value??0}</strong>
      </span>
    </Tag>
  );
}

export default AdminDashboard;
