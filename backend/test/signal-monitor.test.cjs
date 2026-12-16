'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evaluateSilence,recordFreshGps}=require('../lib/signal-monitor.cjs');
const {validateRule}=require('../alert-routes.cjs');
const start=Date.parse('2026-12-16T12:00:00Z');
const rule={silence_minutes:5,configured_at:new Date(start)};
test('no false outage for never-seen or pre-configuration trackers',()=>{
 for(const value of [null,undefined,new Date(start-1),new Date(start+600000)]){
  const r=evaluateSilence(rule,value,null,start+300000);assert.equal(r.state,null);assert.equal(r.event,null);
 }
});
test('first report establishes baseline; timeout emits once; fresh signal rearms',()=>{
 const report=new Date(start+1000),deadline=start+301000;
 let result=evaluateSilence(rule,report,null,start+2000);
 assert.equal(result.state.current,'reporting');assert.equal(result.event,null);
 result=evaluateSilence(rule,report,result.state,deadline);
 assert.equal(result.event.kind,'gps_report_missing');assert.equal(result.event.at.getTime(),deadline);
 result=evaluateSilence(rule,report,result.state,deadline+30000);assert.equal(result.event,null);
 const second=new Date(deadline+60000);
 result=evaluateSilence(rule,second,result.state,second.getTime());
 assert.equal(result.event.kind,'gps_report_restored');assert.equal(result.state.current,'reporting');
 result=evaluateSilence(rule,second,result.state,second.getTime()+300000);
 assert.equal(result.event.kind,'gps_report_missing');
});
test('restart after threshold produces one outage at the calculated threshold',()=>{
 const result=evaluateSilence(rule,new Date(start+10),null,start+600000);
 assert.equal(result.event.at.getTime(),start+300010);assert.equal(result.state.current,'missing');
});
test('fresh report requires a valid recent fix and monotonic timestamp',async()=>{
 const queries=[];
 const db={query:async(sql,p)=>{queries.push({sql,p});return {rowCount:queries.length===1?1:0};}};
 const p={valid:true,recordedAt:new Date(start)};
 assert.equal(await recordFreshGps(db,1,p,start),true);
 assert.equal(await recordFreshGps(db,1,p,start),false);
 for(const x of [{...p,valid:false},{...p,recordedAt:new Date(start-300001)},{...p,recordedAt:new Date(start+30001)}])
   assert.equal(await recordFreshGps(db,1,x,start),false);
 assert.equal(queries.length,2);assert.match(queries[0].sql,/last_fresh_fix_at<\$2/);
});
test('signal-rule validation keeps geofence and speed fields empty',()=>{
 const base={vehicleId:1,name:'Sin reportes',kind:'signal',enabled:true,silenceMinutes:15};
 const b=validateRule(base);assert.equal(b.silenceMinutes,15);assert.equal(b.limitKmh,null);assert.equal(b.latitude,null);
 assert.equal(validateRule({...base,silenceMinutes:4}),null);
 assert.equal(validateRule({...base,silenceMinutes:1441}),null);
});
