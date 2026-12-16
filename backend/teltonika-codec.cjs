'use strict';
// Teltonika TCP Codec 8/8E, reference: https://wiki.teltonika-gps.com/view/Codec
const crypto = require('node:crypto');
const MAX_FIELD = 4096;
function crc16(buf) {
  let crc=0;
  for(const b of buf){crc^=b;for(let i=0;i<8;i++)crc=(crc&1)?((crc>>>1)^0xa001):(crc>>>1);}
  return crc;
}
function decode(frame) {
  if(!Buffer.isBuffer(frame)||frame.length<15||frame.readUInt32BE(0)!==0)throw Error('Invalid frame header');
  const len=frame.readUInt32BE(4);
  if(len<3||len>MAX_FIELD||frame.length!==len+12)throw Error('Invalid frame size');
  const data=frame.subarray(8,8+len);
  if(frame.readUInt32BE(8+len)!==crc16(data))throw Error('CRC mismatch');
  const codec=data[0],count=data[1];
  if(![8,0x8e].includes(codec)||count===0||data[len-1]!==count)throw Error('Unsupported codec or count');
  let p=2;
  const end=data.length-1;
  const need=n=>{if(!Number.isInteger(n)||n<0||p+n>end)throw Error('Truncated record');};
  const skip=n=>{need(n);p+=n;};
  const u8=()=>{need(1);return data[p++];};
  const u16=()=>{need(2);const x=data.readUInt16BE(p);p+=2;return x;};
  const i32=()=>{need(4);const x=data.readInt32BE(p);p+=4;return x;};
  const time=()=>{need(8);const x=data.readBigUInt64BE(p);p+=8;return x;};
  const wide=codec===0x8e;
  const num=wide?u16:u8;
  const records=[];
  for(let i=0;i<count;i++){
    const start=p,stamp=time(),priority=u8();
    if(priority>2)throw Error('Invalid priority');
    const longitude=i32()/1e7,latitude=i32()/1e7;
    skip(2);const angle=u16();const satellites=u8();const speed=u16();
    num();const total=num();let seen=0;
    for(const size of [1,2,4,8]){
      const n=num();seen+=n;skip(n*((wide?2:1)+size));
    }
    if(wide){const n=num();seen+=n;for(let k=0;k<n;k++){u16();skip(u16());}}
    if(seen!==total)throw Error('IO element count mismatch');
    const ms=Number(stamp);
    const valid=Number.isSafeInteger(ms)&&ms>=946684800000&&ms<=Date.now()+86400000
      &&Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&satellites>0;
    records.push({latitude,longitude,recordedAt:valid?new Date(ms):null,valid,
      speedKmh:valid && speed<65535?speed:null, headingDegrees:valid && angle<360?angle:null,
      digest:crypto.createHash('sha256').update(data.subarray(start,p)).digest('hex')});
  }
  if(p!==end)throw Error('Unexpected bytes after records');
  return records;
}
module.exports={crc16,decode,MAX_FIELD};
