'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const mfa=require('../lib/mfa.cjs');
test('RFC 4226 HOTP and RFC 6238 TOTP vectors',()=>{
 const secret=Buffer.from('12345678901234567890');
 assert.equal(mfa.base32(secret),'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
 assert.equal(mfa.hotp(secret,0),'755224');
 assert.equal(mfa.hotp(secret,1,8),'94287082');
 assert.equal(mfa.hotp(secret,Math.floor(1111111109/30),8),'07081804');
});
test('one time codes reject replay and excessive clock drift',()=>{
 const secret=Buffer.from("12345678901234567890"),now=1800000000000,step=Math.floor(now/30000),code=mfa.hotp(secret,step);
 assert.equal(mfa.verifyTotp(secret,code,null,now),step);
 assert.equal(mfa.verifyTotp(secret,code,step,now),null);
 assert.equal(mfa.verifyTotp(secret,'12345',null,now),null);
 assert.equal(mfa.verifyTotp(secret,mfa.hotp(secret,step-3),null,now),null);
});
test('encrypted factor is bound to account and fails closed on missing key or tampering',()=>{
 const secret=crypto.randomBytes(20),key=crypto.randomBytes(32),cipher=mfa.encrypt(secret,key,123);
 assert.deepEqual(mfa.decrypt(cipher,key,123),secret);
 assert.throws(()=>mfa.decrypt(cipher,key,124));
 assert.throws(()=>mfa.decrypt(cipher,null,123));
 assert.throws(()=>mfa.decrypt(cipher,crypto.randomBytes(32),123));
 const last=cipher.at(-1);assert.throws(()=>mfa.decrypt(cipher.slice(0,-1)+(last==='a'?'b':'a'),key,123));
 assert.equal(mfa.keyFromEnv('not-a-key'),null);
});
test('recovery codes are high entropy, store only digests, and are consumed once',()=>{
 const codes=mfa.recoveryCodes(),hashes=codes.map(mfa.recoveryDigest);
 assert.equal(codes.length,8);assert.equal(new Set(codes).size,8);
 assert(hashes.every(h=>/^[a-f0-9]{64}$/.test(h)));
 const next=mfa.consumeRecovery(hashes,codes[0].toUpperCase());assert.equal(next.length,7);
 assert.equal(mfa.consumeRecovery(next,codes[0]),null);
 assert.equal(mfa.consumeRecovery(hashes,'not-a-recovery-code'),null);
});
