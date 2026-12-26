'use strict';
const crypto=require('node:crypto');
const CATALOG=Object.freeze([
 Object.freeze({id:'ruta_esencial',name:'Ruta Esencial',monthlyCents:799,vehicles:1,productId:'ruta_esencial',basePlanId:'monthly'}),
 Object.freeze({id:'centinela_360',name:'Centinela 360',monthlyCents:1099,vehicles:1,productId:'centinela_360',basePlanId:'monthly'}),
 Object.freeze({id:'flota_elite_5',name:'Flota Élite',monthlyCents:4245,vehicles:5,productId:'flota_elite_5',basePlanId:'monthly'})
]);
const findPlan=id=>CATALOG.find(x=>x.id===id);
const id=(x,p)=>typeof x==='string'&&x.startsWith(p)&&/^[a-zA-Z0-9_]{5,256}$/.test(x);
const orderId=x=>typeof x==='string'&&/^[a-f0-9]{48}$/.test(x);
const tokenHash=x=>crypto.createHash('sha256').update(x).digest('hex');
function trustedUrl(v,origin){try{const u=new URL(v);return u.origin===origin&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function stripeProvider(env=process.env,fetcher=globalThis.fetch){
 if(env.GPS_PAID_STRIPE_ENABLED!=='yes'||!/^([sr]k)_live_[A-Za-z0-9]+$/.test(env.GPS_STRIPE_LIVE_KEY||'')||!/^whsec_[A-Za-z0-9]+$/.test(env.GPS_STRIPE_LIVE_WEBHOOK_SECRET||''))return null;
 const secret=env.GPS_STRIPE_LIVE_WEBHOOK_SECRET;
 async function call(path,method='GET',body,key){
  const headers={Authorization:'Bearer '+env.GPS_STRIPE_LIVE_KEY,'Stripe-Version':'2025-03-31.basil'};
  if(body)headers['Content-Type']='application/x-www-form-urlencoded';
  if(key)headers['Idempotency-Key']=key;
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method,headers,body:body?new URLSearchParams(body):undefined,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Stripe unavailable');
  const j=await r.json();if(j.livemode!==true)throw Error('Non-live Stripe response');return j;
 }
 const back='https://api.gpsecuadorpro.com/api/customer/portal';
 return {secret,
  checkout:(o,p,mail)=>call('checkout/sessions','POST',{
   mode:'subscription',customer_email:mail,client_reference_id:o.id,'payment_method_types[0]':'card',
   'metadata[gps_order]':o.id,'subscription_data[metadata][gps_order]':o.id,
   'line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(p.monthlyCents),
   'line_items[0][price_data][recurring][interval]':'month','line_items[0][price_data][product_data][name]':'GPS Ecuador Pro · '+p.name+' ('+p.vehicles+' veh.)',
   'line_items[0][quantity]':'1',success_url:back,cancel_url:back
  },'gps-paid-'+o.id),
  session:s=>call('checkout/sessions/'+encodeURIComponent(s)),
  subscription:s=>call('subscriptions/'+encodeURIComponent(s)),
  portal:c=>call('billing_portal/sessions','POST',{customer:c,return_url:back})
 };
}
function stripeEvent(raw,header,secret,now=Date.now()){
 if(!Buffer.isBuffer(raw)||typeof header!=='string'||header.length>4096||!secret)return null;
 const parts=header.split(',').map(x=>x.split('=')),t=parts.find(x=>x[0]==='t')?.[1];
 if(!/^\d{1,12}$/.test(t||'')||Math.abs(now/1000-Number(t))>300)return null;
 const expected=crypto.createHmac('sha256',secret).update(t+'.').update(raw).digest();
 if(!parts.some(([k,v])=>k==='v1'&&/^[a-f0-9]{64}$/.test(v||'')&&crypto.timingSafeEqual(expected,Buffer.from(v,'hex'))))return null;
 try{const e=JSON.parse(raw);return e.livemode===true&&id(e.id,'evt_')&&e.data?.object?.livemode===true?e:null;}catch{return null;}
}
function stripeState(s,o){
 const item=s.items?.data?.[0],price=item?.price;
 if(s.livemode!==true||!id(s.id,'sub_')||s.metadata?.gps_order!==o.id||!id(s.customer,'cus_')||
    s.items?.data?.length!==1||s.items?.has_more||item.quantity!==1||price?.unit_amount!==o.amount_cents||price.currency!=='usd'||price.recurring?.interval!=='month'||price.recurring?.interval_count!==1)throw Error('Stripe plan mismatch');
 const end=Number(item.current_period_end??s.current_period_end);
 const map={active:'active',past_due:'past_due',unpaid:'past_due',incomplete:'pending',incomplete_expired:'expired',canceled:'canceled',paused:'past_due'};
 const state=map[s.status];if(!state||!Number.isFinite(end)||end<=0)throw Error('Unknown Stripe subscription');
 return {status:state,renewal:new Date(end*1000).toISOString(),externalId:s.id,customer:s.customer};
}
function playProvider(env=process.env,fetcher=globalThis.fetch){
 if(env.GPS_PAID_PLAY_ENABLED!=='yes'||!env.GPS_PLAY_SERVICE_ACCOUNT_JSON||!/^[a-f0-9]{64}$/i.test(env.GPS_PLAY_TOKEN_KEY||''))return null;
 let service;try{service=JSON.parse(env.GPS_PLAY_SERVICE_ACCOUNT_JSON);if(!service.client_email||!service.private_key)return null;crypto.createPrivateKey(service.private_key);}catch{return null;}
 const key=Buffer.from(env.GPS_PLAY_TOKEN_KEY,'hex');let cached=null;let until=0;
 async function access(){
  if(cached&&Date.now()<until)return cached;
  const t=Math.floor(Date.now()/1000),enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const assertion=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:service.client_email,scope:'https://www.googleapis.com/auth/androidpublisher',aud:'https://oauth2.googleapis.com/token',iat:t,exp:t+3600});
  const signed=assertion+'.'+crypto.sign('RSA-SHA256',Buffer.from(assertion),service.private_key).toString('base64url');
  const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signed}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Play auth unavailable');const j=await r.json();if(!j.access_token)throw Error('Play auth invalid');cached=j.access_token;until=Date.now()+Math.max(0,Math.min(3300,j.expires_in-60))*1000;return cached;
 }
 async function call(path,method='GET'){
  const r=await fetcher('https://androidpublisher.googleapis.com/androidpublisher/v3/applications/ec.gpsecuador.mobile/purchases/'+path,{method,headers:{Authorization:'Bearer '+await access(),...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body:'{}'}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Play verification unavailable');return method==='POST'?null:r.json();
 }
 return {
  lookup:t=>call('subscriptionsv2/tokens/'+encodeURIComponent(t)),
  acknowledge:(t,p)=>call('subscriptions/'+encodeURIComponent(p)+'/tokens/'+encodeURIComponent(t)+':acknowledge','POST'),
  encrypt:t=>{const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);const data=Buffer.concat([cipher.update(t,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),data].map(x=>x.toString('base64url')).join('.');},
  decrypt:v=>{const [iv,tag,data]=v.split('.').map(x=>Buffer.from(x,'base64url'));const d=crypto.createDecipheriv('aes-256-gcm',key,iv);d.setAuthTag(tag);return Buffer.concat([d.update(data),d.final()]).toString('utf8');}
 };
}
function playState(s,o,ref){
 const p=findPlan(o.plan_id),line=s.lineItems?.[0];
 if(!p||s.testPurchase!==undefined||s.externalAccountIdentifiers?.obfuscatedExternalAccountId!==ref||s.externalAccountIdentifiers?.obfuscatedExternalProfileId!==o.id||
    s.lineItems?.length!==1||line?.productId!==p.productId||line?.offerDetails?.basePlanId!==p.basePlanId||line?.offerDetails?.offerId)throw Error('Play account or plan mismatch');
 const end=Date.parse(line.expiryTime),map={SUBSCRIPTION_STATE_PENDING:'pending',SUBSCRIPTION_STATE_ACTIVE:'active',SUBSCRIPTION_STATE_IN_GRACE_PERIOD:'past_due',SUBSCRIPTION_STATE_ON_HOLD:'past_due',SUBSCRIPTION_STATE_PAUSED:'past_due',SUBSCRIPTION_STATE_EXPIRED:'expired',SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED:'canceled',SUBSCRIPTION_STATE_CANCELED:'active'};
 let state=map[s.subscriptionState];if(!state)throw Error('Unknown Play state');
 if(state==='active'&&(!Number.isFinite(end)||end<=Date.now()))state='expired';
 return {status:state,renewal:Number.isFinite(end)?new Date(end).toISOString():null,ack:s.acknowledgementState==='ACKNOWLEDGEMENT_STATE_PENDING'&&['active','past_due'].includes(state)};
}
module.exports={CATALOG,findPlan,id,orderId,tokenHash,trustedUrl,stripeProvider,stripeEvent,stripeState,playProvider,playState};
