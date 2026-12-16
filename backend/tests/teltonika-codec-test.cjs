'use strict';
const assert=require('node:assert/strict');
const {crc16,decode}=require('../teltonika-codec.cjs');
assert.equal(crc16(Buffer.from('123456789')),0xbb3d);
function fixture(codec,sats=6,speed=42,heading=135){
 const gps=Buffer.alloc(24);
 gps.writeBigUInt64BE(BigInt(Date.now()));gps.writeInt32BE(-10000000,9);gps.writeInt32BE(10000000,13);gps.writeUInt16BE(heading,19);gps[21]=sats;gps.writeUInt16BE(speed,22);
 const io=Buffer.alloc(codec===8?6:14);
 const data=Buffer.concat([Buffer.from([codec,1]),gps,io,Buffer.from([1])]);
 const header=Buffer.alloc(8);header.writeUInt32BE(data.length,4);
 const tail=Buffer.alloc(4);tail.writeUInt32BE(crc16(data));
 return Buffer.concat([header,data,tail]);
}
for(const codec of [8,0x8e]){
 const frame=fixture(codec);const [r]=decode(frame);
 assert.equal(r.longitude,-1);assert.equal(r.latitude,1);assert.equal(r.valid,true);assert.equal(r.digest.length,64);
 assert.equal(r.speedKmh,42);assert.equal(r.headingDegrees,135);
 assert.equal(decode(fixture(codec,6,0,0))[0].speedKmh,0);
 assert.equal(decode(fixture(codec,6,65535,360))[0].speedKmh,null);
 assert.equal(decode(fixture(codec,6,65535,360))[0].headingDegrees,null);
 const invalid=decode(fixture(codec,0))[0];assert.equal(invalid.valid,false);assert.equal(invalid.speedKmh,null);assert.equal(invalid.headingDegrees,null);
 assert.throws(()=>decode(frame.subarray(0,-1)));
 const broken=Buffer.from(frame);broken[10]^=1;assert.throws(()=>decode(broken),/CRC/);
}
console.log('CODEC_TESTS_OK');
