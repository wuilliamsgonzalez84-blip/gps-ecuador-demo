'use strict';
const express=require('express');
const {validateSchedule,validateRoute}=require('./lib/alert-engine.cjs');
const fields='id,vehicle_id,name,kind,enabled,latitude,longitude,radius_meters,limit_kmh,silence_minutes,voltage_limit_mv,schedule,route_points,route_width_meters';
const id=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const param=x=>typeof x==='string'&&/^\d{1,15}$/.test(x)&&id(Number(x))?Number(x):null;
const finite=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
function validateRule(body){
 if(!body||!id(body.vehicleId)||typeof body.name!=='string'||!body.name.trim()||body.name.trim().length>80||
   typeof body.enabled!=='boolean')return null;
 const b={vehicleId:body.vehicleId,name:body.name.trim(),kind:body.kind,enabled:body.enabled,latitude:null,longitude:null,radiusMeters:null,limitKmh:null,silenceMinutes:null,voltageLimitMv:null};
 if(Object.prototype.hasOwnProperty.call(body,'schedule')){
  if(body.kind!=='geofence'&&body.schedule!==null)return null;
  b.schedule=body.schedule===null?null:validateSchedule(body.schedule);
  if(body.schedule!==null&&!b.schedule)return null;
 }
 if(body.kind==='route'){
  if([body.latitude,body.longitude,body.radiusMeters,body.limitKmh,body.silenceMinutes,body.voltageLimitMv].some(v=>v!=null))return null;
  const route=validateRoute(body.routePoints,body.routeWidthMeters);if(!route)return null;
  return {...b,routePoints:route.points,routeWidthMeters:route.widthMeters};
 }
 if(body.routePoints!=null||body.routeWidthMeters!=null)return null;
 const voltageRule=['external_power','internal_battery'].includes(body.kind);
 if(!voltageRule&&body.voltageLimitMv!=null)return null;
 if(body.kind==='geofence'&&finite(body.latitude,-90,90)&&finite(body.longitude,-180,180)&&Number.isInteger(body.radiusMeters)&&finite(body.radiusMeters,100,50000)){
  Object.assign(b,{latitude:body.latitude,longitude:body.longitude,radiusMeters:body.radiusMeters});
 }else if(body.kind==='speed'&&Number.isInteger(body.limitKmh)&&finite(body.limitKmh,10,200)){
  b.limitKmh=body.limitKmh;
 }else if(body.kind==='signal'&&Number.isInteger(body.silenceMinutes)&&finite(body.silenceMinutes,5,1440)){
  b.silenceMinutes=body.silenceMinutes;
 }else if(voltageRule&&Number.isInteger(body.voltageLimitMv)&&finite(body.voltageLimitMv,100,60000)){
  if([body.latitude,body.longitude,body.radiusMeters,body.limitKmh,body.silenceMinutes].some(v=>v!=null))return null;
  b.voltageLimitMv=body.voltageLimitMv;
 }else if(['ignition','watch','tow'].includes(body.kind)){
  if([body.latitude,body.longitude,body.radiusMeters,body.limitKmh,body.silenceMinutes].some(v=>v!=null))return null;
 }else return null;
 return b;
}
const values=b=>[b.vehicleId,b.name,b.kind,b.enabled,b.latitude,b.longitude,b.radiusMeters,b.limitKmh,b.silenceMinutes,b.voltageLimitMv];
const view=r=>({id:Number(r.id),vehicleId:Number(r.vehicle_id),name:r.name,kind:r.kind,enabled:r.enabled,
 latitude:r.latitude,longitude:r.longitude,radiusMeters:r.radius_meters,limitKmh:r.limit_kmh,silenceMinutes:r.silence_minutes,voltageLimitMv:r.voltage_limit_mv,schedule:r.schedule??null,routePoints:r.route_points??null,routeWidthMeters:r.route_width_meters??null});
