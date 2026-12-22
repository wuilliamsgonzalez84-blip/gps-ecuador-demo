'use strict';
// Only the disposable CI database after alerts-postgres.cjs creates its schema and roles.
const assert=require('node:assert/strict');
const net=require('node:net');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {Pool}=require('pg');
const {createReceiver}=require('../teltonika-receiver.cjs');
const {crc16}=require('../teltonika-codec.cjs');
if(process.env.PGDATABASE!=='gps_alerts_test'||process.env.PGHOST!=='localhost'||process.env.GPS_DISPOSABLE_DB!=='yes')throw Error('Disposable test DB required');
const root=new Pool(),receiver=new Pool({options:'-c role=gps_receiver',application_name:'receiver-protocol-ci',statement_timeout:5000}),customer=new Pool({options:'-c role=gps_customer',statement_timeout:5000});
const clients=new Set();
let server,vid,deviceId;
const ack=Buffer.from([0,0,0,1]);
function packet(stamp){
 const gps=Buffer.alloc(24);gps.writeBigUInt64BE(BigInt(stamp));gps.writeInt32BE(-10000000,9);gps.writeInt32BE(10000000,13);gps[21]=6;
 const data=Buffer.concat([Buffer.from([8,1]),gps,Buffer.alloc(6),Buffer.from([1])]);
 const h=Buffer.alloc(8),c=Buffer.alloc(4);h.writeUInt32BE(data.length,4);c.writeUInt32BE(crc16(data));return Buffer.concat([h,data,c]);
}
async function attach(imei){
 const s=net.connect(server.address().port,'127.0.0.1');clients.add(s);
 let pending=Buffer.alloc(0),closed=false,update;
 s.on('data',b=>{pending=Buffer.concat([pending,b]);update?.();});
 s.on('error',()=>{});
 s.on('close',()=>{closed=true;clients.delete(s);update?.();});
 s.setTimeout(8000,()=>s.destroy());await once(s,'connect');
 const read=async n=>{
  while(pending.length<n&&!closed)await new Promise(r=>{update=r;});
  update=null;assert.ok(pending.length>=n,'response incomplete');const b=pending.subarray(0,n);pending=pending.subarray(n);return b;
 };
 s.write(Buffer.concat([Buffer.from([0,15]),Buffer.from(imei)]));assert.deepEqual(await read(1),Buffer.from([1]));
 return {s,read,drain:async()=>{while(!closed)await new Promise(r=>{update=r;});update=null;return pending;}};
}
async function main(){
 // Match the production receiver's limited database permissions, not superuser access.
 await root.query(`
 CREATE TABLE public.teltonika_received (
   device_id BIGINT NOT NULL REFERENCES public.devices(id) ON DELETE CASCADE,
   record_digest TEXT NOT NULL CHECK(length(record_digest)=64),
   received_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(device_id,record_digest)
 );
 GRANT INSERT, SELECT ON public.teltonika_received TO gps_receiver;
 GRANT INSERT ON public.positions TO gps_receiver;
 GRANT USAGE, SELECT ON SEQUENCE public.positions_id_seq TO gps_receiver;
 `);
 vid=(await root.query("INSERT INTO vehicles(name) VALUES('Receiver TCP CI fixture') RETURNING id")).rows[0].id;
 const imei='000000000000003';
 deviceId=(await root.query('INSERT INTO devices(vehicle_id,imei) VALUES($1,$2) RETURNING id',[vid,imei])).rows[0].id;
 server=createReceiver({db:receiver,logger:{warn(){}}});server.listen(0,'127.0.0.1');await once(server,'listening');
 const a=await attach(imei),b=await attach(imei),stamp=Date.now(),frame=packet(stamp);
 a.s.write(frame);b.s.write(frame);
 assert.deepEqual(await Promise.all([a.read(4),b.read(4)]),[ack,ack]);
 assert.equal((await root.query('SELECT count(*)::int AS count FROM positions WHERE vehicle_id=$1',[vid])).rows[0].count,1);
 assert.equal((await root.query('SELECT count(*)::int AS count FROM teltonika_received WHERE device_id=$1',[deviceId])).rows[0].count,1);
 const disable=await customer.connect();
 try{
  await disable.query('BEGIN');
  await disable.query('UPDATE devices SET active=false WHERE id=$1',[deviceId]);
  // This packet must wait behind the administrative suspension then fail closed.
  a.s.write(packet(stamp+1));
  let waiting=false;
  for(let i=0;i<40;i++){
   waiting=(await root.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='receiver-protocol-ci' AND wait_event_type='Lock' AND query LIKE '%FOR NO KEY UPDATE%') AS waiting")).rows[0].waiting;
   if(waiting)break;await delay(25);
  }
  assert.equal(waiting,true,'receiver did not wait for device state transaction');
  await disable.query('COMMIT');
 }finally{await disable.query('ROLLBACK').catch(()=>{});disable.release();}
 assert.equal((await a.drain()).length,0);
 assert.equal((await root.query('SELECT count(*)::int AS count FROM positions WHERE vehicle_id=$1',[vid])).rows[0].count,1);
 b.s.end();
 console.log('RECEIVER_POSTGRES_CONCURRENT_DEDUP_AND_SUSPENSION_OK');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
 for(const s of clients)s.destroy();if(server)await new Promise(r=>server.close(r));
 try{if(vid){await root.query('DELETE FROM positions WHERE vehicle_id=$1',[vid]);if(deviceId)await root.query('DELETE FROM devices WHERE id=$1',[deviceId]);await root.query('DELETE FROM vehicles WHERE id=$1',[vid]);}}
 finally{await Promise.all([root.end(),receiver.end(),customer.end()]);}
});
