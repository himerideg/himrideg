// Mongo filter factories and pure rules for scheduled/instant availability.
const DAY=24*60*60*1000,HOUR=60*60*1000;
const WORKFLOW_VERSION="2026-12-28";
const ACTIVE=["pending","searching_driver","driver_assigned","accepted","fare_offered","negotiating","fare_accepted","driver_arriving","driver_arrived","started"];
const BEFORE_START=ACTIVE.filter(s=>s!=="started");
const unaccepted=["pending","searching_driver"];
const asTime=d=>new Date(d).getTime();
const isUpcoming=b=>b?.bookingMode==="schedule" && !b.scheduleActivatedAt && !["driver_arriving","driver_arrived","started","completed","cancelled","expired"].includes(b.status);
const physicalFilter=()=>({$or:[{bookingMode:{$ne:"schedule"}},{scheduleActivatedAt:{$ne:null}},{status:{$in:["driver_arriving","driver_arrived","started"]}}]});
const notExpired=(now=new Date())=>({historyArchivedAt:null,$or:[{bookingMode:{$ne:"schedule"},createdAt:{$gt:new Date(+now-DAY)}},{bookingMode:"schedule",travelDate:{$gt:new Date(+now-DAY)}}]});
const dueForExpiration=(now=new Date())=>({historyArchivedAt:null,rideWorkflowVersion:WORKFLOW_VERSION,$or:[{bookingMode:{$ne:"schedule"},driver:null,status:{$in:unaccepted},createdAt:{$lte:new Date(+now-DAY)}},{bookingMode:"schedule",status:{$in:BEFORE_START},travelDate:{$lte:new Date(+now-DAY)},startedAt:null}]});
const activeForCustomer=(customer,exclude=null)=>({historyArchivedAt:null,customer,...(exclude?{_id:{$ne:exclude}}:{}),$or:[{$and:[{status:{$in:ACTIVE}},physicalFilter()]},{status:"completed",paymentStatus:{$ne:"paid"},rideReleased:{$ne:true},customerReleasedAt:null,customerPayLaterAt:null}]});
const activeForDriver=driver=>({historyArchivedAt:null,driver,$or:[{$and:[{status:{$in:ACTIVE}},physicalFilter()]},{status:"completed",paymentStatus:{$ne:"paid"},rideReleased:{$ne:true},driverReleasedUnpaidAt:null},{status:"completed",paymentStatus:"paid","payment.gateway":{$in:["driver_upi","cash"]},"payment.transactionId":/^DIRECT_UPI/,walletSettlementStatus:{$ne:"settled"}}]});
const reserveFilter=(driver,now=new Date(),exclude)=>({historyArchivedAt:null,driver,bookingMode:"schedule",...(exclude?{_id:{$ne:exclude}}:{}),status:{$in:BEFORE_START},travelDate:{$gt:new Date(+now-DAY),$lte:new Date(+now+HOUR)}});
const expireAt=(bookingMode,date,now=new Date())=>new Date(+(bookingMode==="schedule"?date:now)+DAY);
const scheduleValid=(date,now=new Date())=>Number.isFinite(asTime(date))&&asTime(date)>+now;
module.exports={DAY,HOUR,WORKFLOW_VERSION,ACTIVE,BEFORE_START,unaccepted,isUpcoming,physicalFilter,notExpired,dueForExpiration,activeForCustomer,activeForDriver,reserveFilter,expireAt,scheduleValid};