function mountAlertRoutes(router,db){
 const safe=handler=>async(req,res)=>{
  try{await handler(req,res)}catch(e){
   if(e.code==='23505')return res.status(409).json({error:'Rule name already exists'});
   if(e.code==='23503')return res.status(403).json({error:'Vehicle not permitted'});
   console.error('Alert API error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});
  }
 };
 router.get('/alert-rules',safe(async(req,res)=>{
  const r=await db.query('SELECT '+fields+' FROM public.vehicle_alert_rules WHERE customer_id=$1 ORDER BY id LIMIT 500',[req.customerId]);
  res.json({rules:r.rows.map(view),scheduledGeofences:true,routeCorridors:true});
 }));
 router.post('/alert-rules',express.json({limit:'16kb'}),safe(async(req,res)=>{
  const b=validateRule(req.body);if(!b)return res.status(400).json({error:'Invalid rule'});
  // Serialize the per-vehicle rule cap among API requests. The FK additionally rejects revoked access.
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['alert-rules:'+req.customerId+':'+b.vehicleId]);
   const access=await c.query('SELECT 1 FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,b.vehicleId]);
   if(!access.rowCount){await c.query('ROLLBACK');return res.status(403).json({error:'Vehicle not permitted'});}
   const count=await c.query('SELECT count(*)::int AS total FROM public.vehicle_alert_rules WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,b.vehicleId]);
   if(count.rows[0].total>=20){await c.query('ROLLBACK');return res.status(409).json({error:'Rule limit reached'});}
   const r=await c.query('INSERT INTO public.vehicle_alert_rules(customer_id,vehicle_id,name,kind,enabled,latitude,longitude,radius_meters,limit_kmh,silence_minutes,voltage_limit_mv,schedule,route_points,route_width_meters) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14) RETURNING '+fields,[req.customerId,...values(b),b.schedule==null?null:JSON.stringify(b.schedule),b.routePoints==null?null:JSON.stringify(b.routePoints),b.routeWidthMeters??null]);
   await c.query('COMMIT');res.status(201).json(view(r.rows[0]));
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }));
 router.put('/alert-rules/:id',express.json({limit:'16kb'}),safe(async(req,res)=>{
  const ruleId=param(req.params.id),b=validateRule(req.body);
  if(!ruleId||!b)return res.status(400).json({error:'Invalid rule'});
  // Vehicle ownership is immutable; on a configuration change start a fresh baseline.
  const r=await db.query('UPDATE public.vehicle_alert_rules SET name=$4,enabled=$5,latitude=$6,longitude=$7,radius_meters=$8,limit_kmh=$9,silence_minutes=$10,voltage_limit_mv=$11,schedule=CASE WHEN $13::boolean THEN $14::jsonb ELSE schedule END,route_points=$15::jsonb,route_width_meters=$16,state=NULL,configured_at=now() WHERE id=$1 AND customer_id=$2 AND vehicle_id=$3 AND kind=$12 RETURNING '+fields,
   [ruleId,req.customerId,b.vehicleId,b.name,b.enabled,b.latitude,b.longitude,b.radiusMeters,b.limitKmh,b.silenceMinutes,b.voltageLimitMv,b.kind,Object.prototype.hasOwnProperty.call(b,'schedule'),b.schedule==null?null:JSON.stringify(b.schedule),b.routePoints==null?null:JSON.stringify(b.routePoints),b.routeWidthMeters??null]);
  if(!r.rowCount)return res.status(404).json({error:'Rule not found'});
  res.json(view(r.rows[0]));
 }));
 router.delete('/alert-rules/:id',safe(async(req,res)=>{
  const ruleId=param(req.params.id);if(!ruleId)return res.status(400).json({error:'Invalid rule'});
  const r=await db.query('DELETE FROM public.vehicle_alert_rules WHERE id=$1 AND customer_id=$2',[ruleId,req.customerId]);
  if(!r.rowCount)return res.status(404).json({error:'Rule not found'});
  res.status(204).end();
 }));
 router.get('/alerts',safe(async(req,res)=>{
  const before=req.query.beforeId===undefined?null:param(req.query.beforeId);
  if(req.query.beforeId!==undefined&&!before)return res.status(400).json({error:'Invalid cursor'});
  const r=await db.query(`SELECT e.id,r.vehicle_id,r.name,e.kind,e.recorded_at,e.read_at FROM public.vehicle_alert_events e
     JOIN public.vehicle_alert_rules r ON r.id=e.rule_id WHERE r.customer_id=$1 AND ($2::bigint IS NULL OR e.id<$2) ORDER BY e.id DESC LIMIT 51`,[req.customerId,before]);
  const list=r.rows.slice(0,50);res.json({alerts:list.map(e=>({id:Number(e.id),vehicleId:Number(e.vehicle_id),ruleName:e.name,kind:e.kind,recordedAt:e.recorded_at,readAt:e.read_at})),nextBeforeId:r.rows.length>50?Number(list[49].id):null});
 }));
 router.post('/alerts/:id/read',safe(async(req,res)=>{
  const eventId=param(req.params.id);if(!eventId)return res.status(400).json({error:'Invalid alert'});
  const r=await db.query(`UPDATE public.vehicle_alert_events e SET read_at=COALESCE(e.read_at,now())
     FROM public.vehicle_alert_rules r WHERE e.rule_id=r.id AND r.customer_id=$1 AND e.id=$2`,[req.customerId,eventId]);
  if(!r.rowCount)return res.status(404).json({error:'Alert not found'});
  res.status(204).end();
 }));
}
module.exports={mountAlertRoutes,validateRule};
