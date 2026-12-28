const test=require('node:test'),assert=require('node:assert/strict'),{classify,paymentEvidence,digest,validCutoff}=require('../src/controllers/trialHistoryArchiveController');
const now=new Date('2026-12-28T10:00:00Z');
test('archive terminal and expire unassigned test requests, protect an active ride',()=>{
 assert.equal(classify({status:'started'}),'nonterminal');assert.equal(classify({status:'pending',driver:'assigned'}),'nonterminal');assert.equal(classify({status:'pending',driver:null}),'expire_and_archive');
 assert.equal(classify({status:'completed',paymentStatus:'paid',razorpayPaymentId:'synthetic'}),'archive');assert.equal(paymentEvidence({razorpayPaymentId:'synthetic'}),true);
 assert.equal(classify({status:'completed',paymentStatus:'pending'}),'archive');assert.equal(classify({status:'cancelled'}),'archive');
});
test('snapshot includes original status, payment and fee dues; no stale reset',()=>{
 const a={_id:'one',status:'cancelled',updatedAt:'old',paymentStatus:'pending'},b={_id:'two',status:'expired',updatedAt:'old'},fee={_id:'driver',wallet:{commissionDue:9,cashCommissionDue:8}};
 assert.equal(digest([a,b],now,[fee]),digest([b,a],now,[fee]));assert.notEqual(digest([a,b],now,[fee]),digest([{...a,status:'completed'},b],now,[fee]));assert.notEqual(digest([a,b],now,[fee]),digest([a,b],now,[{...fee,wallet:{commissionDue:10,cashCommissionDue:8}}]));assert.equal(validCutoff(new Date(+now+1),now),null);
});
