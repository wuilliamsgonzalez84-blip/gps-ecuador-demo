// Exercise the actual inline map script with a minimal DOM and Leaflet double.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../app/src/main/java/ec/gpsecuador/mobile/VehicleMapActivity.kt'),'utf8');
const script = source.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
function setup(language="es") {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id,{textContent:'',hidden:true,value:'0',appendChild(){},disabled:false,attrs:{},setAttribute(name,value){this.attrs[name]=value;}});
    return elements.get(id);
  };
  const layers = [];
  function layer() {
    const obj = {items:[],addTo(parent){parent.items?.push(this);return this;},clearLayers(){this.items=[];},bindPopup(){return this;}};
    layers.push(obj);return obj;
  }
  const map = {setView(){return this;},distance(a,b){return Math.hypot(a[0]-b[0],a[1]-b[1])*111000;},fitBounds(){},panTo(){},invalidateSize(){}};
  let tick;
  const ctx = vm.createContext({document:{documentElement:{lang:language},getElementById:el,querySelector:el,createElement:()=>({appendChild(){}})},L:{map:()=>map,tileLayer:layer,layerGroup:layer,circleMarker:layer,polyline:layer},setInterval(fn){tick=fn;return 1;},clearInterval(){tick=null;}});
  vm.runInContext(script,ctx);
  return {ctx,el,tick:()=>tick?.(),isPlaying:()=>!!tick,layers};
}
const coords = [
 {lat:25.7,lon:-80.2,time:'2026-12-15T10:00:00Z'},
 {lat:25.7001,lon:-80.2,time:'2026-12-15T10:00:15Z'},
 {lat:25.701,lon:-80.2,time:'2026-12-15T11:00:00Z'}
];
test('history playback advances and stops at final recorded point',()=>{
 const {ctx,el,tick,isPlaying}=setup();
 ctx.renderRoute(JSON.stringify(coords),false);
 assert.equal(el('replay').hidden,false);
 assert.equal(el('seek').max,'2');
 assert.match(el('replayTime').textContent,/Punto 1 \/ 3/);
 el('play').onclick();assert.ok(isPlaying());tick();tick();
 assert.match(el('replayTime').textContent,/Punto 3 \/ 3/);
 assert.equal(isPlaying(),false);
 assert.match(el('.notice').textContent,/1 saltos/);
});
test('new history clears previous playback, empty and malformed results do not retain points',()=>{
 const {ctx,el,isPlaying}=setup();
 ctx.renderRoute(JSON.stringify(coords),true);
 assert.match(el('.notice').textContent,/limitado a 500/);
 el('play').onclick();
 ctx.renderRoute(JSON.stringify([{lat:999,lon:2,time:''}]),false);
 assert.equal(isPlaying(),false);
 assert.equal(el('replay').hidden,true);
 assert.match(el('.notice').textContent,/Sin posiciones/);
});
test('manual seek pauses replay; one-point history cannot play',()=>{
 const {ctx,el,isPlaying}=setup();
 ctx.renderRoute(JSON.stringify(coords),false);
 el('play').onclick();el('seek').value='2';el('seek').oninput();
 assert.equal(isPlaying(),false);
 assert.match(el('replayTime').textContent,/Punto 3 \/ 3/);
 ctx.renderRoute(JSON.stringify(coords.slice(0,1)),false);
 assert.equal(el('play').disabled,true);
 el('play').onclick();assert.equal(isPlaying(),false);
});
test('old or future telemetry does not count as a recent report',()=>{
 const {ctx}=setup();
 assert.match(ctx.lastSeen('2020-01-01T00:00:00Z').label,/Sin reporte reciente/);
 assert.match(ctx.lastSeen(new Date(Date.now()+300000).toISOString()).label,/verificar/);
 assert.match(ctx.lastSeen('invalid').label,/desconocida/);
 assert.match(ctx.lastSeen(new Date().toISOString()).label,/reciente/);
});

test('motion and heading require actual current telemetry; zero is a real reading',()=>{
 const {ctx}=setup();
 const now=new Date().toISOString(), old='2020-01-01T00:00:00Z';
 assert.match(ctx.motionLabel(now,0),/Detenido/);
 assert.match(ctx.motionLabel(now,42),/En movimiento/);
 assert.match(ctx.motionLabel(now,null),/sin telemetría/);
 assert.match(ctx.motionLabel(old,42),/desconocido/);
 assert.match(ctx.headingLabel(0),/N \(0°\)/);
 assert.match(ctx.headingLabel(135),/SE/);
 assert.match(ctx.headingLabel(null),/no disponible/);
 assert.match(ctx.headingLabel(360),/no disponible/);
});

test('English map labels change with the app language and keep telemetry semantics',()=>{
 const {ctx,el}=setup('en');
 ctx.renderRoute(JSON.stringify(coords),false);
 assert.match(el('replayTime').textContent,/Point 1 \/ 3/);
 assert.match(ctx.headingLabel(270),/Reported heading: W/);
 assert.match(ctx.motionLabel(new Date().toISOString(),0),/Stopped at latest report/);
});

test('replay exposes point count, disables unavailable controls and suppresses repeated announcements',()=>{
 const {ctx,el,tick}=setup('en');
 ctx.renderRoute(JSON.stringify(coords),false);
 assert.equal(el('prev').disabled,true);
 assert.equal(el('next').disabled,false);
 assert.equal(el('seek').attrs['aria-valuetext'],'Point 1 of 3');
 el('play').onclick();
 assert.equal(el('replayTime').attrs['aria-live'],'off');
 tick();tick();
 assert.equal(el('next').disabled,true);
 assert.equal(el('prev').disabled,false);
 assert.equal(el('seek').attrs['aria-valuetext'],'Point 3 of 3');
 assert.equal(el('replayTime').attrs['aria-live'],'polite');
 ctx.clearPrivateData();
 assert.equal(el('replay').hidden,true);
});
