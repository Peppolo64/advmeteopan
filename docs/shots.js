/*
 * Schermate del README (docs/img/*.webp). Prima: cd android-app && npm run build. Poi: node docs/shots.js [nome…]
 * Serve Playwright con Chromium. Meteo, orbite e percorso GPS sono dati di esempio; quote del terreno, cielo e calcoli sono veri.
 */
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), { execFile } = require('child_process');
const WWW = path.join(__dirname, '..', 'android-app', 'www'), OUT = path.join(__dirname, 'img');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2' };
const PLACE = { name: 'Piano Battaglia', lat: 37.875479, lon: 14.027481 }, START = new Date('2027-07-03T19:30:00Z'), HOUR = 3600000;
const CORS = { 'access-control-allow-origin': '*' };
const only = process.argv.slice(2), shots = [];
const curl = url => new Promise(ok => execFile('curl', ['-sSf', '--max-time', '25', url], { encoding: 'buffer', maxBuffer: 3e7 }, (e, out) => ok(e ? null : out)));

// ---------------------------------------------------------------- dati di esempio
function weather(url) {
    const q = new URL(url).searchParams, unix = q.get('timeformat') === 'unixtime', day0 = Math.floor(START / 86400000) * 86400000 - 86400000, n = 24 * 17;
    const fmt = t => (unix ? (t - 2 * HOUR) / 1000 : new Date(t).toISOString().slice(0, 16)), wave = (h, a, b, peak) => a + b * Math.cos((h - peak) / 12 * Math.PI);
    const LEV = { 1000: 110, 975: 330, 950: 560, 925: 790, 900: 1020, 850: 1500, 800: 2010, 700: 3110, 600: 4350, 500: 5790, 400: 7450, 300: 9500, 250: 10740, 200: 12200 };
    const val = (v, i) => {
        const h = i % 24, d = Math.floor(i / 24), wet = d === 3 && h > 12 && h < 19, m = v.match(/^(cloud_cover|geopotential_height)_(\d+)hPa/);
        const up = v.match(/^(temperature|relative_humidity|wind_speed|wind_direction)_(\d+)hPa/);
        if (up) { const z = LEV[up[2]]; return { temperature: +(20 - 0.0065 * z).toFixed(1), relative_humidity: Math.max(15, Math.round(65 - z / 250)), wind_speed: Math.round(12 + z / 150 + wave(h, 0, 6, 3)), wind_direction: 290 }[up[1]]; }
        if (m) return m[1] === 'geopotential_height' ? LEV[m[2]] : ({ 850: h < 9 ? 55 : 20, 800: h < 9 ? 35 : 10, 300: 30, 250: 20 }[m[2]] || 0);
        if (/^cloud_cover_low/.test(v)) return h > 11 && h < 18 ? 35 : 6; if (/^cloud_cover_mid/.test(v)) return wet ? 80 : 4; if (/^cloud_cover_high/.test(v)) return h > 20 ? 14 : 25;
        if (/^cloud_cover/.test(v)) return (h > 11 && h < 18 ? 42 : 12) + (/gfs/.test(v) ? 6 : /icon/.test(v) ? -4 : 0);
        if (/^temperature_2m/.test(v)) return +wave(h, 17.5, 5.6, 14).toFixed(1); if (/^apparent/.test(v)) return +wave(h, 17, 6.4, 14).toFixed(1); if (/^dew/.test(v)) return 8;
        if (/humidity/.test(v)) return Math.round(wave(h, 58, -18, 14)); if (/^surface_pressure/.test(v)) return 837; if (/^pressure_msl/.test(v)) return 1016.4; if (/code/.test(v)) return wet ? 80 : h > 11 && h < 18 ? 2 : h > 5 && h < 12 ? 1 : 0;
        if (/precip/.test(v)) return wet ? 1.2 : 0; if (/gust/.test(v)) return 24; if (/direction/.test(v)) return 315; if (/^wind/.test(v)) return Math.round(wave(h, 11, 5, 15)); if (/visib/.test(v)) return 38000; if (/freez/.test(v)) return 4300;
        return 0;
    };
    const daily = v => (/weathercode|weather_code/.test(v) ? 1 : /apparent.*max/.test(v) ? 24.1 : /apparent.*min/.test(v) ? 10.2 : /max/.test(v) && /temp/.test(v) ? 23.1 : /temp/.test(v) ? 11.9 : /gust/.test(v) ? 31 : /direction/.test(v) ? 315 : /windspeed|wind_speed/.test(v) ? 16 : /prob/.test(v) ? 5 : /uv/.test(v) ? 8.6 : 0);
    const one = () => {
        const out = { elevation: 1605, utc_offset_seconds: 7200, hourly_units: {}, latitude: PLACE.lat, longitude: PLACE.lon }, models = q.get('models') ? q.get('models').split(',') : [''];
        if (q.get('hourly')) { out.hourly = { time: Array.from({ length: n }, (_, i) => fmt(day0 + i * HOUR)) }; q.get('hourly').split(',').forEach(v => models.forEach(m => { const k = m && models.length > 1 ? `${v}_${m}` : v; out.hourly[k] = out.hourly.time.map((_, i) => val(k, i)); })); }
        if (q.get('daily')) { out.daily = { time: Array.from({ length: 17 }, (_, i) => new Date(day0 + i * 86400000).toISOString().slice(0, 10)) }; q.get('daily').split(',').forEach(v => { out.daily[v] = out.daily.time.map(() => daily(v)); }); }
        if (q.get('current')) { out.current = { time: Math.round(START / 1000) }; q.get('current').split(',').forEach(v => { out.current[v] = val(v, 43); }); }
        return out;
    };
    const k = (q.get('latitude') || '').split(',').length;
    return k > 1 ? Array.from({ length: k }, one) : one();
}
const seeing = () => ({ product: 'astro', init: '2027070312', dataseries: Array.from({ length: 24 }, (_, i) => ({ timepoint: 3 * (i + 1), cloudcover: 2, seeing: 3, transparency: 2, lifted_index: 2, rh2m: 5, wind10m: { direction: 'NW', speed: 2 }, temp2m: 14, prec_type: 'none' })) });
const TLE = 'ISS (ZARYA)\n1 25544U 98067A   27184.50000000  .00016717  00000-0  10270-3 0  9005\n2 25544  51.6400 230.0000 0005000  90.0000 270.0000 15.50000000400000\n';
/** Una camminata finta: posizioni ogni secondo intorno a Piano Battaglia */
function walker(place) {
    let s = 0; const watchers = {}; let id = 0;
    const pos = () => { const a = s / 900, spd = 1.25 + 0.35 * Math.sin(s / 50); return { timestamp: Date.now(), coords: { latitude: place.lat + 0.0062 * Math.sin(a) + 0.0014 * Math.sin(a * 3.1), longitude: place.lon + 0.0088 * (1 - Math.cos(a)) + 0.0011 * Math.sin(a * 4.3), accuracy: 4 + Math.sin(s / 40), altitude: 1605 + 42 + 190 * Math.sin(a / 1.6) ** 2, altitudeAccuracy: 6, speed: spd, heading: 40 } }; };
    setInterval(() => { s += 1; Object.values(watchers).forEach(f => f(pos())); }, 1000);
    const geo = { getCurrentPosition: ok => setTimeout(() => ok(pos()), 200), watchPosition: ok => { watchers[++id] = ok; setTimeout(() => ok(pos()), 50); return id; }, clearWatch: i => { delete watchers[i]; } };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
}

