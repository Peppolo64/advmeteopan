/*
 * SkyGuardian v3 — interfaccia a moduli e sotto-schede (solo presentazione).
 * I pannelli restano gli stessi <details> di sempre (stessi id, stessi ontoggle): una scheda visitata
 * viene aperta una volta e poi resta aperta, quindi continua a far parte degli snapshot.
 * Nessun timer: tutto è guidato da eventi (clic, toggle dei pannelli, rete, MutationObserver).
 * Su Wear OS (html.wear-app) l'interfaccia resta a fisarmonica: questo file non fa nulla.
 */
(function () {
    'use strict';
    const KEY = 'sg-ui-v1';
    const NARROW = 1024;
    const doc = document;
    const root = doc.documentElement;
    const state = { module: 'meteo', tabs: {} };
    const visited = new Set();
    let lastShown = new Set();
    let ready = false;

    const $ = id => doc.getElementById(id);
    const tabMode = () => root.classList.contains('sg-tabs');
    const moduleEl = k => doc.querySelector(`.sg-module[data-module="${k}"]`);
    const paneEl = id => doc.querySelector(`.sg-pane[data-pane="${id}"]`);
    const paneDetails = pane => pane && Array.from(pane.children).find(c => c.tagName === 'DETAILS');
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function load() {
        try {
            const s = JSON.parse(localStorage.getItem(KEY) || 'null');
            if (s && typeof s === 'object') {
                if (typeof s.module === 'string') state.module = s.module;
                if (s.tabs && typeof s.tabs === 'object') state.tabs = s.tabs;
            }
        } catch (e) { /* stato predefinito */ }
    }
    function save() {
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* solo per questa sessione */ }
    }

    // ---------------- visibilità dei pannelli (sensori, mappe, canvas) ----------------
    function shownPanes() {
        const out = new Set();
        doc.querySelectorAll('.sg-pane').forEach(p => { if (isShown(p.dataset.pane)) out.add(p.dataset.pane); });
        return out;
    }
    /** true se il pannello è sullo schermo (scheda e modulo attivi). Fuori dalla modalità a schede è sempre true. */
    function isShown(id) {
        if (!tabMode()) return true;
        const p = paneEl(id);
        if (!p) return true;
        const m = p.closest('.sg-module');
        return p.classList.contains('is-active') && !!m && m.classList.contains('is-active');
    }
    function syncVisibility() {
        const now = shownPanes();
        const changed = [];
        lastShown.forEach(id => { if (!now.has(id)) changed.push([id, false]); });
        now.forEach(id => { if (!lastShown.has(id)) changed.push([id, true]); });
        lastShown = now;
        if (typeof window.sgPaneVisibility === 'function') {
            changed.forEach(([id, vis]) => { try { window.sgPaneVisibility(id, vis); } catch (e) { console.warn('sgPaneVisibility', id, e); } });
        }
        // mappe Leaflet, radar e canvas 3D ricalcolano le dimensioni ora che sono visibili
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }

    // ---------------- moduli e schede ----------------
    function firstPane(mod) {
        const p = mod.querySelector('.sg-pane');
        return p ? p.dataset.pane : null;
    }
    function activatePane(mod, id) {
        mod.querySelectorAll('.sg-pane').forEach(p => p.classList.toggle('is-active', p.dataset.pane === id));
        mod.querySelectorAll('[data-sg-tab]').forEach(b => {
            const on = b.dataset.sgTab === id;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
            if (on && b.scrollIntoView && ready) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
        const pane = paneEl(id);
        if (pane && !visited.has(id)) {
            visited.add(id);
            const d = paneDetails(pane);
            if (d && !d.open) d.open = true;   // prima visita: si apre e si carica (ontoggle originale)
        }
    }
    function showModule(key, opts) {
        opts = opts || {};
        if (!tabMode()) return;
        let mod = moduleEl(key);
        if (!mod) { key = 'meteo'; mod = moduleEl(key); }
        if (!mod) return;
        doc.querySelectorAll('.sg-module').forEach(m => m.classList.toggle('is-active', m === mod));
        doc.querySelectorAll('[data-sg-nav]').forEach(b => b.classList.toggle('is-active', b.dataset.sgNav === key));
        state.module = key;
        let tab = opts.tab || state.tabs[key];
        if (!tab || !mod.querySelector(`.sg-pane[data-pane="${tab}"]`)) tab = firstPane(mod);
        if (tab) { activatePane(mod, tab); state.tabs[key] = tab; }
        if (!opts.initial) save();   // all'avvio non si scrive nulla: dopo «Cancella tutti i dati» lo storage resta vuoto
        syncVisibility();
        refreshTabMarks();
        if (key === 'snapshot') renderSnapPanels();
        if (!opts.keepScroll && ready) window.scrollTo({ top: 0, behavior: 'auto' });
    }
    /** Mostra il pannello indicato (modulo + scheda) */
    function show(id) {
        const pane = paneEl(id);
        if (!pane) return;
        const mod = pane.closest('.sg-module');
        showModule(mod.dataset.module, { tab: id });
    }
    function reopen(btn) {
        const pane = btn && btn.closest('.sg-pane');
        const d = paneDetails(pane);
        if (d) d.open = true;
    }
    function refreshTabMarks() {
        doc.querySelectorAll('[data-sg-tab]').forEach(b => {
            const d = paneDetails(paneEl(b.dataset.sgTab));
            b.classList.toggle('is-visited', !!(d && d.open));
            b.title = d && d.open ? 'Pannello aperto: incluso negli snapshot' : '';
        });
    }

    // ---------------- barra del contesto ----------------
    function updateContext() {
        const lat = $('latInput'), lon = $('lonInput'), date = $('dateInput'), label = $('detectedCityLabel'), preset = $('presetSelect');
        const placeEl = $('sgCtxPlace'), coordsEl = $('sgCtxCoords'), dateEl = $('sgCtxDate');
        if (!placeEl) return;
        let place = '';
        const strong = label && label.querySelector('strong');
        if (strong) place = strong.textContent.trim();
        if (!place && preset && lat && preset.value) {
            const [plat, plon] = preset.value.split(',').map(Number);
            if (Math.abs(plat - parseFloat(lat.value)) < 1e-4 && Math.abs(plon - parseFloat(lon.value)) < 1e-4) place = preset.options[preset.selectedIndex].text;
        }
        placeEl.textContent = place || 'Località';
        const la = parseFloat(lat && lat.value), lo = parseFloat(lon && lon.value);
        coordsEl.textContent = isFinite(la) && isFinite(lo)
            ? `${Math.abs(la).toFixed(4)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(4)}° ${lo >= 0 ? 'E' : 'O'}` : '';
        const m = date && /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.value);
        dateEl.textContent = m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    }

    // ---------------- indicatore di rete (reale, non cliccabile per forzare lo stato) ----------------
    function netState() {
        let snap = null;
        try { snap = typeof activeSnapshotId !== 'undefined' ? activeSnapshotId : null; } catch (e) { snap = null; }   // eslint-disable-line no-undef
        if (snap) return 'snapshot';
        return navigator.onLine === false ? 'offline' : 'online';
    }
    function updateNet() {
        const st = netState();
        root.dataset.sgNet = st;
        const text = st === 'snapshot' ? '📦 Snapshot' : st === 'offline' ? 'Offline' : 'Online';
        doc.querySelectorAll('.sg-netlabel').forEach(el => { el.textContent = text; });
        const title = st === 'snapshot' ? 'Stai consultando uno snapshot offline: tocca per gestirlo'
            : st === 'offline' ? 'Nessuna connessione: tocca per consultare gli snapshot' : 'Connesso: tocca per gli snapshot';
        doc.querySelectorAll('button.sg-net').forEach(el => { el.title = title; });
        const cnt = doc.querySelector('.sg-snapcount');
        if (cnt) {
            const native = root.classList.contains('native-app');
            let n = null;
            try { n = native && window.SkySnapshot ? SkySnapshot.list().length + '/' + SkySnapshot.MAX_SNAPSHOTS : null; } catch (e) { n = null; }
            cnt.textContent = n || '';
        }
    }

    // ---------------- pannelli inclusi nel prossimo snapshot ----------------
    function snapSections() {
        let ids = [];
        try { ids = (typeof SNAP_ALL_SECTIONS !== 'undefined' ? SNAP_ALL_SECTIONS : []).concat(['sectionAltimetro']); } catch (e) { ids = []; }   // eslint-disable-line no-undef
        let labels = {};
        try { labels = typeof SNAP_LABELS !== 'undefined' ? SNAP_LABELS : {}; } catch (e) { labels = {}; }   // eslint-disable-line no-undef
        if (window.SkyNav) labels = Object.assign({}, labels, window.SkyNav.load().names);   // nomi scelti dall'utente
        // ordine dei moduli
        return Array.from(doc.querySelectorAll('.sg-pane')).map(p => p.dataset.pane).filter(id => ids.includes(id))
            .map(id => ({ id, label: labels[id] || id, module: (paneEl(id).closest('.sg-module') || {}).dataset }));
    }
    function renderSnapPanels() {
        const box = $('sgSnapPanels');
        if (!box) return;
        const items = snapSections();
        let on = 0;
        box.innerHTML = items.map(it => {
            const d = $(it.id);
            const open = !!(d && d.open);
            if (open) on++;
            const mod = it.module && it.module.title ? it.module.title : '';
            return `<button type="button" class="flex items-center gap-3 w-full text-left px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-slate-600 transition" data-sg-snap="${esc(it.id)}" role="switch" aria-checked="${open}">`
                + `<span class="sg-switch${open ? ' is-on' : ''}"></span>`
                + `<span class="min-w-0"><span class="block text-sm text-slate-100 truncate">${esc(it.label)}</span><span class="block text-[10px] text-slate-500">${mod}</span></span></button>`;
        }).join('');
        const c = $('sgSnapPanelsCount');
        if (c) c.textContent = `${on}/${items.length}`;
    }
    function onSnapPanelClick(e) {
        const b = e.target.closest('[data-sg-snap]');
        if (!b) return;
        const d = $(b.dataset.sgSnap);
        if (!d) return;
        d.open = !d.open;            // stesso effetto dell'apertura/chiusura del pannello (ontoggle originale)
        if (d.open) visited.add(b.dataset.sgSnap);
    }

    // ---------------- tendine della pagina Snapshot & App (stato ricordato) ----------------
    const FOLD_KEY = 'sg-folds-v1';
    function initFolds() {
        let st = {};
        try { st = JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch (e) { st = {}; }
        doc.querySelectorAll('details[data-fold]').forEach(d => {
            const k = d.dataset.fold;
            if (typeof st[k] === 'boolean') d.open = st[k];
            d.addEventListener('toggle', () => {
                st[k] = d.open;
                try { localStorage.setItem(FOLD_KEY, JSON.stringify(st)); } catch (e) { /* ignora */ }
            });
        });
    }

    // ---------------- avvio ----------------
    function init() {
        const v = window.SKY_VERSION ? `v${window.SKY_VERSION}${window.SKY_BUILD ? '.' + window.SKY_BUILD : ''}` : '';
        doc.querySelectorAll('.sg-version').forEach(el => { el.textContent = v; });

        initFolds();
        updateNet();
        window.addEventListener('online', updateNet);
        window.addEventListener('offline', updateNet);
        const banner = $('snapshotModeBanner');
        if (banner && window.MutationObserver) new MutationObserver(updateNet).observe(banner, { attributes: true, childList: true });
        const list = $('snapshotList');
        if (list && window.MutationObserver) new MutationObserver(updateNet).observe(list, { childList: true });

        // barra del contesto
        ['latInput', 'lonInput', 'dateInput', 'presetSelect'].forEach(id => { const el = $(id); if (el) { el.addEventListener('change', updateContext); el.addEventListener('input', updateContext); } });
        const label = $('detectedCityLabel');
        // il chip del Comune compare dopo il primo rilevamento (prima diceva solo «Inizializzazione in corso…»)
        if (label && window.MutationObserver) new MutationObserver(() => { label.dataset.sgSet = '1'; updateContext(); }).observe(label, { childList: true, subtree: true, characterData: true });
        const cp = $('controlPanel');
        if (cp) cp.addEventListener('toggle', updateContext);
        const upd = $('sgUpdateBtn');
        // su telefono la barra si richiude dopo «Aggiorna» (su desktop resta aperta)
        if (upd && cp) upd.addEventListener('click', () => { if (window.innerWidth < NARROW && !root.classList.contains('wear-app')) setTimeout(() => { cp.open = false; updateContext(); }, 0); });
        updateContext();
        // la località viene caricata dopo di noi (a pagina completa): la barra si riscrive
        window.addEventListener('load', () => setTimeout(updateContext, 0));

        // temi (sg-themes-ui.js)
        if (window.SkyThemesUI) window.SkyThemesUI.init();

        if (root.classList.contains('wear-app')) return;   // Wear OS: fisarmonica come prima

        // pannelli dello snapshot
        const sp = $('sgSnapPanels');
        if (sp) sp.addEventListener('click', onSnapPanelClick);
        // i toggle non risalgono il DOM: ascolto in cattura
        doc.addEventListener('toggle', e => {
            const t = e.target;
            if (!t || t.tagName !== 'DETAILS' || t.id === 'controlPanel') return;
            refreshTabMarks();
            renderSnapPanels();
        }, true);

        root.classList.add('sg-tabs');
        doc.querySelectorAll('[data-sg-nav]').forEach(b => b.addEventListener('click', () => showModule(b.dataset.sgNav)));
        doc.querySelectorAll('[data-sg-tab]').forEach(b => b.addEventListener('click', () => {
            const mod = b.closest('.sg-module');
            showModule(mod.dataset.module, { tab: b.dataset.sgTab, keepScroll: true });
            const head = mod.querySelector('.sg-modhead');
            if (head && head.getBoundingClientRect().top < 0) head.scrollIntoView({ block: 'start' });
        }));
        load();
        // collegamento diretto a un modulo: index.html#modulo=cielo (non viene memorizzato)
        const hm = /(?:^#|&)modulo=([a-z]+)/.exec(location.hash || '');
        if (hm && moduleEl(hm[1])) state.module = hm[1];
        if (window.SkyNav) {
            window.SkyNav.mount({ onChange: renderSnapPanels });
            if (!(hm && moduleEl(hm[1]))) {
                const at = window.SkyNav.startAt(state.module);
                state.module = at.module;
                if (at.tab) state.tabs[at.module] = at.tab;
            }
        }
        showModule(state.module, { initial: true });
        renderSnapPanels();
        ready = true;
    }

    window.SkyUI = { show, showModule, isShown, reopen, updateNet, updateContext, renderSnapPanels };
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
    else init();
})();
