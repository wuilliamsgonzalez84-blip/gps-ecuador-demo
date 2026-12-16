'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {verifyEvent,stripeTestProvider}=require('../billing-routes.cjs');
const secret='whsec_fixture',now=1700000000000;
function signed(event,t=now/1000){
 const raw=Buffer.from(JSON.stringify(event));
 const signature=crypto.createHmac('sha256',secret).update(t+'.').update(raw).digest('hex');
 return [raw,'t='+t+',v1='+signature,secret,now];
}
const event={id:'evt_fixture',type:'invoice.paid',created:now/1000,livemode:false,data:{object:{livemode:false}}};
test('valid test event only; reject tampering, stale timestamp and live mode',()=>{
 assert.deepEqual(verifyEvent(...signed(event)),event);
 assert.equal(verifyEvent(...signed({...event,livemode:true})),null);
 assert.equal(verifyEvent(...signed(event,now/1000-301)),null);
 const args=signed(event);args[0]=Buffer.from('{}');assert.equal(verifyEvent(...args),null);
 assert.equal(verifyEvent(...signed({...event,id:'strange'})),null);
});
test('provider refuses live configuration and live responses',async()=>{
 assert.equal(stripeTestProvider({GPS_STRIPE_TEST_KEY:'sk_live_ABC',GPS_STRIPE_TEST_WEBHOOK_SECRET:secret}),null);
 const env={GPS_STRIPE_TEST_KEY:'sk_test_ABC',GPS_STRIPE_TEST_WEBHOOK_SECRET:secret};
 const p=stripeTestProvider(env,async(url,options)=>{
  assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(options.headers['Idempotency-Key'],'attempt-fixture');
  assert.equal(options.body.get('line_items[0][price_data][unit_amount]'),'1500');
  return {ok:true,json:async()=>({livemode:true})};
 });
 await assert.rejects(p.create({attempt:'attempt-fixture',amount:1500,mail:'fixture@example.test'}),/Non-test/);
});
