/*
 * SkyGuardian — barra dei moduli: ordine, moduli visibili e modulo di apertura.
 * «Snapshot & App» resta sempre visibile (da lì si cambiano le impostazioni).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyNav = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const KEY = 'sg-nav-v1', FIXED = 'snapshot', LAST = 'last';
    const MODULES = [['meteo', '🌦️ Meteo'], ['soleluna', '☀️ Sole & Luna'], ['cielo', '🔭 Cielo & Satelliti'], ['gps', '🛰️ Altimetro & GPS'], ['snapshot', '📦 Snapshot & App']];
    const IDS = MODULES.map(m => m[0]);

    function clean(c) {
        c = c && typeof c === 'object' ? c : {};
        const order = [...new Set((Array.isArray(c.order) ? c.order : []).filter(k => IDS.includes(k)))];
        IDS.forEach(k => { if (!order.includes(k)) order.push(k); });
        const hidden = order.filter(k => k !== FIXED && Array.isArray(c.hidden) && c.hidden.includes(k));
        const start = IDS.includes(c.start) && !hidden.includes(c.start) ? c.start : LAST;
        return { order, hidden, start };
    }
    function load() {
        try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return clean(null); }
    }
    /** Modulo da mostrare all'avvio: quello scelto, altrimenti l'ultimo usato (se ancora visibile) */
    function startModule(last, cfg) {
        cfg = cfg || load();
        const want = cfg.start === LAST ? last : cfg.start;
        return IDS.includes(want) && !cfg.hidden.includes(want) ? want : cfg.order.find(k => !cfg.hidden.includes(k));
    }
    /** Riordina e nasconde i pulsanti della barra laterale e di quella in basso */
    function apply(cfg) {
        cfg = cfg || load();
        const groups = new Map();
        document.querySelectorAll('.sg-navbtn[data-sg-nav], .sg-bnav[data-sg-nav]').forEach(b => {
            if (!groups.has(b.parentElement)) groups.set(b.parentElement, {});
            groups.get(b.parentElement)[b.dataset.sgNav] = b;
        });
        groups.forEach((btns, box) => cfg.order.forEach(k => {
            if (!btns[k]) return;
            btns[k].style.display = cfg.hidden.includes(k) ? 'none' : '';
            box.appendChild(btns[k]);
        }));
    }

    function mount() {
        const $ = id => document.getElementById(id);
        let cfg = load();
        apply(cfg);
        if (!$('sgNavList')) return;
        const name = k => MODULES.find(m => m[0] === k)[1].replace('&', '&amp;');
        const btn = (k, act, label, sym, off) => `<button type="button" data-nav-act="${act}" data-nav-id="${k}" aria-label="${label}" ${off ? 'disabled' : ''} class="w-8 h-8 shrink-0 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-700 disabled:opacity-30">${sym}</button>`;
        function render() {
            $('sgNavList').innerHTML = cfg.order.map((k, i) => `<div class="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-700">`
                + `<input type="checkbox" data-nav-show="${k}" ${cfg.hidden.includes(k) ? '' : 'checked'} ${k === FIXED ? 'disabled' : ''} aria-label="Mostra ${name(k)}" class="w-4 h-4 shrink-0">`
                + `<span class="flex-1 min-w-0 truncate text-sm ${cfg.hidden.includes(k) ? 'text-slate-500' : 'text-slate-100'}">${name(k)}</span>`
                + btn(k, 'up', 'Sposta su', '↑', i === 0) + btn(k, 'down', 'Sposta giù', '↓', i === cfg.order.length - 1) + '</div>').join('');
            $('sgNavStart').innerHTML = `<option value="${LAST}">L'ultimo usato</option>` + cfg.order.filter(k => !cfg.hidden.includes(k)).map(k => `<option value="${k}">${name(k)}</option>`).join('');
            $('sgNavStart').value = cfg.start;
        }
        function commit(next) {
            cfg = clean(next);
            try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* solo per questa sessione */ }
            apply(cfg); render();
        }
        $('sgNavCard').addEventListener('click', ev => {
            const b = ev.target.closest('[data-nav-act]');
            if (b) {
                const order = cfg.order.slice(), i = order.indexOf(b.dataset.navId), j = i + (b.dataset.navAct === 'up' ? -1 : 1);
                if (order[j]) { [order[i], order[j]] = [order[j], order[i]]; commit({ ...cfg, order }); }
            } else if (ev.target.closest('#sgNavReset')) commit(null);
        });
        $('sgNavCard').addEventListener('change', ev => {
            const box = ev.target.closest('[data-nav-show]');
            if (box) commit({ ...cfg, hidden: box.checked ? cfg.hidden.filter(k => k !== box.dataset.navShow) : cfg.hidden.concat(box.dataset.navShow) });
            else if (ev.target.id === 'sgNavStart') commit({ ...cfg, start: ev.target.value });
        });
        render();
    }

    return { KEY, MODULES, clean, load, startModule, apply, mount };
});
