'use strict';
// Run only against a disposable test database, never against the server.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const express=require('express');
const {Pool}=require('pg');
const routes=require('../customer-routes.cjs');
const {generateDueReports}=require('../vehicle-service-routes.cjs');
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
   GRANT SELECT,INSERT,UPDATE,DELETE ON customer_mfa TO gps_customer;
   GRANT INSERT ON customer_sessions TO gps_customer;
   GRANT UPDATE(revoked_at) ON customer_sessions TO gps_customer;
   GRANT SELECT,INSERT,UPDATE ON customer_setup_tokens TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON public.push_registrations,public.push_deliveries TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE public.push_registrations_id_seq TO gps_customer;
   GRANT SELECT,INSERT ON admin_audit TO gps_customer;
   GRANT INSERT(name) ON vehicles TO gps_customer;
   GRANT INSERT,DELETE ON customer_vehicle_access TO gps_customer;
   GRANT UPDATE(display_name,map_icon) ON customer_vehicle_access TO gps_customer;
   GRANT SELECT,INSERT,DELETE ON public.vehicle_location_shares TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE public.vehicle_location_shares_id_seq TO gps_customer;
   GRANT SELECT(id,vehicle_id,imei,active,last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON devices TO gps_customer;
   GRANT INSERT(vehicle_id,imei,active) ON devices TO gps_customer;
   GRANT UPDATE(active,last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON devices TO gps_customer;
   GRANT SELECT,INSERT,DELETE ON customer_fleets,fleet_vehicles TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON public.fleet_members TO gps_customer;
   GRANT SELECT,INSERT,UPDATE ON public.paid_plan_accounts,public.paid_plan_orders TO gps_customer;
   GRANT SELECT,INSERT,UPDATE ON public.stripe_test_checkout,public.stripe_test_events,public.stripe_test_invoices TO gps_customer;
   GRANT SELECT,INSERT,UPDATE ON customer_service_plans TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE customer_accounts_id_seq,customer_sessions_id_seq,vehicles_id_seq,devices_id_seq,admin_audit_id_seq,customer_fleets_id_seq TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON vehicle_maintenance TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE vehicle_maintenance_id_seq TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON vehicle_driver_assignments,vehicle_report_subscriptions,vehicle_scheduled_reports,customer_support_tickets TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE vehicle_driver_assignments_id_seq,vehicle_report_subscriptions_id_seq,vehicle_scheduled_reports_id_seq,customer_support_tickets_id_seq TO gps_customer;
   GRANT SELECT,INSERT ON customer_referral_codes,customer_referrals TO gps_customer;
   GRANT SELECT,INSERT,UPDATE,DELETE ON vehicle_alert_rules TO gps_customer;
   GRANT SELECT ON vehicle_alert_events TO gps_customer;
   GRANT UPDATE(read_at) ON vehicle_alert_events TO gps_customer;
   GRANT USAGE,SELECT ON SEQUENCE vehicle_alert_rules_id_seq TO gps_customer;
   GRANT SELECT(id,active) ON customer_accounts TO gps_receiver;
   GRANT SELECT ON devices TO gps_receiver;
   GRANT UPDATE(last_fresh_fix_at,last_fresh_report_at,last_fresh_vehicle_id) ON devices TO gps_receiver;
   GRANT SELECT ON vehicle_alert_rules TO gps_receiver;
   GRANT SELECT(customer_id,managed_access) ON public.paid_plan_accounts TO gps_receiver;
   GRANT SELECT(customer_id,plan_id,status,verified_at,renewal_at) ON public.paid_plan_orders TO gps_receiver;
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
 const outbox=[];const app=express();app.use('/api/customer',routes(customer,{signupEnabled:true,recoveryMailer:async message=>{outbox.push(message);},pushEnabled:true,billingProvider:{
  secret:'whsec_fixture',
  create:async({attempt,amount})=>({livemode:false,id:'cs_test_'+attempt,url:'https://checkout.stripe.com/c/pay/cs_test_'+attempt,amount_total:amount}),
  cancel:async id=>({livemode:false,id,status:'canceled'})
 }}));
 server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const url='http://127.0.0.1:'+server.address().port+'/api/customer';
 async function request(endpoint,index=0,method='GET',body){
  const result=await fetch(url+endpoint,{method,headers:{...(index===null?{}:{Authorization:'Bearer '+tokens[index]}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:result.status,body:result.status===204?null:await result.json()};
 }
 const prefPath='/vehicles/'+vehicles[0].id+'/preferences';
 assert.equal((await request(prefPath,null,'PUT',{name:'Privado',icon:'truck'})).status,401);
 assert.equal((await request(prefPath,1,'PUT',{name:'Privado',icon:'truck'})).status,404);
 assert.equal((await request(prefPath,2,'PUT',{name:'Privado',icon:'truck'})).status,404);
 assert.equal((await request(prefPath,0,'PUT',{name:'Privado',icon:'bad'})).status,400);
 assert.equal((await request(prefPath,0,'PUT',{name:'Mi camión',icon:'truck'})).status,204);
 assert.equal((await request('/vehicles',0)).body.vehicles[0].name,'Mi camión');
 assert.equal((await request('/vehicles',0)).body.vehicles[0].icon,'truck');
 await root.query('INSERT INTO customer_vehicle_access(customer_id,vehicle_id) VALUES($1,$2)',[accounts[1].id,vehicles[0].id]);
 assert.equal((await request('/vehicles',1)).body.vehicles.find(v=>v.id===Number(vehicles[0].id)).name,'Fixture one');
 assert.equal((await request(prefPath,1,'PUT',{name:'Otro nombre',icon:'car'})).status,204);
 assert.equal((await request('/vehicles',0)).body.vehicles[0].name,'Mi camión');
 await root.query('DELETE FROM customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[accounts[1].id,vehicles[0].id]);
 assert.equal((await request(prefPath,1,'PUT',{name:null,icon:'default'})).status,404);
 assert.equal((await request(prefPath,0,'PUT',{name:null,icon:'default'})).status,204);
 assert.equal((await request('/vehicles',0)).body.vehicles[0].name,'Fixture one');
 // Shared location: exact latest point only, token digest at rest, consent, limits and cancellation.
 const vehicleId=Number(vehicles[0].id);
 const payload={vehicleId,minutes:15,consent:true};
 assert.equal((await request('/location-shares',null,'POST',payload)).status,401);
 assert.equal((await request('/location-shares',1,'POST',payload)).status,404);
 assert.equal((await request('/location-shares',0,'POST',{...payload,consent:false})).status,400);
 assert.equal((await request('/location-shares',0,'POST',{...payload,minutes:999})).status,400);
 const sharePage=await fetch(url+'/share');
 assert.equal(sharePage.status,200);assert.match(sharePage.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.match(await sharePage.text(),/location.hash/);
 const shared=await request('/location-shares',0,'POST',payload);assert.equal(shared.status,201);
 assert.match(shared.body.token,/^[a-f0-9]{64}$/);
 const storedShare=(await root.query('SELECT token_hash FROM vehicle_location_shares WHERE id=$1',[shared.body.id])).rows[0];
 assert.equal(storedShare.token_hash,crypto.createHash('sha256').update(shared.body.token).digest('hex'));
 assert.equal((await request('/location-shares',1)).body.shares.length,0);
 assert.equal((await request('/location-shares',0)).body.shares[0].token,undefined);
 assert.equal((await request('/share/lookup',null,'POST',{token:'a'.repeat(64)})).status,404);
 const lookup=()=>request('/share/lookup',null,'POST',{token:shared.body.token});
 assert.equal((await lookup()).body.position,null);
 const point=(await root.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at) VALUES($1,1.25,-2.5,now()) RETURNING id',[vehicleId])).rows[0].id;
 const data=(await lookup()).body;
 assert.deepEqual(Object.keys(data).sort(),['expiresAt','position']);
 assert.equal(data.position.latitude,1.25);assert.equal(data.position.longitude,-2.5);
 await root.query('DELETE FROM positions WHERE id=$1',[point]);
 assert.equal((await request('/location-shares/'+shared.body.id,1,'DELETE')).status,404);
 assert.equal((await request('/location-shares/'+shared.body.id,0,'DELETE')).status,204);
 assert.equal((await lookup()).status,404);
 const exp=await request('/location-shares',0,'POST',payload);
 await root.query("UPDATE vehicle_location_shares SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1",[exp.body.id]);
 assert.equal((await request('/share/lookup',null,'POST',{token:exp.body.token})).status,404);
 const openShares=[];
 for(let j=0;j<5;j++){const sh=await request('/location-shares',0,'POST',payload);assert.equal(sh.status,201);openShares.push(sh.body);}
 assert.equal((await request('/location-shares',0,'POST',payload)).status,409);
 for(const sh of openShares)assert.equal((await request('/location-shares/'+sh.id,0,'DELETE')).status,204);
 const revokedShare=await request('/location-shares',0,'POST',payload);
 assert.equal(revokedShare.status,201);
 const rule={vehicleId:Number(vehicles[0].id),name:'Límite',kind:'speed',limitKmh:80,enabled:true};
 assert.equal((await request('/alert-rules',null)).status,401);
 assert.equal((await request('/alert-rules',1,'POST',rule)).status,403);
 const created=await request('/alert-rules',0,'POST',rule);assert.equal(created.status,201);
 const rid=created.body.id;
 assert.equal((await request('/alert-rules',0)).body.rules.length,1);
 const registration={fid:'c'.repeat(22),binding:'a'.repeat(32),consent:true};
 assert.equal((await request('/push-settings',null,'PUT',registration)).status,401);
 assert.equal((await request('/push-settings',0,'PUT',{...registration,consent:false})).status,400);
 assert.equal((await request('/push-settings',0,'PUT',registration)).status,204);
 assert.equal((await request('/push-settings',0)).body.registered,true);
 assert.equal((await request('/push-settings',1)).body.registered,false);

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
 const {dispatchPush}=require('../push-routes.cjs');const pushed=[];
 assert.equal(await dispatchPush(customer,async(fid,binding)=>{pushed.push({fid,binding});return 'sent';}),1);
 assert.deepEqual(pushed,[{fid:registration.fid,binding:registration.binding}]);
 assert.equal(await dispatchPush(customer,async()=>{throw Error('duplicate');}),0);
 assert.equal((await request('/push-settings/mute',0,'PUT',{minutes:60})).status,204);
 assert.ok((await request('/push-settings',0)).body.muteUntil);
 assert.equal((await request('/push-settings',0,'DELETE')).status,204);
 assert.equal((await request('/push-settings',0)).body.registered,false);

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
 const voltage={vehicleId:Number(vehicles[0].id),name:'Alimentación de prueba',kind:'external_power',voltageLimitMv:2000,enabled:true};
 assert.equal((await request('/alert-rules',1,'POST',voltage)).status,403);
 const volt=await request('/alert-rules',0,'POST',voltage);assert.equal(volt.status,201);assert.equal(volt.body.voltageLimitMv,2000);
 for(const [i,mv] of [[14,12000],[15,12000],[16,0],[17,0],[17,0],[18,2300],[19,2300]])await feed(i,0,{externalMv:mv});
 const voltEvents=(await request('/alerts')).body.alerts;
 assert.equal(voltEvents.filter(a=>a.kind==='external_voltage_low').length,1);
 assert.equal(voltEvents.filter(a=>a.kind==='external_voltage_restored').length,1);
 assert.equal((await request('/alerts',1)).body.alerts.length,0);
 assert.equal((await request('/alert-rules/'+volt.body.id,0,'PUT',{...voltage,voltageLimitMv:2500})).body.voltageLimitMv,2500);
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
 // New conditional geofence contract; older clients may edit without clearing a schedule.
 const vehicle=Number(vehicles[0].id);
 const zone={vehicleId:vehicle,name:'Horario fixture',kind:'geofence',enabled:true,latitude:0,longitude:0,radiusMeters:300,
  schedule:{timeZone:'America/Guayaquil',days:[1,2,3],startMinute:480,endMinute:1080}};
 const zoneCreated=await request('/alert-rules',0,'POST',zone);
 assert.equal(zoneCreated.status,201);assert.deepEqual(zoneCreated.body.schedule,zone.schedule);
 const zonePath='/alert-rules/'+zoneCreated.body.id;
 const {schedule,...legacyZone}=zone;
 assert.deepEqual((await request(zonePath,0,'PUT',{...legacyZone,name:'Horario editado'})).body.schedule,zone.schedule);
 assert.equal((await request(zonePath,1,'PUT',zone)).status,404);
 assert.equal((await request(zonePath,0,'PUT',{...zone,schedule:null})).body.schedule,null);
 assert.equal((await request('/alert-rules')).body.scheduledGeofences,true);
 assert.equal((await request('/alert-rules',0,'POST',{...zone,schedule:{...zone.schedule,days:[9]}})).status,400);
 assert.equal((await request(zonePath,0,'DELETE')).status,204);
 // Driver assignments never cross customer access boundaries.
 const drivers='/driver-assignments?vehicleId='+vehicle;
 assert.equal((await request(drivers,1)).status,404);
 assert.equal((await request('/driver-assignments',1,'POST',{vehicleId:vehicle,driverAlias:'Other'})).status,404);
 const first=await request('/driver-assignments',0,'POST',{vehicleId:vehicle,driverAlias:'A'});
 assert.equal(first.status,200);assert.equal(first.body.assignment.driverAlias,'A');
 const second=await request('/driver-assignments',0,'POST',{vehicleId:vehicle,driverAlias:'B'});
 assert.equal(second.status,200);
 const assignments=(await request(drivers)).body.assignments;
 assert.equal(assignments.length,2);assert.equal(assignments[0].driverAlias,'B');assert.equal(assignments[0].endedAt,null);assert.ok(assignments[1].endedAt);
 assert.equal((await request('/driver-assignments/'+assignments[1].id,1,'DELETE')).status,404);
 assert.equal((await request('/driver-assignments',0,'POST',{vehicleId:vehicle,driverAlias:null})).status,200);
 // Report subscription, generation, deduplication and private inbox.
 assert.equal((await request('/report-subscriptions',1,'POST',{vehicleId:vehicle,frequency:'weekly'})).status,404);
 const subscribed=await request('/report-subscriptions',0,'POST',{vehicleId:vehicle,frequency:'weekly'});
 assert.equal(subscribed.status,201);
 const dueTime=new Date('2026-12-21T00:00:00Z');
 await root.query('UPDATE vehicle_report_subscriptions SET next_due=$2 WHERE id=$1',[subscribed.body.id,dueTime]);
 assert.equal(await generateDueReports(customer,new Date('2026-12-21T00:05:00Z')),1);
 assert.equal(await generateDueReports(customer,new Date('2026-12-21T00:06:00Z')),0);
 assert.equal((await request('/scheduled-reports')).body.reports.length,1);
 assert.equal((await request('/scheduled-reports',1)).body.reports.length,0);
 assert.equal((await request('/report-subscriptions/'+subscribed.body.id,1,'DELETE')).status,404);
 // Support requests are private; only admin may answer.
 const ticket=await request('/support/tickets',0,'POST',{subject:'Prueba',message:'Consulta de prueba'});
 assert.equal(ticket.status,201);
 assert.equal((await request('/support/tickets',1)).body.tickets.length,0);
 assert.equal((await request('/support/tickets',2)).body.canRespond,true);
 assert.equal((await request('/support/tickets/'+ticket.body.id+'/reply',1,'POST',{reply:'No'})).status,403);
 assert.equal((await request('/support/tickets/'+ticket.body.id+'/reply',2,'POST',{reply:'Respuesta'})).status,204);
 assert.equal((await request('/support/tickets')).body.tickets[0].reply,'Respuesta');
 assert.equal((await request('/support/tickets/'+ticket.body.id+'/close',1,'POST')).status,404);
 assert.equal((await request('/support/tickets/'+ticket.body.id+'/close',0,'POST')).status,204);
 assert.equal((await request('/support/tickets/'+ticket.body.id,0,'DELETE')).status,204);
 // Referral identifiers never expose referred customer details or create rewards.
 const referral=await request('/referrals/code',0,'POST');
 assert.match(referral.body.code,/^[A-F0-9]{18}$/);
 assert.equal((await request('/referrals/claim',0,'POST',{code:referral.body.code})).status,409);
 assert.equal((await request('/referrals/claim',1,'POST',{code:referral.body.code})).status,201);
 assert.equal((await request('/referrals/claim',1,'POST',{code:referral.body.code})).status,409);
 assert.equal((await request('/referrals')).body.referredCount,1);
 // The public portal only serves the static login shell and scoped script.
 const portal=await fetch(url+'/portal');
 assert.equal(portal.status,200);assert.match(portal.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.match(await portal.text(),/Accede a tus vehículos/);
 assert.equal((await fetch(url+'/portal.js')).status,200);
 assert.equal((await fetch(url+'/portal-icon.png')).status,200);
 assert.equal((await (await fetch(url+'/portal.webmanifest')).json()).display,'standalone');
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
 assert.equal((await request('/share/lookup',null,'POST',{token:revokedShare.body.token})).status,404);
 assert.equal((await request('/maintenance')).body.items.length,0);
 assert.equal((await request(drivers)).status,404);
 assert.equal((await request('/scheduled-reports')).body.reports.length,0);
 assert.equal((await request('/alerts')).body.alerts.length,0);
 // Commercial management, activation and recovery against real PostgreSQL roles.
 assert.equal((await request('/admin/customers',0,'POST',{email:'new@example.test'})).status,403);
 const added=await request('/admin/customers',2,'POST',{email:'new@example.test'});
 assert.equal(added.status,201);const cid=added.body.customerId,code=added.body.setupCode;
 const pass='Fixture-password-2026';
 assert.equal((await request('/setup-password',null,'POST',{code,password:pass})).status,204);
 assert.equal((await request('/setup-password',null,'POST',{code,password:pass})).status,400);
 // Anonymous requests have identical acceptance responses, never return the code.
 const unknown=await request('/recover-password',null,'POST',{email:'unknown@example.test'});
 const known=await request('/recover-password',null,'POST',{email:'new@example.test'});
 assert.equal(known.status,202);assert.deepEqual(known.body,unknown.body);assert.equal(known.body.code,undefined);
 for(let i=0;i<100&&outbox.length<1;i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(outbox.length,1);assert.equal(outbox[0].to,'new@example.test');assert.match(outbox[0].code,/^[a-f0-9]{64}$/);
 const record=await root.query("SELECT token_hash,purpose FROM customer_setup_tokens WHERE customer_id=$1 AND purpose='email_recovery'",[cid]);
 assert.equal(record.rows[0].token_hash,crypto.createHash('sha256').update(outbox[0].code).digest('hex'));
 assert.equal((await request('/recover-password',null,'POST',{email:'new@example.test'})).status,202);
 assert.equal((await request('/setup-password',null,'POST',{code:outbox[0].code,password:pass})).status,204);
 assert.equal((await request('/setup-password',null,'POST',{code:outbox[0].code,password:pass})).status,400);
 const {issueRecovery}=require('../recovery-routes.cjs');
 await assert.rejects(()=>issueRecovery(customer,'one@example.test',async()=>{throw Error('fake provider failure');}),/Recovery delivery failed/);
 assert.equal((await root.query("SELECT consumed_at IS NOT NULL AS used FROM customer_setup_tokens WHERE customer_id=$1 AND purpose='email_recovery'",[accounts[0].id])).rows[0].used,true);

 const login=await request('/login',null,'POST',{email:'new@example.test',password:pass});
 assert.equal(login.status,200);tokens.push(login.body.token);
 const vnew=await request('/admin/vehicles',2,'POST',{name:'New fixture'});assert.equal(vnew.status,201);const vid=vnew.body.vehicleId;
 assert.equal((await request('/admin/customers/'+cid+'/vehicles/'+vid,2,'PUT')).status,200);
 const fleet=await request('/admin/customers/'+cid+'/fleets',2,'POST',{name:'Flota ficticia'});assert.equal(fleet.status,201);
 assert.equal((await request('/admin/customers/'+cid+'/fleets/'+fleet.body.fleetId+'/vehicles/'+vid,2,'PUT')).status,200);
 assert.deepEqual((await request('/fleets',3)).body.fleets[0].vehicleIds,[vid]);
 const fleetPath='/fleet-access/'+fleet.body.fleetId;
 assert.equal((await request(fleetPath+'/positions',1)).status,404);
 assert.equal((await request(fleetPath+'/members',0,'PUT',{email:'two@example.test',role:'viewer',consent:true})).status,404);
 assert.equal((await request(fleetPath+'/members',3,'PUT',{email:'one@example.test',role:'manager',consent:true})).status,204);
 assert.equal((await request('/fleet-access',0)).body.fleets[0].role,'manager');
 assert.equal((await request(fleetPath+'/positions',0)).body.vehicles[0].id,vid);
 assert.equal((await request('/vehicles',0)).body.vehicles.some(v=>v.id===vid),false);
 assert.equal((await request(fleetPath+'/members',0,'PUT',{email:'two@example.test',role:'manager',consent:true})).status,403);
 assert.equal((await request(fleetPath+'/members',0,'PUT',{email:'two@example.test',role:'viewer',consent:true})).status,204);
 assert.equal((await request(fleetPath+'/positions',1)).body.vehicles[0].id,vid);
 assert.equal((await request(fleetPath+'/members',1)).status,404);
 assert.equal((await request(fleetPath+'/members/'+accounts[1].id,0,'DELETE')).status,204);
 assert.equal((await request(fleetPath+'/positions',1)).status,404);
 assert.equal((await request(fleetPath+'/members/'+accounts[0].id,3,'DELETE')).status,204);
 assert.equal((await request(fleetPath+'/positions',0)).status,404);

 assert.deepEqual((await request('/fleets',1)).body.fleets,[]);
 assert.equal((await request('/admin/customers/'+cid+'/service-plan',2,'PUT',{name:'Base',status:'pending',monthlyCents:1500,renewalDate:'2027-01-01'})).status,200);
 assert.equal((await request('/service-plan',3)).body.plan.monthlyCents,1500);
 assert.equal((await request('/service-plan',1)).body.plan,null);
 const billReq={consent:true,testOnly:true,expectedMonthlyCents:1500};
 assert.equal((await request('/billing/checkout',null,'POST',billReq)).status,401);
 assert.equal((await request('/billing/checkout',3,'POST',{...billReq,testOnly:false})).status,400);
 assert.equal((await request('/billing/checkout',3,'POST',{...billReq,expectedMonthlyCents:1})).status,409);
 const bill=await request('/billing/checkout',3,'POST',billReq);assert.equal(bill.status,200);assert.equal(bill.body.testOnly,true);
 const checkout=(await root.query('SELECT * FROM stripe_test_checkout WHERE customer_id=$1',[cid])).rows[0];
 assert.equal(checkout.amount_cents,1500);assert.equal((await request('/billing/checkout',3,'POST',billReq)).body.url,bill.body.url);
 assert.equal((await request('/billing/status',1)).body.subscription,null);
 async function webhook(event,valid=true){
   const raw=JSON.stringify(event),t=Math.floor(Date.now()/1000),signature=crypto.createHmac('sha256','whsec_fixture').update(t+'.'+raw).digest('hex');
   const response=await fetch(url+'/billing/webhook',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':'t='+t+',v1='+(valid?signature:'0'.repeat(64))},body:raw});
   return response.status;
 }
 const eventCreated=Math.floor(Date.now()/1000);
 const event={id:'evt_checkout_fixture',type:'checkout.session.completed',created:eventCreated,livemode:false,data:{object:{livemode:false,id:checkout.stripe_session,mode:'subscription',payment_status:'paid',subscription:'sub_fixture',metadata:{gps_attempt:checkout.attempt},amount_total:1500,currency:'usd'}}};
 assert.equal(await webhook(event,false),400);
 assert.equal(await webhook({...event,livemode:true}),400);
 assert.equal(await webhook(event),200);assert.equal(await webhook(event),200);
 assert.equal((await request('/billing/status',3)).body.subscription.status,'active');
 const invoice={id:'evt_invoice_fixture',type:'invoice.paid',created:eventCreated,livemode:false,data:{object:{livemode:false,id:'in_fixture',subscription:'sub_fixture',amount_paid:1500,currency:'usd'}}};
 assert.equal(await webhook(invoice),200);assert.equal(await webhook(invoice),200);
 assert.equal((await request('/billing/status',3)).body.invoices.length,1);
 assert.equal((await request('/billing/checkout',3,'POST',billReq)).status,409);
 assert.equal((await request('/billing/cancel',1,'POST',{consent:true,testOnly:true})).status,404);
 assert.equal((await request('/billing/cancel',3,'POST',{consent:true,testOnly:true})).status,204);
 assert.equal((await request('/billing/status',3)).body.subscription.status,'canceled');
 assert.equal((await request('/service-plan',3)).body.plan.status,'pending');
 // Webhook completion can reach us while the provider response is still in flight.
 const earlierAttempt=crypto.randomBytes(24).toString('hex');
 const earlierSession='cs_test_'+earlierAttempt;
 await root.query('INSERT INTO stripe_test_checkout(attempt,customer_id,amount_cents) VALUES($1,$2,1500)',[earlierAttempt,cid]);
 const early={...event,id:'evt_early_fixture',data:{object:{...event.data.object,id:earlierSession,subscription:'sub_early_fixture',metadata:{gps_attempt:earlierAttempt}}}};
 assert.equal(await webhook(early),200);
 assert.equal((await request('/billing/status',3)).body.subscription.status,'active');
 assert.equal(await webhook({id:'evt_delete_fixture',type:'customer.subscription.deleted',created:eventCreated+1,livemode:false,data:{object:{livemode:false,id:'sub_early_fixture',metadata:{gps_attempt:earlierAttempt}}}}),200);
 assert.equal(await webhook({...early,id:'evt_late_fixture'}),200);
 assert.equal((await request('/billing/status',3)).body.subscription.status,'canceled');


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
 // Four operations improvements: account isolation, speed summary, real route persistence and GPS diagnosis.
 const opVehicle=Number(vehicles[1].id);
 const control=await request('/operations/overview',1);assert.equal(control.status,200);
 assert.deepEqual(control.body.vehicles.map(v=>v.vehicleId),[opVehicle]);
 assert.equal(control.body.vehicles[0].gpsState,'not_registered');assert(!('imei' in control.body.vehicles[0]));
 assert.equal((await request('/operations/overview',null)).status,401);
 const driveUrl='/operations/driving?vehicleId='+opVehicle+'&days=1&limit=100';
 assert.equal((await request(driveUrl,0)).status,404);
 for(let i=0;i<6;i++)await root.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at,speed_kmh) VALUES($1,0,0,$2,$3)',[opVehicle,new Date(Date.now()-30000+i*2000),i<3?60:120]);
 const drive=(await request(driveUrl,1)).body;assert.equal(drive.speedSamples,6);assert.equal(drive.withinLimitPercent,50);
 const corridor={vehicleId:opVehicle,name:'Corridor fixture',kind:'route',enabled:true,routePoints:[{latitude:0,longitude:0},{latitude:0,longitude:.01}],routeWidthMeters:300};
 assert.equal((await request('/alert-rules',0,'POST',corridor)).status,403);
 const routeAdded=await request('/alert-rules',1,'POST',corridor);assert.equal(routeAdded.status,201);
 assert.equal((await request('/alert-rules/'+routeAdded.body.id,0,'PUT',corridor)).status,404);
 const routeNow=Date.now()+2000;
 const conn=await receiver.connect();
 try{
  await conn.query('BEGIN');
  for(let i=0;i<4;i++)await evaluateVehicleAlerts(conn,opVehicle,{latitude:.005,longitude:.005,recordedAt:new Date(routeNow+i*1000)},routeNow+i*1000);
  await conn.query('COMMIT');
 }catch(e){await conn.query('ROLLBACK');throw e;}finally{conn.release();}
 const routeEvents=(await request('/alerts',1)).body.alerts.filter(x=>x.kind==='route_deviation');
 assert.equal(routeEvents.length,1);
 assert.equal((await request('/alerts',0)).body.alerts.filter(x=>x.kind==='route_deviation').length,0);
 assert.equal((await request('/alert-rules/'+routeAdded.body.id,1,'PUT',{...corridor,enabled:false})).status,200);
 assert.equal((await request('/alert-rules/'+routeAdded.body.id,1,'DELETE')).status,204);
 // Commercial self-registration and paid entitlements. All payments are simulated by
 // explicitly setting fixture rows in the disposable database; no provider calls.
 const signupAddress='commercial-fixture@example.test', signupPassword='Commercial-fixture-password-2026';
 const mailCount=outbox.length;
 assert.equal((await request('/signup/status',null)).body.available,true);
 assert.equal((await request('/signup',null,'POST',{email:signupAddress})).status,400);
 const signupResult=await request('/signup',null,'POST',{email:signupAddress,consent:true});
 assert.equal(signupResult.status,202);assert.deepEqual(signupResult.body,{accepted:true});
 assert.deepEqual((await request('/signup',null,'POST',{email:'one@example.test',consent:true})).body,signupResult.body);
 for(let i=0;i<100&&outbox.length===mailCount;i++)await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(outbox.length,mailCount+1);assert.equal(outbox[mailCount].kind,'signup');
 assert.equal(outbox[mailCount].to,signupAddress);
 const managed=(await root.query('SELECT a.id,p.managed_access FROM customer_accounts a JOIN paid_plan_accounts p ON p.customer_id=a.id WHERE a.email=$1',[signupAddress])).rows[0];
 assert.equal(managed.managed_access,true);
 assert.equal((await root.query('SELECT count(*)::int AS n FROM paid_plan_accounts WHERE customer_id=$1',[accounts[0].id])).rows[0].n,0);
 assert.equal((await request('/login',null,'POST',{email:signupAddress,password:signupPassword})).status,401);
 assert.equal((await request('/setup-password',null,'POST',{code:outbox[mailCount].code,password:signupPassword})).status,204);
 assert.equal((await request('/setup-password',null,'POST',{code:outbox[mailCount].code,password:signupPassword})).status,400);
 const managedLogin=await request('/login',null,'POST',{email:signupAddress,password:signupPassword});
 assert.equal(managedLogin.status,200);const mi=tokens.length;tokens.push(managedLogin.body.token);
 const assignPath='/admin/customers/'+managed.id+'/vehicles/';
 assert.equal((await request('/entitlements',mi)).body.active,false);
 assert.equal((await request('/positions',mi)).status,403);
 assert.equal((await request(assignPath+vehicles[0].id,2,'PUT')).status,409);
 const orderId=crypto.randomBytes(24).toString('hex');
 await root.query("INSERT INTO paid_plan_orders(id,customer_id,plan_id,provider,amount_cents,vehicles,status,renewal_at) VALUES($1,$2,'ruta_esencial','stripe',799,1,'active',now()+interval '30 days')",[orderId,managed.id]);
 assert.equal((await request('/positions',mi)).status,403); // active without verification is not enough
 await root.query('UPDATE paid_plan_orders SET verified_at=now() WHERE id=$1',[orderId]);
 assert.equal((await request('/entitlements',mi)).body.vehicleLimit,1);
 assert.equal((await request(assignPath+vehicles[0].id,2,'PUT')).status,200);
 assert.equal((await request(assignPath+vehicles[0].id,2,'PUT')).status,200);
 assert.equal((await request(assignPath+vehicles[1].id,2,'PUT')).status,409);
 assert.equal((await request('/positions',mi)).status,200);
 assert.equal((await request('/alert-rules',mi)).status,403);
 assert.equal((await request('/maintenance',mi)).status,403);
 await root.query("UPDATE paid_plan_orders SET plan_id='centinela_360',amount_cents=1099 WHERE id=$1",[orderId]);
 assert.equal((await request('/alert-rules',mi)).status,200);
 assert.equal((await request('/maintenance',mi)).status,403);
 await root.query("UPDATE paid_plan_orders SET plan_id='flota_elite_5',amount_cents=4245,vehicles=5 WHERE id=$1",[orderId]);
 assert.equal((await request(assignPath+vehicles[1].id,2,'PUT')).status,200);
 assert.equal((await request('/maintenance',mi)).status,200);
 assert.equal((await request('/admin/commercial-accounts',mi)).status,403);
 assert.equal((await request('/admin/commercial-accounts',2)).body.accounts.find(a=>a.customerId===Number(managed.id)).assigned,2);
 await root.query("UPDATE paid_plan_orders SET renewal_at=now()-interval '1 second' WHERE id=$1",[orderId]);
 assert.equal((await request('/positions',mi)).status,403);
 assert.equal((await request('/support/tickets',mi)).status,200);
 assert.equal((await request('/positions',0)).status,200); // old tester unaffected
 await assert.rejects(receiver.query('SELECT play_token_cipher FROM paid_plan_orders'),e=>e.code==='42501');
 // Ensure the receiver cannot access password hash.
 await assert.rejects(receiver.query('SELECT password_hash FROM customer_accounts'),e=>e.code==='42501');
 console.log('REAL_POSTGRES_ALERTS_ISOLATION_OK');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
 if(server)await new Promise(resolve=>server.close(resolve));
 await Promise.all([root.end(),customer.end(),receiver.end()]);
});
