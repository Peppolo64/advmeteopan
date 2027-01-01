// Collaudo di «Reti mobili» nel browser con un telefono finto (phone.js): node scripts/e2e/cells.js (dopo npm run build). Serve Playwright.
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright'), phone = require('./phone.js'), WWW = path.join(__dirname, '..', '..', 'www');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2' };
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let base, browser; const tests = [];
const T = (name, opts, fn) => tests.push({ name, opts, fn });
async function open(o) {
    const ctx = await browser.newContext({ viewport: { width: o.w || 390, height: o.h || 844 }, locale: 'it-IT', timezoneId: 'Europe/Rome', acceptDownloads: true });
    const p = await ctx.newPage(); p.setDefaultTimeout(9000); p.errors = []; p.outside = []; p.dialogs = []; p.answers = [];
    p.on('pageerror', e => { if (!/localStorage.*Access is denied/.test(e.message)) p.errors.push(e.stack); });
    p.on('dialog', d => { p.dialogs.push(d.message()); const a = p.answers.shift(); if (a === false) d.dismiss(); else d.accept(typeof a === 'string' ? a : undefined); });
    await p.exposeFunction('__http', a => (o.online ? o.online(a) : { status: 500, data: '' }));
    await p.addInitScript(phone, Object.assign({ past: 150 }, o.phone));
    await p.addInitScript(([v, c, raw]) => { if (self !== top || localStorage.getItem('sg-cells-v1')) return; if (v) localStorage.setItem('sg-cells-v1', JSON.stringify(Object.assign({ view: v }, c))); Object.entries(raw).forEach(([k, x]) => localStorage.setItem(k, x)); }, [o.view || '', o.cfg || {}, o.raw || {}]);
    await p.route(u => /^https?:/.test(u.href) && !u.href.startsWith(base), async r => { const u = r.request().url(); p.outside.push(u); if (/tile\.openstreetmap|opentopomap|elevation-tiles/.test(u)) return r.fulfill({ contentType: 'image/png', body: TILE }); const a = o.web && await o.web(u, r.request()); return a ? r.fulfill(a) : r.abort(); });
    await p.goto(base);
    await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; });
    p.show = async () => { await p.evaluate(() => SkyUI.show('sectionReti')); await p.waitForFunction(() => cellsPanel && document.querySelector('#cMenu [data-act]')); await p.waitForTimeout(700); };
    p.view = async v => { await p.click(`#cMenu [data-v="${v}"]`); await p.waitForTimeout(350); };
    p.text = s => p.evaluate(q => document.querySelector(q).innerText, s);
    p.act = (a, more) => p.click(`#cellsRoot [data-act="${a}"]${more || ''} >> visible=true`);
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
    await p.act('start'); await p.waitForFunction(() => /Rilevamento in corso/.test(document.querySelector('#cRec').innerText));
    const a = (await p.calls('start'))[0]; assert.strictEqual(a.background, true); assert.deepStrictEqual(a.settings, { everyS: 15, minM: 25, minBattery: 15, maxHours: 12, slowStill: true, alert: true, keepAwake: true });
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
    await settled(p); assert.ok(await p.isVisible('#cMapInfo [data-act="hexgen"]')); await p.act('hexgen', '[data-v="5"]'); await p.waitForTimeout(200);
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
    for (const [a, re] of [['exp-kml', /<kml[\s\S]*Antenna 123456/], ['exp-geo', /"FeatureCollection"/], ['exp-csv', /\n.*31604/]]) { const k = (await p.calls('shareExport')).length; await p.act(a); await p.waitForFunction(x => __phone.calls.filter(c => c[0] === 'shareExport').length > x, k); assert.match(await p.evaluate(() => __phone.export), re); }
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
    await p.evaluate(() => SkyUI.show('sectionTracking')); await p.waitForFunction(() => /percors/i.test(document.querySelector('#trkArchive').innerText)); await p.click('#trkArchive [data-a="open"]'); await p.waitForFunction(() => /Colora per segnale/.test(document.querySelector('#trkMap').innerText));
    await p.click('#trkMap button:has-text("Colora per segnale")'); await p.waitForFunction(() => /debole[\s\S]*forte/.test(document.querySelector('#trkMap').innerText)); const n = await p.evaluate(() => new Set([...document.querySelectorAll('#trkMap path')].map(x => x.getAttribute('stroke'))).size); assert.ok(n >= 4, 'colori: ' + n);
    if (process.env.SHOTS) await (await p.$('#trkMapBox')).screenshot({ path: path.join(process.env.SHOTS, 'percorso.png') });
    await p.click('#trkArchive [data-a="gpx"]'); await p.waitForFunction(() => __phone.calls.some(c => c[0] === 'exportGpx')); const g = (await p.calls('exportGpx'))[0].gpx; assert.match(g, /<sg:net>LTE\+<\/sg:net><sg:dbm>-\d+/); assert.match(g, /<sg:net>nessuna</);
});
T('pannello chiuso, altra scheda o schermo spento: letture ferme', { view: 'misura' }, async p => {
    assert.ok(await p.evaluate(() => __phone.live !== null)); await p.evaluate(() => SkyUI.show('sectionTracking')); await p.waitForTimeout(150); assert.ok(await p.evaluate(() => __phone.live === null)); await p.evaluate(() => SkyUI.show('sectionReti')); await p.waitForTimeout(400); assert.ok(await p.evaluate(() => __phone.live !== null));
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(150); assert.ok(await p.evaluate(() => __phone.live === null));
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(400); assert.ok(await p.evaluate(() => __phone.live !== null));
});
for (const both of [false, true]) T(`«Cancella tutti i dati»: antenne ${both ? 'cancellate' : 'conservate'} secondo la risposta`, { view: 'mappa', cfg: { ocid: 'k' } }, async p => {
    await settled(p); await p.waitForTimeout(300); p.answers.push(true, both); await Promise.all([p.waitForEvent('load', { timeout: 20000 }), p.evaluate(() => { wipeAllAppData(); })]).catch(() => {}); await p.waitForTimeout(500);
    assert.match(p.dialogs[1], /Cancellare anche le antenne/); const r = await p.evaluate(async () => ({ ls: !!localStorage.getItem('sg-cells-v1') && JSON.parse(localStorage.getItem('sg-cells-v1')).ocid === 'k', db: (await indexedDB.databases()).some(d => d.name === 'skyguardian-cells') }));
    if (both) assert.ok(!r.db); else { assert.ok(r.db); await p.evaluate(() => { const c = document.getElementById('controlPanel'); if (c) c.open = false; }); await p.show(); await p.view('mappa'); assert.match(await p.text('#cSitesSide'), /3/); }
});
for (const [name, w, raw] of [['telefono stretto', 320, {}], ['testo molto grande', 390, { 'sg-display-v1': '{"size":"xl"}' }], ['computer', 1280, {}]]) T(`niente fuori dallo schermo: ${name}`, { view: 'misura', w, raw, phone: { current: 60, nr: true } }, async p => {
    await settled(p); await p.evaluate(() => document.querySelectorAll('#cellsRoot details').forEach(d => { d.open = true; }));
    for (const v of ['misura', 'celle', 'mappa', 'grafici', 'vel', 'stat', 'crono', 'tel']) { await p.view(v); const bad = await p.evaluate(() => [...document.querySelectorAll('#cellsRoot *')].filter(e => e.offsetParent && !e.closest('.leaflet-container') && (e.getBoundingClientRect().right > innerWidth + 1 || (e.matches('button, .truncate') && e.scrollWidth > e.clientWidth + 1))).map(e => e.outerHTML.slice(0, 110))); assert.deepStrictEqual(bad.slice(0, 3), [], v); }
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
