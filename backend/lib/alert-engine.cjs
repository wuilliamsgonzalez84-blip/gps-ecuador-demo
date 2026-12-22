'use strict';
// Deterministic detection only; persistence, authorization and delivery are separate.
// Each invocation returns immutable state. Persist state and event atomically.
const MAX_GAP_MS=5*60_000;
const MAX_AGE_MS=5*60_000;
const FUTURE_MS=30_000;
function coordinate(lat,lon){
 return typeof lat==='number'&&typeof lon==='number'&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
}
function distanceMeters(a,b){
 if(!coordinate(a.latitude,a.longitude)||!coordinate(b.latitude,b.longitude))return NaN;
 const rad=Math.PI/180;
 const dLat=(b.latitude-a.latitude)*rad,dLon=(b.longitude-a.longitude)*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dLon/2)**2;
 return 6371008.8*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
function timestamp(value){
 if(typeof value==='string'||value instanceof Date)return new Date(value).getTime();
 return NaN;
}
// Use two consecutive observations beyond hysteresis. First observation establishes
// baseline silently. Long gaps establish a new baseline, not a fabricated crossing.
function advance(previous, observed, stamp, now, options){
 const before=previous||{current:null,pending:null,count:0,lastAt:null};
 if(!Number.isFinite(stamp)||!Number.isFinite(now)||stamp>now+FUTURE_MS||
    now-stamp>MAX_AGE_MS||(before.lastAt!==null&&stamp<=before.lastAt))
   return {state:before,event:null};
 const fresh=before.lastAt===null||stamp-before.lastAt>MAX_GAP_MS;
 const base=fresh?{current:null,pending:null,count:0,lastAt:null}:before;
 const next={...base,lastAt:stamp};
 if(observed===null) return {state:{...next,pending:null,count:0},event:null};
 if(observed===base.current) return {state:{...next,pending:null,count:0},event:null};
 const count=base.pending===observed?base.count+1:1;
 if(count<2)return {state:{...next,pending:observed,count},event:null};
 const event=base.current===null?(before.current===null&&options.initial===observed?options.events[observed]:null):options.events[observed]||null;
 return {state:{current:observed,pending:null,count:0,lastAt:stamp},event:event?{type:event,recordedAt:new Date(stamp).toISOString()}:null};
}
// A schedule is a repeating local-time window; overnight windows belong to their start day.
function validateSchedule(s){
 if(!s||typeof s!=='object'||Array.isArray(s)||typeof s.timeZone!=='string'||s.timeZone.length>80||
   !Array.isArray(s.days)||s.days.length<1||s.days.length>7||s.days.some(d=>!Number.isInteger(d)||d<1||d>7)||
   new Set(s.days).size!==s.days.length||!Number.isInteger(s.startMinute)||!Number.isInteger(s.endMinute)||
   s.startMinute<0||s.startMinute>=1440||s.endMinute<0||s.endMinute>=1440||s.startMinute===s.endMinute)return null;
 try{const f=new Intl.DateTimeFormat('en-CA',{timeZone:s.timeZone});
  return {timeZone:f.resolvedOptions().timeZone,days:[...s.days].sort((a,b)=>a-b),startMinute:s.startMinute,endMinute:s.endMinute};
 }catch(_){return null;}
}
function scheduleWindow(s,stamp){
 const valid=validateSchedule(s);if(!valid||!Number.isFinite(stamp))return null;
 const f=new Intl.DateTimeFormat('en-CA',{timeZone:valid.timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const p=Object.fromEntries(f.formatToParts(new Date(stamp)).map(x=>[x.type,x.value]));
 let day=new Date(Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)));
 const min=Number(p.hour)*60+Number(p.minute),start=valid.startMinute,end=valid.endMinute;
 if(start<end){if(min<start||min>=end)return null;}
 else if(min<end)day=new Date(day.getTime()-86400000);
 else if(min<start)return null;
 const iso=day.getUTCDay()||7;
 return valid.days.includes(iso)?day.toISOString().slice(0,10):null;
}
function evaluateScheduledGeofence(rule,previous,position,now=Date.now()){
 if(rule.schedule==null)return evaluateGeofence(rule,previous,position,now);
 const stamp=timestamp(position?.recordedAt);
 if(!Number.isFinite(stamp)||stamp>now+FUTURE_MS||now-stamp>MAX_AGE_MS||
   (previous?.lastAt!=null&&stamp<=previous.lastAt))return {state:previous,event:null};
 const window=scheduleWindow(rule.schedule,stamp);
 // Never send a delayed crossing after the window closes. Re-establish baseline
 // when a window reopens, even if no positions were received while inactive.
 if(window===null||window!==scheduleWindow(rule.schedule,now))
   return {state:{current:null,pending:null,count:0,lastAt:stamp,window:null},event:null};
 const result=evaluateGeofence(rule,previous?.window===window?previous:null,position,now);
 return {...result,state:{...result.state,window}};
}
function evaluateGeofence(rule,previous,position,now=Date.now()){
 if(!rule||!coordinate(rule.latitude,rule.longitude)||!Number.isFinite(rule.radiusMeters)||
    rule.radiusMeters<100||rule.radiusMeters>50000)throw Error('Invalid geofence');
 const distance=coordinate(position?.latitude,position?.longitude)?distanceMeters(rule,position):NaN;
 // A 10–50 m buffer reduces boundary chatter; larger zones do not need larger buffers.
 const buffer=Math.min(50,Math.max(10,rule.radiusMeters*0.05));
 const observed=!Number.isFinite(distance)?null:distance<=rule.radiusMeters-buffer?'inside':
   distance>=rule.radiusMeters+buffer?'outside':null;
 return advance(previous,observed,timestamp(position?.recordedAt),now,{events:{inside:'geofence_enter',outside:'geofence_exit'}});
}
function evaluateSpeed(rule,previous,position,now=Date.now()){
 if(!rule||!Number.isFinite(rule.limitKmh)||rule.limitKmh<10||rule.limitKmh>200)throw Error('Invalid speed limit');
 const speed=position?.speedKmh;
 const observed=typeof speed!=='number'||!Number.isFinite(speed)||speed<0||speed>=65535?null:
   speed>rule.limitKmh?'over':speed<=rule.limitKmh-5?'normal':null;
 return advance(previous,observed,timestamp(position?.recordedAt),now,{events:{over:'speed_exceeded'}});
}
function evaluateIo(kind,previous,position,now=Date.now()){
 const ignition=position?.ignitionOn,motion=position?.movementDetected;
 let observed=null,events={};
 if(kind==='ignition'){
  observed=typeof ignition==='boolean'?(ignition?'on':'off'):null;
  events={on:'ignition_on',off:'ignition_off'};
 }else if(kind==='watch'){
  observed=typeof motion==='boolean'?(motion?'moving':'still'):null;
  events={moving:'watch_movement'};
 }else if(kind==='tow'){
  observed=typeof ignition==='boolean'&&typeof motion==='boolean'?(!ignition&&motion?'possible':'normal'):null;
  events={possible:'possible_tow'};
 }else throw Error('Invalid IO rule');
 return advance(previous,observed,timestamp(position?.recordedAt),now,{events});
}
function evaluateVoltage(rule,previous,position,now=Date.now()){
 const limit=rule?.voltageLimitMv;
 if(!Number.isInteger(limit)||limit<100||limit>60000||!['external_power','internal_battery'].includes(rule.kind))throw Error('Invalid voltage rule');
 const external=rule.kind==='external_power';
 const mv=external?position?.externalMv:position?.internalMv;
 // A deadband of 100 mV minimum (2% of limit) prevents minor voltage fluctuations.
 const margin=Math.max(100,Math.ceil(limit*.02));
 const observed=!Number.isInteger(mv)||mv<0||mv>=65535?null:
   mv<limit?'low':mv>=limit+margin?'normal':null;
 return advance(previous,observed,timestamp(position?.recordedAt),now,{initial:'low',events:external?
  {low:'external_voltage_low',normal:'external_voltage_restored'}:
  {low:'gps_battery_low',normal:'gps_battery_restored'}});
}
// Spherical cross-track distance to a bounded segment (not road routing).
const RAD=Math.PI/180,EARTH=6371008.8;
function bearing(a,b){
 const x=a.latitude*RAD,y=b.latitude*RAD,lon=(b.longitude-a.longitude)*RAD;
 return Math.atan2(Math.sin(lon)*Math.cos(y),Math.cos(x)*Math.sin(y)-Math.sin(x)*Math.cos(y)*Math.cos(lon));
}
function validateRoute(points,width){
 if(!Array.isArray(points)||points.length<2||points.length>60||!Number.isInteger(width)||width<100||width>5000)return null;
 if(points.some(p=>!p||!coordinate(p.latitude,p.longitude)||Math.abs(p.latitude)>85))return null;
 for(let i=1;i<points.length;i++){const distance=distanceMeters(points[i-1],points[i]);if(distance<10||distance>100000)return null;}
 return {points:points.map(p=>({latitude:p.latitude,longitude:p.longitude})),widthMeters:width};
}
function routeDistance(points,position){
 if(!coordinate(position?.latitude,position?.longitude))return NaN;
 let nearest=Infinity;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],ab=distanceMeters(a,b),ap=distanceMeters(a,position),bp=distanceMeters(b,position);
  if(!Number.isFinite(ab)||ab===0)continue;
  const theta=bearing(a,position)-bearing(a,b),delta=ap/EARTH;
  const along=Math.atan2(Math.sin(delta)*Math.cos(theta),Math.cos(delta))*EARTH;
  const cross=Math.abs(Math.asin(Math.max(-1,Math.min(1,Math.sin(delta)*Math.sin(theta))))*EARTH);
  nearest=Math.min(nearest,along<=0||along>=ab?Math.min(ap,bp):cross);
 }
 return nearest;
}
function evaluateRoute(rule,previous,position,now=Date.now()){
 const valid=validateRoute(rule?.points,rule?.widthMeters);
 if(!valid)throw Error('Invalid route corridor');
 const dist=routeDistance(valid.points,position);
 const margin=Math.min(50,Math.max(10,valid.widthMeters*.05));
 const observed=!Number.isFinite(dist)?null:dist<=valid.widthMeters-margin?'inside':dist>=valid.widthMeters+margin?'outside':null;
 return advance(previous,observed,timestamp(position?.recordedAt),now,{initial:'outside',events:{outside:'route_deviation',inside:'route_restored'}});
}
module.exports={validateRoute,routeDistance,evaluateRoute,distanceMeters,evaluateGeofence,evaluateScheduledGeofence,validateSchedule,scheduleWindow,evaluateSpeed,evaluateIo,evaluateVoltage};
