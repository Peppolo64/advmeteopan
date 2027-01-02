// «Esporta per Gruppo Gite» (gruppo-gite.js): contenuto, zone private, firma, scelte salvate
const assert = require('assert'), path = require('path'), { createHash } = require('crypto'), R = path.join(__dirname, '..', '..');
const C = require(path.join(R, 'cells.js')), F = require(path.join(R, 'cells-field.js')), G = require(path.join(R, 'gruppo-gite.js')), { fakeCert, fakeChain, unzip, DIGEST } = require('./e2e/attest.js');
const sha = b => createHash('sha256').update(b).digest('hex'), tests = [], test = (n, f) => tests.push([n, f]);
const LAT = 38, LON = 14, T0 = 1790000000000, M = 111320, HOME = { lat: LAT, lon: LON };
// strada verso nord che parte da casa: una lettura ogni 100 m
const cell = (st, enb, mnc) => [4, st, st ? '222' : null, st ? mnc : null, st ? 100 : null, st ? enb * 256 + 1 : null, 12, 1350, 3, 20000, -90, -10, 5, null, null, null, null, null, null, 0, 0];
const scan = (i, enb, mnc) => [T0 + i * 15000, +(LAT + i * 100 / M).toFixed(6), LON, 6, 1, 100, 'LTE', 0, 1, [cell(1, enb, mnc || '88'), cell(0)]];
const sess = (id, x) => Object.assign({ id, name: 'Prova ' + id, startedAt: +id.slice(1), endedAt: +id.slice(1) + 9e5, settings: {}, events: [], pauses: [] }, x);
const prefs = x => Object.assign(G.readPrefs(''), x);
async function make(o) {
    const raw = o.raw || {}, r = await G.build(Object.assign({ prefs: prefs(), sites: [], rawOf: async id => raw[id] || [], pathOf: async () => null, gpxOf: async () => null, attest: async c => fakeChain(c), crc32: F.crc32, app: '1.2.3', device: 'Demo' }, o));
    const m = unzip(Buffer.from(r.bytes)); return { r, m, i: JSON.parse(m.get('indice.json')) };
}
const near = (z, row) => C.distanceM(z, { lat: row[1], lon: row[2] });

