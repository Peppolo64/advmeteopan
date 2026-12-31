// Test dei dati della scheda oggetto
const assert = require('assert');
const I = require('../www/sg-skyinfo.js');
assert.ok(Math.abs(I.diameterArcsec('moon', 384400) / 60 - 31.1) < 0.1);
assert.ok(Math.abs(I.diameterArcsec('jup', 4.2 * 149597870.7) - 46) < 1);
assert.strictEqual(I.sizeText(1866), '31,1′');
const svg = I.chartSvg(() => 45, () => -30, 0, 86400000, 43200000);
assert.ok(svg.includes('polyline') && svg.includes('<circle'));
console.log('ok - diametri e grafico');
