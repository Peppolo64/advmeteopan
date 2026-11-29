/*
 * SkyGuardian - Altitudine e velocità verticale istantanee (riquadro del pannello GPS Tracking).
 * Stessi metodi del pannello Posizione e Altitudine (SkyAltimeter.calc): quota GPS, barometro tarato sul QNH
 * del METAR più vicino e del modello Open-Meteo, quota del terreno (DEM); media pesata con i pesi e l'accordo.
 * Il riquadro si aggiorna a 1, 2 o 3 Hz: il barometro arriva a ogni aggiornamento, il GPS appena c'è un fix.
 * Velocità verticale in m/h (e ft/min) dal barometro, dalla quota complessiva o dal GPS, a scelta.
 *
 * - SkyLiveAlt.calc: funzioni pure (scripts/test-livealt.js)
 * - SkyLiveAlt.create(opts): riquadro
 */
(function (root) {
    'use strict';

    const VS_WINDOW = { baro: 5000, combined: 5000, gps: 10000 };
    const FT_MIN_PER_MS = 196.850394;   // 1 m/s = 196,85 ft/min

    /** Pendenza (m/s) della retta ai minimi quadrati sui punti {t, h} degli ultimi windowMs; NaN se pochi dati */
    function slope(series, now, windowMs) {
        const pts = series.filter(p => p.t >= now - windowMs && p.t <= now + 1000 && Number.isFinite(p.h));
        if (pts.length < 3) return NaN;
        const span = pts[pts.length - 1].t - pts[0].t;
        if (span < Math.min(2000, windowMs * 0.4)) return NaN;
        const t0 = pts[0].t;
        let st = 0, sh = 0, stt = 0, sth = 0;
        pts.forEach(p => { const t = (p.t - t0) / 1000; st += t; sh += p.h; stt += t * t; sth += t * p.h; });
        const n = pts.length, den = n * stt - st * st;
        return den > 0 ? (n * sth - st * sh) / den : NaN;
    }

    /**
     * Stima istantanea con le funzioni del pannello Altitudine.
     * fixes: ultimi fix GNSS ({t, lat, lon, hAcc, msl, alt, vAcc, …}); pressures: [{t, hPa}] recenti;
     * sources: sorgenti di QNH ({id, label, qnh, sigma, refElev, refTempC|topTempC}); dem: {h, slope} o null.
     */
    function instant(A, input) {
        const { fixes, pressures, sources, dem, geoidN, geoidSig } = input;
        const gps = fixes.length ? A.gpsAltitude(fixes, geoidN, geoidSig) : null;
        const pres = pressures.length ? A.averagePressure(pressures) : null;
        const baroList = pres ? (sources || []).map(s => Object.assign(A.baroEstimate(pres, s, 1.0), { src: s })) : [];
        const baro = A.combineBaro(baroList);
        const last = fixes[fixes.length - 1];
        let demEst = null;
        if (dem && Number.isFinite(dem.h) && last) demEst = { id: 'dem', h: dem.h, sigma: Math.hypot(5, (dem.slope || 0) * (last.hAcc || 10)) };
        const used = [];
        if (gps) used.push({ id: 'gps', h: gps.h, sigma: gps.sigma });
        if (baro) used.push({ id: 'baro', h: baro.h, sigma: baro.sigma });
        if (demEst) used.push(demEst);
        const final = A.combine(used);
        const w = id => { const x = final && final.weights.find(v => v.id === id); return x ? x.w : 0; };
        let qnhGps = null;
        if (pres && gps) qnhGps = { qnh: A.qnhFrom(pres.p, gps.h), sigma: Math.hypot(gps.sigma / A.metersPerHpa(pres.p, 1013.25), 1.0) };
        return { gps, pres, baroList, baro, dem: demEst, final, qnhGps, weights: { gps: w('gps'), baro: w('baro'), dem: w('dem') } };
    }

    const calc = { slope, instant, VS_WINDOW, FT_MIN_PER_MS };

    // =====================================================================
    // RIQUADRO
    // =====================================================================
    function create(opts) {
        const el = opts.elements;
        const plugin = opts.plugin || null;          // plugin nativo Tracker (startBaro/stopBaro, evento «baro»)
        const altPlugin = opts.altPlugin || null;    // plugin Altimeter (METAR senza blocchi CORS)
        const A = () => root.SkyAltimeter && root.SkyAltimeter.calc;
        const AL = () => root.SkyAltimeter;
        const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return null; };
        const state = {
            on: false, hz: Math.max(1, Math.min(3, +(store('skyguardian.live.hz') || 1))), src: store('skyguardian.live.vs') || 'baro',
            fixes: [], pressures: [], series: { baro: [], gps: [], combined: [] }, timer: null, handle: null, barometer: null,
            sources: null, sourcesAt: 0, sourcesPos: null, sourcesBusy: false, dem: null, demBusy: false, demAt: 0, last: null,
        };
        const fmt = (x, d) => Number.isFinite(x) ? Number(x).toLocaleString('it-IT', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }) : '—';
        const m = x => Number.isFinite(x) ? `${fmt(Math.round(x))} m` : '—';
        const pm = s => `± ${A() ? A().roundSigma(s) : Math.ceil(s)} m`;
        const pct = w => `${Math.round(w * 100)}%`;

        // ---------- controlli: frequenza e fonte della velocità verticale
        function renderControls() {
            el.hz.innerHTML = [1, 2, 3].map(h => `<button type="button" data-live-hz="${h}" class="px-2 py-0.5 rounded border text-[12px] ${h === state.hz ? 'bg-blue-600 border-blue-500 text-white' : 'border-slate-600 text-slate-300'}">${h} Hz</button>`).join('');
            el.vsSrc.value = state.src;
        }
        el.hz.addEventListener('click', e => {
            const b = e.target.closest('[data-live-hz]');
            if (!b) return;
            state.hz = +b.dataset.liveHz;
            store('skyguardian.live.hz', String(state.hz));
            renderControls();
            if (state.on) { stop(); start(); }
            if (opts.onHzChange) opts.onHzChange(state.hz);
        });
        el.vsSrc.addEventListener('change', () => { state.src = el.vsSrc.value; store('skyguardian.live.vs', state.src); render(); });
        renderControls();

        // ---------- sensori
        async function start() {
            if (state.on) return;
            state.on = true;
            if (plugin && plugin.startBaro) {
                try {
                    state.handle = await plugin.addListener('baro', e => onPressure(+e.t, +e.hPa));
                    const r = await plugin.startBaro({ hz: state.hz });
                    state.barometer = !!r.barometer;
                } catch (e) { state.barometer = false; }
            } else state.barometer = false;
            clearInterval(state.timer);
            state.timer = setInterval(tick, Math.round(1000 / state.hz));
            tick();
        }
        function stop() {
            if (!state.on) return;
            state.on = false;
            clearInterval(state.timer); state.timer = null;
            if (state.handle) { try { state.handle.remove(); } catch (e) { /* ignora */ } state.handle = null; }
            if (plugin && plugin.stopBaro) plugin.stopBaro().catch(() => {});
        }

        function onPressure(t, hPa) {
            if (!Number.isFinite(hPa)) return;
            state.pressures.push({ t, hPa });
            const cut = t - 15000;
            while (state.pressures.length && state.pressures[0].t < cut) state.pressures.shift();
            // quota barometrica per la velocità verticale: QNH di riferimento fisso, così l'arrivo o il cambio
            // del QNH non crea salti (per le differenze di quota il QNH è indifferente)
            if (A()) push('baro', { t, h: A().isaAltitude(hPa, 1013.25) });
        }
        function push(k, p) {
            const s = state.series[k];
            s.push(p);
            while (s.length && s[0].t < p.t - 30000) s.shift();
        }

        /** Fix GNSS dal pannello (anteprima o percorso) */
        function onFix(p) {
            if (!p || !Number.isFinite(p.lat)) return;
            const f = { t: p.t || Date.now(), lat: p.lat, lon: p.lon, hAcc: p.hAcc, msl: p.msl, alt: p.alt, vAcc: p.vAcc, satsUsed: p.sats, satsL5: p.satsL5 };
            state.fixes.push(f);
            while (state.fixes.length && state.fixes[0].t < f.t - 15000) state.fixes.shift();
            const N = geoid(f.lat, f.lon);
            const h = Number.isFinite(f.msl) ? f.msl : (Number.isFinite(f.alt) && Number.isFinite(N) ? f.alt - N : NaN);
            if (Number.isFinite(h)) push('gps', { t: f.t, h });
            refreshSources(f);
            refreshDem(f);
        }
        const geoid = (lat, lon) => opts.geoidAt ? opts.geoidAt(lat, lon) : NaN;
        const geoidSig = (lat, lon) => root.SkyGeoid && A() ? A().geoidSigma(root.SkyGeoid, lat, lon) : 3;

        // ---------- QNH (METAR + modello): all'avvio, ogni 30 minuti o dopo 20 km
        function bestSource() { return state.sources && state.sources.length ? state.sources.slice().sort((a, b) => a.sigma - b.sigma)[0] : null; }
        async function refreshSources(f) {
            if (state.sourcesBusy || !AL() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
            const moved = state.sourcesPos ? A().distanceKm(state.sourcesPos.lat, state.sourcesPos.lon, f.lat, f.lon) : Infinity;
            if (state.sources && Date.now() - state.sourcesAt < 30 * 60000 && moved < 20) return;
            if (!state.sources && Date.now() - state.sourcesAt < 60000) return;   // dopo un errore: un tentativo al minuto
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
            if (out.length) { state.sources = out; state.sourcesPos = { lat: f.lat, lon: f.lon }; } else state.sources = state.sources || null;
            state.sourcesBusy = false;
        }
        // ---------- quota del terreno: di nuovo solo dopo 150 m (e non più di una richiesta ogni 10 s)
        async function refreshDem(f) {
            if (state.demBusy || !AL() || !AL().fetchDem || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
            if (state.dem && A().distanceKm(state.dem.lat, state.dem.lon, f.lat, f.lon) * 1000 < 150) return;
            if (Date.now() - state.demAt < 10000) return;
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
            // il terreno vale solo vicino al punto in cui è stato letto
            const demOk = state.dem && f && A().distanceKm(state.dem.lat, state.dem.lon, f.lat, f.lon) * 1000 < 200 ? state.dem : null;
            const r = instant(A(), { fixes, pressures: pres, sources: state.sources, dem: demOk,
                geoidN: f ? geoid(f.lat, f.lon) : NaN, geoidSig: f ? geoidSig(f.lat, f.lon) : 3 });
            if (r.final) push('combined', { t: now, h: r.final.h });
            state.last = r;
            render();
        }

        function vertical() {
            const now = Date.now();
            let src = state.src;
            if (src === 'baro' && !state.series.baro.length) src = 'gps';   // senza barometro: GPS
            const v = slope(state.series[src], now, VS_WINDOW[src]);
            return { v, src, fallback: src !== state.src };
        }

        function render() {
            const r = state.last;
            if (!el.box) return;
            if (!r || (!r.final && !r.pres)) {
                el.box.innerHTML = `<div class="text-[11px] text-slate-500">${state.on ? 'Altitudine: in attesa del GPS o del barometro…' : ''}</div>`;
                return;
            }
            const f = r.final;
            const rows = [];
            const row = (icon, label, est, w, detail) => rows.push(`<div class="flex items-baseline justify-between gap-2"><span class="text-slate-300">${icon} ${label}</span><span class="tabular-nums text-white">${est ? `${m(est.h)} <span class="text-slate-400">${pm(est.sigma)}</span>${f ? ` <span class="text-[10px] text-slate-500">peso ${pct(w)}</span>` : ''}` : `<span class="text-slate-500">${detail || '—'}</span>`}</span></div>`);
            row('🛰️', 'GPS', r.gps, r.weights.gps, 'in attesa del fix');
            row('🧭', 'Barometro', r.baro, r.weights.baro, r.pres ? (navigator.onLine === false ? 'QNH non disponibile (offline)' : 'QNH in arrivo…') : (state.barometer === false ? 'sensore assente' : 'in attesa…'));
            row('🗻', 'Terreno (DEM)', r.dem, r.weights.dem, navigator.onLine === false ? 'offline' : 'in arrivo…');
            const q = [];
            (r.baroList || []).forEach(b => q.push(`${b.src.label} ${fmt(b.src.qnh, 1)} ±${fmt(b.src.sigma, 1)}`));
            if (r.qnhGps) q.push(`dal GPS ${fmt(r.qnhGps.qnh, 1)} ±${fmt(r.qnhGps.sigma, 1)}`);
            const vs = vertical();
            const vMh = vs.v * 3600, vFt = vs.v * FT_MIN_PER_MS;
            const arrow = !Number.isFinite(vMh) ? '' : Math.abs(vMh) < 10 ? '→' : vMh > 0 ? '↑' : '↓';
            const srcName = { baro: 'barometro', combined: 'quota complessiva', gps: 'GPS' }[vs.src];
            el.box.innerHTML = `
                <div class="text-xs uppercase tracking-wide text-slate-400">Altitudine istantanea</div>
                ${f ? `<div class="mt-1"><span class="text-4xl font-bold text-white tabular-nums">${fmt(Math.round(f.h))}</span> <span class="text-xl text-slate-300">m</span> <span class="text-lg text-slate-300">${pm(f.sigma)}</span></div>
                <div class="text-[11px] text-slate-400">s.l.m. · al 95% ± ${A().roundSigma(2 * f.sigma)} m · ${f.n} ${f.n === 1 ? 'metodo' : 'metodi'}, accordo ${f.agreement}</div>` : '<div class="text-sm text-slate-400 mt-1">in attesa…</div>'}
                <div class="mt-2 text-left text-[12px] space-y-0.5 max-w-sm mx-auto">${rows.join('')}</div>
                <div class="mt-1 text-[10px] text-slate-500">${r.pres ? `Pressione ${fmt(r.pres.p, 2)} hPa` : ''}${q.length ? ` · QNH: ${q.join(' · ')}` : ''}</div>
                <div class="mt-3 pt-2 border-t border-slate-700/70">
                    <div class="text-xs uppercase tracking-wide text-slate-400">Velocità verticale</div>
                    <div class="mt-0.5"><span class="text-3xl font-bold tabular-nums ${!Number.isFinite(vMh) ? 'text-slate-500' : vMh > 10 ? 'text-emerald-300' : vMh < -10 ? 'text-sky-300' : 'text-white'}">${arrow} ${Number.isFinite(vMh) ? (vMh > 0 ? '+' : '') + fmt(Math.round(vMh)) : '—'}</span> <span class="text-lg text-slate-300">m/h</span>
                        <span class="text-[11px] text-slate-400 ml-1">${Number.isFinite(vFt) ? `(${vFt > 0 ? '+' : ''}${fmt(vFt, 1)} ft/min)` : ''}</span></div>
                    <div class="text-[10px] text-slate-500">dal ${srcName}, media su ${VS_WINDOW[vs.src] / 1000} s${vs.fallback ? ' (barometro assente)' : ''}</div>
                </div>`;
        }

        return { start, stop, onFix, get hz() { return state.hz; }, get last() { return state.last; } };
    }

    const api = { calc, create };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SkyLiveAlt = api;
})(typeof window !== 'undefined' ? window : globalThis);
