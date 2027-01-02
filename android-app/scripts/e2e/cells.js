// Collaudo di «Reti mobili» nel browser con un telefono finto (phone.js): node scripts/e2e/cells.js (dopo npm run build). Serve Playwright.
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright'), phone = require('./phone.js'), { fakeChain, unzip } = require('./attest.js'), WWW = path.join(__dirname, '..', '..', 'www');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2' };
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let base, browser; const tests = [];
const T = (name, opts, fn) => tests.push({ name, opts, fn });
async function open(o) {
    const ctx = await browser.newContext({ viewport: { width: o.w || 390, height: o.h || 844 }, locale: 'it-IT', timezoneId: 'Europe/Rome', acceptDownloads: true, hasTouch: !!o.touch });
    const p = await ctx.newPage(); p.setDefaultTimeout(9000); p.errors = []; p.outside = []; p.dialogs = []; p.answers = [];
    p.on('pageerror', e => { if (!/localStorage.*Access is denied/.test(e.message)) p.errors.push(e.stack); });
    p.on('dialog', d => { p.dialogs.push(d.message()); const a = p.answers.shift(); if (a === false) d.dismiss(); else d.accept(typeof a === 'string' ? a : undefined); });
    await p.exposeFunction('__http', a => (o.online ? o.online(a) : { status: 500, data: '' }));
    await p.exposeFunction('__attest', c => fakeChain(c, o.chip));
    await p.addInitScript(phone, Object.assign({ past: 150 }, o.phone));
    await p.addInitScript(([v, c, raw]) => { if (self !== top || localStorage.getItem('sg-cells-v1')) return; if (v) localStorage.setItem('sg-cells-v1', JSON.stringify(Object.assign({ view: v }, c))); Object.entries(raw).forEach(([k, x]) => localStorage.setItem(k, x)); }, [o.view || '', o.cfg || {}, o.raw || {}]);
    await p.route(u => /^https?:/.test(u.href) && !u.href.startsWith(base), async r => { const u = r.request().url(); p.outside.push(u); if (/tile\.openstreetmap|opentopomap|elevation-tiles/.test(u)) return r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TILE }); const a = o.web && await o.web(u, r.request()); return a ? r.fulfill(a) : r.abort(); });
    await p.goto(base);
    await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; });
    p.show = async () => { await p.evaluate(() => SkyUI.show('sectionReti')); await p.waitForFunction(() => cellsPanel && document.querySelector('#cMenu [data-act]')); await p.waitForTimeout(700); };
    p.view = async v => { await p.click(`#cMenu [data-v="${v}"]`); await p.waitForTimeout(350); };
    p.text = s => p.evaluate(q => document.querySelector(q).innerText, s);
    p.act = (a, more) => p.click(`#cellsRoot [data-act="${a}"]${more || ''} >> visible=true`);
    /** Pannello di avvio: premi il pulsante verde e aspetta che si chiuda */
    p.go = async () => { await p.click('#sgLaunch [data-p="start"]'); await p.waitForFunction(() => !document.querySelector('#sgLaunch')); };
    p.calls = n => p.evaluate(k => __phone.calls.filter(c => c[0] === k).map(c => c[1]), n);
    if (!o.closed) await p.show();
    return p;
}
const settled = p => p.waitForFunction(() => { const s = cellsPanel.state.store; return s.S.loaded && !Object.keys(__phone.files).some(n => /pending/.test(n)) && !s.pendingEstimates() && s.sites().some(x => Number.isFinite(x.lat)); }, null, { timeout: 20000 }).then(() => p.waitForTimeout(150));
const cells = { speed: u => { const m = u.match(/__down\?bytes=(\d+)/); const h = { 'access-control-allow-origin': '*' }; return m ? { status: 200, headers: h, body: Buffer.alloc(Math.min(+m[1], 3e6)) } : /__up/.test(u) ? { status: 200, headers: h, body: '' } : null; } };

