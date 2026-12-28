// Fail closed on simultaneous new-ride creation/reservation, without relying
// on optional Redis. Mongo unique _id is the cross-instance lock authority.
const crypto=require("crypto"),Lease=require("../models/RideMutationLease");
async function withActorLock(key,fn){
 const token=crypto.randomUUID(),now=new Date();
 let claimed;
 try{claimed=await Lease.findOneAndUpdate({_id:key,expiresAt:{$lte:now}},{$set:{token,expiresAt:new Date(+now+120000)}},{upsert:true,new:true});}
 catch(e){if(e.code!==11000)throw e;}
 if(!claimed||claimed.token!==token)throw Object.assign(new Error("Ride reservation is updating. Please retry."),{statusCode:409,code:"RIDE_RESERVATION_BUSY"});
 try{return await fn();}finally{await Lease.deleteOne({_id:key,token}).catch(()=>{});}
}
module.exports={withActorLock};
