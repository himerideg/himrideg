// Reversible operational history archive. Never deletes a document, changes a
// payment, adjusts a wallet/commission balance, or uses an external provider.
const crypto=require('node:crypto');
const mongoose=require('mongoose');
const Booking=require('../models/Booking');
const User=require('../models/User');
const TERMINAL=['completed','cancelled','expired','rejected'];
const filterUnarchived={historyArchivedAt:null};
function validCutoff(value,now=new Date()){
 const d=new Date(value||'');
 return Number.isFinite(+d)&&+d<=+now?d:null;
}
function classify(ride){
 if(!TERMINAL.includes(ride.status))return 'nonterminal';
 if(ride.razorpayOrderId||ride.razorpayPaymentId||ride.payment?.gateway==='razorpay'||ride.paymentStatus==='refunded'||ride.walletSettlementStatus==='settling'||ride.settlementReviewRequired||ride.onlinePaymentRequestedAt&&ride.paymentStatus!=='paid')return 'payment_review';
 if(ride.status==='completed' && (ride.paymentStatus!=='paid' || ride.walletSettlementStatus!=='settled'))return 'unresolved_completed';
 return 'archive';
}
function digest(rows,cutoff){
 const ordered=rows.map(r=>[String(r._id),String(r.updatedAt||''),r.status,r.paymentStatus||'']).sort((a,b)=>a[0].localeCompare(b[0]));
 return crypto.createHash('sha256').update(JSON.stringify([cutoff.toISOString(),ordered])).digest('hex');
}
async function preflight(cutoff,session){
 const rows=await Booking.find({...filterUnarchived,createdAt:{$lte:cutoff}})
  .select('_id updatedAt status paymentStatus paymentMethod payment.gateway razorpayOrderId razorpayPaymentId walletSettlementStatus settlementReviewRequired onlinePaymentRequestedAt rideReleased customerReleasedAt driverReleasedUnpaidAt driverPaymentConfirmedAt')
  .session(session||null).lean();
 const buckets={archive:0,nonterminal:0,payment_review:0,unresolved_completed:0};
 const selected=rows.filter(r=>{const key=classify(r);buckets[key]++;return key==='archive';});
 const counts={};
 for(const r of rows){const key=r.status||'unknown';counts[key]=(counts[key]||0)+1;}
 const due=await User.aggregate([
  {$match:{role:'driver',accountStatus:{$ne:'deleted'}}},
  {$project:{due:{$max:[{$ifNull:['$wallet.commissionDue',0]},{$ifNull:['$wallet.cashCommissionDue',0]}]},balance:{$ifNull:['$wallet.balance',0]}}},
  {$group:{_id:null,totalDue:{$sum:'$due'},driversWithDue:{$sum:{$cond:[{$gt:['$due',0]},1,0]}},walletBalance:{$sum:'$balance'}}}
 ]).session(session||null);
 return {selected,summary:{cutoff:cutoff.toISOString(),total:rows.length,counts,archiveCandidateCount:buckets.archive,nonterminalCount:buckets.nonterminal,paymentReviewCount:buckets.payment_review,unresolvedCompletedCount:buckets.unresolved_completed,amountsUnchanged: {platformFeeDue:Number(due[0]?.totalDue||0),driversWithDue:Number(due[0]?.driversWithDue||0)},digest:digest(selected,cutoff)}};
}
function admin(req,res){if(req.user?.role==='admin')return true;res.status(403).json({success:false,message:'Admin required'});return false;}
async function preview(req,res,next){try{
 if(!admin(req,res))return;const cutoff=validCutoff(req.query?.cutoff);if(!cutoff)return res.status(400).json({success:false,message:'Valid past cutoff required'});
 const data=await preflight(cutoff);return res.json({success:true,data:data.summary});
}catch(e){next(e)}}
async function archive(req,res,next){
 if(!admin(req,res))return;
 const cutoff=validCutoff(req.body?.cutoff);
 if(!cutoff||req.body?.confirmation!=='ARCHIVE TRIAL HISTORY'||!Number.isSafeInteger(req.body?.expectedCount)||req.body.expectedCount<=0||!/^([a-f0-9]{64})$/.test(req.body?.digest||''))return res.status(400).json({success:false,message:'Refresh the preview and confirm the exact archive scope.'});
 const session=await mongoose.startSession();let result;
 try{
  await session.withTransaction(async()=>{
   const {selected,summary}=await preflight(cutoff,session);
   if(summary.digest!==req.body.digest||summary.archiveCandidateCount!==req.body.expectedCount)throw Object.assign(Error('The history changed. Review the new preview.'),{statusCode:409});
   const batchId=crypto.randomUUID(),archivedAt=new Date();
   const update=await Booking.updateMany({_id:{$in:selected.map(r=>r._id)},...filterUnarchived},{$set:{historyArchivedAt:archivedAt,historyArchiveBatchId:batchId,historyArchivedBy:req.user._id}},{session});
   if(update.modifiedCount!==selected.length)throw Object.assign(Error('Archive selection changed. No partial reset was performed.'),{statusCode:409});
   result={batchId,count:update.modifiedCount,archivedAt,cutoff:summary.cutoff};
  });
  return res.json({success:true,data:result});
 }catch(e){if(e.statusCode)return res.status(e.statusCode).json({success:false,message:e.message});return next(e);}finally{await session.endSession()}
}
async function listBatches(req,res,next){try{if(!admin(req,res))return;
 const data=await Booking.aggregate([{$match:{historyArchivedAt:{$ne:null},historyArchiveBatchId:{$type:'string'}}},{$group:{_id:'$historyArchiveBatchId',archivedAt:{$max:'$historyArchivedAt'},count:{$sum:1}}},{$sort:{archivedAt:-1}},{$limit:100}]);
 return res.json({success:true,data});
}catch(e){next(e)}}
async function restore(req,res,next){try{if(!admin(req,res))return;
 const id=req.params.batchId;
 if(!/^[0-9a-f-]{36}$/.test(id)||req.body?.confirmation!=='RESTORE TRIAL HISTORY')return res.status(400).json({success:false,message:'Confirm restore'});
 // Archive operation only permits terminal records. Restore visibility only.
 const r=await Booking.updateMany({historyArchiveBatchId:id,historyArchivedAt:{$ne:null},status:{$in:TERMINAL}},{$unset:{historyArchivedAt:'',historyArchiveBatchId:'',historyArchivedBy:''}});
 return res.json({success:true,data:{restored:r.modifiedCount}});
 }catch(e){next(e)}}
module.exports={preview,archive,listBatches,restore,classify,digest,validCutoff};
