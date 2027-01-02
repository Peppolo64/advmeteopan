/*
 * SkyGuardian - GPS Tracking
 *
 * Velocità GPS istantanea (± errore) e registrazione del percorso con impostazioni avanzate (intervallo,
 * distanza minima, precisione minima, errore di velocità ammesso, velocità minima e massima plausibile,
 * attesa del primo fix preciso, pausa automatica, fonte della quota, dati extra nel GPX, tracciamento
 * GNSS completo, profili pronti), Pausa/Riprendi/Ferma, grafico in tempo reale, mappa, archivio dei
 * percorsi ed esportazione GPX.
 * - App Android: plugin nativo Tracker; con «Esegui in background» un servizio in primo piano con
 *   notifica continua ad app chiusa. Senza, il GPS si ferma con l'app.
 * - Sito: GPS del browser; si ferma quando la pagina va in secondo piano.
 * I dati grezzi sono sempre conservati: i filtri si applicano al calcolo e all'esportazione.
 * I periodi senza punti (app chiusa) valgono velocità zero e abbassano la media; le pause no.
 *
 * SkyTracker.calc: calcoli puri (scripts/test-tracker.js) · SkyTracker.createPanel(opts): interfaccia
 */
(function (root) {
    'use strict';

    const GAP_MS = 10000;            // senza punti oltre 10 s (o 3 intervalli) = periodo senza GPS
    const ISA_H = 44330.77, ISA_K = 1 / 5.25588;

    // ---------------------------------------------------------------- impostazioni e profili
    const DEFAULTS = {
        profile: 'walk', intervalS: 1, minDistanceM: 0, maxHAcc: 25, maxSpeedAccKmh: 5, minSpeedKmh: 1.5, maxSpeedKmh: 40,
        warmupAcc: 15, autoPause: true, autoPauseKmh: 1.0, autoPauseS: 20, elevation: 'combined',
        extras: { acc: true, sats: true, speed: true, course: true, pressure: true, signal: true, sites: true }, fullGnss: false, keepAwake: true, signal: true,
    };
    const PROFILES = {
        walk: { label: 'Camminata / escursione', intervalS: 2, minDistanceM: 2, maxHAcc: 20, maxSpeedAccKmh: 3, minSpeedKmh: 1.2, maxSpeedKmh: 25, warmupAcc: 15, autoPause: true, autoPauseKmh: 1.0, autoPauseS: 30, elevation: 'full', fullGnss: false },
        run: { label: 'Corsa', intervalS: 1, minDistanceM: 2, maxHAcc: 15, maxSpeedAccKmh: 3, minSpeedKmh: 3, maxSpeedKmh: 35, warmupAcc: 12, autoPause: true, autoPauseKmh: 2.5, autoPauseS: 10, elevation: 'full', fullGnss: false },
        bike: { label: 'Bicicletta', intervalS: 1, minDistanceM: 3, maxHAcc: 20, maxSpeedAccKmh: 4, minSpeedKmh: 4, maxSpeedKmh: 90, warmupAcc: 15, autoPause: true, autoPauseKmh: 3, autoPauseS: 10, elevation: 'full', fullGnss: false },
        car: { label: 'Auto / moto', intervalS: 1, minDistanceM: 5, maxHAcc: 30, maxSpeedAccKmh: 6, minSpeedKmh: 5, maxSpeedKmh: 250, warmupAcc: 20, autoPause: false, autoPauseKmh: 3, autoPauseS: 30, elevation: 'gps', fullGnss: false },
        survey: { label: 'Rilievo di precisione', intervalS: 1, minDistanceM: 0, maxHAcc: 8, maxSpeedAccKmh: 1.5, minSpeedKmh: 0.5, maxSpeedKmh: 20, warmupAcc: 5, autoPause: false, autoPauseKmh: 0.5, autoPauseS: 60, elevation: 'full', fullGnss: true },
        plane: { label: '✈️ Volo in aereo', intervalS: 1, minDistanceM: 20, maxHAcc: 60, maxSpeedAccKmh: 30, minSpeedKmh: 5, maxSpeedKmh: 1200, warmupAcc: 40, autoPause: false, autoPauseKmh: 3, autoPauseS: 60, elevation: 'gps', fullGnss: true, flight: true,
                 vs: { src: 'gps', win: 10000, unit: 'ftmin', altUnit: 'ft' } },
        battery: { label: 'Risparmio batteria', intervalS: 10, minDistanceM: 10, maxHAcc: 40, maxSpeedAccKmh: 8, minSpeedKmh: 1.5, maxSpeedKmh: 150, warmupAcc: 30, autoPause: true, autoPauseKmh: 1.5, autoPauseS: 60, elevation: 'gps', fullGnss: false },
    };
    function settingsFor(profile, base) {
        const p = PROFILES[profile];
        return Object.assign({}, DEFAULTS, base || {}, p ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'label')) : {}, { profile: p ? profile : 'custom', flight: !!(p && p.flight) });
    }
    /** Solo i valori che fanno parte di un profilo (non le unità né ciò che riguarda la singola registrazione) */
    function pickProfile(s) {
        const n = normalizeSettings(s), o = {};
        ['intervalS', 'minDistanceM', 'maxHAcc', 'warmupAcc', 'maxSpeedAccKmh', 'minSpeedKmh', 'maxSpeedKmh', 'autoPause', 'autoPauseKmh', 'autoPauseS', 'elevation', 'speedSrc', 'fullGnss', 'keepAwake', 'signal', 'flight', 'extras'].forEach(k => { o[k] = n[k]; });
        if (n.flight) o.vs = { src: n.vs.src, win: n.vs.win };
        return o;
    }
    const profileSummary = s => `Un punto ogni ${s.intervalS} s${s.minDistanceM ? `, almeno ${s.minDistanceM} m` : ''} · errore fino a ${s.maxHAcc} m · ${s.autoPause ? 'pausa automatica' : 'senza pausa automatica'}`;
    const profileLabel = s => (!s ? '' : s.profileName || (PROFILES[s.profile] || { label: 'Personalizzato' }).label);
    function normalizeSettings(s) {
        const o = Object.assign({}, DEFAULTS, s || {});
        o.extras = Object.assign({}, DEFAULTS.extras, (s && s.extras) || {});
        const clamp = (v, a, b, d) => Number.isFinite(+v) ? Math.max(a, Math.min(b, +v)) : d;
        o.intervalS = clamp(o.intervalS, 1, 120, 1); o.minDistanceM = clamp(o.minDistanceM, 0, 500, 0);
        o.maxHAcc = clamp(o.maxHAcc, 2, 500, 25); o.maxSpeedAccKmh = clamp(o.maxSpeedAccKmh, 0.2, 100, 5);
        o.minSpeedKmh = clamp(o.minSpeedKmh, 0, 50, 1.5); o.maxSpeedKmh = clamp(o.maxSpeedKmh, 2, 2000, 40);
        o.warmupAcc = clamp(o.warmupAcc, 2, 500, 15); o.autoPauseKmh = clamp(o.autoPauseKmh, 0, 50, 1); o.autoPauseS = clamp(o.autoPauseS, 3, 3600, 20);
        if (!['gps', 'baro', 'combined', 'full'].includes(o.elevation)) o.elevation = 'combined';
        o.flight = !!o.flight;
        if (!['auto', 'doppler', 'position'].includes(o.speedSrc)) o.speedSrc = 'auto';   // fonte della velocità mostrata
        // velocità verticale e unità del percorso (dal riquadro all'avvio, modificabili dopo dal grafico)
        const vs = Object.assign({ src: 'baro', win: 10000, unit: 'mh', altUnit: 'm' }, (s && s.vs) || {});
        o.vs = { src: ['baro', 'combined', 'gps'].includes(vs.src) ? vs.src : 'baro', win: VS_WINDOWS.some(([ms]) => ms === +vs.win) ? +vs.win : 10000,
                 unit: vs.unit === 'ftmin' ? 'ftmin' : 'mh', altUnit: vs.altUnit === 'ft' ? 'ft' : 'm' };
        o.autoPause = !!o.autoPause; o.fullGnss = !!o.fullGnss; o.keepAwake = o.keepAwake !== false; o.signal = o.signal !== false;
        return o;
    }

    const VS_WINDOWS = [[5000, '5 s'], [10000, '10 s'], [30000, '30 s'], [60000, '1 min'], [300000, '5 min'], [600000, '10 min'], [900000, '15 min'], [1800000, '30 min'], [3600000, '1 h']];
    const M_TO_FT = 3.280839895, FT_MIN_PER_MS = 196.850394;

    // ---------------------------------------------------------------- punti
    function distanceM(a, b) {
        const R = 6371008.8, r = Math.PI / 180;
        const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
        const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
    }
    const num = v => (v === null || v === undefined || v === '' || Number.isNaN(+v)) ? NaN : +v;
    // [t, lat, lon, hAcc, speed, speedAcc, mslAlt, ellAlt, vAcc, pressure, sats, satsL5, course]
    const fromArray = a => ({ t: num(a[0]), lat: num(a[1]), lon: num(a[2]), hAcc: num(a[3]), speed: num(a[4]), speedAcc: num(a[5]),
                              msl: num(a[6]), alt: num(a[7]), vAcc: num(a[8]), p: num(a[9]), sats: num(a[10]), satsL5: num(a[11]), course: num(a[12]),
                              gl: num(a[13]), dyn: num(a[14]),   // in volo: fattore di carico (g) e accelerazione dinamica (m/s²)
                              src: num(a[15]) });   // fonte: 1 GPS, 2 Fused (rete/Wi-Fi, solo finché il GPS non risponde)
    const toArray = p => [p.t, p.lat, p.lon, p.hAcc, p.speed, p.speedAcc, p.msl, p.alt, p.vAcc, p.p, p.sats, p.satsL5, p.course, p.gl, p.dyn, p.src].map(v => Number.isFinite(v) ? v : null);

    function speedSigma(p) {
        if (Number.isFinite(p.speedAcc) && p.speedAcc > 0) return { sigma: p.speedAcc, estimated: false };
        return { sigma: Math.max(0.3, (Number.isFinite(p.hAcc) ? p.hAcc : 20) / 12), estimated: true };
    }
    function gpsAltitude(p, geoidN) {
        if (Number.isFinite(p.msl)) return p.msl;
        if (Number.isFinite(p.alt) && Number.isFinite(geoidN)) return p.alt - geoidN;
        return NaN;
    }
    const baroRel = p => Number.isFinite(p.p) ? ISA_H * (1 - Math.pow(p.p / 1013.25, ISA_K)) : NaN;
    const inPause = (t, pauses) => pauses.some(([a, b]) => t >= a && (!b || t <= b));

    /** Velocità dalla posizione: percorso fatto negli ultimi winMs (stesso tratto) diviso il tempo; NaN con un solo punto */
    const POS_SPEED_WIN_MS = 5000;
    function posSpeed(pts, i, winMs) {
        let j = i, d = 0;
        while (j > 0 && !pts[j].newSeg && pts[j - 1].t >= pts[i].t - winMs) { d += distanceM(pts[j - 1], pts[j]); j--; }
        const dt = (pts[i].t - pts[j].t) / 1000;
        return j < i && dt > 0 ? d / dt : NaN;
    }

    // ---------------------------------------------------------------- filtri, segmenti, pausa automatica
    function process(raw, opts) {
        opts = opts || {};
        const S = normalizeSettings(opts.settings);
        const pauses = (opts.pauses || []).map(([a, b]) => [a, b || 0]);
        const geoidN = opts.geoidN;
        const rejected = { warmup: 0, accuracy: 0, interval: 0, distance: 0, jump: 0, speedAcc: 0 };
        const gapMs = Math.max(GAP_MS, 3 * S.intervalS * 1000);
        const kept = [];
        let warm = false, last = null;
        // Ad alta velocità (aereo, treno) l'errore di posizione conta poco rispetto allo spostamento: un fix «impreciso»
        // si accetta se l'errore non supera quanto ci si è mossi (al massimo 250 m) e la velocità
        // Doppler conferma il movimento. Un «salto» oltre la velocità massima del profilo si accetta se la velocità
        // Doppler lo conferma (scarto ≤ 25% + 10 m/s): è un movimento vero, non un errore.
        const relaxedAcc = (r, acc) => {
            if (!last || !Number.isFinite(r.speed) || r.speed < 15 || r.t - last.t > gapMs) return false;
            const moved = Math.max(distanceM(last, r), r.speed * (r.t - last.t) / 1000);
            return acc <= Math.min(250, moved);
        };
        for (const r of raw) {
            if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || !Number.isFinite(r.t) || inPause(r.t, pauses)) continue;
            const acc = Number.isFinite(r.hAcc) ? r.hAcc : 30;
            const fastOk = acc > S.maxHAcc && relaxedAcc(r, acc);
            if (!warm) { if (acc <= S.warmupAcc || (Number.isFinite(r.speed) && r.speed >= 15 && acc <= 250 && Number.isFinite(r.speedAcc) && r.speedAcc < 2)) warm = true; else { rejected.warmup++; continue; } }
            if (acc > S.maxHAcc && !fastOk) { rejected.accuracy++; continue; }
            const p = Object.assign({}, r);
            // incertezza della velocità: la soglia del profilo o il 3% della velocità (ad alta velocità)
            if (Number.isFinite(p.speedAcc) && p.speedAcc * 3.6 > Math.max(S.maxSpeedAccKmh, 0.03 * (Number.isFinite(p.speed) ? p.speed : 0) * 3.6)) { p.speed = NaN; rejected.speedAcc++; }
            const newSeg = !last || r.t - last.t > gapMs || pauses.some(([a]) => a > last.t && a <= r.t);
            if (!newSeg) {
                if (r.t - last.t < S.intervalS * 1000 - 300) { rejected.interval++; continue; }
                const d = distanceM(last, p);
                const implied = d / ((r.t - last.t) / 1000);
                const doppler = Number.isFinite(r.speed) ? r.speed : NaN;
                const confirmed = Number.isFinite(doppler) && Math.abs(implied - doppler) <= 0.25 * doppler + 10;
                if (implied * 3.6 > S.maxSpeedKmh && !confirmed) { rejected.jump++; continue; }
                if (d < S.minDistanceM) { rejected.distance++; continue; }
            }
            p.newSeg = newSeg;
            kept.push(p);
            last = p;
        }
        // velocità di ogni punto: Doppler o dalla posizione
        kept.forEach((p, i) => {
            const prev = kept[i - 1];
            p.v = Number.isFinite(p.speed) ? p.speed : (prev && !p.newSeg ? distanceM(prev, p) / Math.max(0.5, (p.t - prev.t) / 1000) : 0);
        });
        // velocità mostrata (riquadro, grafico, massima, GPX) secondo la fonte scelta; p.v resta per pause e movimento
        kept.forEach((p, i) => {
            p.vShow = S.speedSrc === 'doppler' ? (Number.isFinite(p.speed) ? p.speed : NaN)
                : S.speedSrc === 'position' ? posSpeed(kept, i, POS_SPEED_WIN_MS) : p.v;
        });
        // pausa automatica: velocità sotto soglia per almeno autoPauseS secondi
        const autoPauses = [];
        if (S.autoPause) {
            let slowFrom = null, lastSlow = null;
            const flush = endT => {
                if (slowFrom !== null && lastSlow - slowFrom >= S.autoPauseS * 1000) autoPauses.push([slowFrom, endT === undefined ? lastSlow : endT]);
                slowFrom = null; lastSlow = null;
            };
            kept.forEach(p => {
                if (p.newSeg) flush();
                if (p.v * 3.6 < S.autoPauseKmh) { if (slowFrom === null) slowFrom = p.t; lastSlow = p.t; }
                else flush(p.t);
            });
            flush();
        }
        kept.forEach(p => { p.auto = autoPauses.some(([a, b]) => p.t > a && p.t < b); });
        // quota: GPS, barometro tarato sul GPS del primo minuto, o combinata (barometro tarato su tutto il percorso)
        const gpsH = kept.map(p => gpsAltitude(p, geoidN));
        const baroH = kept.map(baroRel);
        const hasBaro = baroH.filter(Number.isFinite).length > kept.length * 0.8 && kept.length > 1;
        let source = 'gps';
        if (S.elevation !== 'gps' && hasBaro) {
            const pairs = kept.map((p, i) => [gpsH[i] - baroH[i], p.t]).filter(([d]) => Number.isFinite(d));
            const use = S.elevation === 'baro' ? pairs.filter(([, t]) => t - kept[0].t <= 60000) : pairs;
            if (use.length) {
                const off = use.map(([d]) => d).sort((a, b) => a - b)[use.length >> 1];
                kept.forEach((p, i) => { p.ele = Number.isFinite(baroH[i]) ? baroH[i] + off : gpsH[i]; });
                source = S.elevation === 'baro' ? 'baro' : 'combined';   // «full» senza i dati scaricati: si parte dalla combinata
            }
        }
        if (source === 'gps') kept.forEach((p, i) => { p.ele = gpsH[i]; });
        // complessiva: barometro tarato sul QNH storico + GPS + terreno (dati scaricati a posteriori: opts.altData)
        let full = null;
        if (S.elevation === 'full' && opts.altData && kept.length) {
            full = fullAltitudes(kept, opts.altData, { geoidN, geoidSig: opts.geoidSig, flight: S.flight });
            if (full) { kept.forEach((p, i) => { if (Number.isFinite(full.ele[i])) p.ele = full.ele[i]; p.flight = full.flight[i]; }); source = 'full'; }
        }
        if (source !== 'full') { const fl = flightFlags(kept, null, S.flight); kept.forEach((p, i) => { p.flight = fl[i]; }); }
        return { points: kept, rejected, autoPauses, pauses, settings: S, elevationSource: source, gapMs, full,
                 elevationWanted: S.elevation, fullMissing: S.elevation === 'full' && !full };
    }

    // ---------------------------------------------------------------- quota complessiva a posteriori
    // In volo (oltre 200 km/h, o più di 300 m sopra il terreno a più di 50 km/h; tenuto 60 s) barometro e terreno non valgono.
    function flightFlags(pts, demH, forced) {
        const raw = pts.map((p, i) => forced || p.v > 200 / 3.6 || (demH && Number.isFinite(demH[i]) && Number.isFinite(p.ele) && p.ele - demH[i] > 300 && p.v > 50 / 3.6));
        const out = raw.slice();
        let lastOn = -Infinity;
        for (let i = 0; i < pts.length; i++) { if (raw[i]) lastOn = pts[i].t; else if (pts[i].t - lastOn < 60000) out[i] = true; }
        lastOn = Infinity;
        for (let i = pts.length - 1; i >= 0; i--) { if (raw[i]) lastOn = pts[i].t; else if (lastOn - pts[i].t < 60000) out[i] = true; }
        return out;
    }
    /** QNH del modello all'istante t, dal campione più vicino (interpolazione oraria) */
    function qnhAt(altData, t, lat, lon) {
        const S = altData && altData.qnh;
        if (!S || !S.length) return null;
        let best = null, bd = Infinity;
        S.forEach(x => { const d = distanceM({ lat, lon }, x) / 1000; if (d < bd) { bd = d; best = x; } });
        const tt = best.times;
        if (!tt || !tt.length || t < tt[0] - 3600000 || t > tt[tt.length - 1] + 3600000) return null;
        let i = 0;
        while (i < tt.length - 2 && tt[i + 1] <= t) i++;
        const w = tt.length > 1 ? Math.max(0, Math.min(1, (t - tt[i]) / (tt[i + 1] - tt[i]))) : 0;
        const lerp = a => a.length > 1 ? a[i] * (1 - w) + a[i + 1] * w : a[0];
        return { qnh: lerp(best.p), temp: best.temp ? lerp(best.temp) : NaN, elev: best.elev || 0, sigma: Math.hypot(0.8, bd / 50), distKm: bd };
    }
    /** Quota del terreno all'istante t (campioni lungo il percorso, interpolati nel tempo; NaN oltre 2 minuti) */
    function demAt(altData, t) {
        const D = altData && altData.dem;
        if (!D || !D.t || !D.t.length) return NaN;
        let lo = 0, hi = D.t.length - 1;
        if (t <= D.t[0]) return t >= D.t[0] - 120000 ? D.h[0] : NaN;
        if (t >= D.t[hi]) return t <= D.t[hi] + 120000 ? D.h[hi] : NaN;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (D.t[m] <= t) lo = m; else hi = m; }
        if (D.t[hi] - D.t[lo] > 240000) return NaN;
        const w = (t - D.t[lo]) / (D.t[hi] - D.t[lo]);
        return D.h[lo] * (1 - w) + D.h[hi] * w;
    }
    /**
     * Quota complessiva della traccia. Il barometro tarato sul QNH storico dà il profilo (liscio); la sua costante si
     * corregge con la media pesata (inverso delle varianze, come nel pannello Altitudine) di: nessuna correzione
     * (errore del sensore e del QNH), scarto mediano dal GPS, scarto mediano dal terreno. In volo: solo GPS.
     * Senza pressione: media pesata punto per punto di GPS e terreno.
     */
    function fullAltitudes(pts, altData, o) {
        const A = root.SkyAltimeter && root.SkyAltimeter.calc;
        if (!A) return null;
        const geoidSig = Number.isFinite(o.geoidSig) ? o.geoidSig : 1;
        const gpsH = pts.map(p => gpsAltitude(p, o.geoidN));
        const gpsS = pts.map(p => Math.hypot(Number.isFinite(p.vAcc) && p.vAcc > 0 ? p.vAcc : 1.5 * (Number.isFinite(p.hAcc) ? p.hAcc : 20), Number.isFinite(p.msl) ? 0.5 : geoidSig));
        const demH = pts.map(p => demAt(altData, p.t));
        pts.forEach((p, i) => { p.ele = Number.isFinite(p.ele) ? p.ele : gpsH[i]; });
        const flight = flightFlags(pts, demH, o.flight);
        const baroQ = pts.map((p, i) => {
            if (!Number.isFinite(p.p)) return NaN;
            const q = qnhAt(altData, p.t, p.lat, p.lon);
            if (!q) return NaN;
            const hRef = Number.isFinite(gpsH[i]) ? gpsH[i] : q.elev;
            return A.baroEstimate({ p: p.p, sigmaMean: 0.05 }, { qnh: q.qnh, sigma: q.sigma, refElev: 0, topTempC: Number.isFinite(q.temp) ? q.temp - 0.0065 * (hRef - q.elev) : null }, 1.0).h;
        });
        const ground = pts.map((p, i) => !flight[i]);
        const nBaro = baroQ.filter((h, i) => Number.isFinite(h) && ground[i]).length;
        const med = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : NaN; };
        const ele = new Array(pts.length).fill(NaN);
        let info = { method: 'pointwise', offset: 0, weights: null, agreement: null, nBaro, nDem: demH.filter(Number.isFinite).length };
        if (nBaro >= Math.max(3, pts.length * 0.5)) {
            const pr = med(pts.map(p => p.p));
            const k = A.metersPerHpa(pr, 1013.25);
            const qs = med(pts.map(p => { const q = qnhAt(altData, p.t, p.lat, p.lon); return q ? q.sigma : NaN; }));
            const est = [{ id: 'baro', h: 0, sigma: Math.hypot(k * 1.0, k * (Number.isFinite(qs) ? qs : 1)) }];   // sensore ±1 hPa + QNH
            const dg = pts.map((p, i) => ground[i] ? gpsH[i] - baroQ[i] : NaN).filter(Number.isFinite);
            const dd = pts.map((p, i) => ground[i] ? demH[i] - baroQ[i] : NaN).filter(Number.isFinite);
            // campioni indipendenti: GPS circa uno ogni 15 s, terreno circa uno ogni 20 punti
            const span = (pts[pts.length - 1].t - pts[0].t) / 1000;
            if (dg.length >= 3) est.push({ id: 'gps', h: med(dg), sigma: Math.max(1, med(gpsS) / Math.sqrt(Math.max(1, Math.min(dg.length, span / 15)))) });
            if (dd.length >= 3) est.push({ id: 'dem', h: med(dd), sigma: Math.max(2, 5 / Math.sqrt(Math.max(1, dd.length / 20))) });
            const c = A.combine(est);
            const off = c ? c.h : 0;
            pts.forEach((p, i) => { ele[i] = flight[i] ? gpsH[i] : (Number.isFinite(baroQ[i]) ? baroQ[i] + off : gpsH[i]); });
            info = Object.assign(info, { method: 'baro', offset: off, sigma: c ? c.sigma : NaN, weights: c ? Object.fromEntries(c.weights.map(x => [x.id, x.w])) : null, agreement: c ? c.agreement : null });
        } else {
            pts.forEach((p, i) => {
                const e = [{ id: 'gps', h: gpsH[i], sigma: gpsS[i] }];
                if (!flight[i] && Number.isFinite(demH[i])) e.push({ id: 'dem', h: demH[i], sigma: Math.hypot(5, 0.15 * (p.hAcc || 10)) });
                const c = A.combine(e.filter(x => Number.isFinite(x.h)));
                ele[i] = c ? c.h : gpsH[i];
            });
        }
        return { ele, flight, demH, info };
    }

    /**
     * Velocità verticale (m/s) di ogni punto: retta ai minimi quadrati sugli ultimi winMs (finestra mobile, O(n)).
     * src: 'baro' (pressione, QNH fisso), 'gps' (quota GPS), 'combined' (quota della traccia).
     */
    function vsSeries(pts, src, winMs, geoidN) {
        const h = pts.map(p => src === 'baro' ? baroRel(p) : src === 'gps' ? gpsAltitude(p, geoidN) : p.ele);
        const out = new Array(pts.length).fill(NaN);
        if (!pts.length) return out;
        const t0 = pts[0].t;
        let a = 0, n = 0, st = 0, sh = 0, stt = 0, sth = 0;
        const add = (i, sgn) => { const t = (pts[i].t - t0) / 1000; n += sgn; st += sgn * t; sh += sgn * h[i]; stt += sgn * t * t; sth += sgn * t * h[i]; };
        for (let i = 0; i < pts.length; i++) {
            if (Number.isFinite(h[i])) add(i, 1);
            while (a < i && pts[a].t < pts[i].t - winMs) { if (Number.isFinite(h[a])) add(a, -1); a++; }
            let first = a;
            while (first < i && !Number.isFinite(h[first])) first++;
            const span = pts[i].t - pts[first].t;
            if (n >= 3 && span >= Math.min(2000, winMs * 0.4)) {
                // ricentrare evita la perdita di precisione sulle somme lunghe
                const tm = st / n, den = stt - n * tm * tm;
                if (den > 1e-6) out[i] = (sth - tm * sh) / den;
            }
        }
        return out;
    }
    /** Accelerazione GPS di ogni punto (m/s²: [long, lat, vert, totale]) con gli ultimi secondi (come il riquadro) */
    function accelSeries(pts) {
        const L = root.SkyLiveAlt && root.SkyLiveAlt.calc;
        if (!L) return pts.map(() => [NaN, NaN, NaN, NaN]);
        let a = 0;
        return pts.map((p, i) => {
            while (a < i && pts[a].t < p.t - 6000) a++;
            const w = pts.slice(a, i + 1);
            return L.accelGps(w.map(x => x.t), w.map(x => x.speed), w.map(x => x.course), w.map(x => Number.isFinite(x.msl) ? x.msl : x.alt), p.t);
        });
    }
    function accelStats(pts, acc) {
        const g = acc.map(x => x[3]).filter(Number.isFinite), gl = pts.map(p => p.gl).filter(Number.isFinite), dyn = pts.map(p => p.dyn).filter(Number.isFinite);
        if (!g.length && !gl.length) return null;
        return { maxGps: g.length ? Math.max(...g) : NaN, maxLoad: gl.length ? Math.max(...gl) : NaN, minLoad: gl.length ? Math.min(...gl) : NaN, maxDyn: dyn.length ? Math.max(...dyn) : NaN };
    }
    function vsStats(vs) {
        const v = vs.filter(Number.isFinite);
        if (!v.length) return null;
        const up = v.filter(x => x > 0.003);
        return { maxUp: Math.max(...v), maxDown: Math.min(...v), avgUp: up.length ? up.reduce((a, b) => a + b, 0) / up.length : 0 };
    }

    // ---------------------------------------------------------------- app sospesa o GPS senza segnale?
    // Battiti ogni 5 s indipendenti dal GPS: [ora, elapsedRealtime, uptimeMillis, satelliti visti, usati, GPS acceso,
    // schermo acceso, batteria senza restrizioni, livello risparmio (0 spento, 1 standard, 2 massimo)].
    // elapsedRealtime avanza anche quando il processore dorme, uptimeMillis no: la differenza è il sonno.
    const BEAT_MS = 5000;
    // Dalla 2.3 il battito ha anche: età dell'ultimo aggiornamento dei satelliti, età dell'ultimo fix, motore GNSS
    // acceso (1) / fermato (0), limiti GPS del risparmio energetico. Nei battiti della 2.2 questi campi mancano.
    const num2 = v => (v === undefined || v === null || Number.isNaN(+v)) ? NaN : +v;
    const fromBeat = a => ({ t: +a[0], el: +a[1], up: +a[2], vis: +a[3], used: +a[4], gps: +a[5], screen: +a[6], unr: +a[7], saver: +a[8],
                             gnssAge: num2(a[9]), fixAge: num2(a[10]), gnssRun: num2(a[11]), locMode: num2(a[12]) });
    const SYSTEM_CAUSES = ['frozen', 'gpsoff', 'blocked', 'held'];
    const CAUSE_LABELS = { frozen: 'app congelata dal sistema', gpsoff: 'posizione disattivata', blocked: 'GPS fermato dal sistema (app attiva)',
                           held: 'posizioni trattenute dal sistema (satelliti agganciati)', nosignal: 'senza segnale', weak: 'segnale debole (fix troppo imprecisi)', unknown: 'non determinabile (dati della 2.2)' };
    // Causa di ogni intervallo tra due battiti, osservata DURANTE l'intervallo (battito finale).
    function causeIntervals(beats, opts) {
        opts = opts || {};
        if (!beats || !beats.length) return null;
        const out = [];
        const add = (a, b, c) => {
            if (b - a < 500) return;
            const last = out[out.length - 1];
            if (last && last[2] === c && a - last[1] < 1500) last[1] = Math.max(last[1], b); else out.push([a, b, c]);
        };
        const ivl = opts.intervalMs || 1000;
        if (opts.startedAt && beats[0].t - opts.startedAt > 2.5 * BEAT_MS) add(opts.startedAt + BEAT_MS, beats[0].t, 'frozen');
        for (let i = 1; i < beats.length; i++) {
            const a = beats[i - 1], b = beats[i], dWall = b.t - a.t;
            if (dWall > 2.5 * BEAT_MS) { add(a.t, a.t + BEAT_MS, causeOf(b, BEAT_MS, ivl)); add(a.t + BEAT_MS, b.t, 'frozen'); continue; }
            const sleep = (b.el - a.el) - (b.up - a.up);
            add(a.t, b.t, sleep > 0.5 * dWall ? 'frozen' : causeOf(b, dWall, ivl));
        }
        const last = beats[beats.length - 1];
        if (opts.end && opts.end - last.t > 2.5 * BEAT_MS) add(last.t + BEAT_MS, opts.end, 'frozen');
        const cuts = (opts.pauses || []).map(([a, b]) => [a, b || opts.end || Infinity]);
        return out.flatMap(([a, b, c]) => subtractIntervals([[a, b]], cuts).map(([x, y]) => [x, y, c]));
    }
    // dWall = durata dell'intervallo, ivl = intervallo GPS richiesto (ms)
    function causeOf(b, dWall, ivl) {
        dWall = dWall || BEAT_MS; ivl = ivl || 1000;
        if (b.gps === 0) return 'gpsoff';
        if (!Number.isFinite(b.gnssAge)) return 'unknown';                              // battito della 2.2
        // un fix è arrivato durante l'intervallo: il GPS funziona, i punti sono scartati dai filtri (precisione)
        if (Number.isFinite(b.fixAge) && b.fixAge >= 0 && b.fixAge < Math.max(dWall, ivl + 1000)) return 'weak';
        // il motore GNSS è fermo, o i satelliti non si aggiornano più (di norma ogni secondo)
        if (b.gnssRun === 0 || b.gnssAge < 0 || b.gnssAge > Math.max(7000, 2.5 * ivl)) return 'blocked';
        if (b.used >= 4) return 'held';                                                  // satelliti agganciati ma nessun fix consegnato
        return 'nosignal';
    }
    function subtractIntervals(list, cuts) {
        let out = list.map(x => x.slice());
        cuts.forEach(([c0, c1]) => {
            const next = [];
            out.forEach(([a, b]) => {
                if (c1 <= a || c0 >= b) { next.push([a, b]); return; }
                if (c0 > a) next.push([a, c0]);
                if (c1 < b) next.push([c1, b]);
            });
            out = next;
        });
        return out.filter(([a, b]) => b - a >= 1000);
    }
    function intersectIntervals(a, b) {
        const out = [];
        a.forEach(([a0, a1]) => b.forEach(([b0, b1]) => { const lo = Math.max(a0, b0), hi = Math.min(a1, b1); if (hi - lo >= 1000) out.push([lo, hi]); }));
        return out;
    }
    // Periodi interrotti dal sistema (qualsiasi causa gialla), uniti. null se il percorso non ha battiti.
    function suspendedIntervals(beats, opts) {
        const c = causeIntervals(beats, opts);
        if (!c) return null;
        const out = [];
        c.filter(x => SYSTEM_CAUSES.includes(x[2])).forEach(([x, y]) => {
            const last = out[out.length - 1];
            if (last && x - last[1] < 1500) last[1] = Math.max(last[1], y); else out.push([x, y]);
        });
        return out.filter(([x, y]) => y - x >= 1000);
    }
    // Condizioni energetiche prevalenti durante la registrazione
    function conditionsOf(beats) {
        const bs = (beats || []).filter(b => Number.isFinite(b.unr) && b.unr >= 0);
        if (!bs.length) return null;
        const count = f => { const m = new Map(); bs.forEach(b => m.set(f(b), (m.get(f(b)) || 0) + 1)); return [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]; };
        return { unrestricted: count(b => b.unr === 1), saver: count(b => b.saver), screenOffPct: bs.filter(b => b.screen === 0).length / bs.length * 100 };
    }

    // ---------------------------------------------------------------- statistiche
    function stats(proc, opts) {
        opts = opts || {};
        const S = proc.settings, pts = proc.points;
        const startedAt = opts.startedAt || (pts[0] ? pts[0].t : 0);
        const end = Math.max(opts.now || 0, pts.length ? pts[pts.length - 1].t : startedAt);
        const pauseTime = proc.pauses.reduce((s, [a, b]) => s + Math.max(0, Math.min(b || end, end) - Math.max(a, startedAt)), 0);
        const out = { distance: 0, elapsed: Math.max(0, end - startedAt - pauseTime), total: Math.max(0, end - startedAt), pauseTime,
                      moving: 0, max: 0, gain: 0, loss: 0, gaps: [], gapTime: 0, n: pts.length, autoPauseTime: 0 };
        // periodi senza GPS (non in pausa)
        const holes = [];
        const firstT = pts.length ? pts[0].t : end;
        if (firstT - startedAt > proc.gapMs) holes.push([startedAt, firstT]);
        for (let i = 1; i < pts.length; i++) if (pts[i].newSeg) holes.push([pts[i - 1].t, pts[i].t]);
        if (pts.length && end - pts[pts.length - 1].t > proc.gapMs && opts.live) holes.push([pts[pts.length - 1].t, end]);
        holes.forEach(([a, b]) => {
            let free = b - a;
            proc.pauses.forEach(([pa, pb]) => { free -= Math.max(0, Math.min(b, pb || end) - Math.max(a, pa)); });
            if (free > proc.gapMs) { out.gaps.push({ from: a, to: b }); out.gapTime += free; }
        });
        // classificazione dei buchi: interrotto dal sistema (giallo) o senza segnale con GPS attivo (rosso)
        const beats = (opts.beats || []).map(b => Array.isArray(b) ? fromBeat(b) : b);
        const causes = causeIntervals(beats, { startedAt, end, pauses: proc.pauses, intervalMs: S.intervalS * 1000 });
        out.classified = !!causes;
        out.legacy = !!causes && beats.some(b => !Number.isFinite(b.gnssAge));
        const holeList = subtractIntervals(out.gaps.map(g => [g.from, g.to]), proc.pauses.map(([a, b]) => [a, b || end]));
        out.causeTime = {};
        out.suspended = []; out.noSignal = [];
        if (causes) {
            const inHoles = [];
            holeList.forEach(([h0, h1]) => {
                const parts = causes.flatMap(([a, b, c]) => intersectIntervals([[h0, h1]], [[a, b]]).map(([x, y]) => ({ from: x, to: y, cause: c })));
                // l'ultimo tratto del buco contiene il fix che lo chiude: non è «fix imprecisi», vale la causa precedente
                const last = parts[parts.length - 1];
                if (parts.length > 1 && last.cause === 'weak' && h1 - last.to < 1500) last.cause = parts[parts.length - 2].cause;
                inHoles.push(...parts);
            });
            inHoles.forEach(g => { out.causeTime[g.cause] = (out.causeTime[g.cause] || 0) + g.to - g.from; });
            out.suspended = inHoles.filter(g => SYSTEM_CAUSES.includes(g.cause));
            const covered = inHoles.map(g => [g.from, g.to]);
            // parti dei buchi non coperte da battiti: senza informazioni, si considerano senza segnale
            const rest = subtractIntervals(holeList, covered).filter(([a, b]) => b - a > 3000).map(([from, to]) => ({ from, to, cause: 'nosignal' }));
            out.noSignal = inHoles.filter(g => !SYSTEM_CAUSES.includes(g.cause)).concat(rest).filter(g => g.to - g.from > 1000);
        }
        out.suspendedTime = out.suspended.reduce((s, g) => s + g.to - g.from, 0);
        out.noSignalTime = out.noSignal.reduce((s, g) => s + g.to - g.from, 0);
        if (out.noSignal.length) {
            const inNs = beats.filter(b => out.noSignal.some(g => b.t >= g.from && b.t <= g.to) && b.vis >= 0);
            const med = arr => { const v = arr.slice().sort((x, y) => x - y); return v[v.length >> 1]; };
            if (inNs.length) out.noSignalSats = { used: med(inNs.map(b => b.used)), visible: med(inNs.map(b => b.vis)), gpsOff: inNs.some(b => b.gps === 0) };
        }
        out.conditions = conditionsOf(beats);
        const speeds = [];
        let ref = NaN;
        const threshold = proc.elevationSource === 'gps' ? 5 : 1.5;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i], prev = pts[i - 1];
            if (prev && !p.newSeg && !p.auto) {
                const d = distanceM(prev, p);
                if (p.v * 3.6 >= S.minSpeedKmh) { out.distance += d; out.moving += p.t - prev.t; }
            }
            if (Number.isFinite(p.vShow) && !p.auto) speeds.push(p.vShow);
            if (Number.isFinite(p.ele)) {
                if (!Number.isFinite(ref)) ref = p.ele;
                else if (p.ele - ref >= threshold) { out.gain += p.ele - ref; ref = p.ele; }
                else if (ref - p.ele >= threshold) { out.loss += ref - p.ele; ref = p.ele; }
            }
        }
        out.autoPauseTime = proc.autoPauses.reduce((s, [a, b]) => s + (b - a), 0);
        for (let i = 1; i < speeds.length - 1; i++) out.max = Math.max(out.max, [speeds[i - 1], speeds[i], speeds[i + 1]].sort((a, b) => a - b)[1]);
        if (speeds.length && speeds.length < 3) out.max = Math.max(...speeds);
        out.avg = out.elapsed > 0 ? out.distance / (out.elapsed / 1000) : 0;
        out.avgMoving = out.moving > 0 ? out.distance / (out.moving / 1000) : 0;
        const lastP = pts[pts.length - 1];
        out.altitude = lastP ? lastP.ele : NaN;
        out.elevationSource = proc.elevationSource;
        return out;
    }

    // Serie per il grafico: [t, km/h, tipo] con tipo '' (dato), 'gap' (senza GPS: zero), 'pause' (in pausa: zero)
    function speedSeries(proc, opts) {
        opts = opts || {};
        const s = [], pts = proc.points;
        const startedAt = opts.startedAt || (pts[0] && pts[0].t);
        const zero = (a, b, kind) => { if (b - a > 2000) s.push([a + 1000, 0, kind], [b - 1000, 0, kind]); };
        const kindBetween = (a, b) => proc.pauses.some(([pa, pb]) => pa < b && (pb || Infinity) > a) ? 'pause' : 'gap';
        if (pts.length && pts[0].t - startedAt > proc.gapMs) zero(startedAt, pts[0].t, kindBetween(startedAt, pts[0].t));
        pts.forEach((p, i) => {
            if (i && p.newSeg) zero(pts[i - 1].t, p.t, kindBetween(pts[i - 1].t, p.t));
            if (p.auto) s.push([p.t, 0, 'auto']);
            else if (Number.isFinite(p.vShow)) s.push([p.t, p.vShow * 3.6, '']);
        });
        if (pts.length && opts.now && opts.now - pts[pts.length - 1].t > proc.gapMs) zero(pts[pts.length - 1].t, opts.now, opts.paused ? 'pause' : 'gap');
        return s;
    }

    function toGpx(proc, opts) {
        opts = opts || {};
        const S = proc.settings, X = S.extras;
        const esc = x => String(x).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
        const segs = [];
        proc.points.forEach(p => { if (p.newSeg || !segs.length) segs.push([]); segs[segs.length - 1].push(p); });
        const pt = p => {
            const tpx = [], sg = [];
            const vs0 = Number.isFinite(p.vShow) ? p.vShow : p.speed;
            if (X.speed && Number.isFinite(vs0)) tpx.push(`<gpxtpx:speed>${vs0.toFixed(2)}</gpxtpx:speed>`);
            if (X.course && Number.isFinite(p.course)) tpx.push(`<gpxtpx:course>${p.course.toFixed(1)}</gpxtpx:course>`);
            if (X.acc && Number.isFinite(p.hAcc)) sg.push(`<sg:hacc>${p.hAcc.toFixed(1)}</sg:hacc>`);
            if (X.acc && Number.isFinite(p.vAcc)) sg.push(`<sg:vacc>${p.vAcc.toFixed(1)}</sg:vacc>`);
            if (X.acc && Number.isFinite(p.speedAcc)) sg.push(`<sg:speedacc>${p.speedAcc.toFixed(2)}</sg:speedacc>`);
            if (X.sats && Number.isFinite(p.satsL5)) sg.push(`<sg:satsl5>${p.satsL5}</sg:satsl5>`);
            if (X.pressure && Number.isFinite(p.p)) sg.push(`<sg:pressure>${p.p.toFixed(2)}</sg:pressure>`);
            if (Number.isFinite(p.vs)) sg.push(`<sg:vspeed>${p.vs.toFixed(3)}</sg:vspeed>`);   // velocità verticale (m/s)
            if (p.acc && Number.isFinite(p.acc[3])) sg.push(`<sg:accel>${p.acc[3].toFixed(2)}</sg:accel>`);   // accelerazione GPS totale (m/s²)
            if (Number.isFinite(p.gl)) sg.push(`<sg:gload>${p.gl.toFixed(3)}</sg:gload>`);                    // fattore di carico (g)
            if (Number.isFinite(p.dyn)) sg.push(`<sg:dynacc>${p.dyn.toFixed(2)}</sg:dynacc>`);                // accelerazione dinamica (m/s²)
            if (p.flight) sg.push('<sg:flight>1</sg:flight>');
            const sig = X.signal && opts.signalAt ? opts.signalAt(p.t) : null;                                // rete mobile: la lettura più vicina nel tempo
            if (sig) {
                const c = sig.c;
                sg.push(`<sg:coverage>${sig.cov}</sg:coverage>`, `<sg:net>${esc(sig.label)}</sg:net>`);
                if (sig.op) sg.push(`<sg:operator>${esc(sig.op)}</sg:operator>`);
                if (c && Number.isFinite(c.dbm)) sg.push(`<sg:dbm>${c.dbm}</sg:dbm>`);
                if (c && Number.isFinite(c.lvl)) sg.push(`<sg:level>${c.lvl + 1}</sg:level>`);                          // da 1 (pessimo) a 5 (ottimo)
                if (c && Number.isFinite(c.q)) sg.push(`<sg:quality>${c.q}</sg:quality>`);
                if (c && Number.isFinite(c.snr)) sg.push(`<sg:snr>${c.snr}</sg:snr>`);
                if (c && c.band) sg.push(`<sg:band>${esc(c.band)}</sg:band>`);
                if (sig.cell) sg.push(`<sg:cell>${esc(sig.cell)}</sg:cell>`);
            }
            const ext = tpx.length || sg.length ? `<extensions>${tpx.length ? `<gpxtpx:TrackPointExtension>${tpx.join('')}</gpxtpx:TrackPointExtension>` : ''}${sg.join('')}</extensions>` : '';
            return `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${Number.isFinite(p.ele) ? `<ele>${p.ele.toFixed(1)}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time>${X.sats && Number.isFinite(p.sats) ? `<sat>${p.sats}</sat>` : ''}${ext}</trkpt>`;
        };
        const first = proc.points[0], cov = X.signal && opts.signalAt ? coverageOf(proc.points, opts.signalAt) : null;
        // in testa al file: come leggere la copertura e quanto tempo c'è stato con ogni rete
        const meta = cov && cov.list.length ? `
    <extensions>
      <sg:coveragelegend>${root.SkyCells.COVERAGE.join(' ')}</sg:coveragelegend>
      <sg:coverageinterval>${S.signalEveryS || 10}</sg:coverageinterval>
${cov.list.map(([k, v]) => `      <sg:coveragesummary type="${k}" percent="${(v * 100).toFixed(1)}"/>`).join('\n')}
    </extensions>` : '';
        const wpts = (X.sites && opts.sites || []).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon)).map(s => `  <wpt lat="${s.lat.toFixed(6)}" lon="${s.lon.toFixed(6)}"><name>${esc(s.title)}</name><desc>${esc(s.text)}</desc><sym>Short Tower</sym><type>antenna</type>`
            + `<extensions><sg:site>${esc(s.props.codice)}</sg:site><sg:operator>${esc(s.props.operatore)}</sg:operator><sg:generation>${esc(s.props.generazione)}G</sg:generation><sg:error>${Math.round(s.r || 0)}</sg:error><sg:confirmed>${s.props.confermata ? 1 : 0}</sg:confirmed></extensions></wpt>\n`).join('');
        return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="SkyGuardian${opts.version ? ' ' + esc(opts.version) : ''}" xmlns="http://www.topografix.com/GPX/1/1"
     xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2" xmlns:sg="https://skyguardian.app/gpx/1">
  <metadata><name>${esc(opts.name || 'Percorso')}</name>
    <desc>${esc(`Profilo ${profileLabel(S)}; intervallo ${S.intervalS} s; distanza minima ${S.minDistanceM} m; precisione massima ${S.maxHAcc} m; quota ${proc.elevationSource}; velocità verticale (sg:vspeed, m/s) da ${S.vs.src} su ${S.vs.win / 1000} s`)}</desc>
    <time>${new Date(first ? first.t : Date.now()).toISOString()}</time>${meta}</metadata>
${wpts}  <trk><name>${esc(opts.name || 'Percorso')}</name>
${segs.map(s => `    <trkseg>\n${s.map(pt).join('\n')}\n    </trkseg>`).join('\n')}
  </trk>
</gpx>
`;
    }

    // File di recupero nativo (TrackStore): righe S,/T,/H,/P,/R, e F, (percorso concluso dal widget o dalla notifica)
    function parseRecovered(lines) {
        let startedAt = 0, background = false, settings = {}, finishedAt = 0;
        const points = [], pauses = [], beats = [], signals = [];
        (lines || []).forEach(l => {
            const parts = l.split(',');
            if (parts[0] === 'S') { startedAt = +parts[1]; background = parts[2] === '1'; try { settings = JSON.parse(parts.slice(3).join(',')); } catch (e) { /* ignora */ } }
            else if (parts[0] === 'T') points.push(parts.slice(1).map(v => v === '' ? null : +v));
            else if (parts[0] === 'H') beats.push(parts.slice(1).map(Number));
            else if (parts[0] === 'C') { const r = root.SkyCells && root.SkyCells.parseTrackLine(l); if (r) signals.push(r); }
            else if (parts[0] === 'P') pauses.push([+parts[1], 0]);
            else if (parts[0] === 'R' && pauses.length) pauses[pauses.length - 1][1] = +parts[1];
            else if (parts[0] === 'F') finishedAt = +parts[1];
        });
        pauses.forEach(p => { if (!p[1] && finishedAt) p[1] = finishedAt; });
        return { startedAt, background, settings, points, pauses, beats, signals, finished: finishedAt > 0, finishedAt };
    }

    /**
     * Righe del segnale → funzione ora → { c (cella), label, cov (copertura), op, cell } o null se non c'è una lettura vicina:
     * entro 15 s o, con letture più rade (registrazione insieme alle antenne), entro un intervallo
     */
    function signalLookup(rows, everyS) {
        const C = root.SkyCells;
        if (!C || !rows || !rows.length) return null;
        const list = rows.map(C.trackSignal).filter(Boolean).sort((a, b) => a.t - b.t);
        if (!list.length) return null;
        const age = Math.max(15, +everyS || 0) * 1000;
        return t => { const s = C.signalAt(list, t, age); return s ? { c: s.c, label: s.c ? C.netLabel(s.net, s.c) : 'nessuna', cov: C.coverage(s.net, s.c), op: s.c && s.c.mcc ? C.operator(s.c.mcc, s.c.mnc) : '', cell: s.c ? C.cellKey(s.c) : '' } : null; };
    }
    /** Quota di tempo con ogni tipo di rete lungo il percorso: { list: [[tipo, 0…1]], known (quota dei punti con una lettura) } */
    function coverageOf(points, at) {
        const ms = {}; let tot = 0, known = 0;
        points.forEach((p, i) => {
            const dt = i && !p.newSeg ? p.t - points[i - 1].t : 0, s = at(p.t);
            tot += dt;
            if (s) { ms[s.cov] = (ms[s.cov] || 0) + Math.max(dt, 1); known += Math.max(dt, 1); }
        });
        return { list: root.SkyCells.COVERAGE.filter(k => ms[k]).map(k => [k, ms[k] / known]), known: tot ? Math.min(1, known / tot) : 0 };
    }

    const pct = v => (v > 0 && v < 0.01 ? '<1%' : `${Math.round(v * 100)}%`);
    const covName = k => (k === 'NESSUNA' ? 'Nessun segnale' : k);
    /** Striscia con la quota di tempo per tipo di rete: colore e nome insieme */
    function coverageBar(list) {
        const C = root.SkyCells;
        if (!C || !list || !list.length) return '';
        return `<div class="mt-1.5"><div class="flex h-2 gap-0.5" aria-hidden="true">${list.map(([k, v]) => `<i class="rounded-sm" style="flex:${Math.max(v, 0.015)};background:${C.COVERAGE_COLORS[k]}"></i>`).join('')}</div><div class="flex flex-wrap gap-x-3 text-xs text-slate-300 mt-1">${list.map(([k, v]) => `<span class="inline-flex items-center gap-1 whitespace-nowrap"><i class="inline-block w-2 h-2 rounded-full" style="background:${C.COVERAGE_COLORS[k]}"></i>${covName(k)} ${pct(v)}</span>`).join('')}</div></div>`;
    }
    const fmtDuration = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const fmtPace = mps => { if (!(mps > 0.3)) return '—'; const sPerKm = 1000 / mps; return `${Math.floor(sPerKm / 60)}:${String(Math.round(sPerKm % 60)).padStart(2, '0')} min/km`; };
    const speedOf = kmh_ => (root.SkyUnits ? root.SkyUnits.speed(kmh_) : kmh_);
    const speedU = () => (root.SkyUnits ? root.SkyUnits.speedU() : 'km/h');
    const kmh = (mps, d) => speedOf(mps * 3.6).toLocaleString('it-IT', { minimumFractionDigits: d === undefined ? 1 : d, maximumFractionDigits: d === undefined ? 1 : d });

    // ---------------------------------------------------------------- curve di livello
    // Quote dai tile "Terrarium" (PNG: quota = R*256 + G + B/256 - 32768)
    const terrariumElevation = (r, g, b) => r * 256 + g + b / 256 - 32768;
    const contourInterval = z => z >= 14 ? 10 : z >= 13 ? 20 : z >= 12 ? 50 : z >= 10 ? 100 : 200;
    // Marching squares su una griglia w×h di quote: segmenti [x1,y1,x2,y2,quota] per ogni curva multipla di step
    function contourSegments(grid, w, h, step) {
        const out = [];
        for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
            const a = grid[y * w + x], b = grid[y * w + x + 1], c = grid[(y + 1) * w + x + 1], d = grid[(y + 1) * w + x];
            const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
            for (let L = Math.ceil(lo / step) * step; L <= hi; L += step) {
                if (L === lo && L === hi) continue;
                const idx = (a >= L ? 8 : 0) | (b >= L ? 4 : 0) | (c >= L ? 2 : 0) | (d >= L ? 1 : 0);
                if (idx === 0 || idx === 15) continue;
                const t = (p, q) => (p === q ? 0.5 : (L - p) / (q - p));
                const top = [x + t(a, b), y], right = [x + 1, y + t(b, c)], bottom = [x + t(d, c), y + 1], left = [x, y + t(a, d)];
                const seg = (p1, p2) => out.push([p1[0], p1[1], p2[0], p2[1], L]);
                switch (idx) {
                    case 1: case 14: seg(left, bottom); break;
                    case 2: case 13: seg(bottom, right); break;
                    case 3: case 12: seg(left, right); break;
                    case 4: case 11: seg(top, right); break;
                    case 6: case 9: seg(top, bottom); break;
                    case 7: case 8: seg(left, top); break;
                    case 5: seg(left, top); seg(bottom, right); break;
                    case 10: seg(top, right); seg(left, bottom); break;
                }
            }
        }
        return out;
    }

    const SAVER_LABELS = ['spento', 'Standard', 'Massimo'];
    const calc = { posSpeed, accelSeries, accelStats, VS_WINDOWS, M_TO_FT, FT_MIN_PER_MS, flightFlags, qnhAt, demAt, fullAltitudes, vsSeries, vsStats, GAP_MS, BEAT_MS, SAVER_LABELS, SYSTEM_CAUSES, CAUSE_LABELS, causeIntervals, causeOf, fromBeat, subtractIntervals, intersectIntervals, suspendedIntervals, conditionsOf, DEFAULTS, PROFILES, terrariumElevation, contourInterval, contourSegments, settingsFor, normalizeSettings, distanceM, fromArray, toArray, speedSigma, gpsAltitude,
                   process, stats, speedSeries, toGpx, parseRecovered, signalLookup, coverageOf, pickProfile, profileSummary, profileLabel, fmtDuration, fmtPace, kmh };

    // =====================================================================
    // ARCHIVIO (IndexedDB)
    // =====================================================================
    function openArchive() {
        return new Promise((resolve, reject) => {
            if (!root.indexedDB) { reject(new Error('IndexedDB non disponibile')); return; }
            const r = root.indexedDB.open('skyguardian-tracks', 1);
            r.onupgradeneeded = () => { r.result.createObjectStore('tracks', { keyPath: 'id' }); };
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
    }
    async function archiveOp(mode, fn) {
        const db = await openArchive();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('tracks', mode), st = tx.objectStore('tracks');
            const req = fn(st);
            tx.oncomplete = () => { db.close(); resolve(req && req.result); };
            tx.onerror = () => { db.close(); reject(tx.error); };
        });
    }
    const archive = {
        list: () => archiveOp('readonly', st => st.getAll()).then(a => (a || []).map(({ points, ...rest }) => rest).sort((x, y) => y.startedAt - x.startedAt)),
        get: id => archiveOp('readonly', st => st.get(id)),
        put: rec => archiveOp('readwrite', st => st.put(rec)),
        remove: id => archiveOp('readwrite', st => st.delete(id)),
    };

    // =====================================================================
    // CURVE DI LIVELLO (usate anche dalla mappa di «Reti mobili»)
    // =====================================================================
    // Curve di livello calcolate dai tile di quota Terrarium (DEM SRTM/Copernicus, AWS Open Data).
    // Disegnate alla risoluzione dello schermo e ricalcolate a ogni zoom (oltre lo zoom 15 dei dati si
    // interpola la quota): niente ingrandimenti sgranati. La quota è ammorbidita alla risoluzione reale
    // del dato (~30 m) per avere linee morbide invece che a gradini.
    function contourLayer(L) {
        const dems = new Map();
        function loadDem(z, x, y) {
            const key = `${z}/${x}/${y}`;
            if (dems.has(key)) return dems.get(key);
            const pr = new Promise(resolve => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    try {
                        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
                        const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, 256, 256);
                        const d = cx.getImageData(0, 0, 256, 256).data;
                        const raw = new Float32Array(256 * 256);
                        for (let i = 0; i < raw.length; i++) raw[i] = terrariumElevation(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
                        // risoluzione del dato ~30 m: sfocatura gaussiana di conseguenza
                        const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / 2 ** z))) * 180 / Math.PI;
                        const mPerPx = 156543.03 * Math.cos(lat * Math.PI / 180) / 2 ** z;
                        resolve(blurDem(raw, 256, Math.max(1.2, Math.min(4, 0.6 * 30 / mPerPx))));
                    } catch (e) { resolve(null); }
                };
                img.onerror = () => resolve(null);
                img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
            });
            dems.set(key, pr);
            if (dems.size > 80) dems.delete(dems.keys().next().value);
            return pr;
        }
        const Layer = L.GridLayer.extend({
            createTile(coords, done) {
                const dpr = Math.min(window.devicePixelRatio || 1, 3);
                const tile = document.createElement('canvas');
                tile.width = tile.height = Math.round(256 * dpr);
                tile.style.width = tile.style.height = '256px';
                const zData = Math.min(coords.z, 15), k = 2 ** (coords.z - zData);
                loadDem(zData, Math.floor(coords.x / k), Math.floor(coords.y / k)).then(dem => {
                    if (dem) { try { drawContours(tile, dem, coords, k, dpr); } catch (e) { /* ignora */ } }
                    done(null, tile);
                });
                return tile;
            },
        });
        return new Layer({ maxZoom: 19, opacity: 1, attribution: 'Curve: DEM Terrarium (AWS)' });
    }
    function blurDem(src, n, sigma) {
        const r = Math.ceil(sigma * 2.5), kern = [];
        let sum = 0;
        for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); kern.push(v); sum += v; }
        kern.forEach((v, i) => { kern[i] = v / sum; });
        const tmp = new Float32Array(n * n), out = new Float32Array(n * n);
        const clampI = i => i < 0 ? 0 : i >= n ? n - 1 : i;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
            let v = 0; for (let i = -r; i <= r; i++) v += src[y * n + clampI(x + i)] * kern[i + r]; tmp[y * n + x] = v;
        }
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
            let v = 0; for (let i = -r; i <= r; i++) v += tmp[clampI(y + i) * n + x] * kern[i + r]; out[y * n + x] = v;
        }
        return out;
    }
    function drawContours(tile, dem, coords, k, dpr) {
        const G = 97, cells = G - 1;                     // griglia di campionamento: ~2,7 px per cella
        const span = 256 / k;                            // porzione del tile di quota coperta da questo tile
        const ox = (coords.x % k) * span, oy = (coords.y % k) * span;
        const sample = (sx, sy) => {
            const x = Math.max(0, Math.min(254.999, sx - 0.5)), y = Math.max(0, Math.min(254.999, sy - 0.5));
            const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
            const a = dem[y0 * 256 + x0], b = dem[y0 * 256 + x0 + 1], c = dem[(y0 + 1) * 256 + x0], d = dem[(y0 + 1) * 256 + x0 + 1];
            return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
        };
        const g = new Float32Array(G * G);
        for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) g[j * G + i] = sample(ox + i / cells * span, oy + j / cells * span);
        const iv = contourInterval(coords.z);
        const segs = contourSegments(g, G, G, iv);
        const ctx = tile.getContext('2d');
        const sc = tile.width / cells;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const isMajor = Lv => Math.round(Lv / iv) % 5 === 0;
        [[false, 'rgba(146,84,30,0.55)', 0.9], [true, 'rgba(120,53,15,0.85)', 1.6]].forEach(([major, color, lw]) => {
            ctx.strokeStyle = color; ctx.lineWidth = lw * dpr; ctx.beginPath();
            segs.forEach(([x1, y1, x2, y2, Lv]) => { if (isMajor(Lv) !== major) return; ctx.moveTo(x1 * sc, y1 * sc); ctx.lineTo(x2 * sc, y2 * sc); });
            ctx.stroke();
        });
        // etichette di quota sulle curve marcate (una per livello, vicino al centro del tile)
        if (coords.z >= 13) {
            const best = new Map();
            segs.forEach(sg => {
                if (!isMajor(sg[4])) return;
                const mx = (sg[0] + sg[2]) / 2 - cells / 2, my = (sg[1] + sg[3]) / 2 - cells / 2, d = mx * mx + my * my;
                if (!best.has(sg[4]) || d < best.get(sg[4]).d) best.set(sg[4], { d, sg });
            });
            ctx.font = `600 ${10 * dpr}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            best.forEach(({ sg }, Lv) => {
                const [x1, y1, x2, y2] = sg;
                let ang = Math.atan2(y2 - y1, x2 - x1);
                if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
                const cx = (x1 + x2) / 2 * sc, cy = (y1 + y2) / 2 * sc;
                if (cx < 20 * dpr || cy < 10 * dpr || cx > tile.width - 20 * dpr || cy > tile.height - 10 * dpr) return;
                ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
                ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.strokeText(String(Lv), 0, 0);
                ctx.fillStyle = 'rgba(120,53,15,1)'; ctx.fillText(String(Lv), 0, 0);
                ctx.restore();
            });
        }
    }

    // =====================================================================
    // PANNELLO
    // =====================================================================
    const SETTINGS_KEY = 'skyguardian.track.settings';
    const LEGACY_KEY = 'skyguardian.track.last';

    function createPanel(opts) {
        const el = opts.elements, plugin = opts.plugin || null;
        const geoidAt = opts.geoidAt || (() => NaN);
        const version = opts.version || '';
        const state = { altData: null, vsView: null, altBusy: null, open: false, tracking: false, paused: false, background: false, startedAt: 0, endedAt: 0, raw: [], pauses: [],
                        live: null, watchId: null, previewId: null, handles: [], map: null, layers: null, renderPending: false,
                        geoidN: NaN, viewing: null, settings: loadSettings(), power: null, archive: [] };

        function loadSettings() {
            let stored = null;
            try { stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch (e) { /* predefinite */ }
            const s = normalizeSettings(stored || settingsFor('walk'));
            if (!stored && root.SkyUnits && root.SkyUnits.cfg().length === 'ft') Object.assign(s.vs, { unit: 'ftmin', altUnit: 'ft' });
            return s;
        }
        function saveSettings() {
            try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { /* ignora */ }
            if (plugin && plugin.setSpeedSource) plugin.setSpeedSource({ src: normalizeSettings(state.settings).speedSrc }).catch(() => {});   // anche per i widget
        }
        const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

        function chip(text, color) {
            const c = { emerald: 'border-emerald-700 text-emerald-200 bg-emerald-950/40', amber: 'border-amber-700 text-amber-200 bg-amber-950/40',
                        slate: 'border-slate-600 text-slate-300 bg-slate-800/60', red: 'border-red-700 text-red-200 bg-red-950/40' }[color];
            return `<span class="inline-block text-[11px] px-2 py-0.5 rounded-full border ${c}">${text}</span>`;
        }

        // ---------- switch «Esegui in background» e controllo batteria ----------
        function bgOn() { return !!(plugin && el.bgSwitch.getAttribute('aria-checked') === 'true'); }
        function setBg(on) {
            el.bgSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
            el.bgSwitch.classList.toggle('bg-blue-600', on); el.bgSwitch.classList.toggle('bg-slate-600', !on);
            el.bgKnob.classList.toggle('translate-x-5', on);
            try { localStorage.setItem('skyguardian.track.bg', on ? '1' : '0'); } catch (e) { /* ignora */ }
            renderCaps();
            if (on) refreshPower();
        }
        el.bgSwitch.addEventListener('click', () => { if (!plugin || state.tracking) return; setBg(!bgOn()); });
        async function refreshPower() {
            if (!plugin) return;
            try { state.power = await plugin.powerStatus(); } catch (e) { state.power = null; }
            renderPower();
        }
        function renderPower() {
            if (!plugin || !bgOn() || !state.power) { el.power.innerHTML = ''; return; }
            const P = state.power;
            const row = (ok, text, btn) => `<div class="flex items-start gap-2"><span>${ok ? '✅' : '⚠️'}</span><div class="flex-1">${text}</div>${btn || ''}</div>`;
            const btn = (id, t) => `<button type="button" data-pw="${id}" class="shrink-0 text-[11px] px-2 py-0.5 rounded border border-slate-500 text-slate-100 hover:bg-slate-700">${t}</button>`;
            const samsung = /samsung/i.test(P.manufacturer || '');
            el.power.innerHTML = `<div class="bg-slate-900/60 border border-slate-700 rounded-lg p-3 space-y-1.5 text-[12px] text-slate-300">
                <div class="text-[11px] uppercase tracking-wide text-slate-400">Per registrare senza interruzioni</div>
                ${row(P.ignoringBatteryOptimizations, 'Batteria dell\'app: ' + (P.ignoringBatteryOptimizations ? '<b>Senza restrizioni</b>' : '<b>Ottimizzata</b> (Android può sospendere il GPS a schermo spento; per registrare: Senza restrizioni)'), btn('exempt', 'Scegli'))}
                ${row(!P.backgroundRestricted, samsung ? '«Consenti attività in background» nella scheda dell\'app (Batteria: <b>Senza restrizioni</b>)' : 'Attività in background consentita', btn('settings', 'Apri impostazioni'))}
                ${row(P.notifications, 'Notifiche (per vedere «SkyGuardian sta registrando» con Pausa e Ferma)', btn('settings', 'Apri impostazioni'))}
                <div class="flex items-start gap-2"><span>🔋</span><div class="flex-1">Risparmio energetico ${P.saverLevel === 2 ? '<b>attivo (MASSIMO)</b>' : P.powerSaveMode ? '<b>attivo (STANDARD)</b>' : '<b>non attivo</b>'}${samsung ? '. Con il risparmio Standard o Massimo SkyGuardian deve essere tra le app consentite e la sua batteria «Senza restrizioni»' : ''}. Il servizio con notifica e il processore sveglio continuano a registrare.</div>${btn('saver', 'Modifica')}</div>
                ${P.powerSaveMode && P.locationPowerSaveMode > 0 ? `<div class="flex items-start gap-2"><span>${[1, 2, 4].includes(P.locationPowerSaveMode) ? '⚠️' : '🛰️'}</span><div class="flex-1">Limite del GPS imposto dal risparmio energetico: <b>${({ 1: 'GPS spento a schermo spento', 2: 'posizione spenta a schermo spento', 3: 'posizione solo per l\'app in primo piano', 4: 'richieste di posizione rallentate a schermo spento' })[P.locationPowerSaveMode] || 'modalità ' + P.locationPowerSaveMode}</b>. ${[1, 2, 4].includes(P.locationPowerSaveMode) ? 'Con lo schermo spento la registrazione verrà quasi certamente interrotta (giallo nel grafico).' : 'Il servizio di registrazione con notifica conta come app in primo piano.'}</div></div>` : ''}
                ${P.fullGnssSupported ? '' : '<div class="text-[11px] text-slate-500">Tracciamento GNSS completo non disponibile (serve Android 12+).</div>'}
            </div>`;
            el.power.querySelectorAll('[data-pw]').forEach(b => b.addEventListener('click', async () => {
                try {
                    if (b.dataset.pw === 'exempt') await plugin.requestBatteryExemption();
                    else if (b.dataset.pw === 'saver') await plugin.openBatterySaverSettings();
                    else await plugin.openAppSettings();
                } catch (e) { say(e.message || String(e)); }
            }));
        }

        function renderCaps() {
            const chips = [];
            chips.push(plugin ? chip('📱 App Android: GPS nativo con velocità Doppler', 'emerald') : chip('🌍 Browser: GPS del dispositivo', 'slate'));
            if (version) chips.push(chip(`v${esc(version)}`, 'slate'));
            if (state.tracking && (state.trackSettings || {}).linked) chips.push(chip('🔗 Insieme alle antenne', 'emerald'));
            if (state.tracking) chips.push(state.paused ? chip('⏸ In pausa · GPS spento', 'slate') : state.background ? chip('🔔 Registra anche ad app chiusa', 'emerald') : chip(plugin ? '⚠️ Si ferma se chiudi l\'app' : '⚠️ Si ferma se lasci la pagina', 'amber'));
            el.caps.innerHTML = chips.join('');
            el.bgSwitch.disabled = !plugin || state.tracking;
            el.bgSwitch.classList.toggle('opacity-40', !plugin || state.tracking);
            el.bgNote.textContent = plugin
                ? (bgOn() ? 'Registra anche ad app chiusa e a schermo spento: notifica «SkyGuardian sta registrando» con Pausa e Ferma, processore tenuto sveglio. Ferma chiude tutto.' : 'Spento: se chiudi l\'app il GPS si ferma; quel periodo vale velocità zero e abbassa la media.')
                : 'Disponibile solo nell\'app Android. Nel browser il GPS si ferma se la pagina va in secondo piano.';
            renderPower();
        }

        // ---------- impostazioni avanzate ----------
        const FIELDS = [
            ['intervalS', 'Intervallo tra i punti', 's', 'Ogni quanti secondi registrare un punto (1 = massimo dettaglio).', 1, 120, 1],
            ['minDistanceM', 'Distanza minima tra i punti', 'm', 'Un nuovo punto solo dopo questi metri (0 = nessun limite).', 0, 500, 1],
            ['maxHAcc', 'Precisione minima del punto', 'm', 'Scarta i punti con errore di posizione maggiore.', 2, 500, 1],
            ['warmupAcc', 'Precisione per iniziare', 'm', 'Ignora i primi fix finché l\'errore non scende sotto questo valore.', 2, 500, 1],
            ['maxSpeedAccKmh', 'Errore di velocità ammesso', 'km/h', 'Oltre questo errore la velocità del punto non viene usata.', 0.2, 100, 0.1],
            ['minSpeedKmh', 'Velocità minima (in movimento)', 'km/h', 'Sotto questa velocità sei fermo: niente distanza né tempo in movimento.', 0, 50, 0.1],
            ['maxSpeedKmh', 'Velocità massima plausibile', 'km/h', 'Scarta i salti di posizione più veloci di così (errori GPS).', 2, 2000, 1],
            ['autoPauseKmh', 'Pausa automatica: sotto', 'km/h', 'Velocità sotto la quale scatta la pausa automatica.', 0, 50, 0.1],
            ['autoPauseS', 'Pausa automatica: dopo', 's', 'Secondi di fila sotto la soglia prima della pausa automatica.', 3, 3600, 1],
        ];
        // ---------- profili: predefiniti e personali (sg-profiles.js) ----------
        const profile = root.SkyProfiles.adapter({
            kind: 'track', presets: PROFILES, get: () => state.settings, pick: pickProfile, summary: profileSummary, locked: () => state.tracking,
            set: s => { state.settings = normalizeSettings(s); saveSettings(); renderSettings(); recompute(); },
            preset: k => { const s = settingsFor(k, state.settings); if (root.SkyUnits && root.SkyUnits.cfg().length === 'ft') s.vs = Object.assign({}, s.vs, { unit: 'ftmin', altUnit: 'ft' }); return s; },
        });
        const fieldBoxes = new Map([[el.settings, null]]);   // dove sono mostrati i campi → cosa fare dopo una modifica
        let profileBar = null;
        function renderSettings() { fieldBoxes.forEach((fn, box) => renderFields(box)); if (profileBar) profileBar.render(); }
        const edited = s => { state.settings = normalizeSettings(Object.assign(s, { profile: profile.edited() })); saveSettings(); renderSettings(); recompute(); fieldBoxes.forEach(fn => { if (fn) fn(); }); };
        function renderFields(box) {
            const S = state.settings, dis = state.tracking ? 'disabled' : '';
            const input = ([k, label, unit, help, min, max, step]) => `<label class="block bg-slate-900/50 border border-slate-700 rounded-lg p-2">
                <div class="flex items-center justify-between gap-2"><span class="text-[12px] text-slate-200">${label}</span>
                <span class="flex items-center gap-1"><input data-k="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${S[k]}" ${dis} class="w-20 px-1.5 py-0.5 text-right text-sm bg-slate-700 border border-slate-600 rounded text-white disabled:opacity-50"><span class="text-[11px] text-slate-400 w-9">${unit}</span></span></div>
                <div class="text-xs text-slate-400 mt-0.5">${help}</div></label>`;
            const check = (k, label, help, extra) => `<label class="flex items-start gap-2 bg-slate-900/50 border border-slate-700 rounded-lg p-2">
                <input data-c="${k}" type="checkbox" ${(extra ? S.extras[k] : S[k]) ? 'checked' : ''} ${dis} ${extra ? 'data-extra="1"' : ''} class="mt-0.5 w-4 h-4 accent-blue-500"><span><span class="text-[12px] text-slate-200">${label}</span><br><span class="text-xs text-slate-400">${help}</span></span></label>`;
            box.innerHTML = `
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${FIELDS.map(input).join('')}</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                    ${check('autoPause', 'Pausa automatica', 'Si ferma da sola quando sei fermo e riparte quando ti muovi (nuovo segmento GPX).')}
                    ${check('fullGnss', 'Tracciamento GNSS completo', 'Il chip GNSS non fa pause per risparmiare: più preciso, consuma di più (Android 12+, solo app). La frequenza L1/L5 la sceglie il telefono.')}
                    ${check('keepAwake', 'Processore sempre sveglio in background', 'Evita che il GPS si addormenti a schermo spento (solo app, solo durante la registrazione).')}
                    ${check('signal', 'Segnale della rete mobile', 'Salva anche rete, potenza e cella in uso, ogni 10 s o, insieme alle antenne, con il ritmo del loro profilo: colora la mappa e va nel GPX (solo app).')}
                    <label class="block bg-slate-900/50 border border-slate-700 rounded-lg p-2"><span class="text-[12px] text-slate-200">Fonte della quota</span>
                        <select data-k="elevation" ${dis} class="mt-1 w-full px-1.5 py-1 text-sm bg-slate-700 border border-slate-600 rounded text-white disabled:opacity-50">
                            <option value="full" ${S.elevation === 'full' ? 'selected' : ''}>Complessiva: barometro su QNH storico + GPS + terreno (a fine percorso, serve la rete)</option>
                            <option value="combined" ${S.elevation === 'combined' ? 'selected' : ''}>Combinata: barometro tarato sul GPS di tutto il percorso</option>
                            <option value="baro" ${S.elevation === 'baro' ? 'selected' : ''}>Barometro tarato sul GPS del primo minuto</option>
                            <option value="gps" ${S.elevation === 'gps' ? 'selected' : ''}>Solo GPS</option>
                        </select><span class="text-xs text-slate-400">Il barometro (solo app) misura salite e discese molto meglio del GPS.</span></label>
                    <label class="block bg-slate-900/50 border border-slate-700 rounded-lg p-2"><span class="text-[12px] text-slate-200">Fonte della velocità</span>
                        <select data-k="speedSrc" class="mt-1 w-full px-1.5 py-1 text-sm bg-slate-700 border border-slate-600 rounded text-white disabled:opacity-50">
                            <option value="auto" ${S.speedSrc === 'auto' ? 'selected' : ''}>Automatica: Doppler, dalla posizione solo se manca</option>
                            <option value="doppler" ${S.speedSrc === 'doppler' ? 'selected' : ''}>Doppler: istantanea e precisa (vuota se il GPS non la dà)</option>
                            <option value="position" ${S.speedSrc === 'position' ? 'selected' : ''}>Posizione: distanza / tempo, media su 5 s</option>
                        </select><span class="text-xs text-slate-400">Riquadro, widget, grafico, velocità massima e GPX. Distanza e pause usano sempre la posizione.</span></label>
                </div>
                <div class="mt-2 bg-slate-900/50 border border-slate-700 rounded-lg p-2">
                    <div class="text-[12px] text-slate-200 mb-1">Dati extra nel GPX</div>
                    <div class="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-300">
                        ${[['acc', 'precisione'], ['sats', 'satelliti'], ['speed', 'velocità'], ['course', 'direzione'], ['pressure', 'pressione'], ['signal', 'copertura cellulare'], ['sites', 'antenne trovate']].map(([k, l]) => `<label class="flex items-center gap-1"><input data-c="${k}" data-extra="1" type="checkbox" ${S.extras[k] ? 'checked' : ''} ${dis} class="w-4 h-4 accent-blue-500">${l}</label>`).join('')}
                    </div>
                    <div class="text-xs text-slate-400 mt-1">Velocità e direzione nel formato Garmin (letto da Strava, OsmAnd, Garmin); satelliti nel campo standard GPX. Copertura: rete (5G, LTE, 3G, EDGE…), potenza, banda e cella in ogni punto. Antenne: come punti, se registri insieme a Reti mobili.</div>
                </div>`;
            box.querySelectorAll('[data-k]').forEach(i => i.addEventListener('change', () => {
                // la fonte della velocità vale anche per il percorso in corso o aperto dall'archivio (ricalcolato dai dati grezzi)
                if (i.dataset.k === 'speedSrc' && state.trackSettings && (state.tracking || state.viewing)) {
                    state.trackSettings = normalizeSettings(Object.assign({}, state.trackSettings, { speedSrc: i.value }));
                    if (!state.tracking && state.viewing) archive.get(state.viewing).then(rec => { if (rec) { rec.settings = Object.assign({}, rec.settings, { speedSrc: i.value }); return archive.put(rec); } }).catch(() => {});
                }
                edited(Object.assign({}, state.settings, { [i.dataset.k]: i.tagName === 'SELECT' ? i.value : +i.value }));
            }));
            box.querySelectorAll('[data-c]').forEach(i => i.addEventListener('change', () => {
                const S2 = Object.assign({}, state.settings);
                if (i.dataset.extra) S2.extras = Object.assign({}, S2.extras, { [i.dataset.c]: i.checked }); else S2[i.dataset.c] = i.checked;
                edited(S2);
            }));
        }
        profileBar = root.SkyProfiles.bar(el.profileBar, profile, { id: 'trkProfile' });

        // ---------- velocità istantanea (anche senza percorso, solo a pannello aperto) ----------
        async function startPreview() {
            if (state.tracking || state.previewOn) return;
            state.previewOn = true;
            if (plugin) {
                try {
                    jsLog('richiesta anteprima');
                    const h = await plugin.addListener('fix', e => onLive(fromArray(e.p))); h.kind = 'fix';
                    state.handles.push(h);
                    const r = await plugin.startPreview({ hz: opts.previewHz ? opts.previewHz() : 1 });
                    state.previewErr = r.error || '';
                    jsLog('anteprima avviata' + (r.error ? ' con errore: ' + r.error : ''));
                } catch (e) {
                    state.previewErr = e.message || String(e);
                    jsLog('anteprima rifiutata: ' + state.previewErr);
                    say('📍 ' + state.previewErr); state.previewOn = false;
                    removeHandle('fix');
                    setTimeout(() => { if (state.open && !state.tracking && document.visibilityState !== 'hidden') startPreview(); }, 5000);
                }
            } else if (navigator.geolocation) {
                state.previewId = navigator.geolocation.watchPosition(pos => onLive(fromBrowser(pos)), geoErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
            }
        }
        function stopPreview() {
            if (!state.previewOn) return;
            state.previewOn = false;
            if (plugin) { plugin.stopPreview().catch(() => {}); removeHandle('fix'); }
            if (state.previewId !== null) { navigator.geolocation.clearWatch(state.previewId); state.previewId = null; }
        }
        function removeHandle(kind) {
            state.handles = state.handles.filter(h => { if (!kind || h.kind === kind) { try { h.remove(); } catch (e) { /* ignora */ } return false; } return true; });
        }
        function fromBrowser(pos) {
            const c = pos.coords;
            return { t: pos.timestamp, lat: c.latitude, lon: c.longitude, hAcc: c.accuracy, speed: c.speed === null ? NaN : c.speed, speedAcc: NaN,
                     msl: NaN, alt: c.altitude === null ? NaN : c.altitude, vAcc: c.altitudeAccuracy === null ? NaN : c.altitudeAccuracy, p: NaN,
                     sats: NaN, satsL5: NaN, course: c.heading === null ? NaN : c.heading };
        }
        function geoErr(err) { say(err.code === 1 ? '📍 Permesso di posizione negato.' : '📍 Posizione non disponibile (prova all\'aperto).'); }
        function onLive(p) {
            if (!Number.isFinite(state.geoidN) && Number.isFinite(p.lat)) state.geoidN = geoidAt(p.lat, p.lon);
            state.live = p;
            // storia breve per la velocità dalla posizione (stesso tratto, ultimi 10 s)
            const H = state.liveHist || (state.liveHist = []);
            if (!H.length || p.t > H[H.length - 1].t) H.push(Object.assign({}, p, { newSeg: H.length && p.t - H[H.length - 1].t > 5000 }));
            while (H.length && H[0].t < p.t - 10000) H.shift();
            if (H.length) H[0].newSeg = false;
            if (opts.onLiveFix) opts.onLiveFix(p);   // altitudine e velocità verticale istantanee
            scheduleRender();
        }

        // ---------- percorso: Avvia / Pausa / Riprendi / Ferma ----------
        /** together: { settings } = insieme alle antenne con quel profilo, false = solo il percorso, niente = come l'ultima volta (solo app) */
        async function startTrack(together) {
            const background = bgOn();
            stopPreview();
            state.raw = []; state.pauses = []; state.beats = []; state.signals = []; state.viewing = null; state.paused = false; state.background = background; state.endedAt = 0;
            state.trackSettings = normalizeSettings(Object.assign({}, state.settings, { profileName: profile.label() }));
            state.startError = ''; state.cellsError = ''; state.sites = null;
            const lc = opts.liveConfig ? opts.liveConfig() : null;
            if (lc && !state.settings.flight) state.trackSettings.vs = { src: lc.src, win: lc.win, unit: lc.unit, altUnit: lc.altUnit };
            if (lc && lc.flight === 'on') state.trackSettings.flight = true;
            state.altData = null;
            if (plugin) {
                try {
                    await attachTrackListeners();
                    const r = await plugin.start(Object.assign({ background, settings: state.trackSettings }, together === undefined ? {} : { withCells: !!together }, together ? { cells: together.settings } : {}));
                    if (r.settings) try { state.trackSettings = normalizeSettings(JSON.parse(r.settings)); } catch (e) { /* app precedente */ }   // con il collegamento alle antenne
                    state.cellsError = r.cellsError || '';
                    state.startedAt = r.startedAt || Date.now();
                    if (background) { state.power = r; renderPower(); if (r.notifications === false) say('Notifiche negate: la registrazione continua ma la notifica non è visibile.', 6000); }
                } catch (e) { removeHandle(); state.startError = e.message || String(e); say('📍 ' + state.startError); startPreview(); return; }
            } else {
                if (!navigator.geolocation) { say('Geolocalizzazione non disponibile su questo browser.'); return; }
                state.startedAt = Date.now();
                startBrowserWatch();
                // nel browser i battiti li fa la pagina: con la pagina in secondo piano i timer rallentano e i battiti mancano
                state.webBeat = setInterval(() => {
                    if (!state.tracking || state.paused) return;
                    const t = Date.now(), pn = Math.round(performance.now());
                    state.beats.push([t, pn, pn, -1, -1, 1, document.visibilityState === 'visible' ? 1 : 0, -1, -1]);
                }, BEAT_MS);
            }
            state.tracking = true;
            renderAll();
            state.ticker = setInterval(() => { pullSignals(); scheduleRender(); }, 1000);
        }
        function startBrowserWatch() {
            state.watchId = navigator.geolocation.watchPosition(pos => onPoint(fromBrowser(pos)), geoErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
        }
        async function attachTrackListeners() {
            removeHandle();
            const add = async (ev, fn) => { const h = await plugin.addListener(ev, fn); h.kind = ev; state.handles.push(h); };
            await add('point', e => onPoint(fromArray(e.p)));
            await add('stopped', () => finishTrack(true));
            await add('paused', () => { if (state.tracking && !state.paused) { state.paused = true; state.pauses.push([Date.now(), 0]); renderAll(); } });
            await add('resumed', () => { if (state.tracking && state.paused) { state.paused = false; closePause(Date.now()); renderAll(); } });
        }
        function closePause(t) { const l = state.pauses[state.pauses.length - 1]; if (l && !l[1]) l[1] = t; }
        function onPoint(p) {
            if (!state.tracking || state.paused) return;
            if (state.raw.length && p.t <= state.raw[state.raw.length - 1].t) return;
            state.raw.push(p);
            onLive(p);
        }
        async function pauseTrack() {
            if (!state.tracking || state.paused) return;
            state.paused = true; state.pauses.push([Date.now(), 0]);
            if (plugin) await plugin.pause().catch(e => say(e.message || String(e)));
            else if (state.watchId !== null) { navigator.geolocation.clearWatch(state.watchId); state.watchId = null; }
            renderAll();
        }
        async function resumeTrack() {
            if (!state.tracking || !state.paused) return;
            state.paused = false; closePause(Date.now());
            if (plugin) await plugin.resume().catch(e => say(e.message || String(e)));
            else startBrowserWatch();
            renderAll();
        }
        async function finishTrack(fromNotification) {
            if (!state.tracking) return;
            state.tracking = false;
            clearInterval(state.ticker);
            if (plugin) {
                try { await syncPoints(); } catch (e) { /* ignora */ }
                if (!fromNotification) await plugin.stop().catch(() => {});
                removeHandle();
            }
            if (state.watchId !== null) { navigator.geolocation.clearWatch(state.watchId); state.watchId = null; }
            clearInterval(state.webBeat);
            if (state.paused) closePause(Date.now());
            state.paused = false;
            state.endedAt = Date.now();
            const linked = !!(state.trackSettings || {}).linked;
            const saved = await saveToArchive({ startedAt: state.startedAt, endedAt: state.endedAt, background: state.background, settings: state.trackSettings, raw: state.raw, pauses: state.pauses, beats: state.beats, signals: state.signals });
            if (saved) ensureAltData(saved);
            if (plugin && plugin.markArchived) await plugin.markArchived().catch(() => {});   // il file nativo non va più recuperato
            renderAll();
            if (linked) await linkReady(saved && saved.id);
            if (state.open && document.visibilityState !== 'hidden') startPreview();
        }
        async function syncPoints() {
            if (!plugin) return;
            if (!state.beats) state.beats = [];
            if (!state.signals) state.signals = [];
            const r = await plugin.getPoints({ from: state.raw.length, beatsFrom: state.beats.length, signalsFrom: state.signals.length });
            if (Array.isArray(r.signals) && r.signalsFrom === state.signals.length && root.SkyCells) r.signals.forEach(l => state.signals.push(root.SkyCells.parseTrackLine(l) || []));
            if (Array.isArray(r.beats) && r.beatsFrom === state.beats.length) r.beats.forEach(b => state.beats.push(b.map(Number)));
            (r.points || []).map(fromArray).forEach(p => { if (!state.raw.length || p.t > state.raw[state.raw.length - 1].t) state.raw.push(p); });
            if (Array.isArray(r.pauses)) state.pauses = r.pauses.map(([a, b]) => [+a, +b || 0]);
            if (typeof r.paused === 'boolean') state.paused = r.paused;
        }

        /** Il segnale si rilegge ogni tanto anche durante il percorso, per colorare la mappa */
        let signalSync = 0;
        function pullSignals() {
            if (!plugin || state.paused || !state.open || !(state.trackSettings || {}).signal || Date.now() - signalSync < 20000) return;
            signalSync = Date.now();
            syncPoints().then(() => { if (state.sigMode) state.drawnCount = -1; }).catch(() => {});
        }

        // ---------- archivio ----------
        function summaryOf(rec) {
            const proc = process(rec.raw, { settings: rec.settings, pauses: rec.pauses, geoidN: state.geoidN });
            const st = stats(proc, { startedAt: rec.startedAt, now: rec.endedAt, beats: rec.beats });
            const at = signalLookup(rec.signals, rec.settings && rec.settings.signalEveryS);
            return { v: 4, coverage: at ? coverageOf(proc.points, at).list : null, distance: st.distance, elapsed: st.elapsed, avg: st.avg, points: proc.points.length, classified: st.classified, legacy: st.legacy,
                     suspendedTime: st.suspendedTime, noSignalTime: st.noSignalTime, gapTime: st.gapTime, causeTime: st.causeTime, conditions: st.conditions };
        }
        // ---------- quota complessiva: QNH storico lungo il percorso e quota del terreno, scaricati una volta e salvati
        async function fetchJsonT(url, ms) {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), ms || 15000) : null;
            try { const r = await fetch(url, ctrl ? { signal: ctrl.signal } : {}); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
            finally { if (timer) clearTimeout(timer); }
        }
        async function fetchAltData(raw) {
            const pts = raw.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Number.isFinite(p.t));
            if (pts.length < 2) return null;
            // campioni di QNH: punti distanti almeno 15 km tra loro (al massimo 8)
            const samples = [];
            for (const p of pts) { if (samples.length >= 8) break; if (samples.every(x => distanceM(x, p) > 15000)) samples.push({ lat: p.lat, lon: p.lon }); }
            const day = ms => new Date(ms).toISOString().slice(0, 10);
            const t0 = pts[0].t - 3600000, t1 = pts[pts.length - 1].t + 3600000;
            const old = Date.now() - t0 > 85 * 86400000;
            const base = old ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
            const d = await fetchJsonT(`${base}?latitude=${samples.map(x => x.lat.toFixed(4)).join(',')}&longitude=${samples.map(x => x.lon.toFixed(4)).join(',')}`
                + `&hourly=pressure_msl,temperature_2m&start_date=${day(t0)}&end_date=${day(t1)}&timezone=GMT&timeformat=unixtime`);
            const arr = Array.isArray(d) ? d : [d];
            const qnh = arr.map((x, i) => {
                const keep = x.hourly.time.map((t, k) => [t * 1000, x.hourly.pressure_msl[k], x.hourly.temperature_2m[k]]).filter(([, p]) => Number.isFinite(p));
                return { lat: samples[i].lat, lon: samples[i].lon, elev: x.elevation, times: keep.map(k => k[0]), p: keep.map(k => k[1]), temp: keep.map(k => Number.isFinite(k[2]) ? k[2] : NaN) };
            }).filter(x => x.times.length);
            // quota del terreno: un punto ogni 20 s o 100 m (al massimo 1000, a gruppi di 100)
            let thin = [];
            pts.forEach(p => { const l = thin[thin.length - 1]; if (!l || p.t - l.t >= 20000 || distanceM(l, p) >= 100) thin.push(p); });
            if (thin.length > 1000) { const k = Math.ceil(thin.length / 1000); thin = thin.filter((p, i) => i % k === 0); }
            const dem = { t: [], h: [] };
            for (let i = 0; i < thin.length; i += 100) {
                const g = thin.slice(i, i + 100);
                try {
                    const e = await fetchJsonT(`https://api.open-meteo.com/v1/elevation?latitude=${g.map(p => p.lat.toFixed(5)).join(',')}&longitude=${g.map(p => p.lon.toFixed(5)).join(',')}`);
                    g.forEach((p, k) => { if (Number.isFinite(e.elevation[k])) { dem.t.push(p.t); dem.h.push(e.elevation[k]); } });
                } catch (err) { /* senza terreno: resta barometro + GPS */ }
            }
            if (!qnh.length && !dem.t.length) return null;
            return { v: 1, at: Date.now(), qnh, dem };
        }
        async function ensureAltData(rec) {
            if (!rec || rec.altData || normalizeSettings(rec.settings).elevation !== 'full') return;
            if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
            if (state.altBusy === rec.id) return;
            state.altBusy = rec.id;
            try {
                const data = await fetchAltData(rec.points.map(fromArray));
                if (data) {
                    const fresh = await archive.get(rec.id).catch(() => null) || rec;
                    fresh.altData = data;
                    await archive.put(fresh);
                    if (state.viewing === rec.id) { state.altData = data; recompute(); }
                }
            } catch (e) { /* offline o servizio non raggiungibile: si riprova all'apertura */ }
            state.altBusy = null;
        }

        async function saveToArchive(t, nameSuffix) {
            if (!t.raw.length) { say('Percorso senza punti: non salvato.', 4000); return null; }
            const d = new Date(t.startedAt);
            const rec = { id: 't' + t.startedAt, name: `Percorso ${d.toLocaleDateString('it-IT')} ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}${nameSuffix || ''}`,
                          startedAt: t.startedAt, endedAt: t.endedAt, background: !!t.background, settings: normalizeSettings(t.settings), pauses: t.pauses,
                          points: t.raw.map(toArray), beats: t.beats || [], version };
            if (t.signals && t.signals.length) rec.signals = t.signals;   // rete mobile lungo il percorso (righe di SkyCells.parseTrackLine)
            rec.summary = summaryOf({ raw: t.raw, settings: rec.settings, pauses: rec.pauses, startedAt: rec.startedAt, endedAt: rec.endedAt, beats: rec.beats, signals: rec.signals });
            const c = rec.summary.conditions;
            rec.labels = c ? { battery: c.unrestricted ? 'unrestricted' : 'optimized', saver: c.saver } : null;   // correggibili dall'archivio
            try { await archive.put(rec); state.viewing = rec.id; await refreshArchive(); say(`💾 Salvato nell'archivio: ${rec.name}`, 4000); }
            catch (e) { say('Archivio non disponibile: ' + (e.message || e) + '. Esporta il GPX per non perdere il percorso.'); }
            return rec;
        }
        async function refreshArchive() {
            try { state.archive = await archive.list(); } catch (e) { state.archive = []; }
            // riepiloghi calcolati con una versione precedente: si ricalcolano dai dati grezzi
            const old = state.archive.filter(r => !r.summary || r.summary.v !== 4);
            for (const r of old) {
                try {
                    const rec = await archive.get(r.id);
                    if (!rec || !rec.points) continue;
                    rec.summary = summaryOf({ raw: rec.points.map(fromArray), settings: rec.settings, pauses: rec.pauses || [], startedAt: rec.startedAt, endedAt: rec.endedAt, beats: rec.beats, signals: rec.signals });
                    await archive.put(rec);
                } catch (e) { /* ignora */ }
            }
            if (old.length) { try { state.archive = await archive.list(); } catch (e) { /* ignora */ } }
            renderArchive();
            if (state.open) checkLinked();
        }
        /** Registrazioni fatte insieme alle antenne: si carica il loro archivio (una volta per registrazione) */
        const askedLinks = new Set();
        function checkLinked() {
            if (!opts.cells) return;
            const l = state.archive.filter(r => r.settings && r.settings.linked && !askedLinks.has(r.id));
            if (!l.length) return;
            l.forEach(r => askedLinks.add(r.id));
            linkReady(state.viewing);
        }
        const ab = (a, id, t, attr, cls) => `<button type="button" data-a="${a}" data-id="${id}" ${attr || ''} class="min-h-[42px] px-1.5 text-sm rounded-lg border ${cls || 'border-slate-600 text-slate-100 hover:bg-slate-700'}">${t}</button>`;
        /** Registrazione fatta insieme alle antenne: cosa togliere */
        const deleteBox = id => `<div class="w-full rounded-lg border border-red-800 bg-red-950/30 p-2.5 space-y-2"><div class="text-sm text-slate-100">Cosa vuoi eliminare? Non si può annullare.</div><div class="grid grid-cols-2 gap-2">${ab('del-track', id, '🥾 Solo il percorso')}${ab('del-cells', id, '📡 Solo le antenne')}${ab('del-all', id, '🗑 Tutto', '', 'border-red-600 bg-red-600 text-white')}${ab('del-no', id, 'Annulla')}</div></div>`;
        /** Rilevamento delle antenne fatto insieme a questo percorso (se il pannello Reti mobili è già caricato) */
        const linkedSession = r => (r && r.settings && r.settings.linked && opts.cells ? opts.cells.session(r.startedAt) : null);
        /** Dopo una registrazione insieme: le antenne entrano nel loro archivio, poi si aggiorna l'elenco */
        async function linkReady(openId) {
            if (!opts.cells) return;
            try { await opts.cells.ready(); } catch (e) { return; }
            renderArchive();
            if (openId && state.viewing === openId && !state.tracking) { state.sigMode = state.sigMode || 'net'; await loadSites(openId); }
        }
        async function loadSites(id) {
            const r = state.archive.find(x => x.id === id);
            if (!linkedSession(r)) return;
            try { const l = await opts.cells.sites(r.startedAt); if (state.viewing === id) { state.sites = l; recompute(); } } catch (e) { /* senza antenne */ }
        }
        function renderArchive() {
            if (!state.archive.length) { el.archive.innerHTML = '<p class="text-[12px] text-slate-500 italic">Nessun percorso salvato.</p>'; return; }
            el.archive.innerHTML = state.archive.map(r => {
                const s = r.summary || {};
                const on = state.viewing === r.id && !state.tracking;
                const lb = r.labels, ses = linkedSession(r), linked = !!ses;
                const cond = lb ? `<div class="flex flex-wrap items-center gap-1 mt-1 text-[11px]">
                        <select data-lab="battery" data-id="${r.id}" class="px-1 py-0.5 bg-slate-800 border border-slate-600 rounded text-slate-200">
                            <option value="unrestricted" ${lb.battery === 'unrestricted' ? 'selected' : ''}>🔋 Senza restrizioni</option>
                            <option value="optimized" ${lb.battery === 'optimized' ? 'selected' : ''}>🔋 Ottimizzata</option></select>
                        <select data-lab="saver" data-id="${r.id}" class="px-1 py-0.5 bg-slate-800 border border-slate-600 rounded text-slate-200">
                            ${SAVER_LABELS.map((l, i) => `<option value="${i}" ${+lb.saver === i ? 'selected' : ''}>⚡ Risparmio ${l}</option>`).join('')}</select>
                        ${s.classified ? `<span class="${s.suspendedTime > 0 ? 'text-yellow-300' : 'text-emerald-300'}">fermato dal sistema ${fmtDuration(s.suspendedTime)}</span> · <span class="${s.noSignalTime > 0 ? 'text-red-300' : 'text-slate-400'}">senza segnale ${fmtDuration(s.noSignalTime)}</span>${s.legacy ? ' · <span class="text-slate-500">dati 2.2: classificazione incompleta</span>' : ''}` : ''}
                    </div>` : (s.gapTime ? `<div class="text-[11px] text-slate-500 mt-1">registrato prima della 2.2: buchi (${fmtDuration(s.gapTime)}) non classificabili</div>` : '');
                return `<div class="flex flex-wrap items-center gap-2 p-2 rounded-lg border ${on ? 'border-blue-500 bg-blue-950/30' : 'border-slate-700 bg-slate-900/40'}">
                    <div class="w-full min-w-0"><div class="text-[15px] font-semibold text-white break-words">${linked ? '🔗 ' : ''}${esc(r.name)}</div>
                    <div class="text-xs text-slate-400">${((s.distance || 0) / 1000).toLocaleString('it-IT', { maximumFractionDigits: 2 })} km · ${fmtDuration(s.elapsed || 0)} · media ${kmh(s.avg || 0)} ${speedU()}${r.background ? ' · background' : ''}${r.settings ? ' · ' + esc(profileLabel(r.settings)) : ''}${ses ? ` · ${ses.summary.sites} ${ses.summary.sites === 1 ? 'antenna' : 'antenne'}` : ''}</div>${coverageBar(s.coverage)}${cond}</div>
                    ${state.askDel === r.id ? deleteBox(r.id) : `<div class="w-full grid grid-cols-[1.4fr_1.4fr_1fr_1fr] gap-1.5">${ab('open', r.id, '👁 Apri')}${ab('gpx', r.id, '⬇️ GPX')}${ab('name', r.id, '✏️', 'aria-label="Rinomina"')}${ab('del', r.id, '🗑', 'aria-label="Elimina"', 'border-red-800 text-red-200 hover:bg-red-950')}</div>`}
                </div>`;
            }).join('');
            el.archive.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => archiveAction(b.dataset.a, b.dataset.id)));
            el.archive.querySelectorAll('[data-lab]').forEach(sel => sel.addEventListener('change', async () => {
                const rec = await archive.get(sel.dataset.id).catch(() => null);
                if (!rec || !rec.labels) return;
                rec.labels[sel.dataset.lab] = sel.dataset.lab === 'saver' ? +sel.value : sel.value;
                await archive.put(rec); await refreshArchive();
            }));
            renderComparison();
        }
        // Confronto delle prove: per ogni combinazione batteria × risparmio energetico, quanto l'app è stata sospesa
        function renderComparison() {
            if (!el.compare) return;
            const tests = state.archive.filter(r => r.labels && r.summary && r.summary.classified);
            if (!tests.length) { el.compare.innerHTML = ''; return; }
            const rows = [];
            ['unrestricted', 'optimized'].forEach(bat => [2, 1, 0].forEach(sav => {
                const list = tests.filter(r => r.labels.battery === bat && +r.labels.saver === sav);
                const tot = list.reduce((s, r) => s + (r.summary.elapsed || 0), 0);
                const sus = list.reduce((s, r) => s + (r.summary.suspendedTime || 0), 0), ns = list.reduce((s, r) => s + (r.summary.noSignalTime || 0), 0);
                const pct = v => tot ? `${(v / tot * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%` : '—';
                const reliable = list.filter(r => !r.summary.legacy);
                const rTot = reliable.reduce((s, r) => s + (r.summary.elapsed || 0), 0), rSus = reliable.reduce((s, r) => s + (r.summary.suspendedTime || 0), 0);
                const verdict = !list.length ? '<span class="text-slate-500">da provare</span>'
                    : !reliable.length ? '<span class="text-slate-400">🔁 da ripetere (dati 2.2)</span>'
                    : rSus === 0 ? '<span class="text-emerald-300">✅ nessuna interruzione</span>'
                    : rSus / rTot < 0.01 ? '<span class="text-yellow-300">⚠️ interruzioni brevi</span>'
                    : '<span class="text-red-300">❌ interrotta dal sistema</span>';
                rows.push(`<tr class="border-t border-slate-700/70"><td class="py-1 pr-2">${bat === 'unrestricted' ? 'Senza restrizioni' : 'Ottimizzata'}</td><td class="pr-2">${SAVER_LABELS[sav]}</td>
                    <td class="pr-2 text-right">${list.length}</td><td class="pr-2 text-right">${list.length ? fmtDuration(tot) : '—'}</td>
                    <td class="pr-2 text-right text-yellow-300">${pct(sus)}</td><td class="pr-2 text-right text-red-300">${pct(ns)}</td><td>${verdict}</td></tr>`);
            }));
            el.compare.innerHTML = `<div class="text-xs uppercase tracking-wide text-slate-400 mb-1">📊 Confronto delle prove (batteria × risparmio energetico)</div>
                <div class="overflow-x-auto"><table class="w-full text-[11px] text-slate-300"><thead><tr class="text-slate-500 text-left"><th class="font-normal pr-2">Batteria</th><th class="font-normal pr-2">Risparmio</th><th class="font-normal pr-2 text-right">Prove</th><th class="font-normal pr-2 text-right">Durata</th><th class="font-normal pr-2 text-right">Fermato dal sistema</th><th class="font-normal pr-2 text-right">Senza segnale</th><th class="font-normal">Esito</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
                <div class="text-[10px] text-slate-500 mt-1 space-y-0.5">
                    <div><b>Criterio dell'esito</b> (solo «Fermato dal sistema», sulle prove registrate dalla 2.3): ✅ zero secondi fermati dal sistema · ⚠️ meno dell'1% della durata · ❌ 1% o più. «Senza segnale» non conta: dipende dal luogo, non dal risparmio energetico.</div>
                    <div>«Fermato dal sistema» (giallo) = app congelata, GPS fermato o posizioni trattenute da Android con l'app attiva, posizione disattivata. «Senza segnale» (rosso) = GPS acceso e attivo ma senza satelliti sufficienti o con fix troppo imprecisi.</div>
                    <div>Le prove della 2.2 non registravano lo stato del GPS: lì un GPS fermato dal sistema appariva come «senza segnale». Ripetile per un esito affidabile.</div></div>`;
        }
        async function removeTrack(id) {
            await archive.remove(id);
            if (state.viewing === id) { state.viewing = null; state.sites = null; if (!state.tracking) { state.raw = []; state.pauses = []; state.signals = []; } }
            await refreshArchive(); render();
        }
        async function renameTrack(id, name) {
            const rec = await archive.get(id).catch(() => null), n = String(name).trim().slice(0, 80);
            if (!rec || !n) return;
            rec.name = n; await archive.put(rec); await refreshArchive();
        }
        async function archiveAction(a, id) {
            const rec = await archive.get(id).catch(() => null);
            if (!rec) return;
            if (a === 'del') {
                if (linkedSession(rec)) { state.askDel = id; renderArchive(); return; }
                if (!confirm(`Eliminare «${rec.name}»? L'operazione non si può annullare.`)) return;
                await removeTrack(id); return;
            }
            if (a.startsWith('del-')) {
                state.askDel = null;
                if (a === 'del-no') { renderArchive(); return; }
                if (a !== 'del-track') await opts.cells.remove(rec.startedAt);
                if (a !== 'del-cells') { await removeTrack(id); return; }
                if (state.viewing === id) state.sites = null;
                renderArchive(); recompute(); return;
            }
            if (a === 'name') { const n = root.prompt('Nome del percorso', rec.name); if (n !== null) await renameTrack(id, n); return; }
            if (a === 'gpx') { exportGpx(rec); return; }
            if (a === 'open' && !state.tracking) {
                state.viewing = id; state.raw = rec.points.map(fromArray); state.pauses = rec.pauses || []; state.beats = rec.beats || []; state.signals = rec.signals || []; state.startedAt = rec.startedAt; state.endedAt = rec.endedAt;
                state.background = rec.background; state.trackSettings = normalizeSettings(rec.settings);
                state.altData = rec.altData || null; state.vsView = null;
                state.drawnCount = -1; state.sites = null;
                if (linkedSession(rec)) { state.sigMode = state.sigMode || 'net'; loadSites(id); }
                if (!rec.altData) ensureAltData(rec);
                renderArchive(); render();
                if (el.mapBox.scrollIntoView) el.mapBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }
        /** Punti filtrati di un percorso con velocità verticale e accelerazione, pronti per toGpx */
        function gpxPoints(rec, raw) {
            const gN = Number.isFinite(state.geoidN) ? state.geoidN : (raw[0] ? geoidAt(raw[0].lat, raw[0].lon) : NaN);
            const proc = process(raw, { settings: rec.settings, pauses: rec.pauses, geoidN: gN, altData: rec.altData });
            const V = proc.settings.vs;
            const vs = vsSeries(proc.points, V.src, V.win, gN);
            proc.points.forEach((p, i) => { p.vs = vs[i]; });
            if (proc.settings.flight) { const acc = accelSeries(proc.points); proc.points.forEach((p, i) => { p.acc = acc[i]; }); }
            return proc;
        }
        /** GPX per Gruppo Gite: rete mobile sempre compresa, antenne no (il Mappario le ricalcola). clean: toglie le zone private */
        async function gpxOf(id, clean) {
            const full = await archive.get(id);
            if (!full || !full.points) return null;
            const rec = clean(full), proc = gpxPoints(rec, rec.points.map(fromArray));
            proc.settings = Object.assign({}, proc.settings, { extras: Object.assign({}, proc.settings.extras, { signal: true, sites: false }) });
            const at = signalLookup(rec.signals, proc.settings.signalEveryS);
            return { gpx: toGpx(proc, { name: rec.name, version, signalAt: at }), points: proc.points.length, signal: !!at && proc.points.some(p => at(p.t)) };
        }
        async function exportGpx(rec) {
            const raw = rec.points.map(fromArray);
            const d = new Date(rec.startedAt);
            const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
            const name = `skyguardian-${stamp}.gpx`;
            if (!rec.altData && normalizeSettings(rec.settings).elevation === 'full') { await ensureAltData(rec); rec = await archive.get(rec.id).catch(() => rec) || rec; }
            const proc = gpxPoints(rec, raw);
            let sites = null;
            if (proc.settings.extras.sites && rec.settings && rec.settings.linked && opts.cells) { try { await opts.cells.ready(); sites = await opts.cells.sites(rec.startedAt); } catch (e) { /* senza antenne */ } }
            const gpx = toGpx(proc, { name: rec.name, version, signalAt: signalLookup(rec.signals, proc.settings.signalEveryS), sites });
            if (plugin) { try { await plugin.exportGpx({ name, gpx }); } catch (e) { say('GPX: ' + (e.message || e)); } return; }
            const url = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
            const link = document.createElement('a');
            link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
        // percorso rimasto a metà (app chiusa dal sistema) e vecchio «ultimo percorso»
        async function recoverInterrupted() {
            if (plugin) {
                try {
                    // percorsi conclusi dal widget/notifica ad app chiusa (F) o interrotti dal sistema
                    let saved = 0, recovered = 0;
                    for (let k = 0; k < 20; k++) {
                        const r = await plugin.recover();
                        if (!r.found) break;
                        const t = parseRecovered(r.lines);
                        if (t.points.length) {
                            const lastT = t.finished ? t.finishedAt : Math.max(t.points[t.points.length - 1][0], t.beats.length ? t.beats[t.beats.length - 1][0] : 0);
                            await saveToArchive({ startedAt: t.startedAt, endedAt: lastT, background: t.background, settings: t.settings, raw: t.points.map(fromArray), pauses: t.pauses, beats: t.beats, signals: t.signals }, t.finished ? '' : ' (recuperato)');
                            if (t.finished) saved++; else recovered++;
                        }
                        await plugin.discardRecovered();
                    }
                    if (recovered) say('⚠️ Il sistema aveva chiuso l\'app durante un percorso: i punti registrati fino a quel momento sono stati recuperati nell\'archivio.', 8000);
                    else if (saved) say(`✅ ${saved === 1 ? 'Percorso registrato dal widget salvato' : saved + ' percorsi registrati dal widget salvati'} nell'archivio.`, 8000);
                } catch (e) { /* plugin non pronto */ }
            }
            try {
                const d = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
                if (d && d.points && d.points.length) {
                    await saveToArchive({ startedAt: d.startedAt, endedAt: d.endedAt, background: d.background, settings: settingsFor('walk'), raw: d.points.map(fromArray), pauses: [] });
                    localStorage.removeItem(LEGACY_KEY);
                }
            } catch (e) { /* ignora */ }
        }

        // ---------- interfaccia ----------
        let sayTimer = null;
        function say(msg, ms) { el.status.textContent = msg || ''; clearTimeout(sayTimer); if (ms) sayTimer = setTimeout(() => { el.status.textContent = ''; }, ms); }
        function renderButtons() {
            el.startBtn.classList.toggle('hidden', state.tracking);
            el.pauseBtn.classList.toggle('hidden', !state.tracking);
            el.stopBtn.classList.toggle('hidden', !state.tracking);
            el.pauseBtn.textContent = state.paused ? '▶ Riprendi' : '⏸ Pausa';
        }
        function renderAll() { renderButtons(); renderCaps(); renderSettings(); renderArchive(); render(); }
        el.startBtn.addEventListener('click', () => { if (plugin && opts.onStart) opts.onStart(); else startTrack(); });
        el.pauseBtn.addEventListener('click', () => state.paused ? resumeTrack() : pauseTrack());
        el.stopBtn.addEventListener('click', () => finishTrack(false));

        function scheduleRender() {
            if (state.renderPending) return;
            state.renderPending = true;
            requestAnimationFrame(() => { state.renderPending = false; render(); });
        }
        function recompute() { state.drawnCount = -1; scheduleRender(); }
        /** Velocità verticale e unità in uso: quelle del percorso, o quelle cambiate dal grafico */
        function vsConfig(proc) { return Object.assign({}, (proc && proc.settings && proc.settings.vs) || normalizeSettings(state.settings).vs, state.vsView || {}); }
        function renderVsControls(on, V) {
            if (!el.chartModes) return;
            let box = document.getElementById('trkVsCtl');
            if (!box) {
                box = document.createElement('div');
                box.id = 'trkVsCtl';
                box.className = 'mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400';
                el.chartModes.parentElement.insertAdjacentElement('afterend', box);
                box.addEventListener('change', async e => {
                    const t = e.target.closest('[data-vs]');
                    if (!t) return;
                    state.vsView = Object.assign({}, state.vsView || {}, { [t.dataset.vs]: t.dataset.vs === 'win' ? +t.value : t.value });
                    // si salva nel percorso: grafico, statistiche e GPX lo useranno anche in seguito
                    if (state.tracking && state.trackSettings) state.trackSettings.vs = Object.assign({}, state.trackSettings.vs, state.vsView);
                    else if (state.viewing) {
                        const rec = await archive.get(state.viewing).catch(() => null);
                        if (rec) { rec.settings = Object.assign({}, rec.settings, { vs: Object.assign({}, normalizeSettings(rec.settings).vs, state.vsView) }); await archive.put(rec).catch(() => {}); state.trackSettings = normalizeSettings(rec.settings); }
                    }
                    recompute();
                });
            }
            box.classList.toggle('hidden', !on);
            if (!on) return;
            const o = (k, list) => `<select data-vs="${k}" class="px-1 py-0.5 bg-slate-700 border border-slate-600 rounded text-white text-[11px]">${list.map(([v, t]) => `<option value="${v}" ${String(V[k]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
            const html = `Velocità verticale: ${o('src', [['baro', 'barometro'], ['combined', 'quota della traccia'], ['gps', 'GPS']])} su ${o('win', VS_WINDOWS)} ${o('unit', [['mh', 'm/h'], ['ftmin', 'ft/min']])} · quota ${o('altUnit', [['m', 'm'], ['ft', 'ft']])}`;
            if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
        }
        function currentProc() {
            return process(state.raw, { settings: state.trackSettings || state.settings, pauses: state.pauses, geoidN: state.geoidN, altData: state.altData });
        }
        // ---------- diagnostica quando il GPS non dà posizioni
        function pollDiag() {
            if (state.diagBusy || Date.now() - (state.diagAt || 0) < 3000) return;
            state.diagBusy = true; state.diagAt = Date.now();
            const ensure = state.open && !state.tracking && document.visibilityState !== 'hidden';
            plugin.gpsDiagnostics({ ensure, hz: opts.previewHz ? opts.previewHz() : 1 }).then(d => {
                state.diag = d;
                // il pannello è aperto ma l'app nativa non ha l'anteprima attiva: si richiede di nuovo
                if (d && !d.previewWanted && !d.running && state.open && !state.tracking && document.visibilityState !== 'hidden') { state.previewOn = false; removeHandle('fix'); startPreview(); }
                scheduleRender();
            }).catch(() => {}).then(() => { state.diagBusy = false; });
        }
        /** Registro della pagina (si affianca a quello nativo del GPS) */
        function jsLog(msg) {
            const d = new Date(), z = n => String(n).padStart(2, '0');
            (state.jsLog = state.jsLog || []).push(`${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())} pagina JS: ${msg}`);
            if (state.jsLog.length > 6) state.jsLog.shift();
        }
        function diagLog(d) {
            const lines = [...((d && d.log) || []).slice(-8), ...(state.jsLog || []).slice(-3)].sort();
            return lines.length ? '\n\nRegistro GPS:\n' + lines.join('\n') : '';
        }
        function diagText(d) {
            const saver = d.powerSaveMode ? ` Il risparmio energetico${d.saverLevel === 2 ? ' MASSIMO' : ''} è attivo${[1, 2, 3, 4].includes(d.locationPowerSaveMode) ? ' e limita il GPS' : ''}: prova a disattivarlo.` : '';
            if (d.fine === false && d.coarse) return '📍 SkyGuardian ha solo la posizione APPROSSIMATIVA e Android non le accende il GPS: Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → attiva «Usa posizione precisa».';
            if (d.fine === false) return '📍 Permesso di posizione negato: Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → «Consenti solo mentre l\'app è in uso» e «Usa posizione precisa».';
            if (d.gpsOn === false || d.providerEnabled === false || d.lastError === 'disabled') return '📍 Posizione disattivata nelle impostazioni di Android (tendina rapida «Posizione»): riprovo da solo appena la attivi.';
            if (!d.running) return `📍 GPS non avviato${d.lastError ? ` (${d.lastError})` : ''}${!d.previewWanted ? ' · anteprima non richiesta' + (state.previewErr ? ': ' + state.previewErr : '') : ''}${!d.previewExists ? ' · GPS non creato' : ''}: riprovo ogni 3 s.` + saver;
            if (d.gnssRunning === 0 || !(d.gnssAgeMs >= 0) || d.gnssAgeMs > 10000) return '📍 Il sistema non sta facendo funzionare il GPS (nessun dato dai satelliti).' + saver;
            const sats = `${d.satsVisible >= 0 ? d.satsVisible : '?'} satelliti visti, ${d.satsUsed >= 0 ? d.satsUsed : '?'} usati`;
            if (d.satsUsed < 4) return `📍 ${sats}: segnale insufficiente per una posizione (meglio all'aperto, lontano da muri e finestre).`;
            const clock = Math.abs(d.clockOffsetMs || 0) > 2000 ? ` Orologio del telefono sfasato di ${Math.round(Math.abs(d.clockOffsetMs) / 1000)} s rispetto al GPS (l'app lo corregge).` : '';
            if (d.fixAgeMs < 0 || d.fixAgeMs > 5000) return `📍 ${sats}, ma Android non consegna posizioni${d.fixAgeMs > 0 ? ` da ${Math.round(d.fixAgeMs / 1000)} s` : ''}.${saver}${clock}`;
            return `📍 ${sats}.${clock}`;
        }
        /** Velocità istantanea secondo la fonte scelta: [m/s, ±m/s, etichetta] */
        function liveSpeed(p) {
            const src = normalizeSettings(state.tracking ? state.trackSettings : state.settings).speedSrc;
            const H = state.liveHist || [];
            const pos = () => { const i = H.length - 1; if (i < 1) return NaN; return posSpeed(H, i, POS_SPEED_WIN_MS); };
            if (src === 'doppler' || (src === 'auto' && Number.isFinite(p.speed))) {
                if (!Number.isFinite(p.speed)) return [NaN, NaN, 'Doppler non disponibile'];
                const sg = speedSigma(p);
                return [p.speed, sg.sigma, (sg.estimated ? 'Doppler (± stimato)' : 'Doppler') + (p.src === 2 ? ' · rete/Wi-Fi (Fused)' : '')];
            }
            const v = pos();
            // errore della velocità media: circa √2 × precisione della posizione / durata
            const span = H.length > 1 ? Math.min(POS_SPEED_WIN_MS, H[H.length - 1].t - H[0].t) / 1000 : 1;
            return [v, Math.SQRT2 * (Number.isFinite(p.hAcc) ? p.hAcc : 10) / Math.max(1, span), 'dalla posizione, 5 s'];
        }
        function render() {
            const p = state.live;
            const fresh = p && Date.now() - p.t < 5000 && !(state.tracking && state.paused);
            const ls = fresh ? liveSpeed(p) : [NaN, NaN, ''];
            if (fresh && Number.isFinite(ls[0])) {
                el.speed.textContent = kmh(ls[0]);
                const kn = opts.liveInFlight && opts.liveInFlight() ? ` · ${Math.round(ls[0] * 1.943844)} kn` : '';   // in volo anche in nodi
                el.speedErr.textContent = `± ${kmh(ls[1])} ${speedU()} · ${ls[2]}${kn}`;
            } else {
                el.speed.textContent = '—';
                el.speedErr.textContent = state.tracking && state.paused ? 'in pausa · GPS spento' : fresh ? 'velocità non fornita dal GPS' : (state.open ? 'in attesa del segnale GPS…' : '');
            }
            if (!fresh && state.open && plugin && plugin.gpsDiagnostics) pollDiag(); else state.diag = null;
            el.fixInfo.style.whiteSpace = 'pre-line';
            if (!fresh && state.diag) { el.fixInfo.textContent = diagText(state.diag) + diagLog(state.diag); }
            else el.fixInfo.textContent = fresh ? `${p.src === 2 ? 'posizione da rete/Wi-Fi (Fused), GPS in arrivo · ' : ''}precisione posizione ±${Number.isFinite(p.hAcc) ? Math.round(p.hAcc) : '?'} m${Number.isFinite(p.sats) ? ` · ${p.sats} satelliti${p.satsL5 ? `, ${p.satsL5} su L5` : ''}` : ''}` : '';
            const has = state.raw.length || state.tracking;
            const lastT = state.raw.length ? state.raw[state.raw.length - 1].t : 0;
            const now = Math.max(lastT, state.tracking ? Date.now() : (state.endedAt || lastT));
            const proc = currentProc();
            const st = stats(proc, { startedAt: state.startedAt, now, live: state.tracking && !state.paused, beats: state.beats });
            const cell = (k, v, sub) => `<div class="bg-slate-900/60 border border-slate-700 rounded-lg p-2"><div class="text-[10px] uppercase tracking-wide text-slate-400">${k}</div><div class="text-lg font-bold text-white leading-tight">${v}</div>${sub ? `<div class="text-[10px] text-slate-500">${sub}</div>` : ''}</div>`;
            const eleSrc = { gps: 'dal GPS', baro: 'dal barometro', combined: 'barometro + GPS', full: 'complessiva' }[st.elevationSource]
                + (proc.fullMissing ? (state.tracking ? ' (complessiva a fine percorso)' : state.altBusy ? ' (complessiva in calcolo…)' : ' (complessiva: serve la rete)') : '');
            const V = vsConfig(proc);
            const altF = m => !Number.isFinite(m) ? '—' : V.altUnit === 'ft' ? `${Math.round(m * M_TO_FT).toLocaleString('it-IT')} ft` : `${Math.round(m).toLocaleString('it-IT')} m`;
            const vsF = ms => !Number.isFinite(ms) ? '—' : V.unit === 'ftmin' ? `${ms > 0 ? '+' : ''}${Math.round(ms * FT_MIN_PER_MS).toLocaleString('it-IT')} ft/min` : `${ms > 0 ? '+' : ''}${Math.round(ms * 3600).toLocaleString('it-IT')} m/h`;
            const vsArr = proc.points.length ? vsSeries(proc.points, V.src, V.win, state.geoidN) : [];
            const vst = vsStats(vsArr);
            state.vsCache = { proc, vs: vsArr, V };
            const accArr = proc.settings.flight && proc.points.length ? accelSeries(proc.points) : null;
            const accSt = accArr ? accelStats(proc.points, accArr) : null;
            state.accCache = accArr ? { proc, acc: accArr } : null;
            const vsSub = `${{ baro: 'barometro', combined: 'quota', gps: 'GPS' }[V.src]} · ${(VS_WINDOWS.find(([x]) => x === V.win) || [0, ''])[1]}`;
            el.stats.innerHTML = has ? [
                cell('Velocità media', `${kmh(st.avg)} ${speedU()}`, `escluse le pause · ${fmtPace(st.avg)}`),
                cell('Media in movimento', `${kmh(st.avgMoving)} ${speedU()}`, fmtPace(st.avgMoving)),
                cell('Distanza', `${(st.distance / 1000).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`, `${proc.points.length} punti validi`),
                cell('Durata', fmtDuration(st.elapsed), `in movimento ${fmtDuration(st.moving)}${st.pauseTime ? ` · pause ${fmtDuration(st.pauseTime)}` : ''}`),
                cell('Velocità massima', `${kmh(st.max)} ${speedU()}`),
                cell('Quota', altF(st.altitude), `s.l.m. · ${eleSrc}`),
                cell('Salita', altF(st.gain), eleSrc),
                cell('Discesa', altF(st.loss), eleSrc),
                cell('Salita più rapida', vst ? vsF(vst.maxUp) : '—', vsSub),
                cell('Discesa più rapida', vst ? vsF(vst.maxDown) : '—', vsSub),
                cell('Media in salita', vst ? vsF(vst.avgUp) : '—', 'velocità verticale media quando sale'),
                ...(accSt ? [
                    cell('Accel. GPS max', Number.isFinite(accSt.maxGps) ? `${(accSt.maxGps / 9.80665).toLocaleString('it-IT', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} g` : '—', Number.isFinite(accSt.maxGps) ? `${accSt.maxGps.toLocaleString('it-IT', { maximumFractionDigits: 2 })} m/s² · totale` : ''),
                    cell('Carico max / min', Number.isFinite(accSt.maxLoad) ? `${accSt.maxLoad.toLocaleString('it-IT', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} / ${accSt.minLoad.toLocaleString('it-IT', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} g` : '—', 'accelerometro, media di ogni punto'),
                ] : []),
            ].join('') : '';
            const rj = proc.rejected, rjTot = Object.values(rj).reduce((a, b) => a + b, 0);
            el.filterNote.textContent = has && (rjTot || proc.autoPauses.length)
                ? `Filtri: ${[rj.warmup && `${rj.warmup} in attesa di precisione`, rj.accuracy && `${rj.accuracy} poco precisi`, rj.interval && `${rj.interval} per intervallo`, rj.distance && `${rj.distance} per distanza minima`, rj.jump && `${rj.jump} salti impossibili`, rj.speedAcc && `${rj.speedAcc} velocità incerte`].filter(Boolean).join(', ') || 'nessun punto scartato'}${proc.autoPauses.length ? ` · pausa automatica ${fmtDuration(st.autoPauseTime)}` : ''}. I dati grezzi restano salvati: cambiando le impostazioni il calcolo si aggiorna.`
                : '';
            const ns = st.noSignalSats;
            el.gapNote.innerHTML = st.gapTime <= 0 ? '' : st.classified
                ? [st.suspendedTime > 0 && `<span class="text-yellow-300">🟨 Fermato dal sistema per ${fmtDuration(st.suspendedTime)}: ${SYSTEM_CAUSES.filter(c => st.causeTime[c]).map(c => `${CAUSE_LABELS[c]} ${fmtDuration(st.causeTime[c])}`).join(', ')}.</span>`,
                   st.legacy && '<span class="text-slate-400">Percorso della 2.2: lo stato del GPS non era registrato, un GPS fermato dal sistema può risultare «senza segnale».</span>',
                   st.noSignalTime > 0 && `<span class="text-red-300">🟥 Senza segnale per ${fmtDuration(st.noSignalTime)} con GPS attivo${st.causeTime.weak >= 30000 ? ` (di cui ${fmtDuration(st.causeTime.weak)} con fix troppo imprecisi)` : ''}${ns && !ns.gpsOff ? `, in media ${ns.used} satelliti usati su ${ns.visible} visibili` : ''}.</span>`,
                   '<span class="text-slate-400">Nel grafico questi periodi valgono velocità zero e abbassano la media.</span>'].filter(Boolean).join('<br>')
                : `<span class="text-red-300">⚠️ ${fmtDuration(st.gapTime)} senza GPS (${st.gaps.length} ${st.gaps.length === 1 ? 'interruzione' : 'interruzioni'}). Percorso registrato prima della 2.2: non si può distinguere tra app sospesa e mancanza di segnale.</span>`;
            const viewingRec = state.viewing && state.archive.find(r => r.id === state.viewing);
            el.trackInfo.textContent = state.tracking ? `${state.paused ? 'In pausa' : 'Registrazione in corso'} · ${state.raw.length} punti grezzi` : (viewingRec ? `Visualizzi: ${viewingRec.name}` : '');
            el.chartBox.classList.toggle('hidden', !has);
            el.mapBox.classList.toggle('hidden', !state.raw.length);
            drawChart(proc, st, now);
            drawMap(proc);
            renderButtons();
        }

        // Modalità del grafico: 'speed' | 'alt' | 'both'
        try { state.chartMode = localStorage.getItem('skyguardian.track.chart') || 'both'; } catch (e) { state.chartMode = 'both'; }
        if (el.chartModes) el.chartModes.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
            state.chartMode = b.dataset.mode;
            try { localStorage.setItem('skyguardian.track.chart', state.chartMode); } catch (e) { /* ignora */ }
            render();
        }));
        function drawChart(proc, st, now) {
            const c = el.chart;
            const w = c.clientWidth, h = c.clientHeight;
            if (!w || !h) return;
            const accMode = state.chartMode === 'acc' && !!(state.accCache && state.accCache.proc === proc);
            const mode = state.chartMode === 'acc' && !accMode ? 'both' : state.chartMode, vsMode = mode === 'vs', showV = mode !== 'alt' && !vsMode && !accMode, showA = mode !== 'speed' && !accMode;
            if (el.chartModes) { const b = el.chartModes.querySelector('[data-mode="acc"]'); if (b) b.classList.toggle('hidden', !(state.accCache && state.accCache.proc === proc)); }
            const V = vsConfig(proc), af = V.altUnit === 'ft' ? M_TO_FT : 1;
            renderVsControls(vsMode, V);
            if (el.chartModes) el.chartModes.querySelectorAll('[data-mode]').forEach(b => {
                const on = b.dataset.mode === mode;
                b.classList.toggle('bg-blue-600', on); b.classList.toggle('text-white', on); b.classList.toggle('text-slate-300', !on);
            });
            if (el.chartLegend) el.chartLegend.innerHTML = [
                showV && '<span class="text-sky-400">━</span> velocità', showV && '<span class="text-amber-400">┅</span> media',
                vsMode && `<span style="color:#a78bfa">━</span> velocità verticale (${V.unit === 'ftmin' ? 'ft/min' : 'm/h'})`,
                accMode && '<span style="color:#fbbf24">━</span> accelerazione GPS (g)', accMode && '<span style="color:#fb7185">━</span> fattore di carico (g)',
                showA && `<span class="text-emerald-400">━</span> altitudine (${V.altUnit})`, '<span class="text-yellow-300">■</span> fermato dal sistema', '<span class="text-red-400">■</span> senza segnale', '<span class="text-slate-400">■</span> pausa'].filter(Boolean).join(' · ');
            const dpr = Math.min(window.devicePixelRatio || 1, 3);
            if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
            const ctx = c.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);
            const t0 = state.startedAt || (proc.points[0] && proc.points[0].t) || now, t1 = Math.max(now, t0 + 60000);
            const series = speedSeries(proc, { startedAt: t0, now: state.tracking ? now : null, paused: state.paused }).map(s => [s[0], speedOf(s[1]), s[2]]);
            const vmax = Math.max(10, ...series.map(s => s[1])) * 1.15;
            const eles = proc.points.map(p => p.ele * af).filter(Number.isFinite);
            let amin = eles.length ? Math.min(...eles) : 0, amax = eles.length ? Math.max(...eles) : 100;
            const span = Math.max(20, amax - amin);
            amin = Math.floor((amin - span * 0.1) / 5) * 5; amax = Math.ceil((amax + span * 0.1) / 5) * 5;
            const L = showV ? 34 : vsMode || accMode ? 46 : 6, R = showA ? 40 : 6, B = 18, T = 8;
            const X = t => L + (t - t0) / (t1 - t0) * (w - L - R);
            const Yv = v => T + (1 - v / vmax) * (h - T - B), Ya = a => T + (1 - (a - amin) / (amax - amin)) * (h - T - B);
            ctx.font = '10px system-ui, sans-serif'; ctx.lineWidth = 1;
            // griglia e assi
            const gridLine = y => { ctx.strokeStyle = 'rgba(148,163,184,0.18)'; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(w - R, y); ctx.stroke(); };
            if (showV) {
                const step = vmax > 60 ? 20 : vmax > 25 ? 10 : 5;
                ctx.fillStyle = '#7dd3fc'; ctx.textAlign = 'right';
                for (let v = 0; v <= vmax; v += step) { gridLine(Yv(v)); ctx.fillText(String(v), L - 4, Yv(v) + 3); }
            }
            if (showA) {
                const rng = amax - amin, aStep = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(s => rng / s <= 6) || 1000;
                ctx.fillStyle = '#6ee7b7'; ctx.textAlign = 'left';
                for (let a = Math.ceil(amin / aStep) * aStep; a <= amax; a += aStep) { if (!showV) gridLine(Ya(a)); ctx.fillText(String(a), w - R + 4, Ya(a) + 3); }
            }
            ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center';
            for (let k = 0; k <= 4; k++) { const t = t0 + (t1 - t0) * k / 4; ctx.fillText(fmtDuration(t - t0).replace(/^0:/, ''), Math.min(w - R - 10, Math.max(L + 10, X(t))), h - 4); }
            // pause, pausa automatica, periodi senza GPS
            const band = (a, b, color) => { ctx.fillStyle = color; ctx.fillRect(X(a), T, Math.max(1, X(b) - X(a)), h - T - B); };
            proc.pauses.forEach(([a, b]) => band(a, b || now, 'rgba(148,163,184,0.22)'));
            proc.autoPauses.forEach(([a, b]) => band(a, b, 'rgba(148,163,184,0.10)'));
            if (st.classified) {
                st.noSignal.forEach(g => band(g.from, g.to, 'rgba(239,68,68,0.18)'));
                st.suspended.forEach(g => band(g.from, g.to, 'rgba(250,204,21,0.24)'));
            } else st.gaps.forEach(g => band(g.from, g.to, 'rgba(239,68,68,0.16)'));
            // altitudine (area tenue + linea), interrotta nei buchi
            if (showA && eles.length) {
                const segs = [];
                proc.points.forEach(p => { if (!Number.isFinite(p.ele)) return; if (p.newSeg || !segs.length) segs.push([]); segs[segs.length - 1].push(p); });
                segs.forEach(sg => {
                    if (!showV && sg.length > 1) {
                        ctx.fillStyle = vsMode ? 'rgba(52,211,153,0.08)' : 'rgba(52,211,153,0.15)'; ctx.beginPath();
                        ctx.moveTo(X(sg[0].t), h - B); sg.forEach(p => ctx.lineTo(X(p.t), Ya(p.ele * af))); ctx.lineTo(X(sg[sg.length - 1].t), h - B); ctx.closePath(); ctx.fill();
                    }
                    ctx.strokeStyle = vsMode ? 'rgba(52,211,153,0.45)' : '#34d399'; ctx.lineWidth = vsMode ? 1.2 : 1.8; ctx.beginPath();
                    sg.forEach((p, i) => { if (i) ctx.lineTo(X(p.t), Ya(p.ele * af)); else ctx.moveTo(X(p.t), Ya(p.ele * af)); });
                    ctx.stroke();
                });
            }
            // accelerazione: GPS totale e fattore di carico, in g (asse a sinistra)
            if (accMode) {
                const acc = state.accCache.acc, G = 9.80665;
                const vals = acc.map(a => a[3] / G).concat(proc.points.map(p => p.gl)).filter(Number.isFinite);
                const top = Math.max(1.5, ...vals) * 1.1;
                const Yg = v => T + (1 - v / top) * (h - T - B);
                const st3 = top > 4 ? 1 : top > 2 ? 0.5 : 0.25;
                ctx.fillStyle = '#fda4af'; ctx.textAlign = 'right';
                for (let v = 0; v <= top; v += st3) { gridLine(Yg(v)); ctx.fillText(v.toLocaleString('it-IT') + ' g', L - 4, Yg(v) + 3); }
                const line = (get, color) => {
                    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath(); let pen = false;
                    proc.points.forEach((p, i) => { const v = get(p, i); if (!Number.isFinite(v) || p.newSeg) { pen = false; if (!Number.isFinite(v)) return; } const x = X(p.t), y = Yg(v); if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; } });
                    ctx.stroke();
                };
                line((p, i) => acc[i][3] / G, '#fbbf24');
                line(p => p.gl, '#fb7185');
            }
            // velocità verticale (asse a sinistra, simmetrico attorno allo zero)
            if (vsMode) {
                const k = V.unit === 'ftmin' ? FT_MIN_PER_MS : 3600;
                const vs = (state.vsCache && state.vsCache.proc === proc) ? state.vsCache.vs : vsSeries(proc.points, V.src, V.win, state.geoidN);
                const vals = vs.filter(Number.isFinite).map(v => v * k);
                const m = Math.max(V.unit === 'ftmin' ? 100 : 60, ...vals.map(Math.abs)) * 1.15;
                const Yz = v => T + (1 - (v + m) / (2 * m)) * (h - T - B);
                const steps = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];
                const st2 = steps.find(x => m / x <= 3) || 100000;
                ctx.fillStyle = '#c4b5fd'; ctx.textAlign = 'right';
                for (let v = -Math.floor(m / st2) * st2; v <= m; v += st2) { gridLine(Yz(v)); ctx.fillText((v > 0 ? '+' : '') + v.toLocaleString('it-IT'), L - 4, Yz(v) + 3); }
                ctx.strokeStyle = 'rgba(196,181,253,0.5)'; ctx.beginPath(); ctx.moveTo(L, Yz(0)); ctx.lineTo(w - R, Yz(0)); ctx.stroke();
                ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 1.8; ctx.beginPath();
                let pen = false;
                proc.points.forEach((p, i) => {
                    if (!Number.isFinite(vs[i]) || p.newSeg) { pen = false; if (!Number.isFinite(vs[i])) return; }
                    const x = X(p.t), y = Yz(vs[i] * k);
                    if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
                });
                ctx.stroke();
            }
            // velocità e media
            if (showV) {
                ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.8; ctx.beginPath();
                series.forEach(([t, v], i) => { const x = X(t), y = Yv(v); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
                ctx.stroke();
                if (st.avg > 0) {
                    ctx.setLineDash([5, 4]); ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.2;
                    ctx.beginPath(); ctx.moveTo(L, Yv(speedOf(st.avg * 3.6))); ctx.lineTo(w - R, Yv(speedOf(st.avg * 3.6))); ctx.stroke(); ctx.setLineDash([]);
                    ctx.fillStyle = '#fbbf24'; ctx.textAlign = 'left'; ctx.fillText(`media ${kmh(st.avg)}`, L + 4, Yv(speedOf(st.avg * 3.6)) - 3);
                }
            }
            ctx.textAlign = 'left';
            if (showV) { ctx.fillStyle = '#7dd3fc'; ctx.fillText(speedU(), 2, h - 4); }
            if (showA) { ctx.fillStyle = '#6ee7b7'; ctx.textAlign = 'right'; ctx.fillText(V.altUnit, w - 2, h - 4); }
        }

        function drawMap(proc) {
            if (!state.raw.length || !root.L || el.mapBox.classList.contains('hidden')) return;
            const L = root.L, pts = proc.points;
            if (!state.map) {
                state.map = L.map(el.map, { zoomControl: true, attributionControl: true, maxZoom: 18 });
                const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
                const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, subdomains: 'abc', attribution: '© OpenTopoMap (CC-BY-SA), © OpenStreetMap' });
                const contours = contourLayer(L);
                osm.addTo(state.map); contours.addTo(state.map);
                L.control.layers({ 'Stradale': osm, 'Topografica': topo }, { 'Curve di livello': contours }, { collapsed: true }).addTo(state.map);
                state.map.on('baselayerchange', e => {
                    if (e.name === 'Topografica' && state.map.hasLayer(contours)) { state.map.removeLayer(contours); state.contoursAuto = true; }
                    else if (e.name === 'Stradale' && state.contoursAuto) { contours.addTo(state.map); state.contoursAuto = false; }
                });
                const fsCtl = L.control({ position: 'topright' });
                fsCtl.onAdd = () => {
                    const b = L.DomUtil.create('button', 'leaflet-bar');
                    b.type = 'button'; b.dataset.fsTarget = 'trkMapBox'; b.title = 'Schermo intero'; b.textContent = '⛶';
                    b.style.cssText = 'width:34px;height:34px;background:#fff;color:#111;font-size:16px;line-height:30px;cursor:pointer';
                    L.DomEvent.disableClickPropagation(b);
                    b.addEventListener('click', () => { if (root.toggleSkyFullscreen) root.toggleSkyFullscreen('trkMapBox'); });
                    return b;
                };
                fsCtl.addTo(state.map);
                if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => state.map.invalidateSize()).observe(el.map);
                const legend = L.control({ position: 'topleft' });
                legend.onAdd = () => { const d = L.DomUtil.create('div'); d.style.cssText = 'background:rgba(15,23,42,.75);color:#e2e8f0;font:11px system-ui;padding:2px 6px;border-radius:4px'; state.contourLegend = d; return d; };
                legend.addTo(state.map);
                const updLegend = () => {
                    if (!state.contourLegend) return;
                    const on = state.map.hasLayer(contours), iv = contourInterval(Math.min(15, Math.round(state.map.getZoom())));
                    state.contourLegend.textContent = on ? `Curve di livello ogni ${iv} m (marcate ogni ${iv * 5} m)` : '';
                    state.contourLegend.style.display = on ? '' : 'none';
                };
                state.map.on('zoomend overlayadd overlayremove', updLegend);
                state.updLegend = updLegend;
                state.layers = L.layerGroup().addTo(state.map);
                state.fitted = 0;
            }
            const key = `${pts.length}|${state.tracking}|${state.viewing}|${JSON.stringify(state.trackSettings || state.settings)}`;
            if (state.drawnKey === key && state.drawnCount !== -1) return;
            state.drawnKey = key; state.drawnCount = pts.length;
            state.layers.clearLayers();
            if (!pts.length) return;
            const segs = [];
            pts.forEach((p, i) => {
                if (p.newSeg || !segs.length) {
                    if (i) L.polyline([[pts[i - 1].lat, pts[i - 1].lon], [p.lat, p.lon]], { color: '#ef4444', weight: 2, dashArray: '4 6' }).addTo(state.layers);
                    segs.push([]);
                }
                segs[segs.length - 1].push([p.lat, p.lon]);
            });
            segs.filter(s => s.length > 1).forEach(s => L.polyline(s, { color: '#38bdf8', weight: 4 }).addTo(state.layers));
            drawSignal(L, pts);
            drawSites(L);
            const first = pts[0], last = pts[pts.length - 1];
            L.circleMarker([first.lat, first.lon], { radius: 6, color: '#22c55e', fillOpacity: 1 }).addTo(state.layers);
            L.circleMarker([last.lat, last.lon], { radius: 6, color: state.tracking ? '#f8fafc' : '#ef4444', fillOpacity: 1 }).addTo(state.layers);
            state.map.invalidateSize();
            if (state.updLegend) setTimeout(state.updLegend, 0);
            const all = pts.map(p => [p.lat, p.lon]);
            if (!state.tracking && state.sites && !state.hideSites) state.sites.forEach(s => all.push([s.lat, s.lon]));
            if (!state.tracking || !state.fitted || pts.length - state.fitted > 30) {
                if (all.length > 1) state.map.fitBounds(all, { padding: [20, 20], maxZoom: 17 }); else state.map.setView(all[0], 16);
                state.fitted = pts.length;
            }
        }

        /** Barra sopra la mappa: colore del percorso (semplice, tipo di rete, potenza) e antenne trovate */
        function renderMapBar(at, pts) {
            if (!el.mapBar) return;
            const n = (state.sites || []).length, C = root.SkyCells;
            if (!at && !n) { el.mapBar.innerHTML = ''; return; }
            const b = (v, t) => `<button type="button" data-sig="${v}" aria-pressed="${(state.sigMode || '') === v}" class="flex-1 min-h-[42px] px-2 rounded-lg text-sm font-semibold border ${(state.sigMode || '') === v ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-700 text-slate-300 bg-slate-900/60'}">${t}</button>`;
            const cov = at ? coverageOf(pts, at) : null, mode = at ? state.sigMode || '' : '';
            const sw = (c, t) => `<span class="inline-flex items-center gap-1.5 whitespace-nowrap"><i class="inline-block w-4 h-2.5 rounded-sm" style="background:${c}"></i>${t}</span>`;
            const legend = mode === 'net' ? cov.list.map(([k, v]) => sw(C.COVERAGE_COLORS[k], `${covName(k)} <b class="text-slate-100">${pct(v)}</b>`)).join('') : mode === 'dbm' ? themeLevels().map((c, i) => sw(c, C.LEVEL_NAMES[i])).join('') + sw('#475569', 'nessun segnale') : '';
            el.mapBar.innerHTML = `${at ? `<div class="flex gap-1.5" role="group" aria-label="Colore del percorso">${b('', 'Percorso')}${b('net', '📶 Copertura')}${b('dbm', 'Potenza')}</div>` : ''}${legend ? `<div class="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-sm text-slate-300">${legend}</div>` : ''}${n ? `<button type="button" data-sites aria-pressed="${!state.hideSites}" class="w-full mt-1.5 min-h-[42px] px-3 rounded-lg text-sm font-semibold border ${state.hideSites ? 'border-slate-700 text-slate-300 bg-slate-900/60' : 'border-blue-500 text-slate-100 bg-blue-950/30'}">📡 ${state.hideSites ? 'Mostra' : 'Nascondi'} ${n === 1 ? 'l’antenna trovata' : `le ${n} antenne trovate`}</button>` : ''}`;
            el.mapBar.querySelectorAll('[data-sig]').forEach(x => x.addEventListener('click', () => { state.sigMode = x.dataset.sig; recompute(); }));
            const s = el.mapBar.querySelector('[data-sites]'); if (s) s.addEventListener('click', () => { state.hideSites = !state.hideSites; recompute(); });
        }
        const themeLevels = () => root.SkyCells.levelColors(n => (getComputedStyle(document.documentElement).getPropertyValue('--sg-' + n).trim() || '128 128 128').split(/\s+/).map(Number));
        function drawSignal(L, pts) {
            const at = signalLookup(state.signals, (state.trackSettings || {}).signalEveryS), C = root.SkyCells;
            renderMapBar(at, pts);
            if (!at || !state.sigMode) return;
            const colors = themeLevels(), net = state.sigMode === 'net', none = net ? 'NESSUNA' : -1;
            const color = lv => (net ? C.COVERAGE_COLORS[lv] : lv < 0 ? '#475569' : colors[lv]);
            // tratti consecutivi uguali: una linea sola
            let run = null;
            const range = r => (r.max > -999 ? `${r.min === r.max ? r.min : `${r.min}…${r.max}`} dBm` : '');
            const close = () => { if (run && run.p.length > 1) { const r = run; L.polyline(r.p, { color: color(r.lv), weight: 6, dashArray: r.lv === none ? '2 8' : null }).bindPopup(r.lv === none ? '<b>Nessun segnale</b>' : `<b>${net ? r.labels.size > 1 ? [...r.labels].map(esc).join(', ') : esc(r.s.label) : C.LEVEL_NAMES[r.lv]}</b>${net ? '' : ` · ${esc(r.s.label)}`}${r.s.op ? ` · ${esc(r.s.op)}` : ''}<br>${range(r)}`).addTo(state.layers); } run = null; };
            pts.forEach((p, i) => {
                const s = at(p.t), lv = !s ? null : net ? s.cov : s.c && Number.isFinite(s.c.lvl) ? s.c.lvl : s.c ? null : -1;
                if (p.newSeg || lv === null || !run || run.lv !== lv) {
                    const join = run && !p.newSeg && lv !== null ? run.p[run.p.length - 1] : null;
                    close();
                    run = lv === null ? null : { lv, s, p: join && i ? [join] : [], min: 999, max: -999, labels: new Set() };
                }
                if (run) { run.p.push([p.lat, p.lon]); run.labels.add(s.label); if (s.c && Number.isFinite(s.c.dbm)) { run.min = Math.min(run.min, s.c.dbm); run.max = Math.max(run.max, s.c.dbm); } }
            });
            close();
        }
        /** Antenne trovate registrando insieme a Reti mobili: posizione e margine di errore */
        function drawSites(L) {
            if (state.tracking || state.hideSites) return;
            (state.sites || []).forEach(s => {
                if (s.r) L.circle([s.lat, s.lon], { radius: s.r, color: '#334155', weight: 1.5, fillOpacity: 0.08, interactive: false }).addTo(state.layers);
                L.marker([s.lat, s.lon], { keyboard: false, icon: L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: `<div style="width:34px;height:34px;border-radius:50%;background:#fff;border:2px solid #334155;display:flex;align-items:center;justify-content:center;font-size:17px">${s.props.confermata ? '🗼' : '📡'}</div>` }) })
                    .bindPopup(`<b>${esc(s.title)}</b><br>${esc(s.text)}${s.r ? `<br>errore stimato ±${Math.round(s.r / 10) * 10} m` : ''}`).addTo(state.layers);
            });
        }

        // ---------- ciclo di vita ----------
        async function init() {
            let bgPref = false;
            try { bgPref = localStorage.getItem('skyguardian.track.bg') === '1'; } catch (e) { /* ignora */ }
            setBg(!!plugin && bgPref);
            await recoverInterrupted();
            if (plugin) {
                await resumeIfActive();
                // percorso avviato dal widget con l'app aperta
                try { await plugin.addListener('started', () => { resumeIfActive().then(renderAll); }); } catch (e) { /* ignora */ }
            }
            await refreshArchive();
            renderAll();
        }
        // percorso in corso nel servizio nativo (pagina ricaricata, o avviato dal widget)
        async function resumeIfActive() {
            if (!plugin || state.tracking) return;
            try {
                const s = await plugin.status();
                state.power = s;
                if (s.active) {
                    state.tracking = true; state.background = s.background; state.startedAt = s.startedAt; state.raw = []; state.beats = []; state.signals = []; state.paused = !!s.paused;
                    try { state.trackSettings = normalizeSettings(JSON.parse(s.settings || '{}')); } catch (e) { state.trackSettings = state.settings; }
                    stopPreview();
                    await attachTrackListeners();
                    await syncPoints();
                    clearInterval(state.ticker);
                    state.ticker = setInterval(() => { pullSignals(); scheduleRender(); }, 1000);
                }
            } catch (e) { /* plugin non pronto */ }
        }
        function setOpen(open) {
            state.open = open;
            if (opts.onLiveActive) opts.onLiveActive(open && document.visibilityState !== 'hidden');
            if (open) checkLinked();
            if (open && document.visibilityState !== 'hidden') { startPreview(); refreshPower(); render(); setTimeout(() => { if (state.map) state.map.invalidateSize(); recompute(); }, 150); }
            else stopPreview();
        }
        async function onVisibility(visible) {
            if (opts.onLiveActive) opts.onLiveActive(visible && state.open);
            if (!visible) { stopPreview(); return; }
            if (plugin && !state.tracking) { await recoverInterrupted(); await resumeIfActive(); await refreshArchive(); }
            if (state.tracking && plugin) { try { await syncPoints(); } catch (e) { /* ignora */ } }
            if (state.open) { startPreview(); refreshPower(); }
            renderAll();
        }
        window.addEventListener('resize', scheduleRender);
        renderSettings();
        // unità di misura cambiate: quota e velocità verticale seguono metri/piedi, il resto si ridisegna
        if (root.addEventListener) root.addEventListener('sg-units', e => {
            if (e.detail.changed === 'length') {
                const vs = root.SkyUnits.cfg().length === 'ft' ? { unit: 'ftmin', altUnit: 'ft' } : { unit: 'mh', altUnit: 'm' };
                [state.settings, state.trackSettings, state.vsView].forEach(s => { if (s) Object.assign(s.vs || s, vs); });
                saveSettings(); renderSettings();
            }
            recompute();
        });
        init();
        /** Nuova frequenza dell'anteprima GPS (1/2/3 Hz) */
        function restartPreview() { if (state.previewOn) { stopPreview(); startPreview(); } }
        /** Percorso come lettura delle antenne: stesso disegno, con tutti i punti del GPS (per la mappa di Reti mobili) */
        async function coverageScans(id) {
            const rec = await archive.get(id).catch(() => null), at = rec && signalLookup(rec.signals, rec.settings && rec.settings.signalEveryS);
            if (!at) return null;
            return rec.points.map(fromArray).map(p => { const s = at(p.t); return s ? { t: p.t, lat: p.lat, lon: p.lon, acc: p.hAcc, serving: s.c } : null; }).filter(Boolean);
        }
        return { setOpen, onVisibility, restartPreview, renderArchive, coverageScans, gpxOf, recordings: () => archive.list(), profile, coverageBar,
                 /** Avvio dal pannello unico: '' se è partito, altrimenti il motivo; cellsError se sono mancate solo le antenne */
                 async start(o) { if (state.tracking) return 'Un percorso è già in corso.'; if (plugin) setBg(!!o.bg); await startTrack(o.cells ? { settings: o.cells } : false); return state.tracking ? '' : state.startError || 'Percorso non avviato.'; },
                 get cellsError() { return state.cellsError; }, get background() { return bgOn(); }, get paused() { return state.paused; }, get linked() { return !!(state.tracking && (state.trackSettings || {}).linked); },
                 pause: pauseTrack, resume: resumeTrack, stop: () => finishTrack(false),
                 find: startedAt => state.archive.find(r => r.startedAt === startedAt) || null, exportGpx: async id => { const r = await archive.get(id); if (r) await exportGpx(r); }, rename: renameTrack, remove: removeTrack,
                 /** Campi del profilo anche nel pannello di avvio */
                 launch: { profile, mount(box, changed) { fieldBoxes.set(box, changed); renderFields(box); this.box = box; }, unmount() { fieldBoxes.delete(this.box); } },
                 get tracking() { return state.tracking; }, get points() { return state.raw; },
                 setLiveConfig(cfg) { state.liveCfg = cfg; },
                 /** Profilo «Volo in aereo» (scelto o in registrazione): il riquadro considera sempre il volo */
                 get flightProfile() { return !!(state.tracking && state.trackSettings && state.trackSettings.flight); } };   // flightProfile: solo durante un percorso registrato in volo
    }

    const api = { calc, createPanel, archive, contourLayer };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SkyTracker = api;
})(typeof window !== 'undefined' ? window : globalThis);
