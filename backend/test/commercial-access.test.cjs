'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {entitlements,requiredFeature,checkVehicleAssignment,serviceAllowed}=require('../plan-access.cjs');
test('legacy accounts and administrators retain original permissions; self-signups require verified active plan',()=>{
 assert.equal(entitlements({},'customer').tracking,true);
 assert.equal(entitlements({managed_access:true},'admin').fleet,true);
 const pending=entitlements({managed_access:true});
 assert.equal(pending.tracking,false);assert.equal(pending.vehicleLimit,0);
 const essential=entitlements({managed_access:true,active_plan:'ruta_esencial'});
 assert.equal(essential.tracking,true);assert.equal(essential.advanced,false);assert.equal(essential.vehicleLimit,1);
 const sentinel=entitlements({managed_access:true,active_plan:'centinela_360'});
 assert.equal(sentinel.advanced,true);assert.equal(sentinel.fleet,false);assert.equal(sentinel.vehicleLimit,1);
 const fleet=entitlements({managed_access:true,active_plan:'flota_elite_5'});
 assert.equal(fleet.fleet,true);assert.equal(fleet.vehicleLimit,5);
 assert.equal(entitlements({managed_access:true,active_plan:'unknown'}).active,false);
});
test('route feature checks preserve billing, support, delegated fleet access and cleanup',()=>{
 assert.equal(requiredFeature('/positions'),'tracking');
 assert.equal(requiredFeature('/history'),'tracking');
 assert.equal(requiredFeature('/operations/driving'),'advanced');
 assert.equal(requiredFeature('/alert-rules','POST'),'advanced');
 assert.equal(requiredFeature('/maintenance/23/complete','POST'),'fleet');
 assert.equal(requiredFeature('/report-subscriptions'),'fleet');
 assert.equal(requiredFeature('/alert-rules/23','DELETE'),null);
 assert.equal(requiredFeature('/paid-plans/stripe/portal','POST'),null);
 assert.equal(requiredFeature('/support/tickets','POST'),null);
 assert.equal(requiredFeature('/fleet-access/23/positions'),null);
 assert.match(serviceAllowed('p.customer_id','fleet'),/o\.status='active'.*o\.verified_at IS NOT NULL.*o\.renewal_at>now\(\).*o\.plan_id='flota_elite_5'/);
});
test('assignment capacity uses paid plan limit and preserves idempotent assignments',async()=>{
 function fixture({managed=true,existing=false,plan,assigned=0}){
  return {query:async sql=>{
   if(sql.includes('paid_plan_accounts'))return {rows:[{managed_access:managed}]};
   if(sql.startsWith('SELECT 1 FROM customer_vehicle_access'))return {rowCount:existing?1:0};
   if(sql.includes('paid_plan_orders'))return {rows:plan?[{plan_id:plan}]:[]};
   if(sql.includes('count(*)'))return {rows:[{assigned}]};
   throw Error('Unexpected SQL');
  }};
 }
 assert.equal(await checkVehicleAssignment(fixture({managed:false}),1,1),true);
 assert.equal(await checkVehicleAssignment(fixture({}),1,1),false);
 assert.equal(await checkVehicleAssignment(fixture({existing:true}),1,1),true);
 assert.equal(await checkVehicleAssignment(fixture({plan:'ruta_esencial',assigned:0}),1,1),true);
 assert.equal(await checkVehicleAssignment(fixture({plan:'ruta_esencial',assigned:1}),1,2),false);
 assert.equal(await checkVehicleAssignment(fixture({plan:'flota_elite_5',assigned:4}),1,5),true);
 assert.equal(await checkVehicleAssignment(fixture({plan:'flota_elite_5',assigned:5}),1,6),false);
});
