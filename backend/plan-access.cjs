'use strict';
const {findPlan}=require('./paid-plan-providers.cjs');
const {activeOrder,serviceAllowed}=require('./lib/plan-access-sql.cjs');
const activePlan=(row)=>row?.active_plan?findPlan(row.active_plan):undefined;
function entitlements(row,role='customer'){
 const managed=role==='customer'&&row?.managed_access===true;
 if(!managed)return {managed:false,active:true,planId:null,vehicleLimit:null,tracking:true,advanced:true,fleet:true};
 const plan=activePlan(row);
 return {managed:true,active:!!plan,planId:plan?.id??null,vehicleLimit:plan?.vehicles??0,tracking:!!plan,advanced:!!plan&&plan.id!=='ruta_esencial',fleet:plan?.id==='flota_elite_5'};
}
function requiredFeature(path,method='GET'){
 // Allow users to remove rules, registrations and shares even after expiration.
 if(method==='DELETE')return null;
 const root=path.split('/')[1]?.toLowerCase();
 if(['positions','history','phone-position','trip-summary','location-shares'].includes(root))return 'tracking';
 if(['alert-rules','alerts','operations','push-settings'].includes(root))return 'advanced';
 if(['fleets','maintenance','driver-assignments','report-subscriptions','scheduled-reports'].includes(root))return 'fleet';
 return null;
}
async function checkVehicleAssignment(c,customerId,vehicleId){
 // Caller already holds the customer account row lock, serializing admin assignments.
 const a=await c.query('SELECT managed_access FROM paid_plan_accounts WHERE customer_id=$1 FOR UPDATE',[customerId]);
 if(a.rows[0]?.managed_access!==true)return true;
 const exists=await c.query('SELECT 1 FROM customer_vehicle_access WHERE customer_id=$1 AND vehicle_id=$2',[customerId,vehicleId]);
 if(exists.rowCount)return true;
 const o=await c.query('SELECT plan_id FROM paid_plan_orders WHERE customer_id=$1 AND '+activeOrder+' FOR SHARE',[customerId]);
 const plan=findPlan(o.rows[0]?.plan_id);
 if(!plan)return false;
 const n=await c.query('SELECT count(*)::int AS assigned FROM customer_vehicle_access WHERE customer_id=$1',[customerId]);
 return Number(n.rows[0].assigned)<plan.vehicles;
}
module.exports={activeOrder,entitlements,requiredFeature,checkVehicleAssignment,serviceAllowed};
