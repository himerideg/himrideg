// All DB and external payment/push dependencies below are synthetic. No
// application server, Atlas connection, provider credentials, or dispatch.
const {test}=require("node:test"),assert=require("node:assert/strict"),Module=require("node:module");
const BID="111111111111111111111111",CID="222222222222222222222222",DID="333333333333333333333333",MID="444444444444444444444444",PID="555555555555555555555555";
let ride,direct,method,events,settlementAttempts,walletCredit,pushes;
const clone=v=>structuredClone(v);
const value=(row,key)=>key.split(".").reduce((x,k)=>x?.[k],row);
function match(row,query){return !!row&&Object.entries(query).every(([key,expected])=>{
 if(key==="$or")return expected.some(q=>match(row,q));
 if(key==="$and")return expected.every(q=>match(row,q));
 const v=value(row,key);
 if(expected===null)return v==null;
 if(expected&&typeof expected==="object"){
  if("$ne"in expected)return expected.$ne===null?v!=null:v!==expected.$ne;
  if("$nin"in expected)return !expected.$nin.includes(v);
  if("$in"in expected)return expected.$in.some(x=>x===null?v==null:x===v);
 }
 return expected===v;
});}
function set(row,changes){for(const [k,v] of Object.entries(changes)){const parts=k.split(".");let at=row;while(parts.length>1){const p=parts.shift();at[p]||={};at=at[p];}at[parts[0]]=v;}}
function doc(row,populate=false){if(!row)return null;const c=clone(row);if(populate)c.driver={_id:DID,name:"Synthetic Driver"};return Object.assign(c,{toObject(){const result={...this};delete result.toObject;return result;}});}
function query(resolve){let populated=false;return {sort(){return this},limit(){return this},lean(){return this},populate(){populated=true;return this},then(yes,no){return Promise.resolve(resolve(populated)).then(yes,no)}};}
const Booking={
 findById(id){return query(pop=>id===BID?doc(ride,pop):null)},
 async findOneAndUpdate(q,{$set}){if(!match(ride,q))return null;set(ride,$set);return doc(ride);}
};
const DriverPayoutMethod={find(q){return query(()=>match(method,q)?[clone(method)]:[])}};
const DirectDriverPayment={
 async findOne(q){return match(direct,q)?doc(direct):null},
 async findById(id){return id===PID?doc(direct):null},
 async findOneAndUpdate(q,{$setOnInsert,$set},opts){if(!direct&&opts?.upsert){direct={_id:PID,...$setOnInsert};return doc(direct);}if(!match(direct,q))return null;set(direct,$set||{});return doc(direct);},
 async updateOne(q,{$set}){if(match(direct,q))set(direct,$set);}
};
const original=Module._load;
Module._load=function(name,parent,...args){
 if(name.endsWith("/models/Booking"))return Booking;
 if(name.endsWith("/models/DriverPayoutMethod"))return DriverPayoutMethod;
 if(name.endsWith("/models/DirectDriverPayment"))return DirectDriverPayment;
 if(name.endsWith("/services/walletService"))return {async settleRidePayment(){++settlementAttempts;if(ride.walletSettlementStatus!=="settled"){++walletCredit;ride.walletSettlementStatus="settled";}return doc(ride)}};
 if(name.endsWith("/services/payoutDataProtectionService"))return {getPlainMethodData:async()=>({upiId:"synthetic@upi"}),maskUpi:()=>"sy***@upi"};
 if(name.endsWith("/services/pushNotificationService"))return {sendPushToUser:async(...a)=>pushes.push(a)};
 if(name.endsWith("/services/socketEventService"))return {emitCustomerEvent:(...a)=>events.push(a),emitDriverEvent:(...a)=>events.push(a)};
 if(name.endsWith("/utils/commissionPolicy"))return {commissionBreakdown:(fare)=>({commissionPercent:0,platformCommission:0,driverPayable:fare})};
 return original.call(this,name,parent,...args);
};
const c=require("../src/controllers/directDriverPaymentController");
Module._load=original;
const customer={role:"customer",_id:CID},driver={role:"driver",_id:DID};
function reset(rideOverrides={},methodOverrides={}){
 ride={_id:BID,bookingNumber:"SYNTHETIC",customer:CID,driver:DID,status:"completed",finalFare:0,fare:{finalFare:490},paymentMethod:"cash",paymentStatus:"pending",payment:{gateway:"",method:"cash",status:"pending"},walletSettlementStatus:"not_settled",...rideOverrides};
 direct=null;method={_id:MID,type:"upi",driver:DID,verified:true,isPrimary:true,...methodOverrides};
 events=[];pushes=[];settlementAttempts=0;walletCredit=0;
}
async function call(fn,user,body={},bookingId=BID){const result={status:200}; const res={status(n){result.status=n;return this},json(x){result.body=x;return this}};await fn({user,body,params:{bookingId}},res);return result;}
test("customer selects online; release only customer, no Paid or wallet credit, exact locked nested fare, one event per participant",async()=>{
 reset();const r=await call(c.requestDirectDriverPayment,customer);
 assert.equal(r.status,200);assert.equal(r.body.data.amount,490);assert.equal(r.body.data.status,"awaiting_driver_receipt");assert.equal(r.body.data.customerReleased,true);
 assert.equal(r.body.data.upiUrl,undefined);assert.equal(ride.paymentStatus,"pending");assert.equal(ride.paymentMethod,"online");assert.equal(ride.payment.gateway,"driver_upi");
 assert.equal(ride.rideReleased,undefined);assert.equal(walletCredit,0);assert.equal(events.length,2);assert.ok(events.every(x=>!x[2].upiId&&!x[2].upiUrl));
 const retry=await call(c.requestDirectDriverPayment,customer);assert.equal(retry.status,200);assert.equal(events.length,2);
});
test("assigned driver alone receives verified exact QR and can confirm; wrong role/amount refused; retries not double credit",async()=>{
 reset();await call(c.requestDirectDriverPayment,customer);
 const g=await call(c.getDirectDriverPaymentDetails,driver);assert.equal(g.status,200);assert.equal(g.body.data.verified,true);
 const u=new URL(g.body.data.upiUrl);assert.equal(u.searchParams.get("pa"),"synthetic@upi");assert.equal(u.searchParams.get("am"),"490.00");
 assert.equal((await call(c.getDirectDriverPaymentDetails,{role:"driver",_id:CID})).status,403);
 assert.equal((await call(c.confirmDirectDriverPayment,customer)).status,403);
 assert.equal((await call(c.confirmDirectDriverPayment,driver,{amount:0})).status,400);
 assert.equal(ride.paymentStatus,"pending");
 const r=await call(c.confirmDirectDriverPayment,driver,{amount:490});assert.equal(r.status,200);assert.equal(ride.paymentStatus,"paid");assert.equal(r.body.data.driverReleased,true);assert.equal(ride.paymentMethod,"online");assert.equal(ride.payment.gateway,"driver_upi");
 await call(c.confirmDirectDriverPayment,driver,{amount:490});assert.equal(walletCredit,1);assert.equal(events.filter(a=>a[1]==="payment:completed").length,2);
});
test("no QR or receipt on unverified method, another customer, uncompleted ride, other payment, or without intent",async()=>{
 reset({}, {verified:false});assert.equal((await call(c.requestDirectDriverPayment,customer)).status,409);assert.equal(direct,null);
 reset();assert.equal((await call(c.requestDirectDriverPayment,{role:"customer",_id:DID})).status,403);assert.equal((await call(c.confirmDirectDriverPayment,driver)).status,409);assert.equal((await call(c.getDirectDriverPaymentDetails,driver)).status,409);
 reset({status:"started"});assert.equal((await call(c.requestDirectDriverPayment,customer)).status,409);
 reset({cashReportedAt:new Date()});assert.equal((await call(c.requestDirectDriverPayment,customer)).status,409);
 reset({razorpayOrderId:"synthetic-order"});assert.equal((await call(c.requestDirectDriverPayment,customer)).status,409);
 reset();assert.equal((await call(c.requestDirectDriverPayment,customer,{bookingId:DID})).status,400);
 assert.equal(walletCredit,0);assert.equal(ride.paymentStatus,"pending");
});

test("explicit cash alternative requires both confirmations, is exclusive and idempotent",async()=>{
 reset();await call(c.requestDirectDriverPayment,customer);
 assert.equal((await call(c.confirmDirectDriverCash,driver,{amount:490})).status,400);
 assert.equal((await call(c.confirmDirectDriverCash,customer,{amount:490,confirmCashInstead:true,noOnlineReceipt:true})).status,403);
 const body={amount:490,confirmCashInstead:true,noOnlineReceipt:true};
 assert.equal((await call(c.confirmDirectDriverCash,driver,body)).status,200);
 assert.equal(ride.paymentMethod,"cash");assert.equal(ride.paymentStatus,"paid");assert.equal(direct.status,"cancelled");
 assert.equal((await call(c.confirmDirectDriverCash,driver,body)).status,200);
 assert.equal((await call(c.confirmDirectDriverPayment,driver,{amount:490})).status,409);
 assert.equal(walletCredit,1);
});
