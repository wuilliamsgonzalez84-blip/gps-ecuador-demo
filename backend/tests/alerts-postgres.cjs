'use strict';
// Run only against a disposable test database, never against the server.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const express=require('express');
const {Pool}=require('pg');
const routes=require('../customer-routes.cjs');
const {evaluateVehicleAlerts}=require('../lib/alert-store.cjs');
const {recordFreshGps,scanSignalAlerts}=require('../lib/signal-monitor.cjs');
if(process.env.PGDATABASE!=='gps_alerts_test'||process.env.GPS_DISPOSABLE_DB!=='yes')throw Error('Disposable test DB required');
const root=new Pool();
const customer=new Pool({options:'-c role=gps_customer'});
const receiver=new Pool({options:'-c role=gps_receiver'});
let server;
async function main(){
 for(const filename of ['restore-base.sql','customer-accounts.sql','position-telemetry.sql','vehicle-alerts.sql','vehicle-alerts.sql','signal-alerts.sql','signal-alerts.sql','maintenance.sql','maintenance.sql']){
   await root.query(fs.readFileSync(path.join(__dirname,'../sql',filename),'utf8'));
 }
 await root.query(`
   CREATE ROLE gps_customer NOLOGIN;
   CREATE ROLE gps_receiver NOLOGIN;
   GRANT USAGE ON SCHEMA public TO gps_customer,gps_receiver;
   GRANT SELECT ON customer_sessions,customer_accounts,customer_vehicle_access,positions TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON vehicle_maintenance TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE vehicle_maintenance_id_seq TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON vehicle_alert_rules TO gps_customer;
   GRANT SELECT ON vehicle_alert_events TO gps_customer;
   GRANT UPDATE(read_at) ON vehicle_alert_events TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE vehicle_alert_rules_id_seq TO gps_customer;
   GRANT SELECT(id,active) ON customer_accounts TO gps_receiver;
   GRANT SELECT ON devices TO gps_receiver;
   GRANT UPDATE(last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON devices TO gps_receiver;
   GRANT SELECT ON vehicle_alert_rules TO gps_receiver;
   GRANT UPDATE(state) ON vehicle_alert_rules TO gps_receiver;
   GRANT INSERT ON vehicle_alert_events TO gps_receiver;
   GRANT SELECT(rule_id,kind,recorded_at) ON vehicle_alert_events TO gps_receiver;
   GRANT USAGE,SELECT ON SEQUENCE vehicle_alert_events_id_seq TO gps_receiver;
 `);
 const {rows:accounts}=await root.query("INSERT INTO customer_accounts(email,password_hash) VALUES('one@example.test','unused'),('two@example.test','unused') RETURNING id");
 const {rows:vehicles}=await root.query("INSERT INTO vehicles(name) VALUES('Fixture one'),('Fixture two') RETURNING id");
 const tokens=accounts.map(()=>crypto.randomBytes(32).toString('hex'));
 for(let i=0;i<2;i++){
  await root.query('INSERT INTO customer_vehicle_access(customer_id,vehicle_id) VALUES($1,$2)',[accounts[i].id,vehicles[i].id]);
  await root.query("INSERT INTO customer_sessions(customer_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[accounts[i].id,crypto.createHash('sha256').update(tokens[i]).digest('hex')]);
 }
 const app=express();app.use('/api/customer',routes(customer));
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const url='http://127.0.0.1:'+server.address().port+'/api/customer';
 async function request(endpoint,index=0,method='GET',body){
  const result=await fetch(url+endpoint,{method,headers:{...(index===null?{}:{Authorization:'Bearer '+tokens[index]}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:result.status,body:result.status===204?null:await result.json()};
 }
 const rule={vehicleId:Number(vehicles[0].id),name:'Límite',kind:'speed',limitKmh:80,enabled:true};
 assert.equal((await request('/alert-rules',null)).status,401);
 assert.equal((await request('/alert-rules',1,'POST',rule)).status,403);
 const created=await request('/alert-rules',0,'POST',rule);assert.equal(created.status,201);
 const rid=created.body.id;
 assert.equal((await request('/alert-rules',0)).body.rules.length,1);
 assert.equal((await request('/alert-rules',1)).body.rules.length,0);
 assert.equal((await request('/alert-rules/'+rid,1,'PUT',rule)).status,404);
 assert.equal((await request('/alert-rules/'+rid,1,'DELETE')).status,404);
 assert.equal((await request('/alert-rules',0,'POST',rule)).status,409);
 // Use synthetic, tightly ordered timestamps after rule creation.
 const start=Date.now()+100;
 async function feed(i,speedKmh){
  const client=await receiver.connect();
  try{await client.query('BEGIN');await evaluateVehicleAlerts(client,vehicles[0].id,{recordedAt:new Date(start+i*1000),speedKmh},start+i*1000);await client.query('COMMIT');}
  catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }
 for(const [i,s] of [[1,50],[2,50],[3,95],[4,90],[4,90],[5,91]])await feed(i,s);
 let alerts=await request('/alerts');assert.equal(alerts.status,200);assert.equal(alerts.body.alerts.length,1);
 const aid=alerts.body.alerts[0].id;
 assert.equal(alerts.body.alerts[0].kind,'speed_exceeded');
 assert.equal((await request('/alerts',1)).body.alerts.length,0);
 assert.equal((await request('/alerts/'+aid+'/read',1,'POST')).status,404);
 assert.equal((await request('/alerts/'+aid+'/read',0,'POST')).status,204);
 assert.ok((await request('/alerts')).body.alerts[0].readAt);
 assert.equal((await request('/alert-rules/'+rid,0,'PUT',{...rule,enabled:false})).status,200);
 await feed(6,50);await feed(7,50);await feed(8,90);await feed(9,90);
 assert.equal((await request('/alerts')).body.alerts.length,1);
 const signal={vehicleId:Number(vehicles[0].id),name:'Sin reportes',kind:'signal',silenceMinutes:5,enabled:true};
 assert.equal((await request('/alert-rules',1,'POST',signal)).status,403);
 const sig=await request('/alert-rules',0,'POST',signal);
 assert.equal(sig.status,201);assert.equal(sig.body.silenceMinutes,5);
 const d=await root.query("INSERT INTO devices(vehicle_id,imei) VALUES($1,'000000000000001') RETURNING id",[vehicles[0].id]);
 const device=d.rows[0].id;
 const now=Date.now()+1000;
 assert.equal(await scanSignalAlerts(receiver,now+600000),0);
 assert.equal(await recordFreshGps(receiver,device,{valid:true,recordedAt:new Date(now)},now),true);
 assert.equal(await recordFreshGps(receiver,device,{valid:true,recordedAt:new Date(now)},now+1000),false);
 assert.equal(await scanSignalAlerts(receiver,now+1000),0);
 assert.equal(await scanSignalAlerts(receiver,now+300000),1);
 assert.equal(await scanSignalAlerts(receiver,now+330000),0);
 assert.equal((await request('/alerts',1)).body.alerts.length,0);
 assert.equal((await request('/alerts')).body.alerts[0].kind,'gps_report_missing');
 const resumed=now+340000;
 assert.equal(await recordFreshGps(receiver,device,{valid:true,recordedAt:new Date(resumed)},resumed),true);
 assert.equal(await scanSignalAlerts(receiver,resumed),1);
 assert.equal((await request('/alerts')).body.alerts[0].kind,'gps_report_restored');
 assert.equal((await request('/alerts',1)).body.alerts.length,0);
 const service={vehicleId:Number(vehicles[0].id),name:'Aceite',dueDate:'2027-01-01',dueOdometerKm:10000,currentOdometerKm:9700};
 assert.equal((await request('/maintenance',1,'POST',service)).status,403);
 const maintenance=await request('/maintenance',0,'POST',service);
 assert.equal(maintenance.status,201);const mid=maintenance.body.id;
 assert.equal((await request('/maintenance',1)).body.items.length,0);
 assert.equal((await request('/maintenance/'+mid+'/complete',1,'POST')).status,404);
 assert.equal((await request('/maintenance/'+mid+'/complete',0,'POST')).body.status,'completed');
 await root.query("INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at,speed_kmh) VALUES($1,0,0,'2026-12-16T00:00:00Z',10),($1,0.001,0,'2026-12-16T00:00:30Z',15)",[vehicles[0].id]);
 const query='/trip-summary?vehicleId='+vehicles[0].id+'&from=2026-12-16T00:00:00Z&to=2026-12-17T00:00:00Z';
 assert.equal((await request(query,1)).status,404);
 const summary=await request(query);assert.equal(summary.status,200);assert.equal(summary.body.distanceKm,0.11);assert.equal(summary.body.notOdometer,true);
 await root.query('DELETE FROM customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[accounts[0].id,vehicles[0].id]);
 assert.equal((await request('/alert-rules')).body.rules.length,0);
 assert.equal((await request('/maintenance')).body.items.length,0);
 assert.equal((await request('/alerts')).body.alerts.length,0);
 // Ensure the receiver cannot access password hash.
 await assert.rejects(receiver.query('SELECT password_hash FROM customer_accounts'),e=>e.code==='42501');
 console.log('REAL_POSTGRES_ALERTS_ISOLATION_OK');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
 if(server)await new Promise(resolve=>server.close(resolve));
 await Promise.all([root.end(),customer.end(),receiver.end()]);
});
