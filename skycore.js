/*
 * SkyGuardian — calcoli puri della Mappa Stellare estesa (nessun DOM, testabili con Node):
 * proiezioni della sfera, rifrazione ed estinzione, orbite di comete e asteroidi, profili dell'orizzonte,
 * lettura degli elementi orbitali aggiornati, eventi celesti e pianificatore della serata.
 * Il Sole, la Luna e i pianeti vengono da Astronomy Engine (MIT, Don Cross), in sky/astronomy.js.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyCore = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const DEG = Math.PI / 180, HOUR = 3600000, DAY = 86400000, C_AUD = 173.1446326846693;
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const norm360 = a => ((a % 360) + 360) % 360;
    const jd = ms => ms / DAY + 2440587.5;

    // ------------------------------------------------------------ proiezioni (azimutali: raggio in funzione dell'angolo dal centro)
    const PROJ = {
        stereo: { i: 0, name: 'Stereografica', hint: 'conserva le forme, la più naturale', r: t => 2 * Math.tan(t / 2), inv: r => 2 * Math.atan(r / 2), max: 2.9, fov: 235 },
        persp: { i: 1, name: 'Prospettica', hint: 'come una fotografia', r: t => Math.tan(t), inv: r => Math.atan(r), max: 1.4, fov: 120 },
        fish: { i: 2, name: 'Occhio di pesce', hint: 'distanze regolari dal centro', r: t => t, inv: r => r, max: 3.1, fov: 200 },
        area: { i: 3, name: 'Equivalente', hint: 'conserva le superfici', r: t => 2 * Math.sin(t / 2), inv: r => (r > 2 ? NaN : 2 * Math.asin(r / 2)), max: 3.1, fov: 200 },
        ortho: { i: 4, name: 'Ortografica', hint: 'un globo visto da lontano', r: t => Math.sin(t), inv: r => (r > 1 ? NaN : Math.asin(r)), max: 1.55, fov: 179 },
    };
    const PROJ_GLSL = `
        uniform int uProj;
        float sgR(float t){ if (uProj == 0) return 2.0 * tan(t * 0.5); if (uProj == 1) return tan(t); if (uProj == 2) return t; if (uProj == 3) return 2.0 * sin(t * 0.5); return sin(t); }
        float sgInv(float r){ if (uProj == 0) return 2.0 * atan(r * 0.5); if (uProj == 1) return atan(r); if (uProj == 2) return r > 3.1 ? -1.0 : r; if (uProj == 3) return r > 1.9995 ? -1.0 : 2.0 * asin(r * 0.5); return r > 0.9998 ? -1.0 : asin(r); }
        float sgMax(){ if (uProj == 0) return 2.9; if (uProj == 1) return 1.4; if (uProj == 4) return 1.55; return 3.1; }`;

    // ------------------------------------------------------------ atmosfera
    /** Rifrazione (gradi) da aggiungere all'altezza vera; sotto l'orizzonte si spegne con continuità */
    function refraction(alt) {
        const h = Math.max(alt, -1);
        let r = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG) / 60;
        if (alt < -1) r *= (alt + 90) / 89;
        return r;
    }
    const REFR_GLSL = 'float sgRefr(float a){ float h = max(a, -1.0); float r = 0.017 / tan(radians(h + 10.3 / (h + 5.11))); return a < -1.0 ? r * (a + 90.0) / 89.0 : r; }';
    /** Altezza vera corrispondente a quella apparente */
    function unrefract(app) { let a = app; for (let i = 0; i < 6; i++) a = app - refraction(a); return a; }
    /** Magnitudini perse per l'aria attraversata (0 allo zenit) */
    function extinction(alt) {
        if (alt < -2) return 9;
        const s = Math.sin(Math.max(0, alt) * DEG);
        return 0.2 * (1 / (s + 0.025 * Math.exp(-11 * s)) - 1);
    }
    /** Cielo buio: magnitudine limite a occhio nudo per le classi di Bortle 1-9 */
    const BORTLE = [null, [7.8, 'cielo eccezionale'], [7.3, 'cielo davvero buio'], [6.8, 'campagna'], [6.3, 'campagna vicino a paesi'], [5.8, 'periferia lontana'],
                    [5.3, 'periferia luminosa'], [4.8, 'tra periferia e città'], [4.3, 'città'], [3.8, 'centro città']];

    // ------------------------------------------------------------ orbite (comete e asteroidi, eclittica J2000)
    const K = 0.01720209895, EPS = 23.43928 * DEG;
    function stumpff(z) {
        if (Math.abs(z) < 1e-3) return [0.5 - z / 24 + z * z / 720, 1 / 6 - z / 120 + z * z / 5040];
        if (z > 0) { const s = Math.sqrt(z); return [(1 - Math.cos(s)) / z, (s - Math.sin(s)) / (s * z)]; }
        const s = Math.sqrt(-z); return [(1 - Math.cosh(s)) / z, (Math.sinh(s) - s) / (s * -z)];
    }
    /** Posizione eliocentrica equatoriale J2000 (UA) dagli elementi: q perielio, e, i/N/w gradi, dt giorni dal perielio */
    function orbitPos(q, e, i, N, w, dt) {
        const alpha = (1 - e) / q;
        if (e < 1) { const P = 2 * Math.PI / (K * Math.pow(alpha, 1.5)); if (P < 1e7) { dt = dt % P; if (dt > P / 2) dt -= P; if (dt < -P / 2) dt += P; } }
        const M = K * Math.abs(dt), F = x => { const S = stumpff(alpha * x * x); return e * x * x * x * S[1] + q * x - M; };
        let lo = 0, hi = 1;
        while (F(hi) < 0 && hi < 1e4) { lo = hi; hi *= 2; }
        let x = (lo + hi) / 2;
        for (let k = 0; k < 60; k++) {
            const z = alpha * x * x, S = stumpff(z), f = e * x * x * x * S[1] + q * x - M;
            if (f > 0) hi = x; else lo = x;
            let nx = x - f / (e * x * x * S[0] + q);
            if (!(nx > lo && nx < hi)) nx = (lo + hi) / 2;
            if (Math.abs(nx - x) < 1e-12) { x = nx; break; }
            x = nx;
        }
        const S = stumpff(alpha * x * x), X = q - x * x * S[0], Y = Math.sign(dt || 1) * (M - x * x * x * S[1]) * Math.sqrt((1 + e) / q);
        const cw = Math.cos(w * DEG), sw = Math.sin(w * DEG), cN = Math.cos(N * DEG), sN = Math.sin(N * DEG), ci = Math.cos(i * DEG), si = Math.sin(i * DEG);
        const v = [(cw * cN - sw * sN * ci) * X + (-sw * cN - cw * sN * ci) * Y, (cw * sN + sw * cN * ci) * X + (-sw * sN + cw * cN * ci) * Y, sw * si * X + cw * si * Y];
        return [v[0], v[1] * Math.cos(EPS) - v[2] * Math.sin(EPS), v[1] * Math.sin(EPS) + v[2] * Math.cos(EPS)];
    }
    const cometHelio = (c, j) => orbitPos(c[2], c[3], c[6], c[5], c[4], j - c[1]);
    function asteroidHelio(a, j) {
        let el = a[4][0];
        if (a[4].length > 1) for (const x of a[4]) if (Math.abs(x[0] - j) < Math.abs(el[0] - j)) el = x;
        const [ep, sma, e, i, N, w, M] = el;
        return orbitPos(sma * (1 - e), e, i, N, w, j - ep + (M > 180 ? M - 360 : M) * DEG / (K / Math.pow(sma, 1.5)));
    }
    /** Corpo minore visto dalla Terra. earth = posizione eliocentrica della Terra (UA, J2000) */
    function minorGeo(kind, el, ms, earth) {
        const f = kind === 'com' ? cometHelio : asteroidHelio;
        let p = f(el, jd(ms)), d = Math.hypot(p[0] - earth[0], p[1] - earth[1], p[2] - earth[2]);
        p = f(el, jd(ms) - d / C_AUD);                                         // tempo luce
        const g = [p[0] - earth[0], p[1] - earth[1], p[2] - earth[2]];
        d = Math.hypot(...g);
        const r = Math.hypot(...p), R = Math.hypot(...earth), vec = g.map(x => x / d);
        const ph = Math.acos(clamp((r * r + d * d - R * R) / (2 * r * d), -1, 1)), elong = Math.acos(clamp((R * R + d * d - r * r) / (2 * R * d), -1, 1)) / DEG;
        let mag;
        if (kind === 'com') mag = el[7] + 5 * Math.log10(d) + 2.5 * el[8] * Math.log10(r);
        else {
            const t = Math.tan(ph / 2), f1 = Math.exp(-3.33 * Math.pow(t, 0.63)), f2 = Math.exp(-1.87 * Math.pow(t, 1.22));
            mag = el[2] + 5 * Math.log10(r * d) - 2.5 * Math.log10(Math.max(1e-6, (1 - el[3]) * f1 + el[3] * f2));
        }
        return { vec, dist: d, r, mag, elong, helio: p };
    }

    /** Comete nel formato «CometEls» del Minor Planet Center */
    function parseMpcComets(text) {
        const out = [];
        String(text).split(/\r?\n/).forEach(l => {
            if (l.length < 100) return;
            const y = +l.slice(14, 18), mo = +l.slice(19, 21), d = +l.slice(22, 29), q = +l.slice(30, 39), e = +l.slice(41, 49);
            const w = +l.slice(51, 59), N = +l.slice(61, 69), i = +l.slice(71, 79), H = parseFloat(l.slice(91, 95)), G = parseFloat(l.slice(96, 100));
            const name = l.slice(102, 158).trim();
            if (!name || !(q > 0) || !(y > 1000) || !isFinite(e + w + N + i + d + mo)) return;
            out.push([name, Date.UTC(y, mo - 1, 1) / DAY + 2440587.5 + d - 1, q, e, w, N, i, isFinite(H) ? H : 12, isFinite(G) ? G : 4]);
        });
        return out;
    }
    /** Comete dal file dei corpi minori di Stellarium (aggiornato di frequente) */
    function parseStelComets(text) {
        const out = [];
        String(text).split(/\n(?=\[)/).forEach(sec => {
            const v = {};
            sec.split(/\r?\n/).forEach(l => { const m = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(l); if (m) v[m[1]] = m[2]; });
            if (v.type !== 'comet' && v.type !== 'interstellar object') return;
            const n = k => parseFloat(v[k]);
            const row = [n('orbit_TimeAtPericenter'), n('orbit_PericenterDistance'), n('orbit_Eccentricity'), n('orbit_ArgOfPericenter'), n('orbit_AscendingNode'), n('orbit_Inclination')];
            if (!v.name || row.some(x => !isFinite(x))) return;
            const base = v.name.replace(/ \((20\d\d|1986)\)$/, ''), des = v.iau_designation || '';
            const name = /^\d+[PDI](-\w+)?(\/|$)|^[CPA]\/\d/.test(base) || !des ? base : `${des} (${base})`;
            out.push([name].concat(row, [isFinite(n('absolute_magnitude')) ? n('absolute_magnitude') : 12, isFinite(n('slope_parameter')) ? n('slope_parameter') : 4]));
        });
        return out;
    }
    /** Tiene le comete che nel periodo dato possono interessare: al perielio da poco o tra poco, non troppo deboli */
    function usefulComets(list, ms) {
        const j = jd(ms);
        return list.filter(c => Math.abs(c[1] - j) < 900 && c[7] + 2.5 * c[8] * Math.log10(Math.max(0.05, c[2])) + 5 * Math.log10(Math.max(0.3, Math.abs(c[2] - 1))) < 15.5)
            .sort((a, b) => a[7] - b[7]).slice(0, 250);
    }

    // ------------------------------------------------------------ orizzonte: altezza (gradi) ogni mezzo grado di azimut
    const HN = 720;
    function rng(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    const waves = (seed, n, f0, amp) => { const r = rng(seed), w = []; for (let k = 0; k < n; k++) w.push([Math.round(f0 * Math.pow(1.7, k)), r() * 6.283, amp * Math.pow(0.6, k)]); return a => w.reduce((s, [f, p, m]) => s + m * Math.sin(f * a + p), 0); };
    const LANDSCAPES = {
        piatto: { i: 0, name: 'Orizzonte piatto' }, colline: { i: 1, name: 'Colline' }, montagne: { i: 2, name: 'Montagne' }, mare: { i: 3, name: 'Mare' },
        bosco: { i: 4, name: 'Bosco' }, citta: { i: 5, name: 'Città' }, reale: { i: 6, name: 'Orizzonte reale (dalle quote del terreno)' },
    };
    function landscape(id) {
        const h = new Float32Array(HN);
        if (id === 'colline') { const f = waves(7, 5, 3, 1.5); for (let i = 0; i < HN; i++) h[i] = Math.max(0.3, 2.6 + f(i / HN * 2 * Math.PI)); }
        else if (id === 'montagne') {
            const f = waves(21, 3, 2, 2.6), g = waves(5, 6, 9, 2.4);
            for (let i = 0; i < HN; i++) { const a = i / HN * 2 * Math.PI; h[i] = Math.max(0.8, 5 + f(a) + 3 - Math.abs(g(a)) * 1.6); }
        } else if (id === 'bosco') {
            const f = waves(3, 4, 4, 1.1), r = rng(11); let peak = 0, w = 1, c = 0;
            for (let i = 0; i < HN; i++) { if (i >= c + w) { c = i; w = 3 + Math.floor(r() * 5); peak = 2 + r() * 3.2; } h[i] = Math.max(1, 3.5 + f(i / HN * 2 * Math.PI) + peak * (1 - Math.abs((i - c + 0.5) / w * 2 - 1))); }
        } else if (id === 'citta') {
            const r = rng(42); let i = 0;
            while (i < HN) { const w = 4 + Math.floor(r() * 12), v = r() < 0.12 ? 9 + r() * 5 : 1.5 + r() * 5; for (let k = 0; k < w && i < HN; k++, i++) h[i] = v; }
        }
        return h;
    }
    const horizonAt = (h, az) => { const x = norm360(az) / 360 * h.length, i = Math.floor(x) % h.length, f = x - Math.floor(x); return h[i] * (1 - f) + h[(i + 1) % h.length] * f; };
    /** Distanze campionate (m) per l'orizzonte reale: fitte vicino, rade lontano */
    const RAY = (() => { const d = []; let x = 60; while (x < 110000) { d.push(x); x *= 1.035; } return d; })();
    const ZOOMS = [[12000, 11], [Infinity, 9]];
    const tileXY = (lat, lon, z) => { const n = 2 ** z, s = Math.sin(lat * DEG); return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
    const destination = (lat, lon, az, m) => {
        const d = m / 6371000, p = lat * DEG, a = az * DEG, q = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(a));
        return [q / DEG, lon + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q)) / DEG];
    };
    const zoomFor = m => ZOOMS.find(z => m <= z[0])[1];
    /** Tile di quota necessari ("z/x/y") */
    function horizonTiles(lat, lon) {
        const set = new Set([`11/${tileXY(lat, lon, 11).map(Math.floor).join('/')}`]);
        for (let az = 0; az < 360; az += 5) RAY.forEach(m => { const z = zoomFor(m), p = destination(lat, lon, az, m), t = tileXY(p[0], p[1], z); set.add(`${z}/${Math.floor(t[0])}/${Math.floor(t[1])}`); });
        return [...set];
    }
    /** elev(z, x, y) = quota in metri alle coordinate tile frazionarie (NaN se manca). Curvatura terrestre e rifrazione terrestre incluse */
    function horizonFromDem(lat, lon, elev, eyeAlt) {
        const o = tileXY(lat, lon, 11), ground = elev(11, o[0], o[1]);
        if (!isFinite(ground) && !isFinite(eyeAlt)) return null;
        const eye = Math.max(isFinite(ground) ? ground : -1e9, isFinite(eyeAlt) ? eyeAlt : -1e9) + 1.7, h = new Float32Array(HN);
        for (let i = 0; i < HN; i++) {
            let best = -3;
            for (const m of RAY) {
                const z = zoomFor(m), p = destination(lat, lon, i * 360 / HN, m), t = tileXY(p[0], p[1], z), e = elev(z, t[0], t[1]);
                if (!isFinite(e)) continue;
                const a = Math.atan2(Math.max(0, e) - eye - m * m * 0.87 / (2 * 6371000), m) / DEG;
                if (a > best) best = a;
            }
            h[i] = best;
        }
        return h;
    }

    // ------------------------------------------------------------ eventi celesti
    const BODY = { mer: 'Mercury', ven: 'Venus', mar: 'Mars', jup: 'Jupiter', sat: 'Saturn', ura: 'Uranus', nep: 'Neptune', sun: 'Sun', moon: 'Moon' };
    const NAMES = { mer: 'Mercurio', ven: 'Venere', mar: 'Marte', jup: 'Giove', sat: 'Saturno', ura: 'Urano', nep: 'Nettuno', moon: 'Luna' };
    const ofBody = id => ({ mer: 'di ', ven: 'di ', mar: 'di ', jup: 'di ', sat: 'di ', ura: 'di ', nep: 'di ' }[id] + NAMES[id]);
    const planetRef = id => ({ type: 'planet', id });
    const pct = x => `${Math.round(x * 100)}%`;
    /** Passi del calcolo degli eventi: ogni funzione aggiunge voci a `out` (così l'interfaccia non si blocca) */
    function eventSteps(AE, t0, t1, lat, lon, showers, out) {
        const start = new Date(t0), obs = new AE.Observer(lat, lon, 0), steps = [];
        const inR = d => d && d.getTime() >= t0 && d.getTime() <= t1;
        const add = (d, icon, title, text, ref) => { if (inR(d)) out.push({ t: d.getTime(), icon, title, text: text || '', ref: ref || null }); };
        const altOf = (body, time) => { const e = AE.Equator(body, time, obs, true, true); return AE.Horizon(time, obs, e.ra, e.dec, 'normal').altitude; };
        const seen = (body, time) => (altOf(body, time) > 0 ? 'sopra l\'orizzonte da qui' : 'non visibile da qui');
        steps.push(() => {
            let q = AE.SearchMoonQuarter(start);
            while (q && q.time.date.getTime() <= t1) {
                let text = '';
                if (q.quarter === 2) { const km = AE.GeoVector('Moon', q.time, true).Length() * 149597870.7; if (km < 361000) text = 'vicina al perigeo: «superluna»'; }
                add(q.time.date, ['🌑', '🌓', '🌕', '🌗'][q.quarter], ['Luna nuova', 'Primo quarto', 'Luna piena', 'Ultimo quarto'][q.quarter], text, { type: 'moon' });
                q = AE.NextMoonQuarter(q);
            }
        });
        steps.push(() => {
            let e = AE.SearchLunarEclipse(start);
            while (e && e.peak.date.getTime() <= t1) {
                const k = { penumbral: 'Eclissi di Luna, solo penombra (poco evidente)', partial: 'Eclissi parziale di Luna', total: 'Eclissi totale di Luna' }[e.kind];
                const dur = e.kind === 'total' ? ` · totalità ${Math.round(e.sd_total * 2)} min` : e.kind === 'partial' ? ` · fase parziale ${Math.round(e.sd_partial * 2)} min` : '';
                add(e.peak.date, '🌘', k, `massimo ${seen('Moon', e.peak)}${dur}`, { type: 'moon' });
                e = AE.NextLunarEclipse(e.peak);
            }
        });
        steps.push(() => {
            // la prossima eclissi di Sole visibile da qui, anche se è oltre il periodo
            let e = AE.SearchLocalSolarEclipse(start, obs), n = 0;
            while (e && n < 3) {
                const t = e.peak.time.date, up = e.peak.altitude > 0;
                if (up && (n === 0 || t.getTime() <= t1)) out.push({ t: t.getTime(), icon: '🌒', title: `Eclissi ${{ partial: 'parziale', annular: 'anulare', total: 'totale' }[e.kind]} di Sole`, text: `da qui il Sole è coperto al ${pct(e.obscuration)}. Mai guardarlo senza filtro solare`, ref: { type: 'sun' }, far: t.getTime() > t1 });
                if (t.getTime() > t1) break;
                e = AE.NextLocalSolarEclipse(e.peak.time, obs); n++;
            }
        });
        steps.push(() => {
            for (let y = start.getUTCFullYear(); y <= new Date(t1).getUTCFullYear(); y++) {
                const s = AE.Seasons(y);
                add(s.mar_equinox.date, '🌱', 'Equinozio di marzo', 'inizio della primavera boreale', { type: 'sun' }); add(s.jun_solstice.date, '☀️', 'Solstizio di giugno', 'inizio dell\'estate boreale', { type: 'sun' });
                add(s.sep_equinox.date, '🍂', 'Equinozio di settembre', 'inizio dell\'autunno boreale', { type: 'sun' }); add(s.dec_solstice.date, '❄️', 'Solstizio di dicembre', 'inizio dell\'inverno boreale', { type: 'sun' });
            }
        });
        ['mar', 'jup', 'sat', 'ura', 'nep'].forEach(id => steps.push(() => {
            const o = AE.SearchRelativeLongitude(BODY[id], 0, start);
            add(o.date, '🪐', `Opposizione ${ofBody(id)}`, `visibile tutta la notte, magnitudine ${AE.Illumination(BODY[id], o).mag.toFixed(1).replace('.', ',').replace('-', '−')}`, planetRef(id));
            add(AE.SearchRelativeLongitude(BODY[id], 180, start).date, '☉', `Congiunzione ${ofBody(id)} col Sole`, 'inosservabile per qualche settimana', planetRef(id));
        }));
        ['mer', 'ven'].forEach(id => steps.push(() => {
            let t = start;
            for (let n = 0; n < 8; n++) {
                const e = AE.SearchMaxElongation(BODY[id], t);
                if (!e || e.time.date.getTime() > t1) break;
                add(e.time.date, '↔️', `Massima elongazione ${ofBody(id)}`, `${e.elongation.toFixed(0)}° dal Sole, si vede ${e.visibility === 'morning' ? 'al mattino prima dell\'alba' : 'la sera dopo il tramonto'}`, planetRef(id));
                t = new Date(e.time.date.getTime() + 5 * DAY);
            }
            const tr = AE.SearchTransit(BODY[id], start);
            if (tr) add(tr.peak.date, '⚫', `Transito ${ofBody(id)} sul Sole`, seen('Sun', tr.peak), { type: 'sun' });
        }));
        if (showers) steps.push(() => {
            for (let y = start.getFullYear(); y <= new Date(t1).getFullYear(); y++) showers.forEach(([name, mo, d, zhr, ra, dec]) => {
                const t = new Date(y, mo - 1, d, 23, 30);
                add(t, '☄️', `Massimo delle ${name}`, `fino a ${zhr} meteore l'ora sotto un cielo perfetto · Luna al ${pct(AE.Illumination('Moon', t).phase_fraction)}`, { type: 'pt', ra, dec, name: `Radiante: ${name}`, sub: 'Sciame di meteore' });
            });
        });
        // avvicinamenti: distanza minima tra due astri
        const ids = ['mer', 'ven', 'mar', 'jup', 'sat'], vec = (id, t) => { const v = AE.GeoVector(BODY[id], new Date(t), true), l = v.Length(); return [v.x / l, v.y / l, v.z / l]; };
        const sep = (a, b) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) / DEG;
        const refine = (a, b, t, step) => { let lo = t - step, hi = t + step; for (let k = 0; k < 30; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (sep(vec(a, m1), vec(b, m1)) < sep(vec(a, m2), vec(b, m2))) hi = m2; else lo = m1; } return (lo + hi) / 2; };
        const pairs = []; ids.forEach((a, i) => ids.slice(i + 1).forEach(b => pairs.push([a, b, DAY, 2]))); ids.forEach(b => pairs.push(['moon', b, 6 * HOUR, 4]));
        const cache = {};
        const at = (id, t) => { const k = id + t; return cache[k] || (cache[k] = vec(id, t)); };
        pairs.forEach(([a, b, step, lim]) => steps.push(() => {
            let p2 = null, p1 = null;
            for (let t = t0; t <= t1; t += step) {
                const s = sep(at(a, t), at(b, t));
                if (p1 !== null && p2 !== null && p1 < p2 && p1 <= s && p1 < lim + 4) {
                    const m = refine(a, b, t - step, step), d = sep(vec(a, m), vec(b, m)), sun = sep(vec(a, m), (v => { const l = v.Length(); return [v.x / l, v.y / l, v.z / l]; })(AE.GeoVector('Sun', new Date(m), true)));
                    if (d < lim && sun > 12) add(new Date(m), a === 'moon' ? '🌙' : '✨', `${NAMES[a]} e ${NAMES[b]} vicini`, `${d < 1 ? `${Math.round(d * 60)}′` : `${d.toFixed(1).replace('.', ',')}°`} di distanza`, planetRef(b));
                }
                p2 = p1; p1 = s;
            }
        }));
        return steps;
    }

    // ------------------------------------------------------------ pianificatore
    /** Finestra di buio della notte che inizia la sera del giorno dato: [inizio, fine, soglia] (Sole sotto −18°, altrimenti −12°) */
    function darkWindow(sunAlt, noon) {
        for (const lim of [-18, -12, -6]) {
            let a = null, b = null;
            for (let t = noon; t <= noon + DAY; t += 5 * 60000) if (sunAlt(t) < lim) { if (a === null) a = t; b = t; } else if (a !== null) break;
            if (a !== null) return [a, b, lim];
        }
        return null;
    }
    /** items: [{ alt(t), min }] dove alt(t) è l'altezza sopra il profilo dell'orizzonte. Ritorna le voci osservabili con da/a/meglio */
    function plan(items, dark, minAlt) {
        const out = [];
        items.forEach(it => {
            let from = null, to = null, best = null, top = -99;
            for (let t = dark[0]; t <= dark[1]; t += 10 * 60000) {
                const a = it.alt(t);
                if (a >= minAlt) { if (from === null) from = t; to = t; }
                if (a > top) { top = a; best = t; }
            }
            if (from !== null && to - from >= 20 * 60000) out.push(Object.assign({}, it, { from, to, best, top }));
        });
        // prima gli oggetti che spariscono presto
        return out.sort((a, b) => a.to - b.to || a.best - b.best);
    }

    // ------------------------------------------------------------ varie
    /** Separazione (gradi) e angolo di posizione (da nord verso est) tra due direzioni AR/Dec in gradi */
    function measure(a, b) {
        const d1 = a.dec * DEG, d2 = b.dec * DEG, dr = (b.ra - a.ra) * DEG;
        const y = Math.sin(dr) * Math.cos(d2), x = Math.cos(d1) * Math.sin(d2) - Math.sin(d1) * Math.cos(d2) * Math.cos(dr);
        return { sep: Math.atan2(Math.hypot(x, y), Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(dr)) / DEG, pa: norm360(Math.atan2(y, x) / DEG) };
    }
    /** Coordinate scritte dall'utente: «5h 35m -5 23» o «83.8 -5.4» (gradi) */
    function parseCoords(s) {
        const t = String(s).trim().replace(/−/g, '-').replace(/,/g, '.');
        let m = /^(\d{1,2})\s*[h:]\s*(\d{1,2}(?:\.\d+)?)?\s*[m:']?\s*(\d{1,2}(?:\.\d+)?)?\s*s?\s+([+-]?)(\d{1,2})\s*[°:d]?\s*(\d{1,2}(?:\.\d+)?)?\s*['′:]?\s*(\d{1,2}(?:\.\d+)?)?/.exec(t);
        if (m) { const ra = (+m[1] + (+m[2] || 0) / 60 + (+m[3] || 0) / 3600) * 15, dec = (m[4] === '-' ? -1 : 1) * (+m[5] + (+m[6] || 0) / 60 + (+m[7] || 0) / 3600); return ra < 360 && Math.abs(dec) <= 90 ? { ra, dec } : null; }
        m = /^(\d{1,3}(?:\.\d+)?)\s*°?\s+([+-]?\d{1,2}(?:\.\d+)?)\s*°?$/.exec(t);
        return m && +m[1] < 360 && Math.abs(+m[2]) <= 90 ? { ra: +m[1], dec: +m[2] } : null;
    }
    /** Frazione dell'area di un disco di raggio r coperta da un disco di raggio R a distanza d */
    function overlap(r, R, d) {
        if (d >= r + R) return 0;
        if (d <= Math.abs(R - r)) return R >= r ? 1 : (R * R) / (r * r);
        const a = Math.acos((d * d + r * r - R * R) / (2 * d * r)), b = Math.acos((d * d + R * R - r * r) / (2 * d * R));
        return (r * r * (a - Math.sin(2 * a) / 2) + R * R * (b - Math.sin(2 * b) / 2)) / (Math.PI * r * r);
    }
    /** Mari lunari: [longitudine est, latitudine, semiassi in gradi] */
    const MARIA = [[-57, 18, 22, 26], [-16, 33, 18, 16], [17.5, 28, 11, 10], [31, 8.5, 13, 9], [59, 17, 7, 6], [51, -8, 11, 13], [34, -15, 6, 7], [-16, -21, 10, 9], [-38.6, -24, 6.5, 6.5], [3.5, 13, 4, 4], [-23, -10, 6, 6], [1, 56, 24, 4], [-43, 7, 9, 12], [-30, 2, 8, 9]];

    return { DEG, PROJ, PROJ_GLSL, REFR_GLSL, refraction, unrefract, extinction, BORTLE, orbitPos, cometHelio, asteroidHelio, minorGeo, parseMpcComets, parseStelComets, usefulComets,
             HN, LANDSCAPES, landscape, horizonAt, horizonTiles, horizonFromDem, tileXY, eventSteps, darkWindow, plan, measure, parseCoords, overlap, MARIA, BODY, jd };
});
