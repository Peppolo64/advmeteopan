/*
 * SkyGuardian — dimensione dei testi e densità. Caricato nell'head: si applica prima di disegnare la pagina.
 * La dimensione agisce sul carattere radice (misure rem) e, con --sg-fs, sulle poche misure in pixel.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyDisplay = api;
    api.apply(api.load());
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const KEY = 'sg-display-v1';
    const SIZES = { small: ['Piccoli', 0.9], normal: ['Normali', 1], large: ['Grandi', 1.12], xl: ['Molto grandi', 1.25] };
    const DENSITIES = { comfort: 'Comoda', compact: 'Compatta' };
    const clean = c => ({
        size: c && Object.prototype.hasOwnProperty.call(SIZES, c.size) ? c.size : 'normal',
        density: c && c.density === 'compact' ? 'compact' : 'comfort',
    });
    function load() {
        try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return clean(null); }
    }
    function apply(cfg) {
        if (typeof document === 'undefined') return;
        const el = document.documentElement, f = SIZES[cfg.size][1];
        if (f === 1) { el.removeAttribute('data-sg-size'); el.style.removeProperty('--sg-fs'); }
        else { el.setAttribute('data-sg-size', cfg.size); el.style.setProperty('--sg-fs', String(f)); }
        el.classList.toggle('sg-compact', cfg.density === 'compact');
    }
    function mount() {
        const card = document.getElementById('sgDisplayCard');
        if (!card) return;
        let cfg = load();
        const on = 'border-cyan-400 bg-cyan-500/10 text-white', off = 'border-slate-700 bg-slate-900 text-slate-300';
        const chips = (key, items) => Object.entries(items).map(([id, label]) =>
            `<button type="button" data-disp="${key}" data-val="${id}" aria-pressed="${cfg[key] === id}" class="px-2 py-2 rounded-xl border text-xs ${cfg[key] === id ? on : off}">${label}</button>`).join('');
        function render() {
            document.getElementById('sgDispSize').innerHTML = chips('size', Object.fromEntries(Object.entries(SIZES).map(([k, v]) => [k, v[0]])));
            document.getElementById('sgDispDensity').innerHTML = chips('density', DENSITIES);
        }
        card.addEventListener('click', ev => {
            const b = ev.target.closest('[data-disp]');
            if (!b) return;
            cfg = clean({ ...cfg, [b.dataset.disp]: b.dataset.val });
            try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* solo per questa sessione */ }
            apply(cfg); render();
            window.dispatchEvent(new Event('resize'));   // mappe e grafici ricalcolano le dimensioni
        });
        render();
    }
    return { KEY, SIZES, clean, load, apply, mount };
});