const shot = (name, fn, o) => { if (!only.length || only.some(x => name.startsWith(x))) shots.push([name, fn, o || {}]); };
const show = (p, id, wait) => p.evaluate(i => { SkyUI.show(i); scrollTo(0, 0); }, id).then(() => p.waitForTimeout(wait || 900));
const top = (p, sel, off) => p.evaluate(([s, o]) => { const e = document.querySelector(s); scrollTo(0, e.getBoundingClientRect().top + scrollY - o); }, [sel, off === undefined ? 70 : off]).then(() => p.waitForTimeout(400));
async function map(p, fs) {
    await show(p, 'sectionStarMap', 300);
    await p.waitForFunction('smView && smView.extra.dso', null, { timeout: 30000 });
    if (fs) { await p.click('[data-fs-target="smStage"]'); await p.waitForTimeout(500); }
}
const look = (p, iso, az, alt, fov, cfg) => p.evaluate(([t, a, h, f, c]) => { Object.entries(c || {}).forEach(([k, v]) => smView.setCfg(k, v)); smView.setTime(t); smView.lookAt(a, h); smView.setFov(f); }, [Date.parse(iso), az, alt, fov, cfg]).then(() => p.waitForTimeout(700));
const NIGHT = '2027-07-03T21:30:00Z';

