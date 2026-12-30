/*
 * Icone alternative della schermata Home, generate da ../sg-logos.js (le stesse disegnate in app):
 * per ogni combinazione disegno × palette un vettoriale, l'icona (adattiva da Android 8) e un activity-alias
 * disattivato nel manifest, tra i segnaposto «sg-logos». LogoPlugin.java attiva quello scelto. Ripetibile.
 */
const fs = require('fs');
const path = require('path');
const Logos = require('../../sg-logos.js');

const MAIN = path.join(__dirname, '..', 'android', 'app', 'src', 'main');
const START = '<!-- sg-logos:start -->', END = '<!-- sg-logos:end -->';
const XML = '<?xml version="1.0" encoding="utf-8"?>\n';
const NS = 'xmlns:android="http://schemas.android.com/apk/res/android"';
const argb = (hex, a) => '#' + Math.round(a * 255).toString(16).padStart(2, '0') + hex.slice(1);

function vector(d, p) {
    const paths = d.layers.map(l => l.fill
        ? `    <path android:pathData="${l.d}" android:fillColor="${argb(p[l.fill], l.a)}"/>`
        : `    <path android:pathData="${l.d}" android:strokeColor="${argb(p[l.stroke], l.a)}" android:strokeWidth="${l.w}" android:strokeLineCap="round" android:strokeLineJoin="round" android:fillColor="#00000000"/>`);
    return `${XML}<vector ${NS} android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n${paths.join('\n')}\n</vector>\n`;
}
const background = p => `${XML}<shape ${NS}>\n    <gradient android:angle="315" android:startColor="${p.bg1}" android:endColor="${p.bg2}"/>\n</shape>\n`;
const adaptive = (id, pal) => `${XML}<adaptive-icon ${NS}>\n    <background android:drawable="@drawable/ic_logo_bg_${pal}"/>\n    <foreground android:drawable="@drawable/ic_logo_${id}"/>\n</adaptive-icon>\n`;
// prima di Android 8 (niente icone adattive): sfondo e disegno sovrapposti
const legacy = (id, pal) => `${XML}<layer-list ${NS}>\n    <item android:drawable="@drawable/ic_logo_bg_${pal}"/>\n    <item android:drawable="@drawable/ic_logo_${id}"/>\n</layer-list>\n`;
const alias = id => `        <activity-alias android:name=".Logo_${id}" android:targetActivity=".MainActivity" android:enabled="false" android:exported="true"
            android:icon="@mipmap/ic_logo_${id}" android:roundIcon="@mipmap/ic_logo_${id}" android:label="@string/title_activity_main">
            <intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>
        </activity-alias>`;

function build(main = MAIN) {
    const res = path.join(main, 'res');
    const write = (dir, name, text) => { fs.mkdirSync(path.join(res, dir), { recursive: true }); fs.writeFileSync(path.join(res, dir, name), text); };
    const ids = [];
    for (const p of Logos.PALETTES) {
        write('drawable', `ic_logo_bg_${p.id}.xml`, background(p));
        for (const d of Logos.DESIGNS) {
            const id = `${d.id}_${p.id}`;
            ids.push(id);
            write('drawable', `ic_logo_${id}.xml`, vector(d, p));
            write('mipmap-anydpi', `ic_logo_${id}.xml`, legacy(id, p.id));
            write('mipmap-anydpi-v26', `ic_logo_${id}.xml`, adaptive(id, p.id));
        }
    }
    const file = path.join(main, 'AndroidManifest.xml');
    const xml = fs.readFileSync(file, 'utf8');
    const a = xml.indexOf(START), b = xml.indexOf(END);
    if (a < 0 || b < a) throw new Error('Segnaposto sg-logos assenti nel manifest');
    fs.writeFileSync(file, xml.slice(0, a + START.length) + '\n' + ids.map(alias).join('\n') + '\n        ' + xml.slice(b));
    return ids;
}

if (require.main === module) console.log(`Loghi: ${build().length} icone alternative generate.`);
module.exports = { build };
