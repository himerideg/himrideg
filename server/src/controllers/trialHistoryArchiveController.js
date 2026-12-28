// Explicit owner-authorized trial fresh start. Preserve every booking and
// payment receipt; hide trial rides from operations, waive only current dues
// with an append-only audit entry. Never invoke a payment provider.
const crypto=require('node:crypto'),mongoose=require('mongoose');
const Booking=require('../models/Booking'),User=require('../models/User'),WalletTransaction=require('../models/WalletTransaction');
const TERMINAL=['completed','cancelled','expired','rejected'];
const PENDING=['pending','searching_driver'];
const unarchived={historyArchivedAt:null};
const amount=n=>Math.max(0,Math.round(Number(n||0)*100)/100);
function validCutoff(value,now=new Date()){const d=new Date(value||'');return Number.isFinite(+d)&&+d<=+now?d:null;}
function classify(r){if(TERMINAL.includes(r.status))return 'archive';if(PENDING.includes(r.status)&&!r.driver)return 'expire_and_archive';return 'nonterminal';}
function paymentEvidence(r){return Boolean(r.razorpayOrderId||r.razorpayPaymentId||r.payment?.gateway==='razorpay'||r.paymentStatus==='refunded'||r.walletSettlementStatus==='settling'||r.settlementReviewRequired||r.onlinePaymentRequestedAt);}
function digest(rows,cutoff,fees=[]){
 const ordered=rows.map(r=>[String(r._id),String(r.updatedAt||''),r.status,r.paymentStatus||'']).sort((a,b)=>a[0].localeCompare(b[0]));
 const dues=fees.map(d=>[String(d._id),amount(d.wallet?.commissionDue),amount(d.wallet?.cashCommissionDue)]).sort((a,b)=>a[0].localeCompare(b[0]));
 return crypto.createHash('sha256').update(JSON.stringify([cutoff.toISOString(),ordered,dues])).digest('hex');
}
async function preflight(cutoff,session){
 const rows=await Booking.find({...unarchived,createdAt:{$lte:cutoff}})
 .select('_id driver updatedAt status paymentStatus paymentMethod payment.gateway razorpayOrderId razorpayPaymentId walletSettlementStatus settlementReviewRequired onlinePaymentRequestedAt')
 .session(session||null).lean();
 const selected=rows.filter(r=>classify(r)!=='nonterminal');
 const fees=await User.find({role:'driver',accountStatus:{$ne:'deleted'},$or:[{'wallet.commissionDue':{$gt:0}},{'wallet.cashCommissionDue':{$gt:0}}]}).select('_id wallet.commissionDue wallet.cashCommissionDue wallet.balance wallet.pendingAmount').session(session||null).lean();
 const counts={};for(const r of rows){counts[r.status||'unknown']=(counts[r.status||'unknown']||0)+1;}
 const totalDue=amount(fees.reduce((n,d)=>n+Math.max(amount(d.wallet?.commissionDue),amount(d.wallet?.cashCommissionDue)),0));
 return {selected,fees,summary:{cutoff:cutoff.toISOString(),total:rows.length,counts,archiveCandidateCount:selected.length,nonterminalCount:rows.length-selected.length,expireUnassignedCount:selected.filter(r=>classify(r)==='expire_and_archive').length,preservedPaymentEvidenceCount:selected.filter(paymentEvidence).length,feeWaiverAmount:totalDue,driversWithDue:fees.length,digest:digest(selected,cutoff,fees)}};
}
function admin(req,res){if(req.user?.role==='admin')return true;res.status(403).json({success:false,message:'Admin required'});return false;}
async function preview(req,res,next){try{if(!admin(req,res))return;const cutoff=validCutoff(req.query?.cutoff);if(!cutoff)return res.status(400).json({success:false,message:'Valid past cutoff required'});const data=await preflight(cutoff);return res.json({success:true,data:data.summary});}catch(e){next(e)}}
async function archive(req,res,next){
 if(!admin(req,res))return;
 const cutoff=validCutoff(req.body?.cutoff);
 if(!cutoff||req.body?.confirmation!=='CLEAR TRIAL RIDES AND FEES'||!Number.isSafeInteger(req.body?.expectedCount)||req.body.expectedCount<0||!Number.isFinite(req.body?.expectedFeeWaiver)||!/^([a-f0-9]{64})$/.test(req.body?.digest||''))return res.status(400).json({success:false,message:'Review the exact preview and confirm test history.'});
 const session=await mongoose.startSession();let result;
 try{await session.withTransaction(async()=>{
  const {selected,fees,summary}=await preflight(cutoff,session);
  const later=await Booking.exists({...unarchived,createdAt:{$gt:cutoff}}).session(session);
  if(later||summary.nonterminalCount||summary.digest!==req.body.digest||summary.archiveCandidateCount!==req.body.expectedCount||summary.feeWaiverAmount!==req.body.expectedFeeWaiver)throw Object.assign(Error('History or dues changed, or a ride is active. Refresh and review again.'),{statusCode:409});
  const batchId=crypto.randomUUID(),archivedAt=new Date(),marker={historyArchivedAt:archivedAt,historyArchiveBatchId:batchId,historyArchivedBy:req.user._id};
  // Unassigned old requests are expired (original status saved). Do not emit notifications.
  let archived=0;for(const state of [...TERMINAL,...PENDING]){
   const ids=selected.filter(r=>r.status===state).map(r=>r._id);
   if(!ids.length)continue;
   const changes=PENDING.includes(state)?{...marker,historyArchivePreviousStatus:state,status:'expired'}:marker;
   const write=await Booking.updateMany({_id:{$in:ids},...unarchived,status:state},{$set:changes},{session});
   if(write.modifiedCount!==ids.length)throw Object.assign(Error('Ride changed. No partial reset performed.'),{statusCode:409});
   archived+=write.modifiedCount;
  }
  // Waivers are explicitly not payments, refunds, payouts or changes to wallet balance/earnings.
  for(const d of fees){
   const a=amount(d.wallet?.commissionDue),b=amount(d.wallet?.cashCommissionDue),due=Math.max(a,b);
   if(!due)continue;
   const w=await User.updateOne({_id:d._id,role:'driver',accountStatus:{$ne:'deleted'}},{$set:{'wallet.commissionDue':0,'wallet.cashCommissionDue':0}},{session});
   if(w.matchedCount!==1)throw Object.assign(Error('Driver changed. No partial reset performed.'),{statusCode:409});
   await WalletTransaction.create([{driver:d._id,type:'manual_adjustment',direction:'info',amount:due,balanceAfter:amount(d.wallet?.balance),pendingAfter:amount(d.wallet?.pendingAmount),cashCommissionDueAfter:0,status:'settled',referenceId:'TRIAL_FEE_WAIVER:'+batchId+':'+String(d._id),description:'Historical trial platform fee waived by admin (not a payment)',metadata:{trialFeeWaiver:true,batchId,adminId:req.user._id,previousCommissionDue:a,previousCashCommissionDue:b}}],{session});
  }
  const ids=selected.map(r=>r._id);
  await User.updateMany({role:'customer',currentRide:{$in:ids}},{$set:{currentRide:null}},{session});
  await User.updateMany({role:'driver',currentRide:{$in:ids},accountStatus:'active','driverProfile.isApproved':true,isBlocked:{$ne:true},isOnline:true},{$set:{currentRide:null,isAvailable:true}},{session});
  await User.updateMany({role:'driver',currentRide:{$in:ids}},{$set:{currentRide:null,isAvailable:false}},{session});
  result={batchId,count:archived,feeWaived:summary.feeWaiverAmount,driversWithDue:summary.driversWithDue,archivedAt,cutoff:summary.cutoff,preservedPaymentEvidenceCount:summary.preservedPaymentEvidenceCount};
 });return res.json({success:true,data:result});}
 catch(e){if(e.statusCode)return res.status(e.statusCode).json({success:false,message:e.message});return next(e);}finally{await session.endSession();}
}
async function listBatches(req,res,next){try{if(!admin(req,res))return;const data=await Booking.aggregate([{$match:{historyArchivedAt:{$ne:null},historyArchiveBatchId:{$type:'string'}}},{$group:{_id:'$historyArchiveBatchId',archivedAt:{$max:'$historyArchivedAt'},count:{$sum:1}}},{$sort:{archivedAt:-1}},{$limit:100}]);return res.json({success:true,data});}catch(e){next(e)}}
async function restore(req,res,next){try{if(!admin(req,res))return;const id=req.params.batchId;if(!/^[0-9a-f-]{36}$/.test(id)||req.body?.confirmation!=='RESTORE TRIAL HISTORY')return res.status(400).json({success:false,message:'Confirm visibility restore'});const r=await Booking.updateMany({historyArchiveBatchId:id,historyArchivedAt:{$ne:null},status:{$in:TERMINAL}},{$unset:{historyArchivedAt:'',historyArchiveBatchId:'',historyArchivedBy:''}});return res.json({success:true,data:{restored:r.modifiedCount,feeWaiverUnchanged:true}});}catch(e){next(e)}}
module.exports={preview,archive,listBatches,restore,classify,paymentEvidence,digest,validCutoff};
