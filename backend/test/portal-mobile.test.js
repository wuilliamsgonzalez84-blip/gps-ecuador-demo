import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const js=fs.readFileSync(new URL('../customer-portal.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../customer-portal.html',import.meta.url),'utf8');
const manifest=JSON.parse(fs.readFileSync(new URL('../customer-portal.webmanifest',import.meta.url),'utf8'));
function setup({challenge=false}={}){
 const requests=[],nodes=new Map(),events={},docEvents={};
 const make=()=>({value:'',textContent:'',hidden:false,disabled:false,events:{},children:[],addEventListener(k,f){this.events[k]=f;},replaceChildren(){this.children=[];this.value='';},removeAttribute(k){delete this[k];},append(...a){this.children.push(...a);if(!this.value&&a[0]?.value)this.value=a[0].value;}});
 const el=id=>{if(!nodes.has(id)){const n=make();n.hidden=['dashboard','recovery','logout','secondFactorWrap'].includes(id);nodes.set(id,n);}return nodes.get(id)};
 el('period').value='1';
 const nav={onLine:true};
 const document={getElementById:el,createElement:make,visibilityState:'visible',addEventListener(k,f){docEvents[k]=f;}};
 let tick,consent=false;
 const window={addEventListener(k,f){events[k]=f;},setInterval(f,ms){assert.equal(ms,30000);tick=f;},confirm:()=>consent};
 const now=new Date().toISOString();
 const token='a'.repeat(64);
 const position={vehicleId:1,latitude:10.1,longitude:-20.2,speedKmh:50,recordedAt:now};
 const data=url=>url.endsWith('/login')?{token}:url.endsWith('/vehicles')?{vehicles:[{id:1,name:'Fixture'}]}:url.endsWith('/positions')?{positions:[position]}:url.includes('/history?')?{positions:[position]}:{};
 vm.runInContext(js,vm.createContext({document,window,navigator:nav,fetch:async(url,opt)=>{requests.push({url,opt});if(challenge&&url.endsWith('/login')&&!JSON.parse(opt.body).secondFactor)return {ok:false,status:428};return url.endsWith('/logout')?{ok:true,status:204}:{ok:true,status:200,json:async()=>data(url)};},Date,URLSearchParams,Intl}));
 return {el,events,docEvents,document,nav,requests,tick:()=>tick(),consent:v=>consent=v,async login(){el('email').value='fixture@example.test';el('password').value='test-only';await el('loginForm').events.submit({preventDefault(){}});}};
}
test('iOS portal install metadata does not advertise native/offline tracking',()=>{
 assert.match(html,/viewport-fit=cover/);
 assert.match(html,/apple-touch-icon/);
 assert.match(html,/Añadir a pantalla de inicio/);
 assert.match(html,/No es una aplicación nativa/);
 assert.equal(manifest.display,'standalone');
 assert.equal(manifest.start_url,'/api/customer/portal');
});
test('only explicitly approved external satellite links share the last coordinates',async()=>{
 const x=setup();await x.login();
 assert.equal(x.el('satelliteLink').hidden,false);
 assert.match(x.el('satelliteLink').href,/^https:\/\/www\.google\.com\/maps\?/);
 let blocked=false;
 const event={preventDefault(){blocked=true;}};
 x.el('satelliteLink').events.click(event);assert.equal(blocked,true);
 blocked=false;x.consent(true);x.el('satelliteLink').events.click(event);assert.equal(blocked,false);
 assert(!x.requests.some(r=>r.url.startsWith('https://')));
});
test('offline, background and pagehide clear coordinates, and pagehide revokes the session',async()=>{
 const x=setup();await x.login();assert.match(x.el('positionDetails').textContent,/10\.10/);
 x.nav.onLine=false;x.events.offline();
 assert.equal(x.el('positionDetails').textContent,'');assert.equal(x.el('satelliteLink').hidden,true);
 const n=x.requests.length;x.tick();assert.equal(x.requests.length,n);
 x.nav.onLine=true;x.document.visibilityState='hidden';x.docEvents.visibilitychange();x.tick();assert.equal(x.requests.length,n);
 x.events.pagehide();assert.equal(x.el('dashboard').hidden,true);assert.equal(x.el('auth').hidden,false);
 const logout=x.requests.at(-1);assert.equal(logout.url,'/api/customer/logout');assert.equal(logout.opt.keepalive,true);
 assert.match(logout.opt.headers.Authorization,/^Bearer [a-f0-9]{64}$/);
});
test('portal reveals factor only after server challenge and never stores the code',async()=>{
 const x=setup({challenge:true});
 assert.equal(x.el('secondFactorWrap').hidden,true);
 await x.login();assert.equal(x.el('secondFactorWrap').hidden,false);assert.equal(x.el('dashboard').hidden,true);
 x.el('secondFactor').value='123456';await x.login();
 assert.equal(JSON.parse(x.requests.findLast(r=>r.url.endsWith('/login')).opt.body).secondFactor,'123456');
 assert.equal(x.el('secondFactor').value,'');assert.equal(x.el('secondFactorWrap').hidden,true);
 assert.equal(x.el('dashboard').hidden,false);
});
