'use strict';
(()=>{
 const base='/api/customer',el=id=>document.getElementById(id);
 let token=null,epoch=0,busy=false;
 const online=()=>typeof navigator==='undefined'||navigator.onLine!==false;
 const visible=()=>document.visibilityState!=='hidden';
 const stamp=x=>{const d=new Date(x);return x&&Number.isFinite(+d)?d.toLocaleString('es-EC'):'No disponible';};
 const num=(x,suffix='')=>typeof x==='number'&&Number.isFinite(x)?x.toFixed(2)+suffix:'No disponible';
 const motionLabels={moving:'En movimiento',stopped:'Detenido',unknown_motion:'Movimiento desconocido',stale:'Sin posición reciente',never:'Sin posición'};
 const gpsLabels={not_registered:'Sin GPS registrado',disabled:'GPS suspendido',awaiting_fix:'En espera de posición GPS',recent_fix:'Posición GPS reciente',no_recent_fix:'Sin posición GPS reciente'};
 const labels={route_deviation:'Desviación de ruta',route_restored:'Retorno al corredor',geofence_enter:'Entrada de zona',geofence_exit:'Salida de zona',speed_exceeded:'Exceso de velocidad',gps_report_missing:'Sin reportes',gps_report_restored:'Reportes recuperados',ignition_on:'Encendido',ignition_off:'Apagado',watch_movement:'Movimiento',possible_tow:'Posible remolque',external_voltage_low:'Alimentación baja',external_voltage_restored:'Alimentación recuperada',gps_battery_low:'Batería GPS baja',gps_battery_restored:'Batería GPS recuperada',due:'Vencido',soon:'Próximo',completed:'Completado',scheduled:'Programado',odometer_unknown:'Falta odómetro'};
 function clearSignup(){if(el('signupEmail'))el('signupEmail').value='';if(el('signupNotice'))el('signupNotice').textContent='';if(el('signupSubmit'))el('signupSubmit').disabled=false;}
 function clearRecovery(){
  for(const id of ['recoveryEmail','recoveryCode','newPassword','confirmPassword'])el(id).value='';
  el('recoveryNotice').textContent='';
  for(const id of ['requestCode','resetPassword'])el(id).disabled=false;
  el('recovery').hidden=true;el('openRecovery').disabled=false;
 }
 function closeLocal(message=''){
  token=null;epoch++;busy=false;clearRecovery();clearSignup();clearPaid();el('auth').hidden=false;el('dashboard').hidden=true;el('logout').hidden=true;el('login').disabled=false;el('refresh').disabled=false;el('password').value='';el('secondFactor').value='';el('secondFactorWrap').hidden=true;el('email').value='';el('loginNotice').textContent=message;el('vehicles').replaceChildren();clearDetails();clearRouteDraft();el('driveLimit').value='100';
 }
 function clearRouteDraft(){el('routeName').value='';el('routePoints').value='';el('routeWidth').value='300';el('routeNotice').textContent='';}
 function clearDetails(){
  for(const id of ['history','alerts','maintenance','controlRows','routeRows']){el(id).textContent='';el(id).replaceChildren();}
  for(const id of ['positionStatus','positionDetails','summary','driver','notice','refreshTime','controlCounts','gpsDiagnosis','driveSummary'])el(id).textContent='';
  el('saveRoute').disabled=true;el('distance').textContent='—';for(const id of ['mapLink','satelliteLink']){el(id).hidden=true;el(id).removeAttribute('href');}el('mapPrivacy').hidden=true;
 }
 async function api(path,method='GET',body,secret=token){
  const r=await fetch(base+path,{method,cache:'no-store',credentials:'omit',redirect:'error',headers:{...(secret?{Authorization:'Bearer '+secret}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok){const e=Error('HTTP '+r.status);e.status=r.status;throw e;}
  return r.status===204?null:r.json();
 }
 function clearPaid(){el('paidOptions')?.replaceChildren();if(el('paidStatus'))el('paidStatus').textContent='Consulta tus opciones de contratación.';}
 async function refreshPaid(){
  if(!token)return;const s=token,run=epoch,status=el('paidStatus'),options=el('paidOptions');if(!status||!options)return;
  options.replaceChildren();status.textContent='Consultando…';
  try{
   const data=await api('/paid-plans/status','GET',undefined,s);if(s!==token||run!==epoch)return;
   const order=data.order,existing=order&&['pending','active','past_due'].includes(order.status);
   const labels={pending:'Pendiente de confirmación',active:'Mensualidad confirmada',past_due:'Revisar pago',expired:'Vencida',canceled:'Cancelada'};
   status.textContent=order?(labels[order.status]||order.status)+(order.renewalAt?' · Hasta '+stamp(order.renewalAt):''):'Sin suscripción registrada.';
   if(data.entitlements?.managed){status.textContent+=data.entitlements.active?' · Acceso activo · '+data.entitlements.vehicleLimit+' vehículo(s)':' · Contrata o renueva tu suscripción para habilitar el rastreo.';}
   if(order?.provider==='stripe'&&['active','past_due','canceled'].includes(order.status)){
    const manage=document.createElement('button');manage.textContent='Gestionar facturación y cancelar renovación';manage.addEventListener('click',()=>openPaid('/paid-plans/stripe/portal',undefined,'https://billing.stripe.com',manage));options.append(manage);
   }
   if(!data.eligible){status.textContent+=' · Necesitas una cuenta comercial individual activada para contratar.';return;}
   if(!data.stripeAvailable){status.textContent+=' · Compras web aún no habilitadas.';return;}
   if(existing&&(order.provider!=='stripe'||order.status!=='pending'))return;
   for(const plan of data.plans||[]){
    if(existing&&order.planId!==plan.id)continue;
    const btn=document.createElement('button'),price=(plan.monthlyCents/100).toFixed(2);
    btn.textContent=plan.name+' · USD '+price+'/mes · '+plan.vehicles+' vehículo(s)';
    btn.addEventListener('click',()=>{
     if(window.confirm('Contratar '+plan.name+' por USD '+price+' cada mes con renovación automática. Equipo, instalación y SIM/datos no incluidos. Los impuestos aplicables se muestran antes de confirmar. Puedes gestionar o cancelar la renovación desde el portal de facturación. ¿Continuar?'))
      void openPaid('/paid-plans/stripe/checkout',{planId:plan.id,expectedMonthlyCents:plan.monthlyCents,consent:true},'https://checkout.stripe.com',btn);
    });const p=document.createElement('p');p.append(btn);options.append(p);
   }
  }catch{if(s===token&&run===epoch)status.textContent='No se pudo consultar la contratación. Intenta de nuevo.';}
 }
 async function openPaid(path,body,origin,btn){
  if(!token||btn.disabled)return;const s=token,run=epoch;btn.disabled=true;
  try{const r=await api(path,'POST',body,s);if(s!==token||run!==epoch)return;const u=new URL(r.url);if(u.origin!==origin||u.username||u.password)throw Error('Invalid billing URL');window.location.assign(u.href);}
  catch{if(s===token&&run===epoch){el('paidStatus').textContent='No se pudo abrir el pago. Consulta el estado antes de volver a pagar.';btn.disabled=false;}}
 }
 el('paidRefresh')?.addEventListener('click',()=>void refreshPaid());
 function table(id,rows,empty){
  const node=el(id);node.replaceChildren();
  if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent=empty;tr.append(td);node.append(tr);return;}
  for(const row of rows){const tr=document.createElement('tr');for(const cell of row){const td=document.createElement('td');td.textContent=String(cell??'—');tr.append(td);}node.append(tr);}
 }
 async function refresh(){
  if(!token||busy||!visible())return;
  if(!online()){clearDetails();el('notice').textContent='Sin conexión. Las posiciones se actualizarán al recuperar internet.';return;}
  const run=epoch,secret=token;busy=true;el('refresh').disabled=true;clearDetails();el('notice').textContent='Consultando datos…';
  try{
   const prior=el('vehicles').value;
   const v=await api('/vehicles','GET',undefined,secret);
   if(run!==epoch)return;
   el('vehicles').replaceChildren();
   (v.vehicles||[]).forEach(x=>{const o=document.createElement('option');o.value=String(x.id);o.textContent=x.name;el('vehicles').append(o);});
   if(v.vehicles?.some(x=>String(x.id)===prior))el('vehicles').value=prior;
   else if(prior)clearRouteDraft();
   const vehicle=Number(el('vehicles').value);
   if(!vehicle){el('notice').textContent='No tienes vehículos autorizados.';return;}
   const days=Number(el('period').value),to=new Date(),from=new Date(+to-days*86400000),query=new URLSearchParams({vehicleId:String(vehicle),from:from.toISOString(),to:to.toISOString()});
   const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
   const result=await Promise.allSettled([api('/positions','GET',undefined,secret),api('/history?'+query,'GET',undefined,secret),api('/trip-summary?'+query+'&tz='+encodeURIComponent(zone),'GET',undefined,secret),api('/alerts','GET',undefined,secret),api('/maintenance','GET',undefined,secret),api('/driver-assignments?vehicleId='+vehicle,'GET',undefined,secret),api('/operations/overview','GET',undefined,secret),api('/operations/driving?vehicleId='+vehicle+'&days='+days+'&limit='+encodeURIComponent(el('driveLimit').value||'100'),'GET',undefined,secret),api('/alert-rules','GET',undefined,secret)]);
   if(run!==epoch)return;
   if(result.some(r=>r.status==='rejected'&&r.reason?.status===401)){closeLocal('Tu sesión expiró.');return;}
   // Vehicle permissions may have changed: do not preserve previous private data.
   const value=i=>result[i].status==='fulfilled'?result[i].value:null;
   const pos=value(0)?.positions?.find(x=>x.vehicleId===vehicle);
   if(pos){
    const seconds=(Date.now()-Date.parse(pos.recordedAt))/1000;
    el('positionStatus').textContent=Number.isFinite(seconds)&&seconds>=0&&seconds<=120?'Reporte reciente':'Reporte no reciente';
    el('positionDetails').textContent=stamp(pos.recordedAt)+' · '+num(pos.speedKmh,' km/h')+' · '+num(pos.latitude)+', '+num(pos.longitude);
    if(typeof pos.latitude==='number'&&typeof pos.longitude==='number'&&Math.abs(pos.latitude)<=90&&Math.abs(pos.longitude)<=180){
     el('mapLink').href='https://www.openstreetmap.org/?mlat='+encodeURIComponent(pos.latitude)+'&mlon='+encodeURIComponent(pos.longitude)+'#map=16/'+encodeURIComponent(pos.latitude)+'/'+encodeURIComponent(pos.longitude);el('mapLink').hidden=false;
     el('satelliteLink').href='https://www.google.com/maps?ll='+encodeURIComponent(pos.latitude)+','+encodeURIComponent(pos.longitude)+'&z=17&t=k';el('satelliteLink').hidden=false;el('mapPrivacy').hidden=false;
    }
   }else el('positionStatus').textContent='Sin posición disponible';
   const summary=value(2);
   if(summary){el('distance').textContent=summary.connectedSeconds>0?num(summary.distanceKm,' km'):'No disponible';el('summary').textContent=(summary.points??0)+' posiciones · '+Math.round((summary.movingSeconds??0)/60)+' min de movimiento · '+(summary.gaps??0)+' saltos omitidos'+(summary.partial?' · cobertura parcial':'');}
   else el('summary').textContent='Estadísticas no disponibles para este vehículo.';
   table('history',(value(1)?.positions||[]).map(x=>[stamp(x.recordedAt),typeof x.latitude==='number'?x.latitude.toFixed(5):'—',typeof x.longitude==='number'?x.longitude.toFixed(5):'—',num(x.speedKmh,' km/h')]),'Sin posiciones disponibles');
   table('alerts',(value(3)?.alerts||[]).filter(x=>x.vehicleId===vehicle).map(x=>[x.ruleName,labels[x.kind]||'Evento GPS',stamp(x.recordedAt)]),'Sin alertas en la página consultada');
   table('maintenance',(value(4)?.items||[]).filter(x=>x.vehicleId===vehicle).map(x=>[x.name,x.dueDate||'Sin fecha',labels[x.status]||x.status]),'Sin recordatorios disponibles');
   const control=value(6),counts=control?.counts;
   if(counts){el('controlCounts').textContent=(counts.moving||0)+' en movimiento · '+(counts.stopped||0)+' detenidos · '+(counts.stale||0)+' sin posición reciente · '+((counts.unknown_motion||0)+(counts.never||0))+' sin estado'+(control.partial?' · lista parcial':'');}
   table('controlRows',(control?.vehicles||[]).map(v=>[v.name,motionLabels[v.positionState]||'Desconocido',gpsLabels[v.gpsState]||'Desconocido',stamp(v.lastReportAt)]),'Estado no disponible');
   const gps=control?.vehicles?.find(x=>x.vehicleId===vehicle);
   el('gpsDiagnosis').textContent=gps?(gpsLabels[gps.gpsState]||'Desconocido')+' · '+gps.activeDevices+'/'+gps.registeredDevices+' activos · Último fix: '+stamp(gps.lastFixAt)+' · Reporte GPS válido recibido: '+stamp(gps.lastReportAt)+' · Alimentación: '+num(gps.externalMv==null?null:gps.externalMv/1000,' V')+' · Batería: '+num(gps.internalMv==null?null:gps.internalMv/1000,' V'):'Diagnóstico no disponible.';
   const d=value(7);
   el('driveSummary').textContent=d&&Number.isInteger(d.speedSamples)?(d.withinLimitPercent==null?'Muestras insuficientes':d.withinLimitPercent+'% dentro del umbral')+' · '+d.speedSamples+' muestras · '+d.overLimitSamples+' sobre el umbral · Máxima reportada: '+num(d.maximumReportedKmh,' km/h')+' · Intervalos comparables: '+d.closeSpeedIntervals+' · Aceleraciones estimadas: '+(d.estimatedAbruptAccelerations??'No disponible')+' · Frenadas estimadas: '+(d.estimatedAbruptBrakings??'No disponible')+(d.partial?' · cobertura parcial':''):'Evaluación no disponible.';
   const rules=value(8);
   if(rules?.routeCorridors===true){el('saveRoute').disabled=false;renderRoutes((rules.rules||[]).filter(x=>x.kind==='route'&&x.vehicleId===vehicle));}
   else el('routeRows').textContent='Servidor aún sin reglas de ruta.';
   const driver=value(5)?.assignments?.find(x=>x.endedAt==null);
   el('driver').textContent=driver?driver.driverAlias+' · desde '+stamp(driver.startedAt):'Sin asignación activa disponible';
   el('notice').textContent=result.some(r=>r.status==='rejected')?'Algunas consultas no están disponibles.':'Consulta actualizada.';
   el('refreshTime').textContent='Última consulta: '+stamp(new Date().toISOString())+' · Actualización cada 30 segundos mientras esta pantalla esté visible.';
  }catch(e){if(run===epoch){if(e.status===401)closeLocal('Tu sesión expiró.');else el('notice').textContent='No se pudieron consultar los vehículos.';}}
  finally{if(run===epoch){busy=false;el('refresh').disabled=false;}}
 }
 el('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;busy=true;const run=++epoch;el('login').disabled=true;el('openRecovery').disabled=true;el('loginNotice').textContent='Verificando…';
  const body={email:el('email').value.trim(),password:el('password').value};const factor=el('secondFactor').value.trim();if(factor)body.secondFactor=factor;el('password').value='';el('secondFactor').value='';
  try{const result=await api('/login','POST',body,null);if(run!==epoch){if(/^[a-f0-9]{64}$/.test(result.token))api('/logout','POST',undefined,result.token).catch(()=>{});return;}if(!/^[a-f0-9]{64}$/.test(result.token))throw Error('Invalid token');token=result.token;clearSignup();el('auth').hidden=true;el('dashboard').hidden=false;el('logout').hidden=false;el('email').value='';el('secondFactor').value='';el('secondFactorWrap').hidden=true;busy=false;await refresh();}
  catch(e){if(run===epoch){if(e.status===428){el('secondFactorWrap').hidden=false;el('loginNotice').textContent='Escribe de nuevo la contraseña y el código de verificación o recuperación.';}else el('loginNotice').textContent=e.status===429?'Demasiados intentos; espera unos minutos.':'No se pudo iniciar sesión. Comprueba tus datos.';}}
  finally{if(run===epoch){busy=false;el('login').disabled=false;el('openRecovery').disabled=false;}}
 });
 el('signupForm')?.addEventListener('submit',async e=>{
  e.preventDefault();if(token||busy)return;
  const email=el('signupEmail').value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return;
  const run=++epoch;busy=true;el('signupSubmit').disabled=true;el('login').disabled=true;el('openRecovery').disabled=true;el('signupNotice').textContent='Solicitando código…';
  try{
   await api('/signup','POST',{email,consent:true},null);
   if(run===epoch){el('email').value=email;el('signupNotice').textContent='Si corresponde, recibirás un código. Revisa correo no deseado. Abre Recuperar cuenta para activar tu contraseña o solicitar otro código.';}
  }catch(e){if(run===epoch)el('signupNotice').textContent=e.status===503?'El registro aún no está disponible. Contacta a soporte.':'No se pudo solicitar el registro. Intenta más tarde.';}
  finally{if(run===epoch){busy=false;el('signupSubmit').disabled=false;el('login').disabled=false;el('openRecovery').disabled=false;}}
 });
 el('openRecovery').addEventListener('click',()=>{
  if(token||busy)return;
  const email=el('email').value.trim();epoch++;clearRecovery();el('password').value='';el('secondFactor').value='';el('secondFactorWrap').hidden=true;el('loginNotice').textContent='';el('auth').hidden=true;clearSignup();el('recovery').hidden=false;el('recoveryEmail').value=email;
 });
 el('backLogin').addEventListener('click',()=>closeLocal());
 function beginRecovery(){
  if(token||busy||el('recovery').hidden)return null;
  busy=true;const run=++epoch;el('requestCode').disabled=true;el('resetPassword').disabled=true;return run;
 }
 function endRecovery(run){if(run===epoch){busy=false;el('requestCode').disabled=false;el('resetPassword').disabled=false;}}
 el('recoveryRequest').addEventListener('submit',async e=>{
  e.preventDefault();const email=el('recoveryEmail').value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return;
  const run=beginRecovery();if(run===null)return;el('recoveryNotice').textContent='Consultando…';
  try{await api('/recover-password','POST',{email},null);if(run===epoch)el('recoveryNotice').textContent='Si corresponde a una cuenta activa, recibirás un código. Revisa también el correo no deseado.';}
  catch(e){if(run===epoch)el('recoveryNotice').textContent=e.status===503?'La recuperación por correo no está disponible. Solicita un código privado a soporte.':'No se pudo solicitar el código. Intenta más tarde.';}
  finally{endRecovery(run);}
 });
 el('passwordReset').addEventListener('submit',async e=>{
  e.preventDefault();const code=el('recoveryCode').value.trim(),password=el('newPassword').value;
  if(!/^[a-f0-9]{64}$/.test(code)||password.length<12||password.length>128||password!==el('confirmPassword').value){el('recoveryNotice').textContent='Comprueba el código y que las contraseñas coincidan.';return;}
  const run=beginRecovery();if(run===null)return;
  for(const id of ['recoveryCode','newPassword','confirmPassword'])el(id).value='';
  el('recoveryNotice').textContent='Verificando código…';
  try{await api('/setup-password','POST',{code,password},null);if(run===epoch)closeLocal('Contraseña guardada. Inicia sesión con tu correo y contraseña nueva.');}
  catch(e){if(run===epoch)el('recoveryNotice').textContent=e.status===429?'Demasiados intentos. Espera unos minutos.':'No se pudo guardar. Comprueba el código, su vigencia y la contraseña.';}
  finally{endRecovery(run);}
 });
 function renderRoutes(rules){
  const node=el('routeRows');node.textContent='';node.replaceChildren();
  for(const rule of rules){
   const p=document.createElement('p');p.textContent=rule.name+' · '+rule.routeWidthMeters+' m · '+(rule.enabled?'Activa':'Pausada')+' ';
   const btn=document.createElement('button');btn.type='button';btn.textContent=rule.enabled?'Pausar':'Activar';
   btn.addEventListener('click',()=>mutateRoute('PUT',rule.id,{vehicleId:rule.vehicleId,name:rule.name,kind:'route',enabled:!rule.enabled,routePoints:rule.routePoints,routeWidthMeters:rule.routeWidthMeters}));
   const del=document.createElement('button');del.type='button';del.textContent='Eliminar';del.addEventListener('click',()=>{if(window.confirm('¿Eliminar esta ruta y sus alertas?'))mutateRoute('DELETE',rule.id);});
   p.append(btn,del);node.append(p);
  }
  if(!rules.length)node.textContent='Sin alertas de ruta configuradas.';
 }
 async function mutateRoute(method,id,body){
  if(!token||busy||!online()||!visible())return;
  const run=epoch,secret=token;busy=true;el('saveRoute').disabled=true;el('routeNotice').textContent='Guardando…';
  try{await api('/alert-rules'+(id?'/'+id:''),method,body,secret);
   if(run!==epoch)return;
   if(method==='POST')clearRouteDraft();
   el('routeNotice').textContent='Cambio guardado.';busy=false;await refresh();
  }catch(e){if(run===epoch){if(e.status===401)closeLocal('Tu sesión expiró.');else el('routeNotice').textContent='No se pudo guardar. Verifica los puntos, el acceso y el nombre de la ruta.';}}
  finally{if(run===epoch){busy=false;el('saveRoute').disabled=false;}}
 }
 el('routeForm').addEventListener('submit',e=>{
  e.preventDefault();const vehicleId=Number(el('vehicles').value),name=el('routeName').value.trim(),routeWidthMeters=Number(el('routeWidth').value);
  const routePoints=el('routePoints').value.trim().split(/\r?\n/).filter(x=>x.trim()).map(line=>{const v=line.split(',').map(x=>x.trim());return v.length===2&&v.every(x=>x!==''&&Number.isFinite(Number(x)))?{latitude:Number(v[0]),longitude:Number(v[1])}:null;});
  if(!vehicleId||!name||routePoints.length<2||routePoints.length>60||routePoints.some(x=>!x||Math.abs(x.latitude)>85||Math.abs(x.longitude)>180)){el('routeNotice').textContent='Introduce 2–60 pares válidos de latitud,longitud.';return;}
  void mutateRoute('POST',null,{vehicleId,name,kind:'route',enabled:true,routePoints,routeWidthMeters});
 });
 el('refresh').addEventListener('click',refresh);
 // Freeze selectors while loading, so a response cannot be mistaken for another vehicle.
 for(const id of ['vehicles','period','driveLimit'])el(id).addEventListener('change',()=>{if(id==='vehicles')clearRouteDraft();if(busy){epoch++;busy=false;}refresh();});
 el('logout').addEventListener('click',async()=>{const secret=token;closeLocal('Sesión cerrada en este navegador.');if(secret)try{await api('/logout','POST',undefined,secret);}catch{el('loginNotice').textContent='Sesión cerrada localmente; no se pudo revocar la sesión en el servidor.';}});
 // A hidden screen cannot present an older vehicle response as newly authorized.
 function invalidateView(message){
  if(!token)return;
  epoch++;busy=false;el('refresh').disabled=false;clearDetails();clearRouteDraft();
  el('notice').textContent=message;
 }
 if(typeof document.addEventListener==='function')document.addEventListener('visibilitychange',()=>{
  if(!visible())invalidateView('Pantalla en pausa.');else if(token)void refresh();
 });
 window.addEventListener('offline',()=>invalidateView('Sin conexión. Las posiciones se actualizarán al recuperar internet.'));
 window.addEventListener('online',()=>{if(token&&visible())void refresh();});
 if(typeof window.setInterval==='function')window.setInterval(()=>{if(token&&visible()&&online())void refresh();},30000);
 for(const id of ['mapLink','satelliteLink'])el(id).addEventListener('click',event=>{
  if(!token||!online()||!visible()||el(id).hidden||!window.confirm('¿Abrir un mapa externo y compartir la última ubicación reportada con su proveedor?'))event.preventDefault();
 });
 window.addEventListener('pagehide',()=>{
  const secret=token;closeLocal();
  // Best effort revocation; never persist the token or private responses.
  if(secret)fetch(base+'/logout',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',keepalive:true,headers:{Authorization:'Bearer '+secret}}).catch(()=>{});
 });
})();
