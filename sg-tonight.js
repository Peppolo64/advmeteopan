/*
 * SkyGuardian — «Cosa guardare»: pianeti, Via Lattea, costellazioni e oggetti profondi della notte scelta,
 * eventi in arrivo (sciami, eclissi, congiunzioni, passaggi visibili della ISS) con le nuvole previste,
 * seeing e trasparenza (7Timer). Posizioni calcolate sul dispositivo: funziona anche senza rete.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyTonight = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const HOUR = 3600000, DAY = 86400000, DEG = Math.PI / 180, CACHE = 'sg-tonight-v1';
    const PLANET_NAMES = { mer: 'Mercurio', ven: 'Venere', mar: 'Marte', jup: 'Giove', sat: 'Saturno', ura: 'Urano', nep: 'Nettuno' };
    // sciami principali: [nome, mese, giorno del massimo, meteore/ora teoriche, AR e Dec del radiante]
    const SHOWERS = [['Quadrantidi', 1, 3, 110, 230, 49], ['Liridi', 4, 22, 18, 271, 34], ['Eta Aquaridi', 5, 6, 50, 338, -1],
        ['Delta Aquaridi', 7, 30, 25, 340, -16], ['Perseidi', 8, 12, 100, 48, 58], ['Orionidi', 10, 21, 20, 95, 16],
        ['Leonidi', 11, 17, 15, 152, 22], ['Geminidi', 12, 14, 150, 112, 33], ['Ursidi', 12, 22, 10, 217, 76]];
    // eclissi visibili dall'Italia fino al 2028
    const ECLIPSES = [['2027-02-20', 'Eclissi di Luna di penombra (poco evidente)'], ['2027-08-02', 'Eclissi di Sole: parziale in Italia, totale a Lampedusa. Mai guardare il Sole senza filtri'],
        ['2028-01-12', 'Eclissi parziale di Luna'], ['2028-07-06', 'Eclissi parziale di Luna'], ['2028-12-31', 'Eclissi totale di Luna']];
    const SEEING = ['', 'ottimo', 'ottimo', 'buono', 'buono', 'discreto', 'discreto', 'scarso', 'pessimo'];

    /** Angolo (gradi) tra due direzioni {alt, az} */
    function separation(a, b) {
        const c = Math.sin(a.alt * DEG) * Math.sin(b.alt * DEG) + Math.cos(a.alt * DEG) * Math.cos(b.alt * DEG) * Math.cos((a.az - b.az) * DEG);
        return Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
    }
    /** Satellite illuminato: fuori dal cilindro d'ombra della Terra. pos in km (ECI), sun = versore verso il Sole */
    function sunlit(pos, sun) {
        const d = pos.x * sun[0] + pos.y * sun[1] + pos.z * sun[2];
        if (d > 0) return true;
        return Math.hypot(pos.x - d * sun[0], pos.y - d * sun[1], pos.z - d * sun[2]) > 6378;
    }
    /** Versore geocentrico equatoriale del Sole (formule approssimate) */
    function sunVector(ms) {
        const d = ms / DAY + 2440587.5 - 2451545, g = (357.529 + 0.98560028 * d) * DEG;
        const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG, e = 23.439 * DEG;
        return [Math.cos(l), Math.cos(e) * Math.sin(l), Math.sin(e) * Math.sin(l)];
    }
    /** Sciami con il massimo nei prossimi «days» giorni */
    function showers(from, days) {
        const out = [], year = new Date(from).getUTCFullYear();
        [year, year + 1].forEach(y => SHOWERS.forEach(([name, m, d, rate, ra, dec]) => {
            const t = Date.UTC(y, m - 1, d, 22);
            if (t >= from - DAY && t <= from + days * DAY) out.push({ t, name, rate, ra, dec });
        }));
        return out.sort((a, b) => a.t - b.t);
    }
    const eclipses = (from, days) => ECLIPSES.map(([d, name]) => ({ t: Date.parse(d + 'T20:00:00Z'), name })).filter(e => e.t >= from - DAY && e.t <= from + days * DAY);
    /** Campioni di una notte: dalle 12 alle 12 (ora locale del dispositivo), ogni 30 minuti */
    function nightTimes(dateStr) {
        const start = new Date(dateStr + 'T12:00:00').getTime();
        return Array.from({ length: 49 }, (_, i) => start + i * HOUR / 2);
    }
    /** Momento di massima altezza tra quelli ammessi */
    function bestMoment(times, altAz) {
        let out = null;
        times.forEach(t => { const p = altAz(t); if (!out || p.alt > out.alt) out = { t, alt: p.alt, az: p.az }; });
        return out;
    }

    /** Cosa c'è di bello in quel momento: Luna, pianeti e oggetti profondi alti, fino alla magnitudine limite */
    function visibleAt(t, lat, lon, data, SunCalc, limit) {
        const E = root.SkyEphemeris.astro, A = root.SkyStarMap.astro, out = [];
        const add = (icon, name, pos, how, min) => { if (pos.alt >= (min || 20)) out.push({ icon, name, alt: pos.alt, dir: E.cardinal(pos.az), how }); };
        const moon = E.moonAltAz(SunCalc, t, lat, lon);
        add('🌙', 'Luna', moon, `illuminata al ${Math.round(SunCalc.getMoonIllumination(new Date(t)).fraction * 100)}%`, 5);
        data.planets.filter(p => p.id !== 'ter' && p.id !== 'nep').forEach(p => {
            const g = A.planetGeo(data.planets, p.id, t);
            if (g.mag <= limit + 1.5) add('🪐', PLANET_NAMES[p.id], E.equToHor(g.ra, g.dec, t, lat, lon), g.mag <= limit ? 'a occhio nudo' : 'con il binocolo', 10);
        });
        data.messier.filter(m => m.mag <= limit + 1.5).sort((a, b) => a.mag - b.mag)
            .map(m => ({ m, pos: E.equToHor(m.ra, m.dec, t, lat, lon) })).filter(x => x.pos.alt >= 25).slice(0, 5)
            .forEach(x => add('🔭', x.m.it ? `${x.m.id} · ${x.m.it}` : x.m.id, x.pos, x.m.mag <= limit - 1.5 ? 'si intravede a occhio nudo' : 'con il binocolo', 25));
        return out;
    }

    // opts: { box, SunCalc, loadSkyData(), loadTle(), fetchJson(url) }
    function mount(opts) {
        const box = opts.box, SunCalc = opts.SunCalc;
        const E = root.SkyEphemeris.astro, A = root.SkyStarMap.astro, C = root.SkyClouds;
        let request = 0, state = null, last = null;

        const hm = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
        const day = t => new Date(t).toLocaleDateString('it-IT', Object.assign({ weekday: 'short', day: 'numeric', month: 'short' }, new Date(t).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }));
        const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const dir = az => E.cardinal(az);
        const card = (t, body) => `<div class="bg-slate-900 rounded-2xl border border-slate-700 p-4 space-y-2"><div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">${t}</div>${body}</div>`;
        const none = text => `<p class="text-[12px] text-slate-400">${text}</p>`;

        function compute(lat, lon, date, data) {
            const sunAlt = t => E.sunAltAz(SunCalc, t, lat, lon).alt, moonPos = t => E.moonAltAz(SunCalc, t, lat, lon);
            const eq = (ra, dec) => t => E.equToHor(ra, dec, t, lat, lon);
            const all = nightTimes(date), dusk = all.filter(t => sunAlt(t) < -6), dark = all.filter(t => sunAlt(t) < -12);
            const mid = dark.length ? dark[Math.floor(dark.length / 3)] : new Date(date + 'T22:00:00').getTime();
            // ogni oggetto ha target: cosa serve per puntarlo di nuovo con la bussola
            const row = (icon, name, at, note, target) => ({ icon, name, t: at.t, alt: at.alt, az: at.az, note, target });

            const planets = dusk.length ? data.planets.filter(p => p.id !== 'ter').map(p => {
                const g = A.planetGeo(data.planets, p.id, dusk[Math.floor(dusk.length / 2)]);
                const at = bestMoment(dusk, eq(g.ra, g.dec));
                const how = p.id === 'nep' ? 'serve il telescopio' : p.id === 'ura' ? 'serve il binocolo' : 'a occhio nudo';
                return at && at.alt >= 10 ? row('🪐', PLANET_NAMES[p.id], at, `magnitudine ${g.mag.toFixed(1).replace('.', ',')} · ${how}`, { ra: g.ra, dec: g.dec }) : null;
            }).filter(Boolean) : [];

            const gc = E.GALACTIC_CENTER;
            const milky = all.filter(t => sunAlt(t) < -18 && moonPos(t).alt < 0 && eq(gc.ra, gc.dec)(t).alt > 10);

            const constellations = Object.values(data.constellations).map(c => ({ c, at: Object.assign({ t: mid }, eq(c.ra, c.dec)(mid)) }))
                .filter(x => x.at.alt > 30).sort((a, b) => a.c.rank - b.c.rank || b.at.alt - a.at.alt).slice(0, 8)
                .map(x => row('✨', x.c.it, x.at, '', { ra: x.c.ra, dec: x.c.dec }));

            const deep = dark.length ? data.messier.filter(m => m.mag <= 7.5).map(m => ({ m, at: bestMoment(dark, eq(m.ra, m.dec)) }))
                .filter(x => x.at.alt > 30).sort((a, b) => a.m.mag - b.m.mag).slice(0, 8)
                .map(x => row('🔭', x.m.it ? `${x.m.id} · ${x.m.it}` : x.m.id, x.at, x.m.mag <= 4 ? 'si intravede a occhio nudo' : x.m.mag <= 6.5 ? 'con il binocolo' : 'con un piccolo telescopio', { ra: x.m.ra, dec: x.m.dec })) : [];

            const moonTimes = all.filter((t, i) => i && (moonPos(t).alt > 0) !== (moonPos(all[i - 1]).alt > 0));
            const moon = { illum: SunCalc.getMoonIllumination(new Date(mid)).fraction, changes: moonTimes.map(t => ({ t, rise: moonPos(t).alt > 0 })) };
            return { dark, moon, planets, milky, constellations, deep };
        }

        function conjunctions(lat, lon, from, data) {
            const found = new Map();
            for (let d = 0; d < 30; d++) {
                [5, 19, 21].forEach(h => {
                    const t = new Date(from + d * DAY).setHours(h, 0, 0, 0);
                    if (E.sunAltAz(SunCalc, t, lat, lon).alt > -6) return;
                    const bodies = [{ name: 'Luna', pos: E.moonAltAz(SunCalc, t, lat, lon) }].concat(['mer', 'ven', 'mar', 'jup', 'sat'].map(id => {
                        const g = A.planetGeo(data.planets, id, t);
                        return { name: PLANET_NAMES[id], pos: E.equToHor(g.ra, g.dec, t, lat, lon) };
                    }));
                    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
                        const a = bodies[i], b = bodies[j], sep = separation(a.pos, b.pos);
                        if (sep > (i === 0 ? 5 : 3) || a.pos.alt < 5 || b.pos.alt < 5) continue;
                        // un solo evento per coppia in giorni vicini: resta il momento di massima vicinanza
                        const key = `${a.name}–${b.name}`, old = found.get(key);
                        if (!old || (t - old.t < 4 * DAY && sep < old.sep)) found.set(key, { t, sep, name: `${a.name} vicino a ${b.name}`, az: a.pos.az });
                    }
                });
            }
            return [...found.values()];
        }

        function issPasses(lat, lon, entries, from) {
            const sat = root.satellite, iss = entries && entries.find(e => /^ISS \(ZARYA\)/.test(e.name));
            if (!sat || !iss) return [];
            const rec = sat.twoline2satrec(iss.l1, iss.l2), where = { longitude: lon * DEG, latitude: lat * DEG, height: 0.1 }, out = [];
            let pass = null;
            for (let t = from; t < from + 3 * DAY; t += 30000) {
                const when = new Date(t), pv = sat.propagate(rec, when);
                if (!pv || !pv.position) continue;
                const look = sat.ecfToLookAngles(where, sat.eciToEcf(pv.position, sat.gstime(when)));
                const alt = look.elevation / DEG, az = (look.azimuth / DEG + 360) % 360;
                const visible = alt > 10 && E.sunAltAz(SunCalc, t, lat, lon).alt < -6 && sunlit(pv.position, sunVector(t));
                if (visible) {
                    if (!pass) pass = { t, max: alt, from: az, to: az };
                    pass.max = Math.max(pass.max, alt); pass.to = az;
                } else if (pass) { if (pass.max >= 20) out.push(pass); pass = null; }
            }
            return out;
        }

        function events(lat, lon, data) {
            const from = Date.now(), moonAt = t => Math.round(SunCalc.getMoonIllumination(new Date(t)).fraction * 100);
            const list = [];
            showers(from, 60).forEach(s => list.push({ t: s.t, icon: '☄️', text: `${s.name}: massimo, fino a ${s.rate} meteore l'ora in condizioni ideali · Luna ${moonAt(s.t)}%` }));
            eclipses(from, 800).forEach(e => list.push({ t: e.t, icon: '🌘', text: e.name }));
            conjunctions(lat, lon, from, data).forEach(c => list.push({ t: c.t, icon: '🤝', text: `${c.name} (${c.sep.toFixed(1).replace('.', ',')}°), verso ${dir(c.az)}` }));
            issPasses(lat, lon, state.tle, from).forEach(p => list.push({ t: p.t, icon: '🛰️', text: `ISS visibile: da ${dir(p.from)} a ${dir(p.to)}, fino a ${Math.round(p.max)}° di altezza` }));
            return list.sort((a, b) => a.t - b.t).slice(0, 14);
        }
        const cloudAt = t => {
            const h = state.clouds && state.clouds.hours.find(x => t >= x.t && t < x.t + HOUR);
            return h && h.total !== null ? Math.round(h.total) : null;
        };

        function seeingCard(dark) {
            const s = state.seeing;
            if (!s || !s.init || !Array.isArray(s.dataseries)) return card('Seeing e trasparenza', none('Non disponibili ora (servono rete e il servizio 7Timer).'));
            const i = s.init, t0 = Date.UTC(+i.slice(0, 4), +i.slice(4, 6) - 1, +i.slice(6, 8), +i.slice(8, 10));
            const rows = s.dataseries.map(d => ({ t: t0 + d.timepoint * HOUR, ...d })).filter(d => dark.length && d.t >= dark[0] - HOUR * 1.5 && d.t <= dark[dark.length - 1] + HOUR * 1.5);
            if (!rows.length) return card('Seeing e trasparenza', none('7Timer copre circa 3 giorni: nessun dato per questa notte.'));
            return card('Seeing e trasparenza', '<div class="grid grid-cols-3 gap-x-2 gap-y-1 text-[12px] text-slate-300"><b>Ora</b><b>Seeing</b><b>Trasparenza</b>'
                + rows.map(d => `<span>${hm(d.t)}</span><span>${SEEING[d.seeing] || '—'}</span><span>${SEEING[d.transparency] || '—'}</span>`).join('') + '</div>'
                + none('Seeing = quanto tremano le stelle; trasparenza = limpidezza dell\'aria. Fonte: 7Timer.'));
        }

        function render() {
            const { lat, lon, date, data } = state;
            const n = compute(lat, lon, date, data);
            last = n;
            const items = (list, key) => list.map((o, i) => `<div class="flex items-center gap-2"><span>${o.icon}</span><div class="flex-1 min-w-0"><div class="text-sm text-slate-100">${esc(o.name)}</div>`
                + `<div class="text-[11px] text-slate-400">${hm(o.t)} · ${dir(o.az)} · ${Math.round(o.alt)}° di altezza${o.note ? ' · ' + o.note : ''}</div></div>`
                + (root.SkyNight ? `<button type="button" data-point="${key}:${i}" class="shrink-0 text-[11px] px-2 py-1 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-700">🧭 Punta</button>` : '') + '</div>').join('');
            const moonText = `Luna illuminata al ${Math.round(n.moon.illum * 100)}%` + n.moon.changes.map(c => ` · ${c.rise ? 'sorge' : 'tramonta'} ${hm(c.t)}`).join('');
            const ev = events(lat, lon, data);
            box.innerHTML = '<div class="space-y-3">'
                + (root.SkyNight ? '<button type="button" data-night class="w-full px-4 py-2 rounded-xl border border-slate-600 text-sm text-slate-100 hover:bg-slate-700">🔴 Modalità notte sul campo</button>' : '')
                + card('La notte', `<p class="text-sm text-slate-200">${n.dark.length ? `Buio dalle <b>${hm(n.dark[0])}</b> alle <b>${hm(n.dark[n.dark.length - 1])}</b>` : 'Non fa buio pieno.'}</p>` + none(moonText)
                    + none(n.milky.length ? `🌌 Via Lattea (il centro, la parte più bella): ${hm(n.milky[0])} – ${hm(n.milky[n.milky.length - 1])}, lontano dalle luci.` : '🌌 Il centro della Via Lattea non è osservabile questa notte (Luna, stagione o poco buio).'))
                + card('Pianeti', items(n.planets, 'planets') || none('Nessun pianeta abbastanza alto questa notte.'))
                + card('Oggetti profondi', items(n.deep, 'deep') || none('Nessuno abbastanza alto e luminoso.'))
                + card('Costellazioni ben visibili', items(n.constellations, 'constellations') || none('—'))
                + seeingCard(n.dark)
                + card('Eventi in arrivo', ev.map(e => { const c = cloudAt(e.t); return `<div class="flex gap-2 text-[12px] text-slate-300"><span>${e.icon}</span><div><b class="text-slate-100">${day(e.t)} ${e.icon === '☄️' || e.icon === '🌘' ? '' : hm(e.t)}</b> · ${esc(e.text)}${c === null ? '' : ` · ☁️ nuvole previste ${c}%`}</div></div>`; }).join('') || none('Niente di particolare nelle prossime settimane.'))
                + '</div>';
        }

        box.addEventListener('click', e => {
            if (root.SkyNight && e.target.closest('[data-night]')) { root.SkyNight.set(!root.SkyNight.isOn()); return; }
            const b = e.target.closest('[data-point]');
            if (!b || !last || !root.SkyNight) return;
            const [key, i] = b.dataset.point.split(':'), o = last[key][+i];
            if (o) root.SkyNight.point({ name: o.name, altAz: t => E.equToHor(o.target.ra, o.target.dec, t, state.lat, state.lon) });
        });

        /** snap: dati salvati nello snapshot (nessun download) */
        async function update(lat, lon, date, snap) {
            const mine = ++request;
            box.innerHTML = '<p class="text-sm text-slate-400">Calcolo del cielo…</p>';
            try {
                const data = await opts.loadSkyData();
                let saved = snap;
                if (!saved) {
                    let old = null;
                    try { old = JSON.parse(localStorage.getItem(CACHE) || 'null'); } catch (e) { /* nessuna cache */ }
                    if (old && (Math.abs(old.lat - lat) > 0.05 || Math.abs(old.lon - lon) > 0.05)) old = null;
                    const soft = p => p.catch(() => null);
                    const [tle, seeing, clouds] = await Promise.all([
                        soft(opts.loadTle()),
                        soft(opts.fetchJson(`https://www.7timer.info/bin/astro.php?lon=${lon.toFixed(3)}&lat=${lat.toFixed(3)}&ac=0&unit=metric&output=json`)),
                        soft(opts.fetchJson(C.url(lat, lon, false))),
                    ]);
                    saved = { lat, lon, tle: tle || (old && old.tle) || null, seeing: seeing || (old && old.seeing) || null, clouds: clouds || (old && old.clouds) || null };
                    try { localStorage.setItem(CACHE, JSON.stringify(saved)); } catch (e) { /* memoria piena */ }
                }
                if (mine !== request) return;
                let clouds = null;
                try { clouds = saved.clouds ? C.parse(saved.clouds) : null; } catch (e) { clouds = null; }
                state = { lat, lon, date, data, saved, tle: saved.tle, seeing: saved.seeing, clouds };
                render();
            } catch (e) {
                console.error('Cosa guardare:', e);
                if (mine === request) box.innerHTML = '<p class="text-sm text-slate-400">Non riesco a calcolare il cielo: riprova.</p>';
            }
        }
        return { update, getState: () => (state ? state.saved : null) };
    }

    return { CACHE, SHOWERS, ECLIPSES, separation, sunlit, sunVector, showers, eclipses, nightTimes, bestMoment, visibleAt, mount };
});
