'use strict';
const {distanceMeters}=require('./alert-engine.cjs');
function point(row){
 const latitude=row.latitude,longitude=row.longitude;
 const ms=typeof row.recorded_at==='string'||row.recorded_at instanceof Date?new Date(row.recorded_at).getTime():NaN;
 if(typeof latitude!=='number'||typeof longitude!=='number'||!Number.isFinite(latitude)||!Number.isFinite(longitude)||
    Math.abs(latitude)>90||Math.abs(longitude)>180||!Number.isFinite(ms))return null;
 return {latitude,longitude,ms};
}
function segment(a,b){
 const sec=(b.ms-a.ms)/1000,meters=distanceMeters(a,b),kmh=meters/sec*3.6;
 if(sec<=0||sec>300||!Number.isFinite(kmh)||kmh>180)return null;
 const length=meters>=10?meters:0;
 return {sec,length,moving:length/sec*3.6>5};
}
const km=meters=>Math.round(meters/10)/100;
function tripStats(rows,truncated=false){
 let distance=0,connected=0,moving=0,gaps=0,maxSpeed=null,previous=null,validPoints=0;
 for(const row of rows){
  const p=point(row);
  if(!p){previous=null;gaps++;continue;}
  validPoints++;
  if(typeof row.speed_kmh==='number'&&row.speed_kmh>=0&&row.speed_kmh<65535)maxSpeed=maxSpeed===null?row.speed_kmh:Math.max(maxSpeed,row.speed_kmh);
  if(previous){
   const s=segment(previous,p);
   if(s){distance+=s.length;connected+=s.sec;if(s.moving)moving+=s.sec;}
   else gaps++;
  }
  previous=p;
 }
 return {points:validPoints,distanceKm:km(distance),connectedSeconds:Math.round(connected),
   movingSeconds:Math.round(moving),maxReportedSpeedKmh:maxSpeed,gaps,partial:truncated||gaps>0,
   distanceSource:'estimated_from_positions',notOdometer:true};
}
function dayFormatter(zone){
 if(typeof zone!=='string'||zone.length>80)return null;
 try{return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});}
 catch(_){return null;}
}
function dayKey(formatter,ms){
 const parts=Object.fromEntries(formatter.formatToParts(new Date(ms)).map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
function tripDetails(rows,truncated,formatter){
 const days=new Map(),trips=[];
 let previous=null,trip=null,stopped=0,quiet=0,tripCount=0,latest=null;
 function day(ms){
  const key=dayKey(formatter,ms);
  if(!days.has(key))days.set(key,{date:key,points:0,meters:0,connected:0,moving:0});
  return days.get(key);
 }
 function finish(partial){
  // Ignore an isolated motion sample; require two accepted moving links.
  if(trip&&trip.links>=2){
   tripCount++;
   if(trips.length<200)trips.push({startAt:new Date(trip.start).toISOString(),endAt:new Date(trip.end).toISOString(),
    distanceKm:km(trip.meters),movingSeconds:Math.round(trip.moving),observedSeconds:Math.round((trip.end-trip.start)/1000),
    partial:trip.partialStart||partial});
  }
  trip=null;stopped=0;
 }
 for(const row of rows){
  const p=point(row);
  if(!p){finish(true);previous=null;quiet=0;continue;}
  day(p.ms).points++;
  if(!latest||p.ms>=Date.parse(latest.recordedAt))latest={recordedAt:new Date(p.ms).toISOString(),
   ignitionOn:typeof row.ignition_on==='boolean'?row.ignition_on:null,
   movementDetected:typeof row.movement_detected==='boolean'?row.movement_detected:null,
   externalMv:Number.isInteger(row.external_mv)&&row.external_mv>=0&&row.external_mv<65535?row.external_mv:null,
   internalMv:Number.isInteger(row.internal_mv)&&row.internal_mv>=0&&row.internal_mv<65535?row.internal_mv:null};
  if(previous){
   const s=segment(previous,p);
   if(!s){finish(true);quiet=0;}
   else{
    // Each segment is assigned to its beginning local calendar day.
    const d=day(previous.ms);d.meters+=s.length;d.connected+=s.sec;if(s.moving)d.moving+=s.sec;
    if(s.moving){
     if(!trip)trip={start:previous.ms,end:p.ms,meters:0,moving:0,links:0,partialStart:quiet<120};
     trip.end=p.ms;trip.meters+=s.length;trip.moving+=s.sec;trip.links++;
     stopped=0;quiet=0;
    }else{
     quiet+=s.sec;
     if(trip){stopped+=s.sec;if(stopped>=120)finish(false);}
    }
   }
  }
  previous=p;
 }
 finish(true);
 const daily=Array.from(days.values()).sort((a,b)=>a.date.localeCompare(b.date)).map(d=>({
  date:d.date,points:d.points,distanceKm:km(d.meters),connectedSeconds:Math.round(d.connected),movingSeconds:Math.round(d.moving)}));
 return {timeZone:formatter.resolvedOptions().timeZone,daily,trips,tripCount,tripsLimited:tripCount>trips.length,
  detailsPartial:!!truncated,latestReport:latest,minimumMotionSegments:2,stopSeconds:120};
}
module.exports={tripStats,tripDetails,dayFormatter};
