// Test dei calcoli nativi dei widget (Java puro, senza Android): confronto con le librerie dell'app.
// Compila con javac le classi indipendenti da Android e le interroga con le sonde in scripts/java.
process.env.TZ = 'Europe/Rome';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SRC = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'it', 'skyguardian', 'app');
const PROBES = path.join(__dirname, 'java');
let n = 0;
function ok(name, fn) { fn(); n++; console.log('ok -', name); }

try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); } catch (e) {
    console.log('javac non disponibile: test dei widget saltati'); process.exit(0);
}
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-widgets-'));
const pure = ['SunCalc.java', 'AltitudeCalc.java', 'TrackSummary.java', 'LiveCalc.java', 'AccelFilter.java'].map(f => path.join(SRC, f));
execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, ...pure, ...fs.readdirSync(PROBES).filter(f => f.endsWith('.java') && f !== 'CellProbe.java').map(f => path.join(PROBES, f))], { stdio: 'inherit' });
const java = (cls, args) => {
    const txt = execFileSync('java', ['-cp', out, 'it.skyguardian.app.' + cls, ...args.map(String)], { encoding: 'utf8', maxBuffer: 1 << 26 });
    return JSON.parse(txt.split('\n').find(l => l.startsWith('[') || l.startsWith('{')));
};

// ---------------------------------------------------------------- Sole e Luna (SunCalc 1.9, come il pannello dell'app)
const SunCalc = require('suncalc');
SunCalc.addTime(-4, 'blueHourMorning', 'blueHourEvening');
const LOCS = [[38.1157, 13.3615], [45.46, 9.19], [69.65, 18.96], [-33.87, 151.21], [0, 0], [78.2, 15.6]];
const cases = [];
for (let k = 0; k < 60; k++) {
    const l = LOCS[k % LOCS.length];
    cases.push([Math.round(Date.UTC(2026, 0, 1) + k * 9.37 * 864e5 + k * 1.3 * 3600e3), l[0], l[1]]);
}
const res = java('SunCalcProbe', cases.flatMap(c => [c[0], c[1], c[2], 'Europe/Rome']));

ok('orari del Sole identici a SunCalc (alba, tramonto, crepuscoli, ora blu e d\'oro, mezzogiorno)', () => {
    let worst = 0;
    cases.forEach(([ms, lat, lon], i) => {
        const t = SunCalc.getTimes(new Date(ms), lat, lon);
        for (const k of Object.keys(res[i].times)) {
            const a = t[k] && !isNaN(t[k]) ? t[k].getTime() : null, b = res[i].times[k];
            assert.strictEqual(a === null, b === null, `${k} presente/assente come in JS (caso ${i})`);
            if (a !== null) worst = Math.max(worst, Math.abs(a - b));
        }
    });
    assert.ok(worst <= 1, 'differenza massima ' + worst + ' ms');
});

