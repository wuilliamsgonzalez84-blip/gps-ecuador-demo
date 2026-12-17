'use strict';
const express=require('express'),crypto=require('node:crypto');
const {promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt);
const json=express.json({limit:'8kb'});
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const id=x=>Number.isSafeInteger(x)&&x>0;
const name=x=>typeof x==='string'&&x.trim().length>0&&x.trim().length<=80;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const scope=(alias='r')=>`(${alias}.customer_id=$1 AND EXISTS(SELECT 1 FROM customer_accounts a WHERE a.id=$1 AND a.active AND (a.role='admin' OR EXISTS(SELECT 1 FROM customer_vehicle_access x WHERE x.customer_id=$1 AND x.vehicle_id=${alias}.vehicle_id))))`;
const access="EXISTS(SELECT 1 FROM vehicles v JOIN customer_accounts a ON a.id=$1 AND a.active WHERE v.id=$2 AND (a.role='admin' OR EXISTS(SELECT 1 FROM customer_vehicle_access x WHERE x.customer_id=$1 AND x.vehicle_id=$2)))";
const invalid=res=>res.status(400).json({error:'Invalid input'});
const denied=res=>res.status(403).json({error:'Forbidden'});
async function transaction(db,fn){
 const c=await db.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}
 catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function passwordHash(password){const salt=crypto.randomBytes(16);return salt.toString('hex')+':'+(await scrypt(password,salt,64)).toString('hex');}
