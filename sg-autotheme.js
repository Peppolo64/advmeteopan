/*
 * SkyGuardian — tema automatico: un tema di giorno e uno di notte, scelti dall'utente.
 * La notte va dalla fine del crepuscolo civile serale all'inizio di quello mattutino (Sole sotto −6°),
 * calcolata sul posto per la località del pannello. Applicare o modificare un tema a mano lo spegne.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyAutoTheme = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const KEY = 'sg-autotheme-v1', TWILIGHT = -6, RAD = Math.PI / 180;

    /** Altezza del Sole in gradi (formule approssimate, errore < 1°) */
    function sunAltitude(ms, lat, lon) {
        const d = ms / 86400000 + 2440587.5 - 2451545;
        const g = (357.529 + 0.98560028 * d) * RAD;
        const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
        const e = (23.439 - 3.6e-7 * d) * RAD;
        const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
        const h = (280.46061837 + 360.98564736629 * d + lon) * RAD - ra;
        return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(h)) / RAD;
    }
    const isNight = (ms, lat, lon) => sunAltitude(ms, lat, lon) < TWILIGHT;

    const ref = (r, def) => (r && (r.kind === 'preset' || r.kind === 'saved') && typeof r.id === 'string' ? { kind: r.kind, id: r.id } : def);
    const clean = c => ({
        on: !!(c && c.on === true),
        day: ref(c && c.day, { kind: 'preset', id: 'chiaro' }),
        night: ref(c && c.night, { kind: 'preset', id: 'oled' }),
        lat: c && Number.isFinite(c.lat) ? c.lat : 41.9,
        lon: c && Number.isFinite(c.lon) ? c.lon : 12.5,
    });
    function load() {
        try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return clean(null); }
    }
    function save(c) {
        try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) { /* solo per questa sessione */ }
    }
    /** Tema indicato da un riferimento; se quello salvato non c'è più, il predefinito */
    function resolve(r, fallback) {
        const T = root.SkyTheme;
        const t = r.kind === 'preset' ? T.PRESETS[r.id] : T.listSaved().find(x => x.id === r.id);
        return t ? { colors: t.colors, active: r } : { colors: T.PRESETS[fallback].colors, active: { kind: 'preset', id: fallback } };
    }

    /** Spento da un'azione manuale sui temi */
    let onSuspend = null;
    function suspend() {
        const c = load();
        if (!c.on) return false;
        c.on = false; save(c);
        if (onSuspend) onSuspend();
        return true;
    }

    function mount() {
        const doc = document, $ = id => doc.getElementById(id), T = root.SkyTheme;
        if (!T) return;
        let cfg = load();

        function place() {
            const la = parseFloat($('latInput') && $('latInput').value), lo = parseFloat($('lonInput') && $('lonInput').value);
            if (Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la !== cfg.lat || lo !== cfg.lon)) { cfg.lat = la; cfg.lon = lo; if (cfg.on) save(cfg); }
        }
        function update() {
            cfg = { ...load(), lat: cfg.lat, lon: cfg.lon };
            place();
            const night = isNight(Date.now(), cfg.lat, cfg.lon);
            const status = $('sgAutoStatus');
            if (status) status.textContent = cfg.on ? `Acceso: ora vale il tema ${night ? 'di notte 🌙' : 'di giorno ☀️'}.` : 'Spento: resta il tema che scegli in «Temi».';
            if (!cfg.on) return;
            const want = night ? resolve(cfg.night, 'oled') : resolve(cfg.day, 'chiaro');
            const cur = T.load();
            if (T.FIELDS.every(f => cur[f.key] === want.colors[f.key])) return;
            T.save(want.colors); T.apply(want.colors); T.setActive(want.active);
            if (root.SkyThemesUI && $('sgThemeFields')) root.SkyThemesUI.render();
        }
        function render() {
            if (!$('sgAutoOn')) return;
            const options = Object.entries(T.PRESETS).map(([id, p]) => [`preset:${id}`, p.name]).concat(T.listSaved().map(t => [`saved:${t.id}`, t.name]));
            [['sgAutoDay', cfg.day], ['sgAutoNight', cfg.night]].forEach(([id, r]) => {
                const sel = $(id);
                sel.textContent = '';
                options.forEach(([value, name]) => sel.add(new Option(name, value)));
                sel.value = `${r.kind}:${r.id}`;
            });
            $('sgAutoOn').checked = cfg.on;
        }
        const card = $('sgAutoCard');
        if (card) {
            card.addEventListener('change', ev => {
                if (ev.target.id === 'sgAutoOn') cfg.on = ev.target.checked;
                else if (ev.target.id === 'sgAutoDay' || ev.target.id === 'sgAutoNight') {
                    const [kind, id] = ev.target.value.split(':');
                    cfg[ev.target.id === 'sgAutoDay' ? 'day' : 'night'] = { kind, id };
                } else return;
                save(cfg); update();
            });
            card.addEventListener('toggle', () => { cfg = load(); render(); });   // temi salvati aggiornati
        }
        onSuspend = () => { cfg = load(); render(); update(); };
        render(); update();
        setInterval(update, 60000);
        doc.addEventListener('visibilitychange', () => { if (!doc.hidden) update(); });
        ['latInput', 'lonInput', 'presetSelect'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', update); });
    }

    return { KEY, sunAltitude, isNight, clean, load, suspend, mount };
});
