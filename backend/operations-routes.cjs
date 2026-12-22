'use strict';
const MAX_VEHICLES=1000,MAX_POINTS=5000;
const validId=x=>typeof x==='string'&&/^\d{1,15}$/.test(x)&&Number.isSafeInteger(Number(x))&&Number(x)>0;
const time=x=>x==null?NaN:new Date(x).getTime();
const finite=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
const iso=x=>Number.isFinite(time(x))?new Date(x).toISOString():null;
function recent(x,now,seconds){
 const t=time(x);return Number.isFinite(t)&&t<=now+30000&&t>=now-seconds*1000;
}
function status(row,now=Date.now()){
 const active=Number(row.active_devices||0),registered=Number(row.registered_devices||0);
 const fix=recent(row.last_fix,now,300),report=recent(row.last_report,now,300);
 const fresh=recent(row.recorded_at,now,120);
 const positionState=!iso(row.recorded_at)?'never':!fresh?'stale':typeof row.movement_detected==='boolean'?(row.movement_detected?'moving':'stopped'):finite(row.speed_kmh,0,250)?(row.speed_kmh>5?'moving':row.speed_kmh===0?'stopped':'unknown_motion'):'unknown_motion';
 const gpsState=!registered?'not_registered':!active?'disabled':!iso(row.last_report)?'awaiting_fix':report&&fix?'recent_fix':'no_recent_fix';
 // Latest vehicle telemetry may come from a different reporting source; it is not per-device voltage.
 return {vehicleId:Number(row.id),name:row.display_name??row.name,positionState,latestPositionAt:iso(row.recorded_at),
  speedKmh:finite(row.speed_kmh,0,250)?row.speed_kmh:null,gpsState,registeredDevices:registered,activeDevices:active,lastFixAt:iso(row.last_fix),lastReportAt:iso(row.last_report),
  externalMv:finite(row.external_mv,0,65534)?row.external_mv:null,internalMv:finite(row.internal_mv,0,65534)?row.internal_mv:null,ignitionOn:typeof row.ignition_on==='boolean'?row.ignition_on:null};
}
function driving(rows,limit,partial=false){
 let samples=0,over=0,peak=null,intervals=0,accel=0,brake=0,previous=null,last=null;
 // Only genuine reported speeds (phone positions have no speed); no score for a person.
 for(const row of rows){
  const t=time(row.recorded_at),v=row.speed_kmh;
  if(!Number.isFinite(t)||!finite(v,0,250)){previous=null;continue;}
  if(last!==null&&t<=last){previous=null;continue;}
  last=t;samples++;if(v>limit)over++;peak=peak===null?v:Math.max(peak,v);
  if(previous){const seconds=(t-previous.t)/1000;
   if(seconds>=2&&seconds<=15){const delta=(v-previous.v)/3.6/seconds;intervals++;if(delta>=3)accel++;else if(delta<=-3)brake++;}
  }
  previous={t,v};
 }
 return {speedLimitKmh:limit,speedSamples:samples,overLimitSamples:over,maximumReportedKmh:peak,
  withinLimitPercent:samples>=5?Math.round((samples-over)*100/samples):null,
  closeSpeedIntervals:intervals,estimatedAbruptAccelerations:intervals?accel:null,estimatedAbruptBrakings:intervals?brake:null,
  partial,metricSource:'reported_speed_samples',notDriverIdentity:true,notSensorEvents:true};
}
function mountOperationsRoutes(router,db){
 const safe=handler=>async(req,res)=>{try{await handler(req,res);}catch(e){console.error('Operations API error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}};
 // The existing ownership policy applies; no IMEI, phone location coordinates or account data are returned.
 const permitted="(a.customer_id IS NOT NULL OR EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.id=$1 AND ca.active AND ca.role='admin'))";
 router.get('/operations/overview',safe(async(req,res)=>{
  const r=await db.query(`SELECT v.id,v.name,a.display_name,p.recorded_at,p.speed_kmh,p.movement_detected,p.ignition_on,p.external_mv,p.internal_mv,
    d.registered_devices,d.active_devices,d.last_fix,d.last_report FROM vehicles v
    LEFT JOIN customer_vehicle_access a ON a.vehicle_id=v.id AND a.customer_id=$1
    LEFT JOIN LATERAL (SELECT recorded_at,speed_kmh,movement_detected,ignition_on,external_mv,internal_mv FROM positions WHERE vehicle_id=v.id AND recorded_at<=now()+interval '30 seconds' ORDER BY recorded_at DESC,id DESC LIMIT 1) p ON true
    LEFT JOIN LATERAL (SELECT count(*)::int registered_devices,count(*) FILTER(WHERE active)::int active_devices,
      max(last_fresh_fix_at) FILTER(WHERE active AND last_fresh_vehicle_id=v.id) last_fix,
      max(last_fresh_report_at) FILTER(WHERE active AND last_fresh_vehicle_id=v.id) last_report FROM devices WHERE vehicle_id=v.id) d ON true
    WHERE ${permitted} ORDER BY v.id LIMIT ${MAX_VEHICLES+1}`,[req.customerId]);
  const now=Date.now(),vehicles=r.rows.slice(0,MAX_VEHICLES).map(row=>status(row,now));
  const counts={moving:0,stopped:0,unknown_motion:0,stale:0,never:0};
  for(const v of vehicles)counts[v.positionState]++;
  res.json({vehicles,counts,partial:r.rows.length>MAX_VEHICLES,asOf:new Date(now).toISOString(),positionRecentSeconds:120,gpsRecentSeconds:300});
 }));
 router.get('/operations/driving',safe(async(req,res)=>{
  const {vehicleId,days='1',limit='100'}=req.query;
  if(!validId(vehicleId)||!['1','7','30'].includes(days)||typeof limit!=='string'||!/^\d{2,3}$/.test(limit)||Number(limit)<10||Number(limit)>200)return res.status(400).json({error:'Invalid vehicle, period or threshold'});
  // One scoped query, including an empty-history row so missing authorization is distinguishable.
  const end=new Date(),start=new Date(+end-Number(days)*86400000);
  const r=await db.query(`SELECT v.id,p.recorded_at,p.speed_kmh FROM vehicles v
    LEFT JOIN customer_vehicle_access a ON a.vehicle_id=v.id AND a.customer_id=$1
    LEFT JOIN LATERAL (SELECT recorded_at,speed_kmh FROM positions WHERE vehicle_id=v.id AND recorded_at >= $3 AND recorded_at < $4 ORDER BY recorded_at DESC,id DESC LIMIT ${MAX_POINTS+1}) p ON true
    WHERE v.id=$2 AND ${permitted} ORDER BY p.recorded_at DESC`,[req.customerId,Number(vehicleId),start,end]);
  if(!r.rows.length)return res.status(404).json({error:'Vehicle not found'});
  const rows=r.rows.filter(x=>x.recorded_at!=null),result=driving(rows.slice(0,MAX_POINTS).reverse(),Number(limit),rows.length>MAX_POINTS);
  res.json({vehicleId:Number(vehicleId),from:start.toISOString(),to:end.toISOString(),...result});
 }));
}
module.exports={mountOperationsRoutes,status,driving};