test('letture originali intatte, impronte e sfida corrette', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => scan(i, 500)), s = sess('c' + T0), { r, m, i } = await make({ items: G.recordings([s, sess('c5', { live: true })], []), raw: { [s.id]: rows } });
    assert.deepStrictEqual(JSON.parse(m.get(i.sessions[0].files[0])).rows, rows); assert.strictEqual(r.scans, 40); assert.deepStrictEqual(i.operators, { 22288: 40 }); assert.strictEqual(i.type, G.TYPE);
    const want = [...m].filter(([n]) => !/^(manifesto\.txt|firma\.json)$/.test(n)).map(([n, b]) => `${sha(b)}  ${n}`).sort().join('\n'), f = JSON.parse(m.get('firma.json'));
    assert.strictEqual(m.get('manifesto.txt').toString(), want); assert.strictEqual(f.challenge, sha(`${G.TYPE}-v1\n${want}`)); assert.strictEqual(G.whyNot(f.chain, f.challenge), ''); assert.strictEqual(f.chain.length, 3);
});
test('rilevamento lungo: a pezzi, nessuna lettura persa', async () => {
    const rows = Array.from({ length: 12000 }, (_, i) => scan(i % 300, 500)), s = sess('c' + T0), { m, i } = await make({ items: G.recordings([s], []), raw: { [s.id]: rows } }), f = i.sessions[0].files;
    assert.ok(f.length > 1, 'pezzi ' + f.length); f.forEach(x => assert.ok(m.get(x).length < 1.6e6)); assert.strictEqual(f.reduce((a, x) => a + JSON.parse(m.get(x)).rows.length, 0), 12000);
});
test('zona privata: copre sempre il posto, senza indicarlo col centro', () => {
    for (let k = 0; k < 500; k++) { const z = G.makeZone(HOME, 300, 'Casa'), d = C.distanceM(z, HOME); assert.ok(d > 40 && d <= 152, 'spostamento ' + d); for (let a = 0; a < 360; a += 30) { const p = C.destination(HOME, a, 298); assert.ok(G.inZone([z], p.lat, p.lon, 0)); } }
});
test('zona privata: via letture vicine, imprecise o senza posizione, eventi e antenne', async () => {
    const z = G.makeZone(HOME, 500, 'Casa'), s = sess('c' + T0, { events: [{ t: 1, lat: LAT, lon: LON, kind: 'lost' }, { t: 2, lat: null, lon: null, kind: 'back' }, { t: 3, lat: LAT + 0.05, lon: LON, kind: 'lost' }] });
    const rows = Array.from({ length: 60 }, (_, i) => scan(i, i < 5 ? 400 : 500)).concat([[T0, null, null, null, null, null, 'LTE', 0, 1, [cell(1, 999, '88')]], [T0, LAT + 1000 / M, LON, 800, 1, 1, 'LTE', 0, 1, [cell(1, 998, '88')]]]);
    const fix = (k, lat) => ({ k, name: 'vicino casa', fix: { lat, lon: LON, src: 'manual', t: 1 } }), { m, i } = await make({ items: G.recordings([s], []), raw: { [s.id]: rows }, prefs: prefs({ zones: [z] }), sites: [fix('4.222.88.500', LAT + 0.04), fix('4.222.88.400', LAT + 0.04), fix('4.222.88.777', LAT + 0.04)] });
    const left = JSON.parse(m.get(i.sessions[0].files[0])).rows; assert.ok(left.length > 40 && left.length < 57); left.forEach(r => assert.ok(near(z, r) > z.r));
    assert.deepStrictEqual(i.sessions[0].events.map(e => e.t), [3]); assert.deepStrictEqual(JSON.parse(m.get('antenne.json')).map(a => a.k), ['4.222.88.500'], 'solo antenne sentite nelle letture esportate');
    assert.ok(![...m.values()].some(b => /asa/.test(b.toString()) || b.includes(String(z.lat))), 'né nome né posizione della zona');
});
test('percorso: nessun punto nella zona e nessuna linea che la attraversa', () => {
    const z = { lat: LAT + 1000 / M, lon: LON, r: 200, size: 200 }, rec = { points: Array.from({ length: 40 }, (_, i) => [T0 + i * 5000, LAT + i * 50 / M, LON, 5]), pauses: [[T0 - 9, T0 - 5]], signals: Array.from({ length: 40 }, (_, i) => [T0 + i * 5000, 4, -90]) };
    global.SkyCells = C; const P = require(path.join(R, 'tracker.js')).calc, c = G.cleanTrack(rec, [z]); assert.ok(c.points.length < 34 && c.points.length > 25); c.points.forEach(p => assert.ok(C.distanceM(z, { lat: p[1], lon: p[2] }) > 200)); assert.strictEqual(c.pauses.length, 2);
    const gone = rec.points.filter(p => !c.points.includes(p)).map(p => p[0]); c.signals.forEach(s => assert.ok(gone.every(t => Math.abs(t - s[0]) > 30000)));
    const raw = c.points.map(p => ({ t: p[0], lat: p[1], lon: p[2], hAcc: p[3], speed: 10, speedAcc: 0.5, msl: 100 })), out = P.process(raw, { settings: { profile: 'hike' }, pauses: c.pauses });
    for (let i = 1; i < out.points.length; i++) if (!out.points[i].newSeg) assert.ok(out.points[i].t - out.points[i - 1].t < 30000 && Math.sign(out.points[i].lat - z.lat) === Math.sign(out.points[i - 1].lat - z.lat), 'la linea attraversa la zona');
    assert.strictEqual(G.cleanTrack(rec, []), rec, 'senza zone nulla cambia');
});
test('percorso e antenne insieme: una voce sola; archivio importato: tracciato leggero', async () => {
    const t = { id: 't' + T0, name: 'Etna', startedAt: T0, endedAt: T0 + 1 }, s = sess('c' + (T0 + 5), { settings: { track: T0 } }), old = sess('c7', { imported: true, settings: undefined }), items = G.recordings([s, old], [t, { id: 't9', name: 'solo gps', startedAt: 9 }]);
    assert.deepStrictEqual(items.map(x => [x.id, !!x.session, !!x.track]), [[s.id, true, true], ['t9', false, true], ['c7', true, false]]);
    const p = { keys: ['4.222.01.128001', '4.222.10.256001'], path: [[1, LAT, LON, 4, -90, -9, 3, 0], [2, LAT + 0.1, LON, 4, -95, -9, 3, 1], [3, LAT + 0.11, LON, 0, null, null, null, -1]] }, z = { lat: LAT, lon: LON, r: 500, size: 300 };
    const { r, m, i } = await make({ items, raw: { [s.id]: [scan(90, 500)] }, pathOf: async () => p, prefs: prefs({ zones: [z] }), gpxOf: async id => (id === t.id ? { gpx: '<gpx/>', points: 9, signal: true } : { gpx: '', points: 0 }) });
    assert.strictEqual(r.empty, 1); assert.strictEqual(i.tracks.length, 1); assert.strictEqual(i.sessions[0].track, t.id); assert.strictEqual(i.sessions[1].mode, 'path');
    const q = JSON.parse(m.get('misure/c7-1.json')); assert.deepStrictEqual(q.keys, ['4.222.10.256001'], 'via anche il codice della cella tolta'); assert.deepStrictEqual(q.rows.map(x => x[7]), [0, -1]); assert.deepStrictEqual(i.sessions[1].operators, { 22210: 1 });
});
test('nulla da esportare: errore, nessuna firma chiesta', async () => {
    let n = 0; await assert.rejects(make({ items: G.recordings([sess('c1')], []), raw: { c1: [scan(0, 1)] }, prefs: prefs({ zones: [{ lat: LAT, lon: LON, r: 900, size: 600 }] }), attest: async () => { n++; } }), /Non resta nulla/); assert.strictEqual(n, 0);
});
test('firma: letta dal certificato, telefoni non adatti riconosciuti', () => {
    const c = 'ab'.repeat(32), a = G.readAttestation(fakeCert(c)); assert.deepStrictEqual(a, { level: 1, challenge: c, locked: true, boot: 0, packages: ['it.skyguardian.app'], digests: [DIGEST] }); assert.deepStrictEqual(G.readAttestation(fakeCert(c, { critical: true })), a);
    const why = o => G.whyNot(fakeChain(c, o), c); assert.strictEqual(why(), ''); assert.strictEqual(why({ level: 2 }), ''); assert.match(why({ level: 0 }), /chip/); assert.match(why({ noExt: true }), /chip/); assert.match(why({ locked: false }), /modificato/); assert.match(why({ boot: 1 }), /modificato/);
    assert.match(G.whyNot(fakeChain(c), 'cd'.repeat(32)), /non corrisponde/); assert.match(G.whyNot([], c), /chip/);
    const b = fakeCert(c); for (let i = 0; i < b.length; i++) G.readAttestation(b.subarray(0, i)); for (let i = 0; i < b.length; i++) { const x = Buffer.from(b); x[i] ^= 0xff; G.readAttestation(x); }   // file rovinati: mai un errore o un ciclo infinito
});
test('scelte salvate: codice stabile, valori rovinati scartati', () => {
    const a = G.readPrefs(null); assert.match(a.code, /^[0-9a-f]{32}$/); assert.deepStrictEqual(G.readPrefs(JSON.stringify(a)), a); assert.notStrictEqual(G.readPrefs('{').code, a.code);
    const b = G.readPrefs(JSON.stringify({ code: 'x', nick: ' <img>\u0001 ' + 'a'.repeat(99), zones: [{ lat: 'a' }, null, { lat: 1, lon: 2, r: 3 }], off: ['c1', 't2', '<b>'] })); assert.ok(b.nick.length <= 40 && !/[<>]/.test(b.nick)); assert.strictEqual(b.zones.length, 1); assert.deepStrictEqual(b.off, ['c1', 't2']);
});
(async () => { for (const [n, f] of tests) { await f(); console.log('ok -', n); } console.log(`\n${tests.length} test superati`); })().catch(e => { console.error(e); process.exit(1); });
