const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const main = path.join(__dirname,'../app/src/main');
const read = p => fs.readFileSync(path.join(main,p),'utf8');
const colors = Object.fromEntries([...read('res/values/colors.xml').matchAll(/<color name="([^"]+)">#([\dA-Fa-f]{6})<\/color>/g)].map(m=>[m[1],m[2]]));
function luminance(hex) {
    const c = hex.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*c[0]+.7152*c[1]+.0722*c[2];
}
function contrast(a,b) {
    const l=[luminance(colors[a]),luminance(colors[b])].sort((a,b)=>b-a);
    return (l[0]+.05)/(l[1]+.05);
}
test('Android launcher and round launcher use the branded icon, not system defaults',()=>{
    const manifest=read('AndroidManifest.xml');
    assert.match(manifest,/android:icon="@mipmap\/ic_launcher"/);
    assert.match(manifest,/android:roundIcon="@mipmap\/ic_launcher"/);
    assert.match(manifest,/android:theme="@style\/Theme.GpsEcuador.Light"/);
    for(const version of [26,33]) {
        const icon=read('res/mipmap-anydpi-v'+version+'/ic_launcher.xml');
        assert.match(icon,/<adaptive-icon/);
        assert.match(icon,/@drawable\/gps_original_adaptive/);
        assert.match(icon,/@color\/gps_navy/);
    }
    assert.match(read('res/mipmap-anydpi-v33/ic_launcher.xml'),/@drawable\/gps_original_monochrome/);
    // minSdk 26: adaptive icon is always available; no incompatible drawable-to-mipmap alias.
    assert.doesNotMatch(read('res/values/themes.xml'),/<item type="mipmap" name="ic_launcher">/);
    assert.match(read('res/values/themes.xml'),/name="GpsEcuadorLightBase" parent="@android:style\/Theme.Material.Light.NoActionBar"/);
    assert.match(read('res/values-v31/themes.xml'),/parent="@style\/GpsEcuadorLightBase"/);
    assert.match(read('res/values-v31/themes.xml'),/windowSplashScreenAnimatedIcon">@mipmap\/ic_launcher/);
});
test('Vivid branding retains contrast for normal-size text in both themes',()=>{
    const pairs=[
        ['gps_navy','gps_yellow'],['gps_white','gps_royal'],['gps_cyan','gps_navy'],['gps_cyan_ice','gps_royal'],
        ['gps_text_light','gps_card_light'],['gps_text_light','gps_button_light'],
        ['gps_secondary_light','gps_card_light'],['gps_royal','gps_card_light'],
        ['gps_text_dark','gps_card_dark'],['gps_text_dark','gps_button_dark'],
        ['gps_secondary_dark','gps_card_dark'],['gps_cyan','gps_card_dark'],
        ['gps_danger_light','gps_danger_bg_light'],['gps_danger_dark','gps_danger_bg_dark'],
        ['gps_disabled_text_light','gps_disabled_light'],['gps_disabled_text_dark','gps_disabled_dark']
    ];
    for(const [a,b] of pairs) assert.ok(contrast(a,b)>=4.5, a+' on '+b+': '+contrast(a,b));
});
test('Play asset is a real 512 by 512 PNG',()=>{
    const p=path.join(__dirname,'../../assets/gps-ecuador-play-icon-512.png');
    const data=fs.readFileSync(p);
    assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(data.readUInt32BE(16),512); assert.equal(data.readUInt32BE(20),512);
    assert.ok(data.length>10000,'the original logo must not be replaced by a blank image');
    const logo=fs.readFileSync(path.join(main,'res/drawable-nodpi/gps_original_logo.png'));
    assert.deepEqual(data,logo,'Play artwork and in-app logo must match');
    for (const file of ['gps_original_adaptive.png','gps_original_monochrome.png']) {
        const layer=fs.readFileSync(path.join(main,'res/drawable-nodpi',file));
        assert.equal(layer.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        assert.equal(layer.readUInt32BE(16),432); assert.equal(layer.readUInt32BE(20),432);
        assert.ok(layer.length>1000);
    }

});
