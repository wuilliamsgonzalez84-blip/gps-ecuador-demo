'use strict';
const express=require('express');
const crypto=require('node:crypto');
const path=require('node:path');
const {mountOperationsRoutes}=require('./operations-routes.cjs');
const {mountAlertRoutes}=require('./alert-routes.cjs');
const {mountVehicleServiceRoutes}=require('./vehicle-service-routes.cjs');
const {mountSetupRoute,mountCommercialRoutes}=require('./commercial-routes.cjs');
const {mountPublicShareRoutes,mountPrivateShareRoutes}=require('./share-routes.cjs');
const {mountRecoveryRoutes}=require('./recovery-routes.cjs');
const {mountSignupRoutes}=require('./signup-routes.cjs');
const {entitlements,requiredFeature}=require('./plan-access.cjs');
const {mountPushRoutes}=require('./push-routes.cjs');
const {loginWithMfa,mountMfaRoutes}=require('./mfa-routes.cjs');
const {keyFromEnv}=require('./lib/mfa.cjs');
const {mountFleetAccessRoutes}=require('./fleet-access-routes.cjs');
const {stripeTestProvider,mountBillingPublic,mountBillingPrivate}=require('./billing-routes.cjs');
const {configuredPaidProviders,mountPaidPublic,mountPaidPrivate}=require('./paid-plans.cjs');
const {promisify}=require('node:util');
const scrypt=promisify(crypto.scrypt);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
async function verify(password,stored){const [salt,expected]=String(stored).split(':');if(!salt||!expected||!/^[a-f0-9]{128}$/.test(expected))return false;const actual=await scrypt(password,Buffer.from(salt,'hex'),64);return crypto.timingSafeEqual(actual,Buffer.from(expected,'hex'))}
function createCustomerRoutes(db,options={}){
  const router=express.Router();
  const mfaKey=options.mfaKey===undefined?keyFromEnv():options.mfaKey;
  router.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next()});
  router.get('/portal',(_req,res)=>{
    res.set({'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Robots-Tag':'noindex, nofollow','Permissions-Policy':'geolocation=(), camera=(), microphone=()'});
    res.sendFile(path.join(__dirname,'customer-portal.html'));
  });
  router.get('/portal.js',(_req,res)=>{res.type('application/javascript').sendFile(path.join(__dirname,'customer-portal.js'));});
  router.get('/portal.webmanifest',(_req,res)=>{res.type('application/manifest+json').sendFile(path.join(__dirname,'customer-portal.webmanifest'));});
  router.get('/portal-icon.png',(_req,res)=>{res.type('image/png').sendFile(path.join(__dirname,'customer-portal-icon.png'));});
  const billing=options.billingProvider===undefined?stripeTestProvider():options.billingProvider;
  mountBillingPublic(router,db,billing);
  const paid=options.paidProviders??configuredPaidProviders();
  mountPaidPublic(router,db,paid.stripe);
  mountSetupRoute(router,db);
  mountRecoveryRoutes(router,db,options.recoveryMailer);
  mountSignupRoutes(router,db,{enabled:options.signupEnabled,send:options.signupMailer??options.recoveryMailer});
  mountPublicShareRoutes(router,db);
  router.post('/login',express.json({limit:'4kb'}),async(req,res)=>{
    const {email,password,secondFactor}=req.body||{};
    if(typeof email!=='string'||email.length>254||typeof password!=='string'||password.length>1024||(secondFactor!==undefined&&(typeof secondFactor!=='string'||secondFactor.length>40)))return res.status(400).json({error:'Invalid credentials'});
    try{
      const result=await loginWithMfa(db,{email,password,secondFactor},verify,mfaKey);
      return res.status(result.status).json(result.body);
    }catch(e){console.error('Customer login error',e.code||e.message);return res.status(503).json({error:'Service unavailable'})}
  });
  async function auth(req,res,next){
    const h=req.get('authorization')||'';
    if(!/^Bearer [a-f0-9]{64}$/.test(h))return res.status(401).json({error:'Unauthorized'});
    try{
      const r=await db.query('SELECT s.id,s.customer_id,a.role,pa.managed_access,(SELECT plan_id FROM paid_plan_orders WHERE customer_id=s.customer_id AND status=\'active\' AND verified_at IS NOT NULL AND renewal_at>now() LIMIT 1) AS active_plan FROM customer_sessions s JOIN customer_accounts a ON a.id=s.customer_id LEFT JOIN paid_plan_accounts pa ON pa.customer_id=a.id WHERE s.token_hash=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND a.active=true',[hash(h.slice(7))]);
      if(!r.rows.length)return res.status(401).json({error:'Unauthorized'});
      req.customerId=r.rows[0].customer_id;req.sessionId=r.rows[0].id;req.customerRole=r.rows[0].role;req.entitlements=entitlements(r.rows[0],req.customerRole);next();
    }catch(e){console.error('Session lookup error',e.code||e.message);res.status(503).json({error:'Service unavailable'})}
  }
  router.use(auth);
  router.get('/entitlements',(req,res)=>res.json(req.entitlements));
  router.use((req,res,next)=>{if(req.entitlements.managed&&/^\/billing(?:\/|$)/i.test(req.path))return res.status(403).json({error:'Use commercial paid plans',code:'PLAN_REQUIRED'});const feature=requiredFeature(req.path,req.method);if(feature&&!req.entitlements[feature])return res.status(403).json({error:'Active subscription with this feature required',code:'PLAN_REQUIRED'});next();});
  mountMfaRoutes(router,db,verify,mfaKey);
  mountPrivateShareRoutes(router,db);
  mountPushRoutes(router,db,options.pushEnabled===true);
  mountFleetAccessRoutes(router,db);
  mountBillingPrivate(router,db,billing);
  mountPaidPrivate(router,db,paid);
  mountAlertRoutes(router,db);
  mountOperationsRoutes(router,db);
  mountVehicleServiceRoutes(router,db);
  mountCommercialRoutes(router,db);
  router.get('/me',(req,res)=>res.json({role:req.customerRole}));
  function adminOnly(req,res,next){if(req.customerRole!=='admin')return res.status(403).json({error:'Forbidden'});next()}
  router.get('/admin/summary',adminOnly,async(req,res)=>{
    try{
      const r=await db.query("SELECT (SELECT count(*) FROM customer_accounts WHERE active) AS accounts,(SELECT count(*) FROM vehicles) AS vehicles,gps_admin_device_count($1) AS devices,(SELECT count(*) FROM positions) AS positions",[req.customerId]);
      const row=r.rows[0];res.json({accounts:Number(row.accounts),vehicles:Number(row.vehicles),devices:Number(row.devices),positions:Number(row.positions)});
    }catch(e){console.error('Admin summary error',e.code);res.status(503).json({error:'Service unavailable'})}
  });
  router.get('/admin/accounts',adminOnly,async(req,res)=>{
    try{const r=await db.query("SELECT a.id,a.email,a.active,a.role,count(v.vehicle_id)::int AS assigned FROM customer_accounts a LEFT JOIN customer_vehicle_access v ON v.customer_id=a.id GROUP BY a.id ORDER BY a.id LIMIT 500");res.json({accounts:r.rows.map(x=>({id:Number(x.id),email:x.email,active:x.active,role:x.role,assigned:x.assigned}))});}
    catch(e){console.error('Admin list error',e.code);res.status(503).json({error:'Service unavailable'})}
  });
  router.post('/logout',async(req,res)=>{try{await db.query('UPDATE customer_sessions SET revoked_at=now() WHERE id=$1 AND customer_id=$2',[req.sessionId,req.customerId]);res.status(204).end()}catch{res.status(503).json({error:'Service unavailable'})}});
  // No tokens, IP addresses or device identifiers are returned; only the current account's session times.
  router.get('/sessions',async(req,res)=>{
    try{
      const r=await db.query("SELECT id,created_at,expires_at FROM customer_sessions WHERE customer_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 100",[req.customerId]);
      res.json({sessions:r.rows.map(s=>({createdAt:s.created_at,expiresAt:s.expires_at,current:String(s.id)===String(req.sessionId)}))});
    }catch(e){console.error('Session list error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}
  });
  router.post('/sessions/revoke-others',express.json({limit:'1kb'}),async(req,res)=>{
    if(req.body?.consent!==true)return res.status(400).json({error:'Explicit consent required'});
    try{
      const r=await db.query("UPDATE customer_sessions SET revoked_at=now() WHERE customer_id=$1 AND id<>$2 AND revoked_at IS NULL AND expires_at>now()",[req.customerId,req.sessionId]);
      res.json({revoked:r.rowCount});
    }catch(e){console.error('Session revoke error',e.code||'unknown');res.status(503).json({error:'Service unavailable'});}
  });
  router.get('/vehicles',async(req,res)=>{
    try{const r=await db.query('SELECT v.id,v.name,a.display_name,a.map_icon,(a.customer_id IS NOT NULL) AS can_customize FROM vehicles v LEFT JOIN customer_vehicle_access a ON a.vehicle_id=v.id AND a.customer_id=$1 WHERE (EXISTS (SELECT 1 FROM customer_vehicle_access a WHERE a.vehicle_id=v.id AND a.customer_id=$1) OR EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.id=$1 AND ca.active=true AND ca.role=\'admin\')) ORDER BY v.id',[req.customerId]);res.json({vehicles:r.rows.map(x=>({id:Number(x.id),name:x.display_name??x.name,originalName:x.name,customName:x.display_name??null,icon:x.map_icon??'default',canCustomize:x.can_customize===true}))})}catch(e){console.error('Customer vehicles error',e.code||e.message);res.status(503).json({error:'Service unavailable'})}
  });
  // Personal metadata is tied to the private assignment and removed automatically on revocation.
  router.put('/vehicles/:id/preferences',express.json({limit:'2kb'}),async(req,res)=>{
    const vehicleId=Number(req.params.id),{name,icon}=req.body||{};
    if(!/^\d{1,15}$/.test(req.params.id)||!Number.isSafeInteger(vehicleId)||vehicleId<=0||
      !(name===null||(typeof name==='string'&&name.trim().length>=1&&name.trim().length<=60&&!/[\u0000-\u001f\u007f]/.test(name)))||
      !['default','car','pickup','motorcycle','truck'].includes(icon))return res.status(400).json({error:'Invalid preferences'});
    try{
      const r=await db.query('UPDATE customer_vehicle_access SET display_name=$3,map_icon=$4 WHERE customer_id=$1 AND vehicle_id=$2 RETURNING vehicle_id',[req.customerId,vehicleId,name===null?null:name.trim(),icon]);
      if(!r.rowCount)return res.status(404).json({error:'Vehicle not found'});
      res.status(204).end();
    }catch(e){console.error('Vehicle preferences error',e.code||'unknown');res.status(503).json({error:'Service unavailable'})}
  });
  router.get('/positions',async(req,res)=>{
    try{const r=await db.query('SELECT DISTINCT ON (p.vehicle_id) p.vehicle_id,p.latitude,p.longitude,p.recorded_at,p.speed_kmh,p.heading_degrees,p.ignition_on,p.movement_detected,p.external_mv,p.internal_mv FROM positions p WHERE (EXISTS (SELECT 1 FROM customer_vehicle_access a WHERE a.vehicle_id=p.vehicle_id AND a.customer_id=$1) OR EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.id=$1 AND ca.active=true AND ca.role=\'admin\')) ORDER BY p.vehicle_id,p.recorded_at DESC',[req.customerId]);res.json({positions:r.rows.map(x=>({vehicleId:Number(x.vehicle_id),latitude:x.latitude,longitude:x.longitude,recordedAt:x.recorded_at,speedKmh:x.speed_kmh??null,headingDegrees:x.heading_degrees??null,ignitionOn:x.ignition_on??null,movementDetected:x.movement_detected??null,externalMv:x.external_mv??null,internalMv:x.internal_mv??null}))})}catch(e){console.error('Customer positions error',e.code||e.message);res.status(503).json({error:'Service unavailable'})}
  });
  // Explicit, customer-authorized phone location upload; never accepts another customer's vehicle.
  router.post('/phone-position',express.json({limit:'2kb'}),async(req,res)=>{
    const {vehicleId,latitude,longitude,recordedAt}=req.body||{};
    const id=Number(vehicleId),lat=Number(latitude),lon=Number(longitude);
    const timestamp=typeof recordedAt==='string'?Date.parse(recordedAt):NaN;
    if(!Number.isSafeInteger(id)||id<=0||typeof latitude!=='number'||typeof longitude!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||!Number.isFinite(timestamp)||Math.abs(Date.now()-timestamp)>300000)return res.status(400).json({error:'Invalid position'});
    try{
      const r=await db.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at) SELECT $1,$2,$3,$4 WHERE EXISTS (SELECT 1 FROM customer_vehicle_access WHERE customer_id=$5 AND vehicle_id=$1) RETURNING vehicle_id',[id,lat,lon,new Date(timestamp),req.customerId]);
      if(!r.rowCount)return res.status(403).json({error:'Vehicle not permitted'});
      return res.status(201).json({stored:true});
    }catch(e){console.error('Phone position error',e.code||e.message);return res.status(503).json({error:'Service unavailable'})}
  });
  router.get('/history',async(req,res)=>{
    const vehicleId=Number(req.query.vehicleId),from=String(req.query.from||''),to=String(req.query.to||'');
    const start=Date.parse(from),end=Date.parse(to);
    if(!Number.isSafeInteger(vehicleId)||vehicleId<=0||!/^\d{4}-\d{2}-\d{2}T/.test(from)||!/^\d{4}-\d{2}-\d{2}T/.test(to)||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>31*86400000)return res.status(400).json({error:'Invalid vehicle or date range'});
    try{
      const r=await db.query('SELECT p.latitude,p.longitude,p.recorded_at,p.speed_kmh,p.heading_degrees,p.ignition_on,p.movement_detected,p.external_mv,p.internal_mv FROM positions p WHERE (EXISTS (SELECT 1 FROM customer_vehicle_access a WHERE a.vehicle_id=p.vehicle_id AND a.customer_id=$1) OR EXISTS (SELECT 1 FROM customer_accounts ca WHERE ca.id=$1 AND ca.active=true AND ca.role=\'admin\')) AND p.vehicle_id=$2 AND p.recorded_at >= $3 AND p.recorded_at < $4 ORDER BY p.recorded_at DESC LIMIT 500',[req.customerId,vehicleId,new Date(start),new Date(end)]);
      res.json({vehicleId,positions:r.rows.map(x=>({latitude:x.latitude,longitude:x.longitude,recordedAt:x.recorded_at,speedKmh:x.speed_kmh??null,headingDegrees:x.heading_degrees??null,ignitionOn:x.ignition_on??null,movementDetected:x.movement_detected??null,externalMv:x.external_mv??null,internalMv:x.internal_mv??null}))});
    }catch(e){console.error('Customer history error',e.code||e.message);res.status(503).json({error:'Service unavailable'})}
  });
  return router;
}
module.exports=createCustomerRoutes;
