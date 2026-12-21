'use strict';
const crypto=require('node:crypto');
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function base32(bytes){
 let bits=0,value=0,result='';
 for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){result+=alphabet[(value>>>(bits-5))&31];bits-=5;}}
 if(bits)result+=alphabet[(value<<(5-bits))&31];return result;
}
function keyFromEnv(raw=process.env.GPS_MFA_KEY){
 return typeof raw==='string'&&/^[a-fA-F0-9]{64}$/.test(raw)?Buffer.from(raw,'hex'):null;
}
const aad=id=>Buffer.from('gps-ecuador:mfa:v1:'+String(id));
function encrypt(secret,key,id){
 if(!Buffer.isBuffer(key)||key.length!==32||secret.length!==20)throw Error('MFA configuration unavailable');
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(aad(id));const encrypted=Buffer.concat([cipher.update(secret),cipher.final()]);
 return ['v1',iv.toString('hex'),cipher.getAuthTag().toString('hex'),encrypted.toString('hex')].join('.');
}
function decrypt(value,key,id){
 if(!Buffer.isBuffer(key)||key.length!==32||!/^v1\.[a-f0-9]{24}\.[a-f0-9]{32}\.[a-f0-9]{40}$/.test(value))throw Error('MFA configuration unavailable');
 const [,iv,tag,encrypted]=value.split('.');
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));
 decipher.setAAD(aad(id));decipher.setAuthTag(Buffer.from(tag,'hex'));
 return Buffer.concat([decipher.update(Buffer.from(encrypted,'hex')),decipher.final()]);
}
function hotp(secret,step,digits=6){
 if(!Number.isSafeInteger(step)||step<0)throw Error('Invalid OTP step');
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
 const mac=crypto.createHmac('sha1',secret).update(counter).digest(),offset=mac[mac.length-1]&15;
 return String((mac.readUInt32BE(offset)&0x7fffffff)%(10**digits)).padStart(digits,'0');
}
function verifyTotp(secret,code,lastStep=null,now=Date.now()){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const step=Math.floor(now/30000),last=lastStep==null?-1:Number(lastStep);
 // Prefer newest matching step, including adjacent steps for small clock skew.
 for(const candidate of [step+1,step,step-1]){
  if(candidate<0||candidate<=last)continue;
  if(crypto.timingSafeEqual(Buffer.from(hotp(secret,candidate)),Buffer.from(code)))return candidate;
 }
 return null;
}
function recoveryCodes(){
 return Array.from({length:8},()=>crypto.randomBytes(16).toString('hex').match(/.{8}/g).join('-'));
}
function recoveryDigest(code){
 if(typeof code!=='string'||!(/^[a-fA-F0-9]{32}$/.test(code)||/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{8}){3}$/.test(code)))return null;
 return hash(code.replace(/-/g,'').toLowerCase());
}
function consumeRecovery(hashes,code){
 const digest=recoveryDigest(code);
 if(!digest||!Array.isArray(hashes))return null;
 const index=hashes.findIndex(value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&crypto.timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(digest,'hex')));
 return index<0?null:hashes.filter((_,i)=>i!==index);
}
module.exports={base32,keyFromEnv,encrypt,decrypt,hotp,verifyTotp,recoveryCodes,recoveryDigest,consumeRecovery};
