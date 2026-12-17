'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {tripStats}=require('../lib/trip-stats.cjs');
const {validateMaintenance,maintenanceView}=require('../vehicle-service-routes.cjs');
const t=Date.parse('2026-12-16T00:00:00Z');
const p=(lat,sec,speed_kmh=null)=>({latitude:lat,longitude:0,recorded_at:new Date(t+sec*1000),speed_kmh});
test('estimated km excludes missing intervals and impossible jumps',()=>{
 const r=tripStats([p(0,0),p(0.001,30,16),p(0.00101,60,0),p(0.01,400),p(10,410)]);
 assert.equal(r.distanceKm,0.11);assert.equal(r.connectedSeconds,60);assert.equal(r.movingSeconds,30);
 assert.equal(r.maxReportedSpeedKmh,16);assert.equal(r.gaps,2);assert.equal(r.partial,true);assert.equal(r.notOdometer,true);
});
test('no positions, no fabricated speed, limit reported',()=>{
 assert.equal(tripStats([]).maxReportedSpeedKmh,null);assert.equal(tripStats([],true).partial,true);
});
test('maintenance validation checks calendar dates and km',()=>{
 const b={vehicleId:1,name:'Aceite',dueDate:'2027-02-28',dueOdometerKm:120000,currentOdometerKm:119600};
 assert.equal(validateMaintenance(b).name,'Aceite');
 assert.equal(validateMaintenance({...b,dueDate:'2027-02-29'}),null);
 assert.equal(validateMaintenance({...b,currentOdometerKm:-1}),null);
 assert.equal(validateMaintenance({vehicleId:1,name:'Aceite'}),null);
});
test('maintenance statuses do not invent odometer information',()=>{
 const b={id:'1',vehicle_id:'1',name:'Aceite',due_date:null,due_odometer_km:120000,current_odometer_km:null,note:'',completed_at:null};
 assert.equal(maintenanceView(b,'2026-12-16').status,'odometer_unknown');
 assert.equal(maintenanceView({...b,current_odometer_km:119600},'2026-12-16').status,'soon');
 assert.equal(maintenanceView({...b,current_odometer_km:120000},'2026-12-16').status,'due');
 assert.equal(maintenanceView({...b,due_date:'2026-12-16'},'2026-12-16').status,'due');
 assert.equal(maintenanceView({...b,completed_at:new Date()},'2026-12-16').status,'completed');
});

const {tripDetails,dayFormatter}=require('../lib/trip-stats.cjs');
test('trip detection excludes single motion links and separates gaps',()=>{
 const r=tripDetails([p(0,0),p(0,120),p(.001,150),p(.002,180),p(.002,240),p(.002,300),
  p(.003,330),p(.004,700),p(.005,730),p(.006,760)],false,dayFormatter('America/Guayaquil'));
 assert.equal(r.tripCount,2);
 assert.equal(r.trips[0].partial,false);
 assert.equal(r.trips[0].distanceKm,.22);
 assert.equal(r.trips[0].movingSeconds,60);
 assert.equal(r.trips[1].partial,true);
 assert.equal(r.trips[1].startAt,new Date(t+700000).toISOString());
 assert.equal(r.daily[0].date,'2026-12-15');
 assert.equal(r.daily[0].points,10);
 const raw=tripStats([p(0,0),p(0,120),p(.001,150),p(.002,180),p(.002,240),p(.002,300),
  p(.003,330),p(.004,700),p(.005,730),p(.006,760)]);
 assert.equal(r.daily[0].distanceKm,raw.distanceKm);
 assert.equal(r.daily[0].connectedSeconds,raw.connectedSeconds);
});
test('no fictitious trips or telemetry on empty/invalid rows',()=>{
 const f=dayFormatter('UTC');
 assert.equal(dayFormatter('invalid'),null);
 assert.equal(dayFormatter(['UTC']),null);
 const empty=tripDetails([],true,f);
 assert.deepEqual(empty.daily,[]);assert.equal(empty.tripCount,0);assert.equal(empty.latestReport,null);assert.equal(empty.detailsPartial,true);
 const single=tripDetails([p(0,0),p(.001,30),p(100,60),p(.002,90),p(.003,120)],false,f);
 assert.equal(single.tripCount,0);
 assert.equal(single.latestReport.externalMv,null);
});
test('daily segments use local start date, distinguish false and missing',()=>{
 const r=tripDetails([p(0,17990),{...p(.001,18020),ignition_on:false,movement_detected:true,external_mv:12345,internal_mv:0}],false,dayFormatter('America/Guayaquil'));
 assert.deepEqual(r.daily.map(d=>d.date),['2026-12-15','2026-12-16']);
 assert.equal(r.daily[0].connectedSeconds,30);
 assert.equal(r.daily[1].connectedSeconds,0);
 assert.equal(r.latestReport.ignitionOn,false);
 assert.equal(r.latestReport.externalMv,12345);
 assert.equal(r.latestReport.internalMv,0);
});
test('trip list cap retains total and signals the limit',()=>{
 const points=[];
 for(let i=0;i<202;i++){
  const s=i*500;
  points.push(p(0,s),p(.001,s+30),p(.002,s+60),p(.002,s+180));
 }
 const r=tripDetails(points,false,dayFormatter('UTC'));
 assert.equal(r.tripCount,202);
 assert.equal(r.trips.length,200);
 assert.equal(r.tripsLimited,true);
});

const {validateDriverAssignment,reportBounds}=require('../vehicle-service-routes.cjs');
test('manual driver alias validation and UTC report boundaries',()=>{
 assert.deepEqual(validateDriverAssignment({vehicleId:1,driverAlias:' Driver A ',customerId:99}),{vehicleId:1,driverAlias:'Driver A'});
 assert.deepEqual(validateDriverAssignment({vehicleId:1,driverAlias:null}),{vehicleId:1,driverAlias:null});
 assert.equal(validateDriverAssignment({vehicleId:1,driverAlias:'a\nb'}),null);
 assert.equal(validateDriverAssignment({vehicleId:1}),null);
 const weekly=reportBounds('weekly',new Date('2026-12-16T18:00:00Z'));
 assert.equal(weekly.start.toISOString(),'2026-12-07T00:00:00.000Z');
 assert.equal(weekly.end.toISOString(),'2026-12-14T00:00:00.000Z');
 assert.equal(weekly.next.toISOString(),'2026-12-21T00:00:00.000Z');
 const monthly=reportBounds('monthly',new Date('2027-01-01T00:00:00Z'));
 assert.equal(monthly.start.toISOString(),'2026-12-01T00:00:00.000Z');
 assert.equal(monthly.next.toISOString(),'2027-02-01T00:00:00.000Z');
 assert.throws(()=>reportBounds('daily',new Date()));
});
