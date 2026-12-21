'use strict';
// Executed only as postgres against the restricted temporary restored database.
// Never print fixture secrets, actual account data, or coordinates.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {once}=require('node:events');
const net=require('node:net');
const {Pool}=require('pg');
const {createReceiver}=require('../new-receiver/teltonika-receiver.cjs');
const {crc16}=require('../new-receiver/teltonika-codec.cjs');
if(!/^gps_v027_stage_[0-9]+$/.test(process.env.PGDATABASE||'')||process.env.PGHOST!=='/var/run/postgresql'||process.env.PGUSER!=='postgres')throw Error('Temporary restored database required');
const db=new Pool(),receiverDb=new Pool({options:'-c role=gps_receiver',statement_timeout:5000});
const url='http://127.0.0.1:18091/api/customer';
let server,socket;
async function query(endpoint,token,method='GET',body){
 const r=await fetch(url+endpoint,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
 return {status:r.status,body:r.status===204?null:await r.json()};
}
function packet(stamp,lon,lat){
 const gps=Buffer.alloc(24);gps.writeBigUInt64BE(BigInt(stamp));gps.writeInt32BE(Math.round(lon*1e7),9);gps.writeInt32BE(Math.round(lat*1e7),13);gps[21]=6;gps.writeUInt16BE(42,22);
 const data=Buffer.concat([Buffer.from([8,1]),gps,Buffer.alloc(6),Buffer.from([1])]);
 const header=Buffer.alloc(8),tail=Buffer.alloc(4);header.writeUInt32BE(data.length,4);tail.writeUInt32BE(crc16(data));return Buffer.concat([header,data,tail]);
}
async function main(){
 const tag=crypto.randomBytes(8).toString('hex'),accounts=[],vehicles=[],tokens=[];
 for(let i=0;i<2;i++){
  const email='stage-'+tag+'-'+i+'@example.invalid',password=crypto.randomBytes(24).toString('hex'),salt=crypto.randomBytes(16);
  const hash=salt.toString('hex')+':'+crypto.scryptSync(password,salt,64).toString('hex');
  accounts.push((await db.query('INSERT INTO customer_accounts(email,password_hash) VALUES($1,$2) RETURNING id',[email,hash])).rows[0].id);
  vehicles.push(Number((await db.query('INSERT INTO vehicles(name) VALUES($1) RETURNING id',['Stage only '+tag+' '+i])).rows[0].id));
  await db.query('INSERT INTO customer_vehicle_access(customer_id,vehicle_id) VALUES($1,$2)',[accounts[i],vehicles[i]]);
  const auth=await query('/login',null,'POST',{email,password});assert.equal(auth.status,200);assert.match(auth.body.token,/^[0-9a-f]{64}$/);tokens.push(auth.body.token);
 }
 const imei='000'+String(crypto.randomInt(0,1000000000000)).padStart(12,'0');
 assert.equal((await db.query('SELECT 1 FROM devices WHERE imei=$1',[imei])).rowCount,0);
 await db.query('INSERT INTO devices(vehicle_id,imei) VALUES($1,$2)',[vehicles[0],imei]);
 const timestamp=Date.now()-30000;
 for(let i=0;i<6;i++)await db.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at,speed_kmh) VALUES($1,0,0,$2,$3)',[vehicles[0],new Date(timestamp+i*2000),i<3?60:120]);
 const overview=await query('/operations/overview',tokens[0]);assert.equal(overview.status,200);assert.deepEqual(overview.body.vehicles.map(v=>v.vehicleId),[vehicles[0]]);assert.equal(overview.body.vehicles[0].gpsState,'awaiting_fix');assert(!('imei' in overview.body.vehicles[0]));
 const drive='/operations/driving?vehicleId='+vehicles[0]+'&days=1&limit=100';
 assert.equal((await query(drive,tokens[1])).status,404);const result=await query(drive,tokens[0]);assert.equal(result.status,200);assert.equal(result.body.withinLimitPercent,50);
 const rule={vehicleId:vehicles[0],name:'Temporary route',kind:'route',enabled:true,routePoints:[{latitude:0,longitude:0},{latitude:0,longitude:.01}],routeWidthMeters:300};
 assert.equal((await query('/alert-rules',tokens[1],'POST',rule)).status,403);
 const created=await query('/alert-rules',tokens[0],'POST',rule);assert.equal(created.status,201);
 assert.equal((await query('/alert-rules/'+created.body.id,tokens[1],'PUT',rule)).status,404);
 // Use the candidate receiver's actual TCP protocol and the restricted clone role.
 server=createReceiver({db:receiverDb,logger:{warn(){}}});server.listen(0,'127.0.0.1');await once(server,'listening');
 socket=net.connect(server.address().port,'127.0.0.1');let data=Buffer.alloc(0),closed=false,wake;
 socket.on('data',d=>{data=Buffer.concat([data,d]);wake?.()});socket.on('error',()=>{});socket.on('close',()=>{closed=true;wake?.()});socket.setTimeout(7000,()=>socket.destroy());
 await once(socket,'connect');
 async function read(n){while(data.length<n&&!closed)await new Promise(resolve=>{wake=resolve});wake=null;assert.ok(data.length>=n,'TCP response incomplete');const out=data.subarray(0,n);data=data.subarray(n);return out;}
 socket.write(Buffer.concat([Buffer.from([0,15]),Buffer.from(imei)]));assert.deepEqual(await read(1),Buffer.from([1]));
 const now=Date.now()+10,first=packet(now,.005,.005),second=packet(now+1000,.005,.005);
 socket.write(first);assert.deepEqual(await read(4),Buffer.from([0,0,0,1]));
 socket.write(second);assert.deepEqual(await read(4),Buffer.from([0,0,0,1]));
 socket.write(second);assert.deepEqual(await read(4),Buffer.from([0,0,0,1]));
 assert.equal((await db.query('SELECT count(*)::int AS n FROM positions WHERE vehicle_id=$1',[vehicles[0]])).rows[0].n,8);
 const alerts=await query('/alerts',tokens[0]);assert.equal(alerts.status,200);assert.equal(alerts.body.alerts.filter(a=>a.kind==='route_deviation').length,1);
 assert.equal((await query('/alerts',tokens[1])).body.alerts.length,0);
 const refreshed=await query('/operations/overview',tokens[0]);assert.equal(refreshed.body.vehicles[0].gpsState,'recent_fix');
 assert.equal((await query('/alert-rules/'+created.body.id,tokens[0],'PUT',{...rule,enabled:false})).status,200);
 assert.equal((await query('/logout',tokens[0],'POST')).status,204);
 assert.equal((await query('/operations/overview',tokens[0])).status,401);
 console.log('STAGING_LOGIN_ISOLATION_ROUTE_RECEIVER_AND_DIAGNOSTICS_OK');
}
main().catch(e=>{console.error('STAGING_SMOKE_FAILED',e.code||e.name);process.exitCode=1;}).finally(async()=>{
 if(socket)socket.destroy();if(server)await new Promise(r=>server.close(r));
 await Promise.all([db.end(),receiverDb.end()]);
});
