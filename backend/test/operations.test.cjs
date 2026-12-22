'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {status,driving}=require('../operations-routes.cjs');
const {validateRoute,routeDistance,evaluateRoute}=require('../lib/alert-engine.cjs');
const t=Date.now(),point=(latitude,longitude)=>({latitude,longitude});
const route=[point(0,0),point(0,.01),point(.01,.01)];
test('control center distinguishes missing, stale, unknown motion and GPS suspension',()=>{
 const row={id:1,name:'fixture',registered_devices:2,active_devices:1,last_fix:new Date(t-1000),last_report:new Date(t-500),recorded_at:new Date(t-1000),speed_kmh:0};
 assert.equal(status(row,t).positionState,'stopped');assert.equal(status(row,t).gpsState,'recent_fix');
 assert.equal(status({...row,speed_kmh:null},t).positionState,'unknown_motion');
 assert.equal(status({...row,recorded_at:new Date(t-180000)},t).positionState,'stale');
 assert.equal(status({...row,recorded_at:null,last_report:null},t).positionState,'never');
 assert.equal(status({...row,active_devices:0},t).gpsState,'disabled');
 assert.equal(status({...row,last_fix:new Date(t-400000)},t).gpsState,'no_recent_fix');
 assert.equal(status({...row,registered_devices:0,active_devices:0},t).gpsState,'not_registered');
 assert(!('imei' in status({...row,imei:'not-returned'},t)));
});
test('driving metrics are sample-based, omit unavailable speeds and avoid estimates across long gaps',()=>{
 const rows=[0,36,0,120,120,100].map((speed_kmh,i)=>({speed_kmh,recorded_at:new Date(t+i*2000)}));
 rows.push({speed_kmh:null,recorded_at:new Date(t+12000)},{speed_kmh:20,recorded_at:new Date(t+120000)});
 const d=driving(rows,100);
 assert.equal(d.speedSamples,7);assert.equal(d.overLimitSamples,2);assert.equal(d.withinLimitPercent,71);
 assert.equal(d.closeSpeedIntervals,5);assert.equal(d.estimatedAbruptAccelerations,2);assert.equal(d.estimatedAbruptBrakings,1);
 assert.equal(driving(rows.slice(0,2),100).withinLimitPercent,null);
 assert.equal(driving([],100).estimatedAbruptBrakings,null);
 assert.equal(driving([{speed_kmh:50,recorded_at:new Date(t)}],100,true).partial,true);
});
test('route corridor uses segment distance, including endpoints, not circles or road navigation',()=>{
 assert(validateRoute(route,300));assert.equal(validateRoute([route[0],route[0]],300),null);
 assert.equal(validateRoute(route,99),null);assert.equal(validateRoute([point(0,0),point(0,10)],300),null);
 assert.equal(validateRoute([point(90,0),point(90,1)],300),null);
 assert(routeDistance(route,point(0,.005))<1);assert(routeDistance(route,point(.005,.01))<1);
 assert(routeDistance(route,point(.003,.005))>300);
 assert(routeDistance([point(0,179.9),point(0,-179.9)],point(0,180))<1);
 assert(routeDistance([point(0,0),point(0,.01)],point(0,.02))>1000);
});
test('route alerts need two fresh observations; repeats and gaps do not fabricate transitions',()=>{
 let state=null,events=[];
 const rule={points:route,widthMeters:300};
 const feed=(i,lat,lon,now=t+i*1000)=>{const r=evaluateRoute(rule,state,{latitude:lat,longitude:lon,recordedAt:new Date(t+i*1000)},now);state=r.state;if(r.event)events.push(r.event.type);};
 feed(1,0,.005);feed(2,0,.005);feed(3,.005,.005);feed(4,.005,.005);feed(4,.005,.005);feed(5,.005,.005);
 feed(6,0,.005);feed(7,0,.005);assert.deepEqual(events,['route_deviation','route_restored']);
 feed(8,.005,.005,t+900000);assert.equal(events.length,2);
 state=null;events=[];feed(1,.005,.005);feed(2,.005,.005);assert.deepEqual(events,['route_deviation']);
});
