const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=path.join(__dirname,'../app/src/main');
const read=p=>fs.readFileSync(path.join(source,p),'utf8');
const login=read('java/ec/gpsecuador/mobile/LoginScreen.kt');
const main=read('java/ec/gpsecuador/mobile/MainActivity.kt');
const plans=read('java/ec/gpsecuador/mobile/PublicPlansScreen.kt');
test('public screen has original branding, credentials, submit, account recovery and public plans',()=>{
  assert.match(login,/R\.drawable\.gps_original_logo/);
  assert.match(login,/text = "GPS Ecuador"/);
  assert.equal((login.match(/= EditText\(activity\)/g)||[]).length,3);
  assert.match(login,/val secondFactor = EditText\(activity\)[\s\S]*?visibility = View\.GONE/);
  assert.equal((login.match(/= Button\(activity\)/g)||[]).length,4);
  assert.match(login,/val signup = Button\(activity\)/);
  assert.match(login,/signup\.isEnabled = !busy/);
  assert.match(main,/login\.signup\.setOnClickListener[\s\S]*?\.signup\(email\.text\.toString\(\)\.trim\(\)\)/);
  assert.match(login,/val recovery = Button\(activity\)/);
  assert.match(login,/form\.addView\(submit,[^\n]+\n\s*form\.addView\(recovery,/);
  assert.match(login,/recovery\.isEnabled = !busy/);
  assert.match(login,/val plans = Button\(activity\)[\s\S]*?text = bi\("Planes", "Plans"\)/);
  assert.doesNotMatch(login,/LaunchPlans|planButtons|plan\.label\(\)/);
  assert.match(login,/form\.addView\(recovery,[^\n]+\n\s*form\.addView\(plans,/);
  assert.match(login,/plans\.isEnabled = !busy/);
  assert.match(login,/text = bi\("Iniciar sesión", "Sign in"\)/);
  assert.match(login,/TYPE_TEXT_VARIATION_PASSWORD/);
  assert.match(login,/fun clear\(\) \{[\s\S]*password\.text\.clear\(\)/);
  assert.match(login,/visibility = View\.GONE/);
  assert.doesNotMatch(login,/CustomerApi|VehicleMapActivity|CommercialPanel|LocationService/);
});
test('the dashboard is attached only after successful API authentication, and logout returns to login',()=>{
  const success=main.slice(main.indexOf('val token = api.login(mail, secret, secondFactor)'),main.indexOf('} catch (e: Exception) {\n                    // A token'));
  assert.match(success,/api\.role\(token\)/);
  assert.match(success,/!loginGate\.complete\(attempt, true\)/);
  assert.match(success,/customerToken = token[\s\S]*showPrivateDashboard\(privateDashboard\)/);
  assert.match(success,/adminButton\.visibility = if \(role == "admin"\)/);
  assert.match(main,/private fun showPrivateDashboard\([^)]*\) \{\s*check\(customerToken != null\)\s*setContentView\(dashboard\)/);
  const logout=main.slice(main.indexOf('fun signOut()'),main.indexOf('account.addView(Button(this).apply { text = tr("Cerrar sesión privada")'));
  assert.match(logout,/loginGate\.cancel\(\)[\s\S]*customerToken = null[\s\S]*adminButton\.visibility = android\.view\.View\.GONE[\s\S]*stopService[\s\S]*showLogin\(login\)/);
  assert.match(main,/BrandUi\.decorate\(root\)\s*showLogin\(login\)/);
  assert.equal((main.match(/setContentView\(/g)||[]).length,2);
});
test('no GPS permission request on the login screen and no exported private activities',()=>{
  assert.match(main,/private fun requestLocation\(\) \{\s*if \(customerToken == null\) return/);
  assert.match(main,/private fun requestRemoteLocation\(\) \{\s*if \(customerToken == null\) return/);
  assert.match(main,/super\.onRequestPermissionsResult\([^\n]+\)\s*if \(customerToken == null\) return/);
  const manifest=read('AndroidManifest.xml');
  assert.match(manifest,/<activity android:name="\.VehicleMapActivity" android:exported="false"/);
  assert.match(manifest,/<service android:name="\.LocationService" android:exported="false"/);
});

test('signed-out recovery reuses the existing verified-code workflow and prevents login races',()=>{
  const action=main.slice(main.indexOf('login.recovery.setOnClickListener'),main.indexOf('password.setOnEditorActionListener'));
  assert.match(action,/customerToken != null \|\| !loginButton.isEnabled/);
  assert.match(action,/password\.text\.clear\(\)/);
  assert.match(action,/CommercialPanel\(this@MainActivity, CustomerApi\(serverUrl.text.toString\(\).trim\(\)\), null\)/);
  assert.match(action,/customerToken == null && loginButton.isEnabled/);
  assert.match(action,/\.recoveryMenu\(email.text.toString\(\).trim\(\)\)/);
});

test('public plan selection is directly below recovery, never reads private plan data or initiates payment',()=>{
  const action=main.slice(main.indexOf('login.plans.setOnClickListener'),main.indexOf('password.setOnEditorActionListener'));
  assert.match(action,/customerToken != null \|\| !loginButton.isEnabled/);
  assert.match(action,/PublicPlansScreen\.show/);
  assert.match(plans,/LaunchPlans\.entries\.forEach/);
  assert.match(plans,/plan\.label\(\)/);
  assert.match(plans,/plan\.benefits\(\)/);
  assert.match(plans,/LaunchPlans\.terms\(\)/);
  assert.match(plans,/ScrollView\(activity\)/);
  assert.match(plans,/dialog\.dismiss\(\)/);
  assert.match(plans,/onInquiry\(plan\)/);
  assert.doesNotMatch(plans,/CustomerApi|BillingPanel|myPlan\(/);
  assert.match(action,/Inicia sesión con tu cuenta comercial individual/);
  assert.doesNotMatch(action,/Intent\.ACTION_SENDTO|checkout\.stripe\.com/);
  assert.doesNotMatch(action,/CustomerApi|service-plan|BillingPanel|myPlan\(/);
});

test('public launch prices are in cents, clearly per vehicle and informational',()=>{
  const catalog=read('java/ec/gpsecuador/mobile/LaunchPlans.kt');
  assert.match(catalog,/ESSENTIAL\("Ruta Esencial", 799\)/);
  assert.match(catalog,/SENTINEL\("Centinela 360", 1099\)/);
  assert.match(catalog,/FLEET\("Flota Élite", 849\)/);
  assert.match(catalog,/Desde 5 vehículos/);
  assert.match(catalog,/Equipo GPS, instalación y SIM/);
  assert.match(catalog,/El precio definitivo/);
});

test('the two personal plans explicitly specify one vehicle',()=>{
  const catalog=read('java/ec/gpsecuador/mobile/LaunchPlans.kt');
  assert.equal((catalog.match(/mes · 1 vehículo/g)||[]).length, 2);
});
