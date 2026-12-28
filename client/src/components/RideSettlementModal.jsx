import React,{useState} from "react";
import api from "../api";
import { canOpenSettlement,cashReported,directPending,dueFare,isCashSelected,lockedFare,paymentStatusOf,rideId } from "../rideWorkflow";
import "./ride-workflow-v117.css";

const money=v=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(v)||0);
export default function RideSettlementModal({booking,onBookingUpdate,onReleased,onClose,onPayLater}) {
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const id=rideId(booking), amount=dueFare(booking), paid=paymentStatusOf(booking)==="paid";
  const online=directPending(booking), cash=cashReported(booking), selected=isCashSelected(booking);
  async function action(kind,url,body) {
    if (!id || busy || paid) return;
    setBusy(kind); setError("");setNotice("");
    try {
      const {data}=await api.post(url,body);
      if (!data?.success) throw new Error(data?.message||"Request not confirmed by server.");
      const result=data.data||{};
      if (kind==="online") {
        if (result.status!=="awaiting_driver_receipt" || result.customerReleased!==true ||
          Number(result.amount)!==amount || String(result.bookingId)!==id) {
          throw new Error("Payment request was not confirmed for this fare. Refresh the ride.");
        }
        onBookingUpdate?.({...booking,...result.booking,bookingId:id,customerReleased:true,
          paymentStatus:"pending",paymentMethod:"online",paymentChoiceAfterRide:"online",
          payment:{...booking.payment,...result.booking?.payment,method:"online",gateway:"driver_upi",status:"pending"}});
        onReleased?.(id,"Scan the assigned driver's QR. Payment remains pending until the driver verifies receipt.");
      } else if(kind==="cash-select") {
        onBookingUpdate?.({...booking,...result.booking,bookingId:id,paymentStatus:result.paymentStatus||"pending",
          paymentMethod:"cash",paymentChoiceAfterRide:"cash",cashSelectedAt:result.cashSelectedAt||result.booking?.cashSelectedAt||new Date().toISOString()});
      } else if(kind==="cash-report") {
        if (result.rideReleased!==true || String(result.bookingId)!==id)
          throw new Error("Cash report not confirmed. Refresh the ride.");
        onBookingUpdate?.({...booking,...result,bookingId:id,customerReleased:true});
        onReleased?.(id,result.paymentStatus==="paid"?"Cash received confirmed by driver.":"Cash reported. Driver confirmation is pending.");
      } else {
        setNotice(data.message||"Reminder sent.");
      }
    } catch(e){setError(e?.response?.data?.message||e.message||"Unable to complete request.");}
    finally{setBusy("");}
  }
  return <div className="paymentModalOverlay v60PaymentOverlay"><section role="dialog" aria-modal="true" aria-label="Ride payment" className="paymentModal compactPaymentModal v60PaymentModal hrgV117Settlement">
    <header className="hrgV117SheetHeader"><strong>Ride Payment</strong><button type="button" onClick={onClose} disabled={Boolean(busy)} aria-label="Close payment">×</button></header>
    <div className="v60PaymentFare"><span>Final Fare</span><strong>{money(lockedFare(booking))}</strong></div>
    {amount!==lockedFare(booking)&&<div>Amount due: {money(amount)}</div>}
    {paid?<p className="v60PaymentState success">Payment received</p>:online?<><p className="v60PaymentState waiting">Online payment pending</p><p>Scan the assigned driver's QR and verify the name and amount in your UPI app. Only the driver can confirm receipt.</p></>:cash?<><p className="v60PaymentState waiting">Cash reported · driver receipt pending</p><button type="button" disabled={Boolean(busy)} onClick={()=>action("remind","/payments/cash-reminder",{bookingId:id})}>Remind driver</button></>:canOpenSettlement(booking)?selected?<><p>Give {money(amount)} cash to your assigned driver.</p><button type="button" className="v60PaymentAction primary" disabled={Boolean(busy)} onClick={()=>action("cash-report","/payments/cash-report",{bookingId:id})}>{busy==="cash-report"?"Reporting…":"Cash given"}</button><small>Reporting cash releases the ride. It does not mark payment received.</small></>:<><button type="button" className="v60PaymentAction primary" disabled={Boolean(busy)} onClick={()=>action("online",`/payments/${encodeURIComponent(id)}/direct-driver/intent`,{})}>{busy==="online"?"Requesting driver QR…":"Pay Online"}</button><button type="button" className="v60PaymentAction secondary" disabled={Boolean(busy)} onClick={()=>action("cash-select","/payments/cash-select",{bookingId:id})}>Cash Payment</button><small>Online fare goes directly to the assigned driver. No payment is marked received by selecting a method.</small></>:<p>Payment becomes available after ride completion.</p>}
    {!paid&&!online&&!cash&&onPayLater&&<button type="button" className="v60PaymentAction secondary" disabled={Boolean(busy)} onClick={onPayLater}>Pay later</button>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="paymentErrorBox">{error}</p>}
  </section></div>
}
