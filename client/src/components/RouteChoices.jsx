import React from "react";
import "./ride-workflow-v117.css";
const distance=v=>v<1?`${Math.round(v*1000)} m`:`${v.toFixed(1)} km`;
export default function RouteChoices({routes=[],selected=0,onSelect,label="Available routes"}) {
  if(routes.length<2)return null;
  return <div className="hrgV117RouteChoices" role="group" aria-label={label}>{routes.map((r,i)=><button type="button" key={i} aria-pressed={selected===i} onClick={()=>onSelect(i)}>{r.label||`Route ${i+1}`} · {distance(r.distanceKm)} · {Math.max(1,Math.round(r.durationMinutes))} min</button>)}</div>;
}
