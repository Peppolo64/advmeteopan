/*
 * SkyGuardian — schede e voci: nomi, ordine, moduli visibili, voci spostabili da una scheda all'altra,
 * voce di apertura e Pannello di controllo aperto o chiuso all'avvio.
 * «Snapshot & App» resta sempre visibile (da lì si cambiano le impostazioni) e non ospita voci.
 * I pannelli non cambiano: si spostano solo i blocchi .sg-pane e i loro pulsanti.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyNav = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const KEY = 'sg-nav-v1', FIXED = 'snapshot', LAST = 'last', MAX_NAME = 30;
    // [id, icona, nome, nome breve della barra in basso]
    const MODULES = [['meteo', '🌦️', 'Meteo', 'Meteo'], ['soleluna', '☀️', 'Sole & Luna', 'Sole/Luna'], ['cielo', '🔭', 'Cielo & Satelliti', 'Cielo'],
        ['gps', '🛰️', 'Altimetro & GPS', 'GPS/Alt'], ['snapshot', '📦', 'Snapshot & App', 'Snapshot']];
    const IDS = MODULES.map(m => m[0]);
    const HOSTS = IDS.filter(k => k !== FIXED);
    const PANES = {
        meteo: [['sectionOpenMeteo', 'Open-Meteo'], ['sectionCommerciali', 'Siti commerciali'], ['sectionMeteoblue', 'MeteoBlue'], ['sectionAltriModelli', 'Modelli & satelliti'], ['sectionLiveStations', 'Tempo reale']],
        soleluna: [['sectionSoleLuna', 'Sole e Luna'], ['sectionSimulatore', 'Mappa solare'], ['lunarCalendarPanel', 'Calendario lunare']],
        cielo: [['sectionSatellites', 'Satelliti'], ['sectionEffemeridi', 'Effemeridi 3D'], ['sectionStarMap', 'Mappa stellare'], ['sectionLightPollution', 'Inquinamento luminoso'], ['sectionCloudSky', 'Nuvole & stasera'], ['sectionTonight', 'Cosa guardare']],
        gps: [['sectionAltimetro', 'Posizione e altitudine'], ['sectionTracking', 'GPS Tracking'], ['sectionReti', 'Reti mobili']],
    };
    const PANE_NAMES = Object.fromEntries(Object.values(PANES).flat());
    const moduleInfo = k => MODULES.find(m => m[0] === k);
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

    function clean(c) {
        c = c && typeof c === 'object' ? c : {};
        const order = [...new Set((Array.isArray(c.order) ? c.order : []).filter(k => IDS.includes(k)))];
        IDS.forEach(k => { if (!order.includes(k)) order.push(k); });
        const hidden = order.filter(k => k !== FIXED && Array.isArray(c.hidden) && c.hidden.includes(k));
        // voci: ognuna in una sola scheda; quelle non elencate restano nella loro scheda d'origine
        const used = new Set(), tabs = {};
        HOSTS.forEach(k => {
            const list = c.tabs && Array.isArray(c.tabs[k]) ? c.tabs[k] : [];
            tabs[k] = list.filter(id => Object.prototype.hasOwnProperty.call(PANE_NAMES, id) && !used.has(id) && used.add(id));
        });
        HOSTS.forEach(k => PANES[k].forEach(([id]) => { if (!used.has(id)) tabs[k].push(id); }));
        const names = {};
        IDS.concat(Object.keys(PANE_NAMES)).forEach(id => { const n = cleanName(c.names && c.names[id]); if (n) names[id] = n; });
        const out = { order, hidden, tabs, names, panel: c.panel !== false, start: LAST };
        if (IDS.includes(c.start) ? isShown(out, c.start) : Object.prototype.hasOwnProperty.call(PANE_NAMES, c.start) && isShown(out, moduleOf(out, c.start))) out.start = c.start;
        return out;
    }
    const moduleOf = (cfg, paneId) => HOSTS.find(k => cfg.tabs[k].includes(paneId)) || null;
    /** Scheda presente nella barra: non nascosta e, se ospita voci, non vuota */
    const isShown = (cfg, k) => !!k && !cfg.hidden.includes(k) && (k === FIXED || cfg.tabs[k].length > 0);
    const moduleName = (cfg, k) => cfg.names[k] || moduleInfo(k)[2];
    const paneName = (cfg, id) => cfg.names[id] || PANE_NAMES[id] || id;

    function load() {
        try { return clean(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return clean(null); }
    }
    /** Cosa mostrare all'avvio: { module, tab } (tab solo se è stata scelta una voce) */
    function startAt(last, cfg) {
        cfg = cfg || load();
        if (cfg.start !== LAST) return IDS.includes(cfg.start) ? { module: cfg.start, tab: null } : { module: moduleOf(cfg, cfg.start), tab: cfg.start };
        return { module: isShown(cfg, last) ? last : cfg.order.find(k => isShown(cfg, k)), tab: null };
    }

    /** Porta i figli di box nell'ordine voluto, spostando solo quelli fuori posto (spostare ricarica gli iframe) */
    function arrange(box, selector, wanted) {
        const list = () => Array.from(box.children).filter(el => el.matches(selector));
        wanted.forEach((el, i) => {
            const cur = list()[i];
            if (cur !== el) box.insertBefore(el, cur || null);
        });
    }
    const original = (el, text) => { if (el.dataset.sgName === undefined) el.dataset.sgName = el.textContent; el.textContent = text || el.dataset.sgName; };

    /** Applica nomi, posizione delle voci e ordine delle schede alla pagina */
    function apply(cfg) {
        cfg = cfg || load();
        const doc = document;
        const panes = {}, buttons = {};
        doc.querySelectorAll('.sg-pane').forEach(p => { panes[p.dataset.pane] = p; });
        doc.querySelectorAll('[data-sg-tab]').forEach(b => { buttons[b.dataset.sgTab] = b; });
        HOSTS.forEach(k => {
            const section = doc.querySelector(`.sg-module[data-module="${k}"]`);
            if (!section) return;
            const ids = cfg.tabs[k].filter(id => panes[id] && buttons[id]);
            arrange(section, '.sg-pane', ids.map(id => panes[id]));
            arrange(section.querySelector('.sg-subtabs'), '[data-sg-tab]', ids.map(id => buttons[id]));
        });
        Object.keys(buttons).forEach(id => { buttons[id].textContent = paneName(cfg, id); });
        IDS.forEach(k => {
            const section = doc.querySelector(`.sg-module[data-module="${k}"]`);
            if (!section) return;
            if (section.dataset.sgTitle === undefined) section.dataset.sgTitle = section.dataset.title;
            section.dataset.title = cfg.names[k] || section.dataset.sgTitle;
            const h = section.querySelector('.sg-modhead h2');
            if (h) original(h, cfg.names[k]);
        });
        const groups = new Map();
        doc.querySelectorAll('.sg-navbtn[data-sg-nav], .sg-bnav[data-sg-nav]').forEach(b => {
            if (!groups.has(b.parentElement)) groups.set(b.parentElement, {});
            groups.get(b.parentElement)[b.dataset.sgNav] = b;
        });
        groups.forEach((btns, box) => cfg.order.forEach(k => {
            const b = btns[k];
            if (!b) return;
            b.style.display = isShown(cfg, k) ? '' : 'none';
            original(b.children[1], cfg.names[k]);
            const count = b.querySelector('.sg-count:not(.sg-snapcount)');
            if (count) count.textContent = cfg.tabs[k].length;
            box.appendChild(b);
        }));
    }

    function mount(opts) {
        opts = opts || {};
        const $ = id => document.getElementById(id);
        let cfg = load();
        apply(cfg);
        const panel = $('controlPanel');
        if (panel && !cfg.panel) panel.open = false;
        if (!$('sgNavList')) return;
        const field = 'min-w-0 bg-slate-900 border border-slate-600 rounded-lg px-2 py-1.5 text-sm text-slate-100';
        const arrow = (act, id, sym, label, off) => `<button type="button" data-nav-act="${act}" data-nav-id="${id}" aria-label="${label}" ${off ? 'disabled' : ''} class="w-8 h-8 shrink-0 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-700 disabled:opacity-30">${sym}</button>`;
        const arrows = (act, id, i, n) => arrow(act + 'up', id, '↑', 'Sposta su', i === 0) + arrow(act + 'down', id, '↓', 'Sposta giù', i === n - 1);
        const nameInput = (id, def) => `<input type="text" data-nav-name="${id}" value="${esc(cfg.names[id] || '')}" placeholder="${esc(def)}" maxlength="${MAX_NAME}" aria-label="Nome di ${esc(def)}" class="${field} flex-1">`;
        function render() {
            $('sgNavList').innerHTML = cfg.order.map((k, i) => {
                const [, icon, def] = moduleInfo(k);
                const head = `<div class="flex items-center gap-2">`
                    + `<input type="checkbox" data-nav-show="${k}" ${cfg.hidden.includes(k) ? '' : 'checked'} ${k === FIXED ? 'disabled' : ''} aria-label="Mostra ${esc(moduleName(cfg, k))}" class="w-4 h-4 shrink-0">`
                    + `<span class="shrink-0">${icon}</span>${nameInput(k, def)}${arrows('m-', k, i, cfg.order.length)}</div>`;
                const rows = k === FIXED ? '' : cfg.tabs[k].map((id, j) => `<div class="pl-3 border-l-2 border-slate-700 space-y-1">`
                    + `<div class="flex items-center gap-2">${nameInput(id, PANE_NAMES[id])}${arrows('t-', id, j, cfg.tabs[k].length)}</div>`
                    + `<label class="flex items-center gap-2 text-[11px] text-slate-500">Nella scheda<select data-nav-move="${id}" class="${field} flex-1 !py-1 !text-xs">`
                    + HOSTS.map(h => `<option value="${h}" ${h === k ? 'selected' : ''}>${esc(moduleName(cfg, h))}</option>`).join('') + '</select></label></div>').join('')
                    || '<p class="text-[11px] text-slate-500 pl-3">Nessuna voce: la scheda non compare nella barra.</p>';
                return `<div class="p-2 rounded-xl bg-slate-950/60 border border-slate-700 space-y-2" data-nav-box="${k}">${head}${rows}</div>`;
            }).join('');
            $('sgNavStart').innerHTML = `<option value="${LAST}">L'ultima usata</option>` + cfg.order.filter(k => isShown(cfg, k)).map(k => k === FIXED
                ? `<option value="${k}">${esc(moduleName(cfg, k))}</option>`
                : `<optgroup label="${esc(moduleName(cfg, k))}">` + cfg.tabs[k].map(id => `<option value="${id}">${esc(paneName(cfg, id))}</option>`).join('') + '</optgroup>').join('');
            $('sgNavStart').value = cfg.start;
            $('sgNavPanel').value = cfg.panel ? 'open' : 'closed';
        }
        function commit(next) {
            cfg = clean(next);
            try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* solo per questa sessione */ }
            apply(cfg); render();
            if (opts.onChange) opts.onChange();
        }
        const swap = (list, id, step) => {
            const a = list.slice(), i = a.indexOf(id), j = i + step;
            if (a[j] !== undefined) [a[i], a[j]] = [a[j], a[i]];
            return a;
        };
        const card = $('sgNavCard');
        card.addEventListener('click', ev => {
            const b = ev.target.closest('[data-nav-act]');
            if (b) {
                const [kind, dir] = b.dataset.navAct.split('-'), id = b.dataset.navId, step = dir === 'up' ? -1 : 1;
                if (kind === 'm') commit({ ...cfg, order: swap(cfg.order, id, step) });
                else { const k = moduleOf(cfg, id); commit({ ...cfg, tabs: { ...cfg.tabs, [k]: swap(cfg.tabs[k], id, step) } }); }
            } else if (ev.target.closest('#sgNavReset') && confirm('Tornare a nomi, ordine e posizioni originali?')) commit(null);
        });
        card.addEventListener('change', ev => {
            const t = ev.target;
            if (t.dataset.navShow) commit({ ...cfg, hidden: t.checked ? cfg.hidden.filter(k => k !== t.dataset.navShow) : cfg.hidden.concat(t.dataset.navShow) });
            else if (t.dataset.navName) commit({ ...cfg, names: { ...cfg.names, [t.dataset.navName]: t.value } });
            else if (t.dataset.navMove) {
                const id = t.dataset.navMove, tabs = {};
                HOSTS.forEach(k => { tabs[k] = cfg.tabs[k].filter(x => x !== id); });
                tabs[t.value].push(id);
                commit({ ...cfg, tabs });
            } else if (t.id === 'sgNavStart') commit({ ...cfg, start: t.value });
            else if (t.id === 'sgNavPanel') commit({ ...cfg, panel: t.value === 'open' });
        });
        render();
    }

    return { KEY, MODULES, PANES, clean, load, startAt, moduleOf, isShown, paneName, apply, mount };
});
