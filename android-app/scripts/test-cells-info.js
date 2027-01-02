// Spiegazioni di «Reti mobili» (cells-info.js): ogni voce usata in pagina è spiegata, completa e coerente con i livelli dell'app
const assert = require('assert'), fs = require('fs'), path = require('path'), R = path.join(__dirname, '..', '..');
const C = require(path.join(R, 'cells.js')), I = require(path.join(R, 'cells-info.js')), ui = fs.readFileSync(path.join(R, 'cells-ui.js'), 'utf8');

// voci usate in cells-ui.js ↔ voci spiegate
const used = id => new RegExp(`['"]${id}['"]`).test(ui), ids = Object.keys(I.INFO);
ids.forEach(id => assert.ok(used(id), `spiegazione mai usata: ${id}`));
for (const m of ui.matchAll(/(?:\bI|say1)\(\[(?:id \|\| )?'(\w+)'|\bi\('(\w+)'|, \['(\w+)', '[a-z]'[,\]]|\['(\w+)', 'p' \+ i\]|\bi: \['(\w+)'/g)) { const id = m.slice(1).find(Boolean); assert.ok(I.INFO[id], `voce senza spiegazione: ${id}`); }

for (const id of ids) for (const g of [2, 3, 4, 5, 0]) {
    const d = I.get(id, g), all = JSON.stringify(d);
    for (const k of ['title', 'sub', 'what', 'exp', 'tip', 'tech']) assert.ok(typeof d[k] === 'string' && d[k].length > 1, `${id} ${g}G: manca ${k}`);
    assert.ok(!/undefined|NaN|\[object/.test(all), `${id} ${g}G: ${all.match(/.{20}(undefined|NaN|\[object)/)}`);
    assert.ok(d.scale || (Array.isArray(d.typ) && d.typ.length), `${id} ${g}G: né livelli né valori tipici`);
    if (!d.scale) continue;
    const s = d.scale, e = [s.ends[0], ...s.lim, s.ends[1]], dir = s.low ? -1 : 1;
    assert.strictEqual(s.eff.length, 5); for (let i = 1; i < 6; i++) assert.ok((e[i] - e[i - 1]) * dir > 0, `${id} ${g}G: soglie non in ordine ${e}`);
    s.lim.forEach((v, i) => { assert.strictEqual(I.levelOf(s, v), i + 1, `${id}: soglia ${v}`); assert.strictEqual(I.levelOf(s, v - dir * 1e-6), i); });
    let last = -1; for (let i = 0; i <= 60; i++) { const v = s.log ? Math.exp(Math.log(e[0]) + (Math.log(e[5]) - Math.log(e[0])) * i / 60) : e[0] + (e[5] - e[0]) * i / 60, p = I.placeOf(s, v); assert.ok(p >= last - 1e-9 && p >= 0 && p <= 1, `${id}: posizione ${p}`); last = p; }
    assert.ok(I.placeOf(s, e[0] - dir * 999) === 0 || s.log); assert.strictEqual(I.placeOf(s, e[5] + dir * 9999), 1); assert.ok(Number.isNaN(I.placeOf(s, NaN)));
}
// stessi livelli di quadrante, mappe e statistiche, e stesso giudizio per dBm, ASU e pW
for (const g of [2, 3, 4, 5]) for (let v = -130; v <= -45; v++) {
    const l = C.level(g, v); assert.strictEqual(I.levelOf(I.get('power', g).scale, v), l);
    assert.strictEqual(I.levelOf(I.get('pw', g).scale, C.powerPw(v)), l, `pW ${g}G ${v}`);
    if (g >= 4) assert.strictEqual(I.levelOf(I.get('asu', g).scale, C.asu(g, v)), l, `ASU ${g}G ${v}`);
}
for (let q = -25; q < 0; q++) assert.strictEqual(I.levelOf(I.get('qual', 4).scale, q), C.qLevel(q));
for (let s = -10; s < 31; s++) assert.strictEqual(I.levelOf(I.get('snr', 5).scale, s), C.snrLevel(s));
assert.strictEqual(I.get('snr', 3).scale, null); assert.strictEqual(I.get('qual', 2).scale, null);
// testi degli intervalli
assert.deepStrictEqual([4, 3, 0].map(i => I.rangeText(I.get('power', 4).scale, i)), ['da −80 dBm in su', 'da −90 a −80 dBm', 'sotto −110 dBm']);
assert.deepStrictEqual([4, 3, 0].map(i => I.rangeText(I.get('ping').scale, i)), ['fino a 30 ms', 'da 30 a 60 ms', 'oltre 200 ms']);
assert.deepStrictEqual([3, 2].map(i => I.rangeText(I.get('cqi').scale, i)), ['da 10 a 12', 'da 7 a 9']);
// attributo delle voci: niente virgolette o separatori che lo rompono
assert.strictEqual(I.mark('site', 's', 4, NaN, '<b>A|B</b> "x"'), 'data-i="site|s|4||A/B &quot;x&quot;|"');
console.log(`Spiegazioni: ${ids.length} voci complete per ogni rete, livelli uguali a quelli dell'app ok`);