// ---------------------------------------------------------------- elenco
shot('contesto', async p => { await show(p, 'sectionOpenMeteo', 1500); }, { panel: true });
shot('meteo', async p => { await show(p, 'sectionOpenMeteo', 1500); });
shot('sole', async p => { await show(p, 'sectionSoleLuna'); });
shot('lunario', async p => { await show(p, 'lunarCalendarPanel'); });
shot('effemeridi', async p => { await show(p, 'sectionEffemeridi', 3500); });
shot('nuvole', async p => { await show(p, 'sectionCloudSky', 2500); });
shot('nuvole-cielo', async p => { await show(p, 'sectionCloudSky', 2500); await top(p, '#sgClTitle', 130); });
shot('nuvole-astro', async p => { await show(p, 'sectionCloudSky', 3500); await top(p, '#sgClMore > div:nth-child(3)', 118); });
shot('nuvole-tabella', async p => { await show(p, 'sectionCloudSky', 3500); await top(p, '#sgAstroTable', 118); });
shot('nuvole-legenda', async p => { await show(p, 'sectionCloudSky', 3500); await p.click('#sgAstroTable .sg-astro-legend > summary'); await top(p, '#sgAstroTable details', 118); });
shot('nuvole-legenda-schede', async p => { await show(p, 'sectionCloudSky', 3500); await p.click('#sgAstroTable .sg-astro-legend > summary'); await p.evaluate(() => { document.querySelector('[data-cl-fold="leg-getto"]').open = true; }); await top(p, '[data-cl-fold="leg-getto"]', 118); });
shot('stasera', async p => { await show(p, 'sectionTonight', 5000); });
shot('mappa', async p => { await map(p); await look(p, NIGHT, 180, 32, 75, { bortle: 3 }); });
shot('mappa-estate', async p => { await map(p, true); await look(p, NIGHT, 175, 34, 80, { bortle: 2 }); });
shot('mappa-disegni', async p => { await map(p, true); await look(p, '2027-01-05T21:00:00Z', 170, 40, 62, { art: true }); await p.waitForTimeout(2500); });
shot('mappa-reale', async p => { await map(p, true); await p.evaluate(() => smView.setLocation(45.934, 7.629, 'panel')); await look(p, '2027-07-03T19:40:00Z', 335, 22, 80, { landscape: 'reale' }); await p.waitForTimeout(6000); }, { wide: false });
shot('mappa-scheda', async p => { await map(p, true); await p.evaluate(t => { smView.goTo({ type: 'planet', id: 'sat' }, t); smView.setFov(40); }, Date.parse('2027-10-18T22:00:00Z')); await p.waitForTimeout(700); });
shot('mappa-saturno', async p => { await map(p, true); await p.evaluate(t => { smView.goTo({ type: 'planet', id: 'sat' }, t); smView.setFov(0.03); smView.select(null); }, Date.parse('2027-10-18T22:00:00Z')); await p.waitForTimeout(700); });
shot('mappa-luna', async p => { await map(p, true); await p.evaluate(t => { smView.goTo({ type: 'moon' }, t); smView.setFov(0.8); smView.select(null); }, Date.parse('2027-07-13T20:30:00Z')); await p.waitForTimeout(700); });
shot('mappa-eclissi', async p => { await map(p, true); await p.evaluate(t => { smView.goTo({ type: 'sun' }, t); smView.setFov(1.4); smView.select(null); }, Date.parse('2027-08-02T09:10:00Z')); await p.waitForTimeout(700); });
shot('mappa-tutto', async p => { await map(p, true); await look(p, NIGHT, 180, 60, 178, { proj: 'fish', landscape: 'montagne', asterisms: true }); });
[['tempo'], ['eventi', 3500], ['cielo'], ['oggetti']].forEach(([t, w]) => shot(`pannello-${t}`, async p => { await map(p, true); await look(p, NIGHT, 180, 45, 60); await p.click('#smGear'); await p.click(`[data-tab-id="${t}"]`); await p.waitForTimeout(w || 500); }));
const layers = (p, on) => p.evaluate(l => l.forEach(([id, v]) => smView.setLayer(id, v)), Object.entries(on));
const tap = async (p, x, y) => { await p.mouse.click(x, y); await p.waitForTimeout(150); };
shot('mappa-pulita', async p => { await map(p, true); await look(p, NIGHT, 180, 36, 72, { bortle: 2 }); await p.click('#smUiBtn'); await p.waitForTimeout(400); });
[2, 5, 9].forEach(b => shot(`mappa-bortle${b}`, async p => { await map(p, true); await look(p, NIGHT, 180, 34, 75, { bortle: b }); }));
shot('mappa-avviso', async p => { await map(p, true); await look(p, NIGHT, 180, 45, 60); await layers(p, { atmosphere: false }); await p.click('#smGear'); await p.click('[data-tab-id="cielo"]'); await p.waitForTimeout(500); });
shot('mappa-notte', async p => { await map(p, true); await look(p, NIGHT, 180, 34, 80, { bortle: 3 }); await layers(p, { night: true }); await p.waitForTimeout(500); });
shot('mappa-griglie', async p => { await map(p, true); await layers(p, { azGrid: true, eqGrid: true, ecliptic: true, borders: true, starNames: false, messier: false }); await look(p, NIGHT, 180, 38, 85, { bortle: 4 }); });
shot('mappa-cultura', async p => { await map(p, true); await p.evaluate(() => smView.setCfg('culture', smView.extra.cultures.list.find(c => /Cinese/.test(c.name)).id)); await layers(p, { messier: false }); await look(p, '2027-01-05T21:00:00Z', 170, 45, 70, {}); });
shot('mappa-cerca', async p => { await map(p, true); await look(p, NIGHT, 180, 36, 72); await p.addStyleTag({ content: '#smSearchList { overflow: hidden !important; }' }); await p.fill('#smSearch', 'neb'); await p.waitForTimeout(700);  });
shot('mappa-giove', async p => { await map(p, true); await p.evaluate(t => { smView.goTo({ type: 'planet', id: 'jup' }, t); smView.setFov(0.3); smView.select(null); }, Date.parse('2027-02-20T22:00:00Z')); await p.waitForTimeout(700); });
shot('mappa-misura', async p => { await map(p, true); await look(p, '2027-01-05T21:00:00Z', 170, 40, 62); await p.evaluate(() => smView.setMeasure(true)); await tap(p, 118, 352); await tap(p, 205, 440); });
shot('satelliti', async p => { await show(p, 'sectionSatellites', 600); await p.evaluate(() => loadSatelliteGroup('stations')); await p.waitForTimeout(3500);
    // cerca nelle 48 ore la prima finestra di 2 ore con un passaggio
    await p.evaluate(() => { const s = document.getElementById('timeWindowSlider'); document.getElementById('windowDurationSelect').value = '120'; for (let m = 0; m <= +s.max; m += 30) { s.value = m; onTimeWindowChange(); if (/[1-9]\d* satelliti in transito/.test(document.getElementById('sectionSatellites').innerText)) break; } }); await top(p, '#satellitePassesList', 330); });
