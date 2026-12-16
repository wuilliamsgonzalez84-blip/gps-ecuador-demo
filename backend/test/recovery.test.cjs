'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {configuredMailer}=require('../recovery-routes.cjs');
test('optional provider uses fixed HTTPS origin and registered recipient',async()=>{
 assert.equal(configuredMailer({}),null);
 assert.equal(configuredMailer({RECOVERY_EMAIL_FROM:'invalid',RECOVERY_EMAIL_API_KEY:'test'}),null);
 let sent;
 const mailer=configuredMailer({RECOVERY_EMAIL_FROM:'help@example.test',RECOVERY_EMAIL_API_KEY:'fake-key'},async(url,req)=>{sent={url,req};return {ok:true};});
 await mailer({to:'customer@example.test',code:'a'.repeat(64),idempotencyKey:'b'.repeat(64)});
 assert.equal(sent.url,'https://api.resend.com/emails');assert.equal(sent.req.redirect,'error');
 assert.equal(sent.req.headers.Authorization,'Bearer fake-key');
 const data=JSON.parse(sent.req.body);assert.deepEqual(data.to,['customer@example.test']);assert.match(data.text,/a{64}/);
});
