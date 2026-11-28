// Genera dalle icone meteo dell'app (weathericons.js) i vettoriali del widget Android
// (res/drawable/wx_*.xml) e la tabella codice WMO → icona (WeatherIcons.java). Uso: node scripts/build-weather-icons.js [--check]
const fs = require('fs');
const path = require('path');
const W = require(path.join(__dirname, '..', '..', 'weathericons.js'));

const RES = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'drawable');
const JAVA = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'it', 'skyguardian', 'app', 'WeatherIcons.java');

function vector(els) {
    const body = els.map(e => e.fill
        ? `    <path android:fillColor="${e.fill}" android:pathData="${e.d}" />`
        : `    <path android:strokeColor="${e.stroke}" android:strokeWidth="${e.sw}" android:strokeLineCap="round" android:strokeLineJoin="round" android:pathData="${e.d}" />`).join('\n');
    return `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generato da weathericons.js (scripts/build-weather-icons.js): non modificare a mano -->\n`
        + `<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="64dp" android:height="64dp" android:viewportWidth="64" android:viewportHeight="64">\n${body}\n</vector>\n`;
}

function outputs() {
    const files = {};
    for (const [k, def] of Object.entries(W.KINDS)) {
        const code = W.CODES.find(c => W.kindOf(c) === k);
        if (def.lum) { files['wx_' + k + '_day.xml'] = vector(W.elements(code, false)); files['wx_' + k + '_night.xml'] = vector(W.elements(code, true)); }
        else files['wx_' + k + '.xml'] = vector(W.elements(code, false));
    }
    const cases = W.CODES.map(c => `            case ${c}: return ${JSON.stringify(W.kindOf(c))};`).join('\n');
    const lum = Object.entries(W.KINDS).filter(([, d]) => d.lum).map(([k]) => JSON.stringify(k)).join(', ');
    const resCases = Object.keys(files).map(f => f.replace('.xml', '')).map(n => `            case "${n}": return R.drawable.${n};`).join('\n');
    const java = `package it.skyguardian.app;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Generato da weathericons.js (scripts/build-weather-icons.js): non modificare a mano. */
final class WeatherIcons {
    private WeatherIcons() { }

    /** Tipi con sole di giorno e luna di notte */
    static final Set<String> WITH_LUMINARY = new HashSet<>(Arrays.asList(${lum}));

    static String kindOf(int code) {
        switch (code) {
${cases}
            default: return "overcast";
        }
    }

    /** Nome della risorsa: wx_<tipo>_day / wx_<tipo>_night, o wx_<tipo> */
    static String name(int code, boolean night) {
        String k = kindOf(code);
        return "wx_" + k + (WITH_LUMINARY.contains(k) ? (night ? "_night" : "_day") : "");
    }

    /** Risorsa vettoriale dell'icona */
    static int res(int code, boolean night) {
        switch (name(code, night)) {
${resCases}
            default: return R.drawable.wx_overcast;
        }
    }
}
`;
    return { files, java };
}

if (require.main === module) {
    const { files, java } = outputs();
    const check = process.argv.includes('--check');
    let stale = [];
    for (const [n, xml] of Object.entries(files)) {
        const f = path.join(RES, n);
        if (check) { if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== xml) stale.push(n); } else fs.writeFileSync(f, xml);
    }
    if (check) { if (!fs.existsSync(JAVA) || fs.readFileSync(JAVA, 'utf8') !== java) stale.push('WeatherIcons.java'); } else fs.writeFileSync(JAVA, java);
    if (check && stale.length) { console.error('Icone meteo non aggiornate (esegui node scripts/build-weather-icons.js): ' + stale.join(', ')); process.exit(1); }
    console.log(check ? 'Icone meteo del widget aggiornate' : `Generate ${Object.keys(files).length} icone meteo e WeatherIcons.java`);
}
module.exports = { outputs };
