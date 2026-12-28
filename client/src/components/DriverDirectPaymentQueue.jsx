import React,{useEffect,useRef,useState} from "react";
import QRCode from "qrcode";
import api from "../api";
import socket from "../socket";
import {directPending,rideId} from "../rideWorkflow";
import "./ride-workflow-v117.css";
const money=v=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(v)||0);
export default function DriverDirectPaymentQueue({rides=[],driverId,onReceipt,activeRideId=""}) {
  const pending=rides.filter(r=>directPending(r)&&String(r?.driver?._id||r?.driver?.id||r?.driver||r?.driverId||"")===String(driverId));
  const [id,setId]=useState("");
  const [details,setDetails]=useState(null);
  const [qr,setQr]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState("");
  const seen=useRef(new Set());
  const current=useRef("");
  current.current=id;
  useEffect(()=>{
    const handle=event=>{
      const bid=String(event?.bookingId||event?.data?.bookingId||"");
      if(!bid||seen.current.has(bid))return;
      if(activeRideId&&activeRideId!==bid){onReceipt?.();return;}
      seen.current.add(bid);setId(bid);
    };
    socket.on("payment:direct-driver-intent",handle);
    return()=>socket.off("payment:direct-driver-intent",handle);
  },[activeRideId,onReceipt]);
  useEffect(()=>{
    if(id || activeRideId) return;
    const r=pending.find(r=>!seen.current.has(rideId(r)));
    if(r){seen.current.add(rideId(r));setId(rideId(r));}
  },[id,activeRideId,pending.map(rideId).join("|")]);
  useEffect(()=>{
    if(!id){setQr("");setDetails(null);return;}
    const controller=new AbortController();
    setBusy("load");setDetails(null);setQr("");setError("");
    (async()=>{
      try{
        const {data}=await api.get(`/payments/${encodeURIComponent(id)}/direct-driver`,{signal:controller.signal});
        const d=data?.data;
        if(!data?.success||!d?.upiUrl||!String(d.upiUrl).startsWith("upi://pay?")||!Number.isFinite(Number(d.amount))||Number(d.amount)<=0)throw new Error(data?.message||"Assigned driver UPI is unavailable");
        const url=new URL(d.upiUrl);
        if(!url.searchParams.get("pa")||url.searchParams.get("pa")!==String(d.upiId)||Number(url.searchParams.get("am"))!==Number(d.amount))throw new Error("UPI payee or amount does not match the server.");
        const image=await QRCode.toDataURL(d.upiUrl,{margin:3,width:360,errorCorrectionLevel:"M"});
        if(!controller.signal.aborted){setDetails(d);setQr(image);}
      }catch(e){if(!controller.signal.aborted)setError(e?.response?.data?.message||e.message||"QR unavailable.");}
      finally{if(!controller.signal.aborted)setBusy("");}
    })();
    return()=>controller.abort();
  },[id]);
  const confirm=async()=>{
    if(!id||!details||busy||!window.confirm(`Have you received ${money(details.amount)} in your own account? Confirm only after checking your actual receipt.`))return;
    const bid=id;setBusy("confirm");setError("");
    try{
      const {data}=await api.post(`/payments/${encodeURIComponent(bid)}/direct-driver/confirm`,{});
      if(!data?.success)throw new Error(data?.message||"Receipt not confirmed");
      await onReceipt?.();if(current.current===bid)setId("");
    }catch(e){setError(e?.response?.data?.message||e.message||"Receipt confirmation failed.");}
    finally{setBusy("");}
  };
  return <>
    {!id&&!activeRideId&&pending.length>0&&<section className="hrgV117PendingReceipts"><strong>Online receipts pending</strong>{pending.map(r=><button type="button" key={rideId(r)} onClick={()=>setId(rideId(r))}>Open driver QR · {money(r?.finalFare??r?.fare?.finalFare)}</button>)}</section>}
    {id&&<div className="paymentModalOverlay v60PaymentOverlay"><section className="paymentModal compactPaymentModal v60PaymentModal hrgV117Settlement" role="dialog" aria-modal="true" aria-label="Assigned driver payment QR"><header className="hrgV117SheetHeader"><strong>Driver UPI QR</strong><button type="button" disabled={busy==="confirm"} onClick={()=>setId("")} aria-label="Close QR">×</button></header>
      {details&&<><strong className="hrgV117QrAmount">{money(details.amount)}</strong><span>{details.driverName||"Assigned driver"}</span>{qr&&<img className="hrgV117DriverQr" src={qr} alt="Assigned driver UPI QR code"/>}<small>{details.maskedUpi||details.upiId}</small><p>Ask the customer to scan this QR. Check your own account before confirming receipt.</p><button type="button" className="v60PaymentAction primary" disabled={Boolean(busy)} onClick={confirm}>{busy==="confirm"?"Confirming…":"Payment Received"}</button></>}
      {busy==="load"&&<p>Loading assigned UPI details…</p>}{error&&<p role="alert" className="paymentErrorBox">{error}</p>}
    </section></div>}
  </>;
}
