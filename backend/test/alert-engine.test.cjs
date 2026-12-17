'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {distanceMeters,evaluateGeofence,evaluateSpeed}=require('../lib/alert-engine.cjs');
const start=Date.parse('2026-12-15T12:00:00Z');
const zone={latitude:0,longitude:0,radiusMeters:1000};
const point=(meters,i,speedKmh)=>({latitude:meters/111195.08,longitude:0,recordedAt:new Date(start+i*10000).toISOString(),speedKmh});
function run(fn,rule,readings,initial=null){
 let state=initial,events=[];
 for(const p of readings){const r=fn(rule,state,p,Date.parse(p.recordedAt));state=r.state;if(r.event)events.push(r.event.type);}
 return {state,events};
}
test('distance calculation handles the antimeridian',()=>{
 assert.ok(distanceMeters({latitude:0,longitude:179.999},{latitude:0,longitude:-179.999})<225);
});
test('geofence silently establishes baseline; requires two confirmations for entry and exit',()=>{
 const r=run(evaluateGeofence,zone,[point(1300,0),point(1300,1),point(800,2),point(800,3),point(800,4),point(1300,5),point(1300,6)]);
 assert.deepEqual(r.events,['geofence_enter','geofence_exit']);
});
test('boundary jitter does not trigger; unknown reading interrupts confirmation',()=>{
 const r=run(evaluateGeofence,zone,[point(1300,0),point(1300,1),point(980,2),point(1020,3),point(800,4),{...point(800,5),latitude:null},point(800,6),point(1020,7)]);
 assert.deepEqual(r.events,[]);
});
test('duplicate, delayed and future records do not change established state',()=>{
 const {state}=run(evaluateGeofence,zone,[point(1300,0),point(1300,1)]);
 for(const [p,now] of [[point(800,1),start+10000],[point(800,0),start+20000],[point(800,2),start+600000],[point(800,10),start+20000]]){
  const result=evaluateGeofence(zone,state,p,now);assert.deepEqual(result.state,state);assert.equal(result.event,null);
 }
});
test('reconnect after a long gap re-establishes baseline without inventing an event',()=>{
 const r=run(evaluateGeofence,zone,[point(1300,0),point(1300,1),point(800,60),point(800,61)]);
 assert.equal(r.state.current,'inside');assert.deepEqual(r.events,[]);
});
test('overspeed generates one notification per confirmed episode; normal speed rearms',()=>{
 const r=run(evaluateSpeed,{limitKmh:80},[50,50,81,90,91,78,90,74,70,82,81].map((s,i)=>point(0,i,s)));
 assert.deepEqual(r.events,['speed_exceeded','speed_exceeded']);
});
test('missing speed is not zero and breaks pending confirmation',()=>{
 const r=run(evaluateSpeed,{limitKmh:80},[50,50,90,null,90,78].map((s,i)=>point(0,i,s)));
 assert.deepEqual(r.events,[]);assert.equal(r.state.current,'normal');
});
test('invalid rule ranges are rejected',()=>{
 assert.throws(()=>evaluateGeofence({...zone,radiusMeters:5},null,point(0,0)),/Invalid geofence/);
 assert.throws(()=>evaluateSpeed({limitKmh:0},null,point(0,0)),/Invalid speed/);
});

test('IO alerts only use confirmed explicit signals; unknown interrupts confirmation',()=>{
 const {evaluateIo}=require('../lib/alert-engine.cjs');
 const samples=(values)=>values.map(([ignitionOn,movementDetected],i)=>({...point(0,i,0),ignitionOn,movementDetected}));
 assert.deepEqual(run(evaluateIo,'ignition',samples([[false,false],[false,false],[true,false],[null,true],[true,true],[true,true],[false,true],[false,true]])).events,['ignition_on','ignition_off']);
 assert.deepEqual(run(evaluateIo,'tow',samples([[true,true],[true,true],[false,true],[null,true],[false,true],[false,true]])).events,['possible_tow']);
 assert.deepEqual(run(evaluateIo,'watch',samples([[false,true],[false,true],[false,false],[false,false],[false,true],[false,true]])).events,['watch_movement']);
});

test('voltage thresholds require two valid samples, hysteresis and distinguish internal and external',()=>{
 const {evaluateVoltage}=require('../lib/alert-engine.cjs');
 const samples=values=>values.map(([externalMv,internalMv],i)=>({...point(0,i,0),externalMv,internalMv}));
 const values=[[12000,4000],[12000,4000],[0,4000],[null,4000],[0,4000],[0,4000],[1500,4000],[2100,4000],[2200,4000],[2200,4000]];
 assert.deepEqual(run(evaluateVoltage,{kind:'external_power',voltageLimitMv:2000},samples(values)).events,['external_voltage_low','external_voltage_restored']);
 assert.deepEqual(run(evaluateVoltage,{kind:'internal_battery',voltageLimitMv:3500},samples([[12000,3400],[12000,3400],[12000,3600],[12000,3600]])).events,['gps_battery_low','gps_battery_restored']);
 assert.deepEqual(run(evaluateVoltage,{kind:'external_power',voltageLimitMv:2000},samples([[null,0],[null,0]])).events,[]);
});

const {validateSchedule,scheduleWindow,evaluateScheduledGeofence}=require('../lib/alert-engine.cjs');
test('weekly schedule validates time zone and ISO days; overnight belongs to start day',()=>{
 const s={timeZone:'America/Guayaquil',days:[1],startMinute:22*60,endMinute:6*60};
 assert.ok(validateSchedule(s));
 assert.equal(validateSchedule({...s,days:[1,1]}),null);
 assert.equal(validateSchedule({...s,timeZone:'invalid'}),null);
 assert.equal(validateSchedule({...s,endMinute:s.startMinute}),null);
 assert.equal(scheduleWindow(s,Date.parse('2026-12-15T03:00:00Z')),'2026-12-14');
 assert.equal(scheduleWindow(s,Date.parse('2026-12-15T10:59:00Z')),'2026-12-14');
 assert.equal(scheduleWindow(s,Date.parse('2026-12-15T11:00:00Z')),null);
 assert.equal(scheduleWindow(s,Date.parse('2026-12-16T03:00:00Z')),null);
});
test('scheduled geofence does not infer a crossing from inactive window',()=>{
 const rule={latitude:0,longitude:0,radiusMeters:300,schedule:{timeZone:'UTC',days:[1,2],startMinute:60,endMinute:120}};
 let state=null,events=[];
 function observe(stamp,latitude,delay=0){
  const ms=Date.parse(stamp);const result=evaluateScheduledGeofence(rule,state,{latitude,longitude:0,recordedAt:new Date(ms)},ms+delay);
  state=result.state;if(result.event)events.push(result.event.type);
 }
 observe('2026-12-14T00:59:00Z',0);
 observe('2026-12-14T01:00:00Z',.01);
 observe('2026-12-14T01:00:30Z',.01);
 observe('2026-12-14T01:01:00Z',0);
 observe('2026-12-14T01:01:30Z',0);
 assert.deepEqual(events,['geofence_enter']);
 observe('2026-12-14T01:59:45Z',.01,20000);
 assert.equal(state.window,null);
 observe('2026-12-15T01:00:00Z',.01);
 observe('2026-12-15T01:00:30Z',.01);
 assert.deepEqual(events,['geofence_enter']);
 // Out-of-order inactive position must not destroy the new baseline.
 observe('2026-12-14T01:59:50Z',0);
 assert.equal(state.window,'2026-12-15');
});
