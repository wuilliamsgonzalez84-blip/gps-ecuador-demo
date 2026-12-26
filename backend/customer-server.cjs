'use strict';
/* Isolated customer API entrypoint. Does not replace the existing GPS receiver or API. */
const express = require('express');
const crypto = require('node:crypto');
const {Pool} = require('pg');
const customerRoutes = require('./customer-routes.cjs');
const {createFcmSender,dispatchPush}=require('./push-routes.cjs');
const {generateDueReports}=require('./vehicle-service-routes.cjs');
const {configuredPaidProviders,reconcilePaidPlans}=require('./paid-plans.cjs');
const required=['PGHOST','PGDATABASE','PGUSER','PGPASSWORD'];
if(required.some(k=>!process.env[k])) throw Error('Missing PostgreSQL configuration');
const port=Number(process.env.CUSTOMER_API_PORT||8091);
if(!Number.isInteger(port)||port<1||port>65535) throw Error('Invalid CUSTOMER_API_PORT');
const db=new Pool({
 host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),
 database:process.env.PGDATABASE,user:process.env.PGUSER,
 password:process.env.PGPASSWORD,max:5,connectionTimeoutMillis:3000
});
const app=express();
app.disable('x-powered-by');
app.set('trust proxy','loopback');
app.use((_req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next();});
app.get(['/health','/api/health'],async(_req,res)=>{
  try {await db.query('SELECT 1');res.json({status:'ok'});}
  catch {res.status(503).json({status:'unavailable'});}
});
// Single-process, bounded login throttling. Trust only the local reverse proxy.
const windowMs=5*60*1000;
const attempts=new Map();
let globalStart=Date.now(),globalCount=0;
const gc=setInterval(()=>{const now=Date.now();for(const [k,v] of attempts)if(now>=v.until)attempts.delete(k);},60000);gc.unref();
function limited(key,max,now){
  let item=attempts.get(key);
  if(!item||now>=item.until){if(!item&&attempts.size>=10000)return true;item={count:0,until:now+windowMs};attempts.set(key,item);}
  item.count++;return item.count>max;
}
app.post(['/api/customer/login','/api/customer/setup-password'],express.json({limit:'4kb'}),(req,res,next)=>{
  const now=Date.now();
  if(now-globalStart>=windowMs){globalStart=now;globalCount=0;}
  globalCount++;
  const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase().slice(0,254):'';
  const emailKey=crypto.createHash('sha256').update(email).digest('hex');
  if(globalCount>500||limited('ip:'+req.ip,30,now)||(req.path.endsWith('/login')&&limited('account:'+emailKey,12,now))){
    res.set('Retry-After','300');return res.status(429).json({error:'Try again later'});
  }
  next();
});
let sender=null;try{sender=createFcmSender();}catch{console.error('Push configuration unavailable');}
const paidProviders=configuredPaidProviders();
app.use('/api/customer',customerRoutes(db,{pushEnabled:!!sender,paidProviders}));
let reconciling=false;const billingTimer=setInterval(async()=>{if(reconciling)return;reconciling=true;try{await reconcilePaidPlans(db,paidProviders);}catch{console.error('Paid billing reconciliation unavailable');}finally{reconciling=false;}},60000);billingTimer.unref();
let dispatching=false;const pushTimer=setInterval(async()=>{if(!sender||dispatching)return;dispatching=true;try{await dispatchPush(db,sender);}catch{console.error('Push dispatch unavailable');}finally{dispatching=false;}},15000);pushTimer.unref();
let generatingReports=false;
async function reportsTick(){if(generatingReports)return;generatingReports=true;try{await generateDueReports(db);}catch{console.error('Scheduled reports unavailable');}finally{generatingReports=false;}}
const reportTimer=setInterval(reportsTick,300000);reportTimer.unref();
app.use((_req,res)=>res.status(404).json({error:'Not found'}));
app.use((err,_req,res,_next)=>res.status(err?.status===413?413:400).json({error:'Invalid request'}));
const server=app.listen(port,'127.0.0.1',()=>console.log('Customer API on localhost:'+port));
server.requestTimeout=10000;
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>db.end().then(()=>process.exit(0))));
