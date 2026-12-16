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
 for(const filename of ['restore-base.sql','customer-accounts.sql','position-telemetry.sql','vehicle-alerts.sql','vehicle-alerts.sql','signal-alerts.sql','signal-alerts.sql','maintenance.sql','maintenance.sql','commercial.sql','commercial.sql']){
   await root.query(fs.readFileSync(path.join(__dirname,'../sql',filename),'utf8'));
 }
 await root.query(`
   CREATE ROLE gps_customer NOLOGIN;
   CREATE ROLE gps_receiver NOLOGIN;
   GRANT USAGE ON SCHEMA public TO gps_customer,gps_receiver;
   GRANT SELECT ON customer_sessions,customer_accounts,customer_vehicle_access,positions,vehicles TO gps_customer;
   GRANT INSERT(email,password_hash) ON customer_accounts TO gps_customer;
   GRANT UPDATE(active,password_hash) ON customer_accounts TO gps_customer;
   GRANT INSERT ON customer_sessions TO gps_customer;
   GRANT UPDATE(revoked_at) ON customer_sessions TO gps_customer;
   GRANT SELECT,INSERT,UPDATE ON customer_setup_tokens TO gps_customer;
   GRANT SELECT,INSERT ON admin_audit TO gps_customer;
   GRANT INSERT(name) ON vehicles TO gps_customer;
   GRANT INSERT,DELETE ON customer_vehicle_access TO gps_customer;
   GRANT SELECT(id,vehicle_id,imei,active) ON devices TO gps_customer;
   GRANT INSERT(vehicle_id,imei,active) ON devices TO gps_customer;
   GRANT UPDATE(active,last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON devices TO gps_customer;
   GRANT SELECT,INSERT,DELETE ON customer_fleets,fleet_vehicles TO gps_customer;
   GRANT SELECT,INSERT,UPDATE ON customer_service_plans TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE customer_accounts_id_seq,customer_sessions_id_seq,vehicles_id_seq,devices_id_seq,admin_audit_id_seq,customer_fleets_id_seq TO gps_customer;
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
 const owner=(await root.query("INSERT INTO customer_accounts(email,password_hash,role) VALUES('admin@example.test','unused','admin') RETURNING id")).rows[0].id;
 const ownerToken=crypto.randomBytes(32).toString('hex');tokens.push(ownerToken);
 await root.query("INSERT INTO customer_sessions(customer_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[owner,crypto.createHash('sha256').update(ownerToken).digest('hex')]);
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
 async function feed(i,speedKmh,io={}){
  const client=await receiver.connect();
  try{await client.query('BEGIN');await evaluateVehicleAlerts(client,vehicles[0].id,{recordedAt:new Date(start+i*1000),speedKmh,...io},start+i*1000);await client.query('COMMIT');}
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
 const ignition={vehicleId:Number(vehicles[0].id),name:'Ignición',kind:'ignition',enabled:true};
 assert.equal((await request('/alert-rules',1,'POST',ignition)).status,403);
 assert.equal((await request('/alert-rules',0,'POST',ignition)).status,201);
 for(const [i,on] of [[10,false],[11,false],[12,true],[13,true],[13,true]])await feed(i,0,{ignitionOn:on});
 assert.equal((await request('/alerts')).body.alerts.filter(a=>a.kind==='ignition_on').length,1);
 assert.equal((await request('/alerts',1)).body.alerts.length,0);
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
 // Commercial management, activation and recovery against real PostgreSQL roles.
 assert.equal((await request('/admin/customers',0,'POST',{email:'new@example.test'})).status,403);
 const added=await request('/admin/customers',2,'POST',{email:'new@example.test'});
 assert.equal(added.status,201);const cid=added.body.customerId,code=added.body.setupCode;
 const pass='Fixture-password-2026';
 assert.equal((await request('/setup-password',null,'POST',{code,password:pass})).status,204);
 assert.equal((await request('/setup-password',null,'POST',{code,password:pass})).status,400);
 const login=await request('/login',null,'POST',{email:'new@example.test',password:pass});
 assert.equal(login.status,200);tokens.push(login.body.token);
 const vnew=await request('/admin/vehicles',2,'POST',{name:'New fixture'});assert.equal(vnew.status,201);const vid=vnew.body.vehicleId;
 assert.equal((await request('/admin/customers/'+cid+'/vehicles/'+vid,2,'PUT')).status,200);
 const fleet=await request('/admin/customers/'+cid+'/fleets',2,'POST',{name:'Flota ficticia'});assert.equal(fleet.status,201);
 assert.equal((await request('/admin/customers/'+cid+'/fleets/'+fleet.body.fleetId+'/vehicles/'+vid,2,'PUT')).status,200);
 assert.deepEqual((await request('/fleets',3)).body.fleets[0].vehicleIds,[vid]);
 assert.deepEqual((await request('/fleets',1)).body.fleets,[]);
 assert.equal((await request('/admin/customers/'+cid+'/service-plan',2,'PUT',{name:'Base',status:'pending',monthlyCents:1500,renewalDate:'2027-01-01'})).status,200);
 assert.equal((await request('/service-plan',3)).body.plan.monthlyCents,1500);
 assert.equal((await request('/service-plan',1)).body.plan,null);
 const deviceAdded=await request('/admin/devices',2,'POST',{vehicleId:vid,imei:'000000000000002'});
 assert.equal(deviceAdded.status,201);assert.equal(deviceAdded.body.active,false);
 assert.equal((await request('/admin/devices',0)).status,403);
 assert.equal((await request('/admin/devices',2)).body.devices.find(d=>d.id===deviceAdded.body.deviceId).last4,'0002');
 assert.equal((await request('/admin/customers/'+owner+'/status',2,'PUT',{active:false})).status,404);
 const reset=await request('/admin/customers/'+cid+'/reset-code',2,'POST');assert.equal(reset.status,200);
 assert.equal((await request('/setup-password',null,'POST',{code:reset.body.setupCode,password:'New-fixture-pass-2026'})).status,204);
 assert.equal((await request('/fleets',3)).status,401);
 assert.equal((await request('/login',null,'POST',{email:'new@example.test',password:pass})).status,401);
 const login2=await request('/login',null,'POST',{email:'new@example.test',password:'New-fixture-pass-2026'});assert.equal(login2.status,200);tokens.push(login2.body.token);
 assert.equal((await request('/admin/customers/'+cid+'/vehicles/'+vid,2,'DELETE')).status,200);
 assert.deepEqual((await request('/fleets',4)).body.fleets[0].vehicleIds,[]);
 assert.equal((await request('/admin/customers/'+cid+'/status',2,'PUT',{active:false})).status,200);
 assert.equal((await request('/service-plan',4)).status,401);
 assert.ok((await request('/admin/audit',2)).body.events.length>=8);
 // Ensure the receiver cannot access password hash.
 await assert.rejects(receiver.query('SELECT password_hash FROM customer_accounts'),e=>e.code==='42501');
 console.log('REAL_POSTGRES_ALERTS_ISOLATION_OK');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
 if(server)await new Promise(resolve=>server.close(resolve));
 await Promise.all([root.end(),customer.end(),receiver.end()]);
});
