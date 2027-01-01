// Test di harden-manifest.js su un manifest nello stile del template Capacitor
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { harden } = require('./harden-manifest.js');

const TEMPLATE = `<?xml version="1.0" encoding="utf-8" ?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:roundIcon="@mipmap/ic_launcher_round"
        android:supportsRtl="true"
        android:theme="@style/AppTheme">
        <activity android:name=".MainActivity" android:exported="true"></activity>
    </application>
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-manifest-'));
const mpath = path.join(dir, 'app', 'src', 'main', 'AndroidManifest.xml');
fs.mkdirSync(path.dirname(mpath), { recursive: true });
fs.writeFileSync(mpath, TEMPLATE);

harden(dir);
let x = fs.readFileSync(mpath, 'utf8');
assert(/android:allowBackup="false"/.test(x) && !/allowBackup="true"/.test(x), 'allowBackup deve essere false');
assert(/android:fullBackupContent="false"/.test(x));
assert(/android:dataExtractionRules="@xml\/data_extraction_rules"/.test(x));
assert(/android:usesCleartextTraffic="false"/.test(x));
assert(/android:icon="@mipmap\/ic_launcher"/.test(x), 'gli altri attributi restano');
assert(/android.permission.INTERNET/.test(x));
assert(fs.existsSync(path.join(dir, 'app', 'src', 'main', 'res', 'xml', 'data_extraction_rules.xml')));
console.log('ok - manifest rafforzato, attributi esistenti preservati');

harden(dir);
const y = fs.readFileSync(mpath, 'utf8');
assert.strictEqual(y, x, 'seconda esecuzione identica');
assert.strictEqual((y.match(/allowBackup/g) || []).length, 1);
console.log('ok - idempotente');

fs.rmSync(dir, { recursive: true, force: true });
assert.throws(() => harden(path.join(os.tmpdir(), 'non-esiste-sg')), /Manifest non trovato/);
console.log('ok - errore chiaro senza progetto Android');

// controllo di sicurezza sul manifest reale e su varianti vietate
const { check } = require('./check-manifest.js');
const real = fs.readFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
assert.deepStrictEqual(check(real), [], 'il manifest dell\'app passa il controllo');
const bad = [
    [real.replace('<uses-permission android:name="android.permission.WAKE_LOCK" />', '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />'), /ACCESS_BACKGROUND_LOCATION/],
    [real.replace('<uses-permission android:name="android.permission.WAKE_LOCK" />', '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />'), /SCHEDULE_EXACT_ALARM/],
    [real.replace('<uses-permission android:name="android.permission.WAKE_LOCK" />', '<uses-permission android:name="android.permission.READ_PHONE_NUMBERS" />'), /READ_PHONE_NUMBERS/],
    [real.replace('<uses-permission android:name="android.permission.WAKE_LOCK" />', '<uses-permission android:name="android.permission.CALL_PHONE" />'), /CALL_PHONE/],
    [real.replace('<uses-permission android:name="android.permission.WAKE_LOCK" />', '<uses-permission android:name="android.permission.READ_SMS" />'), /READ_SMS/],
    [real.replace('<uses-permission android:name="android.permission.WAKE_LOCK" />', '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_PHONE_CALL" />'), /FOREGROUND_SERVICE_PHONE_CALL/],
    [real.replace('android:name=".CellService"\n            android:exported="false"', 'android:name=".CellService"\n            android:exported="true"'), /./],
    [real.replace('android:name=".NetWidget"\n            android:exported="false"', 'android:name=".NetWidget"\n            android:exported="true"'), /non deve essere esportato/],
    [real.replace('android:name=".AltitudeService"', 'android:name=".AltroServizio"'), /Servizio non ammesso/],
    [real.replace('<action android:name="android.intent.action.TIME_SET" />', '<action android:name="android.intent.action.USER_PRESENT" />'), /Azione non ammessa/],
    [real.replace('android:name=".GpxWidget"\n            android:exported="false"', 'android:name=".GpxWidget"\n            android:exported="true"'), /non deve essere esportato/],
    [real.replace('</application>', '<receiver android:name=".Spia" android:exported="false"><intent-filter><action android:name="android.intent.action.SCREEN_ON" /></intent-filter></receiver></application>'), /Ricevitore non ammesso/],
];
bad.forEach(([xml]) => assert.notStrictEqual(xml, real, 'la variante cambia davvero il manifest'));
bad.forEach(([xml, re], i) => assert.ok(check(xml).some(e => re.test(e)), 'variante vietata ' + i + ' rilevata'));
console.log('ok - controllo di sicurezza: manifest reale ammesso, ' + bad.length + ' varianti vietate rilevate');
console.log('\n4 test superati');
