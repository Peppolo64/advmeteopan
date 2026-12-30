/*
 * SkyGuardian — unità di misura scelte dall'utente. I dati restano metrici (snapshot, GPX, calcoli):
 * si convertono solo mentre si mostrano. Coi predefiniti (°C, km/h, metri) i valori passano invariati.
 * I widget Android usano le stesse scelte (Units.java, tramite il plugin nativo Units).
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyUnits = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const KEY = 'sg-units-v1';
    const TEMP = { c: '°C', f: '°F' }, SPEED = { kmh: 'km/h', ms: 'm/s', kn: 'kn' }, LENGTH = { m: 'm', ft: 'ft' };
    const PER_KMH = { kmh: 1, ms: 1 / 3.6, kn: 1 / 1.852 }, M_TO_FT = 3.280839895;
    const pick = (map, v, def) => (Object.prototype.hasOwnProperty.call(map, v) ? v : def);
    const clean = c => ({ temp: pick(TEMP, c && c.temp, 'c'), speed: pick(SPEED, c && c.speed, 'kmh'), length: pick(LENGTH, c && c.length, 'm') });
    function load() {
        try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return clean(null); }
    }
    let cfg = load();

    const num = v => typeof v === 'number' && isFinite(v);
    const tenth = v => Math.round(v * 10) / 10;
    /** Valore convertito (un decimale); invariato se l'unità è quella d'origine o il valore manca */
    const temp = c => (cfg.temp === 'f' && num(c) ? tenth(c * 9 / 5 + 32) : c);
    const speed = kmh => (cfg.speed !== 'kmh' && num(kmh) ? kmh * PER_KMH[cfg.speed] : kmh);
    const wind = kmh => (cfg.speed !== 'kmh' && num(kmh) ? tenth(speed(kmh)) : kmh);
    const alt = m => (cfg.length === 'ft' && num(m) ? m * M_TO_FT : m);
    const altInt = m => (num(m) ? Math.round(alt(m)) : m);
    /** «1234 m s.l.m.» (testo salvato negli snapshot) nell'unità scelta */
    const altText = s => String(s).replace(/(-?\d+(?:\.\d+)?) m s\.l\.m\./, (_, m) => `${altInt(+m)} ${LENGTH[cfg.length]} s.l.m.`);

    function mount(opts) {
        opts = opts || {};
        const doc = document, plugin = opts.plugin;
        const labels = () => {
            doc.querySelectorAll('.sg-u-speed').forEach(el => { el.textContent = SPEED[cfg.speed]; });
        };
        const push = () => { if (plugin) plugin.set(cfg).catch(() => {}); };
        const card = doc.getElementById('sgUnitsCard');
        const on = 'border-cyan-400 bg-cyan-500/10 text-white', off = 'border-slate-700 bg-slate-900 text-slate-300';
        const groups = [['temp', 'sgUnitTemp', TEMP], ['speed', 'sgUnitSpeed', { kmh: 'km/h', ms: 'm/s', kn: 'nodi' }], ['length', 'sgUnitLength', { m: 'metri', ft: 'piedi' }]];
        const render = () => groups.forEach(([key, id, items]) => {
            const box = doc.getElementById(id);
            if (box) box.innerHTML = Object.entries(items).map(([v, label]) => `<button type="button" data-unit="${key}" data-val="${v}" aria-pressed="${cfg[key] === v}" class="px-2 py-2 rounded-xl border text-xs ${cfg[key] === v ? on : off}">${label}</button>`).join('');
        });
        if (card) card.addEventListener('click', ev => {
            const b = ev.target.closest('[data-unit]');
            if (!b || cfg[b.dataset.unit] === b.dataset.val) return;
            const changed = b.dataset.unit;
            cfg = clean({ ...cfg, [changed]: b.dataset.val });
            try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* solo per questa sessione */ }
            if (changed === 'length') storeLength();
            render(); labels(); push();
            root.dispatchEvent(new CustomEvent('sg-units', { detail: { changed } }));
        });
        render(); labels(); push();
    }
    /** Riquadro dal vivo e percorso GPS hanno la propria scelta m/ft: segue quella generale anche se non sono ancora aperti */
    function storeLength() {
        const vs = cfg.length === 'ft' ? { unit: 'ftmin', altUnit: 'ft' } : { unit: 'mh', altUnit: 'm' };
        [['skyguardian.live.v2', o => o], ['skyguardian.track.settings', o => (o.vs = o.vs || {})]].forEach(([key, target]) => {
            try {
                const o = JSON.parse(localStorage.getItem(key) || 'null');
                if (o) { Object.assign(target(o), vs); localStorage.setItem(key, JSON.stringify(o)); }
            } catch (e) { /* restano le scelte di prima */ }
        });
    }

    return {
        KEY, M_TO_FT, clean, mount, temp, speed, wind, alt, altInt, altText,
        cfg: () => ({ ...cfg }),
        set: c => { cfg = clean(c); },
        tempU: () => TEMP[cfg.temp],
        speedU: () => SPEED[cfg.speed],
        altU: () => LENGTH[cfg.length],
    };
});
