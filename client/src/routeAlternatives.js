const finitePoint = (p) => {
  const pair=Array.isArray(p)?p:[p?.latitude??p?.lat,p?.longitude??p?.lng??p?.lon];
  if (pair[0]==null||pair[1]==null)return null;
  const [lat,lng]=pair.map(Number);
  return Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180?[lat,lng]:null;
};
export function normalizeRouteOptions(result) {
  const values=[result,...(Array.isArray(result?.alternatives)?result.alternatives:[])];
  const seen=new Set(),routes=[];
  for(const value of values){
    const coordinates=(Array.isArray(value?.coordinates)?value.coordinates:[]).map(finitePoint).filter(Boolean);
    const distanceKm=Number(value?.distanceKm),durationMinutes=Number(value?.durationMinutes);
    if(coordinates.length<2||!Number.isFinite(distanceKm)||distanceKm<=0||!Number.isFinite(durationMinutes)||durationMinutes<=0)continue;
    const key=JSON.stringify(coordinates);
    if(seen.has(key))continue;seen.add(key);
    routes.push({id:String(value.id||""),coordinates,distanceKm,durationMinutes,provider:value.provider||result.provider||"",label:String(value.label||value.summary||"").trim()});
  }
  return routes;
}
