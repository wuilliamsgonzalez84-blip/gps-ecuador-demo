const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../app/src/main');
const get=n=>fs.readFileSync(path.join(root,'java/ec/gpsecuador/mobile',n+'.kt'),'utf8');
test('device verification is opt-in, uses native secure authenticators and never replaces server credentials',()=>{
  const bio=get('DeviceVerification'), main=get('MainActivity');
  assert.match(bio,/getBoolean\("enabled", false\)/);
  assert.match(bio,/BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL/);
  assert.match(bio,/onAuthenticationSucceeded[\s\S]*finish\(true\)/);
  assert.match(bio,/onAuthenticationError[\s\S]*finish\(false\)/);
  assert.match(main,/if \(DeviceVerification.enabled\(this@MainActivity\)\)[\s\S]*if \(success\) connect\(\)/);
  assert.match(main,/api.login\(mail, secret, secondFactor\)/);
  assert.match(main,/devicePrompt\?\.cancel\(\)/);
});
test('map handoff uses one-time memory, not task intent credentials or positions',()=>{
  const vault=get('PrivateMapLaunch'), map=get('VehicleMapActivity'), main=get('MainActivity');
  assert.match(vault,/putExtra\("mapLaunchId", id\)/);
  assert.match(vault,/pending = null\s*return item.second/);
  assert.match(map,/PrivateMapLaunch.take\(intent.getStringExtra\("mapLaunchId"\)\) \?: run \{ finish\(\); return \}/);
  assert.doesNotMatch(map,/intent\.getStringExtra\("customerToken"\)/);
  assert.match(main,/setRecentsScreenshotEnabled\(false\)/);
});
test('parking shortcut reuses scoped watch rules and requires confirmation',()=>{
  const alerts=get('AlertsPanel');
  assert.match(alerts,/existing.filter \{ it.optLong\("vehicleId"\) == id && it.optString\("kind"\) == "watch" \}/);
  assert.match(alerts,/if \(watches.isNotEmpty\(\)\)/);
  assert.match(alerts,/setPositiveButton\(bi\("Activar vigilancia",[\s\S]*put\("kind", "watch"\)[\s\S]*api.saveAlertRule/);
});

test('satellite view requires a deliberate confirmation and freshly authorized coordinates',()=>{
 const map=get('VehicleMapActivity'), flow=map.slice(map.indexOf('val satellite = Button'),map.indexOf('controlsPane.addView(satellite)'));
 assert.match(flow,/setPositiveButton\(bi\("Abrir mapa satelital",[\s\S]*api\.vehicles\(token\)[\s\S]*if \(allowed\) api\.positions\(token\)/);
 assert.match(flow,/lat !in -90\.0\.\.90\.0 \|\| lon !in -180\.0\.\.180\.0/);
 assert.match(flow,/appendQueryParameter\("basemap","satellite"\)/);
});
