'use strict';
const crypto=require('node:crypto');
const express=require('express');
const {configuredMailer}=require('./recovery-routes.cjs');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const normalize=s=>typeof s==='string'&&s.trim().length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())?s.trim().toLowerCase():null;
// Never convert a pre-existing customer, tester or administrator into a self-signup.
async function issueSignup(db,email,send){
 const c=await db.connect();let token;
 try{
  await c.query('BEGIN');
  const result=await c.query("INSERT INTO customer_accounts(email,password_hash) VALUES($1,'pending-activation') ON CONFLICT(email) DO NOTHING RETURNING id",[email]);
  if(result.rowCount){
   const id=result.rows[0].id,code=crypto.randomBytes(32).toString('hex'),digest=hash(code);
   await c.query('INSERT INTO paid_plan_accounts(customer_id,account_ref,enabled,managed_access) VALUES($1,$2,true,true)',[id,crypto.randomBytes(24).toString('hex')]);
   await c.query("INSERT INTO customer_setup_tokens(token_hash,customer_id,expires_at,purpose) VALUES($1,$2,now()+interval '30 minutes','email_recovery')",[digest,id]);
   token={code,digest};
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 if(!token)return;
 try{await send({to:email,code:token.code,idempotencyKey:token.digest,kind:'signup'});}
 catch{await db.query("UPDATE customer_setup_tokens SET consumed_at=now() WHERE token_hash=$1 AND purpose='email_recovery' AND consumed_at IS NULL",[token.digest]);throw Error('Signup delivery failed');}
}
function mountSignupRoutes(router,db,{enabled=process.env.GPS_COMMERCIAL_SIGNUP_ENABLED==='yes',send=configuredMailer()}={}){
 // Bounded queue: anonymous clients get the same response even for duplicate emails.
 const queue=[],attempts=new Map();let working=false,start=Date.now(),total=0;
 async function drain(){
  if(working)return;working=true;
  try{while(queue.length){try{await issueSignup(db,queue.shift(),send);}catch{console.error('Signup request processing failed');}}}
  finally{working=false;}
 }
 router.get('/signup/status',(_req,res)=>res.json({available:enabled&&typeof send==='function'}));
 router.post('/signup',express.json({limit:'1kb'}),(req,res)=>{
  const email=normalize(req.body?.email);
  if(!email||req.body?.consent!==true)return res.status(400).json({error:'Valid email and explicit request required'});
  if(!enabled||typeof send!=='function')return res.status(503).json({error:'Registration unavailable; contact support'});
  const now=Date.now();if(now-start>=300000){start=now;total=0;attempts.clear();}
  const ip='ip:'+(req.ip||'unknown'),account='email:'+hash(email);
  const ipCount=(attempts.get(ip)||0)+1,accountCount=(attempts.get(account)||0)+1;
  if(attempts.size<1000){attempts.set(ip,ipCount);attempts.set(account,accountCount);
   if(++total<=100&&ipCount<=5&&accountCount<=1&&queue.length<20){queue.push(email);setImmediate(drain);}
  }
  res.status(202).json({accepted:true});
 });
}
module.exports={issueSignup,mountSignupRoutes,normalize};