function registerRecovery(router,db){
 router.post('/recover',json,async(req,res)=>{
  const {token,password}=req.body||{};
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||typeof password!=='string'||password.length<12||password.length>128)return invalid(res);
  try{
   const result=await transaction(db,async c=>{
    const r=await c.query('DELETE FROM gps_recovery WHERE token_hash=$1 AND expires_at>now() RETURNING customer_id',[hash(token)]);
    if(!r.rowCount)return false;
    const customer=r.rows[0].customer_id;
    const changed=await c.query("UPDATE customer_accounts SET password_hash=$2 WHERE id=$1 AND active AND role='customer'",[customer,await passwordHash(password)]);
    if(!changed.rowCount)return false;
    await c.query('UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',[customer]);
    return true;
   });
   if(!result)return invalid(res);res.json({changed:true});
  }catch(e){console.error('Recovery error',e.code);res.status(503).json({error:'Service unavailable'});}
 });
}
function registerProduct(router,db){
 const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){console.error('Product error',e.code);res.status(e.code==='23505'?409:503).json({error:e.code==='23505'?'Already exists':'Service unavailable'});}};
 const admin=(req,res,next)=>req.customerRole==='admin'?next():denied(res);
 const list=(path,key,sql)=>router.get(path,wrap(async(req,res)=>res.json({[key]:(await db.query(sql,[req.customerId])).rows})));
 list('/rules','rules',`SELECT r.id,r.vehicle_id,r.name,r.kind,r.latitude,r.longitude,r.threshold,r.enabled FROM gps_rules r WHERE ${scope()} ORDER BY r.id LIMIT 500`);
 router.post('/rules',json,wrap(async(req,res)=>{
  const {vehicleId,name:n,kind,latitude,longitude,threshold}=req.body||{};
  if(!id(vehicleId)||!name(n)||!['zone','speed','offline'].includes(kind)||typeof threshold!=='number'||!Number.isFinite(threshold))return invalid(res);
  const zone=kind==='zone',valid=zone?typeof latitude==='number'&&typeof longitude==='number'&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&threshold>=50&&threshold<=10000:kind==='speed'?threshold>=10&&threshold<=200:threshold>=5&&threshold<=1440;
  if(!valid)return invalid(res);
  const r=await db.query(`INSERT INTO gps_rules(customer_id,vehicle_id,name,kind,latitude,longitude,threshold) SELECT $1,$2,$3,$4,$5,$6,$7 WHERE ${access} AND (SELECT count(*) FROM gps_rules WHERE customer_id=$1)<100 RETURNING id`,[req.customerId,vehicleId,n.trim(),kind,zone?latitude:null,zone?longitude:null,threshold]);
  if(!r.rowCount)return denied(res);res.status(201).json({id:r.rows[0].id});
 }));
 router.post('/rules/state',json,wrap(async(req,res)=>{
  const {ruleId,enabled}=req.body||{};if(!id(ruleId)||typeof enabled!=='boolean')return invalid(res);
  const r=await db.query(`UPDATE gps_rules r SET enabled=$3,last_state=NULL,last_sample=NULL WHERE r.id=$2 AND ${scope()} RETURNING id`,[req.customerId,ruleId,enabled]);if(!r.rowCount)return denied(res);res.json({updated:true});
 }));
 router.post('/rules/delete',json,wrap(async(req,res)=>{
  const {ruleId}=req.body||{};if(!id(ruleId))return invalid(res);
  const r=await db.query(`DELETE FROM gps_rules r WHERE r.id=$2 AND ${scope()} RETURNING id`,[req.customerId,ruleId]);if(!r.rowCount)return denied(res);res.json({deleted:true});
 }));
 list('/events','events',`SELECT e.id,r.name,r.vehicle_id,e.event,e.recorded_at,e.read_at FROM gps_events e JOIN gps_rules r ON r.id=e.rule_id WHERE ${scope()} ORDER BY e.id DESC LIMIT 100`);
 router.post('/events/read',json,wrap(async(req,res)=>{
  const {eventId}=req.body||{};if(!id(eventId))return invalid(res);
  const r=await db.query(`UPDATE gps_events e SET read_at=now() FROM gps_rules r WHERE e.rule_id=r.id AND e.id=$2 AND ${scope()} RETURNING e.id`,[req.customerId,eventId]);if(!r.rowCount)return denied(res);res.json({updated:true});
 }));
 list('/maintenance','maintenance',`SELECT r.id,r.vehicle_id,r.name,r.due_on,r.completed_at FROM gps_maintenance r WHERE ${scope()} ORDER BY r.due_on LIMIT 500`);
 router.post('/maintenance',json,wrap(async(req,res)=>{
  const {vehicleId,name:n,dueOn}=req.body||{};if(!id(vehicleId)||!name(n)||!date(dueOn))return invalid(res);
  const r=await db.query(`INSERT INTO gps_maintenance(customer_id,vehicle_id,name,due_on) SELECT $1,$2,$3,$4 WHERE ${access} RETURNING id`,[req.customerId,vehicleId,n.trim(),dueOn]);if(!r.rowCount)return denied(res);res.status(201).json({id:r.rows[0].id});
 }));
 router.post('/maintenance/complete',json,wrap(async(req,res)=>{
  const {maintenanceId}=req.body||{};if(!id(maintenanceId))return invalid(res);
  const r=await db.query(`UPDATE gps_maintenance r SET completed_at=COALESCE(completed_at,now()) WHERE r.id=$2 AND ${scope()} RETURNING id`,[req.customerId,maintenanceId]);if(!r.rowCount)return denied(res);res.json({updated:true});
 }));
 list('/fleets','fleets',`SELECT f.id,f.name,COALESCE(array_agg(x.vehicle_id) FILTER (WHERE x.vehicle_id IS NOT NULL AND (a.role='admin' OR EXISTS(SELECT 1 FROM customer_vehicle_access z WHERE z.customer_id=$1 AND z.vehicle_id=x.vehicle_id))), '{}') AS vehicles FROM gps_fleets f JOIN customer_accounts a ON a.id=f.customer_id AND a.active LEFT JOIN gps_fleet_vehicles x ON x.fleet_id=f.id WHERE f.customer_id=$1 GROUP BY f.id,a.role ORDER BY f.id LIMIT 100`);
 router.post('/fleets',json,wrap(async(req,res)=>{
  const {name:n}=req.body||{};if(!name(n))return invalid(res);
  const r=await db.query('INSERT INTO gps_fleets(customer_id,name) SELECT $1,$2 WHERE (SELECT count(*) FROM gps_fleets WHERE customer_id=$1)<100 RETURNING id',[req.customerId,n.trim()]);if(!r.rowCount)return denied(res);res.status(201).json({id:r.rows[0].id});
 }));
 router.post('/fleets/assign',json,wrap(async(req,res)=>{
  const {fleetId,vehicleId}=req.body||{};if(!id(fleetId)||!id(vehicleId))return invalid(res);
  const r=await db.query(`INSERT INTO gps_fleet_vehicles(fleet_id,vehicle_id) SELECT $3,$2 WHERE ${access} AND EXISTS(SELECT 1 FROM gps_fleets WHERE id=$3 AND customer_id=$1) ON CONFLICT DO NOTHING RETURNING fleet_id`,[req.customerId,vehicleId,fleetId]);if(!r.rowCount)return res.status(409).json({error:'Already assigned or not permitted'});res.json({updated:true});
 }));
 list('/subscription','subscription','SELECT plan,monthly_cents,renewal,status FROM gps_subscriptions WHERE customer_id=$1');
 // Administrative mutations never modify an administrator's role or suspend the owner.
 async function audit(c,actor,action,target){await c.query('INSERT INTO gps_admin_audit(actor,action,target) VALUES($1,$2,$3)',[actor,action,target]);}
 async function recovery(c,customer){const token=crypto.randomBytes(32).toString('hex');await c.query("INSERT INTO gps_recovery(customer_id,token_hash,expires_at) VALUES($1,$2,now()+interval '30 minutes') ON CONFLICT(customer_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at",[customer,hash(token)]);return token;}
 router.post('/admin/create-customer',admin,json,wrap(async(req,res)=>{
  const email=req.body?.email;if(typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email))return invalid(res);
  const output=await transaction(db,async c=>{
   const r=await c.query("INSERT INTO customer_accounts(email,password_hash,role) VALUES($1,$2,'customer') RETURNING id",[email.trim().toLowerCase(),await passwordHash(crypto.randomBytes(32).toString('hex'))]);
   const customerId=r.rows[0].id,token=await recovery(c,customerId);await audit(c,req.customerId,'create_customer',customerId);return {customerId,token};
  });res.status(201).json(output);
 }));
 router.post('/admin/recovery',admin,json,wrap(async(req,res)=>{
  const {customerId}=req.body||{};if(!id(customerId))return invalid(res);
  const result=await transaction(db,async c=>{const r=await c.query("SELECT id FROM customer_accounts WHERE id=$1 AND active AND role='customer' FOR UPDATE",[customerId]);if(!r.rowCount)return null;const token=await recovery(c,customerId);await audit(c,req.customerId,'issue_recovery',customerId);return {token};});
  if(!result)return denied(res);res.json(result);
 }));
 router.post('/admin/customer-state',admin,json,wrap(async(req,res)=>{
  const {customerId,active}=req.body||{};if(!id(customerId)||typeof active!=='boolean')return invalid(res);
  const ok=await transaction(db,async c=>{const r=await c.query("UPDATE customer_accounts SET active=$2 WHERE id=$1 AND role='customer' RETURNING id",[customerId,active]);if(!r.rowCount)return false;
   if(!active){await c.query('UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND revoked_at IS NULL',[customerId]);await c.query('DELETE FROM gps_recovery WHERE customer_id=$1',[customerId]);}
   await audit(c,req.customerId,active?'activate':'suspend',customerId);return true;});if(!ok)return denied(res);res.json({updated:true});
 }));
 router.post('/admin/vehicle',admin,json,wrap(async(req,res)=>{
  const {name:n,imei}=req.body||{};if(!name(n)||typeof imei!=='string'||!/^\d{15}$/.test(imei))return invalid(res);
  const vehicleId=await transaction(db,async c=>{const v=await c.query('INSERT INTO vehicles(name) VALUES($1) RETURNING id',[n.trim()]);const vid=v.rows[0].id;await c.query('INSERT INTO devices(vehicle_id,imei) VALUES($1,$2)',[vid,imei]);await audit(c,req.customerId,'register_vehicle',vid);return vid;});res.status(201).json({vehicleId});
 }));
 router.post('/admin/assign',admin,json,wrap(async(req,res)=>{
  const {customerId,vehicleId,assigned}=req.body||{};if(!id(customerId)||!id(vehicleId)||typeof assigned!=='boolean')return invalid(res);
  const ok=await transaction(db,async c=>{const q=await c.query("SELECT id FROM customer_accounts WHERE id=$1 AND role='customer' FOR UPDATE",[customerId]);if(!q.rowCount)return false;
   if(assigned)await c.query('INSERT INTO customer_vehicle_access(customer_id,vehicle_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[customerId,vehicleId]);
   else await c.query('DELETE FROM customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[customerId,vehicleId]);
   await audit(c,req.customerId,assigned?'assign_vehicle':'revoke_vehicle',customerId);return true;});if(!ok)return denied(res);res.json({updated:true});
 }));
 router.post('/admin/subscription',admin,json,wrap(async(req,res)=>{
  const {customerId,plan,monthlyCents,renewal,status}=req.body||{};if(!id(customerId)||!name(plan)||!Number.isSafeInteger(monthlyCents)||monthlyCents<0||monthlyCents>1000000||!date(renewal)||!['pending','paid','paused'].includes(status))return invalid(res);
  const ok=await transaction(db,async c=>{const r=await c.query("INSERT INTO gps_subscriptions(customer_id,plan,monthly_cents,renewal,status) SELECT $1,$2,$3,$4,$5 WHERE EXISTS(SELECT 1 FROM customer_accounts WHERE id=$1 AND role='customer') ON CONFLICT(customer_id) DO UPDATE SET plan=excluded.plan,monthly_cents=excluded.monthly_cents,renewal=excluded.renewal,status=excluded.status RETURNING customer_id",[customerId,plan.trim(),monthlyCents,renewal,status]);if(!r.rowCount)return false;await audit(c,req.customerId,'subscription',customerId);return true;});if(!ok)return denied(res);res.json({updated:true});
 }));
}
module.exports={registerProduct,registerRecovery};
