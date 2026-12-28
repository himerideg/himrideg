import React,{useEffect,useState} from "react";
import api from "../api";
export default function AssignedVehiclePhoto({bookingId,plate=""}) {
  const [url,setUrl]=useState("");
  useEffect(()=>{
    setUrl("");if(!bookingId)return;
    const controller=new AbortController();let blobUrl="";
    api.get(`/rides/${encodeURIComponent(bookingId)}/vehicle-photo`,{responseType:"blob",signal:controller.signal})
      .then(({data})=>{
        if(controller.signal.aborted||!String(data?.type||"").startsWith("image/"))return;
        blobUrl=URL.createObjectURL(data);setUrl(blobUrl);
      }).catch(()=>{});
    return()=>{controller.abort();if(blobUrl)URL.revokeObjectURL(blobUrl);};
  },[bookingId]);
  return <figure className="hrgV117VehiclePhoto">{url?<img src={url} alt={plate?`Verified assigned taxi ${plate}`:"Verified assigned taxi"}/>:<span>Verified vehicle photo unavailable</span>}{plate&&<figcaption>{plate}</figcaption>}</figure>;
}
