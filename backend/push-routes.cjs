'use strict';
const {serviceAllowed}=require('./lib/plan-access-sql.cjs');
const express=require('express');
const crypto=require('node:crypto');
const fs=require('node:fs');
// FID is the only target; no public topics or location/account details in notifications.
const validFid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{22}$/.test(x);
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function createFcmSender(env=process.env,fetcher=globalThis.fetch){
 if(!env.GPS_FCM_SERVICE_ACCOUNT_FILE)return null;
 const a=JSON.parse(fs.readFileSync(env.GPS_FCM_SERVICE_ACCOUNT_FILE,'utf8'));
 if(a.type!=='service_account'||!a.client_email||!a.private_key||!/^[-a-z0-9]{4,63}$/.test(a.project_id))throw Error('Invalid FCM configuration');
 const key=crypto.createPrivateKey(a.private_key);let cachedToken=null,expires=0;
 async function access(){
  const now=Math.floor(Date.now()/1000);
  if(cachedToken&&expires>now+60)return cachedToken;
  const assertion=b64({alg:'RS256',typ:'JWT'})+'.'+b64({iss:a.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});
  const signed=assertion+'.'+crypto.sign('RSA-SHA256',Buffer.from(assertion),key).toString('base64url');
  const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signed})});
  if(!r.ok)throw Error('FCM authorization failed');const j=await r.json();
  if(typeof j.access_token!=='string'||!Number.isFinite(j.expires_in))throw Error('FCM authorization failed');
  cachedToken=j.access_token;expires=now+Math.min(3600,j.expires_in);return cachedToken;
 }
 return async (fid,binding)=>{
  const token=await access();
  const r=await fetcher('https://fcm.googleapis.com/v1/projects/'+a.project_id+'/messages:send',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({message:{fid,data:{kind:'private_alert',binding},android:{ttl:'300s',priority:'HIGH'}}})});
  if(r.ok)return 'sent';
  if(r.status===404){const err=await r.json().catch(()=>({}));if(err.error?.details?.some(d=>d.errorCode==='UNREGISTERED'))return 'invalid';}
  return 'failed';
 };
}
function mountPushRoutes(router,db,enabled=false){
 const safe=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){console.error('Push settings error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}};
 router.get('/push-settings',safe(async(req,res)=>{
  const r=await db.query('SELECT mute_until FROM push_registrations WHERE session_id=$1 AND customer_id=$2',[req.sessionId,req.customerId]);
  res.json({available:enabled,registered:r.rowCount>0,muteUntil:r.rows[0]?.mute_until??null});
 }));
 router.put('/push-settings',express.json({limit:'1kb'}),safe(async(req,res)=>{
  const {fid,consent,binding}=req.body||{};
  if(!validFid(fid)||consent!==true||typeof binding!=='string'||!/^[a-f0-9]{32}$/.test(binding))return res.status(400).json({error:'Invalid registration or missing consent'});
  if(!enabled)return res.status(503).json({error:'Push unavailable'});
  // Each app installation can have only one current association. One registration per customer session.
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const a=await c.query('SELECT s.id FROM customer_sessions s JOIN customer_accounts a ON a.id=s.customer_id WHERE s.id=$1 AND s.customer_id=$2 AND a.active AND s.revoked_at IS NULL AND s.expires_at>now() FOR SHARE OF a,s',[req.sessionId,req.customerId]);
   if(!a.rowCount){await c.query('ROLLBACK');return res.status(401).json({error:'Unauthorized'});}
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['push-registration']);
   await c.query('DELETE FROM push_registrations WHERE fid=$1 OR session_id=$2',[fid,req.sessionId]);
   await c.query('INSERT INTO push_registrations(fid,customer_id,session_id,binding) VALUES($1,$2,$3,$4)',[fid,req.customerId,req.sessionId,binding]);
   await c.query('COMMIT');res.status(204).end();
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }));
 router.put('/push-settings/mute',express.json({limit:'1kb'}),safe(async(req,res)=>{
  const {minutes}=req.body||{};if(![0,60,480,1440].includes(minutes))return res.status(400).json({error:'Invalid mute time'});
  const r=await db.query("UPDATE push_registrations SET mute_until=CASE WHEN $3::integer=0 THEN NULL ELSE now()+($3::integer * interval '1 minute') END,starts_at=now()+($3::integer * interval '1 minute') WHERE session_id=$1 AND customer_id=$2",[req.sessionId,req.customerId,minutes]);
  if(!r.rowCount)return res.status(404).json({error:'Registration not found'});res.status(204).end();
 }));
 router.delete('/push-settings',safe(async(req,res)=>{
  await db.query('DELETE FROM push_registrations WHERE session_id=$1 AND customer_id=$2',[req.sessionId,req.customerId]);res.status(204).end();
 }));
}
// Claim one delivery in DB before the network call. At most one attempt per event/installation;
// ambiguous network failures are not retried to avoid duplicate popups. Alerts remain in inbox.
async function dispatchPush(db,send){
 if(!send)return 0;
 const r=await db.query(`WITH pending AS (
  SELECT p.id AS registration_id,e.id AS event_id FROM push_registrations p
  JOIN customer_sessions s ON s.id=p.session_id AND s.customer_id=p.customer_id
  JOIN customer_accounts a ON a.id=p.customer_id
  JOIN vehicle_alert_rules rule ON rule.customer_id=p.customer_id AND rule.enabled
  JOIN vehicle_alert_events e ON e.rule_id=rule.id AND e.created_at>=p.starts_at AND e.created_at>now()-interval '5 minutes' AND e.read_at IS NULL
  WHERE a.active AND s.revoked_at IS NULL AND s.expires_at>now() AND (p.mute_until IS NULL OR p.mute_until<=now())
    AND ${serviceAllowed('p.customer_id','advanced')}
    AND NOT EXISTS (SELECT 1 FROM push_deliveries d WHERE d.registration_id=p.id AND d.event_id=e.id)
  ORDER BY e.id,p.id LIMIT 20
 ), claimed AS (
  INSERT INTO push_deliveries(registration_id,event_id) SELECT registration_id,event_id FROM pending ON CONFLICT DO NOTHING RETURNING registration_id,event_id
 ) SELECT registration_id,event_id FROM claimed`);
 let sent=0;
 for(const d of r.rows){
  // Recheck live authorization and mute state immediately before dispatch.
  const target=await db.query(`SELECT p.fid,p.binding FROM push_registrations p JOIN customer_accounts a ON a.id=p.customer_id AND a.active
   JOIN customer_sessions s ON s.id=p.session_id AND s.customer_id=p.customer_id AND s.revoked_at IS NULL AND s.expires_at>now()
   JOIN vehicle_alert_events e ON e.id=$2 AND e.read_at IS NULL AND e.created_at>=p.starts_at
   JOIN vehicle_alert_rules rule ON rule.id=e.rule_id AND rule.customer_id=p.customer_id AND rule.enabled
   WHERE p.id=$1 AND ${serviceAllowed('p.customer_id','advanced')} AND (p.mute_until IS NULL OR p.mute_until<=now())`,[d.registration_id,d.event_id]);
  if(!target.rowCount)continue;
  let result='failed';try{result=await send(target.rows[0].fid,target.rows[0].binding);}catch{}
  if(result==='sent')sent++;
  if(result==='invalid')await db.query('DELETE FROM push_registrations WHERE id=$1',[d.registration_id]);
  else await db.query('UPDATE push_deliveries SET result=$3 WHERE registration_id=$1 AND event_id=$2',[d.registration_id,d.event_id,result==='sent'?'sent':'failed']);
 }
 return sent;
}
module.exports={mountPushRoutes,dispatchPush,createFcmSender,validFid};
