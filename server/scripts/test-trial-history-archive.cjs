const test=require('node:test'),assert=require('node:assert/strict');
const {classify,digest,validCutoff}=require('../src/controllers/trialHistoryArchiveController');
const now=new Date('2026-12-28T10:00:00Z');
test('nonterminal, real gateway and unresolved completed preserved',()=>{
 assert.equal(classify({status:'started'}),'nonterminal');
 assert.equal(classify({status:'pending'}),'nonterminal');
 assert.equal(classify({status:'completed',paymentStatus:'paid',walletSettlementStatus:'settled',razorpayPaymentId:'synthetic'}),'payment_review');
 assert.equal(classify({status:'cancelled',razorpayOrderId:'synthetic'}),'payment_review');
 assert.equal(classify({status:'completed',paymentStatus:'paid',walletSettlementStatus:'settling'}),'payment_review');
 assert.equal(classify({status:'completed',paymentStatus:'pending',rideReleased:true}),'unresolved_completed');
 assert.equal(classify({status:'completed',paymentStatus:'paid',walletSettlementStatus:'not_settled'}),'unresolved_completed');
 assert.equal(classify({status:'completed',paymentStatus:'paid',walletSettlementStatus:'settled',paymentMethod:'cash'}),'archive');
 assert.equal(classify({status:'cancelled',paymentStatus:'pending'}),'archive');
});
test('snapshot digest is order-independent but changes for ride status, timestamp or cutoff',()=>{
 let a={_id:'one',status:'cancelled',updatedAt:'old',paymentStatus:'pending'}, b={_id:'two',status:'expired',updatedAt:'old'};
 assert.equal(digest([a,b],now),digest([b,a],now));
 assert.notEqual(digest([a,b],now),digest([{...a,status:'completed'},b],now));
 assert.notEqual(digest([a,b],now),digest([{...a,updatedAt:'new'},b],now));
 assert.notEqual(digest([a,b],now),digest([a,b],new Date(+now+1)));
 assert.equal(validCutoff(new Date(+now+1),now),null);
 assert.equal(validCutoff('invalid',now),null);
 assert.equal(+validCutoff(now,now),+now);
});
