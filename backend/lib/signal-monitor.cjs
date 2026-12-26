'use strict';
const {serviceAllowed}=require('./plan-access-sql.cjs');
const ageLimit=5*60_000;
const futureLimit=30_000;
const toMs=value=>value==null?NaN:new Date(value).getTime();
// Only distinct fresh Teltonika positions count as a new GPS report. Clock-skewed,
// delayed, replayed and phone positions cannot mark a tracker back online.
async function recordFreshGps(client,deviceId,position,now=Date.now()){
 const stamp=toMs(position?.recordedAt);
 if(position?.valid!==true||!Number.isFinite(stamp)||stamp<now-ageLimit||stamp>now+futureLimit)return false;
 const r=await client.query(`UPDATE public.devices
   SET last_fresh_fix_at=$2,last_fresh_report_at=$3,last_fresh_vehicle_id=vehicle_id WHERE id=$1 AND active
   AND (last_fresh_vehicle_id IS DISTINCT FROM vehicle_id OR last_fresh_fix_at IS NULL OR last_fresh_fix_at<$2)`,[deviceId,new Date(stamp),new Date(now)]);
 return r.rowCount===1;
}
// Report silence is not proof of a disconnected SIM, broken antenna or stolen car.
// Never invent a previous connection: a rule waits for the first valid report after creation.
function evaluateSilence(rule,lastReport,state,now=Date.now()){
 const report=toMs(lastReport), configured=toMs(rule.configured_at);
 if(!Number.isInteger(rule.silence_minutes)||rule.silence_minutes<5||rule.silence_minutes>1440||
    !Number.isFinite(report)||!Number.isFinite(configured)||report<configured||report>now)return {state,event:null};
 const deadline=report+rule.silence_minutes*60_000;
 const missing=now>=deadline;
 const previous=state?.current;
 const current=missing?'missing':'reporting';
 if(current===previous)return {state,event:null};
 const event=missing?{kind:'gps_report_missing',at:new Date(deadline)}:
   previous==='missing'?{kind:'gps_report_restored',at:new Date(report)}:null;
 return {state:{current},event};
}
// Periodic check in small transactions. Row locks and the event uniqueness constraint
// make repeated runs/restarts safe. The receiver never takes these signal rule locks.
async function scanSignalAlerts(pool,now=Date.now()){
 let after='0',created=0;
 for(;;){
  const c=await pool.connect();let count;
  try{
   await c.query('BEGIN');
   const {rows}=await c.query(`SELECT r.id,r.vehicle_id,r.silence_minutes,r.configured_at,r.state
      FROM public.vehicle_alert_rules r JOIN public.customer_accounts a ON a.id=r.customer_id
      WHERE r.kind='signal' AND r.enabled AND a.active AND r.id>$1 AND ${serviceAllowed('r.customer_id','advanced')}
      ORDER BY r.id LIMIT 100 FOR UPDATE OF r SKIP LOCKED`,[after]);
   count=rows.length;
   if(count){
    after=rows[count-1].id;
    const ids=[...new Set(rows.map(r=>r.vehicle_id))];
    const reports=await c.query(`SELECT vehicle_id,max(last_fresh_report_at) AS last_report
      FROM public.devices WHERE active AND last_fresh_vehicle_id=vehicle_id AND vehicle_id=ANY($1::bigint[]) GROUP BY vehicle_id`,[ids]);
    const latest=new Map(reports.rows.map(r=>[String(r.vehicle_id),r.last_report]));
    for(const r of rows){
     const result=evaluateSilence(r,latest.get(String(r.vehicle_id)),r.state,now);
     if(result.state===r.state)continue;
     await c.query('UPDATE public.vehicle_alert_rules SET state=$2 WHERE id=$1',[r.id,JSON.stringify(result.state)]);
     if(result.event){
      const saved=await c.query('INSERT INTO public.vehicle_alert_events(rule_id,kind,recorded_at) VALUES($1,$2,$3) ON CONFLICT(rule_id,kind,recorded_at) DO NOTHING',[r.id,result.event.kind,result.event.at]);
      created+=saved.rowCount;
     }
    }
   }
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
  if(count<100)return created;
 }
}
module.exports={recordFreshGps,evaluateSilence,scanSignalAlerts};
