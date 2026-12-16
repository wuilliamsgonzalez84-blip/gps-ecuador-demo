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
