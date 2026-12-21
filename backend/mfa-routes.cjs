'use strict';
const express=require('express');
const crypto=require('node:crypto');
const mfa=require('./lib/mfa.cjs');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const invalid={status:401,body:{error:'Invalid credentials'}};
const challenge={status:428,body:{error:'Second factor required',code:'MFA_REQUIRED'}};
const passwordValid=x=>typeof x==='string'&&x.length>0&&x.length<=1024;
const secretValid=x=>typeof x==='string'&&x.length<=40;
async function transaction(db,fn){
 const c=await db.connect();
 try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}
 catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function factor(c,id){
 const r=await c.query('SELECT secret_cipher,enabled,pending_expires_at,last_used_step,recovery_hashes FROM customer_mfa WHERE customer_id=$1',[id]);
 return r.rows[0]??null;
}
async function consumeFactor(c,id,state,code,key){
 if(!key)throw Error('MFA unavailable');
 if(!secretValid(code))return false;
 const remaining=mfa.consumeRecovery(state.recovery_hashes,code);
 if(remaining){
  await c.query('UPDATE customer_mfa SET recovery_hashes=$2 WHERE customer_id=$1',[id,remaining]);
  return true;
 }
 const secret=mfa.decrypt(state.secret_cipher,key,id);
 const step=mfa.verifyTotp(secret,code,state.last_used_step);
 if(step===null)return false;
 await c.query('UPDATE customer_mfa SET last_used_step=$2 WHERE customer_id=$1',[id,step]);return true;
}
// The account row lock serializes login, password reset, enrollment and factor consumption.
// Never issue a session before verification or silently fall back if an enabled factor is unavailable.
async function loginWithMfa(db,credentials,verify,key=mfa.keyFromEnv()){
 const {email,password,secondFactor}=credentials;
 return transaction(db,async c=>{
  const r=await c.query('SELECT id,password_hash,role FROM customer_accounts WHERE email=$1 AND active=true FOR UPDATE',[email.trim().toLowerCase()]);
  const account=r.rows[0];
  if(!account||!await verify(password,account.password_hash))return invalid;
  const state=await factor(c,account.id);
  if(state?.enabled){
   if(!key)throw Error('MFA unavailable');
   if(!secondFactor)return challenge;
   if(!await consumeFactor(c,account.id,state,secondFactor,key))return invalid;
  }
  const token=crypto.randomBytes(32).toString('hex');
  await c.query("INSERT INTO customer_sessions(customer_id,token_hash,expires_at) VALUES($1,$2,now()+interval '7 days')",[account.id,hash(token)]);
  return {status:200,body:{token,expiresInSeconds:604800,role:account.role}};
 });
}
async function authorizedAccount(c,req,verify,password){
 // Check the session again inside the transaction. Share the lock order with password reset.
 const r=await c.query('SELECT id,password_hash FROM customer_accounts WHERE id=$1 AND active=true FOR UPDATE',[req.customerId]);
 if(!r.rows.length||!await verify(password,r.rows[0].password_hash))return false;
 const s=await c.query('SELECT id FROM customer_sessions WHERE id=$1 AND customer_id=$2 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE',[req.sessionId,req.customerId]);
 return s.rows.length>0;
}
const revokeOthers=(c,req)=>c.query('UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND id<>$2 AND revoked_at IS NULL',[req.customerId,req.sessionId]);
function mountMfaRoutes(router,db,verify,key=mfa.keyFromEnv()){
 // Account-scoped throttling for authenticated changes. Login already has a separate IP/account limiter.
 let start=Date.now();const attempts=new Map();
 function throttle(req,res,next){
  const now=Date.now();if(now-start>=300000){start=now;attempts.clear();}
  const id=String(req.customerId),count=(attempts.get(id)||0)+1;
  if(count>8||(!attempts.has(id)&&attempts.size>=10000)){res.set('Retry-After','300');return res.status(429).json({error:'Try again later'});}
  attempts.set(id,count);next();
 }
 const wrap=fn=>async(req,res)=>{
  try{const r=await fn(req);res.status(r.status??200).json(r.body);}
  catch{res.status(503).json({error:'Second factor service unavailable'});}
 };
 router.get('/mfa',wrap(async req=>{
  const state=await factor(db,req.customerId);
  return {body:{available:!!key,enabled:state?.enabled===true,recoveryCodesRemaining:state?.enabled?state.recovery_hashes.length:0}};
 }));
 const write=(path,fn)=>router.post(path,express.json({limit:'4kb'}),throttle,wrap(async req=>{
  if(!key)return {status:503,body:{error:'Second factor service unavailable'}};
  if(!passwordValid(req.body?.password)||req.body?.consent!==true)return {status:400,body:{error:'Password and explicit consent required'}};
  return transaction(db,async c=>{
   if(!await authorizedAccount(c,req,verify,req.body.password))return invalid;
   return fn(c,req,await factor(c,req.customerId));
  });
 }));
 write('/mfa/begin',async(c,req,state)=>{
  if(state?.enabled)return {status:409,body:{error:'Second factor already enabled'}};
  const secret=crypto.randomBytes(20),encrypted=mfa.encrypt(secret,key,req.customerId);
  await c.query("INSERT INTO customer_mfa(customer_id,secret_cipher,pending_expires_at) VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(customer_id) DO UPDATE SET secret_cipher=EXCLUDED.secret_cipher,pending_expires_at=EXCLUDED.pending_expires_at,last_used_step=NULL,recovery_hashes='{}' WHERE NOT customer_mfa.enabled",[req.customerId,encrypted]);
  return {body:{secret:mfa.base32(secret),issuer:'GPS Ecuador',algorithm:'SHA1',digits:6,period:30,expiresInSeconds:600}};
 });
 write('/mfa/confirm',async(c,req,state)=>{
  if(!state||state.enabled||!state.pending_expires_at||+new Date(state.pending_expires_at)<=Date.now())return {status:409,body:{error:'Enrollment expired; start again'}};
  const step=mfa.verifyTotp(mfa.decrypt(state.secret_cipher,key,req.customerId),req.body.code);
  if(step===null)return invalid;
  const codes=mfa.recoveryCodes();
  await c.query('UPDATE customer_mfa SET enabled=true,pending_expires_at=NULL,last_used_step=$2,recovery_hashes=$3 WHERE customer_id=$1',[req.customerId,step,codes.map(mfa.recoveryDigest)]);
  await revokeOthers(c,req);
  return {body:{enabled:true,recoveryCodes:codes}};
 });
 write('/mfa/disable',async(c,req,state)=>{
  if(!state?.enabled)return {status:409,body:{error:'Second factor not enabled'}};
  if(!await consumeFactor(c,req.customerId,state,req.body.code,key))return invalid;
  await c.query('DELETE FROM customer_mfa WHERE customer_id=$1',[req.customerId]);
  await revokeOthers(c,req);
  return {body:{enabled:false}};
 });
}
module.exports={loginWithMfa,mountMfaRoutes};
