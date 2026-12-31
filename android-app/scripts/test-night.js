// Test della bussola di puntamento
const assert = require('assert');
const N = require('../www/sg-night.js');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
near(N.pointing(0, 90, 0).alt, 0); near(N.pointing(0, 90, 0).az, 0);       // in piedi: orizzonte a nord
near(N.pointing(270, 90, 0).az, 90);                                        // alpha antiorario: 270 = est
near(N.pointing(0, 135, 0).alt, 45);                                        // inclinato all'indietro: in alto
near(N.pointing(0, 0, 0).alt, -90);                                         // appoggiato sul tavolo: in basso
assert.strictEqual(N.guide({ alt: 0, az: 357 }, { alt: 2, az: 3 }).found, true);
assert.ok(N.guide({ alt: 0, az: 0 }, { alt: 40, az: 90 }).text.includes('destra'));
assert.ok(N.guide({ alt: 60, az: 0 }, { alt: 40, az: 270 }).text.includes('sinistra di 90° · abbassa di 20°'));
console.log('ok - puntamento e guida');
