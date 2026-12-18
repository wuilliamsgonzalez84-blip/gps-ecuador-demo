'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const net=require('node:net'),tls=require('node:tls');
const {createBridge}=require('../teltonika-tls-bridge.cjs');
const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',()=>resolve(s.address().port));});
const stop=s=>new Promise(resolve=>s.close(resolve));
test('TLS 1.2 relay preserves binary bytes, rejects plaintext and untrusted certificates',async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'gps-tls-'));
 const sockets=new Set(); let upstream,bridge; let relays=0;
 try{
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(tmp,'key.pem'),'-out',path.join(tmp,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'],{stdio:'ignore'});
  const key=fs.readFileSync(path.join(tmp,'key.pem')),cert=fs.readFileSync(path.join(tmp,'cert.pem'));
  upstream=net.createServer(s=>{relays++;sockets.add(s);s.on('error',()=>{});s.on('close',()=>sockets.delete(s));s.pipe(s);});
  const receiverPort=await listen(upstream);
  bridge=createBridge({key,cert,receiverPort,idleMs:3000});
  const port=await listen(bridge);
  const bytes=Buffer.from([0,15,48,49,50,255,0,99]);
  const echo=await new Promise((resolve,reject)=>{
    const s=tls.connect({host:'127.0.0.1',port,ca:cert,servername:'localhost',minVersion:'TLSv1.2',maxVersion:'TLSv1.2'},()=>s.write(bytes));
    let data=Buffer.alloc(0);s.setTimeout(3000,()=>{s.destroy();reject(Error('timeout'));});
    s.on('error',reject);s.on('data',b=>{data=Buffer.concat([data,b]);if(data.length>=bytes.length){s.destroy();resolve(data);}});
  });
  assert.deepEqual(echo,bytes);
  const before=relays;
  await new Promise((resolve,reject)=>{const s=tls.connect({host:'127.0.0.1',port,servername:'localhost'},()=>{s.destroy();reject(Error('untrusted certificate accepted'));});s.setTimeout(3000,()=>{s.destroy();reject(Error('timeout'));});s.once('error',()=>{s.destroy();resolve();});});
  await new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port},()=>s.write(Buffer.from('not TLS')));s.setTimeout(2000,()=>s.destroy());s.on('error',()=>{});s.once('close',resolve);});
  assert.equal(relays,before);
 } finally { for(const s of sockets)s.destroy();if(bridge)await stop(bridge);if(upstream)await stop(upstream);fs.rmSync(tmp,{recursive:true,force:true}); }
});
