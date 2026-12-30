// Test delle personalizzazioni (barra dei moduli, testi, tema automatico, unità)
const assert = require('assert');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };

const Nav = require('../www/sg-nav.js');
ok('barra: dati sporchi ripuliti, Snapshot sempre visibile', () => {
    const c = Nav.clean({ order: ['gps', 'gps', 'x'], hidden: ['snapshot', 'cielo'], start: 'cielo' });
    assert.deepStrictEqual(c.order, ['gps', 'meteo', 'soleluna', 'cielo', 'snapshot']);
    assert.deepStrictEqual(c.hidden, ['cielo']);
    assert.strictEqual(c.start, 'last');
});
ok('barra: modulo di apertura', () => {
    assert.strictEqual(Nav.startModule('gps', Nav.clean(null)), 'gps');
    assert.strictEqual(Nav.startModule('gps', Nav.clean({ start: 'cielo' })), 'cielo');
    assert.strictEqual(Nav.startModule('meteo', Nav.clean({ hidden: ['meteo'] })), 'soleluna');
});

const Display = require('../www/sg-display.js');
ok('testi: valori sconosciuti tornano ai predefiniti', () => {
    assert.deepStrictEqual(Display.clean({ size: 'toString', density: 'x' }), { size: 'normal', density: 'comfort' });
    assert.deepStrictEqual(Display.clean({ size: 'xl', density: 'compact' }), { size: 'xl', density: 'compact' });
});

console.log(`\n${n} test superati`);
