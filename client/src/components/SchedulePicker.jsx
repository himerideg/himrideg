import React,{useEffect,useState} from "react";
import {istInput,isoFromIstInput,isFutureSchedule} from "../rideWorkflow";
import "./ride-workflow-v117.css";
const ymd=(y,m,d)=>`${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
export default function SchedulePicker({value,onChange}) {
  const [clock,setClock]=useState(Date.now);
  const today=istInput(new Date(clock).toISOString()).slice(0,10);
  const current=istInput(value);
  const [selectedDate,setSelectedDate]=useState(current.slice(0,10)||today);
  const [time,setTime]=useState(current.slice(11)||"");
  const [view,setView]=useState(()=>{const [year,month]=(current||today).split("-").map(Number);return {year,month:month-1}});
  useEffect(()=>{const t=window.setInterval(()=>setClock(Date.now()),15000);return()=>window.clearInterval(t);},[]);
  useEffect(()=>{const next=istInput(value);if(next){setSelectedDate(next.slice(0,10));setTime(next.slice(11));}},[value]);
  const selected=isoFromIstInput(selectedDate+"T"+time),valid=isFutureSchedule(selected,clock);
  const startDay=new Date(Date.UTC(view.year,view.month,1)).getUTCDay();
  const days=new Date(Date.UTC(view.year,view.month+1,0)).getUTCDate();
  const currentMonth=today.slice(0,7);
  const nav=(direction)=>{const d=new Date(Date.UTC(view.year,view.month+direction,1));setView({year:d.getUTCFullYear(),month:d.getUTCMonth()});};
  function update(d,t){setSelectedDate(d);setTime(t);const iso=isoFromIstInput(d+"T"+t);onChange(isFutureSchedule(iso,Date.now())?iso:"");}
  return <section className="hrgV117SchedulePicker" aria-label="Schedule date and time in India">
    <strong>Pickup date and time (IST)</strong>
    <div className="hrgV117CalendarHeader"><button type="button" disabled={ymd(view.year,view.month,1).slice(0,7)<=currentMonth} onClick={()=>nav(-1)} aria-label="Previous month">‹</button><strong>{new Date(Date.UTC(view.year,view.month,1)).toLocaleString("en-IN",{month:"long",year:"numeric",timeZone:"UTC"})}</strong><button type="button" onClick={()=>nav(1)} aria-label="Next month">›</button></div>
    <div className="hrgV117CalendarGrid">{["Su","Mo","Tu","We","Th","Fr","Sa"].map(s=><small key={s}>{s}</small>)}{Array.from({length:startDay},(_,i)=><span key={"empty-"+i}/>)}{Array.from({length:days},(_,i)=>{let d=ymd(view.year,view.month,i+1);return <button key={d} type="button" disabled={d<today} aria-pressed={d===selectedDate} onClick={()=>update(d,time)}>{i+1}</button>})}</div>
    <label>Pickup time <input aria-label="Pickup time IST" type="time" required value={time} min={selectedDate===today?istInput(new Date(clock).toISOString()).slice(11):undefined} onChange={e=>update(selectedDate,e.target.value)}/></label>
    {!valid&&<small role="status">Choose a future date and time.</small>}
  </section>
}
