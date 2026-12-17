const assert=require('node:assert/strict');
const {test}=require('node:test');
const {evaluate,distance}=require('../product-rules.cjs');
const now=Date.now();
const pos=(latitude,longitude,speed_kmh,age=0)=>({latitude,longitude,speed_kmh,recorded_at:new Date(now-age)});
test('geofence uses hysteresis and establishes baseline without invented entry',()=>{
 const r={kind:'zone',latitude:0,longitude:0,threshold:100,last_state:null,last_sample:null};
 const inside=evaluate(r,pos(0,0,null),now);assert.equal(inside.state,true);assert.equal(inside.event,null);
 const near=evaluate({...r,last_state:true},pos(0,.001,null),now);assert.equal(near.state,true);
 const outside=evaluate({...r,last_state:true},pos(0,.002,null),now);assert.equal(outside.event,'exit');
 assert.equal(evaluate({...r,last_state:false},pos(0,0,null),now).event,'enter');
 assert.ok(distance({latitude:0,longitude:0},{latitude:0,longitude:.001})>100);
});
test('speed and report age distinguish telemetry from unknown values',()=>{
 const r={kind:'speed',threshold:80,last_state:false,last_sample:null};
 assert.equal(evaluate(r,pos(0,0,null),now),null);
 assert.equal(evaluate(r,pos(0,0,90),now).event,'speed');
 assert.equal(evaluate({...r,last_state:true},pos(0,0,79),now).event,null);
 assert.equal(evaluate(r,pos(0,0,90,1000000),now),null);
 const offline={kind:'offline',threshold:5,last_state:false};
 assert.equal(evaluate(offline,pos(0,0,null,400000),now).event,'offline');
 assert.equal(evaluate({...offline,last_state:true},pos(0,0,null),now).event,'online');
 assert.equal(evaluate({...offline,last_state:true},pos(0,0,null,400000),now),null);
 assert.equal(evaluate(offline,null,now),null);
});
