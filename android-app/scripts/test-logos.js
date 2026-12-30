// Test dei loghi: definizioni condivise e generazione delle icone Android (in una cartella temporanea)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../www/sg-logos.js');
const { build } = require('./build-logos.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok -', name); };

ok('8 disegni × 12 palette, id validi', () => {
    assert.strictEqual(L.DESIGNS.length * L.PALETTES.length, 96);
    assert.deepStrictEqual(L.parse('vetta_oled'), { design: 'vetta', palette: 'oled' });
    ['', 'original', 'vetta', 'x_oled', 'vetta_x', 'vetta_oled_z'].forEach(id => assert.strictEqual(L.clean(id), 'original'));
    [...L.DESIGNS, ...L.PALETTES].forEach(x => assert.ok(/^[a-z]+$/.test(x.id), x.id + ': valido come nome di risorsa'));
    L.DESIGNS.forEach(d => assert.ok(!/NaN|undefined/.test(L.svg(d.id, 'ice'))));
});
ok('palette del tema: i temi predefiniti trovano la palette omonima', () => {
    const themes = require('../../sg-theme.js').PRESETS;
    for (const k of ['oled', 'chiaro', 'notte', 'ambra', 'classico']) assert.strictEqual(L.paletteFor(themes[k].colors), k, k);
});
ok('generazione icone: 96 alias disattivati, ripetibile, un solo launcher attivo', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-logos-'));
    fs.copyFileSync(path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), path.join(dir, 'AndroidManifest.xml'));
    assert.strictEqual(build(dir).length, 96);
    const one = fs.readFileSync(path.join(dir, 'AndroidManifest.xml'), 'utf8');
    build(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'AndroidManifest.xml'), 'utf8'), one);
    const aliases = one.match(/<activity-alias\b[^>]*>/g);
    assert.strictEqual(aliases.length, 97);
    assert.strictEqual(aliases.filter(a => a.includes('android:enabled="true"')).length, 1);
    assert.ok(!/<activity\s(?:(?!<\/activity>)[\s\S])*category\.LAUNCHER/.test(one), 'il launcher sta solo sugli alias');
    assert.strictEqual(fs.readdirSync(path.join(dir, 'res', 'mipmap-anydpi-v26')).length, 96);
});
console.log(`\n${n} test superati`);
