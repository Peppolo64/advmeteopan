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
    assert.strictEqual(c.panel, true);
});
ok('voci: spostate tra schede, mai doppie né perse; nomi ripuliti', () => {
    const c = Nav.clean({ tabs: { gps: ['lunarCalendarPanel', 'lunarCalendarPanel', 'x', 'constructor'], meteo: ['lunarCalendarPanel'] }, names: { gps: '  Fuori   casa ', meteo: ' ' } });
    assert.strictEqual(Nav.moduleOf(c, 'lunarCalendarPanel'), 'meteo');
    const all = Object.values(c.tabs).flat();
    assert.strictEqual(all.length, Object.values(Nav.PANES).flat().length);
    assert.strictEqual(new Set(all).size, all.length);
    assert.deepStrictEqual(c.names, { gps: 'Fuori casa' });
});
ok('barra: cosa si apre all\'avvio', () => {
    const at = (last, c) => Nav.startAt(last, Nav.clean(c));
    assert.deepStrictEqual(at('gps', null), { module: 'gps', tab: null });
    assert.deepStrictEqual(at('gps', { start: 'cielo' }), { module: 'cielo', tab: null });
    assert.deepStrictEqual(at('meteo', { hidden: ['meteo'] }), { module: 'soleluna', tab: null });
    assert.deepStrictEqual(at('meteo', { start: 'lunarCalendarPanel', tabs: { gps: ['lunarCalendarPanel'] } }), { module: 'gps', tab: 'lunarCalendarPanel' });
    // scheda svuotata: non è più nella barra
    assert.deepStrictEqual(at('gps', { tabs: { meteo: ['sectionAltimetro', 'sectionTracking', 'sectionReti'] } }), { module: 'meteo', tab: null });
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

const Units = require('../www/sg-units.js');
ok('unità: coi predefiniti i valori passano invariati', () => {
    assert.strictEqual(Units.temp(12.34), 12.34);
    assert.strictEqual(Units.wind(12.34), 12.34);
    assert.strictEqual(Units.alt(1000), 1000);
    assert.strictEqual(Units.temp(null), null);
    assert.strictEqual(Units.altText('1234 m s.l.m.'), '1234 m s.l.m.');
});
ok('unità: °F, nodi, m/s, piedi', () => {
    Units.set({ temp: 'f', speed: 'kn', length: 'ft' });
    assert.strictEqual(Units.temp(0), 32);
    assert.strictEqual(Units.temp(-40), -40);
    assert.strictEqual(Units.wind(18.52), 10);
    assert.strictEqual(Units.altInt(1000), 3281);
    assert.strictEqual(Units.altText('100 m s.l.m.'), '328 ft s.l.m.');
    assert.strictEqual(Units.altText('N/D'), 'N/D');
    Units.set({ speed: 'ms' });
    assert.strictEqual(Units.speed(36), 10);
    Units.set(null);
});

console.log(`\n${n} test superati`);
