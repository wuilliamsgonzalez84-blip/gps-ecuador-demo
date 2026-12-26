'use strict';
const crypto=require('node:crypto');
const {CATALOG,findPlan,id,orderId,tokenHash,trustedUrl,stripeProvider,stripeEvent,stripeState,playProvider,playState}=require('./paid-plan-providers.cjs');
const random=()=>crypto.randomBytes(24).toString('hex');
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(status,message)=>{throw new HttpError(status,message)};
const current="status IN ('pending','active','past_due')";
const safe=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(e instanceof HttpError)return res.status(e.status).json({error:e.message});if(e.code==='23505')return res.status(409).json({error:'Existing purchase; contact support'});console.error('Paid plan operation failed',e.code||'unknown');return res.status(503).json({error:'Payment service unavailable'});}};
async function tx(db,fn){const c=await db.connect();try{await c.query('BEGIN');const x=await fn(c);await c.query('COMMIT');return x;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
async function eligible(db,req){
 if(req.customerRole!=='customer')fail(403,'Individual customer account required');
 const r=await db.query('SELECT p.account_ref,a.email FROM paid_plan_accounts p JOIN customer_accounts a ON a.id=p.customer_id WHERE p.customer_id=$1 AND a.active AND a.role=$2',[req.customerId,'customer']);
 if(!r.rowCount)fail(403,'Commercial account activation required');return r.rows[0];
}
async function reserve(db,req,provider,plan){
 return tx(db,async c=>{
  const a=await c.query("SELECT p.account_ref,p.managed_access,a.email FROM paid_plan_accounts p JOIN customer_accounts a ON a.id=p.customer_id WHERE p.customer_id=$1 AND p.enabled AND a.active AND a.role='customer' FOR UPDATE OF p",[req.customerId]);
  if(!a.rowCount||req.customerRole!=='customer')fail(403,'Commercial account activation required');
  if(a.rows[0].managed_access===true){
   const n=await c.query('SELECT count(*)::int AS assigned FROM customer_vehicle_access WHERE customer_id=$1',[req.customerId]);
   if(Number(n.rows[0].assigned)>plan.vehicles)fail(409,'Remove vehicle assignments before choosing a smaller plan');
  }
  const previous=(await c.query('SELECT * FROM paid_plan_orders WHERE customer_id=$1 AND '+current+' FOR UPDATE',[req.customerId])).rows[0];
  if(previous){
   if(previous.provider!==provider||previous.plan_id!==plan.id||previous.status!=='pending')fail(409,'A subscription or checkout already exists');
   return {order:previous,...a.rows[0]};
  }
  const order=(await c.query('INSERT INTO paid_plan_orders(id,customer_id,plan_id,provider,amount_cents,vehicles) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[random(),req.customerId,plan.id,provider,plan.monthlyCents,plan.vehicles])).rows[0];
  return {order,...a.rows[0]};
 });
}
function publicOrder(o){return o?{planId:o.plan_id,provider:o.provider,status:o.status,vehicles:o.vehicles,monthlyCents:o.amount_cents,renewalAt:o.renewal_at,verifiedAt:o.verified_at}:null;}
async function syncStripe(db,provider,subId){
 const started=new Date(),s=await provider.subscription(subId),ref=s.metadata?.gps_order;
 if(!orderId(ref))return;
 const o=(await db.query("SELECT * FROM paid_plan_orders WHERE id=$1 AND provider='stripe'",[ref])).rows[0];
 if(!o||o.external_id&&o.external_id!==subId)return;
 const state=stripeState(s,o);
 await db.query('UPDATE paid_plan_orders SET status=$2,renewal_at=$3,external_id=$4,stripe_customer=$5,verified_at=$6 WHERE id=$1 AND (external_id IS NULL OR external_id=$4) AND (verified_at IS NULL OR verified_at<=$6)',[o.id,state.status,state.renewal,state.externalId,state.customer,started]);
}
async function syncPlay(db,provider,o,ref,token){
 const started=new Date(),th=tokenHash(token),s=await provider.lookup(token),state=playState(s,o,ref);
 if(o.external_id&&o.external_id!==th)fail(409,'Different purchase already recorded');
 // Persist before acknowledging. The original purchase token is encrypted, not exposed to clients or logs.
 const r=await db.query("UPDATE paid_plan_orders SET status=$2,renewal_at=$3,external_id=$4,play_token_cipher=$5,verified_at=$6 WHERE id=$1 AND provider='play' AND (external_id IS NULL OR external_id=$4) AND (verified_at IS NULL OR verified_at<=$6) RETURNING *",[o.id,state.status,state.renewal,th,provider.encrypt(token),started]);
 if(!r.rowCount)fail(409,'Purchase state changed; retry');
 if(state.ack)await provider.acknowledge(token,findPlan(o.plan_id).productId);
 return publicOrder(r.rows[0]);
}
function mountPaidPublic(router,db,stripe){
 const express=require('express');
 router.get('/paid-plans/catalog',(_req,res)=>res.json({plans:CATALOG,currency:'USD',interval:'month',deviceIncluded:false,installationIncluded:false,simIncluded:false}));
 router.post('/paid-plans/stripe/webhook',express.raw({type:'application/json',limit:'128kb'}),safe(async(req,res)=>{
  if(!stripe)fail(503,'Stripe disabled');
  const e=stripeEvent(req.body,req.get('stripe-signature'),stripe.secret);if(!e)fail(400,'Invalid event');
  const o=e.data.object;
  if(e.type==='checkout.session.expired'&&id(o.id,'cs_live_')&&orderId(o.metadata?.gps_order)){
   await db.query("UPDATE paid_plan_orders SET status='expired',verified_at=now() WHERE id=$1 AND provider='stripe' AND status='pending' AND external_id IS NULL AND (checkout_session=$2 OR checkout_session IS NULL)",[o.metadata.gps_order,o.id]);
  }else if(e.type==='checkout.session.completed'&&o.mode==='subscription'&&o.payment_status==='paid'&&id(o.id,'cs_live_')&&id(o.subscription,'sub_')){
   await syncStripe(db,stripe,o.subscription);
  }else if(['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted'].includes(e.type)&&id(o.id,'sub_')){
   await syncStripe(db,stripe,o.id);
  }else if(['invoice.paid','invoice.payment_failed','invoice.voided'].includes(e.type)){
   const sub=o.parent?.subscription_details?.subscription??o.subscription;
   if(id(sub,'sub_'))await syncStripe(db,stripe,sub);
  }
  res.json({received:true});
 }));
}
function mountPaidPrivate(router,db,{stripe,play}){
 const json=require('express').json({limit:'8kb'});
 router.get('/paid-plans/status',safe(async(req,res)=>{
  if(req.customerRole!=='customer')return res.json({eligible:false,playAvailable:false,stripeAvailable:false,order:null,plans:CATALOG});
  const a=await db.query('SELECT enabled FROM paid_plan_accounts WHERE customer_id=$1',[req.customerId]),enabled=a.rows[0]?.enabled===true;
  const o=(await db.query('SELECT * FROM paid_plan_orders WHERE customer_id=$1 ORDER BY CASE WHEN '+current+' THEN 0 ELSE 1 END,created_at DESC LIMIT 1',[req.customerId])).rows[0];
  res.json({eligible:enabled,playAvailable:enabled&&!!play,stripeAvailable:enabled&&!!stripe,order:publicOrder(o),entitlements:req.entitlements,plans:CATALOG});
 }));
 router.post('/paid-plans/play/prepare',json,safe(async(req,res)=>{
  if(!play)fail(503,'Google Play unavailable');const p=findPlan(req.body?.planId);if(!p||req.body?.consent!==true)fail(400,'Select plan and accept recurring billing');
  const a=await reserve(db,req,'play',p);res.json({accountRef:a.account_ref.trim(),orderId:a.order.id.trim(),productId:p.productId,basePlanId:p.basePlanId});
 }));
 router.post('/paid-plans/play/verify',json,safe(async(req,res)=>{
  if(!play)fail(503,'Google Play unavailable');const a=await eligible(db,req),token=req.body?.purchaseToken,ref=req.body?.orderId;
  if(typeof token!=='string'||token.length<20||token.length>4096||!/^[\x21-\x7e]+$/.test(token)||!orderId(ref))fail(400,'Invalid purchase reference');
  const o=(await db.query("SELECT * FROM paid_plan_orders WHERE id=$1 AND customer_id=$2 AND provider='play'",[ref,req.customerId])).rows[0];
  if(!o)fail(404,'Purchase not found');res.json({order:await syncPlay(db,play,o,a.account_ref.trim(),token)});
 }));
 router.post('/paid-plans/stripe/checkout',json,safe(async(req,res)=>{
  if(!stripe)fail(503,'Stripe unavailable');const p=findPlan(req.body?.planId);
  if(!p||req.body?.consent!==true||req.body?.expectedMonthlyCents!==p.monthlyCents)fail(400,'Confirm monthly amount and terms');
  const a=await reserve(db,req,'stripe',p),o=a.order;
  let s;
  if(o.checkout_session){s=await stripe.session(o.checkout_session);}
  else{if(Date.now()-Date.parse(o.created_at)>23*3600000)fail(409,'Previous checkout requires reconciliation');s=await stripe.checkout(o,p,a.email);}
  if(!id(s.id,'cs_live_')||s.metadata?.gps_order!==o.id.trim()||s.mode!=='subscription')throw Error('Invalid checkout response');
  if(s.status==='expired'){
   await db.query("UPDATE paid_plan_orders SET status='expired' WHERE id=$1 AND status='pending' AND external_id IS NULL",[o.id]);fail(409,'Checkout expired; choose plan again');
  }
  if(s.status==='complete'){if(id(s.subscription,'sub_'))await syncStripe(db,stripe,s.subscription);fail(409,'Checkout complete; refresh status');}
  const url=trustedUrl(s.url,'https://checkout.stripe.com');
  if(s.status!=='open'||!url||s.amount_total!==p.monthlyCents||s.currency!=='usd')throw Error('Invalid checkout amount or URL');
  const stored=await db.query("UPDATE paid_plan_orders SET checkout_session=$2,checkout_url=$3 WHERE id=$1 AND status='pending' AND (checkout_session IS NULL OR checkout_session=$2)",[o.id,s.id,url]);
  if(!stored.rowCount)fail(409,'Checkout changed; refresh status');
  res.json({url});
 }));
 router.post('/paid-plans/stripe/portal',safe(async(req,res)=>{
  if(!stripe)fail(503,'Stripe unavailable');await eligible(db,req);
  const o=(await db.query("SELECT stripe_customer FROM paid_plan_orders WHERE customer_id=$1 AND provider='stripe' AND stripe_customer IS NOT NULL ORDER BY created_at DESC LIMIT 1",[req.customerId])).rows[0];
  if(!id(o?.stripe_customer,'cus_'))fail(404,'No Stripe customer');const s=await stripe.portal(o.stripe_customer),url=trustedUrl(s.url,'https://billing.stripe.com');if(!url)throw Error('Invalid portal URL');res.json({url});
 }));
 // Existing shared tester and administrator accounts cannot buy until individual accounts are explicitly enabled.
 router.put('/admin/customers/:id/paid-plans',json,safe(async(req,res)=>{
  if(req.customerRole!=='admin')fail(403,'Forbidden');const customerId=req.params.id;
  if(!/^[1-9]\d{0,14}$/.test(customerId)||typeof req.body?.enabled!=='boolean'||(req.body?.managedAccess!==undefined&&req.body.managedAccess!==true)||(!req.body.enabled&&req.body?.managedAccess===true))fail(400,'Invalid account');
  await tx(db,async c=>{
   const admin=await c.query("SELECT a.id FROM customer_accounts a JOIN customer_sessions s ON s.customer_id=a.id WHERE a.id=$1 AND a.role='admin' AND a.active AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>now() FOR SHARE OF a,s",[req.customerId,req.sessionId]);if(!admin.rowCount)fail(403,'Forbidden');
   const account=await c.query("SELECT id FROM customer_accounts WHERE id=$1 AND active AND role='customer' AND password_hash<>'pending-activation' FOR SHARE",[customerId]);if(!account.rowCount)fail(404,'Activated customer not found');
   await c.query('INSERT INTO paid_plan_accounts(customer_id,account_ref,enabled,managed_access) VALUES($1,$2,$3,$4) ON CONFLICT(customer_id) DO UPDATE SET enabled=EXCLUDED.enabled,managed_access=paid_plan_accounts.managed_access OR EXCLUDED.managed_access',[customerId,random(),req.body.enabled,req.body.managedAccess===true]);
   await c.query('INSERT INTO admin_audit(admin_id,action,target_id) VALUES($1,$2,$3)',[req.customerId,req.body.enabled?'paid_plans_enable':'paid_plans_disable',customerId]);
  });res.json({ok:true});
 }));
 router.get('/admin/commercial-accounts',safe(async(req,res)=>{
  if(req.customerRole!=='admin')fail(403,'Forbidden');
  const r=await db.query("SELECT a.id,a.email,a.active,(a.password_hash<>'pending-activation') AS email_ready,p.enabled,p.managed_access,(SELECT count(*)::int FROM customer_vehicle_access v WHERE v.customer_id=a.id) AS assigned,o.plan_id,o.status,o.renewal_at,o.verified_at,o.vehicles FROM customer_accounts a JOIN paid_plan_accounts p ON p.customer_id=a.id LEFT JOIN LATERAL (SELECT * FROM paid_plan_orders WHERE customer_id=a.id ORDER BY CASE WHEN status IN ('pending','active','past_due') THEN 0 ELSE 1 END,created_at DESC LIMIT 1) o ON true ORDER BY a.id DESC LIMIT 500");
  res.json({accounts:r.rows.map(x=>({customerId:Number(x.id),email:x.email,active:x.active,emailReady:x.email_ready,purchasesEnabled:x.enabled,managed:x.managed_access,assigned:x.assigned,planId:x.plan_id??null,status:x.status??'no_subscription',renewalAt:x.renewal_at??null,verifiedAt:x.verified_at??null,vehicleLimit:x.vehicles??0}))});
 }));
 router.get('/admin/paid-plan-orders',safe(async(req,res)=>{
  if(req.customerRole!=='admin')fail(403,'Forbidden');
  const r=await db.query('SELECT customer_id,plan_id,provider,status,vehicles,amount_cents,renewal_at,verified_at FROM paid_plan_orders ORDER BY created_at DESC LIMIT 100');
  res.json({orders:r.rows.map(x=>({customerId:Number(x.customer_id),...publicOrder(x)}))});
 }));
}
async function reconcilePaidPlans(db,{stripe,play}){
 if(!stripe&&!play)return;
 const list=await db.query("SELECT o.*,a.account_ref FROM paid_plan_orders o JOIN paid_plan_accounts a USING(customer_id) WHERE o.status IN ('pending','active','past_due') AND ((o.provider='play' AND o.play_token_cipher IS NOT NULL) OR (o.provider='stripe' AND o.external_id IS NOT NULL)) AND (o.verified_at IS NULL OR o.verified_at<now()-interval '10 minutes') ORDER BY o.verified_at NULLS FIRST LIMIT 20");
 for(const o of list.rows){try{if(o.provider==='play'&&play)await syncPlay(db,play,o,o.account_ref.trim(),play.decrypt(o.play_token_cipher));else if(o.provider==='stripe'&&stripe)await syncStripe(db,stripe,o.external_id);}catch{console.error('Paid plan reconciliation pending');}}
}
const configuredPaidProviders=()=>({stripe:stripeProvider(),play:playProvider()});
module.exports={mountPaidPublic,mountPaidPrivate,configuredPaidProviders,reconcilePaidPlans};
