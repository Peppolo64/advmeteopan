// Test di «Cosa guardare»
const assert = require('assert');
const T = require('../www/sg-tonight.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };
ok('separazione, ombra della Terra e direzione del Sole', () => {
    assert.ok(Math.abs(T.separation({ alt: 0, az: 0 }, { alt: 0, az: 90 }) - 90) < 1e-9);
    assert.strictEqual(T.sunlit({ x: -6800, y: 0, z: 0 }, [1, 0, 0]), false);
    assert.strictEqual(T.sunlit({ x: 6800, y: 0, z: 0 }, [1, 0, 0]), true);
    assert.strictEqual(T.sunlit({ x: -100, y: 6800, z: 0 }, [1, 0, 0]), true);
    assert.ok(T.sunVector(Date.parse('2027-06-21T12:00:00Z'))[2] > 0.39);
});
ok('sciami ed eclissi in arrivo, anche a cavallo d\'anno', () => {
    assert.deepStrictEqual(T.showers(Date.parse('2026-12-31T00:00:00Z'), 30).map(s => s.name), ['Quadrantidi']);
    assert.strictEqual(T.eclipses(Date.parse('2027-08-01T00:00:00Z'), 5).length, 1);
    assert.strictEqual(T.nightTimes('2026-12-31').length, 49);
});
console.log(`\n${n} test superati`);
