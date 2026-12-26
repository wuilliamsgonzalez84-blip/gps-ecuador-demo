'use strict';
const {serviceAllowed}=require('./lib/plan-access-sql.cjs');
const express=require('express');
const crypto=require('node:crypto');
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
function validateDriverAssignment(body){
 if(!body||!id(body.vehicleId)||!Object.prototype.hasOwnProperty.call(body,'driverAlias'))return null;
 if(body.driverAlias===null)return {vehicleId:body.vehicleId,driverAlias:null};
 if(typeof body.driverAlias!=='string'||body.driverAlias.trim().length<1||body.driverAlias.trim().length>80||/[\u0000-\u001f\u007f]/.test(body.driverAlias))return null;
 return {vehicleId:body.vehicleId,driverAlias:body.driverAlias.trim()};
}
const driverColumns='id,vehicle_id,driver_alias,started_at,ended_at';
const driverView=r=>({id:Number(r.id),vehicleId:Number(r.vehicle_id),driverAlias:r.driver_alias,startedAt:r.started_at,endedAt:r.ended_at});
const reportFrequencies=['weekly','monthly'];
function reportBounds(frequency,now=new Date()){
 if(!reportFrequencies.includes(frequency)||!Number.isFinite(+now))throw Error('Invalid report period');
 const end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),frequency==='monthly'?1:now.getUTCDate()));
 if(frequency==='weekly')end.setUTCDate(end.getUTCDate()-((end.getUTCDay()+6)%7));
 const start=new Date(end),next=new Date(end);
 if(frequency==='weekly'){start.setUTCDate(start.getUTCDate()-7);next.setUTCDate(next.getUTCDate()+7);}
 else{start.setUTCMonth(start.getUTCMonth()-1);next.setUTCMonth(next.getUTCMonth()+1);}
 return {start,end,next};
}
// Bounded in-app report generation. One transaction per due subscription; retries
// are idempotent. After downtime generate only the latest completed period.
async function generateDueReports(db,now=new Date(),limit=5){
 let generated=0;
 for(let i=0;i<limit;i++){
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   const q=await c.query(`SELECT s.id,s.customer_id,s.vehicle_id,s.frequency FROM public.vehicle_report_subscriptions s
    JOIN public.customer_accounts a ON a.id=s.customer_id AND a.active AND ${serviceAllowed('s.customer_id','fleet')}
    JOIN public.customer_vehicle_access access ON access.customer_id=s.customer_id AND access.vehicle_id=s.vehicle_id
    WHERE s.next_due<=$1 ORDER BY s.next_due,s.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED`,[now]);
   if(!q.rowCount){await c.query('COMMIT');break;}
   const r=q.rows[0],period=reportBounds(r.frequency,now);
   const points=await c.query(`SELECT p.latitude,p.longitude,p.recorded_at,p.speed_kmh FROM public.positions p
    JOIN public.customer_vehicle_access a ON a.vehicle_id=p.vehicle_id
    WHERE a.customer_id=$1 AND p.vehicle_id=$2 AND p.recorded_at>=$3 AND p.recorded_at<$4 ORDER BY p.recorded_at,p.id LIMIT 10001`,
    [r.customer_id,r.vehicle_id,period.start,period.end]);
   const summary=tripStats(points.rows.slice(0,10000),points.rows.length>10000);
   const inserted=await c.query('INSERT INTO public.vehicle_scheduled_reports(subscription_id,period_start,period_end,summary) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(subscription_id,period_end) DO NOTHING',[r.id,period.start,period.end,JSON.stringify(summary)]);
   await c.query('UPDATE public.vehicle_report_subscriptions SET next_due=$2 WHERE id=$1',[r.id,period.next]);
   await c.query('DELETE FROM public.vehicle_scheduled_reports WHERE subscription_id=$1 AND id NOT IN (SELECT id FROM public.vehicle_scheduled_reports WHERE subscription_id=$1 ORDER BY period_end DESC LIMIT 12)',[r.id]);
   await c.query('COMMIT');generated+=inserted.rowCount;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
 return generated;
}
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
 router.get('/referrals',safe(async(req,res)=>{
  const result=await db.query(`SELECT (SELECT code FROM public.customer_referral_codes WHERE customer_id=$1) AS code,
   (SELECT count(*)::int FROM public.customer_referrals WHERE referrer_id=$1) AS referred,
   EXISTS(SELECT 1 FROM public.customer_referrals WHERE referred_id=$1) AS claimed,
   EXISTS(SELECT 1 FROM public.customer_accounts WHERE id=$1 AND created_at>=now()-interval '30 days') AS eligible`,[req.customerId]);
  const r=result.rows[0];res.json({code:r.code,referredCount:r.referred,claimed:r.claimed,eligible:r.eligible&&!r.claimed});
 }));
 router.post('/referrals/code',safe(async(req,res)=>{
  // Explicit opt-in. A code is a marketing identifier, never an auth credential.
  await db.query('INSERT INTO public.customer_referral_codes(customer_id,code) VALUES($1,$2) ON CONFLICT(customer_id) DO NOTHING',[req.customerId,crypto.randomBytes(9).toString('hex').toUpperCase()]);
  const r=await db.query('SELECT code FROM public.customer_referral_codes WHERE customer_id=$1',[req.customerId]);
  res.json({code:r.rows[0].code});
 }));
 router.post('/referrals/claim',express.json({limit:'1kb'}),safe(async(req,res)=>{
  const code=typeof req.body?.code==='string'?req.body.code.trim().toUpperCase():'';
  if(!/^[A-F0-9]{18}$/.test(code))return res.status(400).json({error:'Invalid code'});
  const r=await db.query(`INSERT INTO public.customer_referrals(referred_id,referrer_id)
   SELECT $1,c.customer_id FROM public.customer_referral_codes c
   JOIN public.customer_accounts referrer ON referrer.id=c.customer_id AND referrer.active
   JOIN public.customer_accounts referred ON referred.id=$1 AND referred.active AND referred.created_at>=now()-interval '30 days'
   WHERE c.code=$2 AND c.customer_id<>$1 ON CONFLICT(referred_id) DO NOTHING RETURNING referred_id`,[req.customerId,code]);
  if(!r.rowCount)return res.status(409).json({error:'Code not eligible or already claimed'});
  res.status(201).json({claimed:true});
 }));
 router.get('/support/tickets',safe(async(req,res)=>{
  const admin=req.customerRole==='admin';
  const r=await db.query(`SELECT t.id,t.subject,t.message,t.created_at,t.reply,t.replied_at,t.closed_at,${admin?'a.email AS customer_email':'NULL::text AS customer_email'}
   FROM public.customer_support_tickets t JOIN public.customer_accounts a ON a.id=t.customer_id
   WHERE ($2::boolean OR t.customer_id=$1) ORDER BY (t.closed_at IS NOT NULL),t.id DESC LIMIT 101`,[req.customerId,admin]);
  res.json({canRespond:admin,tickets:r.rows.slice(0,100).map(x=>({id:Number(x.id),subject:x.subject,message:x.message,createdAt:x.created_at,reply:x.reply,repliedAt:x.replied_at,closedAt:x.closed_at,customerEmail:x.customer_email})),limited:r.rows.length>100});
 }));
 router.post('/support/tickets',express.json({limit:'8kb'}),safe(async(req,res)=>{
  const {subject,message}=req.body||{};
  if(typeof subject!=='string'||!subject.trim()||subject.length>100||typeof message!=='string'||!message.trim()||message.length>1000)return res.status(400).json({error:'Invalid ticket'});
  const c=await db.connect();try{
   await c.query('BEGIN');
   await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['support:'+req.customerId]);
   const count=await c.query('SELECT count(*)::int AS n,count(*) FILTER(WHERE closed_at IS NULL)::int AS open FROM public.customer_support_tickets WHERE customer_id=$1',[req.customerId]);
   if(count.rows[0].n>=100||count.rows[0].open>=5){await c.query('ROLLBACK');return res.status(409).json({error:'Ticket limit reached'});}
   const r=await c.query('INSERT INTO public.customer_support_tickets(customer_id,subject,message) VALUES($1,$2,$3) RETURNING id',[req.customerId,subject.trim(),message.trim()]);
   await c.query('COMMIT');res.status(201).json({id:Number(r.rows[0].id)});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }));
 router.post('/support/tickets/:id/reply',express.json({limit:'8kb'}),safe(async(req,res)=>{
  if(req.customerRole!=='admin')return res.status(403).json({error:'Administrator required'});
  const i=param(req.params.id),reply=req.body?.reply;
  if(!i||typeof reply!=='string'||!reply.trim()||reply.length>1000)return res.status(400).json({error:'Invalid reply'});
  const r=await db.query('UPDATE public.customer_support_tickets SET reply=$2,replied_at=now() WHERE id=$1 AND closed_at IS NULL AND reply IS NULL RETURNING id',[i,reply.trim()]);
  if(!r.rowCount)return res.status(404).json({error:'Open unanswered ticket not found'});
  res.status(204).end();
 }));
 router.post('/support/tickets/:id/close',safe(async(req,res)=>{
  const i=param(req.params.id);if(!i)return res.status(400).json({error:'Invalid ticket'});
  const r=await db.query('UPDATE public.customer_support_tickets SET closed_at=COALESCE(closed_at,now()) WHERE id=$1 AND (customer_id=$2 OR $3::boolean) RETURNING id',[i,req.customerId,req.customerRole==='admin']);
  if(!r.rowCount)return res.status(404).json({error:'Ticket not found'});res.status(204).end();
 }));
 router.delete('/support/tickets/:id',safe(async(req,res)=>{
  const i=param(req.params.id);if(!i)return res.status(400).json({error:'Invalid ticket'});
  const r=await db.query('DELETE FROM public.customer_support_tickets WHERE id=$1 AND customer_id=$2 AND closed_at IS NOT NULL',[i,req.customerId]);
  if(!r.rowCount)return res.status(404).json({error:'Closed ticket not found'});res.status(204).end();
 }));
 router.get('/report-subscriptions',safe(async(req,res)=>{
  const r=await db.query('SELECT id,vehicle_id,frequency,next_due FROM public.vehicle_report_subscriptions WHERE customer_id=$1 ORDER BY id LIMIT 500',[req.customerId]);
  res.json({subscriptions:r.rows.map(x=>({id:Number(x.id),vehicleId:Number(x.vehicle_id),frequency:x.frequency,nextDue:x.next_due}))});
 }));
 router.post('/report-subscriptions',express.json({limit:'2kb'}),safe(async(req,res)=>{
  const b=req.body;if(!b||!id(b.vehicleId)||!reportFrequencies.includes(b.frequency))return res.status(400).json({error:'Invalid subscription'});
  const r=await db.query(`INSERT INTO public.vehicle_report_subscriptions(customer_id,vehicle_id,frequency,next_due)
   SELECT $1,$2,$3,$4 WHERE EXISTS(SELECT 1 FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2)
   ON CONFLICT(customer_id,vehicle_id,frequency) DO UPDATE SET frequency=EXCLUDED.frequency RETURNING id`,[req.customerId,b.vehicleId,b.frequency,reportBounds(b.frequency).next]);
  if(!r.rowCount)return res.status(404).json({error:'Vehicle not found'});
  res.status(201).json({id:Number(r.rows[0].id)});
 }));
 router.delete('/report-subscriptions/:id',safe(async(req,res)=>{
  const i=param(req.params.id);if(!i)return res.status(400).json({error:'Invalid subscription'});
  const r=await db.query('DELETE FROM public.vehicle_report_subscriptions WHERE id=$1 AND customer_id=$2',[i,req.customerId]);
  if(!r.rowCount)return res.status(404).json({error:'Subscription not found'});
  res.status(204).end();
 }));
 router.get('/scheduled-reports',safe(async(req,res)=>{
  const r=await db.query(`SELECT r.id,s.vehicle_id,s.frequency,r.period_start,r.period_end,r.summary,r.created_at
   FROM public.vehicle_scheduled_reports r JOIN public.vehicle_report_subscriptions s ON s.id=r.subscription_id
   WHERE s.customer_id=$1 ORDER BY r.period_end DESC,r.id DESC LIMIT 101`,[req.customerId]);
  res.json({reports:r.rows.slice(0,100).map(x=>({id:Number(x.id),vehicleId:Number(x.vehicle_id),frequency:x.frequency,from:x.period_start,to:x.period_end,summary:x.summary,createdAt:x.created_at})),limited:r.rows.length>100});
 }));
 router.get('/driver-assignments',safe(async(req,res)=>{
  const vehicle=param(req.query.vehicleId);if(!vehicle)return res.status(400).json({error:'Invalid vehicle'});
  const access=await db.query('SELECT 1 FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,vehicle]);
  if(!access.rowCount)return res.status(404).json({error:'Vehicle not found'});
  const rows=await db.query('SELECT '+driverColumns+' FROM public.vehicle_driver_assignments WHERE customer_id=$1 AND vehicle_id=$2 ORDER BY (ended_at IS NULL) DESC,id DESC LIMIT 101',[req.customerId,vehicle]);
  res.json({assignments:rows.rows.slice(0,100).map(driverView),limited:rows.rows.length>100});
 }));
 router.post('/driver-assignments',express.json({limit:'2kb'}),safe(async(req,res)=>{
  const b=validateDriverAssignment(req.body);
  if(!b)return res.status(400).json({error:'Invalid assignment'});
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['drivers:'+req.customerId+':'+b.vehicleId]);
   const access=await c.query('SELECT 1 FROM public.customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,b.vehicleId]);
   if(!access.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Vehicle not found'});}
   const current=await c.query('SELECT '+driverColumns+' FROM public.vehicle_driver_assignments WHERE customer_id=$1 AND vehicle_id=$2 AND ended_at IS NULL',[req.customerId,b.vehicleId]);
   if(current.rows[0]?.driver_alias===b.driverAlias){await c.query('COMMIT');return res.json({assignment:driverView(current.rows[0])});}
   if(b.driverAlias!==null){
    const count=await c.query('SELECT count(*)::int AS n FROM public.vehicle_driver_assignments WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,b.vehicleId]);
    if(count.rows[0].n>=500){await c.query('ROLLBACK');return res.status(409).json({error:'Assignment limit reached'});}
   }
   const stamp=(await c.query('SELECT clock_timestamp() AS stamp')).rows[0].stamp;
   await c.query('UPDATE public.vehicle_driver_assignments SET ended_at=GREATEST(started_at,$3) WHERE customer_id=$1 AND vehicle_id=$2 AND ended_at IS NULL',[req.customerId,b.vehicleId,stamp]);
   let assignment=null;
   if(b.driverAlias!==null){const r=await c.query('INSERT INTO public.vehicle_driver_assignments(customer_id,vehicle_id,driver_alias,started_at) VALUES($1,$2,$3,$4) RETURNING '+driverColumns,[req.customerId,b.vehicleId,b.driverAlias,stamp]);assignment=driverView(r.rows[0]);}
   await c.query('COMMIT');res.json({assignment});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }));
 router.delete('/driver-assignments/:id',safe(async(req,res)=>{
  const i=param(req.params.id);if(!i)return res.status(400).json({error:'Invalid assignment'});
  const deleted=await db.query('DELETE FROM public.vehicle_driver_assignments WHERE id=$1 AND customer_id=$2 AND ended_at IS NOT NULL',[i,req.customerId]);
  if(!deleted.rowCount)return res.status(404).json({error:'Closed assignment not found'});
  res.status(204).end();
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
module.exports={mountVehicleServiceRoutes,validateMaintenance,maintenanceView,validateDriverAssignment,reportBounds,generateDueReports};
