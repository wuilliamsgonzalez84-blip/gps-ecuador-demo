'use strict';
const express=require('express');
const crypto=require('node:crypto');
const {checkVehicleAssignment}=require('./plan-access.cjs');
const {promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const id=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const param=x=>typeof x==='string'&&/^\d{1,15}$/.test(x)&&id(Number(x))?Number(x):null;
const name=x=>typeof x==='string'&&x.trim().length>=1&&x.trim().length<=80?x.trim():null;
const email=x=>typeof x==='string'&&x.trim().length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const codeValid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const passwordValid=x=>typeof x==='string'&&x.length>=12&&x.length<=128;
const dateValid=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===x&&x>='2000-01-01'&&x<='2100-12-31';};
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(status,message)=>{throw new HttpError(status,message)};
function safe(fn){return async(req,res)=>{try{await fn(req,res)}catch(e){
 if(e instanceof HttpError)return res.status(e.status).json({error:e.message});
 if(e.code==='23505')return res.status(409).json({error:'Already exists'});
 if(e.code==='23503')return res.status(404).json({error:'Record not found'});
 console.error('Commercial API error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});
}}}
async function tx(db,fn){const c=await db.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}}
async function customer(c,i){const r=await c.query("SELECT id,active FROM public.customer_accounts WHERE id=$1 AND role='customer' FOR UPDATE",[i]);if(!r.rowCount)fail(404,'Customer not found');return r.rows[0]}
async function audit(c,actor,action,target){await c.query('INSERT INTO public.admin_audit(admin_id,action,target_id) VALUES($1,$2,$3)',[actor,action,target]);}
async function issueCode(c,i){
 const code=crypto.randomBytes(32).toString('hex');
 await c.query('UPDATE public.customer_setup_tokens SET consumed_at=now() WHERE customer_id=$1 AND consumed_at IS NULL',[i]);
 await c.query("INSERT INTO public.customer_setup_tokens(token_hash,customer_id,expires_at) VALUES($1,$2,now()+interval '30 minutes')",[hash(code),i]);
 return code;
}
// Anonymous endpoint, token is random, single-use, expires quickly, no email enumeration.
function mountSetupRoute(router,db){
 router.post('/setup-password',express.json({limit:'2kb'}),safe(async(req,res)=>{
  const {code,password}=req.body||{};
  if(!codeValid(code)||!passwordValid(password))fail(400,'Invalid or expired code, or invalid password');
  const digest=hash(code);
  const result=await tx(db,async c=>{
   const lookup=await c.query('SELECT customer_id FROM public.customer_setup_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now()',[digest]);
   if(!lookup.rowCount)return false;
   const i=lookup.rows[0].customer_id;
   const a=await c.query("SELECT id FROM public.customer_accounts WHERE id=$1 AND role='customer' AND active FOR UPDATE",[i]);
   if(!a.rowCount)return false;
   const t=await c.query('UPDATE public.customer_setup_tokens SET consumed_at=now() WHERE token_hash=$1 AND customer_id=$2 AND consumed_at IS NULL AND expires_at>now() RETURNING customer_id',[digest,i]);
   if(!t.rowCount)return false;
   const salt=crypto.randomBytes(16);const derived=await scrypt(password,salt,64);
   await c.query("UPDATE public.customer_accounts SET password_hash=$2 WHERE id=$1 AND role='customer'",[i,salt.toString('hex')+':'+derived.toString('hex')]);
   await c.query('UPDATE public.customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',[i]);
   await c.query('DELETE FROM public.vehicle_location_shares WHERE customer_id=$1',[i]);
   await c.query('UPDATE public.customer_setup_tokens SET consumed_at=now() WHERE customer_id=$1 AND consumed_at IS NULL',[i]);
   return true;
  });
  if(!result)fail(400,'Invalid or expired code, or invalid password');
  res.status(204).end();
 }));
}
function mountCommercialRoutes(router,db){
 // Every admin write rechecks the active admin and session in its own transaction.
 const adminWrite=fn=>safe(async(req,res)=>{
  if(req.customerRole!=='admin')fail(403,'Forbidden');
  const result=await tx(db,async c=>{
   const a=await c.query("SELECT a.id FROM public.customer_accounts a JOIN public.customer_sessions s ON s.customer_id=a.id WHERE a.id=$1 AND a.role='admin' AND a.active AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>now() FOR SHARE OF a,s",[req.customerId,req.sessionId]);
   if(!a.rowCount)fail(403,'Forbidden');
   return fn(c,req);
  });res.status(result?.status??200).json(result?.body??{ok:true});
 });
 const adminRead=fn=>safe(async(req,res)=>{if(req.customerRole!=='admin')fail(403,'Forbidden');res.json(await fn(req))});
 const json=express.json({limit:'4kb'});
 router.post('/admin/customers',json,adminWrite(async(c,req)=>{
  const mail=email(req.body?.email);if(!mail)fail(400,'Invalid email');
  const r=await c.query("INSERT INTO public.customer_accounts(email,password_hash) VALUES($1,'pending-activation') RETURNING id",[mail]);
  const i=r.rows[0].id,code=await issueCode(c,i);await audit(c,req.customerId,'customer_create',i);
  return {status:201,body:{customerId:Number(i),setupCode:code,expiresInSeconds:1800}};
 }));
 router.post('/admin/customers/:id/reset-code',adminWrite(async(c,req)=>{
  const i=param(req.params.id);if(!i)fail(400,'Invalid ID');const a=await customer(c,i);if(!a.active)fail(409,'Customer suspended');
  const code=await issueCode(c,i);await audit(c,req.customerId,'password_reset_code',i);
  return {body:{customerId:i,setupCode:code,expiresInSeconds:1800}};
 }));
 router.put('/admin/customers/:id/status',json,adminWrite(async(c,req)=>{
  const i=param(req.params.id),active=req.body?.active;if(!i||typeof active!=='boolean')fail(400,'Invalid status');
  await customer(c,i);await c.query("UPDATE public.customer_accounts SET active=$2 WHERE id=$1 AND role='customer'",[i,active]);
  if(!active){await c.query('UPDATE public.customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',[i]);await c.query('UPDATE public.customer_setup_tokens SET consumed_at=now() WHERE customer_id=$1 AND consumed_at IS NULL',[i]);}
  if(!active){await c.query('DELETE FROM public.vehicle_location_shares WHERE customer_id=$1',[i]);await c.query('DELETE FROM public.fleet_members WHERE owner_id=$1 OR member_id=$1',[i]);}
  await audit(c,req.customerId,active?'customer_activate':'customer_suspend',i);return {};
 }));
 router.post('/admin/vehicles',json,adminWrite(async(c,req)=>{
  const n=name(req.body?.name);if(!n)fail(400,'Invalid name');
  const r=await c.query('INSERT INTO public.vehicles(name) VALUES($1) RETURNING id',[n]);await audit(c,req.customerId,'vehicle_create',r.rows[0].id);
  return {status:201,body:{vehicleId:Number(r.rows[0].id)}};
 }));
 router.get('/admin/customers/:id/vehicles',adminRead(async req=>{
  const i=param(req.params.id);if(!i)fail(400,'Invalid ID');
  const r=await db.query('SELECT v.id,v.name FROM public.vehicles v JOIN public.customer_vehicle_access a ON a.vehicle_id=v.id WHERE a.customer_id=$1 ORDER BY v.id LIMIT 500',[i]);return {vehicles:r.rows.map(v=>({id:Number(v.id),name:v.name}))};
 }));
 router.put('/admin/customers/:id/vehicles/:vehicleId',adminWrite(async(c,req)=>{
  const i=param(req.params.id),v=param(req.params.vehicleId);if(!i||!v)fail(400,'Invalid ID');
  await customer(c,i);if(!await checkVehicleAssignment(c,i,v))fail(409,'Active plan or additional vehicle capacity required');await c.query('INSERT INTO public.customer_vehicle_access(customer_id,vehicle_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[i,v]);await audit(c,req.customerId,'vehicle_assign',v);return {};
 }));
 router.delete('/admin/customers/:id/vehicles/:vehicleId',adminWrite(async(c,req)=>{
  const i=param(req.params.id),v=param(req.params.vehicleId);if(!i||!v)fail(400,'Invalid ID');
  await customer(c,i);await c.query('DELETE FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[i,v]);await audit(c,req.customerId,'vehicle_revoke',v);return {};
 }));
 router.get('/admin/devices',adminRead(async()=>{
  const r=await db.query('SELECT id,vehicle_id,right(imei,4) AS last4,active FROM public.devices ORDER BY id LIMIT 500');
  return {devices:r.rows.map(d=>({id:Number(d.id),vehicleId:Number(d.vehicle_id),last4:d.last4,active:d.active}))};
 }));
 router.post('/admin/devices',json,adminWrite(async(c,req)=>{
  const {vehicleId,imei}=req.body||{};if(!id(vehicleId)||typeof imei!=='string'||!/^\d{15}$/.test(imei))fail(400,'Invalid device');
  const r=await c.query('INSERT INTO public.devices(vehicle_id,imei,active) VALUES($1,$2,false) RETURNING id',[vehicleId,imei]);
  await audit(c,req.customerId,'device_register_disabled',r.rows[0].id);return {status:201,body:{deviceId:Number(r.rows[0].id),active:false}};
 }));
 router.put('/admin/devices/:id/status',json,adminWrite(async(c,req)=>{
  const i=param(req.params.id),active=req.body?.active;if(!i||typeof active!=='boolean')fail(400,'Invalid status');
  const r=await c.query('UPDATE public.devices SET active=$2,last_fresh_fix_at=NULL,last_fresh_report_at=NULL,last_fresh_vehicle_id=NULL WHERE id=$1 AND active IS DISTINCT FROM $2 RETURNING id',[i,active]);
  if(!r.rowCount)fail(404,'Device not found or unchanged');await audit(c,req.customerId,active?'device_activate':'device_suspend',i);return {};
 }));
 const listFleets=async i=>{
  const r=await db.query(`SELECT f.id,f.name,COALESCE(json_agg(fv.vehicle_id ORDER BY fv.vehicle_id) FILTER(WHERE fv.vehicle_id IS NOT NULL),'[]') AS vehicles
    FROM public.customer_fleets f LEFT JOIN public.fleet_vehicles fv ON fv.fleet_id=f.id AND fv.customer_id=f.customer_id WHERE f.customer_id=$1 GROUP BY f.id ORDER BY f.id LIMIT 100`,[i]);
  return {fleets:r.rows.map(f=>({id:Number(f.id),name:f.name,vehicleIds:f.vehicles.map(Number)}))};
 };
 router.get('/fleets',safe(async(req,res)=>res.json(await listFleets(req.customerId))));
 router.get('/admin/customers/:id/fleets',adminRead(async req=>{const i=param(req.params.id);if(!i)fail(400,'Invalid ID');return listFleets(i)}));
 router.post('/admin/customers/:id/fleets',json,adminWrite(async(c,req)=>{
  const i=param(req.params.id),n=name(req.body?.name);if(!i||!n)fail(400,'Invalid fleet');await customer(c,i);
  const r=await c.query('INSERT INTO public.customer_fleets(customer_id,name) VALUES($1,$2) RETURNING id',[i,n]);await audit(c,req.customerId,'fleet_create',r.rows[0].id);return {status:201,body:{fleetId:Number(r.rows[0].id)}};
 }));
 router.put('/admin/customers/:id/fleets/:fleetId/vehicles/:vehicleId',adminWrite(async(c,req)=>{
  const i=param(req.params.id),f=param(req.params.fleetId),v=param(req.params.vehicleId);if(!i||!f||!v)fail(400,'Invalid ID');await customer(c,i);
  await c.query('INSERT INTO public.fleet_vehicles(fleet_id,customer_id,vehicle_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[f,i,v]);await audit(c,req.customerId,'fleet_vehicle_add',f);return {};
 }));
 router.delete('/admin/customers/:id/fleets/:fleetId/vehicles/:vehicleId',adminWrite(async(c,req)=>{
  const i=param(req.params.id),f=param(req.params.fleetId),v=param(req.params.vehicleId);if(!i||!f||!v)fail(400,'Invalid ID');await customer(c,i);
  await c.query('DELETE FROM public.fleet_vehicles WHERE fleet_id=$1 AND customer_id=$2 AND vehicle_id=$3',[f,i,v]);await audit(c,req.customerId,'fleet_vehicle_remove',f);return {};
 }));
 const plan=async i=>{const r=await db.query('SELECT plan_name,status,renewal_date::text AS renewal_date,monthly_cents FROM public.customer_service_plans WHERE customer_id=$1',[i]);const p=r.rows[0];return {plan:p?{name:p.plan_name,status:p.status,renewalDate:p.renewal_date,monthlyCents:p.monthly_cents,currency:'USD'}:null}};
 router.get('/service-plan',safe(async(req,res)=>res.json(await plan(req.customerId))));
 router.get('/admin/customers/:id/service-plan',adminRead(async req=>{const i=param(req.params.id);if(!i)fail(400,'Invalid ID');return plan(i)}));
 router.put('/admin/customers/:id/service-plan',json,adminWrite(async(c,req)=>{
  const i=param(req.params.id),b=req.body||{},n=name(b.name);if(!i||!n||!['active','pending','overdue','paused'].includes(b.status)||!Number.isInteger(b.monthlyCents)||b.monthlyCents<0||b.monthlyCents>10000000||(b.renewalDate!=null&&!dateValid(b.renewalDate)))fail(400,'Invalid plan');await customer(c,i);
  await c.query(`INSERT INTO public.customer_service_plans(customer_id,plan_name,status,renewal_date,monthly_cents) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(customer_id) DO UPDATE SET plan_name=EXCLUDED.plan_name,status=EXCLUDED.status,renewal_date=EXCLUDED.renewal_date,monthly_cents=EXCLUDED.monthly_cents,updated_at=now()`,[i,n,b.status,b.renewalDate??null,b.monthlyCents]);
  await audit(c,req.customerId,'service_plan_update',i);return {};
 }));
 router.get('/admin/audit',adminRead(async()=>{const r=await db.query('SELECT id,admin_id,action,target_id,created_at FROM public.admin_audit ORDER BY id DESC LIMIT 100');return {events:r.rows.map(e=>({id:Number(e.id),adminId:Number(e.admin_id),action:e.action,targetId:Number(e.target_id),createdAt:e.created_at}))}}));
}
module.exports={mountSetupRoute,mountCommercialRoutes,passwordValid,codeValid};
