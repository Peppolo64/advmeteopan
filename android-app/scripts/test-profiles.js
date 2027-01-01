// Profili di registrazione: preset delle antenne, profili con nome, combinazioni, dati rovinati.
const assert = require('assert'), path = require('path');
const mem = {}; global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
const P = require(path.join(__dirname, '..', '..', 'sg-profiles.js')), { calc: T } = require(path.join(__dirname, '..', '..', 'tracker.js'));
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };
const PICK = ['everyS', 'minM', 'minBattery', 'maxHours', 'slowStill', 'alert', 'keepAwake'];
const make = () => { let s = Object.assign({ profile: 'balanced', alert: true }, P.presetValues(P.CELL_PRESETS.balanced)); return { a: P.adapter({ kind: 'cells', presets: P.CELL_PRESETS, get: () => s, set: x => { s = x; }, preset: k => Object.assign({}, s, P.presetValues(P.CELL_PRESETS[k])), pick: x => Object.fromEntries(PICK.map(k => [k, x[k]])), summary: () => '' }), get s() { return s; }, set s(x) { s = x; } }; };
const makeT = () => { let s = T.normalizeSettings(T.settingsFor('walk')); return P.adapter({ kind: 'track', presets: T.PROFILES, get: () => s, set: x => { s = T.normalizeSettings(x); }, preset: k => T.settingsFor(k, s), pick: T.pickProfile, summary: T.profileSummary }); };

ok('preset delle antenne entro i limiti del telefono e tutti diversi', () => {
    const seen = new Set();
    Object.entries(P.CELL_PRESETS).forEach(([k, p]) => { assert.ok(p.everyS >= 10 && p.everyS <= 180 && p.minM <= 1000 && p.minBattery <= 90 && p.maxHours <= 72, k); const v = JSON.stringify(P.presetValues(p)); assert.ok(!seen.has(v)); seen.add(v); assert.strictEqual(P.matchCells(Object.assign({ alert: false }, P.presetValues(p))), k); });
    assert.strictEqual(P.matchCells({ everyS: 11 }), 'custom');
});
ok('profilo con nome: salva, modifica, annulla, duplica, rinomina, elimina; nomi mai doppi', () => {
    const m = make(), a = m.a; a.apply('vehicle'); assert.strictEqual(a.key(), 'vehicle'); assert.strictEqual(a.edited(), 'custom');
    const r = a.saveAs('  Moto   Etna '); assert.strictEqual(a.key(), 'u:' + r.id); assert.strictEqual(a.name(), 'Moto Etna'); assert.ok(!a.dirty());
    m.s = Object.assign({}, m.s, { everyS: 30 }); assert.ok(a.dirty()); assert.strictEqual(a.label(), 'Moto Etna (modificato)'); a.apply(a.key()); assert.strictEqual(m.s.everyS, 10);
    m.s = Object.assign({}, m.s, { everyS: 30 }); a.saveChanges(); assert.ok(!a.dirty()); const d = a.duplicate(); assert.strictEqual(d.name, 'Moto Etna (copia)'); assert.strictEqual(P.add('cells', 'moto etna', { data: {} }).name, 'moto etna 2');
    P.update('cells', d.id, { name: 'moto etna' }); assert.strictEqual(P.get('cells', d.id).name, 'moto etna 3'); P.update('cells', d.id, { name: 'moto etna 3' }); assert.strictEqual(P.get('cells', d.id).name, 'moto etna 3');
    a.remove(); assert.strictEqual(a.key(), 'custom'); assert.strictEqual(m.s.everyS, 30, 'i valori restano in uso'); P.reload(); assert.strictEqual(P.list('cells').length, 2, 'salvati davvero');
});
ok('combinazioni: seguono i profili modificati e funzionano anche se un profilo viene eliminato', () => {
    const m = make(), t = makeT(); m.a.apply('vehicle'); const r = m.a.saveAs('Fitto'); t.apply('car'); const c = P.add('combos', 'Viaggio', P.comboOf(t, m.a, true));
    m.a.apply('long'); t.apply('walk'); assert.ok(!P.comboSame(c, t, m.a, true)); P.applyPart(t, c.track); P.applyPart(m.a, c.cells); assert.ok(P.comboSame(c, t, m.a, true)); assert.ok(!P.comboSame(c, t, m.a, false)); assert.strictEqual(t.key(), 'car'); assert.strictEqual(m.a.name(), 'Fitto');
    P.update('cells', r.id, { data: Object.assign({}, r.data, { everyS: 77 }) }); P.applyPart(m.a, c.cells); assert.strictEqual(m.s.everyS, 77); P.remove('cells', r.id); m.a.apply('walk'); P.applyPart(m.a, c.cells); assert.strictEqual(m.s.everyS, 10, 'valori della foto'); assert.ok(P.comboSame(c, t, m.a, true));
});
ok('percorso: «Volo» non resta attaccato agli altri profili, le unità non contano come modifica', () => {
    const t = makeT(); t.apply('plane'); assert.strictEqual(t.data().flight, true); t.apply('walk'); assert.strictEqual(t.data().flight, false); t.saveAs('Trekking');
    const u = T.pickProfile(Object.assign(T.settingsFor('walk'), { vs: { src: 'gps', win: 5000, unit: 'ftmin', altUnit: 'ft' } })); assert.ok(P.same(u, t.data()));
    assert.strictEqual(T.profileLabel({ profile: 'u:1', profileName: 'Trekking' }), 'Trekking'); assert.strictEqual(T.profileLabel({ profile: 'car' }), 'Auto / moto'); assert.strictEqual(T.profileLabel({ profile: 'u:1' }), 'Personalizzato');
});
ok('archivio rovinato: si tiene solo ciò che è valido', () => {
    mem[P.KEY] = '{"cells":[{"id":"a b","name":"x","data":{}},{"id":"ok","name":"Buono","data":{"everyS":20}},null,{"id":"ok","name":"doppio","data":{}}],"track":"?","combos":[{"id":"c","name":"monca"}]}'; P.reload();
    assert.deepStrictEqual(P.list('cells').map(r => r.name), ['Buono']); assert.strictEqual(P.list('track').length + P.list('combos').length, 0); mem[P.KEY] = '{{'; P.reload(); assert.strictEqual(P.list('cells').length, 0);
});
console.log(`\n${n} prove superate`);
