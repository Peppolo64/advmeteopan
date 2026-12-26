// Test delle località predefinite (Node puro)
const assert = require('assert');
const P = require('../www/sg-places.js');
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };

ok('elenco iniziale e dati corrotti', () => {
    const st = mem(), S = P.store(st);
    assert.strictEqual(S.list().length, 11);
    assert.strictEqual(P.value(S.list()[0]), '38.1157,13.3615');
    st.setItem(P.KEY, '{rotto'); assert.strictEqual(S.list()[0].name, 'Palermo');
});
ok('validazione: nome, intervalli, virgola decimale', () => {
    assert.deepStrictEqual(P.clean({ name: '  Monte  Cuccio ', lat: '38,1', lon: '13.28' }), { name: 'Monte Cuccio', lat: 38.1, lon: 13.28 });
    ['', 'abc', '91'].forEach(lat => assert.strictEqual(P.clean({ name: 'x', lat, lon: 1 }), null));
    assert.strictEqual(P.clean({ name: ' ', lat: 1, lon: 1 }), null);
});
ok('aggiungi, modifica, sposta, elimina, ripristina', () => {
    const S = P.store(mem());
    assert.strictEqual(S.put(-1, { name: 'Nuova', lat: 38, lon: 13 }), 11);
    assert.strictEqual(S.put(0, { name: 'Casa', lat: 38.2, lon: 13.3 }), 0);
    assert.strictEqual(S.put(0, { name: '', lat: 0, lon: 0 }), -1);
    assert.strictEqual(S.move(11, -1), true); assert.strictEqual(S.list()[10].name, 'Nuova');
    assert.strictEqual(S.move(0, -1), false);
    assert.strictEqual(S.remove(0), true); assert.strictEqual(S.list().length, 11);
    for (let i = 0; i < 20; i++) S.remove(0);
    assert.strictEqual(S.list().length, 1, 'ne resta sempre una');
    S.reset(); assert.strictEqual(S.list().length, 11);
});
console.log(`\n${n} test superati`);
