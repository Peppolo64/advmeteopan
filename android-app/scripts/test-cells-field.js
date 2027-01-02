// Copertura stimata (cells-field.js): precisione su zone simulate, incertezza onesta, rilievi, fasce e file esportati
const assert = require('assert'), path = require('path'), C = require(path.join(__dirname, '..', '..', 'cells.js')), F = require(path.join(__dirname, '..', '..', 'cells-field.js'));
let count = 0; const ok = (name, fn) => { fn(); count++; console.log('ok -', name); };
const rng = seed => { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
function shadow(r, sd, corr) { const m = new Map(), val = (i, j) => { const k = i + '_' + j; if (!m.has(k)) m.set(k, gauss(r)); return m.get(k); };
    return (x, y) => { const gx = x / corr, gy = y / corr, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy]; return sd * (w[0] * val(i, j) + w[1] * val(i + 1, j) + w[2] * val(i, j + 1) + w[3] * val(i + 1, j + 1)) / Math.hypot(...w); }; }
const LA = 37.9, LO = 14.05, M = 111320, KX = M * Math.cos(LA * Math.PI / 180), at = (x, y) => ({ lat: LA + y / M, lon: LO + x / KX }), P1 = at(-2500, -2500), P2 = at(2500, 2500), BOX = { s: P1.lat, n: P2.lat, w: P1.lon, e: P2.lon };
const sitesOf = agg => [...C.groupSites(agg).values()].map(s => { const e = C.estimateSite(s, agg); return Object.assign({}, s, { est: e, lat: e ? e.lat : NaN, lon: e ? e.lon : NaN, r: e ? e.r68 : NaN }); });
const scan = (k, x, y, cells, net) => { const p = at(x, y); return C.normScan(C.parseScanLine(`N,${1.7e12 + k * 15000},${p.lat},${p.lon},6,8,200,${net || 'LTE'},${cells.length ? 0 : 1},1${cells.length ? '|' + cells.join('|') : ''}`)); };
const cell = (gen, cid, dbm, more) => { const m = Object.assign({ st: 1, mcc: '222', mnc: '99', pci: 30, ch: 1350, ta: '' }, more); return [gen, m.st, m.mcc, m.mnc, m.mcc && 1, cid, m.pci, m.ch, 3, 20000, dbm, -10, 8, '', '', m.ta, '', '', '', 200, 0].join(':'); };
/** Quattro antenne a tre settori, ombre casuali, sei tratti di strada; truth(x, y) è la potenza vera */
function world(seed) {
    const r = rng(seed), agg = C.emptyAgg(), T = [0, 1, 2, 3].map(i => ({ x: (r() - 0.5) * 4400, y: (r() - 0.5) * 4400, p0: -95 + gauss(r) * 6, n: 3.1 + r() * 0.8, az: r() * 120, id: 1000 + i, sh: [0, 1, 2].map(() => shadow(r, 5, 110)), wide: shadow(r, 4, 500) }));
    const rx = (x, y) => T.flatMap(t => { const d = Math.hypot(x - t.x, y - t.y), b = Math.atan2(x - t.x, y - t.y) * 180 / Math.PI; return [0, 1, 2].map(s => { const o = Math.abs((((b - t.az - s * 120 + 540) % 360) + 360) % 360 - 180); return { t, s, p: t.p0 - 10 * t.n * Math.log10(Math.hypot(d, 60) / 1000) - Math.min(22, 12 * (o / 65) ** 2) + t.sh[s](x, y) + t.wide(x, y) }; }); }).sort((a, b) => b.p - a.p);
    const way = Array.from({ length: 7 }, () => [(r() - 0.5) * 4200, (r() - 0.5) * 4200]), road = []; let k = 0;
    for (let i = 1; i < 7; i++) { const [a, b] = [way[i - 1], way[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 0; d < L; d += 60) { const x = a[0] + (b[0] - a[0]) * d / L, y = a[1] + (b[1] - a[1]) * d / L; road.push([x, y]);
        C.addScan(agg, scan(k++, x, y, rx(x, y).slice(0, 7).map((c, q) => cell(4, q ? '' : c.t.id * 256 + c.s + 1, Math.round(c.p + gauss(r) * 2), { st: q ? 0 : 1, mcc: q ? '' : '222', mnc: q ? '' : '99', pci: (c.t.id - 1000) * 3 + c.s })))); } }
    return { agg, road, truth: (x, y) => rx(x, y)[0].p };
}
const field = (agg, more) => F.run(Object.assign({ readings: F.readings(agg, '22299'), agg, sites: sitesOf(agg), plmn: '22299', gen: 0, bounds: BOX, cell: 70, dem: null }, more));
const W = [17, 34, 51, 68, 85].map(s => { const w = world(s); w.f = field(w.agg); return w; });

ok('precisione e incertezza: vicino alle letture, più lontano, e dichiarata onestamente', () => {
    const R = [[0, 100], [100, 300], [300, 700]].map(() => ({ e: 0, n: 0, in: 0, flat: 0 }));
    W.forEach(w => { const f = w.f, all = F.readings(w.agg), mean = all.reduce((a, r) => a + r.dbm, 0) / all.length; for (let j = 0; j < f.h; j += 2) for (let i = 0; i < f.w; i += 2) { const c = j * f.w + i, x = (f.west + (i + 0.5) * f.dLon - LO) * KX, y = (f.south + (f.h - j - 0.5) * f.dLat - LA) * M, d = Math.min(...w.road.map(p => Math.hypot(p[0] - x, p[1] - y))); if (d >= 700 || !(f.conf[c] > 0)) continue; const b = R[d < 100 ? 0 : d < 300 ? 1 : 2], e = f.dbm[c] - w.truth(x, y); b.n++; b.e += e * e; b.flat += (mean - w.truth(x, y)) ** 2; if (Math.abs(e) < f.sd[c]) b.in++; } });
    const rms = R.map(b => Math.sqrt(b.e / b.n)); console.log('   errore (dB):', rms.map(v => v.toFixed(1)).join(' · '), '— dentro l’incertezza:', R.map(b => Math.round(100 * b.in / b.n) + '%').join(' · '));
    assert.ok(rms[0] < 4.8 && rms[1] < 7 && rms[2] < 9, rms.join()); R.forEach(b => { assert.ok(b.in / b.n > 0.58 && b.in / b.n < 0.88, 'copertura ' + b.in / b.n); assert.ok(b.e < b.flat * 0.75, 'meglio della media della zona'); });
    console.log('   prova:', W.map(w => w.f.nets[4].rmse.toFixed(1) + '/' + w.f.nets[4].tested).join(' ')); W.forEach(w => assert.ok(w.f.nets[4].rmse > 2 && w.f.nets[4].rmse < 9 && w.f.nets[4].tested > 50));
});
ok('lontano dalle letture il colore sparisce, e il valore in un punto coincide con la griglia', () => {
    const agg = C.emptyAgg(); for (let i = 0; i < 20; i++) C.addScan(agg, scan(i, i * 40, 0, [cell(4, 256001, -90 - i)]));
    const far = at(20000, 0), f = field(agg, { bounds: { s: BOX.s, n: BOX.n, w: BOX.w, e: far.lon }, cell: 120 }), q = at(400, 0), v = F.valueAt(f, q.lat, q.lon); assert.ok(Math.abs(v.dbm + 100) < 4, v.dbm); assert.ok(v.conf > 0.9); assert.strictEqual(F.valueAt(f, far.lat, far.lon - 0.01), null); assert.strictEqual(F.valueAt(f, 10, 10), null);
    const mid = at(1500, 0), m = F.valueAt(f, mid.lat, mid.lon); assert.ok(!m || m.conf < v.conf); assert.strictEqual(field(agg, { bounds: { s: 45, n: 45.1, w: 9, e: 9.1 } }), null); assert.strictEqual(field(agg, { gen: 5 }), null);
});
ok('punti senza segnale: zona pessima, solo per l’operatore di quel rilevamento', () => {
    const agg = C.emptyAgg(), l = []; for (let i = 0; i < 30; i++) { const s = scan(i, i * 60, 0, i >= 12 && i < 20 ? [] : [cell(4, 256001, -85)]); l.push(s); C.addScan(agg, s); }
    const p = C.sessionPath(l), lost = F.lostPoints(p, '22299'); assert.strictEqual(lost.length, 8); assert.strictEqual(F.lostPoints(p, '22201').length, 0);
    const q = at(16 * 60, 0), v = F.valueAt(field(agg, { lost }), q.lat, q.lon), w = F.valueAt(field(agg), q.lat, q.lon); assert.ok(v.dbm < -112, v.dbm); assert.ok(w.dbm > -100); assert.strictEqual(F.pathReadings(p, '22299').length, 22);
});
ok('reti e operatori: 5G aggiunto al 4G, rete prevalente, niente miscele tra operatori', () => {
    const agg = C.emptyAgg(); for (let i = 0; i < 40; i++) { C.addScan(agg, scan(i, i * 50, 0, i < 20 ? [cell(4, 256001, -90), cell(5, '', -85, { st: 2, mcc: '', mnc: '', pci: 501, ch: 636666 })] : [cell(2, 5001, -80)], i < 20 ? 'NR_NSA' : 'EDGE')); C.addScan(agg, scan(100 + i, i * 50, 30, [cell(4, 999001, -60, { mnc: '01' })])); }
    const r = F.readings(agg, '22299'), n = g => r.filter(x => x.gen === g).length; assert.ok(n(5) >= 15 && n(4) >= 15 && n(2) >= 15); assert.ok(r.every(x => x.dbm < -79)); assert.deepStrictEqual(F.operators(agg).map(o => o.plmn).sort(), ['22201', '22299']);
    const f = field(agg), A = at(300, 0), B = at(1700, 0); assert.strictEqual(F.valueAt(f, A.lat, A.lon).gen, 5); assert.strictEqual(F.valueAt(f, B.lat, B.lon).gen, 2);
    const g5 = field(agg, { gen: 5 }), b5 = F.valueAt(g5, B.lat, B.lon); assert.ok(!b5 || b5.conf < 0.3, 'dove il telefono ha usato altro il 5G non si promette');
});
ok('5G di cui il telefono dà solo la potenza: legato alla cella 4G, su mappa, stima e portata', () => {
    const agg = C.emptyAgg(), bare = (d, m) => cell(5, '', d, Object.assign({ st: 2, mcc: '', mnc: '', pci: '', ch: '' }, m)), l = []; for (let i = 0; i < 40; i++) { const s = scan(i, i * 50, 0, [cell(4, 256001 + (i > 19), -90), bare(-105)], 'NR_NSA'); l.push(s); C.addScan(agg, s); }
    assert.deepStrictEqual([...agg.radios.keys()].sort(), ['5.222.99.0.256001', '5.222.99.0.256002']); const r = agg.radios.get('5.222.99.0.256001'); assert.deepStrictEqual(r.anchor, { '4.222.99.1000': 20 }); assert.strictEqual(C.hostCell(r.k), '4.222.99.256001'); assert.strictEqual(C.hostCell('5.222.99.636666.501'), '');
    const q = F.readings(agg, '22299').filter(x => x.gen === 5); assert.ok(q.length >= 30 && q.every(x => x.dbm === -105)); const A = at(500, 0), v = F.valueAt(field(agg, { gen: 5 }), A.lat, A.lon); assert.strictEqual(v.gen, 5); assert.ok(Math.abs(v.dbm + 105) < 4, v.dbm);
    const S = sitesOf(agg), a = F.runReach({ agg, sites: S, targets: [S[0].k], plmn: '22299', gen: 5, mode: 'hear', bounds: BOX, readings: F.readings(agg, '22299'), seen: F.servedBy(agg, true) }).areas; assert.ok(a.length && a[0].est.length && a[0].seen.length);
    const p = C.sessionPath(l); assert.strictEqual(p.path[0][8], -105); assert.strictEqual(F.pathReadings(p, '22299').filter(x => x.gen === 5).length, 40);
    l.forEach(s => C.addScan(agg, s, -1)); assert.strictEqual(agg.cells.size + agg.radios.size, 0, 'tolta la registrazione non resta niente');
    const no = C.emptyAgg(); C.addScan(no, scan(1, 0, 0, [cell(4, 256001, -90), cell(5, '', -105, { st: 0, mcc: '', mnc: '', pci: '', ch: '' })])); C.addScan(no, scan(2, 0, 0, [bare(-105)])); assert.strictEqual(no.radios.size, 0, 'una vicina senza codici o senza 4G resta fuori');
});
ok('rilievi: dietro una cresta il segnale cala, in piano no', () => {
    const ridge = x => (x > 900 && x < 1100 ? 250 : 0); assert.strictEqual(F.terrainLoss(() => 0, 0, 0, 2500, 0, 1800), 0); const L = F.terrainLoss(ridge, 0, 0, 2000, 0, 1800); assert.ok(L > 20 && L <= F.F.maxLoss, L); assert.strictEqual(F.terrainLoss(ridge, 0, 0, 800, 0, 1800), 0); assert.strictEqual(F.terrainLoss(() => NaN, 0, 0, 800, 0, 1800), 0); assert.ok(F.terrainLoss(ridge, 0, 0, 2000, 0, 800) < L || L === F.F.maxLoss);
    const agg = C.emptyAgg(); let k = 0; for (let y = -600; y <= 600; y += 60) for (const x of [300, 600, 1500, 1800]) C.addScan(agg, scan(k++, x, y, [cell(4, 256001, Math.round(-85 - 35 * Math.log10(Math.hypot(x, y) / 500) - (x > 1100 ? 22 : 0)))]));
    const S = sitesOf(agg); Object.assign(S[0], at(0, 0), { fix: {}, r: 0 }); const dem = (la, lo) => ridge((lo - LO) * KX), f = field(agg, { sites: S, dem }), g = field(agg, { sites: S }), q = at(1300, 900), a = F.valueAt(f, q.lat, q.lon); assert.ok(f.terrain && f.shade > 0.5); assert.ok(!g.terrain); assert.ok(a.dbm < -105, a.dbm);
});
ok('livelli e colori continui', () => {
    for (const g of [2, 3, 4, 5]) for (let d = -135; d < -45; d++) { const s = F.score(g, d); assert.strictEqual(Math.min(4, Math.floor(s + 1e-9)), C.level(g, d), `${g} ${d}`); assert.ok(F.score(g, d + 1) >= s); }
    const c = [[255, 0, 0], [200, 50, 0], [200, 200, 0], [100, 200, 0], [0, 200, 0]]; c.forEach((x, i) => assert.deepStrictEqual(F.colorAt(i + 0.5, c), x)); assert.deepStrictEqual(F.colorAt(0, c), c[0]); assert.deepStrictEqual(F.colorAt(5, c), c[4]);
});
ok('fasce GeoJSON: anelli chiusi, orientati, senza sovrapposizioni, ogni punto nella fascia giusta', () => {
    const inRing = (r, x, y) => { let on = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) on = !on; return on; };
    const turn = r => r.slice(0, -1).reduce((a, p, i) => a + p[0] * r[i + 1][1] - r[i + 1][0] * p[1], 0);
    W.slice(0, 3).forEach(w => { const f = w.f, B = F.bands(f); let n = 0; assert.ok(B.length >= 3);
        B.forEach(b => b.polygons.forEach(p => p.forEach((r, i) => { assert.deepStrictEqual(r[0], r[r.length - 1]); assert.ok(r.length >= 4); assert.ok(i ? turn(r) < 0 : turn(r) > 0, 'verso'); assert.strictEqual(new Set(r.slice(0, -1).map(String)).size, r.length - 1, 'anello che si tocca'); })));
        for (let c = 0; c < f.w * f.h; c += 13) { if (f.conf[c] < 0.5) continue; const s = F.score(f.gen[c], f.dbm[c]); if (Math.abs(s - Math.round(s)) < 0.03) continue; const x = f.west + (c % f.w + 0.5) * f.dLon + 3e-6, y = f.south + (f.h - Math.floor(c / f.w) - 0.5) * f.dLat + 3e-6, hit = B.filter(b => b.polygons.some(p => inRing(p[0], x, y) && !p.slice(1).some(h => inRing(h, x, y)))); if (!hit.length) continue; n++; assert.strictEqual(hit.length, 1); assert.strictEqual(hit[0].lvl, Math.min(4, Math.floor(s))); } assert.ok(n > 60, 'punti ' + n); });
    const g = JSON.parse(F.toGeoJson(W[0].f, { colors: [[1, 2, 3], [1, 2, 3], [1, 2, 3], [1, 2, 3], [1, 2, 3]], operator: 'X', sites: [{ title: 'A', lat: 1, lon: 2, r: 3, props: { codice: 5 } }] })); assert.strictEqual(g.features.pop().properties.tipo, 'antenna'); assert.ok(g.features.every(x => x.properties.rete === 'LTE' && x.properties.fill === '#010203'));
});
ok('ZIP e GeoTIFF: struttura, valori, coordinate', () => {
    assert.strictEqual(F.crc32(Buffer.from('123456789')), 0xCBF43926); const z = Buffer.from(F.zip([['è.txt', 'ciao'], ['b', new Uint8Array([1, 2])]])); assert.strictEqual(z.readUInt32LE(0), 0x04034b50); assert.strictEqual(z.readUInt16LE(z.length - 12), 2); assert.strictEqual(z.readUInt32LE(z.readUInt32LE(z.length - 6)), 0x02014b50);
    const f = W[0].f, t = Buffer.from(F.geoTiff(f, 'nota')), tags = {}; assert.strictEqual(t.toString('latin1', 0, 2), 'II'); let last = 0; for (let i = 0, n = t.readUInt16LE(8); i < n; i++) { const p = 10 + i * 12, k = t.readUInt16LE(p); assert.ok(k > last); last = k; tags[k] = [t.readUInt32LE(p + 4), t.readUInt32LE(p + 8)]; }
    assert.strictEqual(tags[256][1], f.w); assert.strictEqual(tags[257][1], f.h); assert.strictEqual(t.length, tags[273][1] + f.w * f.h * 12); assert.strictEqual(t.readDoubleLE(tags[33550][1]), f.dLon); assert.ok(Math.abs(t.readDoubleLE(tags[33922][1] + 32) - F.boundsOf(f).n) < 1e-12);
    const c = f.conf.findIndex(v => v > 0), o = f.conf.findIndex(v => !v); assert.strictEqual(t.readFloatLE(tags[273][1] + c * 12), f.dbm[c]); if (o >= 0) assert.strictEqual(t.readFloatLE(tags[273][1] + o * 12), -9999);
    const b = new Uint8Array(100001).map((v, i) => i * 7); assert.ok(Buffer.from(F.base64(b), 'base64').equals(Buffer.from(b)));
});
const inPoly = (P, x, y) => P.some(p => { let on = false; p.forEach(r => { for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) on = !on; }); return on; });
ok('portata: dove la usi, fin dove si sente, per settore, con la parte letta davvero', () => {
    const w = world(17), S = sitesOf(w.agg), run = o => F.runReach(Object.assign({ agg: w.agg, sites: S, targets: S.map(s => s.k), plmn: '22299', gen: 0, mode: 'use', bounds: BOX, readings: F.readings(w.agg, '22299'), seen: F.servedBy(w.agg, o.mode === 'hear') }, o));
    const use = run({}), hear = run({ mode: 'hear' }); assert.strictEqual(use.areas.length, S.length); assert.ok(use.areas.some(a => a.seen.length) && !use.terrain);
    use.areas.concat(hear.areas).forEach(a => a.est.concat(a.seen).forEach(p => p.forEach(r => { assert.deepStrictEqual(r[0], r[r.length - 1]); assert.ok(r.length >= 4); })));
    let two = 0, lost = 0, n = 0; for (let x = -2300; x < 2300; x += 90) for (let y = -2300; y < 2300; y += 90) { const p = at(x, y), u = use.areas.filter(a => inPoly(a.est, p.lon, p.lat)), h = hear.areas.filter(a => inPoly(a.est, p.lon, p.lat)); n++; if (u.length > 1) two++; if (u.some(a => !h.some(b => b.k === a.k))) lost++; }
    assert.ok(two / n < 0.05, 'una sola antenna in uso per punto: ' + two / n); assert.ok(lost / n < 0.05, 'dove la usi si sente: ' + lost / n);
    const b = F.reachBounds(S[0], F.servedBy(w.agg).filter(p => p.cell.startsWith(S[0].k))), sp = run({ targets: [S[0].k], split: true, bounds: b }).areas; assert.ok(sp.length >= 2 && sp.every(a => a.k === S[0].k)); assert.strictEqual(new Set(sp.map(a => a.sector)).size, sp.length);
    const A = Object.assign({ title: 'A & B', operator: 'X', mode: 'use', color: '#0e7490' }, use.areas[0]), g = JSON.parse(F.withReach('', [A])); assert.ok(g.features.length >= 1 && g.features.every(f => f.properties.tipo === 'portata')); assert.match(F.reachKml(C.sitesToKml([], 'T'), [A]), /A &amp; B: portata stimata[\s\S]*<\/Document>/); assert.strictEqual(F.withReach('x', []), 'x');
});
ok('si calcola a piccoli passi, in fretta, con molte letture', () => {
    const agg = C.emptyAgg(); for (let i = 0; i < 9000; i++) C.addScan(agg, scan(i, (i % 95) * 55 - 2500, Math.floor(i / 95) * 55 - 2500, [cell(4, 256001 + (i % 3), -95)]));
    const g = F.compute({ readings: F.readings(agg, '22299'), agg, sites: sitesOf(agg), plmn: '22299', gen: 0, bounds: BOX, cell: 40 }); let r, worst = 0, n = 0; const t0 = Date.now(); do { const t = process.hrtime.bigint(); r = g.next(); worst = Math.max(worst, Number(process.hrtime.bigint() - t) / 1e6); n++; } while (!r.done); console.log(`   ${r.value.w}×${r.value.h} punti in ${Date.now() - t0} ms, passo più lungo ${Math.round(worst)} ms`); assert.ok(worst < 250, worst); assert.ok(n > 100);
});
console.log(`\n${count} prove superate`);
