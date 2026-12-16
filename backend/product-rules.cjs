'use strict';
const radians=x=>x*Math.PI/180;
function distance(a,b){
 const x=radians(b.latitude-a.latitude),y=radians(b.longitude-a.longitude);
 const h=Math.sin(x/2)**2+Math.cos(radians(a.latitude))*Math.cos(radians(b.latitude))*Math.sin(y/2)**2;
 return 6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
function evaluate(rule,p,now=Date.now()){
 if(!p)return null;
 const at=Date.parse(p.recorded_at),last=rule.last_sample?Date.parse(rule.last_sample):-Infinity;
 if(!Number.isFinite(at)||at>now+120000)return null;
 const threshold=Number(rule.threshold),previous=rule.last_state;
 let state,event=null;
 if(rule.kind==='offline'){
  // Offline is based on the age of a real report, not a guessed device state.
  state=now-at>=threshold*60000;
  if(previous===state)return null;
  event=state?'offline':'online';
  return {state,at:new Date(now),event:previous===null&&!state?null:event};
 }
 if(at<=last||now-at>900000)return null;
 if(rule.kind==='zone'){
  const meters=distance(rule,p),margin=Math.min(25,threshold*.2);
  if(!Number.isFinite(meters))return null;
  state=previous===true?meters<=threshold+margin:previous===false?meters<threshold-margin:meters<=threshold;
  event=state?'enter':'exit';
 }else if(rule.kind==='speed'){
  if(p.speed_kmh===null||p.speed_kmh===undefined||!Number.isFinite(Number(p.speed_kmh)))return null;
  state=previous===true?Number(p.speed_kmh)>threshold-5:Number(p.speed_kmh)>threshold;
  event=state?'speed':null;
 }else return null;
 return {state,at:new Date(at),event:previous===null?(rule.kind==='speed'&&state?'speed':null):previous!==state?event:null};
}
async function scan(db,now=Date.now()){
 const c=await db.connect();
 try{
  await c.query('BEGIN');
  const lock=await c.query("SELECT pg_try_advisory_xact_lock(804221) AS locked");
  if(!lock.rows[0].locked){await c.query('ROLLBACK');return;}
  const rules=await c.query(`SELECT r.* FROM gps_rules r JOIN customer_accounts a ON a.id=r.customer_id AND a.active
   WHERE r.enabled AND (a.role='admin' OR EXISTS(SELECT 1 FROM customer_vehicle_access x WHERE x.customer_id=r.customer_id AND x.vehicle_id=r.vehicle_id)) ORDER BY r.id FOR UPDATE OF r`);
  for(const r of rules.rows){
   const samples=r.kind==='offline'||!r.last_sample
    ?await c.query('SELECT latitude,longitude,speed_kmh,recorded_at FROM positions WHERE vehicle_id=$1 AND recorded_at <= $2 ORDER BY recorded_at DESC,id DESC LIMIT 1',[r.vehicle_id,new Date(now+120000)])
    :await c.query('SELECT latitude,longitude,speed_kmh,recorded_at FROM positions WHERE vehicle_id=$1 AND recorded_at>$2 AND recorded_at>=$3 AND recorded_at<=$4 ORDER BY recorded_at,id LIMIT 500',[r.vehicle_id,r.last_sample,new Date(now-900000),new Date(now+120000)]);
   for(const sample of samples.rows){
    const next=evaluate(r,sample,now);
    if(!next)continue;
    await c.query('UPDATE gps_rules SET last_state=$2,last_sample=$3 WHERE id=$1',[r.id,next.state,next.at]);
    if(next.event)await c.query('INSERT INTO gps_events(rule_id,event,recorded_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[r.id,next.event,next.at]);
    r.last_state=next.state;r.last_sample=next.at;
   }
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
module.exports={distance,evaluate,scan};
