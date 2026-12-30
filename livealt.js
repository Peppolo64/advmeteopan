/*
 * SkyGuardian - Altitudine e velocità verticale istantanee (riquadro del pannello GPS Tracking).
 * Stessi metodi del pannello Posizione e Altitudine (SkyAltimeter.calc): quota GPS, barometro tarato sul QNH
 * del METAR più vicino e del modello Open-Meteo (offline: mappa QNH degli snapshot), quota del terreno (DEM);
 * media pesata con pesi e accordo. In volo (rilevato o scelto) barometro e terreno sono esclusi.
 * Scelte: fonte e intervallo della velocità verticale, unità (m/h, ft/min; quota m, ft), frequenza 1/2/3 Hz.
 *
 * - SkyLiveAlt.calc: funzioni pure (scripts/test-livealt.js)
 * - SkyLiveAlt.create(opts): riquadro
 */
(function (root) {
    'use strict';

    const FT_MIN_PER_MS = 196.850394;   // 1 m/s = 196,85 ft/min
    const M_TO_FT = 3.280839895;
    const WINDOWS = [[5000, '5 s'], [10000, '10 s'], [30000, '30 s'], [60000, '1 min'], [300000, '5 min'], [600000, '10 min'], [900000, '15 min'], [1800000, '30 min'], [3600000, '1 h']];
    const SOURCES = { baro: 'barometro', combined: 'quota complessiva', gps: 'GPS' };
    const DEFAULTS = { src: 'baro', win: 5000, unit: 'mh', altUnit: 'm', hz: 1, flight: 'auto' };
    const PRESETS = {
        trekking: { label: '🥾 Trekking', src: 'combined', win: 600000, unit: 'mh', altUnit: 'm', flight: 'auto' },
        climb: { label: '🧗 Arrampicata', src: 'baro', win: 1800000, unit: 'mh', altUnit: 'm', flight: 'auto' },
        plane: { label: '✈️ Aereo', src: 'gps', win: 10000, unit: 'ftmin', altUnit: 'ft', flight: 'on' },
    };
    // volo: oltre 200 km/h, o più di 300 m sopra il terreno a più di 50 km/h; finisce 60 s dopo l'ultima condizione
    const FLIGHT = { speed: 200 / 3.6, agl: 300, aglSpeed: 50 / 3.6, holdMs: 60000 };

    function normalize(s) {
        const o = Object.assign({}, DEFAULTS, s || {});
        if (!SOURCES[o.src]) o.src = DEFAULTS.src;
        if (!WINDOWS.some(([ms]) => ms === +o.win)) o.win = DEFAULTS.win; else o.win = +o.win;
        if (!['mh', 'ftmin'].includes(o.unit)) o.unit = 'mh';
        if (!['m', 'ft'].includes(o.altUnit)) o.altUnit = 'm';
        o.hz = [1, 2, 3].includes(+o.hz) ? +o.hz : 1;
        if (!['auto', 'on'].includes(o.flight)) o.flight = 'auto';
        return o;
    }
    const winLabel = ms => (WINDOWS.find(([x]) => x === ms) || [0, ms / 1000 + ' s'])[1];

    /** Pendenza (m/s) della retta ai minimi quadrati sui punti {t, h} degli ultimi windowMs; NaN se pochi dati */
    function slope(series, now, windowMs) {
        const r = slopeInfo(series, now, windowMs);
        return r.v;
    }
    function slopeInfo(series, now, windowMs) {
        const pts = series.filter(p => p.t >= now - windowMs && p.t <= now + 1000 && Number.isFinite(p.h));
        if (pts.length < 3) return { v: NaN, span: 0 };
        const span = pts[pts.length - 1].t - pts[0].t;
        if (span < Math.min(2000, windowMs * 0.4)) return { v: NaN, span };
        const t0 = pts[0].t;
        let st = 0, sh = 0, stt = 0, sth = 0;
        pts.forEach(p => { const t = (p.t - t0) / 1000; st += t; sh += p.h; stt += t * t; sth += t * p.h; });
        const n = pts.length, den = n * stt - st * st;
        return { v: den > 0 ? (n * sth - st * sh) / den : NaN, span };
    }

    /** Condizione di volo istantanea (velocità m/s, quota sopra il terreno m o NaN) */
    function flightNow(speed, agl) {
        return (Number.isFinite(speed) && speed > FLIGHT.speed) || (Number.isFinite(agl) && agl > FLIGHT.agl && Number.isFinite(speed) && speed > FLIGHT.aglSpeed);
    }

    /**
     * Stima istantanea con le funzioni del pannello Altitudine. In volo (flight) barometro e terreno non entrano
     * nella media: la cabina è pressurizzata e il terreno è lontano.
     */
    function instant(A, input) {
        const { fixes, pressures, sources, dem, geoidN, geoidSig, flight } = input;
        const gps = fixes.length ? A.gpsAltitude(fixes, geoidN, geoidSig) : null;
        const pres = pressures.length ? A.averagePressure(pressures) : null;
        const baroList = pres ? (sources || []).map(s => Object.assign(A.baroEstimate(pres, s, 1.0), { src: s })) : [];
        const baro = A.combineBaro(baroList);
        const last = fixes[fixes.length - 1];
        let demEst = null;
        if (dem && Number.isFinite(dem.h) && last) demEst = { id: 'dem', h: dem.h, sigma: Math.hypot(5, (dem.slope || 0) * (last.hAcc || 10)) };
        const used = [];
        if (gps) used.push({ id: 'gps', h: gps.h, sigma: gps.sigma });
        if (baro && !flight) used.push({ id: 'baro', h: baro.h, sigma: baro.sigma });
        if (demEst && !flight) used.push(demEst);
        const final = A.combine(used);
        const w = id => { const x = final && final.weights.find(v => v.id === id); return x ? x.w : 0; };
        let qnhGps = null;
        if (pres && gps && !flight) qnhGps = { qnh: A.qnhFrom(pres.p, gps.h), sigma: Math.hypot(gps.sigma / A.metersPerHpa(pres.p, 1013.25), 1.0) };
        const cabin = pres ? A.isaAltitude(pres.p, 1013.25) : NaN;   // in volo: «quota» della cabina
        return { gps, pres, baroList, baro, dem: demEst, final, qnhGps, cabin, flight: !!flight, weights: { gps: w('gps'), baro: w('baro'), dem: w('dem') } };
    }

    /** Formattazioni con le unità scelte */
    function fmtVs(ms, unit) {
        if (!Number.isFinite(ms)) return { main: '—', alt: '', unit: unit === 'ftmin' ? 'ft/min' : 'm/h' };
        const mh = ms * 3600, fm = ms * FT_MIN_PER_MS;
        const n = (x, d) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toLocaleString('it-IT', { maximumFractionDigits: d, minimumFractionDigits: d });
        return unit === 'ftmin'
            ? { main: n(Math.round(fm), 0), alt: `${n(Math.round(mh), 0)} m/h`, unit: 'ft/min' }
            : { main: n(Math.round(mh), 0), alt: `${n(fm, 1)} ft/min`, unit: 'm/h' };
    }

    // ---------------------------------------------------------------- accelerazione dal GPS (come LiveCalc.java)
    const ACC_WIN_MS = 3000, ACC_VERT_WIN_MS = 5000, G0 = 9.80665;
    function fitSlope(t, y, now, win) {
        let st = 0, sy = 0, stt = 0, sty = 0, n = 0; const t0 = now - win;
        for (let i = 0; i < t.length; i++) {
            if (t[i] < now - win || t[i] > now + 1000 || !Number.isFinite(y[i])) continue;
            const x = (t[i] - t0) / 1000; st += x; sy += y[i]; stt += x * x; sty += x * y[i]; n++;
        }
        const den = n * stt - st * st;
        return n >= 3 && den > 1e-9 ? (n * sty - st * sy) / den : NaN;
    }
    const det3 = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    function fitCurvature(t, y, now, win) {
        let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, b0 = 0, b1 = 0, b2 = 0, n = 0; const t0 = now - win / 2;
        for (let i = 0; i < t.length; i++) {
            if (t[i] < now - win || t[i] > now + 1000 || !Number.isFinite(y[i])) continue;
            const x = (t[i] - t0) / 1000, x2 = x * x;
            s0 += 1; s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; b0 += y[i]; b1 += x * y[i]; b2 += x2 * y[i]; n++;
        }
        if (n < 4) return NaN;
        const d = det3([[s0, s1, s2], [s1, s2, s3], [s2, s3, s4]]);
        if (Math.abs(d) < 1e-9) return NaN;
        return 2 * det3([[s0, s1, b0], [s1, s2, b1], [s2, s3, b2]]) / d;
    }
    /** Accelerazione dal GPS (m/s²): [longitudinale 3 s, laterale 3 s (+ a destra), verticale 5 s, totale] */
    function accelGps(t, speed, course, h, now) {
        const lon = fitSlope(t, speed, now, ACC_WIN_MS);
        const c = []; let prev = NaN, off = 0;
        course.forEach(x => {
            if (!Number.isFinite(x)) { c.push(NaN); return; }
            if (Number.isFinite(prev)) { const d = x - prev; if (d > 180) off -= 360; else if (d < -180) off += 360; }
            prev = x; c.push((x + off) * Math.PI / 180);
        });
        const rate = fitSlope(t, c, now, ACC_WIN_MS);
        let vs = 0, vn = 0;
        t.forEach((x, i) => { if (x >= now - ACC_WIN_MS && x <= now + 1000 && Number.isFinite(speed[i])) { vs += speed[i]; vn++; } });
        let lat = vn > 0 && Number.isFinite(rate) ? (vs / vn) * rate : NaN;
        if (vn > 0 && vs / vn < 2) lat = 0;
        const ver = fitCurvature(t, h, now, ACC_VERT_WIN_MS);
        const q = x => Number.isFinite(x) ? x * x : 0;
        return [lon, lat, ver, Number.isFinite(lon) ? Math.sqrt(q(lon) + q(lat) + q(ver)) : NaN];
    }

    const calc = { accelGps, fitSlope, fitCurvature, G0, slope, slopeInfo, instant, flightNow, fmtVs, normalize, WINDOWS, SOURCES, PRESETS, DEFAULTS, FLIGHT, FT_MIN_PER_MS, M_TO_FT, winLabel,
                   VS_WINDOW: { baro: 5000, combined: 5000, gps: 10000 } };

    // =====================================================================
    // RIQUADRO
    // =====================================================================
    function create(opts) {
        const el = opts.elements;
        const plugin = opts.plugin || null;          // plugin nativo Tracker (startBaro/stopBaro, evento «baro»)
        const altPlugin = opts.altPlugin || null;    // plugin Altimeter (METAR senza blocchi CORS)
        const A = () => root.SkyAltimeter && root.SkyAltimeter.calc;
        const AL = () => root.SkyAltimeter;
        const KEY = 'skyguardian.live.v2';
        let cfg;
        try { cfg = normalize(JSON.parse(localStorage.getItem(KEY) || 'null') || { src: localStorage.getItem('skyguardian.live.vs') || undefined, hz: localStorage.getItem('skyguardian.live.hz') || undefined }); }
        catch (e) { cfg = normalize(); }
        if (root.SkyUnits && root.SkyUnits.cfg().length === 'ft' && !localStorage.getItem(KEY)) Object.assign(cfg, { unit: 'ftmin', altUnit: 'ft' });
        const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* ignora */ } };
        const state = {
            on: false, fixes: [], pressures: [], series: { baro: [], gps: [], combined: [] }, timer: null, handle: null, barometer: null,
            sources: null, sourcesAt: 0, sourcesPos: null, sourcesBusy: false, dem: null, demBusy: false, demAt: 0, last: null,
            flightUntil: 0, open: false, acc: null, accHist: [], accHandle: null, accAvail: null,
        };
        const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
        const fmt = (x, d) => Number.isFinite(x) ? Number(x).toLocaleString('it-IT', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }) : '—';
        const altTxt = h => !Number.isFinite(h) ? '—' : cfg.altUnit === 'ft' ? `${fmt(Math.round(h * M_TO_FT))} ft` : `${fmt(Math.round(h))} m`;
        const pmTxt = s => cfg.altUnit === 'ft' ? `± ${fmt(Math.ceil(s * M_TO_FT))} ft` : `± ${A() ? A().roundSigma(s) : Math.ceil(s)} m`;
        const pct = w => `${Math.round(w * 100)}%`;

        // ---------- controlli: riga riassuntiva, tendine, preimpostazioni
        function summary() {
            return `⚙️ ${SOURCES[cfg.src][0].toUpperCase() + SOURCES[cfg.src].slice(1)} · ${winLabel(cfg.win)} · ${cfg.unit === 'ftmin' ? 'ft/min' : 'm/h'} · quota ${cfg.altUnit} · ${cfg.hz} Hz${cfg.flight === 'on' ? ' · ✈️' : ''}`;
        }
        const sel = (k, label, options) => `<label class="block text-left"><span class="block text-[10px] text-slate-400">${label}</span>
            <select data-live="${k}" class="w-full px-1.5 py-1 bg-slate-700 border border-slate-600 rounded text-white text-[12px]">
            ${options.map(([v, t]) => `<option value="${v}" ${String(cfg[k]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
        function renderControls() {
            el.controls.innerHTML = `
                <button type="button" data-live-toggle class="whitespace-nowrap max-w-full overflow-hidden text-ellipsis px-2.5 py-1 rounded-lg border border-slate-600 bg-slate-800 text-[12px] text-slate-200">${summary()}&nbsp;${state.open ? '▴' : '▾'}</button>
                <div class="${state.open ? '' : 'hidden'} mt-2 border border-slate-700 rounded-lg p-2">
                    <div class="grid grid-cols-2 gap-2">
                        ${sel('src', 'Fonte velocità verticale', Object.entries(SOURCES).map(([k, v]) => [k, v[0].toUpperCase() + v.slice(1)]))}
                        ${sel('win', 'Intervallo (media)', WINDOWS.map(([ms, t]) => [ms, t]))}
                        ${sel('unit', 'Unità velocità verticale', [['mh', 'm/h'], ['ftmin', 'ft/min']])}
                        ${sel('altUnit', 'Unità altitudine', [['m', 'metri'], ['ft', 'piedi']])}
                        ${sel('hz', 'Aggiornamento', [[1, '1 Hz'], [2, '2 Hz'], [3, '3 Hz']])}
                        ${sel('flight', 'Volo (aereo)', [['auto', 'automatico'], ['on', 'sempre']])}
                    </div>
                    <div class="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-slate-400">Preimpostazioni:
                        ${Object.entries(PRESETS).map(([k, p]) => `<button type="button" data-live-preset="${k}" class="px-2 py-0.5 rounded-full border border-slate-600 text-slate-200">${p.label}</button>`).join('')}</div>
                </div>`;
        }
        el.controls.addEventListener('click', e => {
            if (e.target.closest('[data-live-toggle]')) { state.open = !state.open; renderControls(); return; }
            const pr = e.target.closest('[data-live-preset]');
            if (pr) { apply(Object.assign({}, PRESETS[pr.dataset.livePreset], unitsPatch())); }
        });
        el.controls.addEventListener('change', e => {
            const s = e.target.closest('[data-live]');
            if (s) apply({ [s.dataset.live]: s.value });
        });
        /** Con «piedi» nelle unità di misura, anche le preimpostazioni restano in piedi */
        function unitsPatch() { return root.SkyUnits && root.SkyUnits.cfg().length === 'ft' ? { unit: 'ftmin', altUnit: 'ft' } : {}; }
        root.addEventListener('sg-units', e => {
            if (e.detail.changed === 'length') apply(root.SkyUnits.cfg().length === 'ft' ? { unit: 'ftmin', altUnit: 'ft' } : { unit: 'mh', altUnit: 'm' });
        });
        function apply(patch) {
            const oldHz = cfg.hz;
            delete patch.label;
            cfg = normalize(Object.assign({}, cfg, patch));
            save();
            renderControls();
            if (cfg.hz !== oldHz && state.on) { stop(); start(); }
            if (cfg.hz !== oldHz && opts.onHzChange) opts.onHzChange(cfg.hz);
            if (opts.onConfigChange) opts.onConfigChange(Object.assign({}, cfg));
            if (cfg.hz === oldHz && state.on) syncAccel();
            render();
        }
        renderControls();

        // ---------- sensori
        async function start() {
            if (state.on) return;
            state.on = true;
            if (plugin && plugin.startBaro) {
                try {
                    state.handle = await plugin.addListener('baro', e => onPressure(+e.t, +e.hPa));
                    const r = await plugin.startBaro({ hz: cfg.hz });
                    state.barometer = !!r.barometer;
                } catch (e) { state.barometer = false; }
            } else state.barometer = false;
            clearInterval(state.timer);
            state.timer = setInterval(tick, Math.round(1000 / cfg.hz));
            syncAccel();
            tick();
        }
        // accelerometro: solo con il volo SCELTO (preset Aereo, volo «sempre», profilo Volo in aereo), mai col solo rilevamento
        const flightChosen = () => cfg.flight === 'on' || !!(opts.flightForced && opts.flightForced());
        async function syncAccel() {
            const want = state.on && flightChosen() && plugin && plugin.startAccel;
            if (want && !state.accHandle) {
                state.accHandle = 'pending';
                try {
                    state.accHandle = await plugin.addListener('accel', e => {
                        state.acc = e; state.accHist.push({ t: +e.t, min: +e.min, max: +e.max });
                        while (state.accHist.length && state.accHist[0].t < Date.now() - 30000) state.accHist.shift();
                    });
                    const r = await plugin.startAccel({ hz: cfg.hz });
                    state.accAvail = !!r.accelerometer;
                    if (!(state.on && flightChosen())) syncAccel();   // scelta cambiata durante l'avvio: si spegne subito
                } catch (e) { state.accHandle = null; state.accAvail = false; }
            } else if (!want && state.accHandle && state.accHandle !== 'pending') {
                { try { state.accHandle.remove(); } catch (e) { /* ignora */ } }
                state.accHandle = null; state.acc = null; state.accHist = [];
                if (plugin && plugin.stopAccel) plugin.stopAccel().catch(() => {});
            }
        }
        function stop() {
            if (!state.on) return;
            state.on = false;
            syncAccel();
            clearInterval(state.timer); state.timer = null;
            if (state.handle) { try { state.handle.remove(); } catch (e) { /* ignora */ } state.handle = null; }
            if (plugin && plugin.stopBaro) plugin.stopBaro().catch(() => {});
        }

        const KEEP_MS = 3600000 + 120000;   // fino a 1 h di media
        function push(k, p) {
            const s = state.series[k];
            s.push(p);
            let i = 0;
            while (i < s.length && s[i].t < p.t - KEEP_MS) i++;
            if (i) s.splice(0, i);
        }
        function onPressure(t, hPa) {
            if (!Number.isFinite(hPa)) return;
            state.pressures.push({ t, hPa });
            while (state.pressures.length && state.pressures[0].t < t - 15000) state.pressures.shift();
            // QNH di riferimento fisso: l'arrivo o il cambio del QNH non crea salti nella velocità verticale
            if (A()) push('baro', { t, h: A().isaAltitude(hPa, 1013.25) });
        }

        /** Fix GNSS dal pannello (anteprima o percorso) */
        function onFix(p) {
            if (!p || !Number.isFinite(p.lat)) return;
            const f = { t: p.t || Date.now(), lat: p.lat, lon: p.lon, hAcc: p.hAcc, msl: p.msl, alt: p.alt, vAcc: p.vAcc, satsUsed: p.sats, satsL5: p.satsL5, speed: p.speed, course: p.course };
            state.fixes.push(f);
            while (state.fixes.length && state.fixes[0].t < f.t - 15000) state.fixes.shift();
            const N = geoid(f.lat, f.lon);
            const h = Number.isFinite(f.msl) ? f.msl : (Number.isFinite(f.alt) && Number.isFinite(N) ? f.alt - N : NaN);
            if (Number.isFinite(h)) push('gps', { t: f.t, h });
            // volo: velocità o quota sopra il terreno
            const agl = state.dem && Number.isFinite(h) ? h - state.dem.h : NaN;
            if (flightNow(f.speed, agl)) state.flightUntil = f.t + FLIGHT.holdMs;
            refreshSources(f);
            refreshDem(f);
        }
        const geoid = (lat, lon) => opts.geoidAt ? opts.geoidAt(lat, lon) : NaN;
        const geoidSig = (lat, lon) => root.SkyGeoid && A() ? A().geoidSigma(root.SkyGeoid, lat, lon) : 3;
        const inFlight = () => cfg.flight === 'on' || (opts.flightForced && opts.flightForced()) || Date.now() < state.flightUntil;

        // ---------- QNH: METAR + modello (online, ogni 30 min o dopo 20 km), altrimenti mappa QNH degli snapshot
        async function refreshSources(f) {
            if (state.sourcesBusy || !AL()) return;
            if (!online()) return;
            const moved = state.sourcesPos ? A().distanceKm(state.sourcesPos.lat, state.sourcesPos.lon, f.lat, f.lon) : Infinity;
            if (state.sources && state.sourcesOnline && Date.now() - state.sourcesAt < 30 * 60000 && moved < 20) return;
            if (Date.now() - state.sourcesAt < 60000) return;   // al massimo un tentativo al minuto
            state.sourcesBusy = true;
            state.sourcesAt = Date.now();
            const now = Date.now(), out = [];
            const [mt, md] = await Promise.all([
                AL().fetchMetars(f.lat, f.lon, altPlugin).then(l => l, () => null),
                AL().fetchModel(f.lat, f.lon).then(v => v, () => null),
            ]);
            const metar = mt ? A().nearestMetar(mt, f.lat, f.lon, now)[0] : null;
            if (metar) out.push({ id: 'metar', label: `METAR ${metar.icao}`, qnh: metar.altim, sigma: A().metarQnhSigma(metar), refElev: metar.elev || 0, refTempC: metar.temp });
            if (md && Number.isFinite(md.qnh)) out.push({ id: 'model', label: 'modello', qnh: md.qnh, sigma: 0.8, refElev: 0, topTempC: md.temp });
            if (out.length) { state.sources = out; state.sourcesOnline = true; state.sourcesPos = { lat: f.lat, lon: f.lon }; }
            state.sourcesBusy = false;
        }
        function snapshotSource(f, hApprox) {
            const grids = opts.snapshotGrids ? opts.snapshotGrids() : [];
            let best = null;
            grids.forEach(g => {
                const v = A().interpolateQnhGrid(g.grid, f.lat, f.lon, Date.now());
                if (v && (!best || v.sigma < best.sigma)) best = Object.assign(v, { label: g.label });
            });
            if (!best) return null;
            return { id: 'snapshot', label: 'mappa QNH snapshot', qnh: best.qnh, sigma: best.sigma, refElev: 0,
                     topTempC: Number.isFinite(best.temp) ? best.temp - 0.0065 * ((Number.isFinite(hApprox) ? hApprox : best.elev) - best.elev) : null };
        }
        // ---------- quota del terreno: di nuovo dopo 150 m (in volo al massimo una volta al minuto)
        async function refreshDem(f) {
            if (state.demBusy || !AL() || !AL().fetchDem || !online()) return;
            if (state.dem && A().distanceKm(state.dem.lat, state.dem.lon, f.lat, f.lon) * 1000 < 150) return;
            if (Date.now() - state.demAt < (inFlight() ? 60000 : 10000)) return;
            state.demBusy = true; state.demAt = Date.now();
            try { const d = await AL().fetchDem(f.lat, f.lon); state.dem = { h: d.h, slope: d.slope, lat: f.lat, lon: f.lon }; } catch (e) { /* offline */ }
            state.demBusy = false;
        }

        // ---------- calcolo e disegno
        function tick() {
            if (!A()) return;
            const now = Date.now();
            const fixes = state.fixes.filter(f => f.t >= now - 3000);   // istantanea: ultimi 3 s
            const pres = state.pressures.filter(p => p.t >= now - 1500);
            const f = fixes[fixes.length - 1];
            const demNear = state.dem && f && A().distanceKm(state.dem.lat, state.dem.lon, f.lat, f.lon) * 1000 < 200 ? state.dem : null;
            let sources = state.sources && online() ? state.sources : null;
            if (!sources && f) {   // offline: mappa QNH dello snapshot
                const s = snapshotSource(f, state.series.gps.length ? state.series.gps[state.series.gps.length - 1].h : NaN);
                sources = s ? [s] : state.sources;
            }
            const flight = inFlight();
            const r = instant(A(), { fixes, pressures: pres, sources, dem: demNear,
                geoidN: f ? geoid(f.lat, f.lon) : NaN, geoidSig: f ? geoidSig(f.lat, f.lon) : 3, flight });
            r.agl = state.dem && r.gps ? r.gps.h - state.dem.h : NaN;
            r.speed = f ? f.speed : NaN;
            if (r.final) push('combined', { t: now, h: r.final.h });
            state.last = r;
            render();
        }

        function accelHtml() {
            const now = Date.now(), F = state.fixes;
            const g = accelGps(F.map(f => f.t), F.map(f => f.speed), F.map(f => f.course), F.map(f => Number.isFinite(f.msl) ? f.msl : f.alt), now);
            const gg = x => Number.isFinite(x) ? (x >= 0 ? '+' : '−') + Math.abs(x / G0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
            const ms = x => Number.isFinite(x) ? x.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
            const a = state.acc;
            let mn = Infinity, mx = -Infinity;
            state.accHist.forEach(h => { mn = Math.min(mn, h.min); mx = Math.max(mx, h.max); });
            const dev = a && Number.isFinite(a.n) ? Math.abs(a.n - 1) : 0;
            const nCol = dev < 0.15 ? '#6ee7b7' : dev < 0.5 ? '#fbbf24' : '#fca5a5';
            const accTxt = a && Number.isFinite(a.n)
                ? `<div class="flex items-baseline justify-between gap-2"><span class="text-slate-300">📱 Carico</span><span class="tabular-nums"><b class="text-lg" style="color:${nCol}">${ms(a.n)} g</b> <span class="text-[10px] text-slate-500">min ${ms(mn)} · max ${ms(mx)} (30 s)</span></span></div>
                   <div class="flex items-baseline justify-between gap-2"><span class="text-slate-300">📱 Dinamica</span><span class="tabular-nums"><b style="color:#7dd3fc">${ms(a.dyn / G0)} g</b> <span class="text-slate-400">${ms(a.dyn)} m/s²</span> <span class="text-[10px] text-slate-500">↕ ${gg(a.vert)} · ↔ ${ms(a.hor / G0)} g</span></span></div>`
                : `<div class="text-slate-500">📱 Accelerometro ${state.accAvail === false ? 'assente' : 'in avvio…'}</div>`;
            return `<div class="text-xs uppercase tracking-wide text-slate-400">Accelerazione</div>
                <div class="mt-1 text-left text-[12px] space-y-0.5 max-w-sm mx-auto">
                    <div class="flex items-baseline justify-between gap-2"><span class="text-slate-300">🛰️ GPS</span><span class="tabular-nums"><b class="text-lg" style="color:#fbbf24">${Number.isFinite(g[3]) ? ms(g[3] / G0) + ' g' : '—'}</b> <span class="text-slate-400">${Number.isFinite(g[3]) ? ms(g[3]) + ' m/s²' : ''}</span></span></div>
                    <div class="text-right text-[10px] text-slate-500 tabular-nums">long ${gg(g[0])} · lat ${gg(g[1])} · vert ${gg(g[2])} g (3 s; verticale 5 s)</div>
                    ${accTxt}
                </div>
                <div class="mt-2 mb-2 border-t border-slate-700/70"></div>`;
        }

        function vertical() {
            const now = Date.now();
            let src = cfg.src, why = '';
            if (src === 'baro' && !state.series.baro.length) { src = 'gps'; why = 'barometro assente'; }
            if (src === 'baro' && inFlight()) { src = 'gps'; why = 'in volo il barometro misura la cabina'; }
            const r = slopeInfo(state.series[src], now, cfg.win);
            return { v: r.v, span: r.span, src, why };
        }

        function render() {
            const r = state.last;
            if (!el.box) return;
            if (!r || (!r.final && !r.pres)) {
                el.box.innerHTML = `<div class="text-[11px] text-slate-500">${state.on ? 'Altitudine: in attesa del GPS o del barometro…' : ''}</div>`;
                return;
            }
            const f = r.final, fl = r.flight;
            const rows = [];
            const row = (icon, label, est, w, detail) => rows.push(`<div class="flex items-baseline justify-between gap-2"><span class="text-slate-300 shrink-0">${icon} ${label}</span><span class="tabular-nums text-white text-right">${est ? `${altTxt(est.h)} <span class="text-slate-400">${pmTxt(est.sigma)}</span>${f ? ` <span class="text-[10px] text-slate-500">peso ${pct(w)}</span>` : ''}` : `<span class="text-slate-500">${detail || '—'}</span>`}</span></div>`);
            row('🛰️', 'GPS', r.gps, r.weights.gps, 'in attesa del fix');
            if (fl) row('🧭', 'Barometro', null, 0, Number.isFinite(r.cabin) ? `escluso: cabina pressurizzata (${altTxt(r.cabin)})` : 'escluso in volo');
            else row('🧭', 'Barometro', r.baro, r.weights.baro, r.pres ? (online() ? 'QNH in arrivo…' : 'QNH non disponibile (offline, nessuno snapshot)') : (state.barometer === false ? 'sensore assente' : 'in attesa…'));
            if (fl) row('🗻', 'Terreno', null, 0, state.dem ? `escluso: in volo (sotto ${altTxt(state.dem.h)})` : 'escluso in volo');
            else row('🗻', 'Terreno (DEM)', r.dem, r.weights.dem, online() ? 'in arrivo…' : 'offline');
            const q = [];
            if (!fl) (r.baroList || []).forEach(b => q.push(`${b.src.label} ${fmt(b.src.qnh, 1)} ±${fmt(b.src.sigma, 1)}`));
            if (r.qnhGps) q.push(`dal GPS ${fmt(r.qnhGps.qnh, 1)} ±${fmt(r.qnhGps.sigma, 1)}`);
            const vs = vertical();
            const vv = fmtVs(vs.v, cfg.unit);
            const mh = vs.v * 3600;
            const arrow = !Number.isFinite(mh) ? '' : Math.abs(mh) < 10 ? '→' : mh > 0 ? '↑' : '↓';
            const partial = Number.isFinite(vs.v) && vs.span < cfg.win * 0.9 ? ` (finora ${vs.span < 60000 ? Math.round(vs.span / 1000) + ' s' : Math.round(vs.span / 60000) + ' min'} di dati)` : '';
            const flightTag = fl ? `<div class="mb-1"><span class="inline-block text-[11px] px-2 py-0.5 rounded-full border border-sky-700 text-sky-300">✈️ In volo${cfg.flight === 'on' || (opts.flightForced && opts.flightForced()) ? ' (scelto)' : ` (rilevato${Number.isFinite(r.speed) ? `: ${fmt(r.speed * 3.6)} km/h` : ''}${Number.isFinite(r.agl) ? `, ${altTxt(r.agl)} sopra il terreno` : ''})`}</span></div>` : '';
            if (state.on && !!state.accHandle !== flightChosen()) syncAccel();   // profilo cambiato
            el.box.innerHTML = `${flightTag}${flightChosen() ? accelHtml() : ''}
                <div class="text-xs uppercase tracking-wide text-slate-400">Altitudine istantanea</div>
                ${f ? `<div class="mt-1"><span class="text-4xl font-bold text-white tabular-nums">${altTxt(f.h).replace(/ (m|ft)$/, '')}</span> <span class="text-xl text-slate-300">${cfg.altUnit}</span> <span class="text-lg text-slate-300">${pmTxt(f.sigma)}</span></div>
                <div class="text-[11px] text-slate-400">${cfg.altUnit === 'ft' ? `${fmt(Math.round(f.h))} m · ` : ''}s.l.m. · al 95% ${pmTxt(2 * f.sigma)} · ${f.n} ${f.n === 1 ? 'metodo' : 'metodi'}${f.n > 1 ? ', accordo ' + f.agreement : fl ? ' (solo GPS)' : ''}</div>` : '<div class="text-sm text-slate-400 mt-1">in attesa…</div>'}
                <div class="mt-2 text-left text-[12px] space-y-0.5 max-w-sm mx-auto">${rows.join('')}</div>
                <div class="mt-1 text-[10px] text-slate-500">${r.pres ? `Pressione ${fmt(r.pres.p, 2)} hPa` : ''}${q.length ? ` · QNH: ${q.join(' · ')}` : ''}</div>
                <div class="mt-3 pt-2 border-t border-slate-700/70">
                    <div class="text-xs uppercase tracking-wide text-slate-400">Velocità verticale</div>
                    <div class="mt-0.5"><span class="text-3xl font-bold tabular-nums ${!Number.isFinite(mh) ? 'text-slate-500' : mh > 10 ? 'text-emerald-300' : mh < -10 ? 'text-sky-300' : 'text-white'}">${arrow} ${vv.main}</span> <span class="text-lg text-slate-300">${vv.unit}</span>
                        <span class="text-[11px] text-slate-400 ml-1">${vv.alt ? `(${vv.alt})` : ''}</span></div>
                    <div class="text-[10px] text-slate-500">${vs.src === 'combined' ? 'dalla' : 'dal'} ${SOURCES[vs.src]}, media sugli ultimi ${winLabel(cfg.win)}${partial}${vs.why ? ` · ${vs.why}` : ''}</div>
                </div>`;
        }

        return { start, stop, onFix, render, get hz() { return cfg.hz; }, get config() { return Object.assign({}, cfg); }, get last() { return state.last; },
                 get inFlight() { return inFlight(); }, setConfig: apply };
    }

    const api = { calc, create };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SkyLiveAlt = api;
})(typeof window !== 'undefined' ? window : globalThis);
