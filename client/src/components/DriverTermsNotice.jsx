import React,{useEffect,useState} from 'react';
import api from '../api';
export default function DriverTermsNotice(){
  const [terms,setTerms]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[checked,setChecked]=useState(false);
  useEffect(()=>{let live=true; api.get('/driver/terms').then(r=>{if(live)setTerms(r.data.data);}).catch(()=>{});return()=>{live=false;};},[]);
  if(!terms||terms.accepted)return null;
  async function accept(){setBusy(true);setMessage('');try{const r=await api.post('/driver/terms/accept',{accepted:true,version:terms.version});setTerms(r.data.data);}catch(e){setMessage(e?.response?.data?.message||'Unable to save. Please try again.');}finally{setBusy(false);}}
  return <section aria-label="Driver terms" style={{margin:'10px 12px',padding:'12px',border:'1px solid #a98026',borderRadius:12,background:'#252219',color:'#fff',display:'grid',gap:8}}><strong>Review Terms of Use</strong><a href="/terms/" target="_blank" rel="noopener noreferrer" style={{color:'#ffd36c'}}>Read the current HimRideG Terms</a><label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I have read and agree to the Terms of Use.</label><button type="button" disabled={!checked||busy} onClick={accept} style={{padding:'9px',background:'#f5c518',color:'#222',border:0,borderRadius:8}}>{busy?'Saving…':'Accept Terms'}</button>{message&&<span role="alert">{message}</span>}</section>;
}
