// Direct fare payments never call a payment gateway. Driver receipt alone
// changes Pending to Paid; a customer request releases only the customer UI.
const Booking = require("../models/Booking");
const DriverPayoutMethod = require("../models/DriverPayoutMethod");
const DirectDriverPayment = require("../models/DirectDriverPayment");
const walletService = require("../services/walletService");
const { getPlainMethodData, maskUpi } = require("../services/payoutDataProtectionService");
const { sendPushToUser } = require("../services/pushNotificationService");
const { emitCustomerEvent, emitDriverEvent } = require("../services/socketEventService");
const { commissionBreakdown } = require("../utils/commissionPolicy");

const idOf = value => String(value?._id || value?.id || value || "");
const positiveFare = booking => {
  // Do not substitute estimated/initial quoted fare. Legacy documents may
  // have top-level zero while the actual locked amount is nested.
  const top = Number(booking?.finalFare);
  const nested = Number(booking?.fare?.finalFare);
  return Number.isFinite(top) && top > 0 ? top : Number.isFinite(nested) && nested > 0 ? nested : 0;
};
const fail = (statusCode, code, message) => Object.assign(new Error(message), {statusCode, code});
function sendError(res,error) {
  return res.status(error.statusCode || 500).json({success:false,code:error.code || "DIRECT_PAYMENT_ERROR",message:error.statusCode ? error.message : "Direct payment is unavailable. Please retry."});
}
function validateBooking(booking) {
  if (!booking) throw fail(404,"BOOKING_NOT_FOUND","Booking not found.");
  if (booking.historyArchivedAt) throw fail(409,"TRIAL_HISTORY_ARCHIVED","This trial ride is archived. Contact admin for receipt review.");
  if (booking.status !== "completed" || !idOf(booking.driver) || positiveFare(booking) <= 0)
    throw fail(409,"RIDE_NOT_COMPLETED","A completed ride with locked fare and assigned driver is required.");
}
function owner(req,booking,role) {
  if (!booking) throw fail(404,"BOOKING_NOT_FOUND","Booking not found.");
  if (role !== req.user?.role || idOf(booking[role]) !== idOf(req.user?._id))
    throw fail(403,"NOT_RIDE_PARTICIPANT","Access denied.");
}
function checkNoOtherPayment(booking) {
  if (booking.cashReportedAt || booking.cashSelectedAt && booking.paymentChoiceAfterRide === "cash" && booking.payment?.gateway !== "driver_upi")
    throw fail(409,"CASH_ALREADY_SELECTED","Cash is already selected or reported. Do not pay twice.");
  if (booking.razorpayOrderId || booking.razorpayPaymentId || booking.payment?.gateway === "razorpay")
    throw fail(409,"LEGACY_ONLINE_PENDING","A legacy online order exists; reconcile it before trying another payment.");
}
async function verifiedMethod(driver,methodId) {
  const filter = {driver:idOf(driver),type:"upi",verified:true};
  if (methodId) filter._id = methodId;
  const methods = await DriverPayoutMethod.find(filter).sort({isPrimary:-1,createdAt:1});
  for(const method of methods) {
    const plain = await getPlainMethodData(method);
    const upiId = String(plain?.upiId || "").trim().toLowerCase();
    if (/^[a-z0-9._-]{2,100}@[a-z0-9.-]{2,40}$/i.test(upiId)) return {method,upiId};
  }
  throw fail(409,"DRIVER_UPI_NOT_VERIFIED","Assigned driver has no verified UPI payment destination. Use a safe alternative.");
}
function payload(booking,direct,found) {
  const amount = positiveFare(booking);
  const params = new URLSearchParams({pa:found.upiId,pn:booking.driver?.name || "HimRideG Driver",am:amount.toFixed(2),cu:"INR",tn:"HimRideG ride "+(booking.bookingNumber || idOf(booking._id))});
  return {bookingId:idOf(booking._id),amount,driverName:booking.driver?.name || "HimRideG Driver",method:"online",paymentMethod:"online",gateway:"driver_upi",status:direct?.status === "claimed" ? "awaiting_driver_receipt" : direct?.status || "ready",paymentStatus:booking.paymentStatus,customerReleased:Boolean(booking.customerReleasedAt),customerReleasedAt:booking.customerReleasedAt || null,onlinePaymentRequestedAt:booking.onlinePaymentRequestedAt || null,maskedUpi:maskUpi(found.upiId),upiId:found.upiId,upiUrl:"upi://pay?"+params,verified:true};
}
function emit(fn,...args) { try { Promise.resolve(fn(...args)).catch(()=>{}); } catch(_){} }
function sendIntent(booking,amount) {
  const data = {bookingId:idOf(booking._id),amount,paymentMethod:"online",paymentStatus:"pending",status:"awaiting_driver_receipt",customerReleased:true,customerReleasedAt:booking.customerReleasedAt,onlinePaymentRequestedAt:booking.onlinePaymentRequestedAt};
  emit(emitDriverEvent,idOf(booking.driver),"payment:direct-driver-intent",data);
  emit(emitCustomerEvent,idOf(booking.customer),"payment:direct-driver-intent",data);
  sendPushToUser(idOf(booking.driver),{title:"Online payment requested",body:"Open your verified UPI QR and confirm only after actual receipt.",data:{type:"direct_driver_payment_requested",bookingId:idOf(booking._id),amount:String(amount)}}).catch(()=>{});
}
exports.getDirectDriverPaymentDetails = async (req,res) => {
  try {
    const booking = await Booking.findById(req.params.bookingId).populate("driver","name");
    owner(req,booking,req.user?.role === "driver" ? "driver" : "customer");
    validateBooking(booking);
    if (booking.paymentStatus === "paid") throw fail(409,"PAYMENT_COMPLETE","Payment is already complete.");
    checkNoOtherPayment(booking);
    const direct = await DirectDriverPayment.findOne({booking:booking._id});
    if (req.user.role === "driver" && !booking.onlinePaymentRequestedAt && !["claimed","awaiting_driver_receipt"].includes(direct?.status))
      throw fail(409,"CUSTOMER_HAS_NOT_REQUESTED_ONLINE","Customer has not requested online payment.");
    const found = await verifiedMethod(booking.driver,direct?.payoutMethod);
    if (direct && direct.amount !== positiveFare(booking)) throw fail(409,"FARE_MISMATCH","Payment needs review because the locked amount changed.");
    return res.json({success:true,data:payload(booking,direct,found)});
  } catch(error){return sendError(res,error);}
};
async function requestOnline(req,res) {
  try {
    // Route ID is authoritative; never let body redirect to another booking.
    const bookingId=req.params.bookingId;
    if (req.body?.bookingId && idOf(req.body.bookingId)!==idOf(bookingId)) throw fail(400,"BOOKING_MISMATCH","Booking IDs do not match.");
    const booking=await Booking.findById(bookingId).populate("driver","name");
    owner(req,booking,"customer");
    validateBooking(booking);
    if (booking.paymentStatus==="paid") throw fail(409,"PAYMENT_COMPLETE","Payment is already complete.");
    checkNoOtherPayment(booking);
    const driverId=idOf(booking.driver),amount=positiveFare(booking);
    const prior=await DirectDriverPayment.findOne({booking:booking._id});
    const found=await verifiedMethod(driverId,prior?.payoutMethod);
    let direct;
    try {
      direct=await DirectDriverPayment.findOneAndUpdate({booking:booking._id},{
        $setOnInsert:{booking:booking._id,customer:booking.customer,driver:driverId,method:"upi",amount,payoutMethod:found.method._id,destinationMasked:maskUpi(found.upiId),status:"ready"}
      },{upsert:true,new:true,setDefaultsOnInsert:true});
    } catch(e) {
      if(e.code!==11000) throw e;
      direct=await DirectDriverPayment.findOne({booking:booking._id});
    }
    if (!direct || idOf(direct.driver)!==driverId || direct.amount!==amount ||
      direct.payoutMethod && idOf(direct.payoutMethod)!==idOf(found.method._id) || ["confirmed","cancelled"].includes(direct.status))
      throw fail(409,"DIRECT_PAYMENT_CHANGED","Payment destination or amount changed; please refresh.");
    if (!direct.payoutMethod) {
      const pinned=await DirectDriverPayment.findOneAndUpdate({_id:direct._id,payoutMethod:null,status:{$in:["ready","claimed","awaiting_driver_receipt"]}},{$set:{payoutMethod:found.method._id,destinationMasked:maskUpi(found.upiId)}},{new:true});
      direct=pinned||await DirectDriverPayment.findById(direct._id);
      if (idOf(direct.payoutMethod)!==idOf(found.method._id)) throw fail(409,"DIRECT_PAYMENT_CHANGED","Payment destination changed; please refresh.");
    }
    const now=new Date();
    const updated=await Booking.findOneAndUpdate({_id:booking._id,customer:req.user._id,driver:driverId,status:"completed",paymentStatus:{$ne:"paid"},cashReportedAt:null,
      onlinePaymentRequestedAt:null,razorpayOrderId:{$in:[null,""]},razorpayPaymentId:{$in:[null,""]},
      $or:[{cashSelectedAt:null},{"payment.gateway":"driver_upi"}],"payment.gateway":{$ne:"razorpay"}
    },{$set:{paymentMethod:"online",paymentChoiceAfterRide:"online",paymentStatus:"pending","payment.method":"online","payment.status":"pending","payment.gateway":"driver_upi","payment.transactionId":`DIRECT_UPI_PENDING:${direct._id}`,onlinePaymentRequestedAt:now,customerReleasedAt:now}},{new:true});
    const current=updated||await Booking.findById(booking._id);
    if (!current || current.paymentStatus==="paid" || current.payment?.gateway!=="driver_upi" || !current.onlinePaymentRequestedAt || idOf(current.driver)!==driverId)
      throw fail(409,"PAYMENT_CHANGED","Payment state changed. Do not pay twice.");
    direct=await DirectDriverPayment.findOneAndUpdate({_id:direct._id,status:{$in:["ready","claimed","awaiting_driver_receipt"]}},{$set:{status:"awaiting_driver_receipt"}},{new:true});
    if (!direct) throw fail(409,"PAYMENT_CHANGED","Payment changed; please refresh.");
    if (updated) sendIntent(current,amount);
    const data=payload({...current.toObject(),driver:booking.driver},direct,found);
    // Customers need only the acknowledgement/amount; QR is rendered on the driver's device.
    delete data.upiId; delete data.upiUrl;
    return res.json({success:true,data});
  } catch(error){return sendError(res,error);}
}
exports.requestDirectDriverPayment=requestOnline;
// Legacy customer claim has the same Pending semantics; it is NOT a receipt.
exports.claimDirectDriverPayment=requestOnline;
async function confirmReceipt(req,res,forceCash=false){
  try {
    if(forceCash && (req.body?.confirmCashInstead!==true || req.body?.noOnlineReceipt!==true)) throw fail(400,"CASH_SWITCH_CONFIRMATION_REQUIRED","Confirm full cash received and no online receipt.");
    const booking=await Booking.findById(req.params.bookingId);
    owner(req,booking,"driver");
    validateBooking(booking);
    const direct=await DirectDriverPayment.findOne({booking:booking._id,driver:req.user._id,customer:booking.customer});
    if(!direct || !["awaiting_driver_receipt","claimed",...(forceCash?["cancelled"]:["confirmed"])].includes(direct.status) || direct.amount!==positiveFare(booking))
      throw fail(409,"NO_DIRECT_PAYMENT_INTENT","No matching online payment is awaiting confirmation.");
    if((booking.payment?.gateway!=="driver_upi" && !(forceCash && booking.payment?.gateway==="cash" && booking.paymentStatus==="paid" && booking.payment?.transactionId===`DIRECT_UPI_CASH:${direct._id}`)) || booking.razorpayOrderId || booking.razorpayPaymentId || booking.cashReportedAt)
      throw fail(409,"PAYMENT_CHANGED","Payment mode changed; do not confirm twice.");
    const amount=positiveFare(booking);
    if(req.body?.amount!==undefined && Math.round(Number(req.body.amount)*100)!==Math.round(amount*100))
      throw fail(400,"AMOUNT_MISMATCH","Receipt amount must match the locked fare.");
    const method=forceCash?"cash":"online",gateway=forceCash?"cash":"driver_upi",transactionId=forceCash?`DIRECT_UPI_CASH:${direct._id}`:`DIRECT_UPI:${direct._id}`;
    const commission=commissionBreakdown(amount,booking);
    const now=new Date();
    const changed=await Booking.findOneAndUpdate({_id:booking._id,driver:req.user._id,status:"completed",paymentStatus:{$ne:"paid"},"payment.gateway":"driver_upi",cashReportedAt:null,razorpayOrderId:{$in:[null,""]}},
      {$set:{paymentMethod:method,paymentChoiceAfterRide:method,paymentStatus:"paid",paidAt:now,customerReleasedAt:booking.customerReleasedAt||now,"payment.method":method,"payment.status":"paid","payment.gateway":gateway,"payment.transactionId":transactionId,"payment.paidAt":now,platformCommissionPercent:commission.commissionPercent,platformCommissionAmount:commission.platformCommission,driverPayableAmount:commission.driverPayable,driverPaymentConfirmMode:forceCash?"offline":"online",driverPaymentConfirmedAt:now}},{new:true});
    const current=changed||await Booking.findById(booking._id);
    if(!current || current.paymentStatus!=="paid" || current.payment.gateway!==gateway || current.payment.transactionId!==transactionId)
      throw fail(409,"PAYMENT_CHANGED","Payment changed; refresh first.");
    // Wallet settlement owns driver release and its idempotency lock.
    const settled=await walletService.settleRidePayment(current._id);
    if(settled?.walletSettlementStatus!=="settled")return res.status(202).json({success:true,data:{bookingId:idOf(current._id),amount,paymentStatus:"paid",status:"confirmed",driverReleased:false,walletSettlementStatus:settled?.walletSettlementStatus||"settling"}});
    await DirectDriverPayment.updateOne({_id:direct._id,status:{$nin:["confirmed","cancelled"]}},{$set:forceCash?{status:"cancelled",cancelledAt:current.paidAt||now,cancellationReason:"cash_received_no_online_receipt"}:{status:"confirmed",confirmedAt:current.paidAt||now}});
    const data={bookingId:idOf(current._id),booking:current,amount,paymentMethod:method,gateway,paymentStatus:"paid",paidAt:current.paidAt,status:"confirmed",driverReleased:true};
    if(changed){
      const event={bookingId:data.bookingId,amount,paymentMethod:method,paymentStatus:"paid",gateway,paidAt:data.paidAt};
      emit(emitCustomerEvent,idOf(current.customer),"payment:completed",event);
      emit(emitDriverEvent,idOf(current.driver),"payment:completed",event);
      sendPushToUser(idOf(current.customer),{title:"Payment successful",body:`Driver confirmed ₹${amount} received.`,data:{type:"payment_success",bookingId:data.bookingId}}).catch(()=>{});
      sendPushToUser(idOf(current.driver),{title:"Payment received",body:`₹${amount} confirmed.`,data:{type:"payment_success",bookingId:data.bookingId}}).catch(()=>{});
    }
    return res.json({success:true,data});
  }catch(error){return sendError(res,error);}
}
exports.confirmDirectDriverPayment=(req,res)=>confirmReceipt(req,res,false);
exports.confirmDirectDriverCash=(req,res)=>confirmReceipt(req,res,true);
exports.getDirectPaymentHistory=async(req,res)=>{
  try{
    const role=req.user?.role,filter={};
    if(role==="customer")filter.customer=req.user._id;
    else if(role==="driver")filter.driver=req.user._id;
    else if(role!=="admin")throw fail(403,"ACCESS_DENIED","Payment history access denied.");
    const rows=await DirectDriverPayment.find(filter).sort({createdAt:-1}).limit(500).lean();
    return res.json({success:true,data:{directPayments:rows.map(r=>({bookingId:idOf(r.booking),method:r.method,amount:r.amount,destinationMasked:r.destinationMasked,status:r.status,claimedAt:r.claimedAt,confirmedAt:r.confirmedAt,createdAt:r.createdAt}))}});
  }catch(error){return sendError(res,error);}
};
exports.positiveFare=positiveFare;
