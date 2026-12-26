'use strict';
const {serviceAllowed}=require('./plan-access-sql.cjs');
const {evaluateScheduledGeofence,evaluateSpeed,evaluateIo,evaluateVoltage,evaluateRoute}=require('./alert-engine.cjs');
// Caller owns a transaction. Lock rules in a stable order and commit state and event
// together with the deduplicated GPS position. A retried packet cannot create a second event.
async function evaluateVehicleAlerts(client,vehicleId,position,now=Date.now()){
 const time=new Date(position.recordedAt).getTime();
 if(!Number.isFinite(time)||time<now-300000||time>now+30000)return 0;
 const {rows}=await client.query(
   `SELECT r.id,r.kind,r.latitude,r.longitude,r.radius_meters,r.limit_kmh,r.voltage_limit_mv,r.state,r.configured_at,r.schedule,r.route_points,r.route_width_meters
     FROM public.vehicle_alert_rules r JOIN public.customer_accounts a ON a.id=r.customer_id
     WHERE r.vehicle_id=$1 AND r.enabled AND a.active AND ${serviceAllowed('r.customer_id','advanced')} AND r.kind IN ('speed','geofence','ignition','watch','tow','external_power','internal_battery','route')
     ORDER BY r.id FOR UPDATE OF r`,[vehicleId]);
 let created=0;
 for(const r of rows){
  if(time<new Date(r.configured_at).getTime())continue;
  const result=r.kind==='route'?evaluateRoute({points:r.route_points,widthMeters:r.route_width_meters},r.state,position,now):r.kind==='geofence'?evaluateScheduledGeofence({
    latitude:r.latitude,longitude:r.longitude,radiusMeters:r.radius_meters,schedule:r.schedule
  },r.state,position,now):r.kind==='speed'?evaluateSpeed({limitKmh:r.limit_kmh},r.state,position,now):['external_power','internal_battery'].includes(r.kind)?evaluateVoltage({kind:r.kind,voltageLimitMv:r.voltage_limit_mv},r.state,position,now):evaluateIo(r.kind,r.state,position,now);
  if(result.state===r.state)continue;
  await client.query('UPDATE public.vehicle_alert_rules SET state=$2 WHERE id=$1',[r.id,JSON.stringify(result.state)]);
  if(result.event){
   const inserted=await client.query(
     'INSERT INTO public.vehicle_alert_events(rule_id,kind,recorded_at) VALUES($1,$2,$3) ON CONFLICT(rule_id,kind,recorded_at) DO NOTHING',
     [r.id,result.event.type,result.event.recordedAt]);
   created+=inserted.rowCount;
  }
 }
 return created;
}
module.exports={evaluateVehicleAlerts};