ok('posizione del Sole e della Luna, illuminazione e distanza identiche a SunCalc', () => {
    cases.forEach(([ms, lat, lon], i) => {
        const d = new Date(ms), r = res[i];
        const sp = SunCalc.getPosition(d, lat, lon), mp = SunCalc.getMoonPosition(d, lat, lon), il = SunCalc.getMoonIllumination(d);
        [[sp.azimuth, r.sun[0]], [sp.altitude, r.sun[1]], [mp.azimuth, r.moon[0]], [mp.altitude, r.moon[1]], [mp.parallacticAngle, r.moon[3]],
         [il.fraction, r.illum[0]], [il.phase, r.illum[1]]].forEach(([a, b]) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`));
        assert.ok(Math.abs(mp.distance - r.moon[2]) < 1e-6);
    });
});

ok('sorgere e tramonto della Luna identici a SunCalc (giorno locale)', () => {
    cases.forEach(([ms, lat, lon], i) => {
        const mt = SunCalc.getMoonTimes(new Date(ms), lat, lon), r = res[i].moonTimes;
        const rise = mt.rise ? mt.rise.getTime() : null, set = mt.set ? mt.set.getTime() : null;
        assert.strictEqual(rise === null, r[0] === null, 'sorgere caso ' + i); assert.strictEqual(set === null, r[1] === null, 'tramonto caso ' + i);
        if (rise) assert.ok(Math.abs(rise - r[0]) <= 1); if (set) assert.ok(Math.abs(set - r[1]) <= 1);
        if (!rise && !set) assert.strictEqual(r[2], mt.alwaysUp ? 1 : -1);
    });
});

ok('prossima Luna nuova/piena ed età della Luna', () => {
    cases.forEach(([ms], i) => {
        const r = res[i];
        // la fase di SunCalc salta (1→0 alla Luna nuova): l'istante trovato deve stare a cavallo del valore cercato
        const ph = t => SunCalc.getMoonIllumination(new Date(t)).phase;
        const before = ph(r.nextNew - 600e3), after = ph(r.nextNew + 600e3);
        assert.ok(before > 0.9 && after < 0.1, 'Luna nuova a cavallo: ' + before + ' → ' + after);
        assert.ok(ph(r.nextFull - 600e3) < 0.5 && ph(r.nextFull + 600e3) >= 0.5, 'Luna piena a cavallo');
        assert.ok(r.nextNew > ms && r.nextNew - ms < 30 * 864e5 && r.nextFull > ms && r.nextFull - ms < 30 * 864e5, 'entro un mese');
        assert.ok(r.age >= 0 && r.age < 30, 'età ' + r.age);
    });
    // Luna piena del 24 novembre 2026 (≈ 14:53 UTC) e Luna nuova del 9 dicembre 2026 (≈ 00:52 UTC)
    const nov = java('SunCalcProbe', [Date.UTC(2026, 10, 20), 38.1, 13.36, 'Europe/Rome'])[0];
    assert.ok(Math.abs(nov.nextFull - Date.UTC(2026, 10, 24, 14, 53)) < 6 * 3600e3, 'Luna piena 24/11/2026: ' + new Date(nov.nextFull).toISOString());
    assert.ok(Math.abs(nov.nextNew - Date.UTC(2026, 11, 9, 0, 52)) < 6 * 3600e3, 'Luna nuova 9/12/2026: ' + new Date(nov.nextNew).toISOString());
});

// ---------------------------------------------------------------- Altitudine (come altimeter.js)
global.window = global;
const ALT = require(path.join(__dirname, '..', '..', 'altimeter.js')).calc || window.SkyAltimeter.calc;
const altCase = require('./java/altitude-case.json');
ok('altitudine: GPS, barometro tarato su METAR e modello, quota del terreno e media pesata come nell\'app', () => {
    const v = x => (x === undefined || x === null) ? 'NaN' : String(x);
    const lines = altCase.fixes.map(f => ['F', f.t, f.lat, f.lon, f.hAcc, f.msl, f.alt, f.vAcc, f.satsUsed, f.satsL5].map(v).join(' '))
        .concat(altCase.pressures.map(p => 'P ' + p), altCase.metars.map(m => ['M', m.icao, m.lat, m.lon, m.elev, m.altim, m.temp, m.obsTime].map(v).join(' ')),
                ['O ' + altCase.model.qnh + ' ' + altCase.model.temp, 'D ' + altCase.dem.join(' '), 'N ' + altCase.geoidN, 'T ' + altCase.now]);
    const caseFile = path.join(out, 'altitude-case.txt');
    fs.writeFileSync(caseFile, lines.join('\n'));
    const j = java('AltitudeProbe', [caseFile]);
    const fixes = altCase.fixes, pres = ALT.averagePressure(altCase.pressures.map(hPa => ({ hPa })));
    const gps = ALT.gpsAltitude(fixes, altCase.geoidN, 1.0);
    const pos = ALT.averagePosition(fixes);
    const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= (tol || 1e-6), `${m}: ${a} vs ${b}`);
    near(j.lat, pos.lat, 1e-9, 'lat'); near(j.lon, pos.lon, 1e-9, 'lon'); near(j.posSigma, pos.sigma, 1e-9, 'sigma posizione');
    near(j.gps.h, gps.h, 1e-9, 'quota GPS'); near(j.gps.sigma, gps.sigma, 1e-9, 'sigma GPS');
    const metar = ALT.nearestMetar(altCase.metars, pos.lat, pos.lon, altCase.now)[0];
    const sources = [{ id: 'metar', qnh: metar.altim, sigma: ALT.metarQnhSigma(metar), refElev: metar.elev, refTempC: metar.temp },
                     { id: 'model', qnh: altCase.model.qnh, sigma: 0.8, refElev: 0, topTempC: altCase.model.temp }];
    const baros = sources.map(s => ALT.baroEstimate(pres, s, 1.0));
    near(j.baro[0].h, baros[0].h, 1e-9, 'baro METAR'); near(j.baro[1].h, baros[1].h, 1e-9, 'baro modello');
    near(j.baro[0].sigma, baros[0].sigma, 1e-9, 'sigma baro METAR');
    const comb = ALT.combineBaro(baros);
    near(j.baroComb.h, comb.h, 1e-9, 'barometro combinato');
    const dem = { h: altCase.dem[0], slope: ALT.demSlope(...altCase.dem, 60) };
    const demSigma = Math.hypot(5, dem.slope * pos.sigma);
    const all = ALT.combine([{ id: 'gps', h: gps.h, sigma: gps.sigma }, { id: 'baro', h: comb.h, sigma: comb.sigma }, { id: 'dem', h: dem.h, sigma: demSigma }]);
    near(j.result.h, all.h, 1e-9, 'quota stimata'); near(j.result.sigma, all.sigma, 1e-9, 'incertezza');
    all.weights.forEach(w => near(j.result.weights[w.id], w.w, 1e-9, 'peso ' + w.id));
    assert.strictEqual(j.result.agreement, all.agreement);
    const k = ALT.metersPerHpa(pres.p, 1013.25);
    near(j.qnhGps, ALT.qnhFrom(pres.p, gps.h), 1e-9, 'QNH dal GPS'); near(j.qnhGpsSigma, Math.hypot(gps.sigma / k, 1.0), 1e-9, 'sigma QNH dal GPS');
});

// ---------------------------------------------------------------- Riepilogo del percorso nel widget
ok('widget GPX: distanza, durata senza pause, velocità e dislivello', () => {
    const T0 = 1.8e12, pts = [];
    for (let s = 0; s <= 600; s++) {   // 10 minuti verso nord a 5 m/s, salita di 30 m, poi pausa di 2 minuti
        if (s > 300 && s < 420) continue;
        const d = (s > 300 ? s - 120 : s) * 5;
        pts.push([T0 + s * 1000, 38.1 + d / 111194.9, 13.36, 4, 5, 0.3, 100 + d / 100, 145, 5, NaN, 20, 6, 0]);
    }
    const j = java('TrackProbe', [T0, T0 + 600000, T0 + 300500, T0 + 419500, JSON.stringify({ maxHAcc: 25, maxSpeedKmh: 40, warmupAcc: 15 }), ...pts.map(p => p.join(';'))]);
    assert.ok(Math.abs(j.distance - 2400) < 10, 'distanza ' + j.distance);
    assert.ok(Math.abs(j.elapsed - 481000) < 2000, 'durata senza pausa ' + j.elapsed);
    assert.ok(Math.abs(j.avgKmh - 2400 / 481 * 3.6) < 0.2, 'media ' + j.avgKmh);
    assert.ok(Math.abs(j.maxKmh - 18) < 0.01, 'massima ' + j.maxKmh);
    assert.ok(Math.abs(j.gain - 24) < 3, 'dislivello ' + j.gain);
    assert.strictEqual(j.accepted, pts.length);
});

// ---------------------------------------------------------------- icone meteo giorno/notte
ok('icone meteo: luna dopo il tramonto, sole di giorno; tutti i codici WMO hanno un\'icona', () => {
    const WI = require(path.join(__dirname, '..', '..', 'weathericons.js'));
    const pal = [38.1157, 13.3615];
    assert.strictEqual(WI.isNight(Date.UTC(2026, 10, 28, 11, 0), ...pal, SunCalc), false, 'mezzogiorno: giorno');
    assert.strictEqual(WI.isNight(Date.UTC(2026, 10, 28, 21, 0), ...pal, SunCalc), true, 'sera: notte');
    const t = SunCalc.getTimes(new Date(Date.UTC(2026, 10, 28, 12)), ...pal).sunset.getTime();
    assert.strictEqual(WI.isNight(t - 600e3, ...pal, SunCalc), false); assert.strictEqual(WI.isNight(t + 600e3, ...pal, SunCalc), true, 'cambia al tramonto');
    assert.strictEqual(WI.name(2, false), 'wx_partly_day'); assert.strictEqual(WI.name(2, true), 'wx_partly_night'); assert.strictEqual(WI.name(61, true), 'wx_rain_night');
    assert.strictEqual(WI.name(3, true), 'wx_overcast', 'coperto: uguale giorno e notte');
    WI.CODES.forEach(c => [false, true].forEach(n => {
        const svg = WI.svg(c, n, 32);
        assert.ok(svg.startsWith('<svg') && !/NaN|undefined/.test(svg), 'svg valido ' + c);
        assert.ok(fs.existsSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'drawable', WI.name(c, n) + '.xml')), 'vettoriale ' + WI.name(c, n));
    }));
    assert.ok(WI.svg(0, true, 32).includes(WI.COLORS.moon) && !WI.svg(0, true, 32).includes(WI.COLORS.sun), 'sereno di notte: solo la luna');
});

ok('widget Tempo reale: stima istantanea e velocità verticale identiche al riquadro dell\'app (livealt.js)', () => {
    const LA = require(path.join(__dirname, '..', '..', 'livealt.js')).calc;
    const j = java('LiveProbe', []);
    const T = 1800000000000;
    const fixes = [0, 1, 2].map(i => ({ t: T + i * 1000, lat: 38.1157, lon: 13.3615, hAcc: 4, msl: 152 + i * 0.3, alt: 197, vAcc: 4, satsUsed: 20 }));
    const pressures = [995.21, 995.2, 995.19, 995.22].map(hPa => ({ hPa }));
    const sources = [{ id: 'metar', label: 'METAR LICJ', qnh: 1013.4, sigma: 0.6, refElev: 21, refTempC: 19 }, { id: 'model', label: 'modello', qnh: 1013.6, sigma: 0.8, refElev: 0, topTempC: 18.5 }];
    const r = LA.instant(ALT, { fixes, pressures, sources, dem: { h: 150.4, slope: 0.05 }, geoidN: 41, geoidSig: 1, flight: false });
    const f = LA.instant(ALT, { fixes, pressures, sources, dem: { h: 150.4, slope: 0.05 }, geoidN: 41, geoidSig: 1, flight: true });
    const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} vs ${b}`);
    near(j.h, r.final.h, 'quota'); near(j.sigma, r.final.sigma, 'incertezza');
    near(j.wgps, r.weights.gps, 'peso GPS'); near(j.wbaro, r.weights.baro, 'peso barometro'); near(j.wdem, r.weights.dem, 'peso terreno');
    assert.strictEqual(j.agreement, r.final.agreement); near(j.qnhGps, r.qnhGps.qnh, 'QNH dal GPS');
    assert.strictEqual(j.flightN, 1); near(j.flightH, f.final.h, 'in volo solo GPS');
    const ser = []; for (let i = 0; i <= 30; i++) ser.push({ t: T + i * 333, h: 100 + (300 / 3600) * i * 0.333 });
    near(j.slope, LA.slope(ser, T + 10000, 5000), 'velocità verticale');
});

ok('accelerazione: accelerometro indipendente dall\'orientamento, GPS uguale tra Java e app', () => {
    const j = java('AccelProbe', []);
    const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);
    near(j.levelN, 1, 0.01, 'telefono storto in volo livellato: 1,00 g');
    assert.ok(j.levelDyn < 0.1, 'fermo con vibrazioni: dinamica ~0 (media del vettore) ' + j.levelDyn);
    near(j.pullN, 1.5, 0.01, 'richiamata: 1,5 g');
    assert.ok(j.pullVert > 3, 'componente dinamica verso l\'alto: ' + j.pullVert);
    near(j.lon, 2, 1e-6, 'longitudinale 2 m/s²');
    near(j.lat, 109 * 3 * Math.PI / 180, 1e-6, 'laterale: velocità media degli ultimi 3 s × rotta (passando per 0°)');
    near(j.ver, 1, 1e-6, 'verticale 1 m/s²');
    const LA = require(path.join(__dirname, '..', '..', 'livealt.js')).calc;
    const T = 1800000000000, t = [], v = [], c = [], h = [];
    for (let i = 0; i < 7; i++) { t.push(T + i * 1000); v.push(100 + 2 * i); c.push((350 + 3 * i) % 360); h.push(1000 + 0.5 * i * i); }
    const g = LA.accelGps(t, v, c, h, t[6]);
    near(g[0], j.lon, 1e-9, 'JS = Java long'); near(g[1], j.lat, 1e-9, 'JS = Java lat'); near(g[2], j.ver, 1e-9, 'JS = Java vert'); near(g[3], j.tot, 1e-9, 'JS = Java totale');
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${n} test superati`);
