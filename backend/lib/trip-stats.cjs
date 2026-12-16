'use strict';
const {distanceMeters}=require('./alert-engine.cjs');
function tripStats(rows,truncated=false){
 let distance=0,connected=0,moving=0,gaps=0,maxSpeed=null,previous=null,validPoints=0;
 for(const row of rows){
  const latitude=row.latitude,longitude=row.longitude,ms=new Date(row.recorded_at).getTime();
  if(typeof latitude!=='number'||typeof longitude!=='number'||!Number.isFinite(latitude)||!Number.isFinite(longitude)||
    Math.abs(latitude)>90||Math.abs(longitude)>180||!Number.isFinite(ms)){previous=null;gaps++;continue;}
  const p={latitude,longitude,ms};validPoints++;
  if(typeof row.speed_kmh==='number'&&row.speed_kmh>=0&&row.speed_kmh<65535)maxSpeed=maxSpeed===null?row.speed_kmh:Math.max(maxSpeed,row.speed_kmh);
  if(previous){
   const sec=(ms-previous.ms)/1000,meters=distanceMeters(previous,p);
   const kmh=meters/sec*3.6;
   if(sec>0&&sec<=300&&Number.isFinite(kmh)&&kmh<=180){
    // Ignore small GPS jitter; report an estimate, never an odometer reading.
    const length=meters>=10?meters:0;
    distance+=length;connected+=sec;if(length/sec*3.6>5)moving+=sec;
   }else gaps++;
  }
  previous=p;
 }
 return {points:validPoints,distanceKm:Math.round(distance/10)/100,connectedSeconds:Math.round(connected),
   movingSeconds:Math.round(moving),maxReportedSpeedKmh:maxSpeed,gaps,partial:truncated||gaps>0,
   distanceSource:'estimated_from_positions',notOdometer:true};
}
module.exports={tripStats};
