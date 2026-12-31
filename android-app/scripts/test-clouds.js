// Test dei calcoli di «Nuvole & stasera»
const assert = require('assert');
const C = require('../www/sg-clouds.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };
const hour = o => Object.assign({ t: 0, total: 0, low: 0, mid: 0, high: 0, temp: 15, dew: 7, rh: 50, rain: 0, vis: 30000, cape: 0, levels: [], models: [] }, o);

ok('voto: buio sereno 10, di giorno niente, Luna e nuvole tolgono punti', () => {
    assert.strictEqual(C.score(hour(), -30, { alt: -10, illum: 1 }), 10);
    assert.strictEqual(C.score(hour(), -5, null), null);
    assert.strictEqual(C.score(hour({ low: 100, total: 100 }), -30, null), 0);
    assert.strictEqual(C.score(hour({ high: 100, total: 100 }), -30, null), 4);
    assert.ok(C.score(hour(), -30, { alt: 45, illum: 1 }) <= 7);
});
ok('strati e posizione: sopra, dentro, sotto', () => {
    const levels = [[500, 0], [900, 90], [1200, 85], [2000, 5], [9000, 40]].map(([h, cover]) => ({ h, cover }));
    const list = C.layers(hour({ levels }), 300, false);
    assert.deepStrictEqual(list.map(l => l.type), ['stratus', 'cirrus']);
    assert.strictEqual(C.position(list, 1000).key, 'inside');
    assert.strictEqual(C.position(list, 2500).key, 'sea');
    assert.strictEqual(C.position(list, 400).key, 'under');
    assert.strictEqual(C.layers(hour({ low: 50 }), 0, true).length, 1);   // senza livelli: le fasce
    assert.strictEqual(C.cumulusBase(hour(), 100), 1100);
});
ok('migliore finestra, notte scelta e accordo dei modelli', () => {
    const h = 3600000;
    const b = C.best([null, 3, 8, 9, 2, 9].map((s, i) => ({ score: s, t: i * h })));
    assert.deepStrictEqual([b.top, b.from, b.to], [9, 2 * h, 4 * h]);
    const hours = Array.from({ length: 72 }, (_, i) => ({ t: Date.parse('2026-12-30T00:00:00Z') + i * h }));
    const night = C.nightHours(hours, '2026-12-31', h);
    assert.strictEqual(night.length, 24);
    assert.strictEqual(night[0].t, Date.parse('2026-12-31T11:00:00Z'));
    assert.strictEqual(C.agreement([{ total: 10 }, { total: 80 }]).label, 'bassa');
});
ok('lettura della risposta, anche senza livelli e modelli', () => {
    const p = C.parse({ elevation: 100, utc_offset_seconds: 3600, hourly: { time: [0], cloud_cover: [40] } }, null);
    assert.strictEqual(p.hours[0].total, 40);
    assert.strictEqual(p.hours[0].low, null);
    assert.ok(C.url(1, 2).includes('cloud_cover_850hPa') && !C.url(1, 2, false).includes('hPa'));
});
console.log(`\n${n} test superati`);
