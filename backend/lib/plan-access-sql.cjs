'use strict';
// Only static, source-defined SQL identifiers may be passed to this helper.
// A managed account never gets entitlement from an unverified or expired order.
const activeOrder="status='active' AND verified_at IS NOT NULL AND renewal_at>now()";
function serviceAllowed(customer,group='tracking'){
 const planFilter=group==='fleet'?" AND o.plan_id='flota_elite_5'":group==='advanced'?" AND o.plan_id IN ('centinela_360','flota_elite_5')":"";
 return `(NOT EXISTS (SELECT 1 FROM public.paid_plan_accounts pa WHERE pa.customer_id=${customer} AND pa.managed_access) OR EXISTS (SELECT 1 FROM public.paid_plan_orders o WHERE o.customer_id=${customer} AND o.status='active' AND o.verified_at IS NOT NULL AND o.renewal_at>now()${planFilter}))`;
}
module.exports={activeOrder,serviceAllowed};
