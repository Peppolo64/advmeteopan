// Test dell'altitudine e della velocità verticale istantanee (livealt.js) contro le funzioni del pannello Altitudine
const assert = require('assert');
const path = require('path');
global.window = global;
require(path.join(__dirname, '..', '..', 'altimeter.js'));
const { calc: L } = require(path.join(__dirname, '..', '..', 'livealt.js'));
const A = window.SkyAltimeter.calc;
let n = 0;
function ok(name, fn) { fn(); n++; console.log('ok -', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} atteso ${b} ± ${tol}, ottenuto ${a}`);
const T = 1.8e12;

ok('velocità verticale: salita costante di 300 m/h (barometro a 3 Hz, GPS a 1 Hz)', () => {
    const v = 300 / 3600, baro = [], gps = [];
    for (let i = 0; i <= 30; i++) baro.push({ t: T + i * 333, h: 100 + v * i * 0.333 });
    for (let i = 0; i <= 12; i++) gps.push({ t: T + i * 1000, h: 100 + v * i + (i % 2 ? 1.5 : -1.5) });   // rumore GPS
    near(L.slope(baro, T + 10000, L.VS_WINDOW.baro) * 3600, 300, 0.5, 'barometro');
    near(L.slope(gps, T + 12000, L.VS_WINDOW.gps) * 3600, 300, 1500, 'GPS (rumoroso)');
    near(L.slope(baro, T + 10000, 5000) * L.FT_MIN_PER_MS, 300 / 3600 * 196.85, 0.05, 'ft/min');
});

ok('velocità verticale: pochi dati o intervallo troppo breve = non disponibile', () => {
    assert.ok(Number.isNaN(L.slope([{ t: T, h: 1 }, { t: T + 500, h: 2 }], T + 600, 5000)));
    assert.ok(Number.isNaN(L.slope([{ t: T, h: 1 }, { t: T + 300, h: 2 }, { t: T + 600, h: 3 }], T + 600, 5000)), 'meno di 2 s');
    assert.ok(Number.isNaN(L.slope([], T, 5000)));
});

ok('stima istantanea identica al pannello Altitudine (GPS + barometro su METAR e modello + terreno, pesi)', () => {
    const fixes = [0, 1, 2].map(i => ({ t: T + i * 1000, lat: 38.1157, lon: 13.3615, hAcc: 4, msl: 152 + i * 0.3, alt: 197, vAcc: 4, satsUsed: 20 }));
    const pressures = [995.21, 995.2, 995.19, 995.22].map((hPa, i) => ({ t: T + i * 333, hPa }));
    const sources = [{ id: 'metar', label: 'METAR LICJ', qnh: 1013.4, sigma: 0.6, refElev: 21, refTempC: 19 }, { id: 'model', label: 'modello', qnh: 1013.6, sigma: 0.8, refElev: 0, topTempC: 18.5 }];
    const dem = { h: 150.4, slope: 0.05 };
    const r = L.instant(A, { fixes, pressures, sources, dem, geoidN: 41, geoidSig: 1 });
    const gps = A.gpsAltitude(fixes, 41, 1), pres = A.averagePressure(pressures);
    const comb = A.combineBaro(sources.map(s => A.baroEstimate(pres, s, 1.0)));
    const all = A.combine([{ id: 'gps', h: gps.h, sigma: gps.sigma }, { id: 'baro', h: comb.h, sigma: comb.sigma }, { id: 'dem', h: dem.h, sigma: Math.hypot(5, dem.slope * 4) }]);
    near(r.final.h, all.h, 1e-9, 'quota'); near(r.final.sigma, all.sigma, 1e-9, 'incertezza');
    near(r.weights.gps + r.weights.baro + r.weights.dem, 1, 1e-9, 'pesi');
    assert.strictEqual(r.final.agreement, all.agreement);
    near(r.qnhGps.qnh, A.qnhFrom(pres.p, gps.h), 1e-9, 'QNH dal GPS');
    assert.strictEqual(r.baroList.length, 2);
});

ok('offline o senza barometro: solo le fonti disponibili', () => {
    const fixes = [{ t: T, lat: 38.1, lon: 13.3, hAcc: 5, msl: 80, vAcc: 5 }];
    const noQnh = L.instant(A, { fixes, pressures: [{ t: T, hPa: 1000 }], sources: null, dem: null, geoidN: NaN, geoidSig: 3 });
    assert.ok(noQnh.final && noQnh.final.n === 1 && !noQnh.baro && noQnh.weights.gps === 1, 'solo GPS');
    assert.ok(noQnh.qnhGps && Number.isFinite(noQnh.qnhGps.qnh), 'QNH ricostruito dal GPS');
    const none = L.instant(A, { fixes: [], pressures: [], sources: null, dem: null });
    assert.strictEqual(none.final, null);
});

console.log(`\n${n} test superati`);
