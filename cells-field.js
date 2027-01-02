/**
 * Mappa stimata della copertura (gradiente) di «Reti mobili».
 *
 * 1. Modello: per ogni cella letta, potenza e attenuazione con la distanza si ricavano dalle sue letture, attorno alla
 *    posizione stimata o confermata dell'antenna (con i settori e, se ci sono le quote, l'ombra dei rilievi).
 * 2. Correzione: lo scarto tra letture e modello si distribuisce attorno ai punti misurati (kriging).
 * 3. Incertezza: cresce allontanandosi dalle letture e decide la trasparenza del colore.
 * Il resto sono i file: GeoJSON a fasce, GeoTIFF, KMZ, PNG con coordinate.
 */
(function (root, factory) {
    const api = factory(typeof module === 'object' && module.exports ? require('./cells.js') : root.SkyCells);
    if (typeof module === 'object' && module.exports) module.exports = api; else root.SkyCellField = api;
})(typeof self !== 'undefined' ? self : this, function (C) {
    'use strict';
    const ok = Number.isFinite, RAD = Math.PI / 180, M_LAT = 111320, GENS = [2, 3, 4, 5];
    const mLon = lat => M_LAT * Math.cos(lat * RAD);
    const F = {
        reach: 3000,             // oltre questa distanza dalle letture non si stima nulla (m)
        perSector: 3,            // letture usate per punto: le 3 più vicine in ognuna delle 8 direzioni
        corr: [100, 200, 400, 800],   // quanto lontano una lettura «parla» dei dintorni (m): si sceglie con la prova
        hide: 150,               // prova: si nasconde una lettura e tutte quelle entro questa distanza (m)
        noise: 3,                // rumore di una singola lettura (dB)
        growM: 300,              // da questa distanza l'errore del modello comincia a contare (m)
        sdFull: 7, sdNone: 11.5, // incertezza con colore pieno e con colore che sparisce (dB)
        mast: 25, phone: 1.5,    // altezze dal suolo ipotizzate (m)
        maxLoss: 35,             // ombra massima di un rilievo (dB)
        maxReadings: 2500, maxSites: 80,
    };
    /** Valore dato ai punti senza segnale: appena sotto l'ultimo livello utile */
    const floorOf = gen => C.LIMITS[gen][0] - 10;

    // ---------------------------------------------------------------- livelli continui e colori
    /** Potenza → 0…5: gli interi sono i confini tra i livelli (1 = da Pessimo a Debole … 4 = da Buono a Ottimo) */
    function score(gen, dbm) {
        const l = C.LIMITS[gen] || C.LIMITS[4];
        if (dbm <= l[0]) return Math.max(0, 1 - (l[0] - dbm) / 12);
        for (let i = 1; i < 4; i++) if (dbm <= l[i]) return i + (dbm - l[i - 1]) / (l[i] - l[i - 1]);
        return Math.min(5, 4 + (dbm - l[3]) / 12);
    }
    /** Colore sfumato: al centro di ogni livello è quello della legenda. colors: cinque [r, g, b] */
    function colorAt(s, colors) {
        const k = Math.max(0, Math.min(3.9999, s - 0.5)), i = Math.floor(k), f = k - i;
        return [0, 1, 2].map(j => Math.round(colors[i][j] * (1 - f) + colors[i + 1][j] * f));
    }

    // ---------------------------------------------------------------- letture
    const plmnOf = r => `${r.mcc || ''}${r.mnc || ''}`;
    /** Letture della cella in uso, per rete, in riquadri di 25 m. Le celle 5G aggiunte al 4G (NSA) contano come 5G */
    function readings(agg, plmn) {
        const m = new Map();
        const add = r => { if (plmn && plmnOf(r) !== plmn) return; if (!C.LIMITS[r.gen]) return; Object.entries(r.bins).forEach(([k, b]) => {
            if (!(b[10] > 0)) return;
            const id = r.gen + '|' + k, g = m.get(id) || { gen: r.gen, lat: 0, lon: 0, dbm: 0, n: 0 }, w = b[10];
            g.lat += w * b[2] / b[0]; g.lon += w * b[3] / b[0]; g.dbm += w * b[1] / b[0]; g.n += w; m.set(id, g);
        }); };
        agg.cells.forEach(add); agg.radios.forEach(r => { if (r.gen === 5) { const used = {}; Object.entries(r.bins).forEach(([k, b]) => { used[k] = b[10] > 0 ? b : Object.assign([], b, { 10: b[0] }); }); add(Object.assign({}, r, { bins: used })); } });
        return [...m.values()].map(g => ({ gen: g.gen, lat: g.lat / g.n, lon: g.lon / g.n, dbm: g.dbm / g.n, n: g.n }));
    }
    /** Dal tracciato leggero di un rilevamento (archivi importati): [ora, lat, lon, gen, dBm, …] */
    const pathReadings = (p, plmn) => p.path.filter(x => x[1] !== null && x[4] !== null && C.LIMITS[x[3]] && (!plmn || keyPlmn(p.keys[x[7]]) === plmn || !p.keys[x[7]])).flatMap(x => [{ gen: x[3], lat: x[1], lon: x[2], dbm: x[4], n: 1 }].concat(x[3] === 4 && ok(x[8]) ? [{ gen: 5, lat: x[1], lon: x[2], dbm: x[8], n: 1 }] : []));
    const keyPlmn = k => { const a = String(k || '').split('.'); return a.length > 3 ? a[1] + a[2] : ''; };
    /** Punti letti senza segnale: valgono per l'operatore usato in quel rilevamento */
    function lostPoints(p, plmn) {
        const n = {};
        p.path.forEach(x => { const q = keyPlmn(p.keys[x[7]]); if (q) n[q] = (n[q] || 0) + 1; });
        const main = (Object.entries(n).sort((a, b) => b[1] - a[1])[0] || [''])[0];
        return main && plmn && main !== plmn ? [] : p.path.filter(x => x[1] !== null && x[3] === 0).map(x => ({ lat: x[1], lon: x[2] }));
    }
    /** Operatori presenti in archivio, dal più letto: [{ plmn, mcc, mnc, n }] */
    function operators(agg) {
        const m = new Map();
        agg.cells.forEach(r => { if (!r.mcc || !(r.used > 0)) return; const k = plmnOf(r), o = m.get(k) || { plmn: k, mcc: r.mcc, mnc: r.mnc, n: 0 }; o.n += r.used; m.set(k, o); });
        return [...m.values()].sort((a, b) => b.n - a.n);
    }

    // ---------------------------------------------------------------- ombra dei rilievi
    /** Perdita (dB) per il rilievo che sporge di più sopra la linea antenna–telefono; 0 se la vista è libera. dem(x, y) in metri locali → quota */
    function terrainLoss(dem, ax, ay, bx, by, mhz) {
        const d = Math.hypot(bx - ax, by - ay);
        if (d < 150) return 0;
        const za = dem(ax, ay) + F.mast, zb = dem(bx, by) + F.phone;
        if (!ok(za) || !ok(zb)) return 0;
        const n = Math.max(4, Math.min(48, Math.ceil(d / 80))), lambda = 300 / (mhz || 1800);
        let v = 0;
        for (let i = 1; i < n; i++) {
            const t = i / n, d1 = d * t, d2 = d - d1, h = dem(ax + (bx - ax) * t, ay + (by - ay) * t) + d1 * d2 / (2 * 8495000) - (za + (zb - za) * t);
            if (h > 0) { const k = h * Math.sqrt(2 * d / (lambda * d1 * d2)); if (k > v) v = k; }
        }
        if (v <= 0) return 0;
        const j = 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
        return Math.min(F.maxLoss, j * Math.min(1, v / 0.5));
    }

    // ---------------------------------------------------------------- modello di ogni cella
    const pattern = off => { const d = Math.abs(((off % 360) + 540) % 360 - 180); return Math.min(C.EST.back, 12 * (d / C.EST.beam) ** 2); };
    /**
     * Celle con la posizione dell'antenna e la legge potenza–distanza ricavata dalle letture (con valori tipici di partenza).
     * o: { agg, sites (con lat, lon, r, est, cells), plmn, origin: { lat, lon, kx }, dem } — cede il passo dopo ogni antenna
     */
    function* cellModels(o) {
        const index = C.radioIndex(o.agg), out = [], { lat, lon, kx } = o.origin, dem = o.dem;
        const radios5 = [...o.agg.radios.values()].filter(r => r.gen === 5 && r.anchor);
        for (const s of o.sites) {
            const sx = (s.lon - lon) * kx, sy = (s.lat - lat) * M_LAT, list = [], obs = C.siteObservations(s, o.agg, index, false);
            if (obs) list.push(...obs.list.map(c => ({ c, o: obs.o, k: obs.kx })));
            radios5.filter(r => Object.entries(r.anchor).sort((a, b) => b[1] - a[1])[0][0] === s.k).forEach(r => { const q = C.siteObservations({ cells: [r] }, o.agg, index, false); if (q) q.list.forEach(c => list.push({ c, o: q.o, k: q.kx })); });
            const site = { x: sx, y: sy, k: s.k, soft: Math.hypot(C.EST.near, s.fix ? 0 : 0.5 * (s.r || 300)), cells: [] };
            list.forEach(({ c, o: org, k }) => {
                const rec = o.agg.cells.get(c.k) || o.agg.radios.get(c.k), mhz = rec && rec.freq > 100 ? rec.freq : 1800, az = s.est && s.est.az ? s.est.az[C.hostCell(c.k) || c.k] : undefined;   // il 5G senza codice punta come la cella 4G con cui lavora
                const D = new Float64Array(c.N), A = new Float64Array(c.N), S = new Float64Array(c.N);
                for (let i = 0; i < c.N; i++) {
                    const x = (org.lon + c.X[i] / k - lon) * kx, y = (org.lat + c.Y[i] / M_LAT - lat) * M_LAT;
                    D[i] = 10 * Math.log10(Math.hypot(x - sx, y - sy, site.soft) / 1000);
                    A[i] = az === undefined ? 0 : pattern(Math.atan2(x - sx, y - sy) / RAD - az);
                    S[i] = dem ? terrainLoss(dem, sx, sy, x, y, mhz) : 0;
                }
                site.cells.push({ gen: c.gen, k: c.k, mhz, az, N: c.N, P: c.P, W: c.W, mu: c.mu, D, A, S, p0: c.mu, n: C.EST.n });
            });
            if (site.cells.length) out.push(site);
            yield;
        }
        return out;
    }
    /** Potenza a 1 km ed esponente della cella, con quanto pesa l'ombra dei rilievi (shade 0…1); restituisce lo scarto */
    function fitCell(c, shade) {
        const ip = 1 / C.EST.p0Sd ** 2, iq = 1 / C.EST.nSd ** 2;
        let a = ip, b = 0, d = iq, u = c.mu * ip, v = C.EST.n * iq;
        for (let i = 0; i < c.N; i++) { const w = c.W[i], y = c.P[i] + c.A[i] + shade * c.S[i], x = -c.D[i]; a += w; b += w * x; d += w * x * x; u += w * y; v += w * x * y; }
        const det = a * d - b * b;
        c.p0 = (d * u - b * v) / det; c.n = (a * v - b * u) / det;
        let chi = ip * (c.p0 - c.mu) ** 2 + iq * (c.n - C.EST.n) ** 2;
        for (let i = 0; i < c.N; i++) chi += c.W[i] * (c.P[i] + c.A[i] + shade * c.S[i] - c.p0 + c.n * c.D[i]) ** 2;
        return chi;
    }
    /** Quanto contano davvero i rilievi, secondo le letture: se non spiegano nulla il loro peso scende */
    function fitShade(sites, dem) {
        let best = null;
        (dem ? [0, 0.3, 0.6, 1] : [0]).forEach(k => { let chi = dem ? ((k - 0.6) / 0.4) ** 2 : 0; sites.forEach(s => s.cells.forEach(c => { chi += fitCell(c, k); })); if (!best || chi < best.chi) best = { chi, k }; });
        sites.forEach(s => s.cells.forEach(c => fitCell(c, best.k)));
        return best.k;
    }
    /** Potenza della cella più forte della rete gen in (x, y) secondo il modello; NaN se non ci sono antenne di quella rete */
    function trendAt(M, gen, x, y) {
        const best = [], sites = M.sites;
        for (const s of sites) {
            const dx = x - s.x, dy = y - s.y, d = 10 * Math.log10(Math.hypot(dx, dy, s.soft) / 1000); let top = -Infinity, mhz = 1800, az = null;
            for (const c of s.cells) { if (c.gen !== gen) continue; let p = c.p0 - c.n * d; if (c.az !== undefined) { if (az === null) az = Math.atan2(dx, dy) / RAD; p -= pattern(az - c.az); } if (p > top) { top = p; mhz = c.mhz; } }
            if (top > -Infinity) best.push([top, s, mhz]);
        }
        if (!best.length) return NaN;
        if (!M.dem || !M.shade) return best.reduce((a, b) => Math.max(a, b[0]), -Infinity);
        best.sort((a, b) => b[0] - a[0]);
        let v = -Infinity;
        for (let i = 0; i < best.length && i < 6 && best[i][0] > v; i++) v = Math.max(v, best[i][0] - M.shade * terrainLoss(M.dem, best[i][1].x, best[i][1].y, x, y, best[i][2]));
        return v;
    }

    // ---------------------------------------------------------------- correzione con le letture
    const MAXK = 8 * F.perSector, K = new Float64Array(MAXK * MAXK), B = new Float64Array(MAXK), Z = new Float64Array(MAXK);
    /** Scarto stimato e varianza residua (kriging semplice) dalle letture scelte. R: { x, y, r, v } */
    function krige(R, ids, n, x, y, s2, corr) {
        if (!n) return [0, s2];
        for (let i = 0; i < n; i++) {
            const a = ids[i];
            for (let j = 0; j <= i; j++) { const b = ids[j]; K[i * n + j] = s2 * Math.exp(-Math.hypot(R.x[a] - R.x[b], R.y[a] - R.y[b]) / corr) + (i === j ? R.v[a] : 0); }
            B[i] = s2 * Math.exp(-Math.hypot(R.x[a] - x, R.y[a] - y) / corr);
        }
        let m = 0, q = 0;
        for (let i = 0; i < n; i++) {   // Cholesky, e nello stesso giro L·b = B e L·z = r
            for (let j = 0; j <= i; j++) { let t = K[i * n + j]; for (let k = 0; k < j; k++) t -= K[i * n + k] * K[j * n + k]; K[i * n + j] = i === j ? Math.sqrt(Math.max(t, 1e-6)) : t / K[j * n + j]; }
            let b = B[i], z = R.r[ids[i]];
            for (let k = 0; k < i; k++) { b -= K[i * n + k] * B[k]; z -= K[i * n + k] * Z[k]; }
            B[i] = b / K[i * n + i]; Z[i] = z / K[i * n + i];
            m += B[i] * Z[i]; q += B[i] * B[i];
        }
        return [m, Math.max(0, s2 - q)];
    }
    const sector = (dx, dy) => (dx >= 0 ? 1 : 0) | (dy >= 0 ? 2 : 0) | (Math.abs(dx) > Math.abs(dy) ? 4 : 0);
    /** Le letture più vicine attorno a (x, y), al massimo perSector per direzione. skip2: si ignorano quelle più vicine di così (al quadrato) */
    function pickNear(R, x, y, buf, skip2) {
        const { id, d2, cnt } = buf, S = F.perSector, far = F.reach * F.reach; cnt.fill(0); let min = Infinity;
        for (let i = 0; i < R.N; i++) {
            const dx = R.x[i] - x, dy = R.y[i] - y, d = dx * dx + dy * dy;
            if (d > far || d < skip2) continue;
            if (d < min) min = d;
            const s = sector(dx, dy), o = s * S; let n = cnt[s];
            if (n === S && d >= d2[o + S - 1]) continue;
            if (n < S) cnt[s] = ++n;
            let j = o + n - 1; while (j > o && d2[j - 1] > d) { d2[j] = d2[j - 1]; id[j] = id[j - 1]; j--; }
            d2[j] = d; id[j] = i;
        }
        let n = 0; for (let s = 0; s < 8; s++) for (let j = 0; j < cnt[s]; j++) buf.out[n++] = id[s * S + j];
        buf.n = n; buf.min = Math.sqrt(min);
        return buf;
    }
    const nearBuf = () => ({ id: new Int32Array(MAXK), d2: new Float64Array(MAXK), cnt: new Int32Array(8), out: new Int32Array(MAXK), n: 0, min: Infinity });

    /** Letture → metri locali, unite in riquadri più grandi se sono troppe o più fitte della griglia */
    function pack(list, gen, org, step) {
        let pts;
        for (let s = Math.max(C.BIN_M, step); ; s *= 1.5) {
            const m = new Map();
            list.forEach(r => { const x = (r.lon - org.lon) * org.kx, y = (r.lat - org.lat) * M_LAT, k = Math.floor(x / s) + '|' + Math.floor(y / s), g = m.get(k) || [0, 0, 0, 0]; g[0] += r.n * x; g[1] += r.n * y; g[2] += r.n * r.dbm; g[3] += r.n; m.set(k, g); });
            pts = [...m.values()]; if (pts.length <= F.maxReadings) break;
        }
        const N = pts.length, R = { gen, N, x: new Float64Array(N), y: new Float64Array(N), z: new Float64Array(N), v: new Float64Array(N), r: new Float64Array(N) };
        pts.forEach((g, i) => { R.x[i] = g[0] / g[3]; R.y[i] = g[1] / g[3]; R.z[i] = g[2] / g[3]; R.v[i] = F.noise * F.noise / Math.min(g[3], 4) + 1; });
        return R;
    }
    /** Errore in più lontano dalle letture (dB): cresce con la distanza, e di più dove la prova va peggio (rilievi, città fitta) */
    const growth = rmse => (ok(rmse) ? Math.max(8, Math.min(28, 2 * rmse * (rmse / 5.2) ** 2)) : 14);
    const GROW = (d, g) => g * Math.log10(1 + d / F.growM);

    /**
     * Calcola la mappa. Generatore: cede il passo spesso, così la pagina resta fluida; il valore finale è la griglia (null senza letture).
     * o: { readings, lost, agg, sites, plmn, gen (0 = tutte), bounds: { s, n, w, e }, cell (m), dem(lat, lon) | null, maxCells }
     */
    function* compute(o) {
        const b = o.bounds, ref = Math.round((b.s + b.n) / 2), org = { lat: (b.s + b.n) / 2, lon: (b.w + b.e) / 2 }; org.kx = mLon(org.lat);
        // griglia agganciata a multipli fissi: spostando la mappa i valori non «ballano»
        let cell = o.cell, dLat, dLon, i0, j0, w, h;
        for (; ; cell *= 1.25) { dLat = cell / M_LAT; dLon = cell / mLon(ref); i0 = Math.floor(b.w / dLon); j0 = Math.floor(b.s / dLat); w = Math.ceil(b.e / dLon) - i0; h = Math.ceil(b.n / dLat) - j0; if (w * h <= (o.maxCells || 60000)) break; }
        const padY = F.reach / M_LAT, padX = F.reach / org.kx, near = r => r.lat > b.s - padY && r.lat < b.n + padY && r.lon > b.w - padX && r.lon < b.e + padX;
        const list = o.readings.filter(near), lost = (o.lost || []).filter(near), used = GENS.filter(g => list.some(r => r.gen === g));
        const want = o.gen ? used.filter(g => g === o.gen) : used;
        if (!want.length) return null;
        yield;
        const dem = o.dem ? (x, y) => o.dem(org.lat + y / M_LAT, org.lon + x / org.kx) : null;
        const centre = s => Math.hypot((s.lon - org.lon) * org.kx, (s.lat - org.lat) * M_LAT), half = Math.hypot((b.n - b.s) * M_LAT, (b.e - b.w) * org.kx) / 2;
        const sites = o.sites.filter(s => ok(s.lat) && (!o.plmn || plmnOf(s) === o.plmn) && centre(s) < half + 20000).sort((p, q) => centre(p) - centre(q)).slice(0, F.maxSites);
        const M = { sites: yield* cellModels({ agg: o.agg, sites, origin: org, dem }), dem };
        M.shade = fitShade(M.sites, dem);
        // reti presenti, con gli scarti dal modello
        const buf = nearBuf(), nets = {};
        for (const g of used) {
            const all = list.filter(r => r.gen === g).concat(lost.map(r => ({ gen: g, lat: r.lat, lon: r.lon, dbm: floorOf(g), n: 1 }))), R = pack(all, g, org, Math.min(100, cell * 0.8));
            nets[g] = { R };
            if (!want.includes(g)) continue;
            const mean = R.z.reduce((a, v) => a + v, 0) / R.N, lo = floorOf(g) - 6, T = nets[g].trend = (x, y) => { const v = trendAt(M, g, x, y); return ok(v) ? Math.max(lo, v) : mean; };
            let sum = 0;
            for (let i = 0; i < R.N; i++) { R.r[i] = R.z[i] - T(R.x[i], R.y[i]); sum += R.r[i]; if (i % 60 === 59) yield; }
            const k = R.N / (R.N + 4), off = k * sum / R.N;   // scarto medio del modello in questa zona (poche letture: conta meno)
            let s2 = 0; for (let i = 0; i < R.N; i++) { R.r[i] -= off; s2 += R.r[i] * R.r[i]; }
            nets[g].off = off; nets[g].s2 = Math.max(16, Math.min(225, (s2 + 4 * 64) / (R.N + 4)));
            // prova: letture nascoste insieme a quelle vicine, previste con le altre
            const step = Math.max(1, Math.floor(R.N / 200)), err = F.corr.map(() => 0); let n = 0;
            for (let i = 0; i < R.N; i += step) {
                pickNear(R, R.x[i], R.y[i], buf, F.hide * F.hide);
                if (!buf.n || buf.min > 2.5 * F.hide) continue;
                n++; F.corr.forEach((L, q) => { err[q] += (krige(R, buf.out, buf.n, R.x[i], R.y[i], nets[g].s2, L)[0] - R.r[i]) ** 2; });
                if (n % 20 === 0) yield;
            }
            const q = n >= 12 ? err.indexOf(Math.min(...err)) : 1;
            nets[g].corr = F.corr[q]; nets[g].rmse = n >= 12 ? Math.sqrt(err[q] / n) : NaN; nets[g].tested = n; nets[g].grow = growth(nets[g].rmse);
            yield;
        }
        const out = { w, h, cell, south: j0 * dLat, west: i0 * dLon, dLat, dLon, dbm: new Float32Array(w * h).fill(NaN), sd: new Float32Array(w * h).fill(NaN), conf: new Float32Array(w * h), gen: new Uint8Array(w * h),
                      shade: M.shade, terrain: !!dem, sites: M.sites.length, nets: {} };
        want.forEach(g => { const n = nets[g]; out.nets[g] = { n: n.R.N, rmse: n.rmse, tested: n.tested, corr: n.corr, sd: Math.sqrt(n.s2), off: n.off }; });
        const share = new Float64Array(6), rows = { x: 0 };
        for (let j = 0; j < h; j++) {       // riga 0 = nord
            const y = ((j0 + h - 1 - j + 0.5) * dLat - org.lat) * M_LAT;
            for (let i = 0; i < w; i++) {
                const x = ((i0 + i + 0.5) * dLon - org.lon) * org.kx;
                // rete prevalente nei dintorni: conta ciò che il telefono ha davvero usato (a parità si preferisce il 5G)
                let sum = 0, g = 0, top = 0;
                for (const u of used) { const R = nets[u].R; let s = 0; for (let q = 0; q < R.N; q++) { const dx = R.x[q] - x, dy = R.y[q] - y, d = dx * dx + dy * dy + 6400; s += 1 / (d * d); } share[u] = s; sum += s; if (want.includes(u) && s * (u === 5 ? 1.5 : 1) > top) { top = s * (u === 5 ? 1.5 : 1); g = u; } }
                if (!g) continue;
                const N = nets[g]; pickNear(N.R, x, y, buf, 0);
                if (!buf.n) continue;
                const [m, v] = krige(N.R, buf.out, buf.n, x, y, N.s2, N.corr), sd = Math.sqrt(v + GROW(buf.min, N.grow) ** 2), c = j * w + i;
                out.conf[c] = Math.max(0, Math.min(1, (F.sdNone - sd) / (F.sdNone - F.sdFull))) * Math.min(1, 1.5 * (1 - buf.min / F.reach)) * (o.gen ? Math.min(1, 2.5 * share[g] / sum) : 1);
                if (!out.conf[c]) continue;
                out.dbm[c] = Math.max(C.SCALE[g][0], Math.min(C.SCALE[g][1], N.trend(x, y) + N.off + m)); out.sd[c] = sd; out.gen[c] = g;
                if ((++rows.x & 63) === 0) yield (j + i / w) / h;
            }
            yield (j + 1) / h;
        }
        return out;
    }
    function run(o) { const g = compute(o); let r; do r = g.next(); while (!r.done); return r.value; }
    /** Valore in un punto: { dbm, sd, gen, conf } oppure null */
    function valueAt(f, lat, lon) {
        const i = Math.floor((lon - f.west) / f.dLon), j = f.h - 1 - Math.floor((lat - f.south) / f.dLat), c = j * f.w + i;
        return i < 0 || j < 0 || i >= f.w || j >= f.h || !(f.conf[c] > 0) ? null : { dbm: f.dbm[c], sd: f.sd[c], gen: f.gen[c], conf: f.conf[c] };
    }
    const boundsOf = f => ({ s: f.south, n: f.south + f.h * f.dLat, w: f.west, e: f.west + f.w * f.dLon });

    // ---------------------------------------------------------------- immagine
    /** Pixel RGBA (riga 0 = nord). mercator: righe spaziate come sulla mappa web, altrimenti come i gradi (KML, PNG con coordinate) */
    function pixels(f, colors, mercator, opacity) {
        const { w, h } = f, px = new Uint8ClampedArray(w * h * 4), b = boundsOf(f), my = lat => Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)), t0 = my(b.n), t1 = my(b.s), top = (opacity || 0.72) * 255;
        for (let j = 0; j < h; j++) {
            let r = j;
            if (mercator) { const lat = (2 * Math.atan(Math.exp(t0 + (t1 - t0) * (j + 0.5) / h)) - Math.PI / 2) / RAD; r = Math.max(0, Math.min(h - 1, h - 1 - Math.floor((lat - f.south) / f.dLat))); }
            for (let i = 0; i < w; i++) { const c = r * w + i; if (!(f.conf[c] > 0)) continue; const q = (j * w + i) * 4, k = colorAt(score(f.gen[c], f.dbm[c]), colors); px[q] = k[0]; px[q + 1] = k[1]; px[q + 2] = k[2]; px[q + 3] = top * f.conf[c]; }
        }
        return px;
    }

    // ---------------------------------------------------------------- GeoJSON a fasce
    const MIN_CONF = 0.25;
    /** Fasce di livello come poligoni senza buchi né sovrapposizioni: [{ gen, lvl, polygons: [[anello, buchi…]] }] (coordinate lon, lat) */
    function bands(f, minConf) {
        const { w, h } = f, cut = minConf === undefined ? MIN_CONF : minConf, S = new Float64Array(w * h);
        for (let c = 0; c < w * h; c++) { let s = f.conf[c] >= cut ? score(f.gen[c], f.dbm[c]) : NaN; if (ok(s)) for (let l = 1; l < 5; l++) if (Math.abs(s - l) < 1e-6) s = l + 1e-6; S[c] = s; }
        return trace(f, S, (a, d) => f.gen[a] || f.gen[d]);
    }
    /** Poligoni tra un intero e il successivo dei valori S (NaN = fuori); only: soltanto quella fascia */
    function trace(f, S, genAt, only) {
        const { w, h } = f, edges = new Map(), at = new Map();
        const P = c => ({ k: 'v' + c, x: c % w, y: (c / w) | 0 });
        // punto in cui il lato a–b attraversa il livello l: stesso nome e stessa posizione da qualunque triangolo lo si guardi
        const X = (a, b, l) => { const [p, q] = a < b ? [a, b] : [b, a], t = (l - S[p]) / (S[q] - S[p]), A = P(p), B2 = P(q); return { k: `${p}_${q}_${l}`, x: A.x + t * (B2.x - A.x), y: A.y + t * (B2.y - A.y) }; };
        const put = (key, a, b) => { let m = edges.get(key); if (!m) edges.set(key, m = new Map()); const back = b.k + '>' + a.k, n = m.get(back); if (n) { m.delete(back); return; } m.set(a.k + '>' + b.k, [a, b]); };
        const tri = (a, b, c, gen) => {
            const v = [a, b, c], lo = Math.max(0, Math.floor(Math.min(S[a], S[b], S[c]))), hi = Math.min(4, Math.floor(Math.max(S[a], S[b], S[c])));
            for (let l = lo; l <= hi; l++) {
                if (only !== undefined && l !== only) continue;
                const poly = [];
                for (let i = 0; i < 3; i++) {
                    const p = v[i], q = v[(i + 1) % 3], sp = S[p], sq = S[q], inside = (sp >= l || l === 0) && (sp < l + 1 || l === 4);
                    if (inside) poly.push(P(p));
                    const cr = []; if (l > 0 && (sp < l) !== (sq < l)) cr.push(l); if (l < 4 && (sp < l + 1) !== (sq < l + 1)) cr.push(l + 1);
                    if (sq < sp) cr.reverse(); cr.forEach(z => poly.push(X(p, q, z)));
                }
                for (let i = 0; i < poly.length; i++) if (poly[i].k !== poly[(i + 1) % poly.length].k) put(gen * 10 + l, poly[i], poly[(i + 1) % poly.length]);
            }
        };
        for (let j = 0; j + 1 < h; j++) for (let i = 0; i + 1 < w; i++) {
            const a = j * w + i, b = a + 1, c = a + w, d = c + 1, g = genAt(a, d);
            if (ok(S[a]) && ok(S[b]) && ok(S[c])) tri(a, c, b, g); if (ok(S[b]) && ok(S[c]) && ok(S[d])) tri(b, c, d, g);
        }
        const LL = p => [+(f.west + (p.x + 0.5) * f.dLon).toFixed(6), +(f.south + (f.h - p.y - 0.5) * f.dLat).toFixed(6)];
        const area = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return a / 2; };
        const holds = (r, p) => { let on = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i].y > p.y) !== (r[j].y > p.y) && p.x < (r[j].x - r[i].x) * (p.y - r[i].y) / (r[j].y - r[i].y) + r[i].x) on = !on; return on; };
        // un anello che ripassa per lo stesso punto (con l'arrotondamento dei file) diventa due anelli
        const split = r => { const done = [], cur = [], seen = new Map(); r.forEach(p => { const k = LL(p).join(); if (seen.has(k)) { const i = seen.get(k), loop = cur.splice(i); loop.forEach(z => seen.delete(z.key)); done.push(loop); } p = { x: p.x, y: p.y, key: k }; seen.set(k, cur.length); cur.push(p); }); done.push(cur); return done.filter(z => z.length > 2); };
        const out = [];
        [...edges.entries()].sort((a, b) => a[0] - b[0]).forEach(([key, m]) => {
            at.clear(); m.forEach(e => { const l = at.get(e[0].k); if (l) l.push(e); else at.set(e[0].k, [e]); });
            const rings = [];
            for (const first of m.values()) {
                if (first.done) continue;
                const r = []; let e = first;
                do { e.done = true; r.push(e[0]); const next = at.get(e[1].k).filter(z => !z.done); if (!next.length) break;
                    // dove due aree si toccano in un punto si resta sulla propria: si svolta il più possibile verso l'interno
                    if (next.length > 1) { const a0 = Math.atan2(e[0].y - e[1].y, e[0].x - e[1].x), turn = z => (Math.atan2(z[1].y - z[0].y, z[1].x - z[0].x) - a0 + 4 * Math.PI) % (2 * Math.PI); next.sort((p, q) => turn(p) - turn(q)); }
                    e = next[0];
                } while (e !== first);
                split(r).forEach(q => {
                    const s = q.filter((p, i) => { const a = q[(i + q.length - 1) % q.length], b = q[(i + 1) % q.length]; return Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-9; });   // via i punti allineati
                    if (s.length > 2) rings.push({ r: s, a: area(s) });
                });
            }
            // y verso il basso: gli anelli esterni hanno area negativa (antiorari sulla carta)
            const outer = rings.filter(z => z.a < 0).sort((p, q) => p.a - q.a).map(z => ({ r: z.r, a: -z.a, list: [z.r] }));
            rings.filter(z => z.a > 0).forEach(z => { const t = { x: (z.r[0].x + z.r[1].x) / 2, y: (z.r[0].y + z.r[1].y) / 2 }, host = outer.filter(q => q.a > z.a && (holds(q.r, t) || holds(q.r, z.r[0]))).sort((p, q) => p.a - q.a)[0]; if (host) host.list.push(z.r); });
            const polygons = outer.map(q => q.list.map(r => { const c = r.map(LL); c.push(c[0]); return c; })).filter(q => q[0].length > 3);
            if (polygons.length) out.push({ gen: Math.floor(key / 10), lvl: key % 10, polygons });
        });
        return out;
    }
    // ---------------------------------------------------------------- portata di un'antenna
    /** Letture per cella { cell, lat, lon }: quelle della cella in uso oppure (heard) anche quelle sentite come vicina */
    function servedBy(agg, heard) {
        const out = [], ix = heard ? C.radioIndex(agg) : null;
        const add = (r, l) => l.forEach(b => out.push({ cell: r.k, gen: r.gen, lat: b.lat, lon: b.lon, dbm: b.dbm }));
        agg.cells.forEach(r => add(r, heard ? C.binsOf(r).concat(C.neighbourBins(r, agg, ix)) : C.binsOf(r).filter(b => b.used > 0)));
        agg.radios.forEach(r => { if (r.gen === 5 && r.anchor) add(r, C.binsOf(r)); });
        return out;
    }
    const pathServed = p => p.path.filter(x => x[1] !== null && p.keys[x[7]]).map(x => ({ cell: p.keys[x[7]], gen: x[3], lat: x[1], lon: x[2], dbm: x[4] }));
    /** Celle dell'antenna raggruppate per direzione (meno di 30° di differenza): un settore può avere più bande */
    function sectorsOf(cells) {
        const out = [];
        cells.forEach((c, i) => { const g = out.find(q => (c.az === undefined ? q.az === undefined : q.az !== undefined && Math.abs(((c.az - q.az + 540) % 360) - 180) < 30)); if (g) g.ids.push(i); else out.push({ az: c.az, ids: [i] }); });
        return out.sort((a, b) => (a.az === undefined ? 999 : a.az) - (b.az === undefined ? 999 : b.az));
    }
    /** Area attorno a un'antenna in cui cercarne la portata */
    function reachBounds(site, seen) {
        const k = mLon(site.lat), far = seen.reduce((a, p) => Math.max(a, Math.hypot((p.lon - site.lon) * k, (p.lat - site.lat) * M_LAT)), 0), R = Math.max(2000, Math.min(12000, far + 2000));
        return { s: site.lat - R / M_LAT, n: site.lat + R / M_LAT, w: site.lon - R / k, e: site.lon + R / k };
    }
    /**
     * Portata delle antenne o.targets (codici). mode 'use': dove quell'antenna è la più forte tra quelle trovate; 'hear': dove supera
     * il livello minimo, anche se il telefono ne userebbe un'altra. Generatore; il valore finale è
     * { areas: [{ k, gen, sector, az, est, seen, km2, far }], terrain }: est = zona stimata, seen = zona tra le letture vere.
     * o: { agg, sites, targets, plmn, gen, mode, split, bounds, readings, seen, dem, maxCells }
     */
    function* reach(o) {
        const b = o.bounds, org = { lat: (b.s + b.n) / 2, lon: (b.w + b.e) / 2 }; org.kx = mLon(org.lat);
        const W = (b.e - b.w) * org.kx, H = (b.n - b.s) * M_LAT, cell = Math.max(20, Math.sqrt(W * H / (o.maxCells || 14000))), w = Math.max(3, Math.ceil(W / cell)), h = Math.max(3, Math.ceil(H / cell)), N = w * h;
        const grid = { w, h, south: b.s, west: b.w, dLat: cell / M_LAT, dLon: cell / org.kx }, half = Math.hypot(W, H) / 2;
        const X = new Float64Array(w).map((_, i) => (i + 0.5) * cell - W / 2), Y = new Float64Array(h).map((_, j) => (h - j - 0.5) * cell - H / 2);   // riga 0 = nord
        const dem = o.dem ? (x, y) => o.dem(org.lat + y / M_LAT, org.lon + x / org.kx) : null, centre = s => Math.hypot((s.lon - org.lon) * org.kx, (s.lat - org.lat) * M_LAT);
        const near = o.sites.filter(s => ok(s.lat) && (!o.plmn || plmnOf(s) === o.plmn) && (centre(s) < half + 20000 || o.targets.includes(s.k))).sort((p, q) => o.targets.includes(q.k) - o.targets.includes(p.k) || centre(p) - centre(q)).slice(0, F.maxSites);
        const M = yield* cellModels({ agg: o.agg, sites: near, origin: org, dem }), shade = fitShade(M, dem), out = [];
        yield;
        const XY = (l, pad) => { const m = new Map(); l.forEach(p => { const x = (p.lon - org.lon) * org.kx, y = (p.lat - org.lat) * M_LAT; if (Math.abs(x) < W / 2 + pad && Math.abs(y) < H / 2 + pad) m.set(Math.round(x / 40) + '|' + Math.round(y / 40), [x, y]); }); return [...m.values()]; };
        // distanza dalla lettura più vicina: oltre F.reach non si stima nulla
        const all = XY(o.readings, F.reach), D = new Float32Array(N).fill(1e9), thin = Math.max(1, Math.ceil(all.length / 1500));
        for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) { let m = 1e18; for (let q = 0; q < all.length; q += thin) { const dx = all[q][0] - X[i], dy = all[q][1] - Y[j], d = dx * dx + dy * dy; if (d < m) m = d; } D[j * w + i] = Math.sqrt(m); } if (j % 4 === 3) yield; }
        const T = o.targets.map(k => M.findIndex(s => s.k === k)).filter(i => i >= 0).map(i => {
            const s = M[i], g = o.gen || +String(s.k).split('.')[0], cells = s.cells.filter(c => c.gen === g); if (!cells.length) return null;
            const sec = o.split ? sectorsOf(cells) : [{ az: undefined, ids: cells.map((_, q) => q) }];
            return { i, s, g, cells, sec, V: sec.map(() => new Float32Array(N).fill(-99)) };
        }).filter(Boolean);
        for (const g of [...new Set(T.map(t => t.g))]) {
            const S = M.map((s, i) => ({ i, s, cells: s.cells.filter(c => c.gen === g) })).filter(s => s.cells.length), mine = T.filter(t => t.g === g), want = new Set(mine.map(t => t.i)), thr = C.LIMITS[g][0];
            const P = new Float64Array(M.length), loss = new Float64Array(M.length);
            for (let j = 0; j < h; j++) {
                for (let i = 0; i < w; i++) {
                    const c = j * w + i, x = X[i], y = Y[j]; if (D[c] > F.reach) continue;
                    const l = [];
                    for (const q of S) { const dx = x - q.s.x, dy = y - q.s.y, d = 10 * Math.log10(Math.hypot(dx, dy, q.s.soft) / 1000), a = Math.atan2(dx, dy) / RAD; let top = -Infinity, mhz = 1800; for (const k of q.cells) { const p = k.p0 - k.n * d - (k.az === undefined ? 0 : pattern(a - k.az)); if (p > top) { top = p; mhz = k.mhz; } } P[q.i] = top; loss[q.i] = 0; l.push([top, q, mhz]); }
                    l.sort((p, q) => q[0] - p[0]);
                    let v1 = -Infinity, v2 = -Infinity, first = -1;
                    for (const [raw, q, mhz] of l) {
                        if (raw <= v2 && !(o.mode === 'hear' && want.has(q.i) && raw > thr)) { if (o.mode === 'hear') continue; break; }
                        if (dem && shade) { loss[q.i] = shade * terrainLoss(dem, q.s.x, q.s.y, x, y, mhz); P[q.i] = raw - loss[q.i]; }
                        const p = P[q.i]; if (p > v1) { v2 = v1; v1 = p; first = q.i; } else if (p > v2) v2 = p;
                    }
                    for (const t of mine) {
                        const p = P[t.i]; let v = Math.min(p - thr, (F.reach - D[c]) / 100); if (o.mode !== 'hear') v = Math.min(v, p - (t.i === first ? v2 : v1));
                        if (t.sec.length === 1) { t.V[0][c] = v; continue; }
                        const dx = x - t.s.x, dy = y - t.s.y, d = 10 * Math.log10(Math.hypot(dx, dy, t.s.soft) / 1000), a = Math.atan2(dx, dy) / RAD, ps = t.sec.map(z => Math.max(...z.ids.map(q => { const k = t.cells[q]; return k.p0 - k.n * d - (k.az === undefined ? 0 : pattern(a - k.az)) - loss[t.i]; })));
                        ps.forEach((q, z) => { t.V[z][c] = Math.min(v, o.mode === 'hear' ? q - thr : q - Math.max(...ps.filter((_, u) => u !== z))); });
                    }
                }
                yield (j + 1) / h;
            }
        }
        const shape = (S, min) => { const t = trace(grid, S, () => 1, 1)[0]; if (!t) return []; const size = p => Math.abs(p[0].reduce((a, q, i) => { const r = p[0][(i + 1) % p[0].length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0)), top = Math.max(...t.polygons.map(size)); return t.polygons.filter(p => size(p) > top * min); };   // le briciole lontane non si disegnano
        for (const t of T) for (let z = 0; z < t.sec.length; z++) {
            const ids = new Set(t.sec[z].ids.map(q => t.cells[q].k)), V = t.V[z], S = new Float64Array(N); let n = 0, far = 0;
            for (let c = 0; c < N; c++) { const v = Math.max(-0.99, Math.min(0.99, V[c] / 6)); S[c] = 1 + (Math.abs(v) < 1e-5 ? 1e-5 : v); if (v > 0) { n++; far = Math.max(far, Math.hypot(X[c % w] - t.s.x, Y[(c / w) | 0] - t.s.y)); } }
            yield;
            // zona letta: le letture vere, unite se distano meno di circa 600 m
            const pts = XY(o.seen.filter(p => ids.has(p.cell)), 0), fat = Math.max(60, cell), join2 = 300, A = new Uint8Array(N), R = Math.ceil((join2 + fat) / cell);
            pts.forEach(([x, y]) => { const i0 = Math.floor((x + W / 2) / cell), j0 = h - 1 - Math.floor((y + H / 2) / cell); far = Math.max(far, Math.hypot(x - t.s.x, y - t.s.y)); for (let j = Math.max(0, j0 - R); j <= Math.min(h - 1, j0 + R); j++) for (let i = Math.max(0, i0 - R); i <= Math.min(w - 1, i0 + R); i++) if (Math.hypot(X[i] - x, Y[j] - y) <= join2 + fat) A[j * w + i] = 1; });
            const E = new Float64Array(N).fill(0.01), Q = Math.ceil((join2 + fat * 2) / cell);
            for (let j = 0; j < h; j++) { for (let i = 0; i < w; i++) { if (!A[j * w + i]) continue; let m = 1e9; for (let v = -Q; v <= Q; v++) for (let u = -Q; u <= Q; u++) { const a = i + u, e = j + v; if (a >= 0 && e >= 0 && a < w && e < h && A[e * w + a]) continue; const d = u * u + v * v; if (d < m) m = d; } E[j * w + i] = Math.max(0.01, Math.min(1.99, 1 + (Math.sqrt(m) * cell - join2 - 0.01) / (2 * cell))); } if (j % 16 === 15) yield; }
            const est = n ? shape(S, 0.03) : [], seen = pts.length ? shape(E, 0) : [];
            if (est.length || seen.length) out.push({ k: t.s.k, gen: t.g, sector: z, az: t.sec[z].az, cells: [...ids], est, seen, km2: n * cell * cell / 1e6, far });
        }
        return { areas: out, terrain: !!dem, cell };
    }
    function runReach(o) { const g = reach(o); let r; do r = g.next(); while (!r.done); return r.value; }

    const NET = { 2: '2G', 3: '3G', 4: 'LTE', 5: '5G' }, hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
    /** Fasce (e antenne, se indicate) in un solo GeoJSON; i colori seguono la convenzione «simplestyle» */
    function toGeoJson(f, o) {
        const feats = bands(f).map(b => { const l = C.LIMITS[b.gen]; return { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: b.polygons },
            properties: { tipo: 'copertura', rete: NET[b.gen], livello: b.lvl + 1, nome: C.LEVEL_NAMES[b.lvl], dbm_min: b.lvl ? l[b.lvl - 1] : null, dbm_max: b.lvl < 4 ? l[b.lvl] : null, operatore: o.operator || null, stimata: true, fill: hex(o.colors[b.lvl]), 'fill-opacity': 0.55, stroke: hex(o.colors[b.lvl]), 'stroke-width': 0.5 } }; });
        const sites = o.sites ? JSON.parse(C.sitesToGeoJson(o.sites)).features.map(x => { x.properties = Object.assign({ tipo: 'antenna' }, x.properties); return x; }) : [];
        return JSON.stringify({ type: 'FeatureCollection', name: 'SkyGuardian copertura', descrizione: o.note || '', features: feats.concat(sites) });
    }

    /** Aree della portata aggiunte a un GeoJSON (o da sole, con testo vuoto) */
    function withReach(text, areas) {
        if (!areas.length) return text;
        const j = text ? JSON.parse(text) : { type: 'FeatureCollection', name: 'SkyGuardian portata', features: [] };
        j.features.forEach(f => { if (!f.properties.tipo) f.properties = Object.assign({ tipo: 'antenna' }, f.properties); });
        areas.forEach(a => [['stimata', a.est], ['letta', a.seen]].forEach(([zone, pg]) => { if (pg.length) j.features.push({ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: pg }, properties: Object.assign({ tipo: 'portata', zona: zone, criterio: a.mode === 'hear' ? 'si sente' : 'in uso', nome: a.title, antenna: a.k, operatore: a.operator, rete: NET[a.gen], direzione: ok(a.az) ? Math.round(a.az) : null, distanza_max_m: Math.round(a.far) }, zone === 'stimata' ? { area_km2: +a.km2.toFixed(2) } : {}, { fill: a.color, 'fill-opacity': zone === 'letta' ? 0.25 : 0.1, stroke: a.color, 'stroke-width': 2 }) }); }));
        return JSON.stringify(j);
    }
    function reachKml(text, areas) {
        const ring = r => `<LinearRing><coordinates>${r.map(q => `${q[0]},${q[1]},0`).join(' ')}</coordinates></LinearRing>`, abgr = (c, a) => a + c.slice(5, 7) + c.slice(3, 5) + c.slice(1, 3);
        const box = areas.flatMap(a => [['stimata', a.est, '1a'], ['letta', a.seen, '40']].filter(z => z[1].length).map(([zone, pg, al]) => `<Placemark><name>${xml(a.title)}: portata ${zone}${ok(a.az) ? ` verso ${Math.round(a.az)}°` : ''}</name><Style><LineStyle><color>${abgr(a.color, 'ff')}</color><width>2</width></LineStyle><PolyStyle><color>${abgr(a.color, al)}</color></PolyStyle></Style><MultiGeometry>${pg.map(p => `<Polygon><outerBoundaryIs>${ring(p[0])}</outerBoundaryIs>${p.slice(1).map(h => `<innerBoundaryIs>${ring(h)}</innerBoundaryIs>`).join('')}</Polygon>`).join('')}</MultiGeometry></Placemark>`)).join('\n');
        return box ? text.replace('</Document>', () => box + '</Document>') : text;
    }

    // ---------------------------------------------------------------- file binari
    const utf8 = s => new TextEncoder().encode(s);
    const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c; } return t; })();
    const crc32 = a => { let c = 0xFFFFFFFF; for (let i = 0; i < a.length; i++) c = CRC[(c ^ a[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    /** Archivio ZIP senza compressione. files: [[nome, testo o byte]] */
    function zip(files, when) {
        const d = when || new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), parts = [], dir = [];
        let at = 0;
        files.forEach(([name, data]) => {
            const n = utf8(name), b = typeof data === 'string' ? utf8(data) : data, crc = crc32(b), head = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let p = 0; const s = x => { v.setUint16(p, x, true); p += 2; }, l = x => { v.setUint32(p, x, true); p += 4; };
                l(sig); if (extra) s(20); s(20); s(0x0800); s(0); s(time); s(day); l(crc); l(b.length); l(b.length); s(n.length); s(0); if (extra) { s(0); s(0); s(0); l(0); l(at); } return new Uint8Array(v.buffer); };
            dir.push(head(0x02014b50, true), n); parts.push(head(0x04034b50), n, b); at += 30 + n.length + b.length;
        });
        const size = dir.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
        return join(parts.concat(dir, new Uint8Array(end.buffer)));
    }
    function join(list) { const out = new Uint8Array(list.reduce((a, x) => a + x.length, 0)); let p = 0; list.forEach(x => { out.set(x, p); p += x.length; }); return out; }
    const NODATA = -9999;
    /** GeoTIFF (WGS 84, 32 bit): banda 1 potenza in dBm, 2 incertezza in dB, 3 rete (2, 3, 4, 5) */
    function geoTiff(f, note) {
        const { w, h } = f, b = boundsOf(f), tags = [], A = (tag, type, v) => tags.push([tag, type, v]), ascii = s => utf8(s.replace(/[^\x20-\x7e\n]/g, '?') + '\0');
        A(256, 4, [w]); A(257, 4, [h]); A(258, 3, [32, 32, 32]); A(259, 3, [1]); A(262, 3, [1]); A(270, 2, ascii(note || 'SkyGuardian')); A(273, 4, [0]); A(277, 3, [3]); A(278, 4, [h]); A(279, 4, [w * h * 12]); A(284, 3, [1]); A(338, 3, [0, 0]); A(339, 3, [3, 3, 3]);
        A(33550, 12, [f.dLon, f.dLat, 0]); A(33922, 12, [0, 0, 0, b.w, b.n, 0]); A(34735, 3, [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326]);
        A(42112, 2, ascii('<GDALMetadata><Item name="DESCRIPTION" sample="0" role="description">potenza_dBm</Item><Item name="DESCRIPTION" sample="1" role="description">incertezza_dB</Item><Item name="DESCRIPTION" sample="2" role="description">rete_G</Item></GDALMetadata>')); A(42113, 2, ascii(String(NODATA)));
        const SIZE = { 2: 1, 3: 2, 4: 4, 12: 8 }, start = 8 + 2 + tags.length * 12 + 4, even = n => n + (n & 1); let extra = start;
        tags.forEach(t => { const n = t[2].length * SIZE[t[1]]; if (n > 4) { t.pos = extra = Math.ceil(extra / 8) * 8; extra = even(extra + n); } });
        const data = Math.ceil(extra / 8) * 8, v = new DataView(new ArrayBuffer(data + w * h * 12)), W = { 2: (p, x) => v.setUint8(p, x), 3: (p, x) => v.setUint16(p, x, true), 4: (p, x) => v.setUint32(p, x, true), 12: (p, x) => v.setFloat64(p, x, true) };
        v.setUint16(0, 0x4949, true); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, tags.length, true);
        tags.forEach((t, i) => { const p = 10 + i * 12; v.setUint16(p, t[0], true); v.setUint16(p + 2, t[1], true); v.setUint32(p + 4, t[2].length, true); if (t.pos) v.setUint32(p + 8, t.pos, true); const q = t.pos || p + 8; Array.from(t[0] === 273 ? [data] : t[2]).forEach((x, k) => W[t[1]](q + k * SIZE[t[1]], x)); });
        for (let c = 0, p = data; c < w * h; c++) { const on = f.conf[c] > 0; v.setFloat32(p, on ? f.dbm[c] : NODATA, true); v.setFloat32(p + 4, on ? f.sd[c] : NODATA, true); v.setFloat32(p + 8, on ? f.gen[c] : NODATA, true); p += 12; }
        return new Uint8Array(v.buffer);
    }
    const xml = x => String(x).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
    /** KMZ per Google Earth: immagine, legenda e antenne (se indicate) */
    function kmz(f, png, legend, o) {
        const b = boundsOf(f), box = `<GroundOverlay><name>${xml(o.title)}</name><description>${xml(o.note || '')}</description><Icon><href>copertura.png</href></Icon><LatLonBox><north>${b.n.toFixed(7)}</north><south>${b.s.toFixed(7)}</south><east>${b.e.toFixed(7)}</east><west>${b.w.toFixed(7)}</west></LatLonBox></GroundOverlay>`
            + (legend ? '<ScreenOverlay><name>Legenda</name><Icon><href>legenda.png</href></Icon><overlayXY x="0" y="0" xunits="fraction" yunits="fraction"/><screenXY x="12" y="36" xunits="pixels" yunits="pixels"/><size x="0" y="0" xunits="pixels" yunits="pixels"/></ScreenOverlay>' : '');
        return zip([['doc.kml', reachKml(C.sitesToKml(o.sites || [], o.title).replace('</Document>', () => box + '</Document>'), o.areas || [])], ['copertura.png', png]].concat(legend ? [['legenda.png', legend]] : []));
    }
    /** PNG trasparente con «world file» (.pgw), proiezione (.prj) e bordi in JSON */
    function pngPack(f, png, legend, o) {
        const b = boundsOf(f), pgw = [f.dLon, 0, 0, -f.dLat, b.w + f.dLon / 2, b.n - f.dLat / 2].map(x => x.toFixed(12)).join('\n') + '\n';
        return zip([['copertura.png', png], ['copertura.pgw', pgw], ['copertura.prj', 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]\n'],
            ['copertura.json', JSON.stringify({ immagine: 'copertura.png', sistema: 'EPSG:4326', nord: b.n, sud: b.s, ovest: b.w, est: b.e, larghezza: f.w, altezza: f.h, descrizione: o.note || '' }, null, 1)]].concat(legend ? [['legenda.png', legend]] : [], o.sites && o.sites.length ? [['antenne.geojson', C.sitesToGeoJson(o.sites)]] : [], o.areas && o.areas.length ? [['portata.geojson', withReach('', o.areas)]] : []));
    }
    const base64 = a => { let s = ''; for (let i = 0; i < a.length; i += 24576) s += String.fromCharCode.apply(null, a.subarray(i, i + 24576)); return btoa(s); };

    return { F, NET, MIN_CONF, score, colorAt, readings, pathReadings, lostPoints, operators, plmnOf, terrainLoss, compute, run, valueAt, boundsOf, servedBy, pathServed, sectorsOf, reachBounds, reach, runReach, withReach, reachKml, keyPlmn, pixels, bands, toGeoJson, crc32, zip, geoTiff, kmz, pngPack, base64, hex };
});
