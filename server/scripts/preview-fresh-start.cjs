/* Read-only production preflight: explicitly configured DB, no writes, no password/PII output. */
const mongoose=require('mongoose');
const cutoff=new Date(process.argv[2]||'');
if(!Number.isFinite(+cutoff)||!process.env.MONGODB_URI){console.error('Usage: MONGODB_URI=<existing secure environment> node scripts/preview-fresh-start.cjs <ISO cutoff>');process.exit(2);}
const captures=String(process.env.RECONCILE_PAYMENT_IDS||'').split(',').map(s=>s.trim()).filter(Boolean);
const captureBookingIds=String(process.env.RECONCILE_BOOKING_IDS||'').split(',').map(s=>s.trim()).filter(s=>mongoose.isValidObjectId(s)).map(x=>new mongoose.Types.ObjectId(x));
async function run(){
 await mongoose.connect(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000,autoIndex:false,autoCreate:false,readPreference:'primary'});
 const db=mongoose.connection.db;
 const bookings=db.collection('bookings'), users=db.collection('users');
 const before={createdAt:{$lt:cutoff}};
 const paymentEvidence={$or:[{razorpayPaymentId:{$in:captures}},{_id:{$in:captureBookingIds}},{paymentStatus:{$in:['paid','refunded']}},{'payment.status':{$in:['paid','captured','refunded']}},{walletSettlementStatus:{$in:['settling','settled']}}]};
 const grouper=await bookings.aggregate([{$match:before},{$group:{_id:{status:'$status',paymentStatus:'$paymentStatus',paymentMethod:'$paymentMethod',bookingMode:'$bookingMode'},count:{$sum:1}}},{$sort:{count:-1}}]).toArray();
 const terminal={...before,status:{$in:['completed','cancelled','expired','rejected']},$nor:[paymentEvidence]};
 const linked=await bookings.find({$and:[before,paymentEvidence]},{projection:{_id:1}}).toArray();
 const counts={};for(const name of ['walletledgers','wallettransactions','directdriverpayments','rideautopayouts']){
  const list=await db.listCollections({name},{nameOnly:true}).toArray();counts[name]=list.length?await db.collection(name).countDocuments({booking:{$in:linked.map(x=>x._id)}}):0;
 }
 const summary={cutoff:cutoff.toISOString(),totalOld:await bookings.countDocuments(before),groups:grouper,terminalWithoutObviousPaymentEvidence:await bookings.countDocuments(terminal),paymentEvidenceRecords:linked.length,verifiedRazorpayBookingMatches:await bookings.countDocuments({_id:{$in:captureBookingIds}}),linkedEvidenceCollectionCounts:counts,nonDeletedDriverAccounts:await users.countDocuments({role:'driver',accountStatus:{$ne:'deleted'}}),nonDeletedCustomerAccounts:await users.countDocuments({role:'customer',accountStatus:{$ne:'deleted'}}),deletedAccounts:await users.countDocuments({accountStatus:'deleted'}),note:'Counts only. Unmarked legacy history requires manual classification; no archive, deletion, commission adjustment, or transaction executed.'};
 console.log(JSON.stringify(summary,null,2));
}
run().catch(e=>{console.error('Read-only preview failed:',e.name||'Error');process.exitCode=1;}).finally(()=>mongoose.disconnect());
