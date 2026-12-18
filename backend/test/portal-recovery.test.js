import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const js=fs.readFileSync(new URL('../customer-portal.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../customer-portal.html',import.meta.url),'utf8');
function setup(handler){
 const nodes=new Map(),requests=[];
 const el=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',hidden:id==='recovery'||id==='dashboard',disabled:false,events:{},addEventListener(k,v){this.events[k]=v;},replaceChildren(){},removeAttribute(){}});return nodes.get(id)};
 const ctx=vm.createContext({document:{getElementById:el},window:{addEventListener(){}},fetch:async(url,opt)=>{requests.push({url,opt});return handler?.(url,opt)??{ok:true,status:204}},Date,URLSearchParams,Intl});
 vm.runInContext(js,ctx);
 const submit=id=>el(id).events.submit({preventDefault(){}});
 return {el,requests,submit};
}
test('public portal recovery requests an email code without credentials or account disclosure',async()=>{
 const {el,requests,submit}=setup();
 el('email').value='person@example.com';el('password').value='unused123';
 el('openRecovery').events.click();
 assert.equal(el('auth').hidden,true);assert.equal(el('recovery').hidden,false);assert.equal(el('password').value,'');
 await submit('recoveryRequest');assert.equal(requests.length,1);assert.equal(requests[0].url,'/api/customer/recover-password');
 assert.equal(requests[0].opt.headers.Authorization,undefined);assert.deepEqual(JSON.parse(requests[0].opt.body),{email:'person@example.com'});
 assert.match(el('recoveryNotice').textContent,/Si corresponde/);
 assert.match(html,/id="recover[y]?Code" type="password"/);
});
test('successful reset clears secrets and returns to signed-out login',async()=>{
 const {el,requests,submit}=setup();el('openRecovery').events.click();
 el('recoveryCode').value='a'.repeat(64);el('newPassword').value='new-secret-pass123';el('confirmPassword').value='wrong';
 await submit('passwordReset');assert.equal(requests.length,0);
 el('confirmPassword').value=el('newPassword').value;await submit('passwordReset');
 assert.equal(requests[0].url,'/api/customer/setup-password');assert.equal(requests[0].opt.headers.Authorization,undefined);
 assert.equal(el('recoveryCode').value,'');assert.equal(el('newPassword').value,'');assert.equal(el('confirmPassword').value,'');
 assert.equal(el('auth').hidden,false);assert.equal(el('recovery').hidden,true);assert.equal(el('dashboard').hidden,true);
});
test('unconfigured email provider explains manual-code fallback',async()=>{
 const {el,submit}=setup(()=>({ok:false,status:503}));el('openRecovery').events.click();el('recoveryEmail').value='person@example.com';await submit('recoveryRequest');
 assert.match(el('recoveryNotice').textContent,/Solicita un código privado a soporte/);
});
