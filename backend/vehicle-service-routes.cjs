'use strict';
const express=require('express');
const {tripStats,tripDetails,dayFormatter}=require('./lib/trip-stats.cjs');
const id=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
const param=x=>typeof x==='string'&&/^\d{1,15}$/.test(x)&&id(Number(x))?Number(x):null;
function dateOnly(x){
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return null;
 const d=new Date(x+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===x&&x>='2000-01-01'&&x<='2100-12-31'?x:null;
}
function validateMaintenance(b){
 if(!b||!id(b.vehicleId)||typeof b.name!=='string'||!b.name.trim()||b.name.trim().length>80)return null;
 const validKm=x=>x==null||(Number.isInteger(x)&&x>=0&&x<=9999999);
 const dueDate=b.dueDate==null?null:dateOnly(b.dueDate);
 if((b.dueDate!=null&&!dueDate)||!validKm(b.dueOdometerKm)||!validKm(b.currentOdometerKm)||(dueDate===null&&b.dueOdometerKm==null))return null;
 const note=b.note??'';if(typeof note!=='string'||note.length>500)return null;
 return {vehicleId:b.vehicleId,name:b.name.trim(),dueDate,dueOdometerKm:b.dueOdometerKm??null,currentOdometerKm:b.currentOdometerKm??null,note};
}
function maintenanceView(r,today=new Date().toISOString().slice(0,10)){
 const date=r.due_date;
 const days=date===null?null:Math.round((Date.parse(date)-Date.parse(today))/86400000);
 const km=r.due_odometer_km===null||r.current_odometer_km===null?null:r.due_odometer_km-r.current_odometer_km;
 const status=r.completed_at?'completed':(days!==null&&days<=0)||(km!==null&&km<=0)?'due':
 (days!==null&&days<=7)||(km!==null&&km<=500)?'soon':r.due_odometer_km!==null&&r.current_odometer_km===null?'odometer_unknown':'scheduled';
 return {id:Number(r.id),vehicleId:Number(r.vehicle_id),name:r.name,dueDate:date,dueOdometerKm:r.due_odometer_km,
  currentOdometerKm:r.current_odometer_km,note:r.note,completedAt:r.completed_at,daysRemaining:days,kmRemaining:km,status};
}
const columns='id,vehicle_id,name,due_date::text AS due_date,due_odometer_km,current_odometer_km,note,completed_at';
function mountVehicleServiceRoutes(router,db){
 const safe=fn=>async(req,res)=>{try{await fn(req,res)}catch(e){
  if(e.code==='23503')return res.status(403).json({error:'Vehicle not permitted'});
  console.error('Vehicle service error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});
 }};
 router.get('/trip-summary',safe(async(req,res)=>{
  const vehicle=param(req.query.vehicleId),from=Date.parse(req.query.from),to=Date.parse(req.query.to);
  if(!vehicle||typeof req.query.from!=='string'||typeof req.query.to!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(req.query.from)||!/^\d{4}-\d{2}-\d{2}T/.test(req.query.to)||
    !Number.isFinite(from)||!Number.isFinite(to)||to<=from||to-from>31*86400000)return res.status(400).json({error:'Invalid range'});
  const formatter=dayFormatter(req.query.tz===undefined?'UTC':req.query.tz);
  if(!formatter)return res.status(400).json({error:'Invalid time zone'});
  const r=await db.query(`SELECT p.latitude,p.longitude,p.recorded_at,p.speed_kmh,p.ignition_on,p.movement_detected,p.external_mv,p.internal_mv FROM public.positions p
    JOIN public.customer_vehicle_access a ON a.vehicle_id=p.vehicle_id
    WHERE a.customer_id=$1 AND p.vehicle_id=$2 AND p.recorded_at>=$3 AND p.recorded_at<$4
    ORDER BY p.recorded_at,p.id LIMIT 10001`,[req.customerId,vehicle,new Date(from),new Date(to)]);
  // Empty response is indistinguishable from an unauthorized vehicle, no metadata leak.
  const access=await db.query('SELECT 1 FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,vehicle]);
  if(!access.rowCount)return res.status(404).json({error:'Vehicle not found'});
  const truncated=r.rows.length>10000,points=r.rows.slice(0,10000);
  res.json({vehicleId:vehicle,from:new Date(from),to:new Date(to),...tripStats(points,truncated),...tripDetails(points,truncated,formatter)});
 }));
 router.get('/maintenance',safe(async(req,res)=>{
  const r=await db.query('SELECT '+columns+' FROM public.vehicle_maintenance WHERE customer_id=$1 ORDER BY (completed_at IS NOT NULL),id DESC LIMIT 500',[req.customerId]);
  res.json({items:r.rows.map(row=>maintenanceView(row))});
 }));
 router.post('/maintenance',express.json({limit:'4kb'}),safe(async(req,res)=>{
  const b=validateMaintenance(req.body);if(!b)return res.status(400).json({error:'Invalid maintenance'});
  const r=await db.query('INSERT INTO public.vehicle_maintenance(customer_id,vehicle_id,name,due_date,due_odometer_km,current_odometer_km,note) SELECT $1,$2,$3,$4,$5,$6,$7 WHERE EXISTS(SELECT 1 FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2) RETURNING '+columns,
   [req.customerId,b.vehicleId,b.name,b.dueDate,b.dueOdometerKm,b.currentOdometerKm,b.note]);
  if(!r.rowCount)return res.status(403).json({error:'Vehicle not permitted'});
  res.status(201).json(maintenanceView(r.rows[0]));
 }));
 router.put('/maintenance/:id',express.json({limit:'4kb'}),safe(async(req,res)=>{
  const i=param(req.params.id),b=validateMaintenance(req.body);if(!i||!b)return res.status(400).json({error:'Invalid maintenance'});
  const r=await db.query('UPDATE public.vehicle_maintenance SET name=$4,due_date=$5,due_odometer_km=$6,current_odometer_km=$7,note=$8 WHERE id=$1 AND customer_id=$2 AND vehicle_id=$3 AND completed_at IS NULL RETURNING '+columns,
   [i,req.customerId,b.vehicleId,b.name,b.dueDate,b.dueOdometerKm,b.currentOdometerKm,b.note]);
  if(!r.rowCount)return res.status(404).json({error:'Maintenance not found'});res.json(maintenanceView(r.rows[0]));
 }));
 router.post('/maintenance/:id/complete',safe(async(req,res)=>{
  const i=param(req.params.id);if(!i)return res.status(400).json({error:'Invalid ID'});
  const r=await db.query('UPDATE public.vehicle_maintenance SET completed_at=COALESCE(completed_at,now()) WHERE id=$1 AND customer_id=$2 RETURNING '+columns,[i,req.customerId]);
  if(!r.rowCount)return res.status(404).json({error:'Maintenance not found'});res.json(maintenanceView(r.rows[0]));
 }));
 router.delete('/maintenance/:id',safe(async(req,res)=>{
  const i=param(req.params.id);if(!i)return res.status(400).json({error:'Invalid ID'});
  const r=await db.query('DELETE FROM public.vehicle_maintenance WHERE id=$1 AND customer_id=$2',[i,req.customerId]);
  if(!r.rowCount)return res.status(404).json({error:'Maintenance not found'});res.status(204).end();
 }));
}
module.exports={mountVehicleServiceRoutes,validateMaintenance,maintenanceView};
