'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {CATALOG,findPlan,stripeProvider,stripeEvent,stripeState,playProvider,playState,trustedUrl}=require('../paid-plan-providers.cjs');
const ref='a'.repeat(48),order={id:'b'.repeat(48),plan_id:'ruta_esencial',amount_cents:799};
test('commercial catalog preserves the approved prices and vehicle counts',()=>{
 assert.deepEqual(CATALOG.map(x=>[x.id,x.monthlyCents,x.vehicles]),[['ruta_esencial',799,1],['centinela_360',1099,1],['flota_elite_5',4245,5]]);
 assert.equal(findPlan('invalid'),undefined);
});
test('providers fail closed without real credentials; Stripe does not accept test keys',()=>{
 assert.equal(stripeProvider({}),null);assert.equal(playProvider({}),null);
 assert.equal(stripeProvider({GPS_PAID_STRIPE_ENABLED:'yes',GPS_STRIPE_LIVE_KEY:'sk_test_fixture',GPS_STRIPE_LIVE_WEBHOOK_SECRET:'whsec_fixture'}),null);
 assert.equal(playProvider({GPS_PAID_PLAY_ENABLED:'yes',GPS_PLAY_SERVICE_ACCOUNT_JSON:'{}',GPS_PLAY_TOKEN_KEY:'a'.repeat(64)}),null);
});
test('Stripe requires a valid recent live event and verified amount',()=>{
 const secret='whsec_fixture',now=1700000000000,t=now/1000;
 const signed=e=>{const raw=Buffer.from(JSON.stringify(e));return [raw,'t='+t+',v1='+crypto.createHmac('sha256',secret).update(t+'.').update(raw).digest('hex'),secret,now]};
 const event={id:'evt_fixture',livemode:true,data:{object:{livemode:true}}};
 assert.deepEqual(stripeEvent(...signed(event)),event);assert.equal(stripeEvent(...signed({...event,livemode:false})),null);
 const args=signed(event);args[0]=Buffer.from('{}');assert.equal(stripeEvent(...args),null);
 const s={id:'sub_fixture',livemode:true,metadata:{gps_order:order.id},customer:'cus_fixture',status:'active',items:{data:[{quantity:1,current_period_end:2000000000,price:{unit_amount:799,currency:'usd',recurring:{interval:'month',interval_count:1}}}]}};
 assert.equal(stripeState(s,order).status,'active');s.items.data[0].price.unit_amount=1;assert.throws(()=>stripeState(s,order),/mismatch/);
});
test('Play requires correct account, order, product, base plan and non-test subscription',()=>{
 const s={subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',acknowledgementState:'ACKNOWLEDGEMENT_STATE_PENDING',externalAccountIdentifiers:{obfuscatedExternalAccountId:ref,obfuscatedExternalProfileId:order.id},lineItems:[{productId:'ruta_esencial',expiryTime:'2090-01-01T00:00:00Z',offerDetails:{basePlanId:'monthly'}}]};
 assert.equal(playState(s,order,ref).status,'active');assert.equal(playState(s,order,ref).ack,true);
 assert.throws(()=>playState({...s,testPurchase:{}},order,ref),/mismatch/);
 assert.throws(()=>playState(s,order,'c'.repeat(48)),/mismatch/);
 assert.throws(()=>playState(s,{...order,plan_id:'centinela_360'},ref),/mismatch/);
 assert.equal(playState({...s,subscriptionState:'SUBSCRIPTION_STATE_PENDING'},order,ref).status,'pending');
 assert.equal(playState({...s,subscriptionState:'SUBSCRIPTION_STATE_EXPIRED'},order,ref).status,'expired');
});
test('checkout destinations reject disguised domains and credentials',()=>{
 assert.equal(trustedUrl('https://checkout.stripe.com.evil.test/','https://checkout.stripe.com'),null);
 assert.equal(trustedUrl('https://a@checkout.stripe.com/','https://checkout.stripe.com'),null);
 assert.equal(trustedUrl('https://checkout.stripe.com/pay','https://checkout.stripe.com'),'https://checkout.stripe.com/pay');
});
