'use strict';
const net=require('node:net');const assert=require('node:assert/strict');const {crc16}=require('../teltonika-codec.cjs');
const imei=process.argv[2];if(!/^\d{15}$/.test(imei))throw Error('Synthetic test IMEI required');
function frame(){
 const gps=Buffer.alloc(24);gps.writeBigUInt64BE(BigInt(Date.now()));gps.writeInt32BE(-10000000,9);gps.writeInt32BE(10000000,13);gps.writeUInt16BE(135,19);gps[21]=6;gps.writeUInt16BE(42,22);
 const data=Buffer.concat([Buffer.from([8,1]),gps,Buffer.alloc(6),Buffer.from([1])]);
 const header=Buffer.alloc(8);header.writeUInt32BE(data.length,4);const tail=Buffer.alloc(4);tail.writeUInt32BE(crc16(data));
 return Buffer.concat([header,data,tail]);
}
const packet=frame(),hello=Buffer.concat([Buffer.from([0,15]),Buffer.from(imei)]);
const socket=net.connect(5028,'127.0.0.1');
socket.setTimeout(10000,()=>socket.destroy(new Error('Test timed out')));
let phase=0,buf=Buffer.alloc(0);
socket.on('connect',()=>{socket.write(hello.subarray(0,5));socket.write(hello.subarray(5));});
socket.on('data',chunk=>{
 buf=Buffer.concat([buf,chunk]);
 if(phase===0&&buf.length>=1){assert.equal(buf[0],1);buf=buf.subarray(1);phase=1;socket.write(packet.subarray(0,8));socket.write(packet.subarray(8));}
 else if(phase===1&&buf.length>=4){assert.equal(buf.readUInt32BE(0),1);buf=buf.subarray(4);phase=2;socket.write(packet);}
 else if(phase===2&&buf.length>=4){assert.equal(buf.readUInt32BE(0),1);phase=3;socket.end();console.log('RECEIVER_ACK_AND_REPLAY_OK');}
});
socket.on('error',e=>{console.error(e.message);process.exitCode=1});
socket.on('close',()=>{if(phase!==3)process.exitCode=1});
