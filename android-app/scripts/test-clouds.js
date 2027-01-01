// Test dei calcoli di «Nuvole & stasera»
const assert = require('assert');
const C = require('../www/sg-clouds.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };
const hour = o => Object.assign({ t: 0, total: 0, low: 0, mid: 0, high: 0, temp: 15, dew: 7, rh: 50, rain: 0, vis: 30000, cape: 0, levels: [], models: [] }, o);

ok('voto: buio sereno 10, di giorno niente, Luna e nuvole tolgono punti', () => {
    assert.strictEqual(C.score(hour(), -30, { alt: -10, illum: 1 }), 10);
    assert.strictEqual(C.score(hour(), -5, null), null);
    assert.strictEqual(C.score(hour({ low: 100, total: 100 }), -30, null), 0);
    assert.strictEqual(C.score(hour({ high: 100, total: 100 }), -30, null), 4);
    assert.ok(C.score(hour(), -30, { alt: 45, illum: 1 }) <= 7);
});
ok('strati e posizione: sopra, dentro, sotto', () => {
    const levels = [[500, 0], [900, 90], [1200, 85], [2000, 5], [9000, 40]].map(([h, cover]) => ({ h, cover }));
    const list = C.layers(hour({ levels }), 300, false);
    assert.deepStrictEqual(list.map(l => l.type), ['stratus', 'cirrus']);
    assert.strictEqual(C.position(list, 1000).key, 'inside');
    assert.strictEqual(C.position(list, 2500).key, 'sea');
    assert.strictEqual(C.position(list, 400).key, 'under');
    assert.strictEqual(C.layers(hour({ low: 50 }), 0, true).length, 1);   // senza livelli: le fasce
    assert.strictEqual(C.cumulusBase(hour(), 100), 1100);
});
ok('migliore finestra, notte scelta e accordo dei modelli', () => {
    const h = 3600000;
    const b = C.best([null, 3, 8, 9, 2, 9].map((s, i) => ({ score: s, t: i * h })));
    assert.deepStrictEqual([b.top, b.from, b.to], [9, 2 * h, 4 * h]);
    const hours = Array.from({ length: 72 }, (_, i) => ({ t: Date.parse('2026-12-30T00:00:00Z') + i * h }));
    const night = C.nightHours(hours, '2026-12-31', h);
    assert.strictEqual(night.length, 24);
    assert.strictEqual(night[0].t, Date.parse('2026-12-31T11:00:00Z'));
    assert.strictEqual(C.agreement([{ total: 10 }, { total: 80 }]).label, 'bassa');
});
ok('lettura della risposta, anche senza livelli e modelli', () => {
    const p = C.parse({ elevation: 100, utc_offset_seconds: 3600, hourly: { time: [0], cloud_cover: [40] } }, null);
    assert.strictEqual(p.hours[0].total, 40);
    assert.strictEqual(p.hours[0].low, null);
    assert.ok(C.url(1, 2).includes('cloud_cover_850hPa') && !C.url(1, 2, false).includes('hPa'));
});
ok('ragioni del voto e giorno della notte', () => {
    const why = C.scoreParts(hour({ low: 20, rh: 90 }), -30, { alt: 30, illum: 0.5 });
    assert.deepStrictEqual(why.parts.map(p => p[0]), ['Nubi basse', 'Luna', 'Umidità oltre 85%']);
    assert.ok(Math.abs(why.value - (10 - why.parts.reduce((s, p) => s + p[1], 0))) < 1e-9);
    assert.strictEqual(C.nightDate(Date.parse('2027-01-02T01:00:00Z'), 3600000), '2027-01-01');
    assert.strictEqual(C.nightDate(Date.parse('2027-01-02T12:00:00Z'), 3600000), '2027-01-02');
});
const A = require('../www/sg-astro.js');
const air = (ws, o) => Object.assign({ wind: 5, gust: 8, pressure: 900, aod: 0.08,
    levels: A.PRESSURE.map(p => { const h = Math.round(44330 * (1 - Math.pow(p / 1013, 0.19))); return { p, h, temp: 15 - 0.0065 * h, rh: 50, ws: ws(h), wd: 270 }; }) }, o);
ok('seeing: peggiora col vento in quota, al suolo e con gli strati turbolenti', () => {
    const calm = A.seeing(air(() => 15), 500), jet = A.seeing(air(h => (h > 8000 ? 200 : 15)), 500), gusty = A.seeing(air(() => 15, { wind: 40, gust: 70 }), 500);
    assert.ok(calm > 0.5 && calm < 2, 'calmo ' + calm);
    assert.ok(jet > calm && gusty > calm && jet < 5 && gusty < 5, `${calm} ${jet} ${gusty}`);
    assert.strictEqual(A.turbulence(air(() => 15).levels, 500).length, 0);
    assert.ok(A.turbulence(air(h => (h > 8000 ? 200 : 15)).levels, 500).length >= 1);
    assert.strictEqual(A.jet(air(h => h / 100).levels).p, 200);
    assert.strictEqual(A.seeing({ levels: [] }, 0), null);
});
ok('strato cattivo e secondo indice', () => {
    const lv = temps => temps.map(([h, temp]) => ({ h, temp }));
    const bad = A.badLayer(lv([[100, 20], [1000, 16], [2000, 12], [3000, 3], [4000, -1], [5000, -5]]), 0);
    assert.deepStrictEqual([bad.base, bad.top, +bad.gradient.toFixed(1)], [2000, 3000, 0.9]);
    assert.strictEqual(A.badLayer(lv([[1000, 10], [2000, 9], [3000, 8]]), 0), null);
    assert.strictEqual(A.seeing2(1, [], null), 1);
    assert.ok(A.seeing2(1, [{}, {}], bad) > 1.4);
});
ok('acqua precipitabile, trasparenza, magnitudine limite e rugiada', () => {
    const o = air(() => 10), w = A.pwv(o.levels, 0);
    assert.ok(w > 8 && w < 35, 'pwv ' + w);
    assert.ok(A.extinction(Object.assign({}, o, { aod: 0.5 }), 0) > A.extinction(o, 0) + 0.4);
    const base = { sky: 6.8, ext: 0.22, moon: { alt: -5, illum: 1 }, sunAlt: -30, total: 0, low: 0, mid: 0, high: 0 };
    assert.strictEqual(A.limitingMag(base), 6.8);
    assert.ok(A.limitingMag(Object.assign({}, base, { moon: { alt: 50, illum: 1 } })) < 5);
    assert.strictEqual(A.limitingMag(Object.assign({}, base, { total: 100 })), null);
    assert.ok(A.starCount(6) > 2000 && A.starCount(6) < 3500);
    assert.deepStrictEqual([A.dew(10, 9).level, A.dew(10, 7).level, A.dew(10, 2).level, A.dew(null, 2)], ['alto', 'medio', 'basso', null]);
    assert.ok(A.colorSky({ total: 40, high: 50, mid: 0, low: 0 }) > 80 && A.colorSky({ total: 100, high: 0, mid: 0, low: 100 }) === 0);
});
ok('lettura dei dati in quota e degli aerosol, anche se mancano', () => {
    const m = A.parse({ hourly: { time: [3600], wind_speed_200hPa: [120], geopotential_height_200hPa: [11800], wind_speed_10m: [4] } }, { hourly: { time: [3600], aerosol_optical_depth: [0.2] } });
    const h = m.get(3600000);
    assert.deepStrictEqual([h.levels.length, h.levels[0].ws, h.wind, h.aod], [1, 120, 4, 0.2]);
    assert.strictEqual(A.parse(null, null).size, 0);
    assert.ok(A.url(1, 2).includes('relative_humidity_500hPa') && A.airUrl(1, 2).startsWith('https://air-quality-api.'));
});
console.log(`\n${n} test superati`);
