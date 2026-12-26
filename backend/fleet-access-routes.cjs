'use strict';
const {serviceAllowed}=require('./lib/plan-access-sql.cjs');
const express=require('express');
const number=x=>typeof x==='string'&&/^\d{1,15}$/.test(x)&&Number.isSafeInteger(Number(x))&&Number(x)>0?Number(x):null;
const email=x=>typeof x==='string'&&x.trim().length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
async function role(db,id,customer){
 const r=await db.query(`SELECT f.customer_id AS owner_id,CASE WHEN f.customer_id=$2 THEN 'owner' ELSE m.role END AS role
 FROM customer_fleets f JOIN customer_accounts o ON o.id=f.customer_id AND o.active AND ${serviceAllowed('f.customer_id','fleet')}
 LEFT JOIN fleet_members m ON m.fleet_id=f.id AND m.member_id=$2
 WHERE f.id=$1 AND (f.customer_id=$2 OR m.member_id=$2)`,[id,customer]);
 return r.rows[0]||null;
}
function mountFleetAccessRoutes(router,db){
 const safe=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){console.error('Fleet access error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}};
 router.get('/fleet-access',safe(async(req,res)=>{
  const r=await db.query(`SELECT f.id,f.name,CASE WHEN f.customer_id=$1 THEN 'owner' ELSE m.role END AS role
   FROM customer_fleets f JOIN customer_accounts o ON o.id=f.customer_id AND o.active AND ${serviceAllowed('f.customer_id','fleet')}
   LEFT JOIN fleet_members m ON m.fleet_id=f.id AND m.member_id=$1
   WHERE f.customer_id=$1 OR m.member_id=$1 ORDER BY f.id LIMIT 200`,[req.customerId]);
  res.json({fleets:r.rows.map(x=>({id:Number(x.id),name:x.name,role:x.role}))});
 }));
 router.get('/fleet-access/:id/positions',safe(async(req,res)=>{
  const id=number(req.params.id);if(!id)return res.status(400).json({error:'Invalid fleet'});
  // Query authorization and vehicle membership in the same statement. No separate direct account access is granted.
  const r=await db.query(`SELECT v.id,v.name,'default' AS map_icon,p.latitude,p.longitude,p.recorded_at,p.speed_kmh,p.heading_degrees
   FROM customer_fleets f JOIN customer_accounts o ON o.id=f.customer_id AND o.active AND ${serviceAllowed('f.customer_id','fleet')}
   JOIN fleet_vehicles fv ON fv.fleet_id=f.id AND fv.customer_id=f.customer_id
   JOIN vehicles v ON v.id=fv.vehicle_id JOIN customer_vehicle_access a ON a.vehicle_id=v.id AND a.customer_id=f.customer_id
   LEFT JOIN LATERAL (SELECT latitude,longitude,recorded_at,speed_kmh,heading_degrees FROM positions WHERE vehicle_id=v.id ORDER BY recorded_at DESC LIMIT 1) p ON true
   WHERE f.id=$1 AND (f.customer_id=$2 OR EXISTS(SELECT 1 FROM fleet_members m WHERE m.fleet_id=f.id AND m.member_id=$2))
   ORDER BY v.id LIMIT 500`,[id,req.customerId]);
  if(!r.rowCount&&!await role(db,id,req.customerId))return res.status(404).json({error:'Fleet not available'});
  res.json({vehicles:r.rows.map(x=>({id:Number(x.id),name:x.name,icon:x.map_icon,position:x.recorded_at?{latitude:x.latitude,longitude:x.longitude,recordedAt:x.recorded_at,speedKmh:x.speed_kmh,headingDegrees:x.heading_degrees}:null}))});
 }));
 router.get('/fleet-access/:id/members',safe(async(req,res)=>{
  const id=number(req.params.id);if(!id)return res.status(400).json({error:'Invalid fleet'});
  const r=await db.query(`SELECT m.member_id,a.email,m.role FROM fleet_members m JOIN customer_accounts a ON a.id=m.member_id
   JOIN customer_fleets f ON f.id=m.fleet_id JOIN customer_accounts o ON o.id=f.customer_id AND o.active AND ${serviceAllowed('f.customer_id','fleet')}
   WHERE f.id=$1 AND (f.customer_id=$2 OR EXISTS(SELECT 1 FROM fleet_members x WHERE x.fleet_id=f.id AND x.member_id=$2 AND x.role='manager'))
   ORDER BY m.member_id LIMIT 100`,[id,req.customerId]);
  const access=await role(db,id,req.customerId);if(!access||access.role==='viewer')return res.status(404).json({error:'Fleet not available'});
  res.json({members:r.rows.map(x=>({id:Number(x.member_id),email:x.email,role:x.role}))});
 }));
 const write=fn=>safe(async(req,res)=>{
  const id=number(req.params.id);if(!id)return res.status(400).json({error:'Invalid fleet'});
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['fleet-access:'+id]);
   const access=await role(c,id,req.customerId);
   if(!access||access.role==='viewer'){await c.query('ROLLBACK');return res.status(404).json({error:'Fleet not available'});}
   const active=await c.query('SELECT id FROM customer_accounts WHERE id=$1 AND active FOR SHARE',[access.owner_id]);
   if(!active.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Fleet not available'});}
   const result=await fn(c,id,access,req);
   if(result!==204){await c.query('ROLLBACK');return res.status(result).json({error:'Operation not permitted'});}
   await c.query('COMMIT');res.status(204).end();
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 });
 router.put('/fleet-access/:id/members',express.json({limit:'1kb'}),write(async(c,id,access,req)=>{
  const mail=email(req.body?.email),requested=req.body?.role;
  if(!mail||!['manager','viewer'].includes(requested)||req.body?.consent!==true)return 400;
  if(access.role==='manager'&&requested!=='viewer')return 403;
  const u=await c.query("SELECT id FROM customer_accounts WHERE email=$1 AND active AND role='customer' FOR SHARE",[mail]);
  if(!u.rowCount||String(u.rows[0].id)===String(access.owner_id))return 404;
  const member=u.rows[0].id;
  const current=await c.query('SELECT role FROM fleet_members WHERE fleet_id=$1 AND member_id=$2',[id,member]);
  if(access.role==='manager'&&current.rows[0]?.role==='manager')return 403;
  const count=await c.query('SELECT count(*)::int AS total FROM fleet_members WHERE fleet_id=$1',[id]);
  if(!current.rowCount&&count.rows[0].total>=100)return 409;
  await c.query('INSERT INTO fleet_members(fleet_id,owner_id,member_id,role) VALUES($1,$2,$3,$4) ON CONFLICT(fleet_id,member_id) DO UPDATE SET role=EXCLUDED.role',[id,access.owner_id,member,requested]);
  return 204;
 }));
 router.delete('/fleet-access/:id/members/:memberId',write(async(c,id,access,req)=>{
  const member=number(req.params.memberId);if(!member)return 400;
  const r=await c.query("DELETE FROM fleet_members WHERE fleet_id=$1 AND member_id=$2 AND ($3='owner' OR role='viewer') RETURNING member_id",[id,member,access.role]);
  return r.rowCount?204:404;
 }));
}
module.exports={mountFleetAccessRoutes};
