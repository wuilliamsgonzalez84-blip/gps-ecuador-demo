const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=path.join(__dirname,'../app/src/main');
const read=p=>fs.readFileSync(path.join(source,p),'utf8');
const login=read('java/ec/gpsecuador/mobile/LoginScreen.kt');
const main=read('java/ec/gpsecuador/mobile/MainActivity.kt');
test('public screen has original branding, credentials, submit and account recovery',()=>{
  assert.match(login,/R\.drawable\.gps_original_logo/);
  assert.match(login,/text = "GPS Ecuador"/);
  assert.equal((login.match(/= EditText\(activity\)/g)||[]).length,3);
  assert.match(login,/val secondFactor = EditText\(activity\)[\s\S]*?visibility = View\.GONE/);
  assert.equal((login.match(/= Button\(activity\)/g)||[]).length,2);
  assert.match(login,/val recovery = Button\(activity\)/);
  assert.match(login,/form\.addView\(submit,[^\n]+\n\s*form\.addView\(recovery,/);
  assert.match(login,/recovery\.isEnabled = !busy/);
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
  assert.match(success,/customerToken = token[\s\S]*showPrivateDashboard\(privateScroll\)/);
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
