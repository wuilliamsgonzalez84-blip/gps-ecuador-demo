const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../app/src/main');
const get=n=>fs.readFileSync(path.join(root,'java/ec/gpsecuador/mobile',n+'.kt'),'utf8');

test('home is an authenticated launcher and settings/account are on a separate menu page',()=>{
  const main=get('MainActivity'), nav=get('DashboardNavigation');
  assert.match(main,/DashboardPage\.HOME to listOf\(homePanel\)/);
  assert.match(main,/DashboardPage\.MENU to listOf\(account, settingsPanel\)/);
  assert.match(main,/DashboardPage\.HISTORY to listOf\(selectionPanel, historyPanel\)/);
  assert.match(main,/DashboardPage\.PHONE to listOf\(selectionPanel, remotePanel, localPanel\)/);
  assert.match(main,/customerToken = token[\s\S]*navigation\.show\(DashboardPage\.HOME\)\s*showPrivateDashboard\(privateDashboard\)/);
  const login=main.slice(main.indexOf('val token = api.login'),main.indexOf('// A token might have been issued'));
  assert.doesNotMatch(login,/mapButton\.performClick/);
  assert.match(nav,/if \(!authenticated\(\) \|\| activity\.isFinishing/);
  assert.match(nav,/if \(it in visible\) View\.VISIBLE else View\.GONE/);
  assert.match(nav,/if \(current == DashboardPage\.HOME\) show\(DashboardPage\.MENU\) else back\(\)/);
  assert.match(nav,/registerOnBackInvokedCallback/);
  assert.match(nav,/unregisterOnBackInvokedCallback/);
  assert.match(main,/navigation\.reset\(\)\s*showLogin\(login\)/);
});
test('native shortcut tiles are large, responsive, localized and wired to existing private operations',()=>{
  const main=get('MainActivity'), ui=get('BrandUi');
  const block=main.slice(main.indexOf('BrandUi.launcher(homePanel'),main.indexOf('BrandUi.decorate(root)'));
  assert.equal((block.match(/BrandUi\.Shortcut\(/g)||[]).length,10);
  for(const [label,icon] of [['Mapa en vivo','map'],['Mis vehículos','car'],['Geocercas','geofence'],['Alertas','alerts'],['Historial','history'],['Centro de control','control'],['Rastreo por teléfono','phone'],['Mantenimiento y reportes','reports'],['Flotas','fleet'],['Otros servicios','more']]){
    assert.ok(block.includes('bi("'+label+'"'));
    assert.ok(block.includes('R.drawable.home_'+icon));
    assert.match(fs.readFileSync(path.join(root,'res/drawable/home_'+icon+'.xml'),'utf8'),/<vector[\s\S]*<path android:pathData=/);
  }
  assert.match(block,/mapButton\.performClick\(\)/);
  assert.match(block,/alertPanel\(\)\?\.openGeofences\(\)/);
  assert.match(block,/operationsButton\.performClick\(\)/);
  assert.match(block,/reportsButton\.performClick\(\)/);
  assert.match(ui,/fontScale >= 1\.4f\) 1 else 2/);
  assert.match(ui,/button\.minHeight = dp\(c, 116\)/);
  assert.match(ui,/button\.setSingleLine\(false\)/);
  assert.match(ui,/if \(authenticated\(\)\) shortcut\.open\(\)/);
});
test('geofences shortcut lists only geofences and creates, updates, or deletes within that list',()=>{
  const alerts=get('AlertsPanel');
  assert.match(alerts,/fun openGeofences\(\) \{\s*if \(active\(\)\) rules\("geofence"\)/);
  assert.match(alerts,/filter \{ kindFilter == null \|\| it\.optString\("kind"\) == kindFilter \}/);
  assert.match(alerts,/editRule\("geofence", vehicles, null, kindFilter\)/);
  assert.match(alerts,/api\.saveAlertRule\(token, json, previous\?\.optLong\("id"\)\) \}\) \{ rules\(kindFilter\) \}/);
  assert.match(alerts,/api\.deleteAlertRule\(token, rule\.getLong\("id"\)\) \}\) \{ rules\(kindFilter\) \}/);
});

test('the private navigation bar stays outside the scroll and identifies every page',()=>{
  const main=get('MainActivity'), nav=get('DashboardNavigation'), ui=get('BrandUi');
  assert.match(main,/val privateDashboard = LinearLayout\(this\)\.apply \{[\s\S]*addView\(navigationBar, LinearLayout.LayoutParams\(-1, -2\)\)[\s\S]*addView\(privateScroll, LinearLayout.LayoutParams\(-1, 0, 1f\)\)[\s\S]*protectSystemBars\(\)/);
  assert.match(main,/BrandUi\.navigationBar\(this, navigationTitle, navigationButton\)/);
  assert.match(nav,/title\.text = when \(page\)/);
  assert.match(nav,/DashboardPage\.MENU -> bi\("Configuración", "Settings"\)/);
  assert.match(nav,/title\.text = ""/);
  assert.match(ui,/fun navigationBar\([\s\S]*config\.screenWidthDp < 340 \|\| config\.fontScale >= 1\.4f/);
  assert.match(ui,/setImageResource\(R\.drawable\.gps_original_logo\)/);
});
