'use strict';
const {serviceAllowed}=require('./lib/plan-access-sql.cjs');
const express=require('express');
const crypto=require('node:crypto');
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
const validToken=token=>typeof token==='string'&&/^[a-f0-9]{64}$/.test(token);
const id=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
const durations=[15,60,240];
// The token is in the URL fragment only; the browser submits it in the POST body.
// The page has no analytics, external scripts, images or automatic third-party map requests.
const shareTranslations={
 'Ubicación compartida':'Shared location',
 'Ubicación compartida temporalmente':'Temporarily shared location',
 'Consultando ubicación…':'Loading location…',
 'Actualizar':'Refresh',
 'Abrir coordenadas en mapa externo':'Open coordinates in external map',
 'El mapa externo recibe las coordenadas solo si decides abrirlo. La ubicación es el último reporte disponible, no una garantía de posición actual.':'The external map receives the coordinates only if you choose to open it. This is the last reported location, not a guarantee of the current position.',
 'El enlace venció, fue revocado o no es válido.':'This link has expired, been revoked or is invalid.',
 'El enlace venció.':'This link has expired.',
 'Disponible hasta: ':'Available until: ',
 'Todavía no hay una posición registrada.':'No position has been recorded yet.',
 'Reporte antiguo · ':'Old report · ',
 'Última posición · ':'Last reported location · ',
 'No se pudo consultar la ubicación. Intenta actualizar.':'Could not load the location. Try refreshing.',
 'Enlace no válido.':'Invalid link.'
};
function sharePage(nonce,lang='es'){
 const t=es=>lang==='en'?shareTranslations[es]||es:es;
 return `<!doctype html><html lang="${lang==='en'?'en':'es'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>GPS Ecuador · ${t('Ubicación compartida')}</title>
 <style nonce="${nonce}">body{background:#f3f7f6;color:#153b3a;font:16px system-ui,sans-serif;margin:0;padding:24px}main{max-width:440px;margin:24px auto;background:white;border:1px solid #dbe5e3;border-radius:16px;padding:24px}h1{font-size:24px;margin:0 0 18px}p{line-height:1.5}button,a{display:block;margin-top:12px;padding:12px;border-radius:8px;text-align:center;font:inherit}button{background:#07675f;color:white;border:0;width:100%;cursor:pointer}a{background:#e9f3f1;color:#075e55}a[hidden]{display:none}.muted{color:#526866;font-size:14px}</style></head><body><main><h1>GPS Ecuador</h1><p>${t('Ubicación compartida temporalmente')}</p><p id="status" role="status" aria-live="polite">${t('Consultando ubicación…')}</p><p id="point"></p><p id="expiry" class="muted"></p><button id="refresh" type="button">${t('Actualizar')}</button><a id="map" hidden target="_blank" rel="noopener noreferrer">${t('Abrir coordenadas en mapa externo')}</a><p class="muted">${t('El mapa externo recibe las coordenadas solo si decides abrirlo. La ubicación es el último reporte disponible, no una garantía de posición actual.')}</p></main>
 <script nonce="${nonce}">(()=>{const status=document.getElementById('status'),point=document.getElementById('point'),expiry=document.getElementById('expiry'),map=document.getElementById('map'),button=document.getElementById('refresh');const token=location.hash.slice(1);let busy=false,stopped=false;
 function clear(){point.textContent='';expiry.textContent='';map.hidden=true;map.removeAttribute('href');}
 function end(message){clear();stopped=true;status.textContent=message;button.disabled=true;}
 async function refresh(){if(busy||stopped||document.hidden)return;busy=true;clear();status.textContent='${t('Consultando ubicación…')}';try{
 const res=await fetch('/api/customer/share/lookup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
 if(res.status===404){end('${t('El enlace venció, fue revocado o no es válido.')}');return;}if(!res.ok)throw Error();
 const data=await res.json(),until=Date.parse(data.expiresAt);if(!Number.isFinite(until)||Date.now()>=until){end('${t('El enlace venció.')}');return;}
 expiry.textContent='${t('Disponible hasta: ')}'+new Date(until).toLocaleString();
 const p=data.position;if(!p){status.textContent='${t('Todavía no hay una posición registrada.')}';return;}
 const lat=Number(p.latitude),lon=Number(p.longitude),recorded=Date.parse(p.recordedAt);
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||!Number.isFinite(recorded))throw Error();
 status.textContent=(Date.now()-recorded>300000?'${t('Reporte antiguo · ')}':'${t('Última posición · ')}')+new Date(recorded).toLocaleString();
 point.textContent=lat.toFixed(5)+', '+lon.toFixed(5);map.href='https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lon+'#map=16/'+lat+'/'+lon;map.hidden=false;
 setTimeout(()=>{if(Date.now()>=until)end('${t('El enlace venció.')}');},Math.max(0,until-Date.now()));
 }catch(e){clear();status.textContent='${t('No se pudo consultar la ubicación. Intenta actualizar.')}';}finally{busy=false;}}
 button.addEventListener('click',refresh);if(!/^[a-f0-9]{64}$/.test(token)){end('${t('Enlace no válido.')}');return;}refresh();setInterval(refresh,30000);document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();else refresh();});})();</script></body></html>`;
}
function mountPublicShareRoutes(router,db){
 const attempts=new Map();let start=Date.now(),total=0;
 router.get('/share',(req,res)=>{
  const nonce=crypto.randomBytes(18).toString('base64');
  res.set({'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','X-Frame-Options':'DENY'});
  res.vary('Accept-Language').type('html').send(sharePage(nonce,req.acceptsLanguages('es','en')==='en'?'en':'es'));
 });
 router.post('/share/lookup',express.json({limit:'1kb'}),async(req,res)=>{
  const now=Date.now();if(now-start>=60000){start=now;total=0;attempts.clear();}
  const key=req.ip||'unknown';const count=(attempts.get(key)||0)+1;
  if(++total>600||count>60||(!attempts.has(key)&&attempts.size>=1000))return res.status(429).json({error:'Try again later'});
  attempts.set(key,count);
  if(!validToken(req.body?.token))return res.status(404).json({error:'Link unavailable'});
  try{
   const r=await db.query(`SELECT s.expires_at,p.latitude,p.longitude,p.recorded_at
    FROM vehicle_location_shares s JOIN customer_accounts a ON a.id=s.customer_id AND a.active AND ${serviceAllowed('s.customer_id')}
    LEFT JOIN LATERAL (SELECT latitude,longitude,recorded_at FROM positions WHERE vehicle_id=s.vehicle_id AND recorded_at<=now()+interval '30 seconds' ORDER BY recorded_at DESC LIMIT 1) p ON true
    WHERE s.token_hash=$1 AND s.expires_at>now()`,[hash(req.body.token)]);
   if(!r.rowCount)return res.status(404).json({error:'Link unavailable'});
   const row=r.rows[0];const lat=Number(row.latitude),lon=Number(row.longitude);
   const position=row.recorded_at!=null&&row.latitude!=null&&row.longitude!=null&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?
    {latitude:lat,longitude:lon,recordedAt:row.recorded_at}:null;
   res.json({expiresAt:row.expires_at,position});
  }catch(e){console.error('Shared location lookup failed',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}
 });
}
function mountPrivateShareRoutes(router,db){
 const safe=handler=>async(req,res)=>{try{await handler(req,res);}catch(e){if(e.code==='23503')return res.status(404).json({error:'Vehicle not available'});console.error('Share management failed',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}};
 router.get('/location-shares',safe(async(req,res)=>{
  const r=await db.query('SELECT id,vehicle_id,expires_at FROM vehicle_location_shares WHERE customer_id=$1 AND expires_at>now() ORDER BY id DESC LIMIT 5',[req.customerId]);
  res.json({shares:r.rows.map(x=>({id:Number(x.id),vehicleId:Number(x.vehicle_id),expiresAt:x.expires_at}))});
 }));
 router.post('/location-shares',express.json({limit:'1kb'}),safe(async(req,res)=>{
  const {vehicleId,minutes,consent}=req.body||{};
  if(!id(vehicleId)||!durations.includes(minutes)||consent!==true)return res.status(400).json({error:'Invalid share or missing consent'});
  const c=await db.connect();
  try{
   await c.query('BEGIN');
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['location-share:'+req.customerId]);
   const active=await c.query('SELECT 1 FROM customer_accounts WHERE id=$1 AND active FOR SHARE',[req.customerId]);
   if(!active.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Vehicle not available'});}
   const access=await c.query('SELECT 1 FROM customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[req.customerId,vehicleId]);
   if(!access.rowCount){await c.query('ROLLBACK');return res.status(404).json({error:'Vehicle not available'});}
   await c.query('DELETE FROM vehicle_location_shares WHERE customer_id=$1 AND expires_at<=now()',[req.customerId]);
   const count=await c.query('SELECT count(*)::int AS total FROM vehicle_location_shares WHERE customer_id=$1',[req.customerId]);
   if(count.rows[0].total>=5){await c.query('ROLLBACK');return res.status(409).json({error:'Active share limit reached'});}
   const token=crypto.randomBytes(32).toString('hex');
   const result=await c.query("INSERT INTO vehicle_location_shares(customer_id,vehicle_id,token_hash,expires_at) VALUES($1,$2,$3,now()+($4::integer * interval '1 minute')) RETURNING id,expires_at",[req.customerId,vehicleId,hash(token),minutes]);
   await c.query('COMMIT');res.status(201).json({id:Number(result.rows[0].id),token,expiresAt:result.rows[0].expires_at});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }));
 router.delete('/location-shares/:id',safe(async(req,res)=>{
  if(!/^\d{1,15}$/.test(req.params.id)||!id(Number(req.params.id)))return res.status(400).json({error:'Invalid share'});
  const r=await db.query('DELETE FROM vehicle_location_shares WHERE customer_id=$1 AND id=$2',[req.customerId,Number(req.params.id)]);
  if(!r.rowCount)return res.status(404).json({error:'Link unavailable'});res.status(204).end();
 }));
}
module.exports={mountPublicShareRoutes,mountPrivateShareRoutes,sharePage};