shot('punta', async p => { await show(p, 'sectionTonight', 5000); await p.locator('[data-point]').first().click(); await p.waitForTimeout(800); });
shot('tema-chiaro', async p => { await p.evaluate(() => SkyTheme.apply(SkyTheme.PRESETS.chiaro.colors)); await show(p, 'sectionOpenMeteo', 1500); });
shot('impostazioni', async p => { await p.evaluate(() => SkyUI.showModule('snapshot')); await p.evaluate(() => { document.querySelector('#sgUnitsCard').open = true; document.querySelector('#sgDisplayCard').open = true; }); await p.waitForTimeout(400); await top(p, '#sgDisplayCard', 112); });
shot('qnh', async p => { await p.evaluate(() => SkyUI.showModule('snapshot')); await p.evaluate(() => { document.querySelector('#sgQnhBox').open = true; }); await p.waitForTimeout(500); await top(p, '#sgQnhBox', 112); }, { app: true });
shot('snapshot-consulta', async p => { await show(p, 'sectionSoleLuna', 600); await p.evaluate(() => { SkyUI.showModule('snapshot'); takeSnapshot(); }); await p.waitForTimeout(6000); await p.evaluate(() => consultSnapshot(SkySnapshot.list()[0].id)); await p.waitForTimeout(2500); await show(p, 'sectionSoleLuna', 800); }, { app: true });
shot('pannello-strumenti', async p => { await map(p, true); await look(p, NIGHT, 180, 45, 60); await p.click('#smGear'); await p.click('[data-tab-id="strumenti"]'); await p.click('[data-plan="bino"]'); await p.waitForTimeout(1200); });
shot('altimetro', async p => { await show(p, 'sectionAltimetro', 1200); await p.click('#altStart'); await p.clock.runFor(33000); await p.waitForTimeout(1500); await top(p, '#sectionAltimetro', 10); });
shot('percorso', async p => { await show(p, 'sectionTracking', 1200); await p.locator('#sectionTracking button', { hasText: /Avvia/ }).first().click(); for (let i = 0; i < 14; i++) await p.clock.runFor(60000); await p.waitForTimeout(800); await top(p, '#trkChart', 420); });
// «Reti mobili»: telefono finto delle prove (codici, operatore e strade inventati)
const NET = { app: true, phone: { past: 170, current: 90, exempt: true } }, net = async (p, view, sel) => { await p.evaluate(v => { localStorage.setItem('sg-cells-v1', JSON.stringify({ view: v, bg: true })); SkyUI.show('sectionReti'); }, view); await p.waitForTimeout(9500); await p.evaluate(() => scrollTo(0, 0)); if (sel) await top(p, sel, 112); };
shot('reti-misuratore', p => net(p, 'misura', '#sectionReti'), NET);
shot('reti-grafici', p => net(p, 'grafici', '#gRange'), NET);
// percorso e antenne insieme: pannello di avvio e risultato, con un viaggio simulato di 30 minuti
const BOTH = { app: true, phone: { past: 0, back: 1800000, exempt: true } }, sheet = async p => { await show(p, 'sectionTracking', 1200); await p.click('#trkStart'); await p.waitForSelector('#sgLaunch'); await p.click('#sgLaunch [data-p="on-cells"]'); await p.selectOption('#sgLaunch [data-part="track"] [data-sel]', 'car'); await p.selectOption('#sgLaunch [data-part="cells"] [data-sel]', 'vehicle'); await p.click('#sgLaunch [data-p="bg"]'); await p.waitForTimeout(300); };
shot('registra-insieme', async p => { await sheet(p); await p.click('#sgLaunch [data-p="c-new"]'); await p.fill('#sgLaunch [data-link] [data-name]', 'Giro in moto'); await p.click('#sgLaunch [data-link] [data-p="ok"]'); await p.evaluate(() => { document.activeElement.blur(); document.querySelector('#sgLaunch [data-scroll]').scrollTop = 0; }); await p.waitForTimeout(300); }, BOTH);
shot('copertura', async p => { await sheet(p); await p.click('#sgLaunch [data-p="start"]'); await p.waitForFunction(() => !document.querySelector('#sgLaunch')); await p.evaluate(() => __phone.ride(1795, [[0.45, 'LTE_CA', 4], [0.7, 'NR_NSA', 4], [0.78, '', 0], [1, 'EDGE', 2]])); await p.click('#trkStop'); await p.waitForTimeout(3500); await top(p, '#trkMapBar', 118); }, BOTH);
// copertura stimata: gradiente sulla mappa ed esportazione
const COV = async p => { await p.evaluate(() => { localStorage.setItem('sg-cells-v1', JSON.stringify({ view: 'mappa', bg: true, vMis: false, vEst: true })); SkyUI.show('sectionReti'); }); await p.waitForFunction(() => cellsPanel && cellsPanel.state.field && !cellsPanel.state.store.pendingEstimates(), null, { timeout: 30000 }); await p.waitForTimeout(600); await p.evaluate(() => cellsPanel.map.setView([37.9045, 14.053], 13)); await p.waitForTimeout(1500); await p.waitForFunction(() => !cellsPanel.state.covBusy); };
shot('reti-copertura', async p => { await COV(p); await top(p, '#cCov', 118); }, { app: true, phone: { past: 280, gap: 120, exempt: true } });
shot('reti-esporta', async p => { await COV(p); await p.evaluate(() => { document.querySelector('#cArchBox').open = true; }); await p.waitForTimeout(300); await top(p, '#cArchBox', 118); }, { app: true, phone: { past: 280, gap: 120, exempt: true } });
// guida alla mappa delle antenne: i livelli, la portata e i simboli numerati
const PH = { app: true, phone: { past: 280, gap: 120, current: 60, exempt: true } };
const antennas = async (p, cfg, z, lat, lon) => { await p.evaluate(c => { localStorage.setItem('sg-cells-v1', JSON.stringify(Object.assign({ view: 'mappa', bg: true }, c))); SkyUI.show('sectionReti'); }, cfg); await p.waitForFunction(() => cellsPanel && cellsPanel.map && cellsPanel.state.store.sites().length > 2 && !cellsPanel.state.store.pendingEstimates(), null, { timeout: 30000 }); await p.waitForTimeout(600); await p.evaluate(([a, b, c]) => { cellsPanel.state.autofit = false; cellsPanel.state.dragged = Date.now() + 1e9; cellsPanel.map.setView([a, b], c, { animate: false }); }, [lat, lon, z]); await p.waitForTimeout(1500); await p.waitForFunction(() => !cellsPanel.state.covBusy && !cellsPanel.state.reachBusy); };
/** Numeri sopra la mappa: [numero, lat, lon, spostamento x, spostamento y] */
const badges = (p, l) => p.evaluate(x => { const m = cellsPanel.map, box = document.querySelector('#cMap'); x.forEach(([n, a, o, dx, dy]) => { const q = m.latLngToContainerPoint([a, o]), e = document.createElement('div'); e.textContent = n; e.style.cssText = `position:absolute;z-index:9999;left:${q.x + dx - 13}px;top:${q.y + dy - 13}px;width:26px;height:26px;border-radius:50%;background:#111827;color:#fff;border:2px solid #fff;font:700 15px/22px Inter,system-ui;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.6)`; box.appendChild(e); }); }, l);
const LAY = { vSites: false, vMis: false, vEst: false, vReach: false };
[['antenne', { vSites: true }], ['misure', { vMis: true, mHex: true }], ['stima', { vEst: true }], ['portata', { vReach: true }]].forEach(([n, c]) => shot(`reti-livello-${n}`, async p => { await antennas(p, Object.assign({}, LAY, c), 13, 37.9045, 14.053); await top(p, '#cMapBox', 112); }, PH));
const only1 = Object.assign({}, LAY, { vSites: true, vReach: true });
[['usa', {}], ['sente', { reachMode: 'hear' }], ['settori', { reachSplit: true }], ['tutte', { reachAll: true }]].forEach(([n, c]) => shot(`reti-portata-${n}`, async p => { await antennas(p, Object.assign({}, only1, c), 12, 37.904, 14.045); await top(p, '#cMapBox', 112); }, PH));
shot('reti-livelli', async p => { await antennas(p, { vMis: true, vEst: false, vReach: true }, 13, 37.9045, 14.053); await top(p, '#cCov', 112); }, PH);
shot('reti-schermo', async p => { await antennas(p, { vMis: true, vEst: true, vReach: true }, 13, 37.9045, 14.053); await p.click('#cMapBox button[title="Schermo intero"]'); await p.waitForTimeout(1500); }, PH);
shot('reti-legenda', async p => { await antennas(p, {}, 13, 37.9045, 14.053); await p.click('#cMapBox button[title="Schermo intero"]'); await p.waitForTimeout(500); await p.click('#cMapBox button[title="Legenda dei simboli"]'); await p.waitForTimeout(500); }, PH);
const OLD = { app: true, phone: { past: 280, gap: 120, exempt: true } };
shot('reti-simboli', async p => {
    await antennas(p, {}, 13, 37.9055, 14.056); await top(p, '#cMapBox', 112);
    await badges(p, await p.evaluate(() => { const S = cellsPanel.state, l = S.store.sites(), by = id => l.find(s => String(s.id) === id), a = by('123456'), b = by('123470'), P = S.covSrc.paths[0], pt = P.path.filter(q => q[1] !== null), v = cellsPanel.map.getBounds().pad(-0.08), me = S.pos, e = (P.events || []).find(k => k.kind === 'lost');
        const q = pt.filter(k => v.contains([k[1], k[2]])).sort((x, y) => Math.min(...l.map(z => SkyCells.distanceM(z, { lat: y[1], lon: y[2] }))) - Math.min(...l.map(z => SkyCells.distanceM(z, { lat: x[1], lon: x[2] }))))[0];
        return [[1, a.lat, a.lon, 0, -30], [2, b.lat, b.lon, 0, -30], [3, q[1], q[2], 0, -24], e && [4, e.lat, e.lon, 0, 28], me && [5, me.lat, me.lon, -6, 26], me && [6, (me.lat + a.lat) / 2, (me.lon + a.lon) / 2, 24, 0]].filter(Boolean); }));
}, OLD);
shot('reti-conferma', async p => {
    await antennas(p, {}, 16, 37.8848, 14.017);
    await p.evaluate(() => { const S = cellsPanel.state, a = S.store.sites().find(s => String(s.id) === '123502'), m = (x, y) => ({ lat: a.lat + y / 111320, lon: a.lon + x / 87850 }); Object.assign(a.est, { alt: m(160, 190), odd: 1, oddAt: [[...Object.values(m(95, -110)), -127, a.cells[0].k]] }); S.sel = a.k; S.masts = [Object.assign({ kind: 'torre', name: '' }, m(75, 40))]; S.mast = S.masts[0]; S.online[a.k] = { ocid: Object.assign({ name: 'OpenCelliD', src: 'ocid', r: 120, samples: 41 }, m(-60, -230)) }; S.best = m(-130, 290); cellsPanel.map.panBy([0, 1], { animate: false }); });
    await p.waitForTimeout(900); await top(p, '#cMapBox', 112);
    await badges(p, await p.evaluate(() => { const S = cellsPanel.state, a = S.store.sites().find(s => String(s.id) === '123502'), o = S.online[a.k].ocid; const q = a.est.alt, x = a.est.oddAt[0]; return [[7, a.lat, a.lon, -44, -18], [8, S.mast.lat, S.mast.lon, 32, 0], [9, o.lat, o.lon, 34, 0], [10, S.best.lat, S.best.lon, 34, 0], [11, q.lat, q.lon, 32, 0], [12, x[0], x[1], 30, 0]]; }));
}, OLD);
const page = (name, view, sel, prep) => shot(name, async p => { await p.evaluate(v => { localStorage.setItem('sg-cells-v1', JSON.stringify({ view: v, bg: true })); SkyUI.show('sectionReti'); }, view); await p.waitForTimeout(9500); if (prep) { await p.evaluate(prep); await p.waitForTimeout(500); } await p.evaluate(() => scrollTo(0, 0)); await top(p, sel, 112); }, { app: true, phone: { past: 170, current: 90, exempt: true, nr: true } });
const why = (name, view, sel, more) => shot(name, async p => { await p.evaluate(v => { localStorage.setItem('sg-cells-v1', JSON.stringify({ view: v, bg: true })); SkyUI.show('sectionReti'); }, view); await p.waitForTimeout(9500); await p.locator(sel).locator('visible=true').first().click(more); await p.waitForTimeout(500); }, NET);
why('reti-spiegazione', 'misura', '#mGauge svg', { button: 'right' }); why('reti-spiegazioni-elenco', 'celle', '#cMain [data-act="info"]'); why('reti-spiegazione-banda', 'misura', '#mTiles [data-i^="band|"]', { button: 'right' });
page('reti-celle', 'celle', '#v_celle'); page('reti-velocita', 'vel', '#v_vel'); page('reti-statistiche', 'stat', '#v_stat'); page('reti-cronologia', 'crono', '#v_crono'); page('reti-telefono', 'tel', '#v_tel');
page('reti-rilevamento', 'mappa', '#cRec'); page('reti-scelta', 'mappa', '#cSel'); page('reti-profilo', 'mappa', '#cSetBox', () => { document.querySelector('#cSetBox').open = true; }); page('reti-fonti', 'mappa', '#cNetBox', () => { document.querySelector('#cNetBox').open = true; });
shot('snapshot', async p => { await show(p, 'sectionSoleLuna', 600); await map(p); await p.evaluate(() => { SkyUI.showModule('snapshot'); takeSnapshot(); }); await p.waitForTimeout(6000); await p.evaluate(() => scrollTo(0, 0)); }, { app: true });
shot('temi', async p => { await p.evaluate(() => SkyUI.showModule('snapshot')); await p.evaluate(() => { document.querySelector('[data-fold="themes"]').open = true; const d = document.querySelector('[data-fold="th-presets"]'); if (d) d.open = true; }); await p.waitForTimeout(400); await top(p, '[data-fold="themes"]', 112); });
shot('logo', async p => { await p.evaluate(() => SkyUI.showModule('snapshot')); await p.evaluate(() => { document.querySelector('[data-fold="logo"]').open = true; }); await p.waitForTimeout(400); await top(p, '[data-fold="logo"]', 112); });
shot('voci', async p => { await p.evaluate(() => SkyUI.showModule('snapshot')); await p.evaluate(() => { document.querySelector('[data-fold="nav"]').open = true; }); await p.waitForTimeout(400); await top(p, '[data-fold="nav"]', 112); });
shot('desktop-meteo', async p => { await show(p, 'sectionOpenMeteo', 1500); }, { wide: true });
shot('desktop-mappa', async p => { await map(p, true); await look(p, NIGHT, 180, 36, 72, { bortle: 2, landscape: 'montagne' }); }, { wide: true });

