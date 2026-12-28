import React,{useEffect,useState} from "react";
import api from "../api";
import "./ride-workflow-v117.css";
export default function AdminDriverUpiVerification({driverId}) {
  const [methods,setMethods]=useState([]);
  const [selected,setSelected]=useState("");
  const [verifiedUpiId,setUpi]=useState("");
  const [proofReference,setProof]=useState("");
  const [ownershipVerified,setOwnership]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const load=async(signal)=>{
    if(!driverId)return;
    const {data}=await api.get(`/admin/drivers/${encodeURIComponent(driverId)}/payout-methods`,{signal});
    if(!data?.success)throw Error(data?.message||"Verification methods unavailable");
    setMethods(Array.isArray(data.data?.methods)?data.data.methods.filter(m=>m.type==="upi"):[]);
  };
  useEffect(()=>{
    const controller=new AbortController();setError("");setNotice("");setSelected("");setUpi("");setProof("");setOwnership(false);
    load(controller.signal).catch(e=>{if(!controller.signal.aborted)setError(e?.response?.data?.message||"UPI verification data unavailable")});
    return()=>controller.abort();
  },[driverId]);
  const verify=async()=>{
    if(!selected||!ownershipVerified||!verifiedUpiId.trim()||!proofReference.trim()||busy)return;
    if(!window.confirm("Only verify after independently confirming the driver owns the exact UPI address. Continue?"))return;
    setBusy(true);setError("");setNotice("");
    try{
      const {data}=await api.patch(`/admin/drivers/${encodeURIComponent(driverId)}/payout-methods/${encodeURIComponent(selected)}/verify`,{
        ownershipVerified:true,verifiedUpiId:verifiedUpiId.trim(),proofReference:proofReference.trim()
      });
      if(!data?.success)throw Error(data?.message||"Verification not saved");
      setUpi("");setProof("");setOwnership(false);setSelected("");setNotice("UPI ownership verification saved by server.");await load();
    }catch(e){setError(e?.response?.data?.message||e.message||"Unable to verify UPI ownership.");}
    finally{setBusy(false);}
  };
  return <section className="hrgV117AdminUpi">
    <h3>Assigned driver UPI verification</h3>
    <p>Only independently verified driver UPI methods may collect ride fare. Stored account values remain masked. This does not change the Razorpay platform-fee destination.</p>
    {methods.length?methods.map(method=><div className="hrgV117UpiMethod" key={method.id}><span>{method.maskedUpi||"Masked UPI"} {method.isPrimary?" · Primary":""}</span><strong>{method.verified?"Verified":"Not verified"}</strong>{!method.verified&&<button type="button" onClick={()=>{setSelected(method.id);setUpi("");setProof("");setOwnership(false)}}>Verify ownership</button>}</div>):<small>No UPI methods available to verify.</small>}
    {selected&&<div className="hrgV117AdminVerificationForm"><label>UPI address confirmed independently <input type="text" value={verifiedUpiId} onChange={e=>setUpi(e.target.value)} autoComplete="off"/></label><label>Verification audit reference (not financial credentials)<input value={proofReference} onChange={e=>setProof(e.target.value)} maxLength={100} autoComplete="off"/></label><label><input type="checkbox" checked={ownershipVerified} onChange={e=>setOwnership(e.target.checked)}/> I independently confirmed ownership of the exact UPI address.</label><button type="button" disabled={!ownershipVerified||!verifiedUpiId.trim()||!proofReference.trim()||busy} onClick={verify}>Save verified ownership</button><button type="button" disabled={busy} onClick={()=>{setSelected("");setUpi("");setProof("");setOwnership(false)}}>Cancel</button></div>}
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}
