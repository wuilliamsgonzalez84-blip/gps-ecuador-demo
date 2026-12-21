'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const net=require('node:net');
const {once}=require('node:events');
const {createReceiver}=require('../teltonika-receiver.cjs');
const {crc16,MAX_FIELD}=require('../teltonika-codec.cjs');
const known='000000000000001';
const hello=(imei=known)=>Buffer.concat([Buffer.from([0,15]),Buffer.from(imei)]);
function packet({stamp=Date.now(),wide=false,satellites=6}={}){
 const gps=Buffer.alloc(24);gps.writeBigUInt64BE(BigInt(stamp));gps.writeInt32BE(-10000000,9);gps.writeInt32BE(10000000,13);
 gps.writeUInt16BE(135,19);gps[21]=satellites;gps.writeUInt16BE(42,22);
 const data=Buffer.concat([Buffer.from([wide?0x8e:8,1]),gps,Buffer.alloc(wide?14:6),Buffer.from([1])]);
 const header=Buffer.alloc(8);header.writeUInt32BE(data.length,4);
 const crc=Buffer.alloc(4);crc.writeUInt32BE(crc16(data));
 return Buffer.concat([header,data,crc]);
}
// A transaction-aware test double simulates failures and duplicate retries without
// real tracker identifiers or production storage; PostgreSQL locking is covered separately by receiver-postgres.cjs in CI.
function fakeDb(){
 const state={active:true,lookups:0,positions:[],digests:new Set(),commits:0,rollbacks:0,releases:0,failInsert:false,commitGate:null};
 const db={
  async query(sql,[imei]){assert.match(sql,/SELECT id FROM devices/);state.lookups++;return {rowCount:Number(state.active&&imei===known),rows:[{id:1}]};},
  async connect(){
   const pending=[],digests=new Set();
   return {
    async query(sql,args=[]){
     if(sql==='BEGIN')return {};
     if(sql==='ROLLBACK'){pending.length=0;digests.clear();state.rollbacks++;return {};}
     if(sql==='COMMIT'){
      if(state.commitGate)await state.commitGate();
      state.positions.push(...pending);for(const digest of digests)state.digests.add(digest);state.commits++;return {};
     }
     if(sql.startsWith('SELECT vehicle_id FROM devices')){
      assert.match(sql,/FOR NO KEY UPDATE/);
      return {rowCount:Number(state.active),rows:[{vehicle_id:9}]};
     }
     if(sql.startsWith('INSERT INTO teltonika_received')){
      const digest=args[1];
      if(state.digests.has(digest)||digests.has(digest))return {rowCount:0};
      digests.add(digest);return {rowCount:1};
     }
     if(sql.startsWith('INSERT INTO positions')){
      if(state.failInsert)throw Error('simulated database failure');
      pending.push(args);return {rowCount:1};
     }
     if(sql.includes('UPDATE public.devices'))return {rowCount:1};
     if(sql.includes('FROM public.vehicle_alert_rules'))return {rows:[]};
     throw Error('unexpected SQL in test');
    },
    release(){state.releases++;}
   };
  }
 };
 return {db,state};
}
async function setup(t){
 const {db,state}=fakeDb(),server=createReceiver({db,logger:{warn(){}}});
 const sockets=new Set();
 t.after(async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 async function connect(){
  const socket=net.connect(server.address().port,'127.0.0.1');sockets.add(socket);socket.on('close',()=>sockets.delete(socket));
  let bytes=Buffer.alloc(0),closed=false,updated;
  socket.on('data',data=>{bytes=Buffer.concat([bytes,data]);updated?.();});
  socket.on('error',()=>{});
  socket.on('close',()=>{closed=true;updated?.();});
  socket.setTimeout(3000,()=>socket.destroy());
  await once(socket,'connect');
  async function read(n){
   while(bytes.length<n&&!closed)await new Promise(resolve=>{updated=resolve;});
   updated=null;
   assert.ok(bytes.length>=n,'connection closed before expected data');
   const result=bytes.subarray(0,n);bytes=bytes.subarray(n);return result;
  }
  async function end(){
   while(!closed)await new Promise(resolve=>{updated=resolve;});
   updated=null;return bytes;
  }
  return {socket,read,end,received:()=>bytes.length};
 }
 return {connect,state};
}
const ack=Buffer.from([0,0,0,1]);
test('fragmented IMEI and AVL, coalesced Codec 8/8E and replay are processed exactly once',async t=>{
 const {connect,state}=await setup(t),c=await connect(),h=hello(),p=packet(),q=packet({wide:true});
 c.socket.write(h.subarray(0,5));await new Promise(resolve=>setTimeout(resolve,20));c.socket.write(h.subarray(5));
 assert.deepEqual(await c.read(1),Buffer.from([1]));
 c.socket.write(p.subarray(0,8));await new Promise(resolve=>setTimeout(resolve,20));c.socket.write(p.subarray(8));
 assert.deepEqual(await c.read(4),ack);
 c.socket.write(Buffer.concat([p,q]));assert.deepEqual(await c.read(8),Buffer.concat([ack,ack]));
 assert.equal(state.positions.length,2);assert.equal(state.digests.size,2);assert.equal(state.commits,3);assert.equal(state.releases,3);
 assert.equal(state.positions[0][0],9);assert.equal(state.positions[0][1],1);assert.equal(state.positions[0][2],-1);
 c.socket.end();
});
test('high-bit IMEI alias is rejected before database lookup',async t=>{
 const {connect,state}=await setup(t),c=await connect(),bad=hello();bad[2]|=0x80;
 c.socket.write(bad);assert.equal((await c.end()).length,0);assert.equal(state.lookups,0);assert.equal(state.commits,0);
});
test('unknown IMEI receives only rejection; pipelined valid hello cannot revive socket',async t=>{
 const {connect,state}=await setup(t),c=await connect();
 c.socket.write(Buffer.concat([hello('000000000000002'),hello(),packet()]));
 assert.deepEqual(await c.end(),Buffer.from([0]));assert.equal(state.lookups,1);assert.equal(state.positions.length,0);
});
test('malformed CRC closes the socket without transaction or acknowledgment',async t=>{
 const {connect,state}=await setup(t),c=await connect();c.socket.write(hello());assert.deepEqual(await c.read(1),Buffer.from([1]));
 const bad=packet();bad[10]^=1;c.socket.write(bad);assert.equal((await c.end()).length,0);assert.equal(state.commits,0);
});
test('oversized AVL header is rejected before buffering a full frame',async t=>{
 const {connect,state}=await setup(t),c=await connect();c.socket.write(hello());await c.read(1);
 const bad=Buffer.alloc(8);bad.writeUInt32BE(MAX_FIELD+1,4);c.socket.write(bad);
 assert.equal((await c.end()).length,0);assert.equal(state.commits,0);
});
test('ACK waits for the transaction commit',{timeout:6000},async t=>{
 const {connect,state}=await setup(t),c=await connect();
 let release,entered;const gate=new Promise(resolve=>{release=resolve;}),atCommit=new Promise(resolve=>{entered=resolve;});
 state.commitGate=async()=>{entered();await gate;};
 c.socket.write(hello());await c.read(1);c.socket.write(packet());
 try{await atCommit;await new Promise(resolve=>setTimeout(resolve,20));assert.equal(c.received(),0);assert.equal(state.positions.length,0);}
 finally{release();}
 assert.deepEqual(await c.read(4),ack);assert.equal(state.commits,1);assert.equal(state.positions.length,1);
 c.socket.end();
});
test('failed insert rolls back and a reconnect can persist the same packet',async t=>{
 const {connect,state}=await setup(t),c=await connect(),p=packet();state.failInsert=true;
 c.socket.write(hello());await c.read(1);c.socket.write(p);assert.equal((await c.end()).length,0);
 assert.equal(state.rollbacks,1);assert.equal(state.positions.length,0);assert.equal(state.digests.size,0);
 state.failInsert=false;const retry=await connect();retry.socket.write(hello());await retry.read(1);retry.socket.write(p);
 assert.deepEqual(await retry.read(4),ack);assert.equal(state.positions.length,1);assert.equal(state.digests.size,1);retry.socket.end();
});
test('deactivated device cannot persist after initial successful handshake',async t=>{
 const {connect,state}=await setup(t),c=await connect();c.socket.write(hello());await c.read(1);state.active=false;
 c.socket.write(packet());assert.equal((await c.end()).length,0);assert.equal(state.rollbacks,1);assert.equal(state.positions.length,0);
});
test('no-fix records are acknowledged as consumed but never persisted as location',async t=>{
 const {connect,state}=await setup(t),c=await connect();c.socket.write(hello());await c.read(1);
 c.socket.write(packet({satellites:0}));assert.deepEqual(await c.read(4),ack);assert.equal(state.positions.length,0);assert.equal(state.digests.size,0);c.socket.end();
});
