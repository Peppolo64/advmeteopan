// Archivio di «Reti mobili»: lettura a pezzi del file del telefono, riprese dopo una chiusura, eliminazioni, importazione.
const assert = require('assert'), path = require('path'), root = path.resolve(__dirname, '..', '..');
const C = require(path.join(root, 'cells.js')), St = require(path.join(root, 'cells-store.js'));
let n = 0; const tests = []; const test = (name, fn) => tests.push([name, fn]);
// dati inventati: antenna 123456, MCC 222 MNC 99
const T0 = Date.UTC(2026, 9, 1, 10, 0, 0), LAT = 37.9, LON = 14.05;
const cell = (st, enb, lc, pci, dbm) => [4, st, st ? '222' : '', st ? '99' : '', st ? 3471 : '', st ? enb * 256 + lc : '', pci, 1350, 3, 20000, dbm, -11, 8, '', '', '', '', '', '', 300, 0].join(':');
const line = (t, k, cells) => `N,${t},${(LAT + k * 0.0006).toFixed(7)},${(LON + (k % 7) * 0.0005).toFixed(7)},6,8,200,LTE,0,1|${cells.join('|')}`;
const fileOf = (t0, count, end, enb) => ['S,' + t0 + ',1,{"everyS":15}'].concat(Array.from({ length: count }, (_, i) => line(t0 + (i + 1) * 15000, i, [cell(1, enb || 123456, 1 + (i % 2), 269 + (i % 2), -80 - i % 20), cell(0, 0, 0, 87, -104)])), end ? ['F,' + (t0 + count * 15000 + 5000) + ',' + end] : []);
function phone(files, max) {   // finto telefono: file letti a pezzi di max righe, con posizioni in byte
    const log = [];
    return { files, log, discard: async ({ name }) => { log.push(name); delete files[name]; },
        read: async ({ name, offset }) => { const all = (files[name] || []).map(l => l + '\n'); let pos = 0, i = 0; while (i < all.length && pos < offset) pos += all[i++].length; const part = all.slice(i, i + (max || 50)); const next = pos + part.join('').length; return { lines: part.map(l => l.trim()), next, more: i + part.length < all.length }; } };
}
const dump = s => JSON.stringify([...s.S.agg.cells.values(), ...s.S.agg.radios.values()].map(r => [r.k, r.n, r.used, Object.entries(r.bins).map(([k, b]) => [k, b.map(v => +v.toFixed(5))]).sort()]).sort());

