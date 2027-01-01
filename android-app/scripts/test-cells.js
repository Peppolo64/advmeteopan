// Test dei calcoli di «Reti mobili» (cells.js): bande, valori delle celle, archivio, stima delle antenne, statistiche, esportazioni
const assert = require('assert');
const path = require('path');
const C = require(path.join(__dirname, '..', '..', 'cells.js'));

let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log('ok - ' + name); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≠ ${b} ± ${tol}`);

// lettura LTE inventata: [gen, stato, MCC, MNC, TAC, ECI, PCI, canale, banda, kHz, RSRP, RSRQ, SNR, RSSI, CQI, TA, …, età, SIM]
const lte = (o) => { const d = Object.assign({ st: 1, mcc: '222', mnc: '99', tac: 3471, cid: 123456 * 256 + 2, pci: 269, ch: 1350, band: 3, bw: 20000, p: -94, q: -12, s: 8, rssi: -65, cqi: 9, ta: 3, age: 400, sim: 0 }, o);
    return [4, d.st, d.mcc, d.mnc, d.tac, d.cid, d.pci, d.ch, d.band, d.bw, d.p, d.q, d.s, d.rssi, d.cqi, d.ta, null, null, null, d.age, d.sim]; };
const scan = (o, cells) => C.normScan(Object.assign({ t: 1.7e12, lat: 37.9, lon: 14.05, acc: 8, spd: 1, fixAge: 500, net: 'LTE', svc: 0, data: 1 }, o, { cells }));

ok('bande 4G: canali ai limiti e frequenze', () => {
    assert.deepStrictEqual([C.bandLte(0).band, C.bandLte(599).band, C.bandLte(600).band, C.bandLte(1350).band, C.bandLte(6400).band, C.bandLte(3175).band, C.bandLte(9300).band, C.bandLte(37900).band, C.bandLte(9920).band], [1, 1, 2, 3, 20, 7, 28, 38, 32]);
    near(C.bandLte(1350).freq, 1820, 1e-9); near(C.bandLte(6400).freq, 816, 1e-9); near(C.bandLte(3175).freq, 2662.5, 1e-9); near(C.bandLte(9300).freq, 767, 1e-9);
    assert.strictEqual(C.bandLte(5009), null, 'canale tra due bande'); assert.strictEqual(C.bandLte(NaN), null);
    for (let i = 1; i < C.LTE_BANDS.length; i++) assert.ok(C.LTE_BANDS[i][2] > C.LTE_BANDS[i - 1][3], 'bande ordinate e senza sovrapposizioni');
});
ok('bande 5G, 3G e 2G, anche per Paese', () => {
    near(C.nrFreq(600000), 3000, 1e-9); near(C.nrFreq(2016667), 24250.08, 1e-9); near(C.nrFreq(158000), 790, 1e-9);
    assert.strictEqual(C.bandNr(636666, null, '222').label, 'n78'); assert.strictEqual(C.bandNr(640000, null, '310').label, 'n48'); assert.strictEqual(C.bandNr(670000, null, '222').label, 'n77');
    assert.strictEqual(C.bandNr(156000, null, '222').label, 'n28'); assert.strictEqual(C.bandNr(160000, null, '222').label, 'n20'); assert.strictEqual(C.bandNr(636666, 77, '222').label, 'n77', 'la banda comunicata dal telefono ha la precedenza');
    assert.strictEqual(C.bandNr(2079167, null, '222').label, 'n257');
    assert.strictEqual(C.bandWcdma(10563).label, 'B1'); assert.strictEqual(C.bandWcdma(2950).label, 'B8'); near(C.bandWcdma(2950).freq, 930, 1e-9);
    assert.strictEqual(C.bandGsm(20, '222').name, 900); assert.strictEqual(C.bandGsm(1000, '222').name, 900); near(C.bandGsm(600, '222').freq, 1822.8, 1e-6);
    assert.strictEqual(C.bandGsm(600, '310').name, 1900); assert.strictEqual(C.bandOf(4, NaN, 20).label, 'B20', 'canale non comunicato: resta la banda');
});
ok('cella 4G: codici, potenza, ASU, distanza dal TA', () => {
    const c = C.normCell(lte());
    assert.strictEqual(c.enb, 123456); assert.strictEqual(c.lcid, 2); assert.deepStrictEqual(c.nid, [89, 2]); assert.strictEqual(c.mnc, '99'); assert.strictEqual(C.cellKey(c), '4.222.99.31604738'); assert.strictEqual(C.siteKey(c), '4.222.99.123456');
    assert.strictEqual(C.siteId(C.siteKey(c)), '123456'); assert.strictEqual(C.asu(4, -94), 46); near(C.powerPw(-94), 0.398, 0.001); assert.strictEqual(c.lvl, 2);
    const r = C.taRange(4, 3); near(r[0], 234.2, 0.1); near(r[1], 312.3, 0.1); near(C.taRange(2, 1)[0], 553.5, 0.1); assert.strictEqual(C.taRange(5, 3), null);
    assert.strictEqual(C.normCell(lte({ mnc: '1' })).mnc, '01', 'MNC a due cifre'); assert.strictEqual(C.normCell(lte({ mnc: '001' })).mnc, '001', 'MNC a tre cifre invariato');
});
ok('valori non disponibili o impossibili scartati', () => {
    const N = 2147483647, c = C.normCell(lte({ cid: N, tac: N, q: N, s: N, cqi: N, ta: N, rssi: N, bw: N }));
    ['cid', 'tac', 'q', 'snr', 'cqi', 'ta', 'rssi', 'bw'].forEach(k => assert.ok(Number.isNaN(c[k]), k));
    assert.strictEqual(C.cellKey(c), ''); assert.strictEqual(C.radioKey(c), '4.222.99.1350.269');
    assert.ok(Number.isNaN(C.normCell(lte({ pci: 504 })).pci)); assert.ok(Number.isNaN(C.normCell(lte({ cid: 268435455 })).cid)); assert.ok(Number.isNaN(C.normCell(lte({ ta: 1282 })).ta), 'TA 1282 = assente');
    assert.strictEqual(C.normCell([9, 1]), null); assert.strictEqual(C.normCell(lte({ mcc: null, mnc: null })).mcc, '');
});
ok('valori in scale diverse tra i modem riportati in dB', () => {
    assert.strictEqual(C.normCell(lte({ p: 94 })).dbm, -94, 'segno'); assert.strictEqual(C.normCell(lte({ p: 940 })).dbm, -94, 'decimi'); assert.ok(Number.isNaN(C.normCell(lte({ p: -20 })).dbm));
    assert.strictEqual(C.normCell(lte({ q: 12 })).q, -12); assert.strictEqual(C.normCell(lte({ q: -120 })).q, -12); assert.strictEqual(C.normCell(lte({ s: 120 })).snr, 12); assert.strictEqual(C.normCell(lte({ s: -50 })).snr, -5);
});
ok('5G autonomo e appoggiato, 3G e 2G', () => {
    const nr = C.normCell([5, 1, '222', '99', 7001, 123456 * 4096 + 33, 801, 636666, 78, null, -88, -11, 14, null, null, 5, -90, -11, 15, 100, 0]);
    assert.strictEqual(nr.enb, 123456); assert.strictEqual(nr.lcid, 33); assert.strictEqual(C.siteKey(nr), '5.222.99.123456'); assert.deepStrictEqual(nr.nid, [267, 0]); assert.ok(Number.isNaN(nr.ta), 'il TA del 5G non si usa');
    const w = C.normCell([3, 1, '222', '10', 501, 12 * 65536 + 4521, 99, 10563, null, null, -91, -8, null, null, null, null, null, null, null, 100, 0]);
    assert.strictEqual(w.rnc, 12); assert.strictEqual(C.siteKey(w), '3.222.10.12.452'); assert.strictEqual(w.lvl, 2); assert.strictEqual(C.asu(3, -91), 29);
    const g = C.normCell([2, 1, '222', '1', 77, 30411, 20, 15, null, null, -81, null, null, null, null, 2, null, null, null, 100, 0]);
    assert.strictEqual(C.cellKey(g), '2.222.01.77.30411'); assert.strictEqual(C.siteKey(g), '2.222.01.77.3041'); assert.strictEqual(C.asu(2, -81), 16); assert.strictEqual(g.ta, 2);
});
ok('rilevazione: cella in uso, aggregate, vicine e altra SIM', () => {
    const s = scan({ net: 'NR_NSA' }, [lte({ st: 0, mcc: null, mnc: null, cid: null, tac: null, pci: 87, ch: 6400, p: -104, ta: null }), lte(),
        [5, 2, null, null, null, null, 801, 636666, 78, null, -99, -12, 7, null, null, null, null, null, null, 300, 0], lte({ st: 0, mcc: null, mnc: null, cid: null, tac: null, pci: 412, p: -99, ta: null }),
        lte({ st: 1, sim: 1, mnc: '88', cid: 777 * 256 + 1, p: -80 })]);
    assert.strictEqual(s.serving.pci, 269); assert.strictEqual(s.extra.length, 1); assert.strictEqual(s.extra[0].gen, 5); assert.deepStrictEqual(s.neigh.map(c => c.pci), [412, 87], 'vicine dalla più forte'); assert.strictEqual(s.other.length, 1); assert.strictEqual(s.other[0].mnc, '88');
    assert.deepStrictEqual(s.neigh[0].plmn, ['222', '99'], 'operatore della cella in uso'); assert.strictEqual(s.gen, 5); assert.strictEqual(C.netLabel('NR_NSA', s.serving), '5G'); assert.strictEqual(C.netLabel('LTE_CA', s.serving), 'LTE+'); assert.strictEqual(C.netLabel('', s.serving), 'LTE'); assert.strictEqual(C.netLabel('', null), '—');
    assert.strictEqual(scan({ svc: 1 }, []).serving, null);
});
ok('livelli di qualità', () => {
    assert.deepStrictEqual([-125, -110, -101, -100, -90, -80, -60].map(v => C.level(4, v)), [0, 1, 1, 2, 3, 4, 4]); assert.ok(Number.isNaN(C.level(4, NaN)));
    assert.deepStrictEqual([-20, -18, -15, -12, -9].map(C.qLevel), [0, 1, 2, 3, 4]); assert.deepStrictEqual([-1, 0, 5, 13, 20].map(C.snrLevel), [0, 1, 2, 3, 4]); assert.strictEqual(C.LEVEL_NAMES.length, 5);
});
ok('file del telefono: righe di inizio, rilevazioni, segnale perso, pause e fine', () => {
    const o = C.parseNative(['S,1700000000000,1,{"everyS":15,"minM":25}', 'N,1700000015000,37.9000000,14.0500000,8.0,1.2,400,LTE_CA,0,1|4:1:222:01:3471:31604738:269:1350:3:20000:-94:-12:8:-65:9:3::::400:0|4:0:::::412:1350::::::::::::400:0',
        'X,1700000030000,,,lost', 'P,1700000040000', 'R,1700000050000', 'X,1700000060000,37.9,14.05,back', 'N,rotta', 'F,1700000070000,battery']);
    assert.strictEqual(o.startedAt, 1700000000000); assert.strictEqual(o.background, true); assert.strictEqual(o.settings.minM, 25); assert.strictEqual(o.scans.length, 1); assert.strictEqual(o.reason, 'battery'); assert.deepStrictEqual(o.pauses, [[1700000040000, 1700000050000]]);
    assert.strictEqual(o.events.length, 2); assert.ok(Number.isNaN(o.events[0].lat)); const s = C.normScan(o.scans[0]); assert.strictEqual(s.serving.mnc, '01'); assert.strictEqual(s.serving.enb, 123456); assert.strictEqual(s.net, 'LTE_CA'); assert.strictEqual(s.neigh.length, 1); assert.strictEqual(s.neigh[0].pci, 412);
    const back = C.normScan(C.unpackScan(JSON.parse(JSON.stringify(C.packScan(o.scans[0]))))); assert.deepStrictEqual(JSON.stringify(back), JSON.stringify(s), 'archiviata e riletta uguale');
});
ok('archivio a riquadri: somma e sottrazione esatte', () => {
    const agg = C.emptyAgg(), a = [], rnd = (() => { let s = 5; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    for (let i = 0; i < 60; i++) a.push(scan({ t: 1.7e12 + i * 15000, lat: 37.9 + rnd() * 0.004, lon: 14.05 + rnd() * 0.004 }, [lte({ p: -80 - Math.round(rnd() * 30), ta: Math.round(rnd() * 6) }), lte({ st: 0, mcc: null, mnc: null, cid: null, tac: null, pci: 412, p: -101, ta: null })]));
    a.slice(0, 40).forEach(s => C.addScan(agg, s)); const before = JSON.stringify([...agg.cells.values(), ...agg.radios.values()].map(r => [r.n, C.binsOf(r).map(b => [b.n, +b.dbm.toFixed(6), +b.lat.toFixed(8), +b.ta.toFixed(6)]).sort()]));
    a.slice(40).forEach(s => C.addScan(agg, s)); assert.strictEqual(agg.cells.get('4.222.99.31604738').n, 60); assert.strictEqual(agg.radios.get('4.222.99.1350.412').n, 60);
    a.slice(40).forEach(s => C.addScan(agg, s, -1)); assert.strictEqual(JSON.stringify([...agg.cells.values(), ...agg.radios.values()].map(r => [r.n, C.binsOf(r).map(b => [b.n, +b.dbm.toFixed(6), +b.lat.toFixed(8), +b.ta.toFixed(6)]).sort()])), before, 'come prima della registrazione eliminata');
    a.slice(0, 40).forEach(s => C.addScan(agg, s, -1)); assert.strictEqual(agg.cells.size + agg.radios.size, 0, 'vuoto');
});
ok('posizioni vecchie, imprecise o assenti non entrano nella mappa', () => {
    const agg = C.emptyAgg();
    [{ acc: 200 }, { lat: null, lon: null }, { spd: 30, fixAge: 8000 }, { spd: 0, fixAge: 500000 }].forEach(o => C.addScan(agg, scan(o, [lte()])));
    const r = agg.cells.get('4.222.99.31604738'); assert.strictEqual(r.n, 4); assert.strictEqual(Object.keys(r.bins).length, 0);
    C.addScan(agg, scan({ spd: 30, fixAge: 900 }, [lte()])); assert.strictEqual(Object.keys(r.bins).length, 1);
});
ok('le vicine si attribuiscono alla cella nota più vicina con stesso canale e PCI', () => {
    const agg = C.emptyAgg(), nb = lte({ st: 0, mcc: null, mnc: null, cid: null, tac: null, pci: 269, p: -105, ta: null }), other = lte({ cid: 999 * 256 + 1, pci: 10, ch: 6400 });
    C.addScan(agg, scan({ lat: 37.9 }, [lte()])); C.addScan(agg, scan({ lat: 38.1 }, [lte({ cid: 222222 * 256 + 2 })]));   // stesso PCI a 22 km
    C.addScan(agg, scan({ lat: 37.91 }, [other, nb])); C.addScan(agg, scan({ lat: 38.09 }, [other, nb])); C.addScan(agg, scan({ lat: 38.5 }, [other, nb]));
    const ix = C.radioIndex(agg), a = C.neighbourBins(agg.cells.get('4.222.99.31604738'), agg, ix), b = C.neighbourBins(agg.cells.get(`4.222.99.${222222 * 256 + 2}`), agg, ix);
    assert.strictEqual(a.length, 1); near(a[0].lat, 37.91, 1e-6); assert.strictEqual(b.length, 1); near(b[0].lat, 38.09, 1e-6);
});

// ---------- stima delle antenne su percorsi simulati: antenna a tre settori, ombre degli edifici, letture da vicina
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
function shadow(r, sd, corr) {
    const m = new Map(), val = (i, j) => { const k = i + '_' + j; if (!m.has(k)) m.set(k, gauss(r)); return m.get(k); };
    return (x, y) => { const gx = x / corr, gy = y / corr, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
        return sd * (w[0] * val(i, j) + w[1] * val(i + 1, j) + w[2] * val(i, j + 1) + w[3] * val(i + 1, j + 1)) / Math.hypot(...w); };
}
const KX = 111320 * Math.cos(37.9 * Math.PI / 180), at = (x, y) => ({ lat: 37.9 + y / 111320, lon: 14.05 + x / KX });
const ROUTES = {
    city: () => { const p = []; for (let k = -2; k <= 2; k++) for (let s = -900; s <= 900; s += 45) { p.push([s, k * 320]); if (k % 2 === 0) p.push([k * 320, s]); } return p; },
    road: () => { const p = []; for (let s = -2600; s <= 2600; s += 90) p.push([s, 0]); return p; },
    short: () => { const p = []; for (let s = 0; s < 300; s += 40) p.push([s, 0]); return p; },
};
function drive(kind, seed, ta) {
    const r = rng(seed), d = 150 + r() * 650, a = r() * 6.283, tx = d * Math.cos(a), ty = d * Math.sin(a), n = 3.1 + r() * 0.8, az = r() * 120, p0 = -95 + gauss(r) * 6, agg = C.emptyAgg();
    const cells = [0, 1, 2].map(i => ({ cid: 123456 * 256 + i + 1, pci: 30 + i, az: az + i * 120, sh: shadow(r, 7, 90) }));
    ROUTES[kind]().forEach(([x, y], k) => {
        const dist = Math.hypot(x - tx, y - ty), brg = Math.atan2(x - tx, y - ty) * 180 / Math.PI;
        const rx = cells.map(c => { const off = Math.abs((((brg - c.az + 540) % 360) + 360) % 360 - 180); return p0 - 10 * n * Math.log10(Math.hypot(dist, 60) / 1000) - Math.min(22, 12 * (off / 65) ** 2) + c.sh(x, y) + gauss(r) * 2; });
        const top = rx.indexOf(Math.max(...rx)), t = ta ? Math.floor((dist + Math.abs(gauss(r)) * 60) / 78.07) : null;
        C.addScan(agg, scan(Object.assign({ t: 1.7e12 + k * 15000, spd: 8 }, at(x + gauss(r) * 5, y + gauss(r) * 5)), cells.map((c, i) => (i === top ? lte({ cid: c.cid, pci: c.pci, p: Math.round(rx[i]), ta: t }) : lte({ st: 0, mcc: null, mnc: null, cid: null, tac: null, pci: c.pci, p: Math.round(rx[i]), ta: null }))).filter(c => c[10] > -125)));
    });
    const site = C.groupSites(agg).get('4.222.99.123456'), e = C.estimateSite(site, agg), truth = at(tx, ty);
    return { e, err: C.distanceM(e, truth), errAlt: e.alt ? Math.min(C.distanceM(e, truth), C.distanceM(e.alt, truth)) : C.distanceM(e, truth), naive: C.distanceM(C.bestBin(site.cells), truth), cells, site };
}
const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
function runs(kind, ta, n) { const l = []; for (let s = 1; s <= n; s++) l.push(drive(kind, s * 31, ta)); return l; }
ok('stima in città: errore ben sotto quello del punto più forte e raggio onesto', () => {
    const l = runs('city', false, 14), e = med(l.map(x => x.err));
    console.log(`   senza TA: errore mediano ${Math.round(e)} m (punto più forte: ${Math.round(med(l.map(x => x.naive)))} m), raggio ${med(l.map(x => x.e.r68))} m, dentro il raggio ${l.filter(x => x.err <= x.e.r68).length}/${l.length}`);
    assert.ok(e < 110, 'errore mediano ' + e); assert.ok(e < med(l.map(x => x.naive)) * 0.6); assert.ok(l.filter(x => x.err <= x.e.r68).length >= l.length * 0.6); assert.ok(l.filter(x => x.err <= x.e.r95).length >= l.length * 0.85);
});
ok('con il tempo di risposta (TA) la stima diventa molto precisa', () => {
    const l = runs('city', true, 10), e = med(l.map(x => x.err));
    console.log(`   con TA: errore mediano ${Math.round(e)} m, raggio ${med(l.map(x => x.e.r68))} m`);
    assert.ok(e < 60, 'errore mediano ' + e); assert.ok(l.every(x => x.e.ta > 20)); assert.ok(l.filter(x => x.err <= x.e.r95).length >= 8); assert.ok(l.some(x => x.e.rel === 3));
});
ok('strada dritta: due posizioni possibili, una per lato', () => {
    const l = runs('road', true, 12), two = l.filter(x => x.e.alt);
    assert.ok(two.length >= 8, 'ambigue ' + two.length); assert.ok(med(two.map(x => x.errAlt)) < 120, 'una delle due è quella giusta: ' + med(two.map(x => x.errAlt))); assert.ok(two.every(x => x.e.rel <= 1), 'affidabilità limitata');
});
ok('poche letture vicine: incertezza grande e dichiarata', () => {
    const l = runs('short', false, 8); assert.ok(l.every(x => x.e.rel <= 1)); assert.ok(med(l.map(x => x.e.r68)) > 250, 'raggio ' + med(l.map(x => x.e.r68)));
});
ok('direzione dei settori riconosciuta', () => {
    const d = []; runs('city', true, 8).forEach(x => x.cells.forEach(c => { const v = x.e.az[`4.222.99.${c.cid}`]; if (v !== undefined) d.push(Math.abs((((v - c.az + 540) % 360) + 360) % 360 - 180)); }));
    assert.ok(d.length >= 12, 'settori ' + d.length); assert.ok(med(d) < 25, 'scarto mediano ' + med(d));
});
ok('modem che dà sempre TA 0: il TA non si usa', () => {
    const agg = C.emptyAgg(); ROUTES.city().forEach(([x, y], k) => C.addScan(agg, scan(Object.assign({ t: 1.7e12 + k * 1e4 }, at(x, y)), [lte({ ta: 0, p: -90 })])));
    assert.strictEqual(C.taTrusted(agg), false); assert.strictEqual(C.estimateSite(C.groupSites(agg).get('4.222.99.123456'), agg).ta, 0);
});
ok('sito senza posizioni: nessuna stima, nessun errore', () => { const agg = C.emptyAgg(); C.addScan(agg, scan({ lat: null, lon: null }, [lte()])); assert.strictEqual(C.estimateSite(C.groupSites(agg).get('4.222.99.123456'), agg), null); });
ok('la stima si può calcolare a piccoli passi', () => {
    const agg = C.emptyAgg(); ROUTES.city().forEach(([x, y], k) => C.addScan(agg, scan(Object.assign({ t: 1.7e12 + k * 1e4 }, at(x, y)), [lte({ p: -70 - Math.round(Math.hypot(x, y) / 30), ta: null })])));
    const g = C.estimateSteps(C.groupSites(agg).get('4.222.99.123456'), agg); let n = 0, worst = 0, r;
    do { const t = process.hrtime.bigint(); r = g.next(); worst = Math.max(worst, Number(process.hrtime.bigint() - t) / 1e6); n++; } while (!r.done);
    assert.ok(n > 40, 'passi ' + n); assert.ok(worst < 60, 'passo più lungo ' + worst + ' ms'); assert.ok(r.value.r68 > 0);
});

ok('statistiche per giorno: tempi per rete, qualità, periodi', () => {
    const t = new Date(2027, 0, 1, 10, 0, 0).getTime(), day = C.emptyDay(C.dayKey(t));
    assert.strictEqual(day.d, '2027-01-01'); C.dayAdd(day, scan({ t }, [lte({ p: -105 })]), 15000); C.dayAdd(day, scan({ t, net: 'NR_NSA' }, [lte({ p: -85 })]), 15000); C.dayAdd(day, scan({ t, svc: 1, data: 0 }, []), 5000);
    assert.deepStrictEqual(day.ms, { 0: 5000, 2: 0, 3: 0, 4: 15000, 5: 15000 }); assert.deepStrictEqual(day.lv, [0, 1, 0, 1, 0]); assert.strictEqual(day.on, 30000); assert.strictEqual(day.off, 5000);
    const old = C.emptyDay('2026-12-20'); old.n = 10; old.lv = [10, 0, 0, 0, 0]; old.sum = -1200; old.min = -120; old.max = -115;
    const w = C.daySum([old, day], 'week', t), m = C.daySum([old, day], 'month', t), a = C.daySum([old, day], 'all', t);
    assert.strictEqual(w.weak, 1); assert.strictEqual(m.weak, 11); assert.strictEqual(a.n, 12); near(w.avg, -95, 1e-9); assert.strictEqual(m.min, -120); assert.strictEqual(C.daySum([old, day], 'day', t).n, 2); assert.ok(Number.isNaN(C.daySum([], 'day', t).avg));
});
ok('cronologia: cambi di cella e di rete, segnale perso e tornato', () => {
    let st = null; const ev = []; const step = s => { const r = C.changes(st, s); st = r.state; ev.push(...r.events.map(e => e.kind)); return r.events[0]; };
    step(scan({ t: 1000 }, [lte()])); step(scan({ t: 2000 }, [lte()])); step(scan({ t: 3000 }, [lte({ cid: 123456 * 256 + 3 })])); step(scan({ t: 4000, net: 'NR_NSA' }, [lte({ cid: 123456 * 256 + 3 })])); step(scan({ t: 5000, svc: 1 }, [])); step(scan({ t: 6000, svc: 1 }, []));
    const b = step(scan({ t: 65000, net: 'NR_NSA' }, [lte({ cid: 123456 * 256 + 3 })]));
    assert.deepStrictEqual(ev, ['cell', 'cell', 'net', 'lost', 'back']); assert.strictEqual(b.after, 60000, 'durata senza segnale');
});
ok('riassunto e traccia di una registrazione', () => {
    const l = []; for (let i = 0; i < 20; i++) l.push(scan(Object.assign({ t: 1.7e12 + i * 15000 }, at(i * 100, 0)), i === 10 ? [] : [lte({ p: -80 - i, cid: 123456 * 256 + (i < 5 ? 1 : 2) })]));
    const s = C.sessionSummary(l), p = C.sessionPath(l); near(s.km, 1.9, 0.02); assert.strictEqual(s.cells, 2); assert.strictEqual(s.sites, 1); assert.strictEqual(s.lost, 1); assert.strictEqual(s.min, -99); assert.strictEqual(s.max, -80);
    assert.strictEqual(p.path.length, 20); assert.strictEqual(p.keys.length, 2); assert.strictEqual(p.path[10][7], -1); assert.strictEqual(p.path[0].length, 8);
});
ok('mappa a esagoni: ogni riquadro in uno e un solo esagono, media pesata', () => {
    const agg = C.emptyAgg(); ROUTES.city().forEach(([x, y], k) => C.addScan(agg, scan(Object.assign({ t: 1.7e12 + k * 1e4 }, at(x, y)), [lte({ p: x < 0 ? -70 : -115 })])));
    const r = agg.cells.get('4.222.99.31604738'), h = C.hexes(agg, { size: 100, ref: 37.9 });
    assert.strictEqual(h.reduce((a, x) => a + x.n, 0), C.binsOf(r).reduce((a, b) => a + b.used, 0)); assert.ok(h.every(x => x.pts.length === 6 && x.lvl >= 0 && x.lvl <= 4));
    near(C.distanceM({ lat: h[0].pts[0][0], lon: h[0].pts[0][1] }, h[0]), 100, 1, 'lato'); assert.ok(h.some(x => x.lvl === 4) && h.some(x => x.lvl === 0));
    C.binsOf(r).slice(0, 30).forEach(b => assert.ok(h.some(x => C.distanceM(b, x) <= 101), 'riquadro coperto'));
    assert.strictEqual(C.hexes(null, { list: [], size: 100, ref: 37.9 }).length, 0); const mix = C.hexes(null, { size: 100, ref: 37.9, list: [{ gen: 4, lat: 37.9, lon: 14, dbm: -80, n: 1 }, { gen: 5, lat: 37.9, lon: 14, dbm: -90, n: 1 }] }); assert.strictEqual(mix.length, 1); assert.strictEqual(mix[0].gen, 5, 'a parità di letture si mostra il 5G');
    assert.strictEqual(C.hexes(agg, { size: 100, ref: 37.9, plmn: '22201' }).length, 0); assert.strictEqual(C.hexes(agg, { size: 100, ref: 37.9, gen: 5 }).length, 0); assert.ok(C.hexes(agg, { size: 400, ref: 37.9 }).length < h.length / 4);
    assert.ok(C.HEX_BY_ZOOM(17) < C.HEX_BY_ZOOM(13) && C.HEX_BY_ZOOM(13) < C.HEX_BY_ZOOM(9));
});
ok('esportazioni CSV, KML e GeoJSON', () => {
    const csv = C.scansToCsv([scan({}, [lte(), lte({ st: 0, mcc: null, mnc: null, cid: null, tac: null, pci: 412 })]), scan({ svc: 1, lat: null, lon: null }, [])]).trim().split('\n');
    assert.strictEqual(csv.length, 4); assert.ok(csv.every(l => l.split(',').length === C.CSV_HEAD.length), 'stesso numero di colonne'); assert.ok(/,in uso,LTE,222,99,3471,31604738,123456,2,269,1350,B3,-94,-12,8,/.test(csv[1])); assert.ok(/nessun segnale/.test(csv[3]));
    const l = [{ title: 'Antenna <1> & "2"', text: 'a & b', lat: 37.9, lon: 14.05, r: 180, props: { celle: 3 } }], kml = C.sitesToKml(l); assert.ok(/Antenna &lt;1&gt; &amp; &quot;2&quot;/.test(kml) && !/<1>/.test(kml)); assert.strictEqual((kml.match(/<Placemark>/g) || []).length, 2);
    const g = JSON.parse(C.sitesToGeoJson(l)); assert.deepStrictEqual(g.features[0].geometry.coordinates, [14.05, 37.9]); assert.strictEqual(g.features[0].properties.errore_m, 180);
});
ok('archivio importato: accettato solo ciò che ha la forma giusta', () => {
    const agg = C.emptyAgg(); C.addScan(agg, scan({}, [lte()])); const rec = [...agg.cells.values()][0];
    const good = { type: C.ARCHIVE_TYPE, v: 1, exportedAt: 5, cells: [rec, { k: '<img>', type: 'c', gen: 4, bins: {} }, null], sites: [{ k: '4.222.99.123456', name: '<b>casa</b>', fix: { lat: 37.9, lon: 14, src: 'osm' } }, { k: 'x' }], sessions: [{ id: 'c1', startedAt: 1, keys: [rec.k, '"><script>'], path: [[1, 2, 3, 4, 5, 6, 7, 0], ['a']] }, { id: '../x', startedAt: 1 }],
        days: [C.emptyDay('2027-01-01'), { d: 'ieri' }], speed: [{ t: 1, down: '12.5', net: 'LTE' }], log: [{ t: 1, kind: 'cell', key: rec.k, from: 'x<y' }, { t: 1, kind: 'altro' }] };
    const r = C.readArchive(JSON.stringify(good)); assert.strictEqual(r.cells.length, 1); assert.deepStrictEqual(r.cells[0].bins, rec.bins); assert.strictEqual(r.sites.length, 1); assert.strictEqual(r.sites[0].fix.src, 'osm'); assert.strictEqual(r.sessions.length, 1); assert.deepStrictEqual(r.sessions[0].keys, [rec.k]); assert.strictEqual(r.sessions[0].path.length, 1);
    assert.strictEqual(r.days.length, 1); assert.strictEqual(r.speed[0].down, 12.5); assert.strictEqual(r.log.length, 1); assert.strictEqual(r.log[0].from, '');
    assert.throws(() => C.readArchive('{'), /leggibile/); assert.throws(() => C.readArchive('{"type":"altro"}'), /non è un archivio/); assert.throws(() => C.readArchive({ type: C.ARCHIVE_TYPE, v: 99 }), /più recente/);
});
ok('fonti online: domande e risposte', () => {
    const q = C.overpassQuery({ s: 37.88123456, w: 14.01, n: 37.92, e: 14.09 }); assert.ok(q.includes('(37.8812,14.0100,37.9200,14.0900)') && /out center/.test(q));
    const p = C.parseOverpass({ elements: [{ type: 'node', id: 1, lat: 37.9, lon: 14, tags: { man_made: 'mast', operator: 'X' } }, { type: 'way', id: 2, center: { lat: 37.8, lon: 14.1 }, tags: { man_made: 'tower', 'communication:mobile_phone': 'yes' } }, { type: 'relation', id: 3 }] });
    assert.deepStrictEqual(p.map(x => [x.id, x.kind, x.mobile]), [['node/1', 'palo', false], ['way/2', 'torre', true]]);
    const r = { gen: 4, mcc: '222', mnc: '01', tac: 3471, cid: 31604738, pci: 269 }, u = C.openCellIdUrl(r, 'a b&c'); assert.ok(u.includes('key=a%20b%26c') && u.includes('mcc=222&mnc=1&lac=3471&cellid=31604738&radio=LTE'));
    assert.deepStrictEqual(C.parseOpenCellId({ lat: 37.9, lon: 14, range: 1000, samples: 7 }), { lat: 37.9, lon: 14, r: 1000, samples: 7 }); assert.ok(C.parseOpenCellId({ error: 'Cell not found' }).error); assert.ok(C.parseOpenCellId(null).error);
    const b = C.beaconDbBody(r); assert.strictEqual(b.considerIp, false); assert.strictEqual(b.fallbacks.ipf, false); assert.strictEqual(b.cellTowers[0].psc, 269); assert.strictEqual(b.cellTowers[0].radioType, 'lte');
    assert.deepStrictEqual(C.parseBeaconDb({ location: { lat: 37.9, lng: 14 }, accuracy: 0 }), { lat: 37.9, lon: 14, r: null }); assert.ok(C.parseBeaconDb({ location: { lat: 42, lng: 12 }, accuracy: 300000, fallback: 'ipf' }).error, 'posizione dall\'IP scartata'); assert.ok(/non presente/.test(C.parseBeaconDb({ error: { code: 404 } }).error));
});
ok('prova di velocità: media senza la partenza, mediana e variazione', () => {
    const s = []; let b = 0; for (let t = 0; t <= 10000; t += 100) { s.push([t, b]); b += (t < 2000 ? 0.25 : 1) * 1.25e6; } near(C.throughput(s), 100, 2, 'Mbit/s'); assert.ok(Number.isNaN(C.throughput([[0, 0]])));
    assert.strictEqual(C.median([5, 1, 9]), 5); assert.strictEqual(C.median([1, 2, 3, 10]), 2.5); near(C.jitterOf([10, 14, 11]), 3.5, 1e-9); assert.ok(Number.isNaN(C.jitterOf([3])));
});
ok('segnale lungo un percorso: lettura più vicina nel tempo', () => {
    const l = [[1000, 4, -90, -11, 9, '222', '01', 31604738, 269, 1350, 'LTE'], [11000, 4, -101, -14, 2, '222', '01', 31604738, 269, 1350, 'LTE'], [21000, 5, -88, -10, 15, '222', '01', null, 801, 636666, 'NR']].map(C.trackSignal);
    assert.strictEqual(C.signalAt(l, 2000).c.dbm, -90); assert.strictEqual(C.signalAt(l, 9000).c.dbm, -101); assert.strictEqual(C.signalAt(l, 60000), null); assert.strictEqual(C.signalAt(l, 21000).c.gen, 5); assert.strictEqual(C.signalAt([], 1), null);
});
ok('segnale lungo un percorso: righe del telefono, tratti senza rete', () => {
    const r = C.parseTrackLine('C,1000,4,-94,-11,8.5,222,01,31604738,269,1350,LTE_CA'), x = C.trackSignal(r);
    assert.deepStrictEqual(r, [1000, 4, -94, -11, 8.5, '222', '01', 31604738, 269, 1350, 'LTE_CA']); assert.strictEqual(C.cellKey(x.c), '4.222.01.31604738'); assert.strictEqual(x.net, 'LTE_CA');
    const none = C.parseTrackLine('C,2000,0,,,,,,,,,'), y = C.trackSignal(none);
    assert.strictEqual(none.length, 11); assert.strictEqual(y.t, 2000); assert.strictEqual(y.c, null);
    assert.strictEqual(C.trackSignal(null), null); assert.strictEqual(C.trackSignal([null, 4]), null); assert.strictEqual(C.parseTrackLine('C,1'), null);
});
ok('geometria: distanze, direzioni, rosa dei venti', () => {
    const a = { lat: 37.9, lon: 14.05 }, b = C.destination(a, 312, 1200); near(C.distanceM(a, b), 1200, 3); near(C.bearing(a, b), 312, 0.3); assert.strictEqual(C.compassName(312), 'NO'); assert.strictEqual(C.compassName(359), 'N'); assert.strictEqual(C.compassName(-45), 'NO');
});
console.log(`\n${passed} test superati`);