T('apertura: rilevamento finito ad app chiusa salvato nell’archivio, file tolto dal telefono', { view: 'misura', closed: true }, async p => {
    await p.waitForFunction(() => window.cellsPanel || (typeof cellsPanel !== 'undefined' && cellsPanel), null, { timeout: 6000 });
    await p.waitForFunction(() => !Object.keys(__phone.files).length);
    assert.strictEqual((await p.calls('startLive')).length, 0, 'nessuna lettura dal vivo senza aprire il pannello');
    await p.show(); await p.view('mappa'); await p.click('#cSessBox > summary'); await p.waitForTimeout(100);
    assert.match(await p.text('#cSess'), /150 letture · 3 antenne/); assert.match(await p.text('#cSess'), /fermato dalla notifica/);
});
T('Gruppo Gite: tutto già scelto, registrazioni tolte, zone private, soprannome, file firmato', { view: 'mappa', phone: { past: 150, track: 600 } }, async p => {
    await settled(p); await p.waitForTimeout(1500); const sent = p.outside.length;   // il meteo dell'apertura è già partito
    await p.click('#cArchBox > summary'); await p.act('gg'); await p.waitForSelector('#ggBox [data-gg]');
    assert.strictEqual(await p.locator('#ggBox [data-gg]').count(), 2); assert.strictEqual(await p.locator('#ggBox [data-gg] [aria-checked="true"]').count(), 2, 'tutto scelto in partenza');
    await p.fill('#ggNick', 'Rosa <b>'); await p.act('gg-go'); await p.waitForFunction(() => /File creato/.test(document.querySelector('#ggBox').innerText));
    const read = async () => { const b = Buffer.from(await p.evaluate(() => __phone.bin)), m = unzip(b); return { m, i: JSON.parse(m.get('indice.json')), name: await p.evaluate(() => __phone.binName) }; };
    const a = await read(); assert.match(a.name, /^gruppo-gite-\d{8}-\d{4}\.zip$/); assert.strictEqual(a.i.contributor.nick, 'Rosa b'); assert.match(a.i.contributor.code, /^[0-9a-f]{32}$/);
    assert.strictEqual(a.i.sessions.length, 1); assert.strictEqual(a.i.sessions[0].scans, 150); assert.strictEqual(a.i.tracks.length, 1); assert.strictEqual(a.i.tracks[0].signal, true);
    const g = a.m.get(a.i.tracks[0].file).toString(); assert.match(g, /<sg:dbm>-\d+<\/sg:dbm>/); assert.ok(!/<wpt/.test(g)); assert.strictEqual((await p.calls('shareExport')).pop().type, 'application/zip');
    // zona al centro della mappa: nel file non resta nulla lì dentro
    p.answers.push('Casa'); await p.act('gg-size', '[data-v="1000"]'); await p.act('gg-centre'); await p.waitForSelector('#ggBox [data-zone]'); assert.match(await p.text('#ggBox [data-zone]'), /Casa · 1\.?000 m/);
    await p.act('gg-go'); await p.waitForFunction(() => __phone.calls.filter(c => c[0] === 'shareExport').length === 2); await p.waitForFunction(() => !/⏳/.test(document.querySelector('#ggBox').innerText));
    const b = await read(), z = await p.evaluate(() => JSON.parse(localStorage.getItem('sg-gruppogite-v1')).zones[0]), C = require('../../../cells.js'), far = (x, y) => C.distanceM(z, { lat: x, lon: y }) > z.r;
    assert.ok(b.i.sessions[0].scans > 0 && b.i.sessions[0].scans < 150, 'letture tolte: ' + b.i.sessions[0].scans); b.i.sessions[0].files.forEach(f => JSON.parse(b.m.get(f)).rows.forEach(r => assert.ok(far(r[1], r[2]))));
    [...b.m.get(b.i.tracks[0].file).toString().matchAll(/<trkpt lat="([\d.-]+)" lon="([\d.-]+)"/g)].forEach(x => assert.ok(far(+x[1], +x[2])));
    assert.ok(![...b.m.values()].some(v => /Casa/.test(v.toString())), 'nome della zona fuori dal file'); assert.strictEqual(b.i.contributor.code, a.i.contributor.code);
    // le scelte restano; senza registrazioni non si esporta
    await p.act('gg-pick'); assert.strictEqual(await p.locator('#ggBox [aria-checked="true"]').count(), 1); await p.act('gg'); assert.strictEqual(await p.locator('#ggBox').count(), 0); await p.act('gg'); await p.waitForSelector('#ggBox [data-gg]');
    assert.strictEqual(await p.locator('#ggBox [aria-checked="true"]').count(), 1); await p.act('gg-none'); assert.ok(await p.isDisabled('[data-act="gg-go"]'));
    assert.deepStrictEqual(p.outside.slice(sent).filter(u => !/tile\.openstreetmap|opentopomap|elevation-tiles/.test(u)), [], 'nessun invio: solo sfondo della mappa');
    if (process.env.SHOTS) await p.locator('#ggBox').screenshot({ path: path.join(process.env.SHOTS, 'gg.png') });
});
T('Gruppo Gite: telefono sbloccato, file non creato e motivo chiaro', { view: 'mappa', chip: { locked: false, boot: 2 } }, async p => {
    await settled(p); await p.click('#cArchBox > summary'); await p.act('gg'); await p.waitForSelector('#ggBox [data-gg]'); await p.act('gg-go'); await p.waitForFunction(() => /File non creato/.test(document.querySelector('#ggBox').innerText));
    assert.match(await p.text('#ggBox'), /bootloader sbloccato/); assert.strictEqual((await p.calls('shareExport')).length, 0);
});
T('misuratore: valori, riquadri, vicine, aggiornamento dal vivo', { view: 'misura' }, async p => {
    assert.match(await p.text('#cHead'), /LTE\+[\s\S]*Operatore Demo/);
    assert.match(await p.text('#mTiles'), /Banda[\s\S]*B(3|20)[\s\S]*Antenna[\s\S]*123\d{3}[\s\S]*Distanza[\s\S]*dal tempo di risposta/);
    assert.match(await p.text('#mNeigh'), /Vicine più forti[\s\S]*PCI \d+/);
    const a = await p.evaluate(() => document.querySelector('#mGauge svg').getAttribute('aria-label')); assert.match(a, /^-\d+ dBm, \w+/);
    await p.evaluate(() => { __phone.reading(`N,${Date.now() + 1},,,,,,LTE,0,1|4:1:222:99:3471:31604738:269:1350:3:20000:-71:-8:22::::::::300:0`); });
    assert.strictEqual(await p.evaluate(() => document.querySelector('#mGauge svg').getAttribute('aria-label')), '-71 dBm, Ottimo');
    assert.match(await p.text('#mTiles'), /31|123456[\s\S]*cella 2/);
});
T('senza segnale, 5G NSA, 3G e 2G, valori mancanti: mai «NaN» o «undefined»', { view: 'misura' }, async p => {
    const t = Date.now() + 5000, L = [`N,${t},,,,,,,1,0`, `N,${t + 1},,,,,,NR_NSA,0,1|4:1:222:99:3471:31604738:269:1350:3:20000:-90:-9:12:-60:::::::0|5:2:::::501:636666:78::-95:-11:14:::::::300:0`,
        `N,${t + 2},,,,,,UMTS,0,1|3:1:222:99:100:7000001:44:10588:::-85:-7:::::::::0`, `N,${t + 3},,,,,,EDGE,0,0|2:1:222:99:100:5001:12:62:::-79:::::::::::0`, `N,${t + 4},,,,,,LTE,0,1|4:1:222:99:3471:31604738:::::::::::::::0`, `N,${t + 5},,,,,,NR,0,1|5:1:222:99:3471:506875905:501:636666:78:80000:-88:-10:20::::-90:-11:18:200:0`];
    for (const l of L) for (const v of ['misura', 'celle', 'grafici', 'mappa', 'stat', 'crono']) {
        await p.evaluate(([l, v]) => { cellsPanel.state.scan = null; __phone.reading(l); cellsPanel.go(v); }, [l, v]); await p.waitForTimeout(25);
        const s = await p.text('#cellsRoot'); assert.ok(!/NaN|undefined|null|Infinity/.test(s), `${v} ${l}: ${(s.match(/.{0,40}(NaN|undefined|null|Infinity).{0,20}/) || [])[0]}`);
        if (v === 'misura') { const k = L.indexOf(l); const want = [/Nessun segnale/, /5G aggiunta · n78/, /3G|PSC/, /2G|BSIC/, /Non comunicata/, /5G[\s\S]*SS-RSRP/][k]; assert.match(s, want); }
    }
});
T('celle: dettagli completi, ordinamento, vicina riconosciuta che apre la mappa', { view: 'celle' }, async p => {
    await settled(p); const s = await p.text('#v_celle');
    for (const k of ['MCC-MNC', 'TAC', 'ECI', 'eNB', 'LCID', 'PCI', 'NID', 'EARFCN', 'Banda', 'Larghezza', 'RSRP', 'RSRQ', 'SNR', 'RSSI', 'ASU', 'Potenza', 'CQI', 'TA (']) assert.ok(s.includes(k), k);
    await p.act('sort', '[data-v="band"]'); assert.strictEqual(await p.getAttribute('#cNbHead [data-v="band"]', 'aria-pressed'), 'true');
    assert.match(await p.text('#cNb'), /📡 Antenna 123\d{3} · cella \d+/);
    await p.click('#cNb [data-act="site"]'); await p.waitForTimeout(500); assert.ok(await p.isVisible('#cMap')); assert.match(await p.text('#cSel'), /Antenna 123\d{3}/);
});
T('permesso mancante: spiegazione, poi «Consenti» e letture', { view: 'misura', phone: { permission: false, past: 0 } }, async p => {
    assert.match(await p.text('#cNeed'), /Serve il permesso «Posizione»/); assert.ok((await p.calls('startLive')).every(a => !a.ask), 'mai chiesto da solo');
    await p.act('allow'); await p.waitForFunction(() => /Operatore Demo/.test(document.querySelector('#cHead').innerText)); assert.strictEqual(await p.text('#cNeed'), ''); assert.ok(await p.isVisible('#mGauge svg'));
});
T('posizione spenta e dispositivo senza rete mobile', { view: 'misura', phone: { locationOn: false, past: 0 } }, async p => {
    assert.match(await p.text('#cNeed'), /posizione del telefono è spenta/); await p.act('loc-settings'); assert.strictEqual((await p.calls('openLocationSettings')).length, 1);
    await p.evaluate(() => { __phone.st.available = false; }); await p.evaluate(() => cellsPanel.refresh()); await p.view('celle'); assert.match(await p.text('#cNeed'), /non ha la rete mobile/);
});
T('rilevamento: avvio in background, pausa, ripresa, antenne sulla mappa, fine e salvataggio', { view: 'mappa', phone: { past: 0 } }, async p => {
    assert.ok(!/Per rilevare senza interruzioni/i.test(await p.text('#cRec'))); await p.act('bg'); assert.match(await p.text('#cRec'), /Per rilevare senza interruzioni/i); assert.match(await p.text('#cRec'), /Ottimizzata/);
    await p.act('exempt'); assert.strictEqual((await p.calls('requestBatteryExemption')).length, 1);
    await p.act('start'); await p.go(); await p.waitForFunction(() => /Rilevamento in corso/.test(document.querySelector('#cRec').innerText));
    const a = (await p.calls('start'))[0]; assert.strictEqual(a.background, true); assert.deepStrictEqual(a.settings, { profile: 'balanced', everyS: 15, minM: 25, minBattery: 15, maxHours: 12, slowStill: true, alert: true, keepAwake: true });
    await p.evaluate(() => { __phone.step = 0; __phone.drive(120, 15000); }); await p.waitForFunction(() => /120 letture/.test(document.querySelector('#cRec').innerText), null, { timeout: 8000 });
    await p.act('pause'); await p.waitForFunction(() => /in pausa/.test(document.querySelector('#cRec').innerText)); await p.act('resume'); await p.waitForFunction(() => /in corso/.test(document.querySelector('#cRec').innerText));
    await p.waitForTimeout(600); await p.click('#cMap [title="Mostra tutto"]'); await p.waitForFunction(() => [123456, 123470, 123502].every(x => document.querySelector('#cMap').innerText.includes(x) || cellsPanel.map.sg.sites.getLayers().length >= 6));
    await p.act('stop'); await p.waitForFunction(() => /Avvia rilevamento/.test(document.querySelector('#cRec').innerText)); assert.match(await p.text('#cSay'), /Rilevamento salvato: 120 letture/);
    assert.ok(!(await p.evaluate(() => Object.keys(__phone.files).length))); assert.strictEqual(await p.evaluate(() => cellsPanel.state.sel), null);
});
T('impostazioni: limiti, salvataggio, invio al telefono, collegamento a GPS Tracking', { view: 'mappa' }, async p => {
    await p.click('#cSetBox > summary');
    for (const [k, v, want] of [['everyS', '5', 10], ['everyS', '500', 180], ['everyS', '42', 42], ['minBattery', '25', 25], ['maxHours', '', 12], ['minM', '0', 0]]) { await p.fill(`[data-rec="${k}"]`, v); await p.press(`[data-rec="${k}"]`, 'Tab'); assert.strictEqual(+(await p.inputValue(`[data-rec="${k}"]`)), want, k + v); }
    await p.act('rec-slowStill'); await p.act('link'); const s = (await p.calls('saveSettings')).pop(); assert.strictEqual(s.link, true); assert.strictEqual(s.settings.slowStill, false); assert.strictEqual(s.settings.everyS, 42);
    const c = await p.evaluate(() => JSON.parse(localStorage.getItem('sg-cells-v1'))); assert.strictEqual(c.rec.everyS, 42); assert.strictEqual(c.link, true);
});
T('antenna: errore di stima vicino al vero, rinomina, posizione a mano, torna alla stima, bussola', { view: 'mappa' }, async p => {
    await settled(p); await p.waitForTimeout(400); await p.click('#cSitesBox > summary'); await p.click('#cSites [data-act="site"]'); await p.waitForTimeout(400);
    const real = { 123456: [-950, 750], 123470: [2350, 420], 123502: [-2900, -1700] }, got = await p.evaluate(() => cellsPanel.state.store.sites().map(s => [s.id, s.lat, s.lon]));
    assert.strictEqual(got.length, 3); got.forEach(([id, lat, lon]) => { const e = Math.hypot((lat - 37.9) * 111320 - real[id][1], (lon - 14.05) * 111320 * Math.cos(37.9 * Math.PI / 180) - real[id][0]); assert.ok(e < 150, `${id}: errore ${Math.round(e)} m`); });
    p.answers.push('Antenna del colle'); await p.act('name'); await p.waitForFunction(() => /Antenna del colle/.test(document.querySelector('#cSel').innerText));
    await p.act('pick'); assert.match(await p.text('#cMapInfo'), /Tocca sulla mappa/); await p.waitForTimeout(600); const b = await (await p.$('#cMap')).boundingBox(); await p.mouse.click(b.x + 90, b.y + b.height / 2 + 60);
    await p.waitForFunction(() => /Posizione confermata \(messa a mano\)/.test(document.querySelector('#cSel').innerText)); await p.act('unfix'); await p.waitForFunction(() => /errore circa/.test(document.querySelector('#cSel').innerText));
    await p.act('point'); await p.waitForTimeout(300); assert.match(await p.evaluate(() => document.body.innerText), /Tieni il telefono in verticale/); assert.match(await p.evaluate(() => document.body.innerText), /verso [NSEO]+/);
});
T('mappa: livelli, esagoni, filtro per rete, tasti grandi', { view: 'mappa', cfg: { hex: true } }, async p => {
    await settled(p); assert.deepStrictEqual(await p.evaluate(() => { const c = cellsPanel.cfg; return [c.vSites, c.vMis, c.mHex, c.mDots, c.vEst, 'cov' in c, 'hex' in c]; }), [true, true, true, true, false, false, false], 'la scelta della versione precedente resta'); assert.ok(await p.isVisible('#cCov [data-act="hexgen"]')); assert.ok(!/3G/.test(await p.text('#cCov')), 'niente 3G se non è mai stato letto'); await p.act('hexgen', '[data-v="5"]'); await p.waitForTimeout(200);
    assert.strictEqual(await p.evaluate(() => cellsPanel.map.sg.hex.getLayers().length), 0); await p.act('hexgen', '[data-v="0"]'); await p.waitForFunction(() => cellsPanel.map.sg.hex.getLayers().length > 5);
    for (const n of ['misura', 'mappa', 'vel', 'stat', 'tel']) { await p.view(n); const small = await p.evaluate(() => [...document.querySelectorAll('#cellsRoot button')].filter(b => b.offsetParent && !b.closest('.leaflet-control-zoom') && (b.offsetHeight < 28 || b.offsetWidth < 34)).map(b => b.outerHTML.slice(0, 90))); assert.deepStrictEqual(small, [], n); }
});
T('grafici: periodi, serie, lettura col dito', { view: 'grafici', phone: { current: 60, nr: true } }, async p => {
    await p.act('range', '[data-v="60"]'); const b = await (await p.$('#g1')).boundingBox(); await p.mouse.move(b.x + 150, b.y + 80); await p.waitForTimeout(100);
    assert.match(await p.text('#g1Head'), /\d\d:\d\d:\d\d/); assert.match(await p.text('#g1Leg'), /in uso −\d+\sdBm/); await p.act('series', '[data-v="rssi"]'); assert.match(await p.text('#g1Leg'), /✓ RSSI/); assert.match(await p.text('#gTable'), /SS-SINR 5G/);
});
T('velocità: leggera proposta su rete mobile, prova, cronologia, annulla, offline', { view: 'vel', web: cells.speed }, async p => {
    assert.strictEqual(await p.getAttribute('[data-act="speedmode"][data-v="light"]', 'aria-pressed'), 'true'); assert.ok(!p.outside.some(u => /cloudflare/.test(u)), 'mai da sola');
    await p.act('speed'); await p.waitForFunction(() => /Prove precedenti/.test(document.querySelector('#sList').innerText), null, { timeout: 20000 }); assert.match(await p.text('#sList'), /LTE\+ · B\d+ · −\d+\sdBm/);
    assert.match(await p.text('#sNums'), /\d/); await p.act('speedmode', '[data-v="full"]'); assert.match(await p.text('#sCtl'), /consuma i giga/);
    await p.act('speed-del'); await p.waitForFunction(() => !document.querySelector('#sList').innerText); await p.act('speed'); await p.act('speed-stop'); await p.waitForFunction(() => /annullata/.test(document.querySelector('#sCtl').innerText));
    await p.context().setOffline(true); await p.act('speed'); assert.match(await p.text('#cSay'), /Nessuna connessione/);
});
T('velocità: server irraggiungibile', { view: 'vel', phone: { net: 'wifi' } }, async p => { assert.strictEqual(await p.getAttribute('[data-act="speedmode"][data-v="full"]', 'aria-pressed'), 'true'); await p.act('speed'); await p.waitForFunction(() => /non è raggiungibile/.test(document.querySelector('#sCtl').innerText)); });
T('statistiche e cronologia: periodi, filtri, mappa, azzeramenti separati', { view: 'stat', phone: { past: 150, gap: 60 } }, async p => {
    assert.match(await p.text('#tBox'), /Tempo per tipo di rete[\s\S]*4G[\s\S]*Nessun segnale/); await p.act('period', '[data-v="all"]'); assert.match(await p.text('#tBox'), /Bande usate/);
    await p.view('crono'); await p.act('log', '[data-v="lost"]'); assert.match(await p.text('#kBox'), /Segnale tornato[\s\S]*Segnale perso/); await p.click('#kBox [data-act="log-map"]'); await p.waitForTimeout(500); assert.ok(await p.isVisible('#cMap .leaflet-popup'));
    await p.view('stat'); await p.act('stat-reset'); await p.waitForTimeout(200); assert.ok(!/Qualità del segnale/.test(await p.text('#tBox')) || /letture?/.test(await p.text('#tBox'))); await p.view('crono'); p.answers.push(false); await p.act('log-reset'); await p.waitForTimeout(100); assert.match(await p.text('#kBox'), /Segnale perso/);
    await p.act('log-reset'); await p.waitForTimeout(200); assert.ok(!/Segnale perso/.test(await p.text('#kBox'))); assert.ok(await p.evaluate(() => cellsPanel.state.status) && (await p.view('mappa'), /[1-9]/.test(await p.text('#cSitesSide'))), 'le antenne restano');
});
T('telefono: una SIM senza permesso, due con il permesso', { view: 'tel' }, async p => {
    assert.match(await p.text('#pBox'), /Operatore Demo[\s\S]*222-99[\s\S]*Italia/); assert.ok(!/Altro Demo/.test(await p.text('#pBox'))); await p.act('phone'); await p.waitForFunction(() => /SIM 2 · Lavoro[\s\S]*Altro Demo/.test(document.querySelector('#pBox').innerText)); assert.ok(!/Seconda SIM e dettagli/.test(await p.text('#pBox')));
});
const osm = { elements: [{ type: 'node', id: 9, lat: 37.9068, lon: 14.0392, tags: { man_made: 'mast', 'tower:type': 'communication', height: '30', operator: 'Operatore <b>x</b>' } }] };
T('fonti online: niente richieste da sole, tralicci OSM confermabili, OpenCelliD e beaconDB', { view: 'mappa', phone: { http: true }, online: a => (/overpass/.test(a.url) ? { status: 200, data: osm } : /opencellid/.test(a.url) ? { status: 200, data: { lat: 37.9067, lon: 14.0391, range: 900, samples: 12 } } : { status: 200, data: JSON.stringify({ location: { lat: 37.907, lng: 14.039 }, accuracy: 1500 }) }) }, async p => {
    await settled(p); assert.strictEqual((await p.calls('http')).length, 0); await p.click('#cNetBox > summary'); await p.act('osm'); await p.waitForFunction(() => /1 traliccio/.test(document.querySelector('#cNet').innerText));
    const q = decodeURIComponent((await p.calls('http'))[0].url); assert.match(q, /\[out:json\]/); assert.ok(!/31604/.test(q), 'solo la zona');
    await p.waitForFunction(() => cellsPanel.map.sg.masts.getLayers().length); await p.evaluate(() => cellsPanel.map.sg.masts.getLayers()[0].fire('click') && 0); assert.match(await p.text('#cSel'), /alta 30 m/); assert.ok(!(await p.$('#cSel b b')), 'testo di OSM mai come HTML');
    await p.act('fix-mast'); await p.waitForFunction(() => /confermata \(OpenStreetMap\)/.test(document.querySelector('#cSel').innerText)); await p.act('unfix'); await p.waitForTimeout(200);
    await p.act('ocid'); assert.match(await p.text('#cSay'), /chiave/); await p.fill('#cOcid', 'pk.prova'); await p.press('#cOcid', 'Tab'); await p.act('ocid'); await p.waitForFunction(() => /OpenCelliD · raggio 900/.test(document.querySelector('#cSel').innerText));
    await p.waitForTimeout(100); await p.act('beacon'); await p.waitForFunction(() => /beaconDB/.test(document.querySelector('#cSel').innerText)); const c = (await p.calls('http')).pop(); assert.strictEqual(c.method, 'POST'); assert.ok(!/@/.test(JSON.stringify(c)));
    await p.act('fix-online', '[data-v="ocid"]'); await p.waitForFunction(() => /confermata \(OpenCelliD\)/.test(document.querySelector('#cSel').innerText));
});
T('fonti online: errori spiegati', { view: 'mappa', phone: { http: true }, online: a => (/overpass/.test(a.url) ? { status: 429, data: '' } : { status: 401, data: '' }), cfg: { ocid: 'x' } }, async p => {
    await settled(p); await p.click('#cNetBox > summary'); await p.act('osm'); await p.waitForFunction(() => /occupato/.test(document.querySelector('#cSay').innerText)); await p.act('ocid'); await p.waitForFunction(() => /chiave non accettata/.test(document.querySelector('#cSel').innerText));
});
let exported = '';
T('archivio: esportazioni dal telefono', { view: 'mappa' }, async p => {
    await settled(p); await p.click('#cArchBox > summary'); await p.act('exp-json'); await p.waitForFunction(() => __phone.calls.some(c => c[0] === 'shareExport')); exported = await p.evaluate(() => __phone.export); assert.ok(JSON.parse(exported));
    await p.act('exp-cov'); for (const [f, a, re] of [['kmz', 'exp-map', /<kml[\s\S]*Antenna 123456/], ['geojson', 'exp-map', /"FeatureCollection"/], ['', 'exp-csv', /\n.*31604/]]) { if (f) await p.act('exp-fmt', `[data-v="${f}"]`); const k = (await p.calls('shareExport')).length; await p.act(a); await p.waitForFunction(x => __phone.calls.filter(c => c[0] === 'shareExport').length > x, k); assert.match(await p.evaluate(() => __phone.export), re); }
});
T('sito: velocità e archivio importato, il resto spiega che serve l’app', { phone: { native: false, past: 0 }, web: cells.speed }, async p => {
    assert.ok(await p.isVisible('#sNums'), 'sul sito si apre sulla velocità'); await p.act('speed'); await p.waitForFunction(() => /Prove precedenti/.test(document.querySelector('#sList').innerText), null, { timeout: 30000 });
    for (const v of ['misura', 'celle', 'grafici', 'tel']) { await p.view(v); assert.match(await p.text('#cNeed'), /Serve l’app Android/); assert.ok(!(await p.isVisible('#v_' + v)) || !(await p.text('#v_' + v)).trim(), v); }
    await p.view('mappa'); await p.setInputFiles('#cFile', { name: 'vuoto.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') }); await p.waitForFunction(() => document.querySelector('#cSay').innerText.length > 5);
    assert.strictEqual(await p.evaluate(() => cellsPanel.state.sel), null); await p.setInputFiles('#cFile', { name: 'archivio.json', mimeType: 'application/json', buffer: Buffer.from(exported) }); await p.waitForFunction(() => /Archivio importato: 3 antenne/.test(document.querySelector('#cSay').innerText));
    await settled(p); assert.ok(await p.isVisible('#cMap')); assert.ok(!(await p.$('#cSetBox'))); assert.ok(!(await p.$('#cRec button'))); await p.view('stat'); assert.match(await p.text('#tBox'), /Qualità del segnale|Nessuna lettura/); await p.view('crono'); assert.match(await p.text('#kBox'), /Antenna 123/);
    await p.reload(); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await p.show(); await p.view('mappa'); assert.match(await p.text('#cSitesSide'), /3/);
});
T('GPS Tracking: percorso colorato per segnale e valori nel GPX', { view: 'misura', closed: true, phone: { past: 0, track: 900 } }, async p => {
    await p.evaluate(() => SkyUI.show('sectionTracking')); await p.waitForFunction(() => /percors/i.test(document.querySelector('#trkArchive').innerText)); await p.click('#trkArchive [data-a="open"]');
    await p.click('#trkMapBar [data-sig="dbm"]'); await p.waitForFunction(() => /Pessimo[\s\S]*Ottimo/.test(document.querySelector('#trkMapBar').innerText)); const n = await p.evaluate(() => new Set([...document.querySelectorAll('#trkMap path')].map(x => x.getAttribute('stroke'))).size); assert.ok(n >= 4, 'colori: ' + n);
    if (process.env.SHOTS) await (await p.$('#trkMapBox')).screenshot({ path: path.join(process.env.SHOTS, 'percorso.png') });
    await p.click('#trkArchive [data-a="gpx"]'); await p.waitForFunction(() => __phone.calls.some(c => c[0] === 'exportGpx')); const g = (await p.calls('exportGpx'))[0].gpx; assert.match(g, /<sg:coverage>LTE<\/sg:coverage><sg:net>LTE\+<\/sg:net><sg:operator>[^<]+<\/sg:operator><sg:dbm>-\d+/); assert.match(g, /<sg:coverage>NESSUNA</); assert.match(g, /<sg:net>nessuna</);
});
const NETS = [[0.45, 'LTE_CA', 4], [0.7, 'NR_NSA', 4], [0.8, '', 0], [1, 'EDGE', 2]], ride = { back: 1800000, past: 0 };
const openTrack = async p => { await p.evaluate(() => SkyUI.show('sectionTracking')); await p.waitForFunction(() => document.querySelector('#trkProfile')); await p.waitForTimeout(400); };
const sel = (p, k) => p.evaluate(x => { const s = document.querySelector(`#sgLaunch [data-part="${x}"] [data-sel]`); return s.options[s.selectedIndex].text.trim(); }, k);
T('preset delle antenne: valori, ritocco, profilo con nome, modifiche, duplica, rinomina, elimina', { view: 'mappa', phone: { past: 0 } }, async p => {
    await p.click('#cSetBox > summary'); const rec = () => p.evaluate(() => JSON.parse(localStorage.getItem('sg-cells-v1')).rec), at = s => `#cProf ${s}`;
    for (const [k, v] of [['precise', [10, 10]], ['walk', [20, 20]], ['vehicle', [10, 50]], ['battery', [60, 100]], ['long', [120, 200]]]) { await p.selectOption('#cProfile', k); const r = await rec(); assert.deepStrictEqual([r.everyS, r.minM], v); assert.strictEqual(+(await p.inputValue('#cSet [data-rec="everyS"]')), v[0]); assert.strictEqual((await p.calls('saveSettings')).pop().settings.everyS, v[0]); }
    await p.selectOption('#cProfile', 'vehicle'); await p.fill('#cSet [data-rec="everyS"]', '12'); await p.press('#cSet [data-rec="everyS"]', 'Tab'); assert.strictEqual(await p.inputValue('#cProfile'), 'custom');
    await p.click(at('[data-p="save"]')); await p.fill(at('[data-name]'), 'Moto <b>"fitta"'); await p.click(at('[data-p="ok"]')); assert.match(await p.inputValue('#cProfile'), /^u:/); assert.match(await p.text('#cProfile'), /I miei profili|Moto <b>"fitta"/);
    await p.fill('#cSet [data-rec="minM"]', '70'); await p.press('#cSet [data-rec="minM"]', 'Tab'); assert.match(await p.text('#cProf'), /modificato/); await p.click(at('[data-p="undo"]')); assert.strictEqual((await rec()).minM, 50);
    await p.fill('#cSet [data-rec="minM"]', '70'); await p.press('#cSet [data-rec="minM"]', 'Tab'); await p.click(at('[data-p="keep"]')); await p.selectOption('#cProfile', 'walk'); await p.selectOption('#cProfile', { label: 'Moto <b>"fitta"' }); assert.deepStrictEqual([(await rec()).everyS, (await rec()).minM], [12, 70]);
    await p.click(at('[data-p="dup"]')); await p.click(at('[data-p="ok"]')); await p.click(at('[data-p="rename"]')); await p.fill(at('[data-name]'), 'Treno'); await p.press(at('[data-name]'), 'Enter'); assert.deepStrictEqual(await p.evaluate(() => SkyProfiles.list('cells').map(x => x.name)), ['Moto <b>"fitta"', 'Treno']);
    await p.click(at('[data-p="del"]')); await p.click(at('[data-p="no"]')); await p.click(at('[data-p="del"]')); await p.click(at('[data-p="ok"]')); assert.strictEqual(await p.evaluate(() => SkyProfiles.list('cells').length), 1); assert.strictEqual(await p.inputValue('#cProfile'), 'custom'); assert.strictEqual((await rec()).everyS, 12);
    await p.selectOption('#cProfile', { label: 'Moto <b>"fitta"' }); await p.reload(); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await p.show(); assert.match(await p.text('#cRec'), /Profilo: Moto <b>"fitta"/);
});
T('GPS Tracking: il profilo resta dopo la riapertura, profili personali del percorso', { view: 'misura', closed: true, phone: { past: 0 } }, async p => {
    await openTrack(p); await p.selectOption('#trkProfile', 'bike'); await p.reload(); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await openTrack(p); assert.strictEqual(await p.inputValue('#trkProfile'), 'bike');
    await p.click('#trkProfileBar [data-p="dup"]'); await p.fill('#trkProfileBar [data-name]', 'Trekking Etna'); await p.click('#trkProfileBar [data-p="ok"]'); await p.click('details:has(> #trkSettings) > summary'); await p.fill('#trkSettings [data-k="intervalS"]', '4'); await p.press('#trkSettings [data-k="intervalS"]', 'Tab'); await p.click('#trkProfileBar [data-p="keep"]');
    await p.selectOption('#trkProfile', 'car'); assert.strictEqual(+(await p.inputValue('#trkSettings [data-k="intervalS"]')), 1); await p.selectOption('#trkProfile', { label: 'Trekking Etna' }); assert.strictEqual(+(await p.inputValue('#trkSettings [data-k="intervalS"]')), 4);
    await p.selectOption('#trkProfile', 'plane'); await p.selectOption('#trkProfile', 'walk'); assert.strictEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('skyguardian.track.settings')).flight), false, 'dopo «Volo» gli altri profili non restano in volo');
});
T('avvio unico da GPS Tracking: ultimi profili già scelti, percorso e antenne insieme, un solo archivio, GPX completo', { view: 'misura', closed: true, phone: ride }, async p => {
    await openTrack(p); await p.selectOption('#trkProfile', 'bike'); await p.click('#trkStart'); await p.waitForSelector('#sgLaunch'); assert.strictEqual(await sel(p, 'track'), 'Bicicletta'); assert.match(await p.text('#sgLaunch [data-foot]'), /Avvia percorso$/);
    await p.click('#sgLaunch [data-p="on-cells"]'); await p.selectOption('#sgLaunch [data-part="cells"] [data-sel]', 'vehicle'); await p.click('#sgLaunch [data-p="bg"]'); await p.waitForFunction(() => /ottimizzata/.test(document.querySelector('#sgLaunch').innerText)); assert.match(await p.text('#sgLaunch'), /letta ogni 10 s/); assert.match(await p.text('#sgLaunch [data-foot]'), /Avvia percorso \+ antenne/); await p.go();
    const a = (await p.calls('trackStart'))[0]; assert.strictEqual(a.background, true); assert.strictEqual(a.withCells, true); assert.strictEqual(a.settings.profile, 'bike'); assert.strictEqual(a.cells.profile, 'vehicle'); assert.strictEqual(a.cells.everyS, 10); assert.strictEqual((await p.calls('start')).length, 0);
    await p.waitForFunction(() => /Insieme alle antenne/.test(document.querySelector('#trkCaps').innerText)); await p.evaluate(n => __phone.ride(1750, n), NETS);
    await p.evaluate(() => SkyUI.show('sectionReti')); await p.view('mappa'); await p.waitForFunction(() => /Percorso \+ antenne in corso/.test(document.querySelector('#cRec').innerText)); await p.act('pause'); await p.waitForFunction(() => /in pausa/.test(document.querySelector('#cRec').innerText)); assert.ok(await p.evaluate(() => trkPanel.paused)); await p.act('resume'); await p.waitForFunction(() => /in corso/.test(document.querySelector('#cRec').innerText));
    await p.act('stop'); await p.waitForFunction(() => /Avvia rilevamento/.test(document.querySelector('#cRec').innerText)); assert.strictEqual((await p.calls('trackStop')).length, 1); assert.ok(!(await p.evaluate(() => trkPanel.tracking)));
    await p.click('#cSessBox > summary'); await p.waitForFunction(() => /🔗 Percorso[\s\S]*LTE \d+%[\s\S]*5G/.test(document.querySelector('#cSess').innerText) || /🔗 Percorso[\s\S]*5G \d+%[\s\S]*LTE/.test(document.querySelector('#cSess').innerText)); assert.match(await p.text('#cSess'), /EDGE \d+%[\s\S]*Nessun segnale \d+%/);
    await p.act('sess-open'); await p.waitForFunction(() => cellsPanel.state.sessPath && cellsPanel.state.sessPath.path.length === 351, null, { timeout: 8000 });
    await p.evaluate(() => SkyUI.show('sectionTracking')); await p.waitForFunction(() => /🔗[\s\S]*antenn/.test(document.querySelector('#trkArchive').innerText)); await p.click('#trkArchive [data-a="open"]'); await p.waitForFunction(() => /antenn/.test(document.querySelector('#trkMapBar').innerText) && /EDGE/.test(document.querySelector('#trkMapBar').innerText));
    const col = () => p.evaluate(() => [...new Set([...document.querySelectorAll('#trkMap path')].map(x => x.getAttribute('stroke')))]); const c = await col(); for (const x of ['#0ea5e9', '#8b5cf6', '#db2777', '#64748b']) assert.ok(c.includes(x), x + ' ' + c);
    const pins = () => p.evaluate(() => document.querySelectorAll('#trkMap .leaflet-marker-icon').length); await p.waitForFunction(() => document.querySelectorAll('#trkMap .leaflet-marker-icon').length >= 2, null, { timeout: 5000 }); const n = await pins(); assert.ok(n >= 2, 'antenne sulla mappa: ' + n); await p.click('#trkMapBar [data-sites]'); await p.waitForTimeout(200); assert.strictEqual(await pins(), 0); await p.click('#trkMapBar [data-sites]');
    await p.click('#trkArchive [data-a="gpx"]'); await p.waitForFunction(() => __phone.calls.some(c => c[0] === 'exportGpx')); const g = (await p.calls('exportGpx'))[0].gpx;
    const r = await p.evaluate(x => { const d = new DOMParser().parseFromString(x, 'application/xml'), q = (e, t) => e.getElementsByTagName(t); const pts = [...q(d, 'trkpt')]; return { err: q(d, 'parsererror').length, n: pts.length, cov: pts.filter(e => q(e, 'sg:coverage').length === 1).length, kinds: [...new Set([...q(d, 'sg:coverage')].map(e => e.textContent))].sort(), wpt: q(d, 'wpt').length, sum: [...q(d, 'sg:coveragesummary')].map(e => +e.getAttribute('percent')).reduce((a, b) => a + b, 0) }; }, g);
    assert.strictEqual(r.err, 0); assert.strictEqual(r.n, 351); assert.strictEqual(r.cov, 351, 'copertura in ogni punto'); assert.deepStrictEqual(r.kinds, ['5G', 'EDGE', 'LTE', 'NESSUNA']); assert.strictEqual(r.wpt, n); assert.ok(Math.abs(r.sum - 100) < 0.5); assert.match(g, /<sg:band>B\d+/); assert.match(g, /Profilo Bicicletta/); assert.ok(!/NaN|undefined/.test(g));
    await p.click('#trkArchive [data-a="del"]'); await p.click('#trkArchive [data-a="del-cells"]'); await p.waitForFunction(() => !/🔗/.test(document.querySelector('#trkArchive').innerText)); assert.ok(await p.$('#trkArchive [data-a="open"]')); assert.strictEqual(await p.evaluate(() => cellsPanel.state.store.S.sessions.length), 0); assert.strictEqual(p.dialogs.length, 0);
});
T('avvio unico da Reti mobili: copertura rada secondo il profilo, solo il percorso eliminato, poi tutto', { view: 'mappa', phone: ride }, async p => {
    const once = async () => { await p.act('start'); await p.waitForSelector('#sgLaunch'); if (!(await p.isVisible('#sgLaunch [data-part="track"] [data-sel]'))) await p.click('#sgLaunch [data-p="on-track"]'); await p.selectOption('#sgLaunch [data-part="cells"] [data-sel]', 'battery'); assert.match(await p.text('#sgLaunch'), /letta ogni 60 s/); await p.go(); await p.waitForFunction(() => /Percorso \+ antenne in corso/.test(document.querySelector('#cRec').innerText)); await p.evaluate(n => __phone.ride(1740, n), NETS); await p.act('stop'); await p.waitForFunction(() => /Avvia rilevamento/.test(document.querySelector('#cRec').innerText)); };
    await once(); await p.click('#cSessBox > summary'); await p.waitForFunction(() => /🔗/.test(document.querySelector('#cSess').innerText)); await p.act('sess-gpx'); await p.waitForFunction(() => __phone.calls.some(c => c[0] === 'exportGpx')); const g = (await p.calls('exportGpx'))[0].gpx; assert.strictEqual(g.match(/<trkpt/g).length, g.match(/<sg:coverage>/g).length, 'anche con una lettura al minuto ogni punto ha la copertura'); assert.match(g, /<sg:coverageinterval>60</);
    p.answers.push('Giro & prova'); await p.act('sess-name'); await p.waitForFunction(() => /Giro & prova/.test(document.querySelector('#cSess').innerText)); assert.match(await p.evaluate(() => document.querySelector('#trkArchive').textContent), /Giro & prova/);
    await p.act('sess-del'); await p.act('del-track'); await p.waitForFunction(() => !/🔗/.test(document.querySelector('#cSess').innerText) && /letture/.test(document.querySelector('#cSess').innerText)); p.answers.push(true); await p.act('sess-del'); await p.waitForFunction(() => /Nessun rilevamento/.test(document.querySelector('#cSess').innerText));
    await p.waitForTimeout(1100); await once(); await p.waitForFunction(() => /🔗/.test(document.querySelector('#cSess').innerText)); await p.act('sess-del'); await p.act('del-no'); await p.act('sess-del'); await p.act('del-all'); await p.waitForFunction(() => /Nessun rilevamento/.test(document.querySelector('#cSess').innerText)); await p.waitForFunction(() => /Nessun percorso/.test(document.querySelector('#trkArchive').textContent));
});
T('combinazioni: salva, richiama con un tocco, modifica, duplica, rinomina, elimina; tasto Indietro', { view: 'mappa', phone: { past: 0 } }, async p => {
    const q = s => `#sgLaunch ${s}`; await p.act('start'); await p.waitForSelector('#sgLaunch'); await p.click(q('[data-p="on-track"]')); await p.selectOption(q('[data-part="track"] [data-sel]'), 'car'); await p.selectOption(q('[data-part="cells"] [data-sel]'), 'vehicle');
    await p.click(q('[data-p="c-new"]')); await p.fill(q('[data-link] [data-name]'), 'Moto in Sicilia'); await p.click(q('[data-link] [data-p="ok"]')); assert.match(await p.text(q('[data-combos]')), /Moto in Sicilia[\s\S]*Auto \/ moto \+ Veicolo/);
    await p.selectOption(q('[data-part="cells"] [data-sel]'), 'long'); await p.waitForTimeout(50); await p.click(q('[data-p="c-keep"]')); await p.click(q('[data-p="c-dup"]')); await p.fill(q('[data-combos] [data-name]'), 'Viaggio'); await p.click(q('[data-combos] [data-p="ok"]')); await p.selectOption(q('[data-part="track"] [data-sel]'), 'walk'); await p.waitForTimeout(50); await p.click(q('[data-p="c-undo"]')); assert.strictEqual(await sel(p, 'track'), 'Auto / moto');
    await p.click(q('[data-p="c-rename"]')); await p.fill(q('[data-combos] [data-name]'), 'Viaggio lungo'); await p.click(q('[data-combos] [data-p="ok"]')); await p.click(q('[data-p="c-del"]')); await p.click(q('[data-combos] [data-p="ok"]')); assert.deepStrictEqual(await p.evaluate(() => SkyProfiles.list('combos').map(x => x.name)), ['Moto in Sicilia']);
    await p.selectOption(q('[data-part="track"] [data-sel]'), 'run'); await p.goBack(); await p.waitForFunction(() => !document.querySelector('#sgLaunch')); assert.strictEqual(await p.evaluate(() => document.body.style.overflow), '');
    await p.act('start'); await p.waitForSelector('#sgLaunch'); assert.strictEqual(await p.evaluate(() => trkPanel.profile.key()), 'run', 'l’ultimo usato resta'); await p.click(q('[data-p="combo"]')); assert.strictEqual(await sel(p, 'track'), 'Auto / moto'); assert.strictEqual(await sel(p, 'cells'), 'Lunga durata');
    await p.click(q('[data-part="cells"] details > summary')); await p.fill(q('[data-part="cells"] [data-rec="everyS"]'), '33'); await p.press(q('[data-part="cells"] [data-rec="everyS"]'), 'Tab'); await p.waitForTimeout(60); assert.strictEqual(await sel(p, 'cells'), 'Personalizzato'); assert.match(await p.text('#sgLaunch'), /letta ogni 33 s/); assert.ok(await p.isVisible(q('[data-p="c-undo"]'))); await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('#sgLaunch')); assert.strictEqual(await p.evaluate(() => trkPanel.tracking), false);
});
T('avvio unico: errori, antenne già in corso, telefono senza rete mobile', { view: 'mappa', phone: { past: 0, trackFails: 'GPS spento: attivalo nelle impostazioni di Android' } }, async p => {
    await p.act('start'); await p.click('#sgLaunch [data-p="on-track"]'); await p.click('#sgLaunch [data-p="start"]'); await p.waitForFunction(() => /GPS spento/.test((document.querySelector('#sgLaunch [role="alert"]') || {}).innerText)); await p.click('#sgLaunch [data-p="on-track"]'); await p.click('#sgLaunch [data-p="on-cells"]'); assert.ok(await p.isDisabled('#sgLaunch [data-p="start"]')); await p.click('#sgLaunch [data-p="on-cells"]'); await p.go(); await p.waitForFunction(() => /Rilevamento in corso/.test(document.querySelector('#cRec').innerText));
    await openTrack(p); await p.click('#trkStart'); await p.waitForSelector('#sgLaunch'); assert.match(await p.text('#sgLaunch'), /già in corso, a parte/); assert.ok(await p.isDisabled('#sgLaunch [data-p="on-cells"]')); await p.click('#sgLaunch [data-p="close"]');
    await p.evaluate(() => { __phone.st.active = false; __phone.st.available = false; }); await p.waitForFunction(() => !document.querySelector('#sgLaunch')); await p.waitForTimeout(150); await p.click('#trkStart'); await p.waitForSelector('#sgLaunch'); assert.match(await p.text('#sgLaunch'), /non ha la rete mobile/);
});
for (const [name, w, h, raw] of [['telefono stretto', 320, 640, {}], ['testo molto grande', 390, 844, { 'sg-display-v1': '{"size":"xl"}' }], ['computer', 1280, 800, {}]]) T(`pannello di avvio, tutto dentro lo schermo e tasti grandi: ${name}`, { view: 'mappa', w, h, raw, phone: { past: 0 } }, async p => {
    await p.evaluate(() => { const a = trkPanel.profile, n = 'Un nome di profilo lungo lungo lungo bis'; a.saveAs(n); cellsPanel.profile.saveAs(n); const c = SkyProfiles.comboOf(a, cellsPanel.profile, true); SkyProfiles.add('combos', n, c); SkyProfiles.add('combos', 'Etna', c); });
    await p.act('start'); await p.click('#sgLaunch [data-p="on-track"]'); await p.click('#sgLaunch [data-p="bg"]'); await p.evaluate(() => document.querySelectorAll('#sgLaunch details').forEach(d => { d.open = true; })); await p.click('#sgLaunch [data-p="combo"]'); await p.waitForTimeout(200);
    const bad = await p.evaluate(() => [...document.querySelectorAll('#sgLaunch *')].filter(e => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || (e.matches('button') && (e.scrollWidth > e.clientWidth + 1 || (e.offsetHeight < 28))))).map(e => e.outerHTML.slice(0, 140))); assert.deepStrictEqual(bad.slice(0, 3), []);
    const f = await p.evaluate(() => document.querySelector('#sgLaunch [data-p="start"]').getBoundingClientRect().bottom <= innerHeight); assert.ok(f, 'il pulsante di avvio resta visibile');
});
T('pannello chiuso, altra scheda o schermo spento: letture ferme', { view: 'misura' }, async p => {
    assert.ok(await p.evaluate(() => __phone.live !== null)); await p.evaluate(() => SkyUI.show('sectionTracking')); await p.waitForTimeout(150); assert.ok(await p.evaluate(() => __phone.live === null)); await p.evaluate(() => SkyUI.show('sectionReti')); await p.waitForTimeout(400); assert.ok(await p.evaluate(() => __phone.live !== null));
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(150); assert.ok(await p.evaluate(() => __phone.live === null));
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(400); assert.ok(await p.evaluate(() => __phone.live !== null));
});
const fieldReady = (p, t) => p.waitForFunction(x => { const s = cellsPanel.state; return !s.covBusy && s.field && document.querySelector('#cMap img.sg-field') && (x === undefined || s.field.terrain === x); }, t, { timeout: 15000 });
const shown = p => p.waitForFunction(k => __phone.calls.filter(c => c[0] === 'shareExport').length > k, p.shares || 0, { timeout: 15000 }).then(async () => { const l = await p.calls('shareExport'); p.shares = l.length; return l[l.length - 1]; });
T('copertura stimata: gradiente, filtri, valore al tocco, rilievi, resta dopo la riapertura', { view: 'mappa' }, async p => {
    await settled(p); assert.strictEqual(await p.evaluate(() => document.querySelectorAll('#cMap img.sg-field').length), 0); await p.act('lay', '[data-v="vEst"]'); await fieldReady(p, true);
    assert.match(await p.text('#cCov'), /Errore verificato sulle tue letture: ±\d/); const f = await p.evaluate(() => { const x = cellsPanel.state.field; return { on: x.conf.filter(c => c > 0).length, off: x.conf.filter(c => !c).length, nan: x.conf.some((c, i) => c > 0 && !Number.isFinite(x.dbm[i])) }; }); assert.ok(f.on > 500, 'punti colorati ' + f.on); assert.ok(!f.nan);
    await p.act('hexgen', '[data-v="5"]'); await p.waitForFunction(() => /Nessuna lettura 5G/.test(document.querySelector('#cCov').innerText) && !document.querySelector('#cMap img.sg-field')); await p.act('hexgen', '[data-v="4"]'); await fieldReady(p);
    await p.click('#cCov [data-act="terrain"]'); await fieldReady(p, false); assert.ok(!/non disponibili/.test(await p.text('#cCov')));
    await p.evaluate(() => document.querySelector('#cMapBox').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
    const at = await p.evaluate(() => { const f = cellsPanel.state.field, m = cellsPanel.map, b = document.querySelector('#cMap').getBoundingClientRect(); for (let y = 60; y < b.height - 60; y += 13) for (let x = 60; x < b.width - 70; x += 13) { const q = m.containerPointToLatLng([x, y]), e = document.elementFromPoint(b.left + x, b.top + y); if (SkyCellField.valueAt(f, q.lat, q.lng) && e && !e.closest('.leaflet-marker-icon,.leaflet-control,.leaflet-popup') && e.closest('#cMap')) return [x, y]; } return null; });
    assert.ok(at); await p.evaluate(() => { cellsPanel.map.removeLayer(cellsPanel.map.sg.path); }); await p.click('#cMap', { position: { x: at[0], y: at[1] } }); await p.waitForFunction(() => /circa −?-?\d+ dBm[\s\S]*±\d+ dB/.test((document.querySelector('.leaflet-popup') || {}).innerText));
    await p.evaluate(() => cellsPanel.map.setZoom(8)); await p.waitForFunction(() => /Avvicina la mappa/.test(document.querySelector('#cCov').innerText) && !document.querySelector('#cMap img.sg-field'));
    await p.reload(); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await p.show(); await fieldReady(p, false); assert.strictEqual(await p.getAttribute('#cCov [data-act="lay"][data-v="vEst"]', 'aria-pressed'), 'true');
});
T('copertura stimata: quote irraggiungibili, avviso e mappa lo stesso', { view: 'mappa', cfg: { cov: 'field' } }, async p => {
    await p.route(/elevation-tiles/, r => r.abort()); await settled(p); await p.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); cellsPanel.map.setZoom(13); }); await p.waitForFunction(() => /rilievi esclusi/.test(document.querySelector('#cCov').innerText), null, { timeout: 15000 }); assert.ok(await p.$('#cMap img.sg-field'));
});
T('copertura stimata: 5G aggiunto al 4G, 3G solo se letto, operatori separati', { view: 'mappa', phone: { nr: true, past: 120 }, cfg: { vMis: true, vEst: true, terrain: false } }, async p => {
    await settled(p); await p.act('hexgen', '[data-v="5"]'); await p.waitForFunction(() => { const s = cellsPanel.state; return !s.covBusy && s.field && s.field.gen.some(g => g === 5) && !s.field.gen.some(g => g === 4); }); await p.act('mis', '[data-v="mHex"]'); await p.waitForFunction(() => cellsPanel.map.sg.hex.getLayers().length > 5);
    await p.evaluate(() => { const S = cellsPanel.state.store.S, t = Date.now(); for (let i = 0; i < 30; i++) SkyCells.addScan(S.agg, SkyCells.normScan(SkyCells.parseScanLine(`N,${t + i},${37.9 + i * 0.0004},14.05,6,8,300,UMTS,0,1|3:1:222:88:100:7000001:44:10588:::-85:-7:::::::::0`))); cellsPanel.go('mappa'); }); await p.act('hexgen', '[data-v="0"]');
    await p.waitForSelector('#cOp'); assert.strictEqual(await p.evaluate(() => document.querySelector('#cOp').options.length), 2); assert.ok(!/3G/.test(await p.text('#cCov [role="group"] >> nth=1').catch(() => ''))); await p.selectOption('#cOp', '22288'); await p.waitForSelector('#cCov [data-act="hexgen"][data-v="3"]'); await p.waitForFunction(() => { const s = cellsPanel.state; return !s.covBusy && s.field && s.field.gen.every(g => g === 0 || g === 3) && s.field.gen.some(g => g === 3); });
});
T('esportazione della mappa: antenne e copertura in KMZ, GeoJSON, GeoTIFF e PNG', { view: 'mappa', cfg: { terrain: false } }, async p => {
    await settled(p); await p.click('#cArchBox > summary'); const bin = () => p.evaluate(() => ({ b: String.fromCharCode(...__phone.bin.slice(0, 4)), n: __phone.bin.length, txt: new TextDecoder('latin1').decode(new Uint8Array(__phone.bin)) }));
    await p.act('exp-map'); let s = await shown(p), x = await bin(); assert.match(s.name, /^copertura-.*\.kmz$/); assert.strictEqual(x.b, 'PK\x03\x04'); for (const k of ['doc.kml', 'copertura.png', 'legenda.png', 'GroundOverlay', 'Antenna 123456', 'PNG\r\n']) assert.ok(x.txt.includes(k), k);
    await p.act('exp-fmt', '[data-v="geojson"]'); await p.act('exp-map'); s = await shown(p); const g = JSON.parse(await p.evaluate(() => __phone.export)), kinds = g.features.map(f => f.properties.tipo); assert.ok(kinds.includes('copertura') && kinds.filter(k => k === 'antenna').length === 3); assert.ok(g.features.every(f => f.properties.tipo !== 'copertura' || (f.properties.rete === 'LTE' && /^#[0-9a-f]{6}$/.test(f.properties.fill) && f.geometry.type === 'MultiPolygon')));
    await p.act('exp-sites'); await p.act('exp-fmt', '[data-v="tif"]'); await p.act('exp-area', '[data-v="view"]'); await p.act('exp-map'); s = await shown(p); x = await bin(); assert.match(s.name, /\.tif$/); assert.strictEqual(x.b, 'II*\0'); assert.ok(x.txt.includes('incertezza_dB'));
    await p.act('exp-fmt', '[data-v="png"]'); await p.act('exp-map'); s = await shown(p); x = await bin(); assert.match(s.name, /\.zip$/); assert.ok(x.txt.includes('copertura.pgw') && x.txt.includes('EPSG:4326') && !x.txt.includes('antenne.geojson'));
    await p.act('exp-cov'); assert.ok(await p.isDisabled('#cArch [data-act="exp-map"]')); await p.act('exp-sites'); assert.deepStrictEqual(await p.evaluate(() => [...document.querySelectorAll('#cArch [data-act="exp-fmt"]')].map(b => b.innerText)), ['KML', 'GeoJSON']);
});
T('copertura di una sola registrazione, aggiornata senza percorso GPS mentre si rileva', { view: 'mappa', phone: { current: 60 }, cfg: { terrain: false } }, async p => {
    await settled(p); await p.act('lay', '[data-v="vEst"]'); await fieldReady(p); const all = await p.evaluate(() => cellsPanel.state.covSrc.readings.length); const key = await p.evaluate(() => cellsPanel.state.covSrc.key); await p.waitForTimeout(4200); await p.evaluate(() => { cellsPanel.state.covAt = 0; __phone.drive(40, 15000); }); await p.waitForFunction(k => cellsPanel.state.covSrc.key !== k, key, { timeout: 9000 });
    await p.click('#cSessBox > summary'); await p.act('sess-open'); await p.waitForSelector('#cCov [data-act="cov-one"]'); assert.strictEqual(await p.getAttribute('#cCov [data-act="cov-one"][data-v="1"]', 'aria-pressed'), 'true', 'aprendo una registrazione si vede solo quella'); await p.waitForFunction(n => cellsPanel.state.covSrc.one && !cellsPanel.state.covBusy && cellsPanel.state.field, all); assert.ok(await p.evaluate(() => { const s = cellsPanel.state.store.S; const sum = l => l.reduce((a, r) => a + r.n, 0); return sum(cellsPanel.state.covSrc.readings) < sum(SkyCellField.readings(s.agg, '22299')); }));
});
const reachReady = p => p.waitForFunction(() => { const s = cellsPanel.state; return !s.reachBusy && s.reach && s.reach.areas.length; }, null, { timeout: 15000 });
T('mappa: quattro livelli indipendenti, punti ed esagoni insieme, schermo intero, legenda', { view: 'mappa', cfg: { terrain: false } }, async p => {
    await settled(p); await p.waitForTimeout(400); const n = () => p.evaluate(() => { const G = cellsPanel.map.sg; return [G.sites, G.path, G.hex, G.field, G.reach].map(g => g.getLayers().length > 0); });
    assert.deepStrictEqual(await n(), [true, true, false, false, false]); await p.act('mis', '[data-v="mHex"]'); await p.act('lay', '[data-v="vEst"]'); await p.act('lay', '[data-v="vReach"]'); await fieldReady(p); await reachReady(p); assert.deepStrictEqual(await n(), [true, true, true, true, true], 'tutti insieme');
    await p.act('mis', '[data-v="mHex"]'); await p.act('mis', '[data-v="mDots"]'); await p.waitForTimeout(300); assert.strictEqual(await p.getAttribute('#cCov [data-v="vMis"]', 'aria-pressed'), 'false', 'spenti tutti e due si spegne il livello'); assert.deepStrictEqual(await n(), [true, false, false, true, true]);
    await p.act('lay', '[data-v="vSites"]'); await p.waitForTimeout(300); assert.deepStrictEqual(await n(), [false, false, false, true, true]); await p.act('lay', '[data-v="vMis"]'); await p.waitForTimeout(300); assert.deepStrictEqual(await n(), [false, true, false, true, true], 'riacceso con i punti');
    assert.ok(!await p.isVisible('#cLayBar')); await p.click('#cMapBox button[title="Schermo intero"]'); await p.waitForTimeout(300); await p.click('#cLayBar [data-v="vSites"]'); await p.click('#cLayBar [data-v="vEst"]'); await p.waitForTimeout(400); assert.deepStrictEqual(await n(), [true, true, false, false, true]);
    await p.click('#cMapBox button[title="Legenda dei simboli"]'); const t = await p.text('#cLegend'); for (const k of ['Cerchio a puntini', 'Punto di domanda', 'Esagono', 'Croce', 'Contorno pieno', 'Tratteggio']) assert.ok(t.includes(k), k); await p.click('#cLegend [data-act="legend-off"]'); assert.ok(!await p.$('#cLegend'));
});
T('portata: antenna scelta, due criteri, settori, tutte, filtri, riapertura', { view: 'mappa', cfg: { terrain: false, vReach: true } }, async p => {
    await settled(p); await reachReady(p); const a = () => p.evaluate(() => cellsPanel.state.reach.areas.map(x => [x.k, x.sector, x.km2, x.far, x.seen.length]));
    const use = await a(); assert.strictEqual(use.length, 1); assert.ok(use[0][4] > 0 && use[0][2] > 0.1); await p.waitForFunction(() => /fino a [\d.,]+\s?k?m, circa [\d.,]+ km²/.test(document.querySelector('#cCov').innerText), null, { timeout: 5000 }).catch(async () => assert.fail(JSON.stringify(await p.text('#cCov'))));
    const change = async f => { await p.evaluate(() => { window.__r = cellsPanel.state.reach; }); await f(); await p.waitForFunction(() => cellsPanel.state.reach !== window.__r && !cellsPanel.state.reachBusy, null, { timeout: 15000 }); };
    await change(() => p.act('reach-mode', '[data-v="hear"]')); const hear = await a(); assert.strictEqual(hear[0][0], use[0][0]); assert.ok(hear[0][2] >= use[0][2], 'si sente almeno dove la si usa');
    await change(() => p.act('reach-opt', '[data-v="reachSplit"]')); assert.ok((await a()).length >= 2); assert.match(await p.text('#cCov'), /verso [NSEO]+ \(\d+°\)/);
    await change(() => p.act('reach-opt', '[data-v="reachAll"]')); assert.ok(new Set((await a()).map(x => x[0])).size >= 2); assert.ok(!await p.$('#cCov [data-v="reachSplit"]'));
    await p.act('hexgen', '[data-v="5"]'); await p.waitForFunction(() => !cellsPanel.state.reach && /Nessuna lettura 5G/.test(document.querySelector('#cCov').innerText)); assert.strictEqual(await p.evaluate(() => cellsPanel.map.sg.sites.getLayers().filter(l => l.getIcon).length), 0, 'il filtro vale anche per le antenne');
    await p.act('hexgen', '[data-v="4"]'); await reachReady(p); await p.reload(); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await p.show(); await reachReady(p); assert.strictEqual(await p.evaluate(() => cellsPanel.cfg.reachMode), 'hear');
});
T('portata di tutte mentre si rileva: si aggiorna appena si trova una nuova antenna', { view: 'mappa', phone: { past: 280, current: 60 }, cfg: { terrain: false, vMis: true, vReach: true, vEst: true, reachAll: true } }, async p => {
    await settled(p); await p.evaluate(() => { const S = cellsPanel.state; S.dragged = Date.now() + 1e9; cellsPanel.map.setView([37.9, 14.05], 12, { animate: false }); });
    await p.waitForFunction(() => { const S = cellsPanel.state, b = cellsPanel.map.getBounds(), n = S.store.sites().filter(s => b.contains([s.lat, s.lon])).length; return n > 2 && S.reach && !S.reachBusy && new Set(S.reach.areas.map(a => a.k)).size >= n && S.covN === S.reachN; }, null, { timeout: 15000 });
});
T('5G di cui il telefono dà solo la potenza: scheda chiara e antenna sulla mappa', { view: 'celle', phone: { nr: 'bare', past: 120 } , cfg: { terrain: false } }, async p => {
    await p.waitForFunction(() => /insieme al 4G di Antenna \d+/.test(document.querySelector('#cExtra').innerText)); const t = await p.text('#cExtra'); assert.match(t, /Il telefono comunica solo la potenza di questo 5G/); assert.ok(!/—|NR-ARFCN/.test(t), 'niente righe vuote: ' + t);
    await p.click('#cExtra [data-act="site"]'); await p.waitForFunction(() => cellsPanel.cfg.view === 'mappa'); await settled(p); await p.act('hexgen', '[data-v="5"]'); await p.waitForTimeout(700);
    const r = await p.evaluate(() => { const G = cellsPanel.map.sg; return { sites: G.sites.getLayers().filter(l => l.getIcon).length, dots: G.path.getLayers().length, t: document.querySelector('#cMap').innerText, c: document.querySelector('#cCov').innerText }; });
    assert.ok(r.sites >= 1, 'antenne'); assert.ok(r.dots > 5, 'punti'); assert.match(r.t, /· 5G/); assert.ok(!/Nessuna lettura/.test(r.c)); assert.match(await p.text('#cSel'), /con 5G/);
    await p.act('lay', '[data-v="vEst"]'); await p.act('lay', '[data-v="vReach"]'); await p.act('mis', '[data-v="mHex"]'); await fieldReady(p); await reachReady(p); await p.waitForFunction(() => cellsPanel.map.sg.hex.getLayers().length > 3 && cellsPanel.state.field.gen.every(g => !g || g === 5), null, { timeout: 9000 }).catch(async () => assert.fail(JSON.stringify(await p.evaluate(() => [cellsPanel.map.sg.hex.getLayers().length, [...new Set(cellsPanel.state.field.gen)], cellsPanel.map.getZoom()]))));
});
T('letture anomale: croci sulla mappa e conteggio nella scheda', { view: 'mappa', cfg: { terrain: false } }, async p => {
    await settled(p); await p.evaluate(() => { const S = cellsPanel.state.store, s = S.sites().find(x => String(x.id) === '123456'); Object.assign(s.est, { odd: 2, oddAt: [[s.lat + 0.002, s.lon, -128, s.cells[0].k], [s.lat, s.lon + 0.002, -130, s.cells[0].k]] }); s.est.alt = { lat: s.lat + 0.01, lon: s.lon }; cellsPanel.state.sel = s.k; cellsPanel.go('mappa'); cellsPanel.map.setView([s.lat, s.lon], 14, { animate: false }); });
    await p.waitForFunction(() => document.querySelectorAll('#cMap .sg-odd').length === 2); assert.match(await p.text('#cSel'), /2 letture anomale ignorate/); assert.match(await p.text('#cMap'), /o «\?»/);
    await p.act('lay', '[data-v="vMis"]'); await p.waitForFunction(() => !document.querySelector('#cMap .sg-odd'));
});
T('esportazione della portata: KML, GeoJSON e KMZ con la copertura', { view: 'mappa', cfg: { terrain: false, expCov: false, expReach: true } }, async p => {
    await settled(p); await p.click('#cArchBox > summary'); await p.act('exp-fmt', '[data-v="geojson"]'); await p.act('exp-map'); await shown(p); const g = JSON.parse(await p.evaluate(() => __phone.export)), z = g.features.filter(f => f.properties.tipo === 'portata');
    assert.strictEqual(g.features.filter(f => f.properties.tipo === 'antenna').length, 3); assert.strictEqual(new Set(z.map(f => f.properties.antenna)).size, 3); assert.deepStrictEqual([...new Set(z.map(f => f.properties.zona))].sort(), ['letta', 'stimata']); assert.ok(z.every(f => f.geometry.type === 'MultiPolygon' && f.properties.criterio === 'in uso'));
    await p.act('exp-sites'); await p.act('exp-fmt', '[data-v="kmz"]'); await p.act('exp-map'); await shown(p); const k = await p.evaluate(() => { const x = __phone.export, d = new DOMParser().parseFromString(x, 'application/xml'); return [d.getElementsByTagName('parsererror').length, d.getElementsByTagName('Polygon').length, /portata letta/.test(x)]; }); assert.strictEqual(k[0], 0); assert.ok(k[1] >= 6 && k[2]);
    await p.act('exp-cov'); await p.act('exp-fmt', '[data-v="kmz"]'); await p.act('exp-map'); await shown(p); const t = await p.evaluate(() => new TextDecoder('latin1').decode(new Uint8Array(__phone.bin))); assert.ok(t.includes('GroundOverlay') && t.includes('portata stimata'));
});
for (const both of [false, true]) T(`«Cancella tutti i dati»: antenne ${both ? 'cancellate' : 'conservate'} secondo la risposta`, { view: 'mappa', cfg: { ocid: 'k' } }, async p => {
    await settled(p); await p.waitForTimeout(300); p.answers.push(true, both); await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.evaluate(() => { wipeAllAppData(); })]).catch(() => {}); await p.waitForTimeout(500);
    assert.match(p.dialogs[1], /Cancellare anche le antenne/); const r = await p.evaluate(async () => ({ ls: !!localStorage.getItem('sg-cells-v1') && JSON.parse(localStorage.getItem('sg-cells-v1')).ocid === 'k', db: (await indexedDB.databases()).some(d => d.name === 'skyguardian-cells') }));
    if (both) assert.ok(!r.db); else { assert.ok(r.db); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await p.show(); await p.view('mappa'); assert.match(await p.text('#cSitesSide'), /3/); }
});
for (const [name, w, raw] of [['telefono stretto', 320, {}], ['testo molto grande', 390, { 'sg-display-v1': '{"size":"xl"}' }], ['computer', 1280, {}]]) T(`niente fuori dallo schermo: ${name}`, { view: 'misura', w, raw, cfg: { vMis: true, vEst: true, vReach: true, terrain: false }, phone: { current: 60, nr: true } }, async p => {
    await settled(p); await p.evaluate(() => document.querySelectorAll('#cellsRoot details').forEach(d => { d.open = true; }));
    for (const v of ['misura', 'celle', 'mappa', 'grafici', 'vel', 'stat', 'crono', 'tel']) { await p.view(v); const bad = await p.evaluate(() => [...document.querySelectorAll('#cellsRoot *')].filter(e => e.offsetParent && !e.closest('.leaflet-container') && (e.getBoundingClientRect().right > innerWidth + 1 || (e.matches('button, .truncate') && e.scrollWidth > e.clientWidth + 1))).map(e => e.outerHTML.slice(0, 110))); assert.deepStrictEqual(bad.slice(0, 3), [], v); }
});

// ------------------------------------------------ spiegazioni: pressione lunga e tasto «i» (cells-info.js)
/** Tiene premuto al centro di un elemento per ms */
const press = async (p, sel, ms, dx) => { const h = p.locator(sel).locator('visible=true').first(); await h.scrollIntoViewIfNeeded(); const b = await h.boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); if (dx) await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dx); await p.waitForTimeout(ms); await p.mouse.up(); await p.waitForTimeout(120); };
const info = p => p.evaluate(() => { const s = document.querySelector('#sgInfo'); return s ? s.innerText : ''; });
const RD = (t, dbm, more) => `N,${t},,,,,,LTE,0,1|4:1:222:99:3471:31604738:269:1350:3:20000:${dbm}:-11:${more === undefined ? 7 : more}::::::::300:0`;
T('spiegazioni: pressione lunga, livelli, valore che si aggiorna, chiusura con ✕, fuori, Esc e Indietro', { view: 'misura' }, async p => {
    await p.evaluate(l => { __phone.reading(l); }, RD(Date.now() + 60000, -105));
    await press(p, '#mGauge svg', 150); assert.strictEqual(await info(p), '', 'un tocco breve non apre'); await press(p, '#mGauge svg', 700, 30); assert.strictEqual(await info(p), '', 'se il dito si muove non apre');
    await press(p, '#mGauge svg', 600); let s = await info(p);
    for (const k of ['Potenza (RSRP)', 'Ora', '−105 dBm', 'Debole', 'sei qui', 'da −80 dBm in su', 'da −110 a −100 dBm', 'sotto −110 dBm', 'Cosa aspettarti', 'Debole:', 'Cosa puoi fare', 'Dettaglio tecnico']) assert.ok(s.includes(k), k);
    assert.ok(!/potenza media dei segnali/.test(s)); await p.click('#sgInfo summary'); assert.match(await info(p), /potenza media dei segnali/);
    await p.evaluate(l => { __phone.reading(l); }, RD(Date.now() + 61000, -75)); await p.waitForFunction(() => /−75 dBm[\s\S]*Ottimo:/.test(document.querySelector('#sgInfo').innerText)); assert.match(await info(p), /potenza media dei segnali/, 'il dettaglio resta aperto');
    await p.click('#sgInfo [data-b="close"]'); assert.strictEqual(await info(p), ''); await p.waitForTimeout(150); const n = await p.evaluate(() => history.state);
    await press(p, '#mTiles [data-i^="snr|"]', 600); assert.match(await info(p), /Disturbo \(SNR\)[\s\S]*7 dB[\s\S]*Discreto/); await p.mouse.click(195, 30); await p.waitForTimeout(150); assert.strictEqual(await info(p), '', 'tocco fuori');
    await press(p, '#mTiles [data-i^="band|"]', 600); assert.match(await info(p), /Banda[\s\S]*Valori tipici[\s\S]*1800–2100 MHz[^\n]*◀ adesso/); await p.keyboard.press('Escape'); await p.waitForTimeout(150); assert.strictEqual(await info(p), '', 'Esc');
    await press(p, '#mTiles [data-i^="dist|"]', 600); assert.match(await info(p), /Distanza/); await p.goBack().catch(() => {}); await p.waitForTimeout(150); assert.strictEqual(await info(p), '', 'Indietro');
    assert.ok(await p.isVisible('#mGauge svg'), 'la pagina resta quella'); assert.deepStrictEqual(await p.evaluate(() => history.state), n); assert.strictEqual(await p.evaluate(() => document.body.style.overflow), '');
});
T('spiegazioni: tasto «i», elenco delle voci, Indietro torna all’elenco', { view: 'celle' }, async p => {
    await p.click('#cMain [data-act="info"]'); let s = await info(p); for (const k of ['Spiegazioni', 'RSRP', 'TAC', 'ECI', 'LCID', 'RSSI', 'CQI', 'Età del dato']) assert.ok(s.includes(k), k);
    const rows = await p.evaluate(() => [document.querySelectorAll('#sgInfo [data-b="item"]').length, new Set([...document.querySelectorAll('#cMain [data-ib] [data-i]')].map(x => x.dataset.i.split('|')[0])).size]); assert.strictEqual(rows[0], rows[1], 'tutte le voci della scheda');
    await p.click('#sgInfo [data-b="item"] >> text=TAC'); assert.match(await info(p), /TAC[\s\S]*Ora[\s\S]*3471/); await p.goBack().catch(() => {}); await p.waitForTimeout(150); assert.match(await info(p), /Spiegazioni/);
    await p.click('#sgInfo [data-b="item"] >> text=CQI'); await p.click('#sgInfo [data-b="back"]'); await p.waitForTimeout(150); assert.match(await info(p), /Spiegazioni/); await p.click('#sgInfo [data-b="item"] >> text=RSSI'); assert.match(await info(p), /Fasce indicative/);
    await p.click('#sgInfo [data-b="close"]'); await p.waitForTimeout(200); assert.strictEqual(await info(p), ''); assert.ok(!(await p.evaluate(() => history.state && history.state.sgInfo)), 'cronologia del browser pulita');
    await p.click('#cNbHead [data-act="info"]'); s = await info(p); assert.match(s, /Cella vicina/); assert.ok(!/−\d+ dBm/.test(s), 'valida per tutte le vicine: nessun valore'); await p.click('#sgInfo [data-b="item"] >> nth=0'); s = await info(p); assert.ok(!/sei qui|\nOra\n/.test(s)); assert.match(s, /Ottimo:[\s\S]*Pessimo:/);
});
T('spiegazioni: la vicina tenuta premuta spiega, toccata apre ancora la mappa; clic destro', { view: 'celle' }, async p => {
    await settled(p); await p.waitForSelector('#cNb [data-act="site"]'); await press(p, '#cNb [data-act="site"] > span:first-child', 900); assert.match(await info(p), /Cella vicina[\s\S]*Ora/); assert.ok(await p.isVisible('#cMain') && !(await p.isVisible('#cMap')), 'non apre la mappa');
    await p.keyboard.press('Escape'); await p.waitForTimeout(200); await p.click('#cMain [data-i^="cid|"]', { button: 'right' }); assert.match(await info(p), /ECI/); await p.click('#sgInfo [data-b="close"]'); await p.waitForTimeout(200);
    await p.click('#cNb [data-act="site"]'); await p.waitForTimeout(500); assert.ok(await p.isVisible('#cMap'), 'il tocco breve apre la mappa');
});
T('spiegazioni: col dito vero (tocco), la pagina scorre ancora', { view: 'celle', touch: true }, async p => {
    const c = await p.context().newCDPSession(p), at = async s => { const h = p.locator(s).first(); await h.scrollIntoViewIfNeeded(); const b = await h.boundingBox(); return { x: b.x + 20, y: b.y + b.height / 2 }; }, send = (type, pts) => c.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const a = await at('#cMain [data-i^="qual|"]'); await send('touchStart', [a]); await p.waitForTimeout(650); await send('touchEnd', []); await p.waitForTimeout(200); assert.match(await info(p), /Qualità \(RSRQ\)/);
    const x = await p.locator('#sgInfo [data-b="close"]').boundingBox(); await p.touchscreen.tap(x.x + 20, x.y + 20); await p.waitForTimeout(250); assert.strictEqual(await info(p), '');
    await p.evaluate(() => scrollTo(0, 0)); const b = await at('#cMain [data-i^="area|"]'), y0 = await p.evaluate(() => scrollY); await send('touchStart', [b]); for (let i = 1; i <= 8; i++) { await send('touchMove', [{ x: b.x, y: b.y - i * 20 }]); await p.waitForTimeout(16); } await p.waitForTimeout(600); await send('touchEnd', []); assert.strictEqual(await info(p), '', 'scorrere non apre'); assert.ok(await p.evaluate(() => scrollY) > y0 + 60, 'la pagina scorre');
});
T('spiegazioni: cella che cambia rete o sparisce mentre si legge', { view: 'misura' }, async p => {
    const t = Date.now() + 60000; await p.evaluate(l => { __phone.reading(l); }, RD(t, -95)); await press(p, '#mTiles [data-i^="qual|"]', 600); assert.match(await info(p), /RSRQ/);
    await p.evaluate(t => { __phone.reading(`N,${t},,,,,,UMTS,0,1|3:1:222:99:100:7000001:44:10588:::-85:-7:::::::::0`); }, t + 1000); await p.waitForFunction(() => /Ec\/No/.test(document.querySelector('#sgInfo').innerText));
    await p.evaluate(t => { __phone.reading(`N,${t},,,,,,,1,0`); }, t + 2000); await p.waitForFunction(() => /non è più in vista/.test(document.querySelector('#sgInfo').innerText)); assert.ok(!/NaN|undefined/.test(await info(p)));
});
for (const [name, w, raw] of [['telefono stretto con testo molto grande', 320, { 'sg-display-v1': '{"size":"xl"}' }], ['computer', 1280, {}]]) T(`spiegazioni: ogni voce di ogni pagina, ${name}`, { view: 'misura', w, h: 700, raw, cfg: { vMis: true }, phone: { current: 60, nr: true, phonePermission: true } }, async p => {
    await settled(p); let tot = 0;
    for (const v of ['misura', 'celle', 'mappa', 'grafici', 'vel', 'stat', 'crono', 'tel']) {
        await p.view(v); if (v === 'grafici') await p.waitForTimeout(1500);
        const r = await p.evaluate(async v => {
            const out = [], vis = n => n.getClientRects().length, box = document.querySelector('#v_' + v), seen = new Set(); let n = 0;
            // ogni valore mostrato in un riquadro ha la sua spiegazione
            box.querySelectorAll('.tabular-nums').forEach(e => { const k = e.parentElement.querySelector('.text-slate-400'); if (vis(e) && k && /^\S/.test(k.textContent) && e.matches('.font-semibold') && !e.closest('[data-i]') && !e.closest('#cSites,#cSess,#sList,table,button')) out.push('senza spiegazione: ' + e.parentElement.innerText.slice(0, 50)); });
            box.querySelectorAll('[data-act="info"]').forEach(b => { const q = b.getBoundingClientRect(); if (vis(b) && (q.width < 36 || q.height < 36)) out.push('tasto piccolo'); });
            const wait = ms => new Promise(r => setTimeout(r, ms)), list = [...new Set([...box.querySelectorAll('[data-i]')].filter(vis).map(e => e.dataset.i.split('|').slice(0, 3).join('|')))].filter(k => { const q = k.split('|'), id = q[0] + q[2]; if (seen.has(id)) return false; seen.add(id); return true; });
            for (const k of list) {
                const e = [...box.querySelectorAll('[data-i]')].find(x => x.dataset.i.startsWith(k + '|') && vis(x)); if (!e) continue;
                e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })); const s = document.querySelector('#sgInfo'); if (!s) { out.push('non si apre: ' + k); continue; } n++;
                s.querySelector('details').open = true; const t = s.innerText, b = s.querySelector('#sgInfoBody'), P = s.firstChild.getBoundingClientRect();
                if (/\b(NaN|undefined|null|Infinity)\b|\[object/.test(t)) out.push(`testo rotto: ${k} ${t.match(/.{0,30}\b(NaN|undefined|null|Infinity)\b/)}`);
                if (!/Cosa aspettarti[\s\S]*Cosa puoi fare[\s\S]*Dettaglio tecnico/.test(t)) out.push('incompleta: ' + k);
                if (P.top < 0 || P.bottom > innerHeight + 1 || b.scrollWidth > b.clientWidth + 1) out.push('fuori: ' + k);
                s.querySelectorAll('#sgInfoBody *, #sgInfoHead *').forEach(x => { const q = x.getBoundingClientRect(); if (q.width && (q.left < P.left - 1 || q.right > P.right + 1)) out.push(`taglio: ${k} ${x.textContent.slice(0, 30)}`); if (q.width && x.childElementCount === 0 && x.textContent.trim() && parseFloat(getComputedStyle(x).fontSize) < 12) out.push('testo piccolo: ' + k); });
                s.querySelector('[data-b="close"]').click(); for (let i = 0; i < 20 && history.state && history.state.sgInfo; i++) await wait(10); await wait(15);
            }
            return { n, out: [...new Set(out)] };
        }, v);
        assert.deepStrictEqual(r.out, [], v); assert.ok(r.n >= { misura: 10, celle: 18, mappa: 4, grafici: 4, vel: 2, stat: 7, crono: 1, tel: 15 }[v], `${v}: ${r.n} voci`); tot += r.n;
    }
    assert.ok(tot > 65, `${tot} voci`);
});