// ---------------------------------------------------------------- esecuzione
(async () => {
    const server = http.createServer((q, r) => {
        const f = path.join(WWW, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
        fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream' }); r.end(e ? '' : d); });
    }).listen(0);
    const base = `http://127.0.0.1:${server.address().port}/`, cache = {};
    const browser = await chromium.launch({ args: ['--lang=it-IT', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
    fs.mkdirSync(OUT, { recursive: true });
    async function run([name, fn, o]) {
        const ctx = await browser.newContext({ viewport: o.wide ? { width: 1280, height: 760 } : { width: 390, height: 844 }, deviceScaleFactor: o.wide ? 1.5 : 2, locale: 'it-IT', timezoneId: 'Europe/Rome' }), p = await ctx.newPage(), errors = [];
        p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
        try {
            await p.clock.install({ time: START });
            await p.addInitScript(([pl, panel]) => { try { if (self === top && !localStorage.getItem('sg-places-v1')) { localStorage.setItem('sg-places-v1', JSON.stringify([pl])); localStorage.setItem('sg-nav-v1', JSON.stringify({ panel })); } } catch (e) { /* pagine vuote */ } }, [PLACE, !!o.panel || !!o.wide]);
            await p.addInitScript(walker, PLACE);
            if (o.phone) await p.addInitScript(require('../android-app/scripts/e2e/phone.js'), o.phone);
            // gli snapshot si vedono solo nell'app Android: qui se ne simula la presenza
            if (o.app && !o.phone) await p.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {}, registerPlugin: () => ({}) }; });
            await p.route(u => /^https?:/.test(u.href) && !u.href.startsWith(base), async r => {
                const u = r.request().url(), json = d => r.fulfill({ contentType: 'application/json', headers: CORS, body: JSON.stringify(d) });
                if (/air-quality-api/.test(u)) { const time = Array.from({ length: 24 * 7 }, (_, i) => (Math.floor(START / 86400000) * 86400000 - 86400000 + i * HOUR - 2 * HOUR) / 1000); return json({ utc_offset_seconds: 7200, hourly: { time, aerosol_optical_depth: time.map(() => 0.11), dust: time.map(() => 6), pm2_5: time.map(() => 8) } }); }
                if (/open-meteo\.com.*forecast/.test(u)) return json(weather(u));
                if (/open-meteo\.com.*elevation/.test(u)) return json({ elevation: Array((new URL(u).searchParams.get('latitude') || '').split(',').length).fill(1604) });
                if (/tile\.openstreetmap/.test(u) && o.phone) return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eef0e6"/><path d="M0 128H256M128 0V256" stroke="#e0e3d6"/></svg>' });
                if (/7timer/.test(u)) return json(seeing());
                if (/celestrak/.test(u)) return r.fulfill({ body: TLE, headers: CORS });
                if (/terrarium|ssystem_minor/.test(u)) { const b = await (cache[u] = cache[u] || curl(u)); if (b) return r.fulfill({ body: b, contentType: /png/.test(u) ? 'image/png' : 'text/plain', headers: CORS }); }
                return r.abort();
            });
            await p.goto(base); await p.waitForTimeout(1200);
            await fn(p);
            const png = await p.screenshot();
            const w = await ctx.newPage();
            const webp = await w.evaluate(async b64 => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/webp', 0.86).split(',')[1]; }, png.toString('base64'));
            fs.writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(webp, 'base64'));
            console.log(name, Math.round(webp.length * 0.75 / 1024), 'KB', errors.length ? 'ERRORI: ' + errors.join(' / ') : '');
        } catch (e) { console.log(name, 'NON RIUSCITA:', e.message.split('\n')[0]); process.exitCode = 1; }
        await ctx.close();
    }
    const queue = shots.slice();
    await Promise.all([1, 2, 3].map(async () => { while (queue.length) await run(queue.shift()); }));
    await browser.close(); server.close();
})();
