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
     * Voto 0–10 di un'ora notturna. moon = { alt (gradi), illum (0–1) }. null se c'è ancora luce.
     * Le velature alte pesano meno delle nubi basse e medie; l'inquinamento luminoso non è considerato.
     */
    function score(hour, sunAlt, moon) {
        if (sunAlt > -12 || hour.total === null) return null;
        const c = v => (v || 0) / 100;
        const free = (1 - c(hour.low)) * (1 - c(hour.mid)) * (1 - 0.6 * c(hour.high));
        let s = 10 * free;
        if (moon && moon.alt > 0) s -= 3.5 * moon.illum * Math.min(1, moon.alt / 30);
        if ((hour.rh || 0) > 85) s -= 1;
        if (hour.vis !== null && hour.vis < 10000) s -= 1.5;
        if ((hour.rain || 0) > 0.1) s = 0;
        if (sunAlt > -18) s -= 0.5;
        return Math.max(0, Math.min(10, Math.round(s)));
    }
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
    function bandsSvg(rated, selected, offset) {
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
        return out + '</svg>';
    }

    // =====================================================================
    // INTERFACCIA
    // =====================================================================
    // opts: { box, SunCalc, fetchJson(url) → Promise, altitude() → m s.l.m. o null }
    function mount(opts) {
        const box = opts.box, doc = document, SunCalc = opts.SunCalc;
        let state = null, selected = 0, request = 0;

        const U = () => root.SkyUnits;
        const alt = m => (U() ? `${Math.round(U().alt(m) / 10) * 10} ${U().altU()}` : `${Math.round(m / 10) * 10} m`);
        const hhmm = t => { const d = new Date(t + state.parsed.offset); return `${String(d.getUTCHours()).padStart(2, '0')}:00`; };
        const sunAltOf = t => SunCalc.getPosition(new Date(t), state.lat, state.lon).altitude * 180 / Math.PI;
        const moonOf = t => ({ alt: SunCalc.getMoonPosition(new Date(t), state.lat, state.lon).altitude * 180 / Math.PI, illum: SunCalc.getMoonIllumination(new Date(t)).fraction });
        const message = text => { box.innerHTML = `<p class="text-sm text-slate-400">${text}</p>`; };
        const card = body => `<div class="bg-slate-900 rounded-2xl border border-slate-700 p-4 space-y-2">${body}</div>`;
        const title = t => `<div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">${t}</div>`;

        function rated() {
            const hours = nightHours(state.parsed.hours, state.date, state.parsed.offset);
            return hours.map(h => ({ ...h, score: score(h, sunAltOf(h.t + HOUR / 2), moonOf(h.t + HOUR / 2)) }));
        }
        function hourDetail(h) {
            const ground = state.parsed.elevation, altitude = state.altitude, mid = h.t + HOUR / 2;
            const sunAlt = sunAltOf(mid), list = layers(h, ground, sunAlt > 0), p = position(list, altitude), base = cumulusBase(h, ground);
            const where = {
                inside: `☁️ Sei <b>dentro</b> le nuvole (${p.layer && p.layer.name.toLowerCase()}): per uscirne sali sopra ${p.escape ? alt(p.escape) : ''}.`,
                sea: `🌅 Sei <b>sopra</b> le nuvole: possibile mare di nuvole, sommità a circa ${p.layer ? alt(p.layer.top) : ''}.`,
                between: `Sei <b>tra due strati</b>: sopra di te ${p.layer && p.layer.name.toLowerCase()}.`,
                under: `Sei <b>sotto</b> le nuvole: lo strato più esteso e vicino (oltre il 50%) parte da circa ${p.layer ? alt(p.layer.base) : ''}.`,
                clear: '✨ Nessuno strato che copra più di metà cielo.',
            }[p.key];
            const agree = agreement(h.models);
            return card(title(`Il cielo alle ${hhmm(h.t)}`)
                + `<div class="rounded-xl overflow-hidden">${sectionSvg(list, { ground, altitude, sunAlt, moon: moonOf(mid) })}</div>`
                + `<input type="range" id="sgClSlider" min="0" max="${state.count - 1}" value="${selected}" class="w-full" aria-label="Scorri le ore">`
                + `<p class="text-sm text-slate-200">${where}</p>`
                + (list.length ? '<ul class="text-[12px] text-slate-300 space-y-0.5">' + list.slice().reverse().map(l => `<li>• <b>${l.name}</b> · ${Math.round(l.cover)}% · circa ${alt(l.base)} – ${alt(l.top)}</li>`).join('') + '</ul>' : '<p class="text-[12px] text-slate-400">Cielo sereno.</p>')
                + `<p class="text-[11px] text-slate-400">Quota considerata: ${alt(altitude)}${base === null ? '' : ` · base stimata dei cumuli ${alt(base)}`}. Tipo, base e spessore delle nuvole sono stime dai dati del modello.</p>`)
                + (agree ? card(title('Accordo tra i modelli') + `<p class="text-sm text-slate-200">Affidabilità <b>${agree.label}</b> (differenza ${Math.round(agree.spread)} punti)</p>`
                    + h.models.map(m => `<div class="flex items-center gap-2 text-[12px] text-slate-300"><span class="w-14">${m.name}</span><span class="flex-1 h-2 rounded bg-slate-700 overflow-hidden"><span class="block h-2 bg-slate-200" style="width:${m.total}%"></span></span><span class="w-10 text-right">${Math.round(m.total)}%</span></div>`).join('')) : '');
        }
        function render() {
            const hours = rated();
            if (!hours.length) { message('Nessuna previsione per la data scelta (disponibili da ieri a 6 giorni avanti).'); return; }
            state.count = hours.length;
            selected = Math.max(0, Math.min(selected, hours.length - 1));
            const b = best(hours);
            const head = b ? card(title('Stasera si vede?')
                + `<div class="flex items-baseline gap-3"><span class="text-4xl font-bold text-white">${b.top}<span class="text-lg text-slate-400">/10</span></span><span class="text-lg font-bold ${verdict(b.top)[1]}">${verdict(b.top)[0]}</span></div>`
                + `<p class="text-sm text-slate-300">${b.from && b.top >= 2 ? `Ore migliori: <b class="text-white">${hhmm(b.from)} – ${hhmm(b.to)}</b>` : 'Nessuna finestra utile questa notte.'}</p>`
                + `<p class="text-[11px] text-slate-500">Da nuvole, Luna, umidità e visibilità; l'inquinamento luminoso non è considerato.</p>`)
                : card('<p class="text-sm text-slate-300">In questa data e località non fa buio abbastanza.</p>');
            box.innerHTML = `<div class="space-y-3">${head}`
                + card(title('Nuvole ora per ora · dalle 12 alle 12') + `<div id="sgClBands">${bandsSvg(hours, selected, state.parsed.offset)}</div><p class="text-[11px] text-slate-500">Più chiaro = più coperto. Giallo: c'è ancora luce. Tocca un'ora.</p>`)
                + `<div id="sgClDetail" class="space-y-3">${hourDetail(hours[selected])}</div>`
                + `<p class="text-[11px] text-slate-500">${state.stale ? '⚠️ Dati salvati il ' : 'Aggiornato il '}${new Date(state.at).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · Open-Meteo</p></div>`;
        }
        function select(i) {
            selected = i;
            const hours = rated();
            doc.getElementById('sgClBands').innerHTML = bandsSvg(hours, i, state.parsed.offset);
            const slider = doc.getElementById('sgClSlider'), focused = doc.activeElement === slider;
            doc.getElementById('sgClDetail').innerHTML = hourDetail(hours[i]);
            if (focused) doc.getElementById('sgClSlider').focus();
        }
        box.addEventListener('click', e => { const r = e.target.closest('[data-cl-hour]'); if (r) select(+r.dataset.clHour); });
        // «input» aggiorna il disegno senza ricreare il cursore mentre lo si trascina
        box.addEventListener('input', e => {
            if (e.target.id !== 'sgClSlider') return;
            const slider = e.target;
            selected = +slider.value;
            const hours = rated(), tmp = doc.createElement('div');
            tmp.innerHTML = hourDetail(hours[selected]);
            const detail = doc.getElementById('sgClDetail');
            const fresh = tmp.querySelector('#sgClSlider').parentElement, old = slider.parentElement;
            Array.from(old.children).forEach((el, i) => { if (el !== slider) el.replaceWith(fresh.children[i].cloneNode(true)); });
            while (detail.children.length > 1) detail.lastElementChild.remove();
            if (tmp.children[1]) detail.appendChild(tmp.children[1]);
            doc.getElementById('sgClBands').innerHTML = bandsSvg(hours, selected, state.parsed.offset);
        });

        const readCache = (lat, lon) => {
            try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); return c && Math.abs(c.lat - lat) < 0.05 && Math.abs(c.lon - lon) < 0.05 ? c : null; } catch (e) { return null; }
        };
        function show(saved, stale, date) {
            state = { lat: saved.lat, lon: saved.lon, date, at: saved.at, stale, saved, parsed: parse(saved.data, saved.models) };
            const mine = opts.altitude ? opts.altitude() : null;
            state.altitude = typeof mine === 'number' && isFinite(mine) ? mine : state.parsed.elevation;
            // ora iniziale: quella attuale se è nella notte scelta, altrimenti le 22
            const hours = nightHours(state.parsed.hours, date, state.parsed.offset), now = Date.now();
            let i = hours.findIndex(h => now >= h.t && now < h.t + HOUR);
            if (i < 0) i = hours.findIndex(h => new Date(h.t + state.parsed.offset).getUTCHours() === 22);
            selected = Math.max(0, i);
            render();
        }
        /** snap: dati salvati nello snapshot (nessun download) */
        async function update(lat, lon, date, snap) {
            const mine = ++request;
            if (snap) { if (snap.data) show(snap, true, date); else message('Le nuvole non erano state caricate quando è stato creato lo snapshot.'); return; }
            message('Scarico le previsioni delle nuvole…');
            try {
                const models = opts.fetchJson(modelsUrl(lat, lon)).catch(() => null);
                // se i livelli di quota non sono disponibili restano le tre fasce
                const data = await opts.fetchJson(url(lat, lon)).catch(() => opts.fetchJson(url(lat, lon, false)));
                const saved = { lat, lon, at: Date.now(), data, models: await models };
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

    return { CACHE, LEVELS, url, modelsUrl, parse, layers, cumulusBase, position, score, nightHours, best, agreement, verdict, sectionSvg, bandsSvg, mount };
});