(async () => {
    const server = http.createServer((q, r) => { const f = path.join(WWW, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream' }); r.end(e ? '' : d); }); }).listen(0, '127.0.0.1');
    await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}/`; browser = await chromium.launch();
    const only = process.argv[2], list = tests.filter(t => !only || t.name.includes(only)); let bad = 0;
    const one = async t => { const p = await open(t.opts); try { await t.fn(p); assert.deepStrictEqual(p.errors, []); console.log('ok -', t.name); } catch (e) { bad++; console.log('NO -', t.name, '\n    ', String(e.stack || e).split('\n').slice(0, 9).join('\n     '), p.errors.join('\n')); if (process.env.SHOTS) { await p.screenshot({ path: path.join(process.env.SHOTS, t.name.slice(0, 12).replace(/\W/g, '_') + '.png') }); console.log(JSON.stringify(await p.evaluate(() => { const st = cellsPanel.state; return { sel: st.sel, pick: st.pick, sites: st.store.sites().map(x => [x.k, x.n, x.lat, x.r]), pend: st.store.pendingEstimates(), shown: st.shown, cur: st.store.S.cur && st.store.S.cur.scans.length, layers: cellsPanel.map && cellsPanel.map.sg.sites.getLayers().length, zoom: cellsPanel.map && cellsPanel.map.getZoom() }; }))); } } await p.context().close(); };
    const last = list.filter(t => t.name.startsWith('sito')), rest = list.filter(t => !last.includes(t)), queue = rest.slice();
    await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) await one(queue.shift()); })); for (const t of last) await one(t);
    console.log(`\n${list.length - bad}/${list.length} prove superate`); await browser.close(); server.close(); process.exit(bad ? 1 : 0);
})();
