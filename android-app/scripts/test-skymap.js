// Test dei calcoli della Mappa Stellare estesa (skycore.js, starmap-data.js) e dei cataloghi della cartella sky/
process.env.TZ = 'Europe/Rome';
const assert = require('assert'), path = require('path'), fs = require('fs');
const www = path.join(__dirname, '..', 'www');
global.window = global;
const C = require(path.join(www, 'skycore.js')), D = require(path.join(www, 'starmap-data.js'));
const AE = (() => { const m = { exports: {} }; new Function('module', 'exports', 'define', fs.readFileSync(path.join(www, 'sky', 'astronomy.js'), 'utf8'))(m, m.exports, undefined); return m.exports; })();
['dso.js', 'cultures.js', 'minor.js'].forEach(f => require(path.join(www, 'sky', f)));
let n = 0;
function ok(name, fn) { fn(); n++; console.log('ok -', name); }
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} atteso ${b} ± ${tol}, ottenuto ${a}`);
const DEG = Math.PI / 180, DAY = 86400000;
const earth = t => { const e = AE.HelioVector('Earth', new Date(t)); return [e.x, e.y, e.z]; };
const radec = v => [((Math.atan2(v[1], v[0]) / DEG) + 360) % 360, Math.asin(v[2]) / DEG];

ok('proiezioni: inversa esatta, scala 1 al centro, stessi rami nella versione GLSL', () => {
    Object.entries(C.PROJ).forEach(([k, p]) => {
        for (const t of [0.001, 0.3, 0.9, Math.min(1.3, p.max)]) near(p.inv(p.r(t)), t, 1e-9, k);
        near(p.r(1e-5) / 1e-5, 1, 1e-6, k);
        assert.ok(p.r(p.fov / 2 * DEG) > 0 && p.fov / 2 * DEG <= p.max + 0.02, `${k}: campo massimo dentro la proiezione`);
    });
    assert.deepStrictEqual(Object.values(C.PROJ).map(p => p.i), [0, 1, 2, 3, 4]);
});
ok('rifrazione: come Astronomy Engine, e si inverte', () => {
    for (const a of [-20, -1, -0.5, 0, 1, 5, 20, 45, 80]) near(C.refraction(a), AE.Refraction('normal', a), 0.01, `a ${a}°`);
    for (const a of [0, 0.5, 3, 30]) near(C.unrefract(a + C.refraction(a)), a, 1e-4);
    assert.ok(C.extinction(90) < 0.001 && C.extinction(5) > 1.5 && C.extinction(0) > 5);
});
ok('orbite: cometa NEOWISE del luglio 2020 e Halley nel 1986', () => {
    const t = Date.UTC(2020, 6, 15), c = window.SkyMinor.comets.find(x => /NEOWISE/.test(x[0])), g = C.minorGeo('com', c, t, earth(t)), [ra, dec] = radec(g.vec);
    near(ra, 115.5, 1.5, 'AR'); near(dec, 46.7, 1, 'Dec'); near(g.dist, 0.79, 0.03, 'distanza'); assert.ok(g.mag < 4);
    const h = window.SkyMinor.comets.find(x => /Halley/.test(x[0])), p = C.cometHelio(h, h[1]);
    near(Math.hypot(...p), h[2], 1e-6, 'al perielio la distanza è q');
});
ok('orbite: il moto kepleriano generale coincide con i casi noti (ellisse, parabola, iperbole)', () => {
    // un periodo dopo si torna allo stesso punto
    const P = 365.25 * Math.pow(2.5, 1.5) * 1.0000, a = C.orbitPos(2.0, 0.2, 10, 20, 30, 100), b = C.orbitPos(2.0, 0.2, 10, 20, 30, 100 + 2 * Math.PI / 0.01720209895 * Math.pow(2.5, 1.5));
    a.forEach((x, i) => near(x, b[i], 1e-6)); assert.ok(P > 0);
    // equazione di Barker: q = 1, anomalia vera 90° dopo 109,6 · (4/3)/√2... giorni
    const t90 = Math.SQRT2 / 0.01720209895 * (1 + 1 / 3);
    near(Math.hypot(...C.orbitPos(1, 1, 0, 0, 0, t90)), 2, 1e-6, 'parabola a 90°');
    near(Math.hypot(...C.orbitPos(1, 1.0000001, 0, 0, 0, t90)), 2, 1e-4, 'quasi parabola');
    const hyp = C.orbitPos(1, 3, 0, 0, 0, 1000); assert.ok(Math.hypot(...hyp) > 15);
});
ok('asteroidi: Cerere e Vesta vicino alle opposizioni pubblicate', () => {
    const mag = (n, t) => C.minorGeo('ast', window.SkyMinor.asteroids.find(a => a[0] === n), t, earth(t));
    const v = mag(4, Date.UTC(2025, 4, 2)); assert.ok(v.elong > 168, 'Vesta in opposizione il 2/5/2025: ' + v.elong); near(v.mag, 5.7, 0.4);
    // l'orbita di Cerere è inclinata di 10°: l'elongazione non arriva a 180°, ma il massimo deve cadere nel giorno giusto
    const best = Array.from({ length: 41 }, (_, i) => Date.UTC(2025, 8, 12) + i * DAY).reduce((x, t) => (mag(1, t).elong > mag(1, x).elong ? t : x));
    near((best - Date.UTC(2025, 9, 2)) / DAY, 0, 2, 'giorno dell\'opposizione di Cerere'); near(mag(1, best).mag, 7.6, 0.4);
});
ok('lettura degli elementi: formato MPC e formato Stellarium', () => {
    const mpc = '    CK20F030  2020 07  3.6800  0.294664  0.999178   37.2786   61.0093  128.9375  20200531  12.0  4.0  C/2020 F3 (NEOWISE)                                      MPEC 2020-L06';
    const [r] = C.parseMpcComets(mpc);
    assert.strictEqual(r[0], 'C/2020 F3 (NEOWISE)'); near(r[1], 2459034.18, 0.01); near(r[2], 0.294664, 1e-9); near(r[4], 37.2786, 1e-6); near(r[6], 128.9375, 1e-6); assert.strictEqual(r[7], 12);
    const s = C.parseStelComets('[x]\nname = 10P/Tempel (2026)\niau_designation = P/1873 N1\norbit_TimeAtPericenter = 2461254.6\norbit_PericenterDistance = 1.4177\norbit_Eccentricity = 0.537\norbit_ArgOfPericenter = 195.4\norbit_AscendingNode = 117.8\norbit_Inclination = 12.0\nabsolute_magnitude = 5\nslope_parameter = 10\ntype = comet\n\n[y]\nname = Ceres\ntype = asteroid');
    assert.strictEqual(s.length, 1); assert.strictEqual(s[0][0], '10P/Tempel'); assert.strictEqual(s[0][8], 10);
    assert.strictEqual(C.usefulComets([r], Date.UTC(2020, 6, 1)).length, 1); assert.strictEqual(C.usefulComets([r], Date.UTC(2027, 0, 1)).length, 0);
});
ok('orizzonte reale: una parete a nord dà l\'angolo giusto, il mare è appena sotto lo zero', () => {
    const lat = 46, lon = 8, wall = (z, x, y) => { const N = 2 ** z, la = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / N))) / DEG; return la > lat + 10 / 111.19 ? 2000 : 500; };
    const h = C.horizonFromDem(lat, lon, wall, NaN);
    near(h[0], Math.atan2(1500 - 1.7 - 6.8, 10000) / DEG, 0.35, 'nord'); near(h[C.HN / 2], 0, 0.3, 'sud');
    assert.ok(C.horizonTiles(lat, lon).length < 40, 'pochi tile da scaricare');
    assert.strictEqual(C.horizonFromDem(lat, lon, () => NaN, NaN), null);
    near(C.horizonAt(Float32Array.from([0, 10, 0, 0]), 45), 5, 1e-6);
    Object.keys(C.LANDSCAPES).forEach(k => C.landscape(k).forEach(x => assert.ok(x >= 0 && x < 40, k)));
});
ok('eventi 2027 da Palermo: eclissi di Sole del 2 agosto, opposizioni, stagioni', () => {
    const t0 = Date.UTC(2027, 0, 1), out = [];
    C.eventSteps(AE, t0, t0 + 365 * DAY, 38.12, 13.36, [['Perseidi', 8, 12, 100, 48, 58]], out).forEach(f => f());
    const day = re => { const e = out.find(x => re.test(x.title)); assert.ok(e, String(re)); return new Date(e.t).toISOString().slice(0, 10); };
    assert.strictEqual(day(/Eclissi parziale di Sole/), '2027-08-02'); assert.strictEqual(day(/Opposizione di Marte/), '2027-02-19'); assert.strictEqual(day(/Opposizione di Giove/), '2027-02-11');
    assert.strictEqual(day(/Equinozio di marzo/), '2027-03-20'); assert.strictEqual(day(/Venere e Marte vicini/), '2027-11-25'); assert.strictEqual(out.filter(e => e.title === 'Luna piena').length, 12);
    assert.ok(out.every(e => isFinite(e.t) && e.title && !/undefined|NaN/.test(e.title + e.text)));
});
ok('pianificatore: finestra di buio e ordine per scomparsa', () => {
    const noon = Date.UTC(2027, 0, 1, 11), sun = t => -Math.cos((t - noon) / DAY * 2 * Math.PI + Math.PI) * 40, w = C.darkWindow(sun, noon);
    assert.ok(w && w[2] === -18 && w[1] > w[0]); assert.strictEqual(C.darkWindow(() => 10, noon), null);
    const early = { id: 'a', alt: t => (t < w[0] + 2 * 3600000 ? 40 : 0) }, late = { id: 'b', alt: () => 50 }, never = { id: 'c', alt: () => 5 };
    assert.deepStrictEqual(C.plan([late, never, early], w, 15).map(x => x.id), ['a', 'b']);
});
ok('misura, coordinate scritte, sovrapposizione dei dischi', () => {
    const m = C.measure({ ra: 0, dec: 0 }, { ra: 1, dec: 0 }); near(m.sep, 1, 1e-9); near(m.pa, 90, 1e-6);
    near(C.parseCoords('5h 35m 24s -5° 27′').ra, 83.85, 1e-6); near(C.parseCoords('5h 35m −5 27').dec, -5.45, 1e-9); near(C.parseCoords('83.85 +5.4').dec, 5.4, 1e-9);
    ['vega', 'm31', 'ngc 253', '400 20', ''].forEach(s => assert.strictEqual(C.parseCoords(s), null, s));
    assert.strictEqual(C.overlap(1, 1, 3), 0); assert.strictEqual(C.overlap(1, 1.1, 0), 1); near(C.overlap(1, 0.5, 0), 0.25, 1e-9); near(C.overlap(1, 1, 1), 0.391, 0.001);
});
ok('Tycho-2 dal testo di VizieR', () => {
    const r = D.parseTycho('#x\nRAmdeg\tDEmdeg\tBTmag\tVTmag\ndeg\tdeg\tmag\tmag\n---\t---\t---\t---\n 56.1\t24.2\t9.5\t9.0\n\t\t9\t9\n57\t24\t\t10.0');
    assert.strictEqual(r.length, 2); near(r[0][2], 8.955, 1e-6); near(r[0][3], 0.425, 1e-6);
});
ok('cataloghi: NGC/IC, culture, disegni e corpi minori sono completi e coerenti', () => {
    const d = window.SkyDSO; assert.ok(d.rows.length > 13000); assert.ok(d.rows.every(r => r[2] >= 0 && r[2] < 360 && Math.abs(r[3]) <= 90));
    const names = new Set(d.rows.map(r => r[0])); assert.strictEqual(names.size, d.rows.length, 'nomi unici');
    const c = window.SkyCultures; assert.ok(c.list.length >= 12 && c.asterisms.length > 50); assert.strictEqual(Object.keys(c.art).length, 85);
    Object.values(c.art).forEach(a => assert.ok(fs.existsSync(path.join(www, 'sky', 'art', a[0])), a[0]));
    const m = window.SkyMinor; assert.ok(m.comets.length > 100 && m.asteroids.length > 200 && m.pm.length % 3 === 0);
    m.comets.forEach(x => assert.ok(x.length === 9 && x.slice(1).every(isFinite), x[0]));
});
console.log(`\n${n} test superati`);
