'use strict';
const express=require('express');
const crypto=require('node:crypto');
const validId=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{5,150}$/.test(v);
const checkoutUrl=v=>{try{const u=new URL(v);return u.origin==='https://checkout.stripe.com'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
function stripeTestProvider(env=process.env,fetcher=globalThis.fetch){
 const key=env.GPS_STRIPE_TEST_KEY,secret=env.GPS_STRIPE_TEST_WEBHOOK_SECRET;
 if(!key||!secret||!/^([sr]k)_test_[A-Za-z0-9]+$/.test(key)||!/^whsec_[A-Za-z0-9]+$/.test(secret))return null;
 async function call(path,method,body,idempotencyKey){
  const headers={Authorization:'Bearer '+key,'Stripe-Version':'2025-03-31.basil'};
  if(body)headers['Content-Type']='application/x-www-form-urlencoded';
  if(idempotencyKey)headers['Idempotency-Key']=idempotencyKey;
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method,headers,body:body?new URLSearchParams(body):undefined,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Test billing provider unavailable');
  const j=await r.json();
  if(j.livemode!==false)throw Error('Non-test provider response rejected');
  return j;
 }
 return {secret,
  create:({attempt,amount,mail})=>call('checkout/sessions','POST',{
   mode:'subscription','payment_method_types[0]':'card',customer_email:mail,client_reference_id:attempt,
   'metadata[gps_attempt]':attempt,'subscription_data[metadata][gps_attempt]':attempt,
   'line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(amount),
   'line_items[0][price_data][recurring][interval]':'month','line_items[0][price_data][product_data][name]':'GPS Ecuador Pro · TEST',
   'line_items[0][quantity]':'1',success_url:'https://api.gpsecuadorpro.com/api/customer/billing/return',
   cancel_url:'https://api.gpsecuadorpro.com/api/customer/billing/return',
  },attempt),
  cancel:id=>call('subscriptions/'+id,'DELETE')};
}
function verifyEvent(raw,header,secret,now=Date.now()){
 if(!Buffer.isBuffer(raw)||typeof header!=='string'||header.length>4096||!secret)return null;
 const parts=header.split(',').map(p=>p.split('='));
 const timestamp=parts.find(([k])=>k==='t')?.[1];
 if(!/^\d{1,12}$/.test(timestamp||'')||Math.abs(now/1000-Number(timestamp))>300)return null;
 const expected=crypto.createHmac('sha256',secret).update(timestamp+'.').update(raw).digest();
 if(!parts.some(([k,v])=>k==='v1'&&/^[a-f0-9]{64}$/.test(v||'')&&crypto.timingSafeEqual(expected,Buffer.from(v,'hex'))))return null;
 try{const e=JSON.parse(raw);return e.livemode===false&&validId(e.id,'evt_')&&Number.isInteger(e.created)&&e.data?.object?e:null;}catch{return null;}
}
async function processEvent(db,event){
 const o=event.data.object;
 if(o.livemode!==false)return;
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  const accepted=await c.query('INSERT INTO stripe_test_events(event_id,event_type) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_id',[event.id,event.type]);
  if(!accepted.rowCount){await c.query('COMMIT');return;}
  if(event.type==='checkout.session.completed'&&o.mode==='subscription'&&o.payment_status==='paid'&&validId(o.id,'cs_test_')&&validId(o.subscription,'sub_')&&typeof o.metadata?.gps_attempt==='string'&&/^[a-f0-9]{48}$/.test(o.metadata.gps_attempt)){
   // Verify test session, immutable amount and original server-created attempt. Never update actual service access.
   await c.query("UPDATE stripe_test_checkout SET status='active',stripe_session=$2,stripe_subscription=$3,last_event_at=$4 WHERE attempt=$1 AND (stripe_session=$2 OR (stripe_session IS NULL AND status='pending')) AND (stripe_subscription IS NULL OR stripe_subscription=$3) AND status IN ('open','pending','active') AND amount_cents=$5 AND $6='usd' AND last_event_at<=$4",[o.metadata.gps_attempt,o.id,o.subscription,event.created,o.amount_total,o.currency]);
  }else if(event.type==='checkout.session.expired'&&validId(o.id,'cs_test_')){
   await c.query("UPDATE stripe_test_checkout SET status='expired',last_event_at=$2 WHERE stripe_session=$1 AND status IN ('open','pending') AND last_event_at<=$2",[o.id,event.created]);
  }else if(event.type==='customer.subscription.deleted'&&validId(o.id,'sub_')){
   const attempt=typeof o.metadata?.gps_attempt==='string'&&/^[a-f0-9]{48}$/.test(o.metadata.gps_attempt)?o.metadata.gps_attempt:null;
   await c.query("UPDATE stripe_test_checkout SET status='canceled',stripe_subscription=$1,last_event_at=GREATEST(last_event_at,$2) WHERE stripe_subscription=$1 OR (attempt=$3 AND stripe_subscription IS NULL AND status IN ('pending','open'))",[o.id,event.created,attempt]);
  }else if(event.type==='invoice.paid'||event.type==='invoice.payment_failed'){
   const sub=o.parent?.subscription_details?.subscription??o.subscription;
   const attempt=o.parent?.subscription_details?.metadata?.gps_attempt??o.subscription_details?.metadata?.gps_attempt;
   const linked=typeof attempt==='string'&&/^[a-f0-9]{48}$/.test(attempt)?attempt:null;
   const amount=event.type==='invoice.paid'?o.amount_paid:o.amount_due;
   if(validId(sub,'sub_')&&validId(o.id,'in_')&&Number.isInteger(amount)&&amount>=0&&o.currency==='usd'){
    // Test invoice ledger only; a browser success redirect never verifies payment.
    await c.query(`INSERT INTO stripe_test_invoices(invoice_id,checkout_attempt,status,amount_cents,currency,last_event_at)
     SELECT $1,attempt,$3,$4,$5,$6 FROM stripe_test_checkout WHERE stripe_subscription=$2 OR (attempt=$7 AND stripe_subscription IS NULL)
     ON CONFLICT(invoice_id) DO UPDATE SET status=EXCLUDED.status,amount_cents=EXCLUDED.amount_cents,last_event_at=EXCLUDED.last_event_at
     WHERE stripe_test_invoices.status<>'paid' AND stripe_test_invoices.last_event_at<=EXCLUDED.last_event_at`,
     [o.id,sub,event.type==='invoice.paid'?'paid':'failed',amount,o.currency,event.created,linked]);
   }
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
function mountBillingPublic(router,db,provider){
 router.get('/billing/return',(_req,res)=>res.set({'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'}).type('html').send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GPS Ecuador</title><h1>GPS Ecuador · Prueba / Test</h1><p>Vuelve a la aplicación y consulta el estado. Esta página no confirma un pago.</p><p>Return to the app and check status. This page does not confirm a payment.</p>'));
 router.post('/billing/webhook',express.raw({type:'application/json',limit:'128kb'}),async(req,res)=>{
  if(!provider)return res.status(503).json({error:'Test billing unavailable'});
  const event=verifyEvent(req.body,req.get('stripe-signature'),provider.secret);
  if(!event)return res.status(400).json({error:'Invalid test event'});
  try{await processEvent(db,event);res.json({received:true});}
  catch(e){console.error('Test billing event processing failed',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}
 });
}
function mountBillingPrivate(router,db,provider){
 const safe=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){console.error('Test billing error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}};
 router.get('/billing/status',safe(async(req,res)=>{
  const plan=await db.query('SELECT plan_name,monthly_cents FROM customer_service_plans WHERE customer_id=$1',[req.customerId]);
  const r=await db.query('SELECT attempt,amount_cents,status FROM stripe_test_checkout WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 1',[req.customerId]);
  const invoices=await db.query('SELECT i.status,i.amount_cents,i.currency FROM stripe_test_invoices i JOIN stripe_test_checkout c ON c.attempt=i.checkout_attempt WHERE c.customer_id=$1 ORDER BY i.last_event_at DESC LIMIT 20',[req.customerId]);
  res.json({testOnly:true,available:!!provider,plan:plan.rows[0]?{name:plan.rows[0].plan_name,monthlyCents:plan.rows[0].monthly_cents}:null,subscription:r.rows[0]?{status:r.rows[0].status,monthlyCents:r.rows[0].amount_cents}:null,invoices:invoices.rows.map(x=>({status:x.status,amountCents:x.amount_cents,currency:x.currency}))});
 }));
 router.post('/billing/checkout',express.json({limit:'1kb'}),safe(async(req,res)=>{
  if(req.body?.consent!==true||req.body?.testOnly!==true||!Number.isInteger(req.body?.expectedMonthlyCents))return res.status(400).json({error:'Test consent and amount required'});
  if(!provider)return res.status(503).json({error:'Test billing unavailable'});
  if(req.customerRole!=='customer')return res.status(403).json({error:'Customer account required'});
  const c=await db.connect();let row,mail;
  try{
   await c.query('BEGIN');
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['stripe-test:'+req.customerId]);
   const a=await c.query("SELECT email FROM customer_accounts WHERE id=$1 AND active AND role='customer' FOR SHARE",[req.customerId]);
   const plan=await c.query('SELECT monthly_cents FROM customer_service_plans WHERE customer_id=$1',[req.customerId]);
   if(!a.rowCount||!plan.rowCount||plan.rows[0].monthly_cents<50){await c.query('ROLLBACK');return res.status(409).json({error:'Eligible test plan required'});}
   mail=a.rows[0].email;
   const prior=await c.query("SELECT * FROM stripe_test_checkout WHERE customer_id=$1 AND status IN ('pending','open','active') ORDER BY created_at DESC LIMIT 1",[req.customerId]);row=prior.rows[0];
   if(req.body.expectedMonthlyCents!==(row?.amount_cents??plan.rows[0].monthly_cents)){await c.query('ROLLBACK');return res.status(409).json({error:'Test amount changed'});}
   if(row?.status==='active'){await c.query('ROLLBACK');return res.status(409).json({error:'Test subscription exists'});}
   if(row?.status==='open'){await c.query('COMMIT');return res.json({testOnly:true,url:row.checkout_url});}
   if(row&&Date.now()-new Date(row.created_at).getTime()>23*3600000){await c.query('ROLLBACK');return res.status(409).json({error:'Pending attempt requires reconciliation'});}
   if(!row){const attempt=crypto.randomBytes(24).toString('hex');row=(await c.query('INSERT INTO stripe_test_checkout(attempt,customer_id,amount_cents) VALUES($1,$2,$3) RETURNING *',[attempt,req.customerId,plan.rows[0].monthly_cents])).rows[0];}
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
  const result=await provider.create({attempt:row.attempt,amount:row.amount_cents,mail});
  const url=checkoutUrl(result.url);
  if(result.livemode!==false||!validId(result.id,'cs_test_')||!url)throw Error('Invalid test checkout response');
  const stored=await db.query("UPDATE stripe_test_checkout SET status='open',stripe_session=$2,checkout_url=$3 WHERE attempt=$1 AND status IN ('pending','open') AND (stripe_session IS NULL OR stripe_session=$2)",[row.attempt,result.id,url]);
  if(!stored.rowCount)return res.status(409).json({error:'Test checkout state changed; refresh status'});
  res.json({testOnly:true,url});
 }));
 router.post('/billing/cancel',express.json({limit:'1kb'}),safe(async(req,res)=>{
  if(req.body?.consent!==true||req.body?.testOnly!==true)return res.status(400).json({error:'Test consent required'});
  if(!provider)return res.status(503).json({error:'Test billing unavailable'});
  const r=await db.query("SELECT attempt,stripe_subscription FROM stripe_test_checkout WHERE customer_id=$1 AND status='active'",[req.customerId]);
  if(!r.rowCount||!validId(r.rows[0].stripe_subscription,'sub_'))return res.status(404).json({error:'No active test subscription'});
  const result=await provider.cancel(r.rows[0].stripe_subscription);
  if(result.livemode!==false||result.id!==r.rows[0].stripe_subscription||result.status!=='canceled')throw Error('Test cancellation not confirmed');
  await db.query("UPDATE stripe_test_checkout SET status='canceled' WHERE attempt=$1",[r.rows[0].attempt]);res.status(204).end();
 }));
}
module.exports={stripeTestProvider,verifyEvent,processEvent,mountBillingPrivate,mountBillingPublic};
