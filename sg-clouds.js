/*
 * SkyGuardian — «Nuvole & stasera»: nuvole ora per ora (Open-Meteo), voto del cielo notturno, sezione del cielo
 * con gli strati alle loro quote, posizione rispetto alle nuvole e accordo tra modelli.
 * Coperture e quote dei livelli vengono dai modelli; tipo di nuvola, base dei cumuli e spessori sono STIME.
 * Calcoli puri in alto (testabili con Node), interfaccia in mount().
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyClouds = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const CACHE = 'sg-clouds-v1', HOUR = 3600000;
    const LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200];
    const MODELS = [['ecmwf_ifs025', 'ECMWF'], ['gfs_seamless', 'GFS'], ['icon_seamless', 'ICON']];
    const BASE = ['cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'temperature_2m', 'dew_point_2m', 'relative_humidity_2m', 'precipitation', 'visibility', 'cape', 'freezing_level_height'];

    const common = (lat, lon) => `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=7`;
    const url = (lat, lon, levels) => `${common(lat, lon)}&hourly=${BASE.concat(levels === false ? [] : LEVELS.flatMap(p => [`cloud_cover_${p}hPa`, `geopotential_height_${p}hPa`])).join(',')}`;
    const modelsUrl = (lat, lon) => `${common(lat, lon)}&hourly=cloud_cover&models=${MODELS.map(m => m[0]).join(',')}`;

    const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
    /** Risposta di Open-Meteo → ore [{t, total, low, mid, high, …, levels: [{h, cover}]}] */
    function parse(data, models) {
        const h = data && data.hourly;
        if (!h || !Array.isArray(h.time)) throw new Error('dati delle nuvole non validi');
        const at = (k, i) => num(h[k] && h[k][i]);
        const byTime = new Map();
        const mh = models && models.hourly;
        if (mh) mh.time.forEach((t, i) => byTime.set(t, MODELS.map(([id, name]) => ({ name, total: num((mh[`cloud_cover_${id}`] || [])[i]) })).filter(m => m.total !== null)));
        const hours = h.time.map((t, i) => ({
            t: t * 1000,
            total: at('cloud_cover', i), low: at('cloud_cover_low', i), mid: at('cloud_cover_mid', i), high: at('cloud_cover_high', i),
            temp: at('temperature_2m', i), dew: at('dew_point_2m', i), rh: at('relative_humidity_2m', i),
            rain: at('precipitation', i), vis: at('visibility', i), cape: at('cape', i), freezing: at('freezing_level_height', i),
            levels: LEVELS.map(p => ({ h: at(`geopotential_height_${p}hPa`, i), cover: at(`cloud_cover_${p}hPa`, i) }))
                .filter(l => l.h !== null && l.cover !== null).sort((a, b) => a.h - b.h),
            models: byTime.get(t) || [],
        }));
        return { hours, elevation: num(data.elevation) || 0, offset: (data.utc_offset_seconds || 0) * 1000 };
    }

    function kind(layer, hour, ground, day) {
        const above = layer.base - ground, thick = layer.top - layer.base;
        if ((hour.cape || 0) > 800 && (hour.rain || 0) > 0.5 && above < 3000 && thick > 3000) return ['cb', 'Cumulonembo (temporale)'];
        if (above < 2000) {
            if (above < 100) return ['fog', 'Nebbia o nubi a terra'];
            if (layer.cover < 70 && day && (hour.cape || 0) > 50) return ['cumulus', 'Cumuli'];
            return layer.cover < 70 ? ['stratocumulus', 'Stratocumuli'] : ['stratus', 'Strato compatto'];
        }
        if ((layer.base + layer.top) / 2 < 6500) return layer.cover < 70 ? ['altocumulus', 'Altocumuli'] : ['altostratus', 'Altostrati'];
        return layer.cover < 70 ? ['cirrus', 'Cirri'] : ['cirrostratus', 'Cirrostrati (velature)'];
    }
    /**
     * Strati dell'ora: livelli contigui con almeno il 20% di copertura. Senza dati per livello si usano le tre
     * fasce del modello (bassa/media/alta) a quote indicative.
     */
    function layers(hour, ground, day) {
        const out = [];
        const lv = hour.levels.filter(l => l.h >= ground - 50);
        if (lv.length) {
            let cur = null;
            lv.forEach((l, i) => {
                if (l.cover < 20) { cur = null; return; }
                const lo = i ? (lv[i - 1].h + l.h) / 2 : l.h - 100, hi = i < lv.length - 1 ? (lv[i + 1].h + l.h) / 2 : l.h + 500;
                // bande troppo diverse restano strati distinti
                if (cur && (l.h - ground < 2000) === (cur.base - ground < 2000) && Math.abs(l.cover - cur.cover) < 45) { cur.top = hi; cur.cover = Math.max(cur.cover, l.cover); }
                else { cur = { base: Math.max(ground, lo), top: hi, cover: l.cover }; out.push(cur); }
            });
        } else {
            [['low', 600, 1800], ['mid', 3500, 4500], ['high', 7500, 9000]].forEach(([k, a, b]) => {
                if ((hour[k] || 0) >= 20) out.push({ base: ground + a, top: ground + b, cover: hour[k] });
            });
        }
        return out.map(l => { const [type, name] = kind(l, hour, ground, day); return { ...l, type, name }; });
    }
    /** Base stimata dei cumuli (m s.l.m.): circa 125 m per ogni grado tra temperatura e punto di rugiada */
    const cumulusBase = (hour, ground) => (hour.temp === null || hour.dew === null ? null : ground + Math.max(0, 125 * (hour.temp - hour.dew)));

    /** Dove sei rispetto alle nuvole */
    function position(list, altitude) {
        const inside = list.find(l => altitude >= l.base && altitude <= l.top && l.cover >= 50);
        const below = list.filter(l => l.top < altitude && l.cover >= 50), above = list.filter(l => l.base > altitude && l.cover >= 50);
        if (inside) return { key: 'inside', layer: inside, escape: inside.top };
        if (below.length && !above.length) return { key: 'sea', layer: below[below.length - 1] };
        if (below.length) return { key: 'between', layer: above[0] };
        if (above.length) return { key: 'under', layer: above[0] };
        return { key: 'clear' };
    }

    /**
     * Cosa toglie punti al voto di un'ora: [[motivo, punti], …], 10 meno la somma = voto.
     * Le velature alte pesano meno delle nubi basse e medie; l'inquinamento luminoso non è considerato.
     */
    function scoreParts(hour, sunAlt, moon) {
        const c = v => (v || 0) / 100, out = [];
        let s = 10;
        const take = (name, points) => { if (points > 0.04) out.push([name, points]); s -= points; };
        take('Nubi basse', s * c(hour.low));
        take('Nubi medie', s * c(hour.mid));
        take('Velature alte', s * 0.6 * c(hour.high));
        if (moon && moon.alt > 0) take('Luna', 3.5 * moon.illum * Math.min(1, moon.alt / 30));
        if ((hour.rh || 0) > 85) take('Umidità oltre 85%', 1);
        if (hour.vis !== null && hour.vis < 10000) take('Visibilità sotto 10 km', 1.5);
        if ((hour.rain || 0) > 0.1) take('Pioggia', Math.max(0, s));
        if (sunAlt > -18) take('Crepuscolo', 0.5);
        return { value: s, parts: out };
    }
    /** Voto 0–10 di un'ora notturna. moon = { alt (gradi), illum (0–1) }. null se c'è ancora luce. */
    function score(hour, sunAlt, moon) {
        if (sunAlt > -12 || hour.total === null) return null;
        return Math.max(0, Math.min(10, Math.round(scoreParts(hour, sunAlt, moon).value)));
    }
    /** Giorno (AAAA-MM-GG) in cui comincia la notte che contiene l'istante: prima di mezzogiorno è quella di ieri */
    const nightDate = (t, offset) => new Date(t + offset - 12 * HOUR).toISOString().slice(0, 10);
    /** La notte che comincia il giorno scelto: dalle 12 locali alle 12 del giorno dopo */
    function nightHours(hours, dateStr, offset) {
        const start = Date.parse(dateStr + 'T12:00:00Z') - offset;
        return hours.filter(h => h.t >= start && h.t < start + 24 * HOUR);
    }
    /** Migliore intervallo: ore consecutive con voto vicino al massimo */
    function best(rated) {
        const top = Math.max(-1, ...rated.map(r => (r.score === null ? -1 : r.score)));
        if (top < 0) return null;
        let run = [], longest = [];
        rated.forEach(r => {
            if (r.score !== null && r.score >= Math.max(1, top - 1)) { run.push(r); if (run.length > longest.length) longest = run.slice(); } else run = [];
        });
        return { top, from: longest.length ? longest[0].t : null, to: longest.length ? longest[longest.length - 1].t + HOUR : null };
    }
    const verdict = s => (s >= 8 ? ['Ottima', 'text-emerald-300'] : s >= 6 ? ['Buona', 'text-emerald-300'] : s >= 4 ? ['Così così', 'text-amber-300'] : s >= 2 ? ['Scarsa', 'text-amber-400'] : ['Non si vede', 'text-red-400']);
    /** Accordo tra i modelli sulla copertura totale */
    function agreement(models) {
        if (!models || models.length < 2) return null;
        const v = models.map(m => m.total), spread = Math.max(...v) - Math.min(...v);
        return { spread, label: spread <= 20 ? 'alta' : spread <= 45 ? 'media' : 'bassa' };
    }

    // =====================================================================
    // DISEGNO
    // =====================================================================
    const W = 360, H = 300, TOP = 12000;
    // scala a radice: i primi chilometri, dove sei tu, occupano più spazio
    const yOf = (m, ground) => H - 26 - Math.sqrt(Math.max(0, m - ground * 0.5) / (TOP - ground * 0.5)) * (H - 36);
    const seeded = n => { const x = Math.sin(n * 91.7) * 43758.5453; return x - Math.floor(x); };

    function cloudShape(l, ground, i) {
        const y1 = yOf(Math.min(l.top, TOP), ground), y2 = yOf(Math.min(l.base, TOP - 300), ground);
        const h = Math.max(8, y2 - y1), op = 0.35 + 0.6 * l.cover / 100;
        const count = Math.max(1, Math.round(l.cover / 12));
        const xs = Array.from({ length: count }, (_, k) => (k + 0.15 + 0.7 * seeded(i * 17 + k)) * (W / count));
        const ell = (x, y, rx, ry, fill, o) => `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fill}" opacity="${(o || op).toFixed(2)}"/>`;
        const wide = W / count;
        if (l.type === 'stratus' || l.type === 'altostratus' || l.type === 'fog') {
            return `<rect x="0" y="${y1.toFixed(1)}" width="${W}" height="${h.toFixed(1)}" rx="6" fill="#cbd5e1" opacity="${op.toFixed(2)}"/>`;
        }
        if (l.type === 'cirrus' || l.type === 'cirrostratus') {
            const veil = l.type === 'cirrostratus' ? `<rect x="0" y="${y1.toFixed(1)}" width="${W}" height="${h.toFixed(1)}" fill="#e2e8f0" opacity="0.28"/>` : '';
            return veil + xs.map((x, k) => `<path d="M${(x - 24).toFixed(1)},${(y2 - h * seeded(k)).toFixed(1)}q18,-7 30,-3t24,-7" fill="none" stroke="#e2e8f0" stroke-width="1.6" stroke-linecap="round" opacity="${op.toFixed(2)}"/>`).join('');
        }
        if (l.type === 'cumulus' || l.type === 'cb') {
            const fill = l.type === 'cb' ? '#94a3b8' : '#f1f5f9';
            return xs.map((x, k) => {
                const r = Math.min(20, wide * 0.32) * (0.7 + 0.6 * seeded(k + i)), th = Math.max(10, Math.min(h, l.type === 'cb' ? h : 34));
                // base piatta e sommità a bolle
                return ell(x, y2 - th * 0.3, r, th * 0.3, fill) + ell(x - r * 0.3, y2 - th * 0.55, r * 0.55, th * 0.3, fill) + ell(x + r * 0.2, y2 - th * 0.7, r * 0.6, th * 0.33, fill)
                    + (l.type === 'cb' ? ell(x, y1 + 6, r * 1.8, 6, fill) : '');
            }).join('');
        }
        const small = l.type === 'altocumulus';
        return xs.flatMap((x, k) => (small ? [-12, 0, 12] : [0]).map((dx, j) => ell(x + dx, y1 + h * (0.3 + 0.4 * seeded(k * 3 + j)), small ? 7 : wide * 0.55, small ? 4 : Math.min(h / 2, 11), '#cbd5e1'))).join('');
    }

    /** Sezione del cielo: strati alle loro quote, montagna, la tua posizione, Sole o Luna e stelle */
    function sectionSvg(list, o) {
        const { ground, altitude, sunAlt, moon } = o;
        const sky = sunAlt > 6 ? ['#1d4ed8', '#7dd3fc'] : sunAlt > -6 ? ['#1e1b4b', '#f97316'] : ['#020617', '#0f172a'];
        let out = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Sezione del cielo con le nuvole alle loro quote"><defs><linearGradient id="sgSkyG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#sgSkyG)"/>`;
        if (sunAlt < -6) out += Array.from({ length: 60 }, (_, i) => `<circle cx="${(seeded(i) * W).toFixed(1)}" cy="${(seeded(i + 200) * (H - 80)).toFixed(1)}" r="${(0.5 + seeded(i + 400)).toFixed(1)}" fill="#fff"/>`).join('');
        if (sunAlt > -6) out += `<circle cx="300" cy="${(H - 60 - Math.max(0, sunAlt) * 3).toFixed(0)}" r="12" fill="#fde047"/>`;
        else if (moon && moon.alt > 0) out += `<circle cx="300" cy="${(H - 60 - moon.alt * 2.6).toFixed(0)}" r="10" fill="#e2e8f0" opacity="${(0.35 + 0.65 * moon.illum).toFixed(2)}"/>`;
        out += list.map((l, i) => cloudShape(l, ground, i)).join('');
        // montagna: la sommità arriva alla tua quota (o al terreno)
        const me = yOf(Math.max(altitude, ground), ground), base = H - 26;
        out += `<path d="M0,${H}L0,${base}L70,${base - 6}L150,${me.toFixed(1)}L235,${base - 2}L${W},${base - 10}L${W},${H}z" fill="#1f2937"/>`;
        out += `<circle cx="150" cy="${me.toFixed(1)}" r="4.5" fill="#22d3ee" stroke="#fff" stroke-width="1.5"/>`;
        // quote
        const U = root.SkyUnits;
        [1000, 2000, 3000, 5000, 8000, 11000].filter(m => m > ground + 200).forEach(m => {
            const y = yOf(m, ground), label = U ? `${U.altInt(m)} ${U.altU()}` : `${m} m`;
            out += `<path d="M0,${y.toFixed(1)}h${W}" stroke="#fff" stroke-opacity="0.14" stroke-dasharray="2 4"/><text x="4" y="${(y - 3).toFixed(1)}" font-size="9" fill="#cbd5e1">${label}</text>`;
        });
        return out + '</svg>';
    }

    /** Fasce orarie: una colonna per ora, righe alte/medie/basse, voto in basso */
    function bandsSvg(rated, selected, offset, marks) {
        const n = rated.length, left = 40, cw = (W - left) / n;
        const rows = [['Alte', 'high'], ['Medie', 'mid'], ['Basse', 'low']];
        let out = `<svg viewBox="0 0 ${W} 112" width="100%">`;
        rows.forEach(([name, key], r) => {
            out += `<text x="0" y="${r * 24 + 16}" font-size="10" fill="currentColor" class="text-slate-400">${name}</text>`;
            rated.forEach((h, i) => { out += `<rect x="${(left + i * cw).toFixed(1)}" y="${r * 24 + 2}" width="${(cw - 1).toFixed(1)}" height="22" fill="#334155"/><rect x="${(left + i * cw).toFixed(1)}" y="${r * 24 + 2}" width="${(cw - 1).toFixed(1)}" height="22" fill="#e2e8f0" opacity="${((h[key] || 0) / 100).toFixed(2)}"/>`; });
        });
        out += '<text x="0" y="87" font-size="10" fill="currentColor" class="text-slate-400">Voto</text>';
        rated.forEach((h, i) => {
            const x = left + i * cw, color = h.score === null ? '#facc15' : h.score >= 6 ? '#10b981' : h.score >= 4 ? '#f59e0b' : '#ef4444';
            out += `<rect x="${x.toFixed(1)}" y="76" width="${(cw - 1).toFixed(1)}" height="16" fill="${color}" opacity="${h.score === null ? 0.25 : 0.9}"/>`;
            if (h.score !== null) out += `<text x="${(x + cw / 2 - 0.5).toFixed(1)}" y="88" font-size="9" text-anchor="middle" fill="#020617" font-weight="700">${h.score}</text>`;
            const hour = new Date(h.t + offset).getUTCHours();
            if (hour % 3 === 0) out += `<text x="${(x + cw / 2).toFixed(1)}" y="107" font-size="9" text-anchor="middle" fill="currentColor" class="text-slate-400">${String(hour).padStart(2, '0')}</text>`;
            out += `<rect data-cl-hour="${i}" x="${x.toFixed(1)}" y="0" width="${cw.toFixed(1)}" height="112" fill="transparent" ${i === selected ? 'stroke="#22d3ee" stroke-width="2"' : ''}/>`;
        });
        // segni: linea dell'ora attuale, tramonto/alba e buio pieno
        (marks || []).forEach(m => {
            const x = left + (m.t - rated[0].t) / HOUR * cw;
            if (x < left || x > left + n * cw) return;
            out += `<path d="M${x.toFixed(1)},0V94" stroke="${m.color}" stroke-width="${m.now ? 2 : 1}" ${m.now ? 'data-cl-now-line' : 'stroke-dasharray="3 3"'} pointer-events="none"/>`
                + (m.icon ? `<text x="${x.toFixed(1)}" y="98" font-size="8" text-anchor="middle" pointer-events="none">${m.icon}</text>` : '');
        });
        return out + '</svg>';
    }

    // =====================================================================
    // INTERFACCIA
    // =====================================================================
    // opts: { box, SunCalc, fetchJson(url), altitude(), places(), bortle(), loadSkyData(), openMap(t), now() }
    function mount(opts) {
        const box = opts.box, doc = document, SunCalc = opts.SunCalc;
        const now = () => (opts.now ? opts.now() : Date.now());
        const open = new Set();   // riquadri richiudibili aperti
        let state = null, selected = 0, request = 0, sky = null, tableEl = null;

        const U = () => root.SkyUnits;
        const Astro = () => root.SkyAstro;
        const alt = m => (U() ? `${Math.round(U().alt(m) / 10) * 10} ${U().altU()}` : `${Math.round(m / 10) * 10} m`);
        const temp = c => (c === null || c === undefined ? '—' : `${(U() ? U().temp(c) : c).toFixed(1).replace('.', ',')} ${U() ? U().tempU() : '°C'}`);
        const wind = k => (k === null || k === undefined ? '—' : `${Math.round(U() ? U().speed(k) : k)}`);
        const windU = () => (U() ? U().speedU() : 'km/h');
        const dirName = d => (d === null || d === undefined ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(d / 45) % 8]);
        const dec = (v, n) => (v === null || v === undefined ? '—' : v.toFixed(n).replace('.', ','));
        const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const hhmm = t => { const d = new Date(t + state.parsed.offset); return `${String(d.getUTCHours()).padStart(2, '0')}:00`; };
        const clock = t => (t && isFinite(t) ? new Date(t + state.parsed.offset).toISOString().slice(11, 16) : '—');
        const dayName = d => new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
        const sunAltOf = (t, lat, lon) => SunCalc.getPosition(new Date(t), lat === undefined ? state.lat : lat, lon === undefined ? state.lon : lon).altitude * 180 / Math.PI;
        const moonOf = (t, lat, lon) => ({ alt: SunCalc.getMoonPosition(new Date(t), lat === undefined ? state.lat : lat, lon === undefined ? state.lon : lon).altitude * 180 / Math.PI, illum: SunCalc.getMoonIllumination(new Date(t)).fraction });
        const message = text => { box.innerHTML = `<p class="text-sm text-slate-400">${text}</p>`; };
        const card = (body, id) => `<div ${id ? `id="${id}" ` : ''}class="bg-slate-900 rounded-2xl border border-slate-700 p-4 space-y-2">${body}</div>`;
        const title = t => `<div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">${t}</div>`;
        const fold = (key, t, body) => `<details data-cl-fold="${key}" ${open.has(key) ? 'open' : ''} class="bg-slate-900 rounded-2xl border border-slate-700 p-4"><summary class="cursor-pointer text-[11px] font-semibold uppercase tracking-wider text-slate-400">${t}</summary><div class="pt-2 space-y-2">${body}</div></details>`;
        const small = t => `<p class="text-[11px] text-slate-500">${t}</p>`;
        const rows = list => '<div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] text-slate-300">' + list.filter(Boolean).map(([k, v]) => `<span class="text-slate-400">${k}</span><span class="text-right text-slate-100">${v}</span>`).join('') + '</div>';
        const button = (attr, text) => `<button type="button" ${attr} class="shrink-0 whitespace-nowrap px-3 py-2 rounded-xl border border-slate-600 text-[12px] text-slate-100 hover:bg-slate-700">${text}</button>`;

        const rate = (hours, lat, lon) => hours.map(h => ({ ...h, score: score(h, sunAltOf(h.t + HOUR / 2, lat, lon), moonOf(h.t + HOUR / 2, lat, lon)) }));
        const rated = () => rate(nightHours(state.parsed.hours, state.date, state.parsed.offset));

        /** Tutto quello che serve per un'ora: posizione di Sole e Luna, dati in quota, seeing, trasparenza */
        function info(h) {
            const ground = state.parsed.elevation, mid = h.t + HOUR / 2, sunAlt = sunAltOf(mid), moon = moonOf(mid);
            const o = state.astro && state.astro.get(h.t), A = Astro();
            if (!o || !A) return { ground, mid, sunAlt, moon, o: null };
            const see = A.seeing(o, ground), ext = A.extinction(o, ground);
            const lm = A.limitingMag({ sky: BORTLE_LM[state.bortle] || 6.3, ext, moon, sunAlt, total: h.total, low: h.low, mid: h.mid, high: h.high });
            return { ground, mid, sunAlt, moon, o, see, ext, lm, pwv: A.pwv(o.levels, ground), jet: A.jet(o.levels), turb: A.turbulence(o.levels, ground + 500), scores: A.astroScores(h, lm, see) };
        }

        /** Orari di Sole e Luna della notte scelta (dalle 12 alle 12) */
        function events() {
            const start = Date.parse(state.date + 'T12:00:00Z') - state.parsed.offset;
            const a = SunCalc.getTimes(new Date(start), state.lat, state.lon), b = SunCalc.getTimes(new Date(start + 24 * HOUR), state.lat, state.lon);
            const ms = d => (d && isFinite(d.getTime()) ? d.getTime() : null);
            const out = { sunset: ms(a.sunset), dark: ms(a.night), dawn: ms(b.nightEnd), sunrise: ms(b.sunrise), moon: [] };
            let up = moonOf(start).alt > 0;
            for (let t = start + HOUR / 12; t <= start + 24 * HOUR; t += HOUR / 12) {
                const u = moonOf(t).alt > 0;
                if (u !== up) out.moon.push({ t, rise: u });
                up = u;
            }
            out.illum = SunCalc.getMoonIllumination(new Date(start + 12 * HOUR)).fraction;
            out.phase = SunCalc.getMoonIllumination(new Date(start + 12 * HOUR)).phase;
            return out;
        }
        function marks() {
            const e = events();
            return [{ t: e.sunset, color: '#f97316', icon: '🌇' }, { t: e.dark, color: '#818cf8', icon: '✨' }, { t: e.dawn, color: '#818cf8', icon: '✨' }, { t: e.sunrise, color: '#f97316', icon: '🌅' },
                { t: now(), color: '#f43f5e', now: true }].filter(m => m.t);
        }

        // ---------- Riquadri ----------
        function headCard(hours) {
            const b = best(hours);
            return b ? card(title(state.date === nightDate(now(), state.parsed.offset) ? 'Stasera si vede?' : `La notte di ${dayName(state.date)}`)
                + `<div class="flex items-baseline gap-3"><span class="text-4xl font-bold text-white">${b.top}<span class="text-lg text-slate-400">/10</span></span><span class="text-lg font-bold ${verdict(b.top)[1]}">${verdict(b.top)[0]}</span></div>`
                + `<p class="text-sm text-slate-300">${b.from && b.top >= 2 ? `Ore migliori: <b class="text-white">${hhmm(b.from)} – ${hhmm(b.to)}</b>` : 'Nessuna finestra utile questa notte.'}</p>`
                + small('Da nuvole, Luna, umidità e visibilità; l\'inquinamento luminoso non è considerato.'))
                : card('<p class="text-sm text-slate-300">In questa data e località non fa buio abbastanza.</p>');
        }
        function weekCard() {
            const dates = [...new Set(state.parsed.hours.map(h => nightDate(h.t, state.parsed.offset)))];
            const items = dates.map(d => {
                const hours = nightHours(state.parsed.hours, d, state.parsed.offset);
                if (hours.length < 20 || d < nightDate(now(), state.parsed.offset)) return null;
                const b = best(rate(hours)), top = b ? b.top : null, illum = SunCalc.getMoonIllumination(new Date(hours[12].t)).fraction;
                return { d, top, illum };
            }).filter(Boolean).slice(0, 7);
            if (items.length < 2) return '';
            const high = Math.max(...items.map(x => (x.top === null ? -1 : x.top))), differ = items.some(x => x.top !== high);
            return card(title(`Le prossime ${items.length} notti`) + '<div class="flex gap-1 overflow-x-auto">' + items.map(x => `<button type="button" data-cl-date="${x.d}" aria-pressed="${x.d === state.date}" class="flex-1 min-w-[38px] rounded-xl border px-0.5 py-2 text-center ${x.d === state.date ? 'border-cyan-400 bg-cyan-500/10' : 'border-slate-700'}">`
                + `<span class="block text-[10px] text-slate-400">${dayName(x.d)}</span><span class="block text-lg font-bold ${x.top === null ? 'text-slate-500' : verdict(x.top)[1]}">${x.top === null ? '—' : x.top}</span>`
                + `<span class="block text-[10px] text-slate-400">🌙 ${Math.round(x.illum * 100)}%</span><span class="block text-[10px] ${x.top !== null && x.top === high && high >= 4 && differ ? 'text-emerald-300' : 'text-transparent'}">★</span></button>`).join('') + '</div>'
                + small('Voto della notte e parte illuminata della Luna. ★ = la migliore. Tocca per aprirla. Oltre 3-4 giorni la previsione è meno affidabile.'));
        }
        function sunMoonCard() {
            const e = events();
            const phase = e.phase < 0.03 || e.phase > 0.97 ? 'Luna nuova' : e.phase < 0.22 ? 'Falce crescente' : e.phase < 0.28 ? 'Primo quarto' : e.phase < 0.47 ? 'Gibbosa crescente' : e.phase < 0.53 ? 'Luna piena' : e.phase < 0.72 ? 'Gibbosa calante' : e.phase < 0.78 ? 'Ultimo quarto' : 'Falce calante';
            return card(title('Sole e Luna della notte') + rows([['🌇 Tramonto', clock(e.sunset)], ['✨ Buio pieno', e.dark ? `${clock(e.dark)} – ${clock(e.dawn)}` : 'mai'], ['🌅 Alba', clock(e.sunrise)],
                ['🌙 Fase', `${phase} · ${Math.round(e.illum * 100)}%`]].concat(e.moon.map(m => [m.rise ? '🌙 Sorge la Luna' : '🌙 Tramonta la Luna', clock(m.t)]))));
        }
        function skyText(h) {
            const ground = state.parsed.elevation, altitude = state.altitude, x = info(h);
            const list = layers(h, ground, x.sunAlt > 0), p = position(list, altitude), base = cumulusBase(h, ground);
            const where = {
                inside: `☁️ Sei <b>dentro</b> le nuvole (${p.layer && p.layer.name.toLowerCase()}): per uscirne sali sopra ${p.escape ? alt(p.escape) : ''}.`,
                sea: `🌅 Sei <b>sopra</b> le nuvole: possibile mare di nuvole, sommità a circa ${p.layer ? alt(p.layer.top) : ''}.`,
                between: `Sei <b>tra due strati</b>: sopra di te ${p.layer && p.layer.name.toLowerCase()}.`,
                under: `Sei <b>sotto</b> le nuvole: lo strato più esteso e vicino (oltre il 50%) parte da circa ${p.layer ? alt(p.layer.base) : ''}.`,
                clear: '✨ Nessuno strato che copra più di metà cielo.',
            }[p.key];
            return {
                svg: sectionSvg(list, { ground, altitude, sunAlt: x.sunAlt, moon: x.moon }),
                text: `<p class="text-sm text-slate-200">${where}</p>`
                    + (list.length ? '<ul class="text-[12px] text-slate-300 space-y-0.5">' + list.slice().reverse().map(l => `<li>• <b>${l.name}</b> · ${Math.round(l.cover)}% · circa ${alt(l.base)} – ${alt(l.top)}</li>`).join('') + '</ul>' : '<p class="text-[12px] text-slate-400">Cielo sereno.</p>')
                    + small(`Quota considerata: ${alt(altitude)}${base === null ? '' : ` · base stimata dei cumuli ${alt(base)}`}. Tipo, base e spessore delle nuvole sono stime dai dati del modello.`),
            };
        }
        function weatherCard(h, x) {
            const o = x.o || {}, d = Astro() && Astro().dew(h.temp, h.dew);
            return card(title(`Meteo sul posto alle ${hhmm(h.t)}`) + rows([
                ['Temperatura', temp(h.temp)], x.o && ['Percepita', temp(o.feels)], ['Umidità', h.rh === null ? '—' : `${Math.round(h.rh)}%`], ['Punto di rugiada', temp(h.dew)],
                x.o && ['Vento', `${wind(o.wind)} ${windU()} ${dirName(o.windDir)}`], x.o && ['Raffiche', `${wind(o.gust)} ${windU()}`], x.o && ['Pressione', o.pressure === null ? '—' : `${Math.round(o.pressure)} hPa`],
                ['Pioggia', `${dec(h.rain, 1)} mm${x.o && o.pop !== null ? ` · ${Math.round(o.pop)}%` : ''}`], ['Visibilità', h.vis === null ? '—' : `${dec(h.vis / 1000, h.vis < 10000 ? 1 : 0)} km`],
                ['Zero termico', h.freezing === null ? '—' : alt(h.freezing)], d && ['Rischio condensa', `${d.level} (ΔT ${dec(d.spread, 1)}°)`],
            ]));
        }
        function whyCard(h, x) {
            if (h.score === null) return card(title('Perché quel voto') + '<p class="text-[12px] text-slate-400">A quest\'ora c\'è ancora luce: il voto parte quando il Sole è 12° sotto l\'orizzonte.</p>');
            const why = scoreParts(h, x.sunAlt, x.moon);
            return card(title(`Perché ${h.score}/10 alle ${hhmm(h.t)}`) + rows([['Partenza', '10']].concat(why.parts.map(([k, v]) => [k, `−${dec(v, 1)}`]))));
        }
        function astroCard(h, x) {
            const A = Astro();
            if (!x.o || !x.o.levels.length) return card(title('Astrofotografia') + `<p class="text-[12px] text-slate-400">${state.snapshot ? 'Dati in quota non salvati in questo snapshot.' : 'Dati in quota non disponibili ora.'}</p>`);
            const sc = A.seeingScore(x.see), tr = A.transparencyScore(x.ext), ground = x.ground;
            const tile = (k, v, sub) => `<div class="rounded-xl bg-slate-800 p-2"><div class="text-[10px] uppercase tracking-wider text-slate-400">${k}</div><div class="text-lg font-bold text-white">${v}</div><div class="text-[11px] text-slate-400">${sub}</div></div>`;
            const levels = x.o.levels.filter(l => l.h > ground).slice().reverse();
            const cover = l => { const m = h.levels.find(c => Math.abs(c.h - l.h) < 1); return m ? `${Math.round(m.cover)}%` : '—'; };
            return card(title(`Astrofotografia alle ${hhmm(h.t)}`)
                + '<div class="grid grid-cols-2 gap-2">'
                + tile('Seeing', x.see === null ? '—' : `${dec(x.see, 1)}″`, A.label(sc))
                + tile('Trasparenza', A.label(tr), `${dec(x.ext, 2)} mag persi allo zenit`)
                + tile('Magnitudine limite', x.lm === null ? 'coperto' : dec(x.lm, 1), x.lm === null ? 'niente stelle' : `circa ${A.starCount(x.lm)} stelle visibili`)
                + tile('Via Lattea', x.lm !== null && x.lm >= 5.5 && x.sunAlt < -18 ? 'visibile' : 'no', `cielo Bortle ${state.bortle}`)
                + tile('Profondo cielo', `${x.scores.deep}/10`, 'galassie, nebulose')
                + tile('Pianeti e Luna', x.scores.planets === null ? '—' : `${x.scores.planets}/10`, 'alti ingrandimenti')
                + '</div>'
                + rows([
                    ['Corrente a getto', x.jet ? `${wind(x.jet.ws)} ${windU()} a ${alt(x.jet.h)}` : '—'],
                    ['Strati turbolenti', x.turb.length ? x.turb.slice(0, 3).map(l => `${alt(l.base)}–${alt(l.top)}`).join('<br>') : 'nessuno'],
                    ['Acqua precipitabile', x.pwv === null ? '—' : `${dec(x.pwv, 1)} mm`],
                    ['Aerosol (AOD)', x.o.aod === null || x.o.aod === undefined ? 'non disponibile' : dec(x.o.aod, 2)],
                    ['Polvere · PM2.5', `${x.o.dust === null || x.o.dust === undefined ? '—' : Math.round(x.o.dust)} · ${x.o.pm25 === null || x.o.pm25 === undefined ? '—' : Math.round(x.o.pm25)} µg/m³`],
                ]))
                + fold('profile', `Profilo in quota alle ${hhmm(h.t)}`, `<div class="overflow-x-auto"><table class="w-full text-[11px] text-slate-300 text-right"><thead class="text-slate-400"><tr><th class="text-left">Quota</th><th>Vento ${windU()}</th><th>Da</th><th>Temp.</th><th>UR</th><th>Nubi</th></tr></thead><tbody>`
                    + levels.map(l => `<tr><td class="text-left">${alt(l.h)}</td><td>${wind(l.ws)}</td><td>${dirName(l.wd)}</td><td>${temp(l.temp)}</td><td>${l.rh === null ? '—' : Math.round(l.rh) + '%'}</td><td>${cover(l)}</td></tr>`).join('')
                    + '</tbody></table></div>' + small('Le raffiche sono previste solo al suolo: in quota contano vento e variazioni tra un livello e l\'altro.'));
        }
        // ---------- Tabella per astrofotografi (una riga per ora, 3 giorni) ----------
        const ms = k => (k === null || k === undefined ? null : k / 3.6);
        const speed = m => wind(m * 3.6);                                   // m/s → unità scelta
        const paint = (bg, dark) => `background:${bg};color:${dark ? '#0b1020' : '#fff'}`;
        /** Blu scuro (sereno) → giallo chiaro (coperto), come nei grafici per astrofili */
        function cloudPaint(v) {
            const stops = [[0, [2, 2, 72]], [30, [70, 70, 104]], [60, [140, 140, 144]], [100, [240, 240, 198]]];
            let i = 1;
            while (i < stops.length - 1 && v > stops[i][0]) i++;
            const [a, x] = stops[i - 1], [b, y] = stops[i], f = Math.max(0, Math.min(1, (v - a) / (b - a)));
            return paint(`rgb(${x.map((c, k) => Math.round(c + (y[k] - c) * f)).join(',')})`, v >= 72);
        }
        const INDEX_PAINT = [null, paint('#b93a32'), paint('#d9822b'), paint('#d4d62a', true), paint('#63cc34', true), paint('#2fb84a', true)];
        const jetPaint = m => (m < 15 ? paint('#2fb84a', true) : m < 25 ? paint('#c9b52a', true) : m < 35 ? paint('#d9822b', true) : paint('#b94a4a'));
        const altPaint = m => paint(m < 2000 ? '#7d8256' : m < 4000 ? '#6f8a72' : m < 7000 ? '#5f8a8a' : '#4887ad');
        const gradPaint = g => paint(g < 0.65 ? '#a2d733' : g < 0.85 ? '#d4c22a' : '#d9822b', true);
        const LETTERS = [['L', 'Luna'], ['M', 'Mercurio', 'mer'], ['V', 'Venere', 'ven'], ['M', 'Marte', 'mar'], ['J', 'Giove', 'jup'], ['S', 'Saturno', 'sat'], ['U', 'Urano', 'ura'], ['N', 'Nettuno', 'nep'], ['P', 'Plutone']];
        /** «L--MJ-U--»: la lettera compare se il corpo è sopra l'orizzonte */
        function bodies(t, moonUp) {
            const E = root.SkyEphemeris && root.SkyEphemeris.astro, A = root.SkyStarMap && root.SkyStarMap.astro;
            if (!sky || !E || !A) return null;
            const up = (ra, dec) => E.equToHor(ra, dec, t, state.lat, state.lon).alt > 0;
            return LETTERS.map(([letter, name, id]) => {
                let on;
                if (name === 'Luna') on = moonUp;
                else if (name === 'Plutone') on = up(308.5 + 1.8 * (new Date(t).getUTCFullYear() - 2027), -22.8);   // posizione approssimata: si muove pochissimo
                else { const g = A.planetGeo(sky.planets, id, t); on = up(g.ra, g.dec); }
                return on ? letter : '-';
            }).join('');
        }
        const dayStart = t => Math.floor((t + state.parsed.offset) / (24 * HOUR)) * 24 * HOUR - state.parsed.offset;
        /** Intestazione di un giorno: alba, tramonto, Luna */
        function dayLine(start) {
            const noon = start + 12 * HOUR, s = SunCalc.getTimes(new Date(noon), state.lat, state.lon), illum = SunCalc.getMoonIllumination(new Date(noon)).fraction;
            let rise = null, set = null, up = moonOf(start).alt > 0;
            for (let t = start + HOUR / 12; t < start + 24 * HOUR; t += HOUR / 12) {
                const u = moonOf(t).alt > 0;
                if (u !== up) { if (u) rise = rise || t; else set = set || t; up = u; }
            }
            const name = new Date(noon + state.parsed.offset).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
            return `<b class="text-white">${name.charAt(0).toUpperCase() + name.slice(1)}</b> · alba ${clock(s.sunrise && s.sunrise.getTime())} · tramonto ${clock(s.sunset && s.sunset.getTime())} · Luna sorge ${clock(rise)} · tramonta ${clock(set)} · fase ${Math.round(illum * 100)}%`;
        }
        function tableRows() {
            const A = Astro(), list = state.parsed.hours.filter(h => h.t >= state.tableStart && h.t < state.tableStart + 72 * HOUR);
            const cell = (v, style, attr) => `<td class="px-1.5 py-0.5 text-right whitespace-nowrap" style="${style || ''}"${attr || ''}>${v}</td>`;
            const cloud = v => (v === null ? cell('—') : cell(Math.round(v), cloudPaint(v)));
            let out = '', day = null;
            list.forEach(h => {
                const d = dayStart(h.t), x = info(h);
                if (d !== day) { day = d; out += `<tr><td colspan="19" class="bg-slate-800 py-1"><div class="sticky left-0 px-1.5 text-[11px] text-slate-300" style="width:max-content;max-width:min(330px, 82vw)">${dayLine(d)}</div></td></tr>`; }
                const has = x.o && x.o.levels.length, s1 = has ? A.seeingScore(x.see) : null, bad = has ? A.badLayer(x.o.levels, x.ground) : null;
                const s2 = has ? A.seeingScore(A.seeing2(x.see, x.turb, bad)) : null, jet = has && x.jet ? ms(x.jet.ws) : null, dew = A.dew(h.temp, h.dew);
                const moonUp = x.moon.alt > 0, hourPaint = x.sunAlt > -0.8 ? paint('#d6d33a', true) : x.sunAlt > -12 ? paint('#0f6fd8') : paint('#05055e');
                const b = bodies(x.mid, moonUp), tr = has ? A.transparencyScore(x.ext) : null;
                out += `<tr data-cl-t="${h.t}" class="cursor-pointer"><th class="sticky left-0 px-1.5 py-0.5 text-right font-semibold whitespace-nowrap" style="${hourPaint}">${moonUp ? '🌙 ' : ''}${hhmm(h.t).slice(0, 2)}</th>`
                    + cloud(h.low) + cloud(h.mid) + cloud(h.high)
                    + cell(has && x.see !== null ? x.see.toFixed(2) : '—')
                    + cell(s1 || '—', s1 ? INDEX_PAINT[s1] : '') + cell(s2 || '—', s2 ? INDEX_PAINT[s2] : '')
                    + (jet === null ? cell('—') : cell(speed(jet), jetPaint(jet)))
                    + (bad ? cell(dec(U() ? U().alt(bad.base) / 1000 : bad.base / 1000, 1), altPaint(bad.base)) + cell(dec(U() ? U().alt(bad.top) / 1000 : bad.top / 1000, 1), altPaint(bad.top)) + cell(dec(bad.gradient, 1), gradPaint(bad.gradient)) : cell('—') + cell('—') + cell('—'))
                    + cell(h.temp === null ? '—' : `${Math.round(U() ? U().temp(h.temp) : h.temp)}°`)
                    + cell(h.rh === null ? '—' : `${Math.round(h.rh)}%`, h.rh > 85 ? paint('#b94a4a') : '')
                    + `<td class="px-1.5 py-0.5 font-mono whitespace-pre">${b || '…'}</td>`
                    + cell(tr || '—', tr ? INDEX_PAINT[tr] : '')
                    + cell(has && x.lm !== null && x.sunAlt < -6 ? dec(x.lm, 1) : '—')
                    + cell(has ? wind(x.o.wind) : '—') + cell(has ? wind(x.o.gust) : '—')
                    + (dew ? cell(dec(dew.spread, 0), dew.level === 'alto' ? paint('#b94a4a') : dew.level === 'medio' ? paint('#c9b52a', true) : '') : cell('—'))
                    + '</tr>';
            });
            return out;
        }
        /**
         * Legenda: una scheda per colonna con caselle dipinte come quelle della tabella (stesse funzioni di colore),
         * livelli con emoji e valori tipici in griglia. In cima il riepilogo «notte perfetta», che porta alle schede.
         */
        function legend() {
            const v = m => `${speed(m)}`, u = windU(), t = c => `${Math.round(U() ? U().temp(c) : c)}°`.replace('-', '−'), feet = U() && U().altU() === 'ft', lu = feet ? 'kft' : 'km';
            const km = m => dec((U() ? U().alt(m) : m) / 1000, feet ? 1 : 0), range = (a, b) => `${v(a)}–${v(b)}`;
            const SKY = '56,189,248', AIR = '167,139,250', GROUND = '251,146,60', CLEAR = '52,211,153';   // colore del gruppo di colonne
            const L = { top: '🟢 Ottimo', good: '🟢 Buono', mid: '🟡 Medio', poor: '🟠 Scarso', bad: '🔴 Pessimo' };
            /** Riga di un livello: [intervallo, colore della casella o '', giudizio, effetto] */
            const level = ([a, style, name, what]) => `<div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 border-t border-slate-700/60"><span class="shrink-0 rounded-md px-1 py-1.5 text-center text-sm font-bold leading-tight ${style ? '' : 'border border-slate-600 text-slate-100'}" style="width:6.2rem;${style || ''}">${a}</span><span class="flex-1" style="min-width:8.5rem"><b class="block text-sm text-slate-100">${name}</b><span class="block text-sm text-slate-300 leading-snug">${what}</span></span></div>`;
            const typical = list => `<div class="text-sm font-semibold text-slate-100 mt-3 mb-1.5">📅 Valori tipici</div><div class="grid gap-1.5" style="grid-template-columns:repeat(auto-fit,minmax(8rem,1fr))">${list.map(([k, x]) => `<div class="rounded-lg bg-slate-800 px-2.5 py-1.5 min-w-0"><div class="text-xs text-slate-400">${k}</div><div class="text-sm font-semibold text-slate-100 leading-snug break-words">${x}</div></div>`).join('')}</div>`;
            /** x: { rows, extra, tip, typ, plain: la colonna non è colorata in tabella }. Chiusa mostra cosa cercare, cosa evitare e i suoi colori */
            const item = (id, rgb, icon, name, what, x) => {
                const key = `leg-${id}`, [yes, no] = quick[id], strip = (x.rows || []).map(w => w[1]).filter(Boolean).map(c => `<i class="block w-3 h-4" style="${c}"></i>`).join('');
                return `<details data-cl-fold="${key}" ${open.has(key) ? 'open' : ''} class="group/leg rounded-xl border border-slate-700 overflow-hidden" style="border-left:4px solid rgb(${rgb})"><summary class="list-none cursor-pointer px-3 py-2 [&::-webkit-details-marker]:hidden" style="background:rgba(${rgb},.13)"><span class="flex items-center gap-2"><span class="text-lg leading-none">${icon}</span><b class="flex-1 min-w-0 text-[15px] text-slate-100 leading-tight">${name}</b><span class="shrink-0 text-slate-300 transition-transform group-open/leg:rotate-180" aria-hidden="true">▾</span></span><span class="flex flex-wrap gap-x-4 mt-1 text-sm text-slate-200 leading-snug"><span>🟢 ${yes}</span><span>🔴 ${no}</span>${strip ? `<span class="ml-auto self-center flex shrink-0 rounded overflow-hidden" aria-hidden="true">${strip}</span>` : ''}</span></summary><div class="px-3 pt-2 pb-3"><p class="text-sm text-slate-300 leading-relaxed mb-2">${what}</p>${(x.rows || []).map(level).join('')}${x.plain ? '<p class="text-xs text-slate-400 mt-1">In tabella questa colonna non è colorata.</p>' : ''}${x.extra || ''}${x.tip ? `<p class="text-sm text-slate-200 mt-2.5 rounded-lg px-2.5 py-2 leading-snug" style="background:rgba(${rgb},.12)">💡 ${x.tip}</p>` : ''}${x.typ ? typical(x.typ) : ''}</div></details>`;
            };
            // in breve: [cosa cercare, cosa evitare]
            const quick = { ora: ['blu scuro, senza 🌙', 'gialla'], nubi: ['0–10%', 'oltre 60%'], arcsec: ['sotto 1,5″', 'oltre 2,8″'], indice: ['4–5', '1–2'], getto: [`sotto ${v(15)}`, `oltre ${v(35)}`], strati: ['assenti', 'K/100 m oltre 0,85'], temp: ['stabile', 'cala in fretta'], ur: ['sotto 60%', 'oltre 85%'],
                corpi: ['senza L', 'con L'], trasp: ['4–5', '1–2'], mag: ['oltre 6', 'sotto 4'], vento: [`sotto ${v(4)}`, `oltre ${v(8)}`], rug: ['oltre 4°', 'sotto 2°'] };
            const planets = `<div class="grid grid-cols-3 gap-1">${[['L', '🌙', 'Luna'], ['M', '☿', 'Mercurio'], ['V', '♀', 'Venere'], ['M', '♂', 'Marte'], ['J', '♃', 'Giove'], ['S', '♄', 'Saturno'], ['U', '♅', 'Urano'], ['N', '♆', 'Nettuno'], ['P', '♇', 'Plutone']].map(([l, s, n], i) => `<div class="rounded-lg bg-slate-800 px-1 py-1.5 text-center min-w-0"><div class="font-mono text-lg font-bold text-slate-100">${l} <span class="text-slate-300">${s}</span></div><div class="text-sm text-slate-300 break-words">${n}</div><div class="text-xs text-slate-400">${i + 1}° posto</div></div>`).join('')}</div><p class="text-sm text-slate-300 mt-2"><b class="font-mono text-slate-100">L--MJ----</b> = sopra l'orizzonte ci sono Luna, Marte e Giove. Il trattino = sotto l'orizzonte.</p>`;
            return '<div class="flex items-center gap-2"><div class="flex-1 min-w-0"><h4 class="text-[15px] font-bold text-slate-100">🏆 La notte perfetta per il profondo cielo</h4><p class="text-sm text-slate-300">🟢 cosa cercare · 🔴 cosa evitare. Tocca una riga per i dettagli. 🎨 Le caselle hanno gli stessi colori della tabella.</p></div><button type="button" data-leg-all class="shrink-0 min-h-[44px] px-3 text-sm rounded-lg border border-slate-500 text-slate-100">' + (Object.keys(quick).every(k => open.has(`leg-${k}`)) ? 'Chiudi' : 'Apri') + '<br>tutte</button></div>'
                + item('ora', SKY, '🕘', 'Ora', 'Il colore dice quanta luce c\'è in cielo. La riga tra due linee azzurre è l\'ora scelta: tocca un\'altra riga per cambiarla.', {
                    rows: [['22', paint('#05055e'), '🌌 Buio', 'Sole oltre 12° sotto l\'orizzonte. Il buio pieno arriva a 18°.'], ['21', paint('#0f6fd8'), '🌆 Crepuscolo', 'Si vedono Luna, pianeti e stelle luminose.'], ['14', paint('#d6d33a', true), '☀️ Giorno', 'Niente stelle.'], ['🌙 23', paint('#05055e'), '🌙 Luna alta', 'È sopra l\'orizzonte: schiarisce il cielo, soprattutto se è piena.']],
                    tip: 'Per galassie e nebulose cerca le ore blu scuro senza 🌙.', typ: [['☀️ Giugno', 'circa 5 ore di buio'], ['❄️ Dicembre', 'fino a 11–12 ore']] })
                + item('nubi', SKY, '☁️', 'Nubi basse, medie, alte (%)', 'Quanta parte del cielo è coperta. Più la casella è chiara, più è coperto.', {
                    rows: [['0–10%', cloudPaint(5), '🟢 Sereno', 'Si fotografa tutto.'], ['10–30%', cloudPaint(20), '🟡 Accettabile', 'Qualche passaggio, meglio se sono solo alte.'], ['30–60%', cloudPaint(45), '🟠 Disturbano', 'Solo tra uno squarcio e l\'altro.'], ['oltre 60%', cloudPaint(85), '🔴 Coperto', 'Si vede poco o nulla.']],
                    extra: `<div class="grid gap-1.5 mt-2.5 text-center" style="grid-template-columns:repeat(auto-fit,minmax(5.8rem,1fr))">${[['☁️ Basse', 'sotto 3 km', 'bloccano tutto'], ['🌥️ Medie', '3–8 km', 'bloccano molto'], ['🌫️ Alte', 'oltre 8 km', 'veli sottili']].map(([a, b, c]) => `<div class="rounded-lg bg-slate-800 px-1 py-1.5"><div class="text-sm font-semibold text-slate-100">${a}</div><div class="text-sm text-slate-300">${b}</div><div class="text-xs text-slate-400">${c}</div></div>`).join('')}</div>`,
                    typ: [['☀️ Estate', 'spesso sereno'], ['🍂 Autunno', 'molto variabile'], ['❄️ Inverno', 'nebbie in pianura'], ['🌸 Primavera', 'instabile'], ['🏔️ Montagna', 'cumuli di pomeriggio, sera serena'], ['🏖️ Costa', 'nubi basse dal mare']] })
                + item('arcsec', AIR, '⭐', 'Arcsec (seeing)', 'Quanto l\'aria «sfoca» una stella, in secondi d\'arco. Più è basso, meglio è.', {
                    rows: [['sotto 1″', '', L.top, 'Dettagli finissimi su Luna e pianeti.'], ['1–1,5″', '', L.good, 'Alti ingrandimenti.'], ['1,5–2″', '', L.mid, 'Ingrandimenti medi.'], ['2–2,8″', '', L.poor, 'Pianeti sfocati, bene il grande campo.'], ['oltre 2,8″', '', L.bad, 'Lascia stare i pianeti.']], plain: true,
                    tip: 'Conta per Luna, pianeti e stelle doppie. Conta poco per le foto a grande campo.', typ: [['☀️ Estate', '1–2″'], ['❄️ Inverno', '2–4″'], ['🏔️ Montagna', '1–2″'], ['🌾 Pianura', '2–3″'], ['🏖️ Costa', 'buono con brezza regolare'], ['🇮🇹 Di solito', '1,5–3″']] })
                + item('indice', AIR, '🎯', 'Indice 1 e Indice 2', 'Il seeing in un voto da 1 a 5. L\'indice 1 guarda il vento in quota e al suolo; il 2 penalizza anche strati turbolenti e salti di temperatura.', {
                    rows: [['5', INDEX_PAINT[5], L.top, 'Seeing sotto 1″.'], ['4', INDEX_PAINT[4], L.good, 'Da 1 a 1,5″.'], ['3', INDEX_PAINT[3], L.mid, 'Da 1,5 a 2″.'], ['2', INDEX_PAINT[2], L.poor, 'Da 2 a 2,8″.'], ['1', INDEX_PAINT[1], L.bad, 'Oltre 2,8″.']],
                    tip: 'Se i due voti sono molto diversi, aspettati un\'immagine instabile.', typ: [['☀️ Estate', 'più spesso 3–5'], ['❄️ Notti ventose', '2–3']] })
                + item('getto', AIR, '🌬️', `Getto (${u})`, 'Il vento più forte tra 9 e 12 km di quota. Se è forte, l\'immagine trema.', {
                    rows: [[`sotto ${v(15)}`, jetPaint(10), L.top, 'Immagine ferma.'], [range(15, 25), jetPaint(20), L.good, 'Adatto ai pianeti.'], [range(25, 35), jetPaint(30), '🟠 Mediocre', 'Pianeti tremolanti.'], [`oltre ${v(35)}`, jetPaint(40), '🔴 Cattivo', 'Immagine che «bolle».']],
                    typ: [['☀️ Estate', `${range(10, 25)} ${u}`], ['🌸🍂 Mezze stagioni', `${range(20, 40)} ${u}`], ['❄️ Inverno', `${range(30, 60)} ${u}`], ['🧭 Dove', 'più forte al Nord in inverno']] })
                + item('strati', AIR, '🌀', `Strati cattivi: base, cima (${lu}), K/100&nbsp;m`, 'Il tratto d\'aria dove la temperatura cambia più in fretta con la quota: lì l\'aria si mescola e disturba. Se ce ne sono diversi vedi il più marcato.', {
                    rows: [['—', '', '🟢 Assente', 'La condizione migliore.'], ['sotto 0,65', gradPaint(0.6), L.good, 'K/100 m: variazione normale.'], ['0,65–0,85', gradPaint(0.7), L.mid, 'K/100 m: disturbo leggero.'], ['oltre 0,85', gradPaint(0.9), '🟠 Disturba', 'K/100 m: aria molto mescolata.']],
                    extra: `<div class="text-sm font-semibold text-slate-100 mt-3 mb-1.5">📏 Base e cima: il colore indica la quota</div><div class="grid gap-1 text-center text-sm font-bold" style="grid-template-columns:repeat(auto-fit,minmax(4.4rem,1fr))">${[[1000, `0–${km(2000)}`], [3000, `${km(2000)}–${km(4000)}`], [5000, `${km(4000)}–${km(7000)}`], [9000, `oltre ${km(7000)}`]].map(([m, x]) => `<span class="rounded-md py-1.5 leading-tight" style="${altPaint(m)}">${x}<br><span class="text-xs font-normal">${lu}</span></span>`).join('')}</div>`,
                    tip: `Uno strato basso (sotto ${km(2000)} ${lu}) pesa più di uno alto.`, typ: [['🌍 Aria normale', '0,65 K/100 m'], ['☀️ Estate', 'strati bassi dopo giornate calde'], ['❄️ Inverno', 'inversioni in valle: sali sopra'], ['📊 Quanto spesso', 'un valore c\'è quasi sempre']] })
                + item('temp', GROUND, '🌡️', 'Temperatura al suolo', 'A circa 2 metri. Serve per vestirsi e per far adattare il telescopio.', {
                    plain: true, tip: 'Meglio una notte stabile: se cala in fretta, l\'ottica impiega 20–60 minuti ad adattarsi.',
                    extra: `<div class="text-sm font-semibold text-slate-100 mt-3 mb-1.5">📅 Minime tipiche della notte</div><table class="w-full text-sm text-center"><thead><tr class="text-slate-300"><th></th><th class="font-semibold py-1">☀️ Estate</th><th class="font-semibold">❄️ Inverno</th></tr></thead><tbody>${[['🌾 Pianura', 18, 24, -3, 5], ['🏔️ Montagna', 6, 14, -12, 0], ['🏖️ Costa', 20, 26, 5, 12]].map(([n, a, b, c, d]) => `<tr class="border-t border-slate-700/60"><th class="text-left font-semibold text-slate-100 py-2">${n}</th><td class="text-slate-100 font-semibold">${t(a)} / ${t(b)}</td><td class="text-slate-100 font-semibold">${t(c)} / ${t(d)}</td></tr>`).join('')}</tbody></table><p class="text-sm text-slate-400 mt-1">Mezze stagioni in pianura: ${t(5)} / ${t(15)}.</p>` })
                + item('ur', GROUND, '💧', 'Umidità (UR, %)', 'Umidità dell\'aria al suolo. Se è alta arrivano foschia e condensa sulle lenti.', {
                    rows: [['sotto 60%', '', L.top, 'Ottica asciutta.'], ['60–70%', '', L.good, 'Nessun problema.'], ['70–85%', '', '🟡 Attenzione', 'Tieni pronta la fascia anticondensa.'], ['oltre 85%', paint('#b94a4a'), '🔴 Condensa probabile', 'La casella diventa rossa.']],
                    typ: [['☀️ Estate', '55–80%'], ['🍂❄️ Pianura', '75–95%'], ['🏔️ Montagna', '30–60%'], ['🏖️ Costa', '65–90%']] })
                + item('corpi', CLEAR, '🪐', 'Corpi celesti', 'Nove posti fissi, uno per corpo. La lettera compare quando è sopra l\'orizzonte.', { extra: planets, tip: 'La prima M è Mercurio, la seconda Marte. Per il profondo cielo cerca le ore senza L. La posizione di Plutone è approssimata.' })
                + item('trasp', CLEAR, '🔎', 'Trasparenza', 'Quanto è limpida l\'aria: contano aerosol, polvere e vapore. Voto da 1 a 5.', {
                    rows: [['5', INDEX_PAINT[5], L.top, 'Galassie deboli e Via Lattea.'], ['4', INDEX_PAINT[4], L.good, 'Profondo cielo.'], ['3', INDEX_PAINT[3], L.mid, 'Ammassi e nebulose luminose.'], ['2', INDEX_PAINT[2], L.poor, 'Solo Luna e pianeti.'], ['1', INDEX_PAINT[1], L.bad, 'Foschia o polvere.']],
                    typ: [['🏔️ Montagna', 'la migliore'], ['🌧️ Dopo la pioggia', 'molto buona'], ['🏜️ Polvere del Sahara', 'primavera ed estate, al Sud'], ['🌾 Estate afosa', 'scarsa'], ['❄️ Inverno sereno', 'ottima']] })
                + item('mag', CLEAR, '✨', 'Magnitudine limite', 'La stella più debole visibile a occhio nudo sopra la testa. Più è alto, meglio è. Dipende da Bortle, Luna, trasparenza e nuvole.', {
                    rows: [['oltre 6', '', L.top, 'Via Lattea ricca di dettagli.'], ['5–6', '', L.good, 'Via Lattea visibile.'], ['4–5', '', L.mid, 'Costellazioni complete.'], ['sotto 4', '', L.bad, 'Solo stelle luminose.']], plain: true,
                    tip: 'Il centro della Via Lattea si vede d\'estate.', typ: [['🏔️ Montagna', '6–7 senza Luna'], ['🌾 Campagna', '5,5–6'], ['🏘️ Periferia', '4–5'], ['🏙️ Città', '3–4']] })
                + item('vento', GROUND, '💨', `Vento e raffiche (${u})`, 'Al suolo. Fa vibrare cavalletto e telescopio.', {
                    rows: [[`sotto ${v(4)}`, '', L.top, 'Pose lunghe senza problemi.'], [range(4, 8), '', '🟡 Gestibile', 'Abbassa il cavalletto e riparati.'], [`oltre ${v(8)}`, '', '🔴 Difficile', 'Stelle mosse, attrezzatura a rischio.']], plain: true,
                    typ: [['🏔️ Crinali e passi', 'molto più ventosi'], ['🏞️ Valli', 'brezza debole di notte']] })
                + item('rug', GROUND, '💦', 'ΔT rugiada (°C)', 'Differenza tra temperatura e punto di rugiada. Vicino a zero, le superfici si bagnano.', {
                    rows: [['oltre 4°', '', '🟢 Tranquillo', 'Ottica asciutta.'], ['2–4°', paint('#c9b52a', true), '🟡 Possibile', 'Controlla la lente ogni tanto.'], ['sotto 2°', paint('#b94a4a'), '🔴 Condensa', 'Usa la fascia anticondensa.']],
                    typ: [['🍂 Autunno', 'il periodo peggiore'], ['🌊 Fiumi, laghi, mare', 'rischio più alto']] })
                + '<p class="text-xs text-slate-400 pt-1">ℹ️ Soglie e valori tipici sono indicativi (Italia e Mediterraneo). Seeing, indici, trasparenza, strati e magnitudine limite sono stime di SkyGuardian dai dati di Open-Meteo: non coincidono per forza con meteoblue, che usa modelli propri.</p>';
        }
        function tableShell() {
            const th = (label, extra) => `<th ${extra || ''} class="px-1.5 py-1 border-l border-slate-700 font-semibold">${label}</th>`;
            const group = (label, n) => th(label, `colspan="${n}"`);
            const two = label => th(label, 'rowspan="2"');
            const lu = U() && U().altU() === 'ft' ? 'kft' : 'km';
            return '<div class="flex items-center justify-between gap-2"><div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Tabella per astrofotografi · 3 giorni</div>'
                + (root.toggleSkyFullscreen ? '<button type="button" data-fs-target="sgAstroTable" title="Schermo intero" class="shrink-0 w-9 h-9 rounded-full border border-slate-600 text-slate-100">⛶</button>' : '') + '</div>'
                + '<div class="sg-astro-scroll sg-fs-grow overflow-auto rounded-lg" style="max-height:65vh"><table class="text-[11px] text-slate-100" style="border-collapse:separate;border-spacing:0">'
                + `<thead class="sticky top-0 z-10 bg-slate-900 text-slate-300 text-center"><tr><th rowspan="2" class="sticky left-0 bg-slate-900 px-1.5">Ora</th>${group('Nubi %', 3)}${two('Arc<br>sec')}${group('Indice', 2)}${two(`Getto<br>${windU()}`)}${group('Strati cattivi', 3)}${group('Suolo', 2)}${two('Corpi<br>celesti')}${two('Trasp.')}${two('Mag.<br>limite')}${two(`Vento<br>${windU()}`)}${two(`Raffiche<br>${windU()}`)}${two('ΔT<br>rug.')}</tr>`
                + `<tr>${th('Basse')}${th('Medie')}${th('Alte')}${th('1')}${th('2')}${th(`Base<br>${lu}`)}${th(`Cima<br>${lu}`)}${th('K/<br>100m')}${th('Temp.')}${th('UR')}</tr></thead><tbody></tbody></table></div>`
                + `<details data-cl-fold="legend" ${open.has('legend') ? 'open' : ''} class="sg-astro-legend"><summary class="cursor-pointer text-[15px] font-semibold text-slate-100 py-2">📖 Legenda: cosa significa ogni colonna</summary><div class="space-y-2 pt-1 max-w-2xl">${legend()}</div></details>`;
        }
        /** La tabella è un elemento che sopravvive ai ridisegni (così resta a schermo intero e non perde la posizione) */
        function mountTable() {
            const slot = doc.getElementById('sgClTableSlot');   // c'è solo subito dopo un ridisegno della pagina
            if (!slot && !(tableEl && tableEl.isConnected)) return;
            if (!Astro() || !state.astro || !state.astro.size) return;
            if (!tableEl) { tableEl = doc.createElement('div'); tableEl.id = 'sgAstroTable'; tableEl.className = 'bg-slate-900 rounded-2xl border border-slate-700 p-3 space-y-2'; }
            if (slot) slot.replaceWith(tableEl);
            const key = [state.at, state.tableStart, state.bortle, !!sky, windU(), U() ? U().tempU() + U().altU() : ''].join('|');
            if (tableEl.dataset.key !== key) {
                const area = () => tableEl.querySelector('.sg-astro-scroll');
                const old = area(), keep = old && tableEl.dataset.start === String(state.tableStart) ? [old.scrollTop, old.scrollLeft] : null;
                tableEl.innerHTML = tableShell();
                tableEl.querySelector('tbody').innerHTML = tableRows();
                tableEl.dataset.key = key;
                tableEl.dataset.start = String(state.tableStart);
                const a = area(), t = now(), row = [...a.querySelectorAll('[data-cl-t]')].find(r => t < +r.dataset.clT + HOUR);
                if (keep) { a.scrollTop = keep[0]; a.scrollLeft = keep[1]; } else if (row) a.scrollTop = Math.max(0, row.offsetTop - a.querySelector('thead').offsetHeight - 24);
            }
            markRow();
        }
        function markRow() {
            if (!tableEl) return;
            const h = nightHours(state.parsed.hours, state.date, state.parsed.offset)[selected];
            tableEl.querySelectorAll('[data-cl-t]').forEach(r => { r.style.boxShadow = ''; r.style.outline = h && +r.dataset.clT === h.t ? '2px solid #22d3ee' : ''; r.style.outlineOffset = '-2px'; });
        }
        /** Primo giorno della tabella: oggi se la notte scelta è quella di stanotte, altrimenti il giorno scelto */
        const tableStartFor = date => (date === nightDate(now(), state.parsed.offset) ? dayStart(now()) : Date.parse(date + 'T00:00:00Z') - state.parsed.offset);

        function gearCard(hours) {
            const night = hours.filter(h => h.score !== null);
            if (!night.length) return '';
            const values = f => night.map(f).filter(v => v !== null && v !== undefined);
            const feels = values(h => { const o = state.astro && state.astro.get(h.t); return o && o.feels !== null ? o.feels : h.temp; });
            const gust = Math.max(0, ...values(h => { const o = state.astro && state.astro.get(h.t); return o ? o.gust : null; }));
            const spread = Math.min(99, ...values(h => (h.temp === null || h.dew === null ? null : h.temp - h.dew)));
            const rain = values(h => h.rain).some(v => v > 0.1), cold = feels.length ? Math.min(...feels) : null;
            const tips = [];
            if (cold !== null) tips.push(cold < 0 ? '🥶 Sotto zero: piumino, berretto, guanti e batterie di scorta al caldo.' : cold < 8 ? '🧥 Freddo: strati caldi, berretto e guanti; stando fermi si sente di più.' : cold < 15 ? '🧥 Fresco: pile e antivento.' : '👕 Mite: basta una felpa per le ore tarde.');
            if (spread < 2) tips.push('💧 Condensa molto probabile sulle lenti: fascia anticondensa o paraluce, panno in microfibra.');
            else if (spread < 4) tips.push('💧 Possibile condensa: tieni coperte le lenti quando non le usi.');
            if (gust >= 35) tips.push('💨 Raffiche forti: cavalletto zavorrato; con un telescopio meglio un posto riparato.');
            else if (gust >= 20) tips.push('💨 Un po\' di vento: pose brevi e cavalletto basso.');
            if (rain) tips.push('🌧️ Pioggia possibile nella notte: porta di che coprire l\'attrezzatura.');
            tips.push('🔦 Torcia a luce rossa e acqua.');
            return card(title('Comfort e attrezzatura') + (cold === null ? '' : `<p class="text-sm text-slate-200">Percepita minima <b>${temp(cold)}</b>${gust ? ` · raffiche fino a ${wind(gust)} ${windU()}` : ''}</p>`)
                + `<ul class="text-[12px] text-slate-300 space-y-1">${tips.map(t => `<li>${t}</li>`).join('')}</ul>`);
        }
        function visibleCard(h, x) {
            const T = root.SkyTonight;
            if (!sky || !T || !T.visibleAt) return '';
            const head = title(`Cosa vedere alle ${hhmm(h.t)}`);
            if (x.sunAlt > -6) return card(head + '<p class="text-[12px] text-slate-400">C\'è ancora troppa luce: scegli un\'ora più tarda.</p>');
            if (h.total !== null && h.total >= 85) return card(head + '<p class="text-[12px] text-slate-400">Cielo quasi tutto coperto: poco da vedere.</p>');
            const list = T.visibleAt(x.mid, state.lat, state.lon, sky, SunCalc, x.o && x.lm !== null ? x.lm : 6);
            return card(head + (list.length ? list.map(o => `<div class="flex items-center gap-2"><span>${o.icon}</span><div class="flex-1 min-w-0"><div class="text-sm text-slate-100">${esc(o.name)}</div><div class="text-[11px] text-slate-400">${o.dir} · ${Math.round(o.alt)}° di altezza · ${o.how}</div></div></div>`).join('') : '<p class="text-[12px] text-slate-400">Niente di luminoso abbastanza alto.</p>')
                + (h.total !== null && h.total > 40 ? small(`Nuvole al ${Math.round(h.total)}%: guarda negli squarci.`) : ''));
        }
        function colorCard() {
            const A = Astro();
            if (!A) return '';
            const e = events(), hourAt = t => (t ? state.parsed.hours.find(h => t >= h.t && t < h.t + HOUR) : null);
            const word = v => (v === null ? '—' : `${v >= 65 ? 'alta' : v >= 35 ? 'media' : 'bassa'} (${v}%)`);
            const dawn = hourAt(e.sunrise);
            let sea = '—';
            if (dawn) {
                // si guarda anche un po' sotto il terreno del modello: le nuvole in valle
                const p = position(layers(dawn, Math.max(0, state.parsed.elevation - 800), false), state.altitude);
                sea = p.key === 'sea' ? `probabile, sommità circa ${alt(p.layer.top)}` : p.key === 'inside' ? 'sei nella nebbia: sali più in alto' : 'poco probabile';
            }
            return card(title('Tramonto, alba e mare di nuvole') + rows([[`🌇 Tramonto colorato · ${clock(e.sunset)}`, word(A.colorSky(hourAt(e.sunset)))], [`🌅 Alba colorata · ${clock(e.sunrise)}`, word(A.colorSky(dawn))], [`☁️ Mare di nuvole all'alba`, sea]])
                + small('Stima: i colori nascono da nubi alte o medie con l\'orizzonte libero in basso. Il mare di nuvole dipende dalla quota considerata.'));
        }
        function compareCard() {
            if (!opts.places) return '';
            const res = state.compare;
            const body = state.snapshot ? '<p class="text-[12px] text-slate-400">Non disponibile durante la consultazione di uno snapshot (serve la rete).</p>'
                : res === 'busy' ? '<p class="text-[12px] text-slate-400">Scarico le previsioni delle località…</p>'
                    : (res ? res.map((r, i) => `<div class="flex items-center gap-2 text-[12px]"><span class="w-4 text-slate-500">${i + 1}</span><span class="flex-1 min-w-0 truncate text-slate-100">${esc(r.name)}</span><span class="text-slate-400">${r.top === null ? '' : r.from ? `${hhmm(r.from)}–${hhmm(r.to)}` : ''}</span><b class="w-12 text-right ${r.top === null ? 'text-slate-500' : verdict(r.top)[1]}">${r.top === null ? 'n.d.' : r.top + '/10'}</b></div>`).join('') : '')
                        + button('data-cl-compare', res ? '🔄 Ricalcola' : '📍 Confronta le località salvate')
                        + small('Voto della notte scelta per le tue «Località predefinite», dalla migliore.');
            return fold('compare', 'Confronto tra località', body);
        }
        function agreeCard(h) {
            const agree = agreement(h.models);
            return agree ? card(title('Accordo tra i modelli') + `<p class="text-sm text-slate-200">Affidabilità <b>${agree.label}</b> (differenza ${Math.round(agree.spread)} punti)</p>`
                + h.models.map(m => `<div class="flex items-center gap-2 text-[12px] text-slate-300"><span class="w-14">${m.name}</span><span class="flex-1 h-2 rounded bg-slate-700 overflow-hidden"><span class="block h-2 bg-slate-200" style="width:${m.total}%"></span></span><span class="w-10 text-right">${Math.round(m.total)}%</span></div>`).join('')) : '';
        }

        const moreHtml = hours => { const h = hours[selected], x = info(h); return weatherCard(h, x) + whyCard(h, x) + astroCard(h, x) + visibleCard(h, x) + gearCard(hours) + agreeCard(h); };

        /** Aggiorna tutto quello che dipende dall'ora scelta, senza ricreare il cursore */
        function refresh() {
            const hours = rated(), h = hours[selected], s = skyText(h);
            doc.getElementById('sgClBands').innerHTML = bandsSvg(hours, selected, state.parsed.offset, marks());
            doc.getElementById('sgClTitle').textContent = `Il cielo alle ${hhmm(h.t)}`;
            doc.getElementById('sgClSvg').innerHTML = s.svg;
            doc.getElementById('sgClText').innerHTML = s.text;
            const slider = doc.getElementById('sgClSlider');
            if (+slider.value !== selected) slider.value = selected;
            const more = doc.getElementById('sgClMore');
            more.innerHTML = moreHtml(hours);
            markRow();
        }
        function render() {
            // la tabella sopravvive al ridisegno: si stacca e si rimette al suo posto
            if (tableEl && tableEl.parentElement) tableEl.remove();
            const hours = rated();
            if (!hours.length) { message('Nessuna previsione per la data scelta (disponibili da ieri a 6 giorni avanti).'); return; }
            state.count = hours.length;
            selected = Math.max(0, Math.min(selected, hours.length - 1));
            const h = hours[selected], s = skyText(h);
            const nowBtn = button('data-cl-now', '🕘 Adesso');
            box.innerHTML = `<div class="space-y-3">${headCard(hours)}${weekCard()}${sunMoonCard()}`
                + card(`<div class="flex items-center justify-between gap-2">${title('Nuvole ora per ora · dalle 12 alle 12')}${nowBtn}</div><div id="sgClBands">${bandsSvg(hours, selected, state.parsed.offset, marks())}</div>`
                    + small('Più chiaro = più coperto. Giallo: c\'è ancora luce. Linea rossa: adesso. Tocca un\'ora.'))
                + card(`<div class="flex items-center justify-between gap-2"><div id="sgClTitle" class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Il cielo alle ${hhmm(h.t)}</div>${nowBtn}</div>`
                    + `<div id="sgClSvg" class="rounded-xl overflow-hidden">${s.svg}</div>`
                    + `<input type="range" id="sgClSlider" min="0" max="${hours.length - 1}" value="${selected}" class="w-full" aria-label="Scorri le ore">`
                    + `<p id="sgClNote" class="text-[12px] text-amber-300"></p>`
                    + `<div id="sgClText" class="space-y-2">${s.text}</div>`
                    + (opts.openMap ? button('data-cl-map', '✨ Apri nella mappa stellare a quest\'ora') : ''))
                + `<div id="sgClMore" class="space-y-3">${moreHtml(hours)}</div>` + '<div id="sgClTableSlot"></div>'
                + colorCard() + `<div id="sgClCompare">${compareCard()}</div>`
                + small(`${state.stale ? '⚠️ Dati salvati il ' : 'Aggiornato il '}${new Date(state.at).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · Open-Meteo`) + '</div>';
            mountTable();
        }
        function goNow() {
            const t = now(), date = nightDate(t, state.parsed.offset);
            const i = nightHours(state.parsed.hours, date, state.parsed.offset).findIndex(h => t >= h.t && t < h.t + HOUR);
            if (i < 0) { doc.getElementById('sgClNote').textContent = 'L\'ora attuale non è in questi dati: aggiorna le previsioni.'; return; }
            const same = date === state.date;
            state.date = date; selected = i; state.tableStart = tableStartFor(date);
            if (tableEl) tableEl.dataset.start = '';   // si riporta sull'ora attuale
            if (tableEl) tableEl.dataset.key = '';
            if (same) { doc.getElementById('sgClNote').textContent = ''; refresh(); } else render();
        }
        async function compare() {
            const mine = state, date = state.date;
            mine.compare = 'busy';
            doc.getElementById('sgClCompare').innerHTML = compareCard();
            const list = await Promise.all(opts.places().map(async p => {
                try {
                    const parsed = parse(await opts.fetchJson(url(p.lat, p.lon, false)));
                    const b = best(rate(nightHours(parsed.hours, date, parsed.offset), p.lat, p.lon));
                    return { name: p.name, top: b ? b.top : null, from: b && b.top >= 2 ? b.from : null, to: b ? b.to : null };
                } catch (e) { return { name: p.name, top: null }; }
            }));
            if (state !== mine) return;
            mine.compare = list.sort((a, b) => (b.top === null ? -1 : b.top) - (a.top === null ? -1 : a.top));
            doc.getElementById('sgClCompare').innerHTML = compareCard();
        }
        box.addEventListener('click', e => {
            const every = e.target.closest('[data-leg-all]');
            if (every) { const l = [...tableEl.querySelectorAll('[data-cl-fold^="leg-"]')], on = l.some(d => !d.open); l.forEach(d => { d.open = on; }); every.innerHTML = on ? 'Chiudi<br>tutte' : 'Apri<br>tutte'; return; }
            if (!state) return;
            if (e.target.closest('[data-cl-now]')) { goNow(); return; }
            if (e.target.closest('[data-cl-map]')) { opts.openMap(nightHours(state.parsed.hours, state.date, state.parsed.offset)[selected].t); return; }
            if (e.target.closest('[data-cl-compare]')) { compare(); return; }
            const d = e.target.closest('[data-cl-date]');
            if (d) {
                state.date = d.dataset.clDate; state.compare = null; state.tableStart = tableStartFor(state.date);
                const i = nightHours(state.parsed.hours, state.date, state.parsed.offset).findIndex(h => new Date(h.t + state.parsed.offset).getUTCHours() === 22);
                selected = Math.max(0, i);
                render();
                return;
            }
            const r = e.target.closest('[data-cl-hour]');
            if (r) { selected = +r.dataset.clHour; refresh(); return; }
            const full = e.target.closest('[data-fs-target]');
            if (full) { root.toggleSkyFullscreen(full.dataset.fsTarget); return; }
            // riga della tabella: la pagina si porta su quell'ora (la tabella resta dov'è)
            const row = e.target.closest('[data-cl-t]');
            if (row) {
                const t = +row.dataset.clT, date = nightDate(t, state.parsed.offset), i = nightHours(state.parsed.hours, date, state.parsed.offset).findIndex(h => h.t === t);
                if (i < 0) return;
                const same = date === state.date;
                state.date = date; selected = i;
                if (same) refresh(); else { state.compare = null; const a = tableEl.querySelector('.sg-astro-scroll'), pos = [a.scrollTop, a.scrollLeft]; render(); a.scrollTop = pos[0]; a.scrollLeft = pos[1]; }
            }
        });
        // «input» aggiorna il disegno senza ricreare il cursore mentre lo si trascina
        box.addEventListener('input', e => {
            if (e.target.id !== 'sgClSlider') return;
            selected = +e.target.value;
            doc.getElementById('sgClNote').textContent = '';
            refresh();
        });
        box.addEventListener('toggle', e => {
            const key = e.target.dataset && e.target.dataset.clFold;
            if (key) { if (e.target.open) open.add(key); else open.delete(key); }
        }, true);

        const readCache = (lat, lon) => {
            try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); return c && Math.abs(c.lat - lat) < 0.05 && Math.abs(c.lon - lon) < 0.05 ? c : null; } catch (e) { return null; }
        };
        function show(saved, stale, date, snapshot) {
            state = { lat: saved.lat, lon: saved.lon, date, at: saved.at, stale, snapshot, saved, parsed: parse(saved.data, saved.models), compare: null,
                astro: root.SkyAstro ? root.SkyAstro.parse(saved.astro, saved.air) : null, bortle: (opts.bortle && opts.bortle()) || 4 };
            const mine = opts.altitude ? opts.altitude() : null;
            state.altitude = typeof mine === 'number' && isFinite(mine) ? mine : state.parsed.elevation;
            // nelle ore piccole «oggi» è la notte ancora in corso, non quella della prossima sera
            const t = now();
            if (date === new Date(t + state.parsed.offset).toISOString().slice(0, 10) && nightDate(t, state.parsed.offset) !== date && sunAltOf(t) < -6) date = state.date = nightDate(t, state.parsed.offset);
            // ora iniziale: quella attuale se è nella notte scelta, altrimenti le 22
            const hours = nightHours(state.parsed.hours, date, state.parsed.offset);
            let i = hours.findIndex(h => t >= h.t && t < h.t + HOUR);
            if (i < 0) i = hours.findIndex(h => new Date(h.t + state.parsed.offset).getUTCHours() === 22);
            selected = Math.max(0, i);
            state.tableStart = tableStartFor(date);
            render();
            // il catalogo del cielo (per «Cosa vedere») si carica dopo, senza far aspettare le nuvole
            if (!sky && opts.loadSkyData) opts.loadSkyData().then(data => { sky = data; if (state && doc.getElementById('sgClMore')) { refresh(); mountTable(); } }).catch(() => {});
        }
        /** snap: dati salvati nello snapshot (nessun download) */
        async function update(lat, lon, date, snap) {
            const mine = ++request;
            if (snap) { if (snap.data) show(snap, true, date, true); else message('Le nuvole non erano state caricate quando è stato creato lo snapshot.'); return; }
            message('Scarico le previsioni delle nuvole…');
            try {
                const soft = u => opts.fetchJson(u).catch(() => null);
                const models = soft(modelsUrl(lat, lon));
                // dati in quota e aerosol per l'astrofotografia: se mancano, le nuvole si vedono lo stesso
                const astro = root.SkyAstro ? soft(root.SkyAstro.url(lat, lon)) : null, air = root.SkyAstro ? soft(root.SkyAstro.airUrl(lat, lon)) : null;
                // se i livelli di quota non sono disponibili restano le tre fasce
                const data = await opts.fetchJson(url(lat, lon)).catch(() => opts.fetchJson(url(lat, lon, false)));
                const saved = { lat, lon, at: Date.now(), data, models: await models, astro: await astro, air: await air };
                if (mine !== request) return;
                show(saved, false, date);
                try { localStorage.setItem(CACHE, JSON.stringify(saved)); } catch (e) { /* memoria piena: resta solo a schermo */ }
            } catch (e) {
                if (mine !== request) return;
                const old = readCache(lat, lon);
                if (old) show(old, true, date);
                else message('Previsioni non disponibili: controlla la rete e riprova.');
            }
        }
        return { update, getState: () => (state ? state.saved : null), render: () => { if (state) render(); } };
    }
    // magnitudine limite senza Luna per classe di Bortle (come nella Mappa Stellare)
    const BORTLE_LM = [null, 7.8, 7.3, 6.8, 6.3, 5.8, 5.3, 4.8, 4.3, 3.8];

    return { CACHE, LEVELS, url, modelsUrl, parse, layers, cumulusBase, position, score, scoreParts, nightDate, nightHours, best, agreement, verdict, sectionSvg, bandsSvg, mount };
});
