const {test}=require("node:test"),a=require("node:assert/strict"),p=require("../src/utils/rideLifecyclePolicy");
const now=new Date("2026-12-28T10:00:00Z"),day=p.DAY,hour=p.HOUR;
test("future schedule not active until explicit activation; legacy started is physical",()=>{
 a.equal(p.isUpcoming({bookingMode:"schedule",status:"fare_accepted",scheduleActivatedAt:null}),true);
 a.equal(p.isUpcoming({bookingMode:"schedule",status:"fare_accepted",scheduleActivatedAt:now}),false);
 a.equal(p.isUpcoming({bookingMode:"schedule",status:"started"}),false);
});
test("expiration only unaccepted now and not-started schedule after 24h",()=>{
 a.equal(p.dueForExpiration(now).rideWorkflowVersion,p.WORKFLOW_VERSION);
 const [instant,schedule]=p.dueForExpiration(now).$or;
 a.equal(+instant.createdAt.$lte,+now-day);a.deepEqual(instant.status.$in,["pending","searching_driver"]);a.equal(instant.driver,null);
 a.equal(+schedule.travelDate.$lte,+now-day);a.equal(schedule.startedAt,null);a.ok(!schedule.status.$in.includes("started"));
});
test("reservation one hour prior; dates must be in future",()=>{
 const q=p.reserveFilter("driver",now,"other");
 a.equal(+q.travelDate.$lte,+now+hour);a.equal(+q.travelDate.$gt,+now-day);
 a.equal(q._id.$ne,"other");a.equal(p.scheduleValid(now,now),false);a.equal(p.scheduleValid("invalid",now),false);
 a.equal(p.scheduleValid(new Date(+now+hour),now),true);
 a.equal(+p.expireAt("schedule",new Date(+now+hour)),+now+hour+day);
});