test('un rilevamento finito entra nell’archivio, letto a pezzi', async () => {
    const be = St.memoryBackend(), s = St.create({ backend: be }), p = phone({ 'cells-current.csv': fileOf(T0, 450, 'page') }, 37);
    await s.load();
    const r = await s.pull('cells-current.csv', false, p.read, p.discard);
    assert.strictEqual(r.fresh.length, 450); assert.strictEqual(r.saved.summary.scans, 450); assert.strictEqual(r.saved.reason, 'page'); assert.deepStrictEqual(p.log, ['cells-current.csv']);
    assert.strictEqual(be.db.raw.size, 3, 'tre blocchi da 200 letture'); assert.strictEqual(be.db.paths.get(r.saved.id).path.length, 450);
    assert.strictEqual(s.sites().length, 1); assert.strictEqual(s.sites()[0].id, '123456'); assert.strictEqual(s.sites()[0].cells.length, 2);
    const day = s.days[0]; assert.strictEqual(day.n, 450); assert.strictEqual(day.ms[4], 449 * 15000);
    assert.strictEqual(s.S.log.length, 450, 'due celle alternate: un cambio a ogni lettura');
});
test('5G senza codice: salvato, recuperato una volta sola dalle registrazioni già fatte, tolto con la registrazione', async () => {
    const nr = l => l.map(x => (x[0] === 'N' ? x.replace(',LTE,', ',NR_NSA,') + '|' + [5, 2, '', '', '', '', '', '', '', '', -105, -13, 20, '', '', '', '', '', '', 300, 0].join(':') : x)), be = St.memoryBackend(), s = St.create({ backend: be }), p = phone({ a: nr(fileOf(T0, 250, 'page')) });
    await s.load(); const { saved } = await s.pull('a', false, p.read, p.discard), good = dump(s); assert.strictEqual(s.S.agg.radios.size, 3); assert.strictEqual(s.partners('4.222.99.123456').length, 2); assert.strictEqual(be.db.paths.get(saved.id).path[0][8], -105);
    // com'era l'archivio con le versioni fino alla 3.25.0
    assert.strictEqual(s.S.agg.radios.size, 3); [...be.db.cells.keys()].filter(k => C.hostCell(k)).forEach(k => be.db.cells.delete(k)); const q = be.db.sessions.get(saved.id); delete q.nsa; const t = be.db.paths.get(saved.id); t.path = t.path.map(x => x.slice(0, 8));
    for (let i = 0; i < 2; i++) { const b = St.create({ backend: be }); await b.load(); assert.strictEqual(dump(b), good, 'apertura ' + i); } assert.strictEqual(be.db.paths.get(saved.id).path[0][8], -105);
    const c = St.create({ backend: be }); await c.load(); const parts = []; for await (const x of c.exportParts('t')) parts.push(x); const d = St.create({ backend: St.memoryBackend() }); await d.load(); await d.replaceAll(C.readArchive(parts.join(''))); assert.strictEqual(d.partners('4.222.99.123456').length, 2); assert.strictEqual((await d.path(saved.id)).path.length, 250);
    await c.removeSession(saved.id); assert.strictEqual(c.S.agg.cells.size + c.S.agg.radios.size, 0);
});
test('pagina chiusa a metà: si riparte dal punto giusto, senza doppioni', async () => {
    const whole = St.create({ backend: St.memoryBackend() }), f = fileOf(T0, 320, 'battery');
    await whole.load(); const w = phone({ a: f.slice() }); await whole.pull('a', false, w.read, w.discard);
    const be = St.memoryBackend();
    let files = { a: f.slice(0, 130) };
    for (const [upTo, active] of [[130, true], [131, true], [255, true], [322, false]]) {   // ogni volta una pagina nuova
        const s = St.create({ backend: be }); await s.load(); files = { a: f.slice(0, upTo) };
        const p = phone(files, 40); await s.pull('a', active, p.read, p.discard); await s.pull('a', active, p.read, p.discard).catch(() => {});
        if (active) { assert(s.S.cur, 'in corso'); assert.strictEqual(s.S.cur.scans.length, upTo - 1); }
    }
    const end = St.create({ backend: be }); await end.load();
    assert.strictEqual(dump(end), dump(whole)); assert.strictEqual(end.S.sessions.length, 1); assert.strictEqual(end.S.sessions[0].summary.scans, 320); assert.strictEqual(end.S.sessions[0].live, false);
    assert.deepStrictEqual(end.days, whole.days); assert.strictEqual(end.S.log.length, whole.S.log.length); assert.strictEqual((await end.scansOf(end.S.sessions[0].id)).length, 320);
});
test('file già archiviato ma non ancora scartato: non si conta due volte', async () => {
    const be = St.memoryBackend(), f = fileOf(T0, 30, 'page'), a = St.create({ backend: be }); await a.load();
    const p = phone({ x: f.slice() }); await a.pull('x', false, p.read, async () => { throw new Error('chiusa prima di scartare'); }).catch(() => {});
    const b = St.create({ backend: be }); await b.load(); const before = dump(b); const r = await b.pull('x', false, p.read, p.discard);
    assert.strictEqual(r.saved, null); assert.strictEqual(dump(b), before); assert.deepStrictEqual(p.log, ['x']);
});
test('interrotto dal sistema, in pausa, perso e tornato, vuoto', async () => {
    const s = St.create({ backend: St.memoryBackend() }); await s.load();
    const t = T0, l = [`S,${t},1,{}`, line(t + 15000, 0, [cell(1, 123456, 1, 269, -90)]), `X,${t + 20000},37.9000000,14.0500000,lost`, `N,${t + 30000},,,,,,,1,0`, `X,${t + 40000},,,back`, line(t + 45000, 1, [cell(1, 123456, 1, 269, -91)]), `P,${t + 50000}`, `R,${t + 3650000}`, line(t + 3660000, 2, [cell(1, 123456, 1, 269, -92)])];
    const p = phone({ a: l, b: [`S,${t + 9e6},0,{}`, `F,${t + 9e6 + 5},page`] });
    const r = await s.pull('a', false, p.read, p.discard);
    assert.strictEqual(r.saved.reason, 'killed'); assert.strictEqual(r.saved.events.length, 2); assert.strictEqual(r.saved.events[1].lat, null); assert.deepStrictEqual(r.saved.pauses, [[t + 50000, t + 3650000]]);
    assert.strictEqual(s.days[0].ms[4], 15000, 'la pausa non conta'); assert.strictEqual(s.days[0].ms[0], 15000); assert.deepStrictEqual(s.S.log.map(e => e.kind), ['cell', 'lost', 'back']);
    assert.strictEqual((await s.pull('b', false, p.read, p.discard)).saved, null); assert.strictEqual(s.S.sessions.length, 1, 'niente rilevamenti vuoti'); assert.deepStrictEqual(p.log, ['a', 'b']);
});
test('memoria piena: errore senza perdere né contare due volte', async () => {
    const be = St.memoryBackend(), real = be.commit; let fail = 0; be.commit = ops => (fail-- > 0 ? Promise.reject(new Error('piena')) : real(ops));
    const s = St.create({ backend: be }), w = St.create({ backend: St.memoryBackend() }), f = fileOf(T0, 260, 'page'); await s.load(); await w.load();
    const p = phone({ a: f.slice(0, 231) }, 60), q = phone({ a: f.slice() }); await s.pull('a', true, p.read, p.discard); p.files.a = f.slice();
    fail = 1; await assert.rejects(s.pull('a', false, p.read, p.discard)); assert.deepStrictEqual(p.log, []); await s.load(); await s.pull('a', false, p.read, p.discard); await w.pull('a', false, q.read, q.discard);
    assert.strictEqual(dump(s), dump(w)); assert.deepStrictEqual(s.days, w.days); assert.strictEqual(s.S.sessions[0].summary.scans, 260);
});
test('due richieste insieme non contano doppio', async () => {
    const s = St.create({ backend: St.memoryBackend() }); await s.load(); const p = phone({ a: fileOf(T0, 60) });
    await Promise.all([1, 2, 3].map(() => s.pull('a', true, p.read, p.discard)));
    assert.strictEqual(s.S.cur.scans.length, 60); assert.strictEqual(s.sites()[0].n, 60);
});
test('eliminare un rilevamento toglie solo le sue letture', async () => {
    const be = St.memoryBackend(), s = St.create({ backend: be }), only = St.create({ backend: St.memoryBackend() }); await s.load(); await only.load();
    const A = fileOf(T0, 80, 'page'), B = fileOf(T0 + 1e8, 50, 'page'), D = fileOf(T0 + 2e8, 20, 'page', 777);
    for (const f of [A, B, D]) { const p = phone({ a: f }); await s.pull('a', false, p.read, p.discard); }
    { const p = phone({ a: A }); await only.pull('a', false, p.read, p.discard); }
    await s.editSite('4.222.99.777', { name: 'Da togliere' });
    await s.removeSession('c' + (T0 + 1e8)); await s.removeSession('c' + (T0 + 2e8));
    const norm = x => dump(x).replace(/-0\b/g, '0'); assert.strictEqual(norm(s), norm(only)); assert.strictEqual(s.S.sessions.length, 1); assert.strictEqual(s.sites().length, 1); assert.strictEqual(be.db.sites.has('4.222.99.777'), false);
    assert.strictEqual([...be.db.raw.keys()].every(k => k.startsWith('c' + T0 + '#')), true); assert.strictEqual(be.db.cells.size, s.S.agg.cells.size + s.S.agg.radios.size);
});
test('stima a piccoli passi, salvata e non rifatta senza letture nuove', async () => {
    const be = St.memoryBackend(), s = St.create({ backend: be }); await s.load(); const p = phone({ a: fileOf(T0, 120, 'page') }); await s.pull('a', false, p.read, p.discard);
    let k = 0, done = []; while (s.pendingEstimates() && k++ < 5000) done = done.concat(s.estimate(2));
    assert.deepStrictEqual(done, ['4.222.99.123456']); await s.flush();
    const one = s.site('4.222.99.123456'); assert(one.est && one.r > 0 && Number.isFinite(one.lat)); assert.deepStrictEqual(one.est, C.estimateSite(C.groupSites(s.S.agg).get(one.k), s.S.agg));
    const t = St.create({ backend: be }); await t.load(); assert.strictEqual(t.pendingEstimates(), 0); assert.strictEqual(t.site(one.k).lat, one.lat);
    await t.editSite(one.k, { fix: { lat: 37.91, lon: 14.06, src: 'osm', ref: 'node/1', t: 1 }, name: 'Monte' }); assert.strictEqual(t.site(one.k).lat, 37.91); assert.strictEqual(t.site(one.k).r, 0);
    await t.editSite(one.k, { fix: null, name: '' }); assert.strictEqual(t.site(one.k).lat, one.lat); assert.strictEqual(t.site(one.k).name, '');
});
test('esportazione e importazione riportano tutto', async () => {
    const s = St.create({ backend: St.memoryBackend() }); await s.load(); const p = phone({ a: fileOf(T0, 90, 'page') }); await s.pull('a', false, p.read, p.discard);
    await s.editSite('4.222.99.123456', { name: 'Collina «A»', fix: { lat: 37.91, lon: 14.06, src: 'mano', ref: '', t: 5 } }); await s.addSpeed({ t: T0, mode: 'light', down: 20.5, up: 4, ping: 40, jitter: 3, bytes: 1e7, via: 'cellular', net: 'LTE', band: 'B3', dbm: -90, key: '4.222.99.31604737', lat: null, lon: null });
    let text = ''; for await (const x of s.exportParts('Demo')) text += x;
    const a = C.readArchive(text); assert.strictEqual(a.cells.length, 3); assert.strictEqual(a.sessions[0].path.length, 90); assert.strictEqual(a.device, 'Demo');
    const be = St.memoryBackend(), t = St.create({ backend: be }); await t.load(); await t.addSpeed({ t: 1, mode: 'full' }); await t.replaceAll(a);
    assert.strictEqual(t.S.speed.length, 1); assert.strictEqual(t.S.log.length, 90); assert.strictEqual(t.site('4.222.99.123456').name, 'Collina «A»'); assert.strictEqual(t.sites()[0].n, 90); assert.strictEqual((await t.path('c' + T0)).path.length, 90);
    const u = St.create({ backend: be }); await u.load(); assert.strictEqual(dump(u), dump(t)); let again = ''; for await (const x of u.exportParts('Demo')) again += x;
    const cut = x => x.replace(/"exportedAt":\d+/, ''); const v = St.create({ backend: St.memoryBackend() }); await v.load(); await v.replaceAll(C.readArchive(again)); let third = ''; for await (const x of v.exportParts('Demo')) third += x; assert.strictEqual(cut(third), cut(again), 'esportare e importare di nuovo non cambia nulla');
    await u.wipe(); assert(u.empty()); assert(Object.values(be.db).every(m => !m.size));
});
test('letture dal vivo: statistiche ogni 15 secondi e cambi di cella, non antenne', async () => {
    const be = St.memoryBackend(), s = St.create({ backend: be }); await s.load();
    for (let i = 0; i < 60; i++) s.seen(C.normScan(C.parseScanLine(line(T0 + i * 2000, 0, [cell(1, 123456, i < 30 ? 1 : 2, 269, -90)]))));
    await s.flush(); assert.strictEqual(s.sites().length, 0); assert.strictEqual(s.days[0].n, 8); assert.deepStrictEqual(s.S.log.map(e => e.kind), ['cell']); assert.strictEqual(be.db.log.size, 1);
    await s.resetStats(); await s.resetLog(); assert(s.empty());
});
test('cronologia limitata a circa 3000 eventi', async () => {
    const be = St.memoryBackend(), s = St.create({ backend: be }); await s.load(); const p = phone({ a: fileOf(T0, 4000, 'page') }, 500); await s.pull('a', false, p.read, p.discard);
    assert(s.S.log.length <= 3300 && s.S.log.length >= 3000); assert.strictEqual(be.db.log.size, s.S.log.length);
});
test('vicina riconosciuta dal canale e dal codice fisico', async () => {
    const s = St.create({ backend: St.memoryBackend() }); await s.load(); const p = phone({ a: fileOf(T0, 20, 'page') }); await s.pull('a', false, p.read, p.discard);
    const c = C.normScan(C.parseScanLine(line(T0 + 1e7, 0, [cell(1, 999, 1, 5, -90), cell(0, 0, 0, 270, -100), cell(0, 0, 0, 300, -100)])));
    assert.strictEqual(s.knownNeighbour(c.neigh[0], { lat: LAT, lon: LON }).site, '4.222.99.123456'); assert.strictEqual(s.knownNeighbour(c.neigh[1], null), null);
});
(async () => { for (const [name, fn] of tests) { await fn(); n++; console.log('ok', name); } console.log(`test-cells-store: ${n}/${tests.length}`); })().catch(e => { console.error(e); process.exit(1); });
