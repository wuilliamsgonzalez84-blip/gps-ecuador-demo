'use strict';
const crypto=require('node:crypto');
const express=require('express');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const normalized=x=>typeof x==='string'&&x.trim().length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
// Optional transactional email provider. No keys in code and no arbitrary request destination.
function configuredMailer(env=process.env,fetcher=globalThis.fetch){
 if(!env.RECOVERY_EMAIL_API_KEY||!env.RECOVERY_EMAIL_FROM)return null;
 const from=env.RECOVERY_EMAIL_FROM.trim(),key=env.RECOVERY_EMAIL_API_KEY;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from))return null;
 return async({to,code,idempotencyKey,kind='recovery'})=>{
  const response=await fetcher('https://api.resend.com/emails',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':idempotencyKey},
   body:JSON.stringify({from,to:[to],subject:kind==='signup'?'GPS Ecuador Pro: verifica tu correo / verify your email':'GPS Ecuador Pro: recuperación de contraseña / password recovery',
    text:(kind==='signup'?'Solicitaste crear una cuenta de GPS Ecuador Pro. ':'Solicitaron recuperar tu contraseña de GPS Ecuador Pro. ')+'En la aplicación, abre Activar cuenta o recuperar contraseña e introduce este código de un solo uso:\n\n'+code+'\n\nVence en 30 minutos. Si no lo solicitaste, ignora este mensaje. No compartas el código con nadie.\n\nEnglish: To activate your GPS Ecuador Pro account or reset your password, open Activate account or recover password in the app and enter the one-time code above. It expires in 30 minutes. If you did not request it, ignore this email. Never share the code.'})
  });
  if(!response.ok)throw Error('Email provider rejected request');
 };
}
async function issueRecovery(db,mail,send){
 const c=await db.connect();let token=null,recipient=null;
 try{
  await c.query('BEGIN');
  const r=await c.query("SELECT id,email FROM customer_accounts WHERE email=$1 AND active AND role='customer' FOR UPDATE",[mail]);
  if(r.rowCount){
   const a=r.rows[0];
   const recent=await c.query("SELECT 1 FROM customer_setup_tokens WHERE customer_id=$1 AND purpose='email_recovery' AND created_at>now()-interval '10 minutes' LIMIT 1",[a.id]);
   if(!recent.rowCount){
    const code=crypto.randomBytes(32).toString('hex'),digest=hash(code);
    // A public request must not invalidate an outstanding administrator-issued code.
    await c.query("UPDATE customer_setup_tokens SET consumed_at=now() WHERE customer_id=$1 AND purpose='email_recovery' AND consumed_at IS NULL",[a.id]);
    await c.query("INSERT INTO customer_setup_tokens(token_hash,customer_id,expires_at,purpose) VALUES($1,$2,now()+interval '30 minutes','email_recovery')",[digest,a.id]);
    token={code,digest};recipient=a.email;
   }
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 if(!token)return;
 try{await send({to:recipient,code:token.code,idempotencyKey:token.digest});}
 catch(e){
  // Failed delivery cannot leave a usable code. Do not log recipient, provider body or code.
  await db.query("UPDATE customer_setup_tokens SET consumed_at=now() WHERE token_hash=$1 AND purpose='email_recovery' AND consumed_at IS NULL",[token.digest]);
  throw Error('Recovery delivery failed');
 }
}
function mountRecoveryRoutes(router,db,send=configuredMailer()){
 const queue=[],attempts=new Map();let working=false,start=Date.now(),total=0;
 const drain=async()=>{
  if(working)return;working=true;
  try{while(queue.length){const email=queue.shift();try{await issueRecovery(db,email,send);}catch{console.error('Recovery request processing failed');}}}
  finally{working=false;}
 };
 router.post('/recover-password',express.json({limit:'1kb'}),(req,res)=>{
  const mail=normalized(req.body?.email);
  if(!mail)return res.status(400).json({error:'Invalid email'});
  if(!send)return res.status(503).json({error:'Email recovery unavailable; contact support'});
  const now=Date.now();if(now-start>=300000){start=now;total=0;attempts.clear();}
  const ip='ip:'+(req.ip||'unknown'),account='account:'+hash(mail);
  const ipCount=(attempts.get(ip)||0)+1,accountCount=(attempts.get(account)||0)+1;
  // Same response whether the account exists, is suspended, is throttled or the queue is full.
  if(++total<=100&&ipCount<=5&&accountCount<=1&&attempts.size<1000){
   attempts.set(ip,ipCount);attempts.set(account,accountCount);
   if(queue.length<20){queue.push(mail);setImmediate(drain);}
  }else if(attempts.size<1000){attempts.set(ip,ipCount);attempts.set(account,accountCount);}
  res.status(202).json({accepted:true});
 });
}
module.exports={configuredMailer,issueRecovery,mountRecoveryRoutes};
