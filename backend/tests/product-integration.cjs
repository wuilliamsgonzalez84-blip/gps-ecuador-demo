'use strict';
// Only against the disposable CI PostgreSQL service, never a production URL.
const assert=require('node:assert/strict'),express=require('express'),{Pool}=require('pg'),crypto=require('node:crypto'),{promisify}=require('node:util');
const create=require('../customer-routes.cjs'),{scan}=require('../product-rules.cjs');
const scrypt=promisify(crypto.scrypt);
(async()=>{
 if(process.env.GPS_FIXTURE_DB!=='1')throw Error('Disposable fixture DB required');
 const owner=new Pool({host:'127.0.0.1',database:'gps_product_test',user:'postgres',password:'fixture-only'});
 const db=new Pool({host:'127.0.0.1',database:'gps_product_test',user:'gps_customer',password:'fixture-customer'});
 const salt=crypto.randomBytes(16);
 const password='fixture-password-123',stored=salt.toString('hex')+':'+(await scrypt(password,salt,64)).toString('hex');
 const adminId=Number((await owner.query("INSERT INTO customer_accounts(email,password_hash,role) VALUES('owner@example.test',$1,'admin') RETURNING id",[stored])).rows[0].id);
 const customerId=Number((await owner.query("INSERT INTO customer_accounts(email,password_hash) VALUES('customer@example.test',$1) RETURNING id",[stored])).rows[0].id);
 const otherId=Number((await owner.query("INSERT INTO customer_accounts(email,password_hash) VALUES('other@example.test',$1) RETURNING id",[stored])).rows[0].id);
 const vehicleId=Number((await owner.query("INSERT INTO vehicles(name) VALUES('Fixture') RETURNING id")).rows[0].id);
 await owner.query('INSERT INTO customer_vehicle_access(customer_id,vehicle_id) VALUES($1,$2)',[customerId,vehicleId]);
 const app=express();app.use('/api/customer',create(db,{features:true}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const url='http://127.0.0.1:'+server.address().port+'/api/customer/';
 async function req(path,token,body){
  const r=await fetch(url+path,{method:body?'POST':'GET',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:r.status,data:r.status===204?null:await r.json()};
 }
 async function login(email,pw=password){const r=await req('login',null,{email,password:pw});assert.equal(r.status,200,JSON.stringify(r));return r.data.token;}
 const a=await login('owner@example.test'),b=await login('customer@example.test'),c=await login('other@example.test');
 try{
  assert.equal((await req('admin/create-customer',b,{email:'forbidden@example.test'})).status,403);
  assert.equal((await req('admin/customer-state',a,{customerId:adminId,active:false})).status,403);
  const rule={vehicleId,name:'Fixture zone',kind:'zone',latitude:0,longitude:0,threshold:100};
  assert.equal((await req('rules',c,rule)).status,403);
  const created=await req('rules',b,rule);assert.equal(created.status,201,JSON.stringify(created));
  const ruleId=Number(created.data.id);
  assert.equal((await req('rules/state',c,{ruleId,enabled:false})).status,403);
  const now=Date.now();
  await owner.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at,speed_kmh,heading_deg) VALUES($1,0,0,$2,0,90)',[vehicleId,new Date(now-60000)]);
  await scan(db,now-50000);
  await owner.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at,speed_kmh,heading_deg) VALUES($1,0,.002,$2,90,90)',[vehicleId,new Date(now-20000)]);
  await scan(db,now);
  await scan(db,now);
  const events=await req('events',b);assert.equal(events.data.events.length,1,JSON.stringify(events));assert.equal(events.data.events[0].event,'exit');
  assert.equal((await req('events',c)).data.events.length,0);
  assert.equal((await req('events/read',c,{eventId:Number(events.data.events[0].id)})).status,403);
  assert.equal((await req('positions',b)).data.positions[0].speedKmh,90);
  const f=await req('fleets',b,{name:'Fixture fleet'});assert.equal(f.status,201,JSON.stringify(f));
  const fleetId=Number(f.data.id);
  assert.equal((await req('fleets/assign',c,{fleetId,vehicleId})).status,409);
  assert.equal((await req('fleets/assign',b,{fleetId,vehicleId})).status,200);
  assert.equal((await req('fleets',b)).data.fleets.length,1);
  assert.equal((await req('maintenance',b,{vehicleId,name:'Oil',dueOn:'2027-01-15'})).status,201);
  assert.equal((await req('maintenance',c)).data.maintenance.length,0);
  assert.equal((await req('admin/subscription',a,{customerId,plan:'Fixture',monthlyCents:1200,renewal:'2027-01-15',status:'paid'})).status,200);
  assert.equal((await req('subscription',b)).data.subscription[0].monthly_cents,1200);
  assert.equal((await req('subscription',c)).data.subscription.length,0);
  assert.equal((await req('admin/assign',a,{customerId,vehicleId,assigned:false})).status,200);
  assert.equal((await req('events',b)).data.events.length,0);
  assert.equal((await req('fleets',b)).data.fleets[0].vehicles.length,0);
  const recovery=await req('admin/recovery',a,{customerId});
  assert.equal(recovery.status,200,JSON.stringify(recovery));
  assert.equal((await req('recover',null,{token:recovery.data.token,password:'replacement-password-123'})).status,200);
  assert.equal((await req('recover',null,{token:recovery.data.token,password:'replacement-password-123'})).status,400);
  assert.equal((await req('vehicles',b)).status,401);
  const fresh=await login('customer@example.test','replacement-password-123');
  assert.equal((await req('admin/customer-state',a,{customerId,active:false})).status,200);
  assert.equal((await req('vehicles',fresh)).status,401);
  assert.equal((await req('admin/customer-state',a,{customerId,active:true})).status,200);
  assert.equal((await req('vehicles',fresh)).status,401);
  const made=await req('admin/create-customer',a,{email:'new@example.test'});assert.equal(made.status,201,JSON.stringify(made));
  assert.equal((await req('admin/vehicle',a,{name:'Fixture GPS',imei:'000000000000001'})).status,201);
  console.log('PRODUCT_POSTGRES_INTEGRATION_OK');
 }finally{await new Promise(r=>server.close(r));await db.end();await owner.end();}
})().catch(e=>{console.error(e);process.exit(1);});
