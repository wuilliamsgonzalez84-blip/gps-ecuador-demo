'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluateVehicleAlerts}=require('../lib/alert-store.cjs');
const {validateRule}=require('../alert-routes.cjs');
const start=Date.parse('2026-12-16T12:00:00Z');
function fixture(){
 const rule={id:7,kind:'speed',limit_kmh:80,state:null,configured_at:new Date(start-1000)};
 const events=[];const queries=[];
 const db={async query(sql,args){
  queries.push({sql,args});
  if(sql.startsWith('SELECT')){assert.match(sql,/r.vehicle_id=\$1 AND r.enabled AND a.active/);assert.match(sql,/FOR UPDATE OF r/);assert.equal(args[0],1);return {rows:[rule]};}
  if(sql.startsWith('UPDATE')){assert.equal(args[0],7);rule.state=JSON.parse(args[1]);return {rowCount:1};}
  if(sql.startsWith('INSERT')){assert.match(sql,/ON CONFLICT/);events.push(args);return {rowCount:1};}
  throw Error('Unexpected query');
 }};
 return {db,rule,events,queries};
}
const p=(i,speedKmh)=>({recordedAt:new Date(start+1000*i),speedKmh});
test('store persists the baseline and inserts one event; a duplicate position does not update',async()=>{
 const f=fixture();
 for(const [i,s] of [[1,50],[2,50],[3,100],[4,90],[4,90],[5,95]])await evaluateVehicleAlerts(f.db,1,p(i,s),start+i*1000);
 assert.equal(f.events.length,1);assert.equal(f.events[0][1],'speed_exceeded');
 assert.equal(f.rule.state.current,'over');assert.equal(f.queries.filter(q=>q.sql.startsWith('UPDATE')).length,5);
});
test('records older than the rule or delayed beyond the limit cannot initialize state',async()=>{
 const f=fixture();
 await evaluateVehicleAlerts(f.db,1,p(-2,100),start);
 await evaluateVehicleAlerts(f.db,1,p(1,100),start+900000);
 assert.equal(f.rule.state,null);assert.equal(f.events.length,0);
});
test('rule validation rejects malformed inputs and ignores injected ownership',()=>{
 const speed={vehicleId:1,name:' Speed ',kind:'speed',enabled:true,limitKmh:80,customerId:999};
 assert.deepEqual(validateRule(speed),{vehicleId:1,name:'Speed',kind:'speed',enabled:true,latitude:null,longitude:null,radiusMeters:null,limitKmh:80,silenceMinutes:null,voltageLimitMv:null});
 assert.equal(validateRule({...speed,vehicleId:'1'}),null);
 assert.equal(validateRule({...speed,limitKmh:201}),null);
 assert.equal(validateRule({...speed,kind:'geofence',latitude:91,longitude:0,radiusMeters:100}),null);
 assert.equal(validateRule({...speed,kind:'geofence',latitude:0,longitude:0,radiusMeters:100}).limitKmh,null);
});

test('IO rules persist events on confirmed transitions and reject extraneous parameters',async()=>{
 const f=fixture();f.rule.kind='ignition';
 for(const [i,ignitionOn] of [[1,false],[2,false],[3,true],[4,true]])await evaluateVehicleAlerts(f.db,1,{...p(i,0),ignitionOn},start+i*1000);
 assert.equal(f.events[0][1],'ignition_on');
 const rule={vehicleId:1,name:'Vigilancia',kind:'watch',enabled:false};
 assert.equal(validateRule(rule).kind,'watch');assert.equal(validateRule({...rule,limitKmh:80}),null);
});

test('voltage rule validation and persistence',async()=>{
 const rule={vehicleId:1,name:'Voltaje',kind:'external_power',enabled:true,voltageLimitMv:2000};
 assert.equal(validateRule(rule).voltageLimitMv,2000);
 assert.equal(validateRule({...rule,voltageLimitMv:0}),null);
 assert.equal(validateRule({...rule,voltageLimitMv:"2000"}),null);
 assert.equal(validateRule({...rule,kind:'ignition'}),null);
 const f=fixture();f.rule.kind='external_power';f.rule.voltage_limit_mv=2000;
 for(const [i,externalMv] of [[1,12000],[2,12000],[3,0],[4,0]])await evaluateVehicleAlerts(f.db,1,{...p(i,0),externalMv},start+i*1000);
 assert.equal(f.events[0][1],'external_voltage_low');
});
