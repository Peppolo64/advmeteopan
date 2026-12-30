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

const Auto = require('../www/sg-autotheme.js');
ok('tema automatico: giorno, crepuscolo civile e notte', () => {
    const at = iso => Auto.isNight(Date.parse(iso), 41.9, 12.5);   // Roma, 21 giugno: tramonto 18:48 UTC, fine crepuscolo ~19:22
    assert.strictEqual(at('2026-06-21T11:00:00Z'), false);
    assert.strictEqual(at('2026-06-21T19:00:00Z'), false);
    assert.strictEqual(at('2026-06-21T19:40:00Z'), true);
    assert.ok(Math.abs(Auto.sunAltitude(Date.parse('2026-06-21T11:13:00Z'), 41.9, 12.5) - 71.5) < 1);
    assert.strictEqual(Auto.clean({ on: 1, day: { kind: 'x' } }).day.id, 'chiaro');
});

console.log(`\n${n} test superati`);
