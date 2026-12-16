'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require('node:path').join(__dirname,'../app/src/main/java/ec/gpsecuador/mobile/AlertsPanel.kt'),'utf8');
const raw=src.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
const js=raw.replace('$centerLat','25').replace('$centerLon','-80').replace('$zoom','15').replace('$radius','300');
test('map center stays unset until explicit tap; circle moves with second tap',()=>{
 let tap,ring,updates=0;
 const map={setView(){return this},on(name,fn){assert.equal(name,'click');tap=fn}};
 const note={textContent:''};
 const ctx={window:{},document:{getElementById(){return note}},L:{map:()=>map,
  tileLayer:()=>({addTo(){}}),
  circle(p,style){assert.equal(style.radius,300);ring=p;return {addTo(){return this},setLatLng(x){ring=x;updates++}};}
 }};
 vm.runInNewContext(js,ctx);
 assert.equal(ctx.window.chosenCenter,null);
 tap({latlng:{wrap:()=>({lat:25.5,lng:-80.5})}});
 assert.deepEqual(Array.from(ctx.window.chosenCenter),[25.5,-80.5]);assert.equal(ring.lat,25.5);
 tap({latlng:{wrap:()=>({lat:25.6,lng:-80.6})}});
 assert.equal(updates,1);assert.deepEqual(Array.from(ctx.window.chosenCenter),[25.6,-80.6]);
 assert.match(note.textContent,/25.60000/);
});
test('missing map library does not invent selected coordinates',()=>{
 const ctx={window:{}};vm.runInNewContext(js,ctx);assert.equal(ctx.window.chosenCenter,null);
});
