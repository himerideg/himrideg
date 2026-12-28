import {test} from "node:test";
import assert from "node:assert/strict";
import {canOpenSettlement,cashReported,customerReleased,directPending,driverReleased,dueFare,isUpcomingScheduled,isReservedScheduled,istInput,isoFromIstInput,isFutureSchedule,scheduleReminderLabel} from "../src/rideWorkflow.js";
import {normalizeRouteOptions} from "../src/routeAlternatives.js";
const now=Date.parse("2026-12-28T06:00:00Z");
const future={bookingMode:"schedule",travelDate:new Date(now+3600000).toISOString(),status:"fare_accepted"};
test("future or overdue unactivated schedule separate; activation and terminals not upcoming",()=>{
 assert.equal(isUpcomingScheduled(future,now),true);
 assert.equal(isReservedScheduled(future,now),true);
 assert.equal(isUpcomingScheduled({...future,travelDate:new Date(now-1000).toISOString()},now),true);
 assert.equal(isUpcomingScheduled({...future,scheduleActivatedAt:new Date(now).toISOString()},now),false);
 assert.equal(isUpcomingScheduled({...future,status:"cancelled"},now),false);
 assert.equal(isReservedScheduled({...future,travelDate:new Date(now+3601000).toISOString()},now),false);
 assert.match(scheduleReminderLabel({...future,travelDate:new Date(now+5*3600000).toISOString()},now),/5 hours/);
});
test("IST conversion exact and invalid/past rejected",()=>{
 assert.equal(isoFromIstInput("2026-12-28T11:30"),"2026-12-28T06:00:00.000Z");
 assert.equal(istInput("2026-12-28T06:00:00.000Z"),"2026-12-28T11:30");
 assert.equal(isoFromIstInput("2026-02-30T11:30"),"");
 assert.equal(isFutureSchedule("2026-12-28T06:00:00.000Z",now),false);
 assert.equal(isFutureSchedule("2026-12-28T06:01:00.000Z",now),true);
});
const completed={status:"completed",fareStatus:"fare_accepted",fare:{finalFare:490},paymentStatus:"pending"};
test("payment due uses locked actual fare, not stale offer; pre-completion cannot pay",()=>{
 assert.equal(dueFare({...completed,paymentDueAmount:null}),490);
 assert.equal(dueFare({...completed,paymentDueAmount:120}),120);
 assert.equal(canOpenSettlement(completed),true);
 assert.equal(canOpenSettlement({...completed,status:"started"}),false);
 assert.equal(canOpenSettlement({...completed,paymentStatus:"paid"}),false);
 assert.equal(canOpenSettlement({...completed,fare:{finalFare:0},driverOfferedFare:500}),false);
});
test("direct or cash reporting separate release from receipt",()=>{
 const online={...completed,payment:{gateway:"driver_upi",status:"pending"},customerReleasedAt:new Date(now)};
 assert.equal(directPending(online),true);assert.equal(customerReleased(online),true);assert.equal(driverReleased(online),false);
 const cash={...completed,cashReportedAt:new Date(now),rideReleased:true};
 assert.equal(cashReported(cash),true);assert.equal(customerReleased(cash),true);assert.equal(driverReleased(cash),true);
 assert.equal(cashReported({...cash,paymentStatus:"paid"}),false);
});
test("only provider-returned valid nonduplicate route alternatives",()=>{
 const primary={id:"a",coordinates:[[32.1,76.5],[32.2,76.6]],distanceKm:10,durationMinutes:20,provider:"google"};
 const secondary={id:"b",coordinates:[[32.1,76.5],[32.11,76.55],[32.2,76.6]],distanceKm:11,durationMinutes:25};
 const routes=normalizeRouteOptions({...primary,alternatives:[primary,secondary,{...secondary,coordinates:[[null,76.5]]}]});
 assert.equal(routes.length,2);assert.equal(routes[1].id,"b");assert.equal(routes[1].label,"");assert.equal(routes[1].provider,"google");
});
test("admin fare shows actual final 490 despite zero estimate or top-level zero, and does not conflate paid",async()=>{
 const {adminFareLabel,adminReceiptLabel,lockedFare}=await import("../src/rideWorkflow.js");
 const ride={status:"completed",fareStatus:"fare_accepted",estimatedFare:0,finalFare:0,fare:{estimatedFare:0,finalFare:490},paymentStatus:"pending"};
 assert.equal(lockedFare(ride),490);assert.match(adminFareLabel(ride),/490/);
 assert.equal(adminReceiptLabel(ride),"Not confirmed");
 assert.equal(adminReceiptLabel({...ride,paymentStatus:"paid"}),"Paid");
 assert.equal(adminFareLabel({...ride,fare:{finalFare:0}}),"Final fare unavailable");
 assert.match(adminFareLabel({status:"pending",estimatedFare:240}),/^Estimated/);
});
