// Reti mobili, parte Android: i calcoli nativi (CellCalc) danno gli stessi risultati della pagina (cells.js);
// regole del rilevamento e file su disco (CellStore). Java puro compilato con javac, senza Android.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const C = require('../../cells.js');

const SRC = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'java', 'it', 'skyguardian', 'app');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };
try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); } catch (e) { console.log('javac non disponibile: test saltati'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-celle-')), out = path.join(tmp, 'classes'), dir = path.join(tmp, 'files');
fs.mkdirSync(out); fs.mkdirSync(dir);
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
execFileSync('javac', ['-encoding', 'UTF-8', '-d', out, path.join(SRC, 'CellCalc.java'), path.join(SRC, 'CellStore.java'), path.join(__dirname, 'java', 'CellProbe.java')], { stdio: 'inherit' });
const java = (...a) => JSON.parse(execFileSync('java', ['-Dstdout.encoding=UTF-8', '-Dfile.encoding=UTF-8', '-cp', out, 'it.skyguardian.app.CellProbe', ...a], { encoding: 'utf8', maxBuffer: 1 << 27 }));

// ---------------------------------------------------------------- letture a caso, comprese quelle impossibili
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = l => l[int(0, l.length - 1)], maybe = (p, v) => (rnd() < p ? v() : '');
const NETS = ['LTE', 'LTE_CA', 'NR_NSA', 'NR', 'NR_ADVANCED', 'HSPAP', 'UMTS', 'EDGE', 'GSM', 'IWLAN', ''];
function cell(st) {
    const gen = pick([2, 3, 4, 4, 4, 5]), own = st === 1;
    const ch = { 2: () => pick([int(0, 124), int(512, 885), int(955, 1023)]), 3: () => pick([int(10562, 10838), int(2937, 3088)]), 4: () => pick([int(0, 599), int(1200, 1949), int(2750, 3449), int(6150, 6449), int(9210, 9659), int(9920, 10359), int(37750, 41589)]), 5: () => pick([int(620001, 653332), int(152600, 160600), int(422001, 433999)]) }[gen]();
    const dbm = { 2: () => int(-112, -45), 3: () => int(-120, -30), 4: () => pick([int(-139, -45), int(-139, -45), int(50, 130), int(-200, -141), -930]), 5: () => pick([int(-140, -45), 105]) }[gen]();
    const cid = { 2: () => int(1, 65534), 3: () => int(65536, 268435454), 4: () => pick([int(256, 268435454), 2147483647, 0]), 5: () => pick([int(4096, 2 ** 36 - 2), 9007199254740991]) }[gen];
    return [gen, st, own ? pick(['222', '310', '208']) : '', own ? pick(['01', '10', '88', '1', '410']) : '', own ? int(1, 60000) : '', own ? cid() : maybe(0.1, cid), int(0, gen === 2 ? 63 : 503), maybe(0.9, () => ch),
            '', maybe(0.3, () => pick([10000, 20000])), dbm, maybe(0.8, () => -int(3, 20)), maybe(0.7, () => pick([int(-10, 30), 8.5])), maybe(0.3, () => int(-100, -50)), '', own ? maybe(0.5, () => int(0, 60)) : '', '', '', '', int(0, 3000), rnd() < 0.1 ? 1 : 0].join(':');
}
const lines = [];
for (let i = 0; i < 1500; i++) {
    const pos = rnd() < 0.9, cells = [];
    if (rnd() < 0.93) { cells.push(cell(1)); if (rnd() < 0.15) cells.push(cell(1)); }
    for (let k = int(0, 5); k > 0; k--) cells.push(cell(pick([0, 0, 2])));
    lines.push(['N', 1700000000000 + i * 15000, pos ? (37 + rnd()).toFixed(7) : '', pos ? (13 + rnd()).toFixed(7) : '', pos ? (rnd() * 40).toFixed(1) : '', pos ? (rnd() * 30).toFixed(1) : '', pos ? int(0, 9000) : '', pick(NETS), cells.length ? 0 : pick([1, 2, 3]), pick([0, 1, ''])].join(',') + cells.map(c => '|' + c).join(''));
}
const file = path.join(tmp, 'letture.csv');
fs.writeFileSync(file, lines.join('\n'));
const native = java('scans', file), page = lines.map(l => C.normScan(C.parseScanLine(l)));

ok('righe del file: lette e riscritte identiche dal telefono (1500 rilevazioni a caso)', () => {
    native.forEach((r, i) => assert.strictEqual(r.line, lines[i].replace(/:-0\b/g, ':0')));
});
ok('codice della cella, antenna, settore, potenza e livello uguali alla pagina', () => {
    let cells = 0, keys = 0;
    native.forEach((r, i) => {
        const raw = C.parseScanLine(lines[i]).cells.map(C.normCell);
        r.cells.forEach((x, j) => {
            const c = raw[j], k = C.cellKey(c), ctx = lines[i].split('|')[j + 1];
            assert.strictEqual(x.key, k || '', ctx); assert.strictEqual(x.site, k ? C.siteKey(c) : '', ctx);
            if (k) { assert.strictEqual(x.id, C.siteId(C.siteKey(c))); assert.strictEqual(x.sector, C.sectorLabel(c), ctx); keys++; }
            assert.strictEqual(x.dbm, Number.isFinite(c.dbm) ? c.dbm : null, ctx); assert.strictEqual(x.lvl, Number.isFinite(c.lvl) ? c.lvl : -1, ctx);
            cells++;
        });
    });
    assert.ok(cells > 4000 && keys > 1000, `${cells} celle, ${keys} codici`);
});
ok('banda uguale alla pagina', () => {
    native.forEach((r, i) => C.parseScanLine(lines[i]).cells.map(C.normCell).forEach((c, j) => {
        const want = c.band ? (/^[Bn]\d/.test(c.band) ? `${c.band} ${c.mhz} MHz` : `${c.mhz} MHz`) : '';
        if (c.gen >= 4) assert.strictEqual(r.cells[j].band, want, lines[i].split('|')[j + 1]);
        else if (r.cells[j].band) assert.ok(r.cells[j].band.includes(c.mhz + ' MHz') || c.gen === 2, r.cells[j].band + ' / ' + want);
    }));
});
ok('cella in uso, nome della rete e riga del segnale nei percorsi uguali alla pagina', () => {
    native.forEach((r, i) => {
        const s = page[i], c = s.serving, raw = C.parseScanLine(lines[i]).cells;
        assert.strictEqual(r.serving, c ? raw.findIndex(x => C.cellKey(C.normCell(x)) === C.cellKey(c) && C.normCell(x).st === 1 && C.normCell(x).pci === c.pci) : -1, lines[i]);
        assert.strictEqual(r.label, C.netLabel(s.net, c) || '—', lines[i]);
        const t = C.trackSignal(C.parseTrackLine(r.track));
        assert.ok(t, r.track); assert.strictEqual(t.t, s.t);
        if (!c || s.svc === 1 || s.svc === 3) assert.strictEqual(t.c, null); else { assert.strictEqual(C.cellKey({ ...t.c, tac: c.tac }), C.cellKey(c)); assert.ok(Object.is(t.c.dbm, c.dbm)); assert.strictEqual(t.net, s.net); }
        assert.ok(r.text.length > 0);
    });
});

// ---------------------------------------------------------------- regole del rilevamento
const r = java('rules', dir);
ok('posizione al momento della lettura: interpolata, poi proseguita per pochi secondi', () => {
    assert.strictEqual(r.none, true); assert.ok(Math.abs(r.mid[0] - 14.0005) < 1e-9); assert.strictEqual(r.mid[1], 0);
    assert.ok(Math.abs(r.ahead - 30) < 0.5, '3 s a 10 m/s = 30 m: ' + r.ahead); assert.deepStrictEqual(r.old, [14.001, 30000]); assert.strictEqual(r.before, 5000);
});
ok('si salva solo ciò che serve: spostamento, cambio di cella, segnale perso o un minuto trascorso', () => assert.deepStrictEqual(r.keep, [true, false, true, true, false, true, true]));
ok('da fermo: dopo 10 minuti (3 dopo un falso allarme), mai in movimento, anche al chiuso senza posizione', () => assert.deepStrictEqual(r.still, [600000, 180000, false, 600000]));
ok('segnale perso: avviso solo se confermato, durata al ritorno, mai in modalità aereo', () => assert.deepStrictEqual(r.watch, ['lost@75000/30000', 'back@105000/60000']));
ok('correzioni del modem: valori fissi dei Samsung, celle aggregate, 5G appoggiata al 4G', () => assert.deepStrictEqual(r.fix, [4, null, null, null, 0, 0, 2, 2]));
ok('nomi del tipo di rete', () => assert.deepStrictEqual(r.names, ['LTE_CA', 'NR_NSA', 'NR_ADVANCED', 'LTE', '']));
ok('file su disco: lettura a pezzi identica, riga troncata ignorata, conteggi', () => {
    assert.strictEqual(r.stored, 400); assert.strictEqual(r.lines, 1 + 400 + 2 + 2); assert.strictEqual(r.same, true); assert.ok(r.reads > 10);
    assert.deepStrictEqual(r.partial, [0, false, true]); assert.ok(/^S,\d+,1,\{"everyS":15\}$/.test(r.head)); assert.deepStrictEqual(r.events, ['X,610000,38.1000000,14.2000000,lost', 'X,640000,,,back']);
    assert.deepStrictEqual(r.stats.slice(0, 3), [400, 1, 1]); assert.ok(Math.abs(r.stats[3] - 44.4) < 0.3, r.stats[3] + ' km');
});
ok('recupero: nulla si perde tra un rilevamento e l\'altro, niente due volte, nomi di file controllati', () => {
    assert.strictEqual(r.pendingWhileActive, 0); assert.strictEqual(r.pending1, 1); assert.strictEqual(r.pending2, 2); assert.strictEqual(r.oldest, true); assert.strictEqual(r.pending3, 0); assert.strictEqual(r.pending4, 1);
    assert.strictEqual(r.evil, 0); assert.strictEqual(r.wipeActive, false); assert.strictEqual(r.wipe, true); assert.strictEqual(r.left, 0);
});
console.log(`\n${n} test superati`);
