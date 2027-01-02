/*
 * SkyGuardian — pannello «Reti mobili»: misuratore, celle, mappa delle antenne, grafici, prova di velocità,
 * statistiche, cronologia, telefono e SIM. I calcoli stanno in cells.js, l'archivio in cells-store.js, la prova in
 * speedtest.js. Nell'app le letture arrivano dal plugin nativo Cells; sul sito restano la prova di velocità e
 * l'archivio importato da un file dell'app.
 */
(function (root, factory) {
    const api = factory(root.SkyCells, root);
    root.SkyCellsPanel = api;
})(typeof self !== 'undefined' ? self : this, function (C, root) {
    'use strict';
    const KEY = 'sg-cells-v1';
    const ok = Number.isFinite, doc = root.document;
    const DEFAULTS = { view: 'misura', bg: false, link: false, base: 'osm', vSites: true, vMis: true, vEst: false, vReach: false, mDots: true, mHex: false, reachMode: 'use', reachAll: false, reachSplit: false, terrain: true, covOne: false, plmn: '', expSites: true, expCov: true, expReach: false, expFmt: 'kmz', expArea: 'all', contours: false, hexGen: 0, range: 10, sort: 'dbm', log: 'all', period: 'week', speed: '', ocid: '', siteSort: 'near', series: { rssi: false, nr: true },
                       rec: { everyS: 15, minM: 25, minBattery: 15, maxHours: 12, slowStill: true, alert: true, keepAwake: true } };
    const Pr = root.SkyProfiles;
    const LIMITS = { everyS: [10, 180], minM: [0, 1000], minBattery: [0, 90], maxHours: [0, 72] };
    const clampRec = r => { const o = Object.assign({}, DEFAULTS.rec, r); Object.keys(LIMITS).forEach(k => { const v = Math.round(+o[k]); o[k] = ok(v) ? Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], v)) : DEFAULTS.rec[k]; }); ['slowStill', 'alert', 'keepAwake'].forEach(k => { o[k] = o[k] !== false; }); if (typeof o.profile !== 'string') o.profile = Pr.matchCells(o); return o; };

    // ---------------------------------------------------------------- testi e numeri
    const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const num = (v, d) => (ok(v) ? v.toLocaleString('it-IT', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }).replace('-', '−') : '—');
    const unit = (v, u, d) => (ok(v) ? `${num(v, d)}\u00a0${u}` : '—');
    const code = v => (ok(v) ? String(v) : '—');
    const round = m => (m < 100 ? Math.round(m / 5) * 5 : m < 1000 ? Math.round(m / 10) * 10 : m);
    const dist = m => (!ok(m) ? '—' : m < 995 ? `${num(round(m))}\u00a0m` : `${num(m / 1000, m < 9950 ? 1 : 0)}\u00a0km`);
    const plural = (n, a, b) => `${num(n)} ${n === 1 ? a : b}`;
    const two = n => String(n).padStart(2, '0');
    const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; };
    const span = ms => { const m = Math.round(ms / 60000); return m < 1 ? `${Math.round(ms / 1000)} s` : m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${two(m % 60)} min` : `${num(m / 1440, 1)} giorni`; };
    const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
    const hm = t => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
    function when(t, secs) {
        const d = new Date(t), k = C.dayKey(t), now = Date.now();
        const day = k === C.dayKey(now) ? 'oggi' : k === C.dayKey(now - 86400000) ? 'ieri' : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear()}`;
        return `${day} ${hm(t)}${secs ? ':' + two(d.getSeconds()) : ''}`;
    }
    const FEM = ['Pessima', 'Debole', 'Discreta', 'Buona', 'Ottima'];
    const REASONS = { page: '', notification: 'fermato dalla notifica', widget: 'fermato dal widget', battery: 'batteria bassa', hours: 'durata massima', track: 'fermato con GPS Tracking', closed: 'app chiusa', killed: 'interrotto dal sistema', permission: 'permesso mancante', error: 'errore' };

    // ---------------------------------------------------------------- colori dal tema
    const rgb = n => (getComputedStyle(doc.documentElement).getPropertyValue('--sg-' + n).trim() || '128 128 128').split(/\s+/).map(Number);
    const css = n => `rgb(${rgb(n).join(',')})`;
    const scale = () => C.levelColors(rgb);
    // sulla mappa (sempre chiara) e nei file i colori non dipendono dal tema
    const MAP_RGB = { 'red-500': [239, 68, 68], 'amber-400': [251, 191, 36], 'emerald-500': [16, 185, 129] }, mapScale = () => C.levelColors(n => MAP_RGB[n]);
    const light = () => doc.documentElement.classList.contains('sg-light');

    // ---------------------------------------------------------------- pezzi di pagina
    /** Voce con spiegazione (cells-info.js): [voce, dove, rete, valore] e il testo mostrato */
    const I = (i, text, label) => (i ? root.SkyCellsInfo.mark(i[0], i[1], i[2], i[3], text, label || i[4]) : '');
    const say1 = (i, t, label) => `<span ${I(i, t, label)}>${t}</span>`;
    /** Tasto «i»: elenco delle voci del riquadro (o di quello indicato) */
    const why = sel => `<button type="button" data-act="info" ${sel ? `data-v="${sel}"` : ''} aria-label="Spiegazione delle voci" class="shrink-0 self-center w-10 h-10 -my-2 -mr-1.5 flex items-center justify-center"><span class="w-7 h-7 rounded-full border-2 border-blue-400 text-blue-300 text-[15px] leading-none font-bold flex items-center justify-center">i</span></button>`;
    const card = (inner, cls) => `<div data-ib class="bg-slate-900/60 border border-slate-700 rounded-xl ${cls || 'p-3'}">${inner}</div>`;
    const title = (t, side, info) => { const h = `<div class="flex flex-wrap justify-between items-baseline gap-x-2 ${info ? 'flex-1 min-w-0' : ''}"><b class="text-sm text-slate-100">${t}</b>${side ? `<span class="text-xs text-slate-400">${side}</span>` : ''}</div>`; return info ? `<div class="flex items-center gap-2">${h}${why()}</div>` : h; };
    const kv = (k, v, sub, i) => `<div ${I(i, v)} class="bg-slate-950/60 border border-slate-700/70 rounded-lg px-2.5 py-2 min-w-0"><div class="text-xs text-slate-400 truncate">${k}</div><div class="text-[15px] font-semibold text-slate-100 tabular-nums leading-tight break-words">${v}</div>${sub ? `<div class="text-xs text-slate-400 leading-tight mt-0.5">${sub}</div>` : ''}</div>`;
    const pairs = (list, cols) => `<div class="grid ${cols || 'grid-cols-2 sm:grid-cols-3'} gap-x-3 gap-y-2 mt-2 text-sm">${list.filter(Boolean).map(([k, v, i]) => `<div ${I(i, v === '' || v === null || v === undefined ? '—' : v)} class="min-w-0"><div class="text-xs text-slate-400">${k}</div><div class="font-semibold text-slate-100 tabular-nums break-words">${v === '' || v === null || v === undefined ? '—' : v}</div></div>`).join('')}</div>`;
    const btn = (act, t, attr, cls) => `<button type="button" data-act="${act}" ${attr || ''} class="min-h-[40px] text-sm px-3 py-2 rounded-lg border border-slate-500 text-slate-100 hover:bg-slate-700 transition ${cls || ''}">${t}</button>`;
    const big = (act, t, color, attr) => `<button type="button" data-act="${act}" ${attr || ''} class="${color} text-white font-bold py-3 rounded-lg shadow-lg hover:brightness-110 transition w-full">${t}</button>`;
    const seg = (act, items, on) => `<div class="flex gap-1.5" role="group">${items.map(([k, t]) => `<button type="button" data-act="${act}" data-v="${k}" aria-pressed="${String(k) === String(on)}" class="flex-1 min-h-[40px] py-2 px-1 rounded-lg text-sm font-semibold border leading-tight ${String(k) === String(on) ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-700 text-slate-300 bg-slate-900/60'}">${t}</button>`).join('')}</div>`;
    /** Tasti indipendenti (acceso/spento), anche più d'uno insieme: [valore, testo, acceso] */
    const chips = (act, items) => `<div class="flex flex-wrap gap-1.5" role="group">${items.map(([k, t, on]) => `<button type="button" data-act="${act}" data-v="${k}" aria-pressed="${!!on}" class="flex-1 min-h-[40px] py-2 px-2 rounded-lg text-sm font-semibold border leading-tight ${on ? 'bg-slate-700 border-blue-500 text-white' : 'border-slate-700 text-slate-300 bg-slate-900/60'}">${t}${on ? ' ✓' : ''}</button>`).join('')}</div>`;
    const toggle = (act, on, label, off, attr) => `<button type="button" role="switch" data-act="${act}" ${attr || ''} aria-checked="${!!on}" aria-label="${esc(label)}" ${off ? 'disabled' : ''} class="relative shrink-0 w-12 h-7 rounded-full transition-colors ${on ? 'bg-blue-600' : 'bg-slate-600'} ${off ? 'opacity-40' : ''}"><i class="absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}"></i></button>`;
    const row = (t, sub, right) => `<div class="flex items-center justify-between gap-3"><div class="min-w-0"><div class="text-sm font-semibold text-slate-100">${t}</div>${sub ? `<div class="text-xs text-slate-400">${sub}</div>` : ''}</div>${right}</div>`;
    const fold = (id, t, side) => `<details id="${id}Box" class="min-w-0 bg-slate-900/60 border border-slate-700 rounded-xl group/f"><summary class="list-none cursor-pointer px-3 py-3 flex items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span class="text-sm font-semibold text-slate-100">${t}</span><span class="flex items-center gap-2 text-xs text-slate-400"><span id="${id}Side">${side || ''}</span><span class="group-open/f:rotate-180 transition-transform">▾</span></span></summary><div id="${id}" class="px-3 pb-3 space-y-2"></div></details>`;
    const dot = (c, h) => `<span class="shrink-0 w-2 ${h || 'h-9'} rounded-full" style="background:${c}"></span>`;
    const bars = (lvl, h) => { const sc = scale(), n = ok(lvl) ? lvl + 1 : 0; return `<span class="inline-flex items-end gap-[3px] shrink-0" style="height:${h}px" role="img" aria-label="${n ? C.LEVEL_NAMES[lvl] : 'nessun segnale'}">${[1, 2, 3, 4, 5].map(i => `<i style="display:block;width:${h / 5}px;height:${i * 20}%;border-radius:1px;background:${i <= n ? sc[lvl] : css('slate-700')}"></i>`).join('')}</span>`; };

    const VIEWS = [['misura', '📶', 'Misuratore'], ['celle', '📡', 'Celle'], ['mappa', '🗺️', 'Antenne'], ['grafici', '📈', 'Grafici'], ['vel', '⚡', 'Velocità'], ['stat', '📊', 'Statistiche'], ['crono', '🕘', 'Cronologia'], ['tel', '📱', 'Telefono']];

    // ---------------------------------------------------------------- grafico a linee (canvas)
    /** o: { t0, t1, lo, hi, ticks, bands, series: [{ name, get, color, dash }], pts, marks: [t], cross: t, rel } */
    function plot(cv, o) {
        const w = cv.clientWidth, h = cv.clientHeight;
        if (!w || !h) return null;
        const d = Math.min(root.devicePixelRatio || 1, 3);
        if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
        const x = cv.getContext('2d');
        x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h); x.font = '12px Inter, system-ui, sans-serif';
        const L = 38, R = 8, B = 20, T = 8, X = t => L + (t - o.t0) / (o.t1 - o.t0) * (w - L - R), Y = v => T + (o.hi - v) / (o.hi - o.lo) * (h - T - B);
        if (o.bands) { const sc = scale(), e = [o.lo, ...o.bands, o.hi]; for (let i = 0; i < 5; i++) { const a = Math.max(o.lo, e[i]), b = Math.min(o.hi, e[i + 1]); if (b <= a) continue; x.globalAlpha = 0.14; x.fillStyle = sc[i]; x.fillRect(L, Y(b), w - L - R, Y(a) - Y(b)); x.globalAlpha = 1; x.fillRect(L - 4, Y(b) + 0.5, 3, Math.max(0, Y(a) - Y(b) - 1)); } }
        o.ticks.forEach(v => { if (!o.bands) { x.strokeStyle = css('slate-700'); x.lineWidth = 1; x.beginPath(); x.moveTo(L, Y(v)); x.lineTo(w - R, Y(v)); x.stroke(); } x.fillStyle = css('slate-400'); x.textAlign = 'right'; x.fillText(num(v), L - 7, Y(v) + 4); });
        // ore sotto: «ora» a destra se il grafico arriva al presente
        x.fillStyle = css('slate-400'); x.textAlign = 'center';
        const k = w < 420 ? 4 : 6;
        for (let i = 0; i <= k; i++) { const t = o.t0 + (o.t1 - o.t0) * i / k, left = (o.t1 - t) / 1000; const s = !o.rel ? hm(t) : i === k ? 'ora' : left < 120 ? `−${Math.round(left)} s` : `−${Math.round(left / 60)} min`; x.fillText(s, Math.max(L + 14, Math.min(w - 18, X(t))), h - 5); }
        x.save(); x.beginPath(); x.rect(L, 0, w - L - R + 2, h - B + 1); x.clip();
        x.strokeStyle = css('slate-500'); x.lineWidth = 1; x.setLineDash([2, 4]);
        (o.marks || []).forEach(t => { if (t < o.t0 || t > o.t1) return; x.beginPath(); x.moveTo(X(t), T); x.lineTo(X(t), h - B); x.stroke(); });
        x.setLineDash([]); x.lineJoin = 'round'; x.lineCap = 'round';
        o.series.forEach(s => {
            x.strokeStyle = s.color; x.lineWidth = 2; x.setLineDash(s.dash || []); x.beginPath();
            let pen = false, last = 0, lone = null;
            const end = () => { if (lone) { x.moveTo(lone[0] - 1, lone[1]); x.lineTo(lone[0] + 1, lone[1]); lone = null; } };
            o.pts.forEach(p => {
                if (p.t < o.t0 - 200000 || p.t > o.t1) return;
                const v = s.get(p);
                if (!ok(v)) { end(); pen = false; return; }
                const px = X(p.t), py = Y(Math.max(o.lo, Math.min(o.hi, v)));
                if (pen && p.t - last <= 200000) { x.lineTo(px, py); lone = null; } else { end(); x.moveTo(px, py); lone = [px, py]; }
                pen = true; last = p.t;
            });
            end(); x.stroke();
        });
        x.restore(); x.setLineDash([]);
        if (ok(o.cross)) {
            let p = null; o.pts.forEach(q => { if (q.t >= o.t0 && q.t <= o.t1 && (!p || Math.abs(q.t - o.cross) < Math.abs(p.t - o.cross))) p = q; });
            if (p) {
                x.strokeStyle = css('slate-300'); x.lineWidth = 1; x.beginPath(); x.moveTo(X(p.t), T); x.lineTo(X(p.t), h - B); x.stroke();
                o.series.forEach(s => { const v = s.get(p); if (!ok(v)) return; x.beginPath(); x.arc(X(p.t), Y(Math.max(o.lo, Math.min(o.hi, v))), 4.5, 0, 7); x.fillStyle = s.color; x.fill(); x.strokeStyle = css('slate-950'); x.lineWidth = 2; x.stroke(); });
            }
            return p;
        }
        return null;
    }

    // ================================================================ pannello
    /**
     * o: { el, plugin, powerPlugin, store, speed, http, native, version, inSnapshot(), confirm, contourLayer(L) }
     */
    function createPanel(o) {
        const el = o.el, plugin = o.plugin || null, store = o.store;
        const cfg = load();
        const st = { open: false, visible: false, scan: null, meta: null, pos: null, hist: [], status: null, statusAt: 0, perm: null, sel: null, sess: null, sessPath: null, masts: null, mastsInfo: '', online: {}, pick: null, cross: {}, phone: null, test: null, pathKey: '', more: 30, busy: '', store };
        let map = null, L = null, ticker = null, pumping = false, sayTimer = null, lastFile = 0;
        const handles = [];
        const recording = () => !!(st.status && st.status.active);
        const $ = id => el.querySelector('#' + id);
        const ask = o.confirm || (t => root.confirm(t));

        function load() {
            let c = null;
            try { c = JSON.parse(root.localStorage.getItem(KEY) || 'null'); } catch (e) { /* predefinite */ }
            const raw = c && typeof c === 'object' ? c : null;
            c = Object.assign({}, DEFAULTS, raw || {});
            // fino alla 3.24 i livelli erano una scelta unica (spenta, esagoni, gradiente) più il percorso nel menù della mappa
            if (!('vMis' in (raw || {})) && raw) { const hex = c.hex || c.cov === 'hex', dots = c.path !== false; c.vMis = hex || dots; c.mHex = !!hex; c.mDots = dots || !hex; c.vEst = c.cov === 'field'; }
            ['hex', 'cov', 'path', 'sectors'].forEach(k => delete c[k]); if (c.reachMode !== 'hear') c.reachMode = 'use'; if (!c.mDots && !c.mHex) c.mDots = true;
            c.rec = clampRec(c.rec); c.series = Object.assign({}, DEFAULTS.series, c.series);
            if (!VIEWS.some(v => v[0] === c.view)) c.view = 'misura';
            if (!plugin && !(root.localStorage.getItem(KEY) || '').includes('"view"')) c.view = 'vel';   // sul sito si parte da ciò che funziona
            return c;
        }
        function keep() { try { root.localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* solo per questa sessione */ } }
        function pushSettings() { if (plugin) plugin.saveSettings({ settings: cfg.rec, link: cfg.link }).catch(() => {}); }

        /** Cambia solo ciò che è diverso, lasciando al loro posto pulsanti e campi: un tocco a cavallo di un aggiornamento non va perso */
        const last = new WeakMap();
        function set(id, html) {
            const e = typeof id === 'string' ? $(id) : id;
            if (!e || last.get(e) === html) return false;
            last.set(e, html);
            const t = doc.createElement('template'); t.innerHTML = html;
            patch(e, t.content);
            return true;
        }
        function patch(from, to) {
            const a = [...from.childNodes], b = [...to.childNodes];
            b.forEach((n, i) => {
                const o0 = a[i];
                if (!o0) { from.appendChild(n); return; }
                if (o0.nodeType !== n.nodeType || o0.nodeName !== n.nodeName || (n.nodeType === 1 && (o0.id !== n.id || o0.getAttribute('data-act') !== n.getAttribute('data-act')))) { from.replaceChild(n, o0); return; }
                if (n.nodeType !== 1) { if (o0.nodeValue !== n.nodeValue) o0.nodeValue = n.nodeValue; return; }
                [...o0.attributes].forEach(x => { if (!n.hasAttribute(x.name)) o0.removeAttribute(x.name); });
                [...n.attributes].forEach(x => { if (o0.getAttribute(x.name) !== x.value) o0.setAttribute(x.name, x.value); });
                patch(o0, n);
            });
            a.slice(b.length).forEach(n => n.remove());
        }
        function say(t, ms) { clearTimeout(sayTimer); set('cSay', t ? `<div class="text-sm text-amber-200 bg-amber-950/40 border border-amber-700 rounded-xl px-3 py-2">${esc(t)}</div>` : ''); if (t) sayTimer = setTimeout(() => set('cSay', ''), ms || 7000); }

        // ------------------------------------------------------------ struttura
        el.innerHTML = `<div id="cHead"></div><div id="cMenu"></div><div id="cSay" aria-live="polite"></div><div id="cNeed"></div>${VIEWS.map(([k]) => `<div id="v_${k}" class="space-y-3 hidden"></div>`).join('')}<input id="cFile" type="file" accept=".json,application/json" class="hidden">`;
        el.classList.add('space-y-3');
        $('v_misura').innerHTML = `${card('<div id="mTop"></div><div id="mGauge" class="max-w-md mx-auto"></div><div id="mSub" class="text-center text-sm text-slate-300"></div><div id="mSpark" class="mt-2 max-w-xl mx-auto"></div>')}<div id="mNr"></div><div id="mTiles"></div><div id="mNeigh"></div>`;
        $('v_celle').innerHTML = '<div id="cMain"></div><div id="cExtra" class="space-y-2"></div><div id="cNbHead"></div><div id="cNb" class="grid gap-2 lg:grid-cols-2"></div>';
        $('v_mappa').innerHTML = `<div id="cRec" class="space-y-3"></div><div id="cCov"></div><div id="cMapBox" class="sg-cellmap"><div id="cMap" class="sg-fs-grow w-full rounded-xl border border-slate-700 z-0" style="height:min(62vh,460px)"></div></div><div id="cMapInfo"></div><div id="cSel"></div><div id="cBest"></div>
            <div class="grid gap-3 lg:grid-cols-2 lg:items-start">${fold('cSites', '📡 Antenne trovate')}${fold('cSess', '📂 Rilevamenti salvati')}${plugin ? fold('cSet', '⚙️ Profilo e impostazioni') : ''}${fold('cNet', '🌍 Fonti online')}${fold('cArch', '💾 Archivio: esporta e importa')}</div>`;
        $('v_grafici').innerHTML = `<div id="gRange"></div>${card('<div id="g1Head"></div><canvas id="g1" class="w-full block mt-1 touch-pan-y" style="height:230px"></canvas><div id="g1Leg"></div>')}${card('<div id="g2Head"></div><canvas id="g2" class="w-full block mt-1 touch-pan-y" style="height:180px"></canvas><div id="g2Leg"></div>')}<div id="gTable"></div>`;
        $('v_vel').innerHTML = `${card('<div id="sNums"></div><canvas id="sChart" class="w-full block mt-3" style="height:110px"></canvas><div id="sMore"></div><div id="sCtl" class="mt-3 space-y-2"></div>')}<div id="sList" class="space-y-2"></div>`;
        $('v_stat').innerHTML = '<div id="tBox" class="space-y-3"></div>';
        $('v_crono').innerHTML = '<div id="kFilter"></div><div id="kBox" class="space-y-2"></div>';
        $('v_tel').innerHTML = '<div id="pBox" class="space-y-3"></div>';

        // ------------------------------------------------------------ profilo del rilevamento (predefiniti e personali, sg-profiles.js)
        const fieldBoxes = new Map();   // dove sono mostrati i campi → cosa fare dopo una modifica
        let profileBar = null;
        const changed = () => { keep(); pushSettings(); renderRec(); renderSettings(); };
        const recSummary = r => `Una lettura ogni ${r.everyS} s${r.minM ? `, almeno ${r.minM} m` : ''} · ${r.slowStill ? 'rallenta da fermo' : 'non rallenta da fermo'} · ${[r.minBattery ? `stop sotto il ${r.minBattery}%` : '', r.maxHours ? `dopo ${r.maxHours} ore` : ''].filter(Boolean).join(' o ') || 'nessuno stop automatico'}`;
        const profile = Pr.adapter({
            kind: 'cells', presets: Pr.CELL_PRESETS, get: () => cfg.rec, set: s => { cfg.rec = clampRec(s); changed(); }, locked: recording,
            preset: k => Object.assign({}, cfg.rec, Pr.presetValues(Pr.CELL_PRESETS[k])), summary: recSummary,
            pick: s => { const o2 = {}, r = clampRec(s); Object.keys(LIMITS).concat(['slowStill', 'alert', 'keepAwake']).forEach(k => { o2[k] = r[k]; }); return o2; },
        });
        /** Un valore cambiato a mano: il profilo tuo resta scelto, altrimenti si guarda se coincide con un preset */
        function edit(patch) { const r = clampRec(Object.assign({}, cfg.rec, patch)); r.profile = profile.user() ? profile.key() : Pr.matchCells(r); cfg.rec = r; changed(); if (profileBar) profileBar.render(); fieldBoxes.forEach(fn => { if (fn) fn(); }); }
        if ($('cSet')) { const d = doc.createElement('div'); d.id = 'cProf'; d.className = 'px-3 pb-3'; $('cSet').before(d); profileBar = Pr.bar(d, profile, { id: 'cProfile' }); fieldBoxes.set($('cSet'), null); }
        /** Il rilevamento fa parte di una registrazione insieme al percorso GPS */
        const together = () => { const s = st.status, t = o.track && s && s.active && s.linked ? o.track() : null; return t && t.linked ? t : null; };

        // ------------------------------------------------------------ testata e menu
        const siteName = s => (s ? s.name || `Antenna ${s.id}` : '');
        function keyInfo(k) {
            const p = String(k || '').split('.').map(Number);
            if (p.length < 4) return null;
            const c = { gen: p[0], mcc: k.split('.')[1], mnc: k.split('.')[2], cid: p[p.length - 1], tac: p[0] === 2 ? p[3] : NaN };
            c.lcid = p[0] === 4 ? c.cid % 256 : p[0] === 5 ? c.cid % 4096 : p[0] === 3 ? c.cid % 65536 : c.cid;
            const sk = C.siteKey(c), s = store.site(sk);
            return { site: sk, name: s ? siteName(s) : `Antenna ${C.siteId(sk)}`, sector: C.sectorLabel(c) };
        }
        const label = s => { const t = s ? C.netLabel(s.net, s.serving) : '—'; return t === 'LTE' && st.meta && st.meta.ca ? 'LTE+' : t; };
        function renderHead() {
            const s = st.scan, c = s && s.serving, m = st.meta || {};
            if (!plugin) { set('cHead', ''); return; }
            const rec = st.status && st.status.active;
            set('cHead', `<div data-ib class="flex items-center gap-2 sm:gap-3 bg-slate-900/60 border border-slate-700 rounded-xl px-3 py-2.5">
                <span ${I(['net', 'h', c ? c.gen : 0], esc(c ? label(s) : '—'))} class="px-2 py-1 rounded-lg text-[15px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40">${esc(c ? label(s) : '—')}</span>
                <div class="min-w-0 flex-1"><div ${c ? I(['operator', 'h', c.gen], esc(m.operator || C.operator(c.mcc, c.mnc) || m.simOperator || '—')) : ''} class="text-[15px] font-bold text-slate-100 leading-tight break-words">${esc(c ? m.operator || C.operator(c.mcc, c.mnc) || m.simOperator || 'Rete mobile' : s ? 'Nessun segnale' : st.perm === false || (st.status && st.status.available === false) ? 'Rete mobile' : 'Lettura in corso…')}</div>
                <div class="text-xs text-slate-400">${s ? [say1(['data', 'h'], `dati ${s.data === 0 ? 'spenti' : 'attivi'}`), say1(['roam', 'h'], m.roaming ? 'in roaming' : 'nessun roaming')].join(' · ') : ''}</div>${rec ? `<div class="text-xs text-slate-300">${st.status.paused ? '⏸ rilevamento in pausa' : '🔴 rilevamento in corso'}</div>` : ''}</div>
                <span ${c ? I(['power', 'h', c.gen, c.dbm], unit(c.dbm, 'dBm')) : ''} class="flex">${bars(c ? c.lvl : NaN, 26)}</span>${c ? why() : ''}</div>`);
        }
        function renderMenu() {
            set('cMenu', `<div class="grid grid-cols-4 lg:grid-cols-8 gap-1.5" role="tablist">${VIEWS.map(([k, i, n]) => `<button type="button" role="tab" data-act="view" data-v="${k}" aria-selected="${cfg.view === k}" class="rounded-xl border py-2 px-0.5 text-center transition ${cfg.view === k ? 'bg-blue-400 border-blue-400 text-slate-950 font-bold' : 'bg-slate-900/70 border-slate-700 text-slate-300'}"><span class="block text-lg leading-none">${i}</span><span class="block text-xs mt-1 leading-tight">${n}</span></button>`).join('')}</div>`);
        }
        const LIVE = ['misura', 'celle', 'grafici', 'mappa'];
        /** Cosa manca per leggere le celle: app Android, permesso, posizione accesa */
        function renderNeed() {
            let h = '';
            const v = cfg.view, box = (i, t, d, b) => card(`<div class="flex items-start gap-3"><span class="text-2xl">${i}</span><div class="flex-1 min-w-0"><div class="text-sm font-semibold text-slate-100">${t}</div><div class="text-sm text-slate-300 mt-0.5">${d}</div>${b ? `<div class="mt-2">${b}</div>` : ''}</div></div>`);
            if (!plugin) {
                if (['misura', 'celle', 'grafici', 'tel'].includes(v)) h = box('📱', 'Serve l’app Android', 'Un sito non può leggere le celle e la SIM del telefono: questa pagina funziona nell’app SkyGuardian per Android. Qui sul sito trovi la prova di velocità e, aprendo un archivio esportato dall’app, antenne, statistiche e cronologia.');
                else if (['mappa', 'stat', 'crono'].includes(v) && store.S.loaded && store.empty()) h = box('💾', 'Apri un archivio dell’app', 'Nell’app Android: Reti mobili → Antenne → «Archivio: esporta e importa» → «Archivio completo». Poi aprilo qui: resta in questo browser, non viene inviato a nessuno.', btn('import', '📂 Scegli il file'));
            } else if (LIVE.includes(v)) {
                if (st.status && st.status.available === false) h = box('📵', 'Questo dispositivo non ha la rete mobile', 'Restano disponibili la prova di velocità e l’archivio importato.');
                else if (st.perm === false) h = box('📍', 'Serve il permesso «Posizione»', `Android mostra le celle solo alle app con la posizione precisa. Le letture restano sul telefono.${st.status && st.status.coarse ? ' Ora è consentita solo quella approssimativa: scegli «Precisa».' : ''}`, btn('allow', 'Consenti') + ' ' + btn('app-settings', 'Impostazioni dell’app'));
                else if (st.meta && st.meta.locationOn === false) h = box('📍', 'La posizione del telefono è spenta', 'Con la posizione spenta Android non comunica le celle.', btn('loc-settings', 'Accendi la posizione'));
            }
            set('cNeed', h);
            return !!h;
        }

        // ------------------------------------------------------------ misuratore
        let gaugeAngle = null;
        function gauge(c) {
            const gen = c ? c.gen : 4, [lo, hi] = C.SCALE[gen], lim = C.LIMITS[gen], W = 320, R = 128, cx = 160, cy = 146, th = 20, sc = scale(), v = c ? c.dbm : NaN;
            const A = x => Math.PI * (1 - (x - lo) / (hi - lo)), P = (x, r) => [cx + r * Math.cos(A(x)), cy - r * Math.sin(A(x))].map(n => n.toFixed(1)).join(' ');
            const e = [lo, ...lim, hi], lv = ok(v) ? C.level(gen, v) : -1; let s = '';
            for (let i = 0; i < 5; i++) s += `<path d="M ${P(e[i] + (i ? 0.45 : 0), R)} A ${R} ${R} 0 0 1 ${P(e[i + 1] - (i < 4 ? 0.45 : 0), R)}" fill="none" stroke="${sc[i]}" stroke-width="${th}" opacity="${i === lv ? 1 : 0.32}"/>`;
            const step = hi - lo > 70 ? 20 : 10;
            for (let t = Math.ceil(lo / 10) * 10; t <= hi; t += 10) {
                const bigT = (t - Math.ceil(lo / 10) * 10) % step === 0;
                s += `<path d="M ${P(t, R - th / 2 - 3)} L ${P(t, R - th / 2 - (bigT ? 9 : 6))}" stroke="${css('slate-500')}" stroke-width="1.2"/>`;
                if (bigT) { const [x, y] = P(t, R - th / 2 - 21 - 6 * Math.abs(Math.cos(A(t)))).split(' '); s += `<text x="${x}" y="${Math.min(+y + 4, cy + 1)}" text-anchor="middle" font-size="11.5" fill="${css('slate-400')}">${num(t)}</text>`; }
            }
            const shown = ok(v) ? Math.max(lo, Math.min(hi, v)) : lo, turn = (shown - lo) / (hi - lo) * 180;
            const from = gaugeAngle === null ? turn : gaugeAngle;
            s += `<g id="mNeedle" style="transform-origin:${cx}px ${cy}px;transform:rotate(${from}deg);transition:transform .5s ease-out${ok(v) ? '' : ';display:none'}"><polygon points="${cx - R + th / 2 + 1},${cy} ${cx - R - th / 2 - 9},${cy - 7} ${cx - R - th / 2 - 9},${cy + 7}" fill="${css('slate-100')}" stroke="${css('slate-950')}" stroke-width="2"/></g>`;
            s += `<text x="${cx}" y="${cy - 26}" text-anchor="middle" font-size="${ok(v) ? 60 : 24}" font-weight="700" fill="${css('slate-100')}">${ok(v) ? num(v) : c ? 'Non comunicata' : 'Nessun segnale'}</text>`;
            s += `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="16" fill="${css('slate-300')}">${ok(v) ? `dBm · <tspan font-weight="700">${C.LEVEL_NAMES[lv]}</tspan>` : ''}</text>`;
            if (set('mGauge', `<svg ${c ? I(['power', 's', gen, v], unit(v, 'dBm')) : ''} viewBox="0 0 ${W} ${cy + 14}" class="w-full block" font-family="inherit" role="img" aria-label="${ok(v) ? `${v} dBm, ${C.LEVEL_NAMES[lv]}` : 'nessun segnale'}">${s}</svg>`)) { gaugeAngle = turn; const n = $('mNeedle'); if (n) requestAnimationFrame(() => requestAnimationFrame(() => { n.style.transform = `rotate(${turn}deg)`; })); }
        }
        function spark() {
            const now = Date.now(), pts = st.hist.filter(p => p.t > now - 62000 && ok(p.p));
            if (pts.length < 2) return '<div class="text-xs text-slate-400 text-center">Il grafico dell’ultimo minuto compare tra qualche secondo.</div>';
            const lo = Math.min(...pts.map(p => p.p)) - 4, hi = Math.max(...pts.map(p => p.p)) + 4, W = 320, H = 46, X = t => 2 + (t - (now - 60000)) / 60000 * (W - 10), Y = v => 4 + (hi - v) / (hi - lo) * (H - 8), e = pts[pts.length - 1];
            const jump = hi - lo - 8; return `<div ${I(['last60', 's', 0, jump], `da ${num(lo + 4)} a ${num(hi - 4)} dBm`, 'Nell’ultimo minuto')} class="text-xs text-slate-400 flex justify-between"><span>Ultimi 60 secondi</span><span>da ${num(lo + 4)} a ${num(hi - 4)} dBm</span></div><svg viewBox="0 0 ${W} ${H}" class="w-full block"><path d="M ${pts.map(p => X(Math.max(p.t, now - 60000)).toFixed(1) + ' ' + Y(p.p).toFixed(1)).join(' L ')}" fill="none" stroke="${css('accent-400')}" stroke-width="2" stroke-linejoin="round"/><circle cx="${X(e.t).toFixed(1)}" cy="${Y(e.p).toFixed(1)}" r="4" fill="${css('accent-400')}" stroke="${css('slate-950')}" stroke-width="2"/></svg>`;
        }
        /** Distanza dall'antenna: dal tempo di risposta se il modem lo comunica davvero, altrimenti dalla posizione stimata */
        function distance(c) {
            const t = ok(c.ta) && (c.ta > 0 || store.trust) ? C.taRange(c.gen, c.ta) : null;
            if (t) return [`${t[1] < 1000 ? `${Math.round(t[0] / 10) * 10}–${Math.round(t[1] / 10) * 10} m` : `${num(t[0] / 1000, 1)}–${num(t[1] / 1000, 1)} km`}`, 'dal tempo di risposta', (t[0] + t[1]) / 2];
            const s = store.site(C.siteKey(c)), p = position();
            if (s && p && ok(s.lat)) return [dist(C.distanceM(p, s)), s.fix ? 'posizione confermata' : 'posizione stimata', C.distanceM(p, s)];
            return ['—', 'non comunicata'];
        }
        const pwText = c => `${num(C.powerPw(c.dbm), C.powerPw(c.dbm) < 0.1 ? 4 : 2)} pW`;
        const HINT = () => (!plugin && root.matchMedia && root.matchMedia('(pointer: fine)').matches ? 'Clic destro su una voce per sapere cosa significa.' : 'Tieni premuto su una voce per sapere cosa significa.');
        const qText = q => (ok(q) ? FEM[C.qLevel(q)] : 'non comunicata'), sText = s => (ok(s) ? C.LEVEL_NAMES[C.snrLevel(s)] : 'non comunicato');
        const bandSub = c => [ok(c.mhz) ? `${c.mhz} MHz` : '', ok(c.bw) ? `largh. ${num(c.bw / 1000, c.bw % 1000 ? 1 : 0)}` : ''].filter(Boolean).join(' · ');
        function renderMisura() {
            const s = st.scan, c = s && s.serving;
            set('mTop', `<div class="flex items-center mb-1"><span class="w-10 shrink-0"></span><span class="flex-1 text-xs text-slate-400 text-center">Cella in uso · potenza ${c ? C.POWER_NAME[c.gen] : ''}</span>${c ? why() : '<span class="w-10 shrink-0"></span>'}</div>`);
            gauge(c);
            set('mSub', c && ok(c.dbm) ? `${say1(['asu', 's', c.gen, C.asu(c.gen, c.dbm)], `ASU ${num(C.asu(c.gen, c.dbm))}`)} · ${say1(['pw', 's', c.gen, C.powerPw(c.dbm)], pwText(c))}` : s && !c ? 'Il telefono non è agganciato a nessuna cella' : '');
            set('mSpark', c ? spark() : '');
            const nr = s ? s.extra.filter(x => x.gen === 5)[0] : null;
            set('mNr', nr && ok(nr.dbm) ? card(`<div ${I(['nr5', 'n', 5, nr.dbm], unit(nr.dbm, 'dBm'))} class="flex items-center gap-3">${dot(scale()[nr.lvl])}<div class="flex-1 min-w-0"><div class="text-sm font-bold text-slate-100">5G aggiunta${nr.band ? ` · ${esc(nr.band)}` : ''}</div><div class="text-xs text-slate-400">${say1(['qual', 'n', 5, nr.q], `SS-RSRQ ${unit(nr.q, 'dB')}`)} · ${say1(['snr', 'n', 5, nr.snr], `SS-SINR ${unit(nr.snr, 'dB')}`)}${ok(nr.pci) ? ` · ${say1(['phys', 'n', 5], `PCI ${code(nr.pci)}`)}` : ''}</div></div><div class="text-right"><b class="text-xl text-slate-100 tabular-nums">${num(nr.dbm)}</b><div class="text-xs text-slate-400">dBm · ${C.LEVEL_NAMES[nr.lvl]}</div></div>${why()}</div>`) : '');
            if (!c) { set('mTiles', ''); } else {
                const d = distance(c), k = C.siteKey(c), site = k ? store.site(k) : null;
                set('mTiles', `<div data-ib><div class="flex items-center gap-2 px-1 mb-1.5"><span class="flex-1 text-sm text-slate-300">${HINT()}</span>${why()}</div><div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">${kv('Banda', esc(c.band || '—'), bandSub(c), ['band', 's', c.gen, c.mhz])}${kv('Antenna', esc(site && site.name ? site.name : k ? C.siteId(k) : '—'), C.sectorLabel(c) ? say1(['cell', 's', c.gen], C.sectorLabel(c)) : '', ['site', 's', c.gen])}${kv('Distanza', d[0], d[1], ['dist', 's', c.gen, d[2]])}${kv(`Qualità ${C.QUAL_NAME[c.gen] || ''}`, unit(c.q, 'dB'), qText(c.q), ['qual', 's', c.gen, c.q])}${kv(`Disturbo ${C.SNR_NAME[c.gen] || 'SNR'}`, unit(c.snr, 'dB'), sText(c.snr), ['snr', 's', c.gen, c.snr])}${kv(c.gen === 3 ? 'PSC' : c.gen === 2 ? 'BSIC' : 'PCI', code(c.pci), say1(['area', 's', c.gen], `${c.gen >= 4 ? 'TAC' : 'LAC'} ${code(c.tac)}`), ['phys', 's', c.gen])}</div></div>`);
            }
            const nb = s ? s.neigh.filter(x => ok(x.dbm)) : [], sc = scale();
            set('mNeigh', s ? card(`${title('Vicine più forti', plural(nb.length, 'in vista', 'in vista'), nb.length)}<div class="mt-2">${nb.slice(0, 6).map((x, i) => { const [lo, hi] = C.SCALE[x.gen]; return `<div ${I(['neigh', nbKey(x), x.gen, x.dbm], unit(x.dbm, 'dBm'))} class="flex items-center gap-2 text-sm min-h-[28px]"><span class="w-4 text-slate-400">${i + 1}</span><span class="w-28 text-slate-200 whitespace-nowrap">PCI ${code(x.pci)} <span class="text-slate-400">${esc(x.band || C.TECH[x.gen])}</span></span><span class="flex-1 h-2.5 rounded-full bg-slate-800 overflow-hidden"><i class="block h-full rounded-full" style="width:${Math.max(3, Math.min(100, (x.dbm - lo) / (hi - lo) * 100)).toFixed(0)}%;background:${sc[x.lvl]}"></i></span><b class="w-11 text-right tabular-nums text-slate-100">${num(x.dbm)}</b></div>`; }).join('') || '<div class="text-sm text-slate-400">Nessuna cella vicina comunicata dal telefono.</div>'}</div>`) : '');
        }

        // ------------------------------------------------------------ celle
        const nbKey = x => `v${x.gen}.${code(x.arfcn)}.${code(x.pci)}`;
        const codeName = c => (c.gen === 4 ? 'ECI' : c.gen === 5 ? 'NCI' : 'CID');
        /** w: di quale cella si parla (in uso, aggiunta, altra SIM), così la spiegazione segue il valore giusto */
        function details(c, brief, w) {
            const g = c.gen, i = (id, v) => [id, w, g, v], list = [['Rete (MCC-MNC)', esc(c.plmn && c.plmn[0] ? c.plmn.join('-') : '—'), i('plmn')], [g >= 4 ? 'TAC' : 'LAC', code(c.tac), i('area')], [codeName(c), code(c.cid), i('cid')], g >= 4 && [g === 4 ? 'Antenna (eNB)' : 'Antenna (gNB, 24 bit)', code(c.enb), i('site')], g === 3 && ['RNC', code(c.rnc), i('rnc')], ['Numero cella (LCID)', code(c.lcid), i('cell')],
                [g === 3 ? 'PSC' : g === 2 ? 'BSIC' : 'PCI', code(c.pci), i('phys')], g >= 4 && ['NID', c.nid ? c.nid.join('/') : '—', i('nid')], [g === 4 ? 'EARFCN' : g === 5 ? 'NR-ARFCN' : g === 3 ? 'UARFCN' : 'ARFCN', code(c.arfcn), i('chan')], ['Banda', esc([c.band, ok(c.mhz) ? c.mhz + ' MHz' : ''].filter(Boolean).join(' · ') || '—'), i('band', c.mhz)], ok(c.freq) && ['Frequenza', unit(c.freq, 'MHz', 1), i('freq', c.freq)], ['Larghezza', ok(c.bw) ? unit(c.bw / 1000, 'MHz', c.bw % 1000 ? 1 : 0) : '—', i('width', c.bw / 1000)],
                [C.POWER_NAME[g], unit(c.dbm, 'dBm'), i('power', c.dbm)], C.QUAL_NAME[g] && [C.QUAL_NAME[g], unit(c.q, 'dB'), i('qual', c.q)], C.SNR_NAME[g] && [C.SNR_NAME[g], unit(c.snr, 'dB', c.snr % 1 ? 1 : 0), i('snr', c.snr)], g < 5 && ['RSSI', unit(c.rssi, 'dBm'), i('rssi', c.rssi)], ['ASU', num(C.asu(g, c.dbm)), i('asu', C.asu(g, c.dbm))], ['Potenza', ok(c.dbm) ? pwText(c) : '—', i('pw', C.powerPw(c.dbm))],
                g >= 4 && ['CQI', code(c.cqi), i('cqi', c.cqi)], (g === 4 || g === 2) && ['TA (tempo di risposta)', code(c.ta), i('ta', c.ta)], g === 5 && ok(c.csiP) && ['CSI-RSRP', unit(c.csiP, 'dBm'), i('csip', c.csiP)], g === 5 && ok(c.csiQ) && ['CSI-RSRQ', unit(c.csiQ, 'dB'), i('csiq', c.csiQ)], g === 5 && ok(c.csiS) && ['CSI-SINR', unit(c.csiS, 'dB'), i('csis', c.csiS)], ['Età del dato', ok(c.age) ? (c.age < 1000 ? 'meno di 1 s' : unit(c.age / 1000, 's')) : '—', i('age', c.age / 1000)]];
            return pairs(brief ? list.filter(r => r && r[1] !== '—') : list, 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6');
        }
        function mainCard(c, head, w, id) {
            const open = true;
            // 5G di cui il telefono dà solo la potenza: si mostra con l'antenna 4G con cui lavora
            const main = st.scan && st.scan.serving, host = !!C.hostedKey(c, main), k = C.siteKey(host ? main : c), s = k ? store.site(k) : null, name = k ? esc(s ? siteName(s) : 'Antenna ' + C.siteId(k)) : '';
            return card(`<div class="flex items-center gap-3"><div ${I([id || 'power', w, c.gen, c.dbm], unit(c.dbm, 'dBm'))} class="flex-1 min-w-0 flex items-center gap-3">${dot(ok(c.lvl) ? scale()[c.lvl] : css('slate-600'), 'h-11')}<div class="flex-1 min-w-0"><div class="text-[15px] font-bold text-slate-100">${head} · ${C.TECH[c.gen]} ${esc(c.band)}</div><div class="text-xs text-slate-400">${host ? `insieme al 4G di ${name}` : k ? `${name} · ${C.sectorLabel(c)}` : 'codice dell’antenna non comunicato'}</div></div><div class="text-right"><div class="text-2xl font-bold text-slate-100 tabular-nums">${num(c.dbm)}</div><div class="text-xs text-slate-400">dBm${ok(c.lvl) ? ' · ' + C.LEVEL_NAMES[c.lvl] : ''}</div></div></div>${why()}</div>${open ? details(c, host, w) : ''}${open && host ? `<div class="text-sm text-slate-300 mt-3">Il telefono comunica solo la potenza di questo 5G, non il codice, il canale e la banda. Sulla mappa lo trovi sull’antenna 4G con cui lavora: di solito è la stessa, ma non è detto.</div>` : ''}${open && s ? `<div class="mt-3">${btn('site', '🗺️ Vedi l’antenna sulla mappa', `data-k="${esc(k)}"`)}</div>` : ''}`);
        }
        function renderCelle() {
            const s = st.scan, c = s && s.serving;
            set('cMain', c ? `<div class="text-sm text-slate-300 px-1 mb-1.5">${HINT()}</div>${mainCard(c, 'In uso', 's')}` : s ? card('<div class="text-sm text-slate-300">Nessuna cella in uso: il telefono è senza segnale.</div>') : '');
            set('cExtra', s ? s.extra.map((x, i) => mainCard(x, x.gen === 5 ? '5G aggiunta' : 'Aggregata', 'x' + i, x.gen === 5 ? 'nr5' : 'agg')).concat(s.other.map((x, i) => mainCard(x, 'Altra SIM', 'o' + i, 'sim2'))).join('') : '');
            const nb = s ? s.neigh.slice() : [], p = position();
            if (cfg.sort === 'band') nb.sort((a, b) => (a.gen - b.gen) || (a.arfcn - b.arfcn) || (b.dbm - a.dbm));
            set('cNbHead', s ? `<div class="flex flex-wrap items-center justify-between gap-2 px-1"><b class="text-sm text-slate-100">Vicine (${nb.length})</b><div class="flex items-center gap-2 flex-1 min-w-0 basis-60 max-w-xs"><div class="flex-1 min-w-0">${seg('sort', [['dbm', 'Più forti'], ['band', 'Per banda']], cfg.sort)}</div>${nb.length ? why('#cNb') : ''}</div></div>` : '');
            const sc = scale();
            set('cNb', nb.map(x => { const r = store.knownNeighbour(x, p), site = r && store.site(r.site); return `<div ${I(['neigh', nbKey(x), x.gen, x.dbm], unit(x.dbm, 'dBm'))} ${site ? `data-act="site" data-k="${esc(site.k)}" role="button" tabindex="0"` : ''} class="bg-slate-900/60 border border-slate-700 rounded-xl px-3 py-2 flex items-center gap-2.5 ${site ? 'cursor-pointer' : ''}">${dot(ok(x.lvl) ? sc[x.lvl] : css('slate-600'))}<div class="flex-1 min-w-0"><div class="text-sm font-semibold text-slate-100">${C.TECH[x.gen]} ${esc(x.band)} · ${x.gen === 3 ? 'PSC' : x.gen === 2 ? 'BSIC' : 'PCI'} ${code(x.pci)}</div><div class="text-xs text-slate-400">${site ? `📡 ${esc(siteName(site))} · ${C.sectorLabel({ gen: r.gen, lcid: keyLcid(r) })}` : 'antenna non ancora riconosciuta'} · ${say1(['chan', nbKey(x), x.gen], `canale ${code(x.arfcn)}`)}</div></div><div class="text-right shrink-0"><div class="text-lg font-bold text-slate-100 tabular-nums leading-tight">${num(x.dbm)}</div><div class="text-xs text-slate-400">${ok(x.q) ? say1(['qual', nbKey(x), x.gen, x.q], `${num(x.q)} dB`) : ''}</div></div></div>`; }).join('') || (s ? '<div class="text-sm text-slate-400 px-1">Il telefono non comunica celle vicine in questo momento.</div>' : ''));
        }
        const keyLcid = r => (r.gen === 4 ? r.cid % 256 : r.gen === 5 ? r.cid % 4096 : r.gen === 3 ? r.cid % 65536 : r.cid);

        // ------------------------------------------------------------ grafici
        const RANGES = [[2, '2 min'], [10, '10 min'], [60, '1 ora'], [0, 'Tutto']];
        const VIOLET = () => (light() ? '#6d28d9' : '#c4b5fd'), PINK = () => (light() ? '#be185d' : '#f9a8d4');
        function chartWindow() {
            const now = Date.now(), pts = st.hist;
            if (+cfg.range) return [now - cfg.range * 60000, now, true];
            return [pts.length ? Math.min(pts[0].t, now - 60000) : now - 60000, now, false];
        }
        function renderGrafici() {
            set('gRange', seg('range', RANGES, cfg.range));
            const [t0, t1, rel] = chartWindow(), pts = st.hist.filter(p => p.t >= t0 - 200000), gen = st.scan && st.scan.serving ? st.scan.serving.gen : 4;
            const has = f => pts.some(p => p.t >= t0 && ok(p[f])), line = (c, dash) => `<svg width="22" height="10" class="inline-block align-middle"><path d="M1 5H21" stroke="${c}" stroke-width="2.5" ${dash ? 'stroke-dasharray="4 3"' : ''}/></svg>`;
            const P = [{ name: 'in uso', i: ['power', gen], get: p => p.p, color: css('accent-400') }, { name: 'vicina più forte', i: ['neigh', gen], get: p => p.nb, color: css('slate-400') }];
            if (has('p5') && cfg.series.nr) P.push({ name: '5G aggiunta', i: ['nr5', 5], get: p => p.p5, color: PINK() });
            if (has('rssi') && cfg.series.rssi) P.push({ name: 'RSSI', i: ['rssi', gen], get: p => p.rssi, color: VIOLET(), dash: [5, 4] });
            const vals = pts.filter(p => p.t >= t0).flatMap(p => P.map(s => s.get(p)).filter(ok)), lo = Math.min(-120, Math.floor((Math.min(...vals, -115) - 3) / 10) * 10), hi = Math.max(-60, Math.ceil((Math.max(...vals, -65) + 3) / 10) * 10);
            const ticks = []; for (let v = hi; v >= lo; v -= 20) ticks.push(v);
            const marks = []; for (let i = 1; i < pts.length; i++) if (pts[i].key && pts[i - 1].key && pts[i].key !== pts[i - 1].key) marks.push(pts[i].t);
            const a = plot($('g1'), { t0, t1, rel, lo, hi, ticks, bands: C.LIMITS[gen], series: P, pts, marks: marks.length > 60 ? [] : marks, cross: st.cross.g1 });
            set('g1Head', title('Potenza (dBm)', a ? `<b class="text-slate-100">${when(a.t, true)}</b>` : C.POWER_NAME[gen], true));
            const last = pts[pts.length - 1];
            const leg = (S, p, u) => `<div class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-300 mt-1">${S.map(s => `<span ${I([s.i[0], 'g' + s.name, s.i[1], p || last ? s.get(p || last) : NaN], p || last ? unit(s.get(p || last), u) : '—', p ? 'Nel punto scelto' : 'Ultima lettura')} class="whitespace-nowrap py-1">${line(s.color, s.dash)} ${s.name}${p ? ` <b class="text-slate-100 tabular-nums">${unit(s.get(p), u)}</b>` : ''}</span>`).join('')}</div>`;
            const opt = (k, t, show) => (show ? `<button type="button" data-act="series" data-v="${k}" aria-pressed="${!!cfg.series[k]}" class="min-h-[36px] text-sm px-3 rounded-full border ${cfg.series[k] ? 'border-blue-500 text-slate-100 bg-blue-500/20' : 'border-slate-600 text-slate-300'}">${cfg.series[k] ? '✓ ' : '+ '}${t}</button>` : '');
            set('g1Leg', leg(P, a, 'dBm') + `<div class="flex flex-wrap items-center gap-2 mt-2">${opt('nr', '5G aggiunta', has('p5'))}${opt('rssi', 'RSSI', has('rssi'))}${marks.length && marks.length <= 60 ? `<span ${I(['change', 'g'], num(marks.length), 'Cambi nel periodo')} class="text-xs text-slate-400 py-1">┊ cambio di cella</span>` : ''}</div>`);
            const Q = [{ name: gen === 5 ? 'SS-SINR' : 'SNR (disturbo)', i: ['snr', gen], get: p => p.s, color: css('accent-400') }, { name: gen === 5 ? 'SS-RSRQ' : gen === 3 ? 'Ec/No' : 'RSRQ (qualità)', i: ['qual', gen], get: p => p.q, color: css('amber-400'), dash: [6, 3] }];
            if (has('s5') && cfg.series.nr) Q.push({ name: 'SINR 5G', i: ['snr', 5], get: p => p.s5, color: PINK() });
            const b = plot($('g2'), { t0, t1, rel, lo: -20, hi: 30, ticks: [30, 20, 10, 0, -10, -20], series: Q, pts, cross: st.cross.g2 });
            set('g2Head', title('Qualità (dB)', b ? `<b class="text-slate-100">${when(b.t, true)}</b>` : 'più in alto è meglio', true));
            set('g2Leg', leg(Q, b, 'dB'));
            const inside = pts.filter(p => p.t >= t0), sum = (f, u) => { const l = inside.map(p => p[f]).filter(ok); return l.length ? [num(Math.min(...l)), num(C.median(l)), num(Math.max(...l)), u, C.median(l)] : null; };
            const T = [[C.POWER_NAME[gen], sum('p', 'dBm'), 'power'], ['Vicina più forte', sum('nb', 'dBm'), 'neigh'], ['RSSI', sum('rssi', 'dBm'), 'rssi'], [C.QUAL_NAME[gen] || 'Qualità', sum('q', 'dB'), 'qual'], [C.SNR_NAME[gen] || 'SNR', sum('s', 'dB'), 'snr'], ['SS-RSRP 5G', sum('p5', 'dBm'), 'nr5', 5], ['SS-SINR 5G', sum('s5', 'dB'), 'snr', 5]].filter(r => r[1]);
            set('gTable', T.length ? card(`${title('Nel periodo mostrato', plural(inside.length, 'lettura', 'letture'), true)}<table class="w-full text-sm mt-2 tabular-nums"><thead><tr class="text-xs text-slate-400 text-right"><th class="text-left font-normal"></th><th class="font-normal">minimo</th><th class="font-normal">mediano</th><th class="font-normal">massimo</th></tr></thead><tbody>${T.map(([n, v, id, g5]) => `<tr ${I([id, 't' + n, g5 || gen, v[4]], `${v[1]} ${v[3]}`, 'Valore mediano nel periodo')} class="border-t border-slate-700/70 text-right text-slate-100"><td class="text-left text-slate-300 py-1.5">${n} <span class="text-xs text-slate-400">${v[3]}</span></td><td>${v[0]}</td><td class="font-semibold">${v[1]}</td><td>${v[2]}</td></tr>`).join('')}</tbody></table>`) : card('<div class="text-sm text-slate-400">Le linee partono appena arrivano le prime letture. Con il rilevamento in background trovi qui anche ciò che è stato letto ad app chiusa.</div>'));
        }
        ['g1', 'g2'].forEach(id => {
            const cv = $(id), at = e => { const r = cv.getBoundingClientRect(), [t0, t1] = chartWindow(); st.cross[id] = t0 + Math.max(0, Math.min(1, (e.clientX - r.left - 38) / (r.width - 46))) * (t1 - t0); renderGrafici(); };
            cv.addEventListener('pointerdown', at);
            cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) at(e); });
            cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { st.cross[id] = NaN; renderGrafici(); } });
        });
        function remember(s) {
            const c = s.serving, nr = s.extra.find(x => x.gen === 5), p = { t: s.t, gen: c ? c.gen : 0, p: c ? c.dbm : NaN, q: c ? c.q : NaN, s: c ? c.snr : NaN, rssi: c ? c.rssi : NaN, nb: s.neigh.length ? s.neigh[0].dbm : NaN, p5: nr ? nr.dbm : NaN, s5: nr ? nr.snr : NaN, key: c ? C.cellKey(c) : '' };
            const h = st.hist, e = h[h.length - 1];
            if (e && p.t <= e.t) { let i = h.length; while (i && h[i - 1].t > p.t) i--; if (i && h[i - 1].t === p.t) return; h.splice(i, 0, p); } else h.push(p);
            if (h.length > 9000) h.splice(0, 1500);
        }

        // ------------------------------------------------------------ rilevamento: avvio, pausa, batteria
        function renderRec() {
            if (!plugin) { set('cRec', ''); return; }
            const s = st.status;
            if (!s) { set('cRec', ''); return; }
            if (s.active) {
                const cur = store.S.cur, sum = cur ? C.sessionSummary(cur.scans) : null, el0 = s.elapsed + (s.paused ? 0 : Date.now() - st.statusAt);
                set('cRec', card(`<div class="text-[15px] font-bold text-slate-100">${together() ? (s.paused ? '⏸ 🔗 Percorso + antenne in pausa' : '🔴 🔗 Percorso + antenne in corso') : s.paused ? '⏸ Rilevamento in pausa' : '🔴 Rilevamento in corso'}</div><div class="text-sm text-slate-300 mt-0.5 tabular-nums">${clock(el0)}${sum ? ` · ${plural(sum.scans, 'lettura', 'letture')} · ${plural(sum.sites, 'antenna', 'antenne')} · ${num(sum.km, sum.km < 10 ? 1 : 0)} km` : ''}</div>
                    <div class="text-xs text-slate-400 mt-0.5">${s.background ? 'Continua ad app chiusa e a schermo spento, con la notifica.' : 'Si sospende se lasci l’app.'}${together() ? ' Pausa e Ferma valgono per tutti e due.' : ''}${s.still ? ' Sei fermo: GPS spento, una lettura al minuto.' : ''}</div>
                    <div class="grid grid-cols-2 gap-2 mt-3">${s.paused ? big('resume', '▶ Riprendi', 'bg-emerald-600') : big('pause', '⏸ Pausa', 'bg-amber-600')}${big('stop', '⏹ Ferma', 'bg-red-600')}</div>${together() ? `<div class="mt-2">${btn('stop-cells', 'Ferma solo le antenne', '', 'w-full')}</div>` : ''}`)
                    + (s.background && (!s.ignoringBatteryOptimizations || s.backgroundRestricted) ? power(s) : ''));
                return;
            }
            set('cRec', `${big('start', '▶ Avvia rilevamento antenne', 'bg-emerald-600')}${card(row(`Profilo: ${esc(profile.label())}`, recSummary(cfg.rec), `<button type="button" data-act="open-set" class="shrink-0 min-h-[40px] text-sm px-3 rounded-lg border border-slate-500 text-slate-100 hover:bg-slate-700">Cambia</button>`), 'px-3 py-2.5')}${card(row('Esegui in background', cfg.bg ? 'Continua ad app chiusa e a schermo spento, con una notifica con Pausa e Ferma.' : 'Spento: il rilevamento si sospende quando lasci l’app.', toggle('bg', cfg.bg, 'Esegui in background')), 'px-3 py-2.5')}${cfg.bg ? power(s) : ''}`);
        }
        /** Stessi controlli di GPS Tracking: cosa può interrompere il rilevamento a schermo spento */
        function power(P) {
            const line = (i, t, act, b) => `<div class="flex items-center gap-2"><span class="shrink-0">${i}</span><div class="flex-1 min-w-0">${t}</div><button type="button" data-act="${act}" class="shrink-0 min-h-[38px] text-sm px-3 rounded-lg border border-slate-500 text-slate-100 hover:bg-slate-700">${b}</button></div>`;
            const samsung = /samsung/i.test(P.manufacturer || ''), low = P.locationPowerSaveMode, r = cfg.rec;
            const gps = P.powerSaveMode && low > 0 ? { 1: 'GPS spento a schermo spento', 2: 'posizione spenta a schermo spento', 3: 'posizione solo in primo piano', 4: 'posizione rallentata a schermo spento' }[low] : '';
            return card(`<div class="text-xs uppercase tracking-wide text-slate-400 mb-2">Per rilevare senza interruzioni</div><div class="space-y-2 text-sm text-slate-300">
                ${line(P.ignoringBatteryOptimizations ? '✅' : '⚠️', `Batteria dell’app: <b>${P.ignoringBatteryOptimizations ? 'Senza restrizioni' : 'Ottimizzata'}</b>${P.ignoringBatteryOptimizations ? '' : ' (Android può sospendere le letture: scegli «Senza restrizioni»)'}`, 'exempt', 'Scegli')}
                ${line(P.backgroundRestricted ? '⚠️' : '✅', `Attività in background ${P.backgroundRestricted ? '<b>limitata</b>' : 'consentita'}${samsung && P.backgroundRestricted ? ' (Batteria → Senza restrizioni)' : ''}`, 'app-settings', 'Apri')}
                ${line(P.notifications ? '✅' : '⚠️', P.notifications ? 'Notifiche consentite' : 'Notifiche <b>bloccate</b>: il rilevamento funziona ma senza i tasti Pausa e Ferma', 'note-settings', 'Apri')}
                ${line(P.powerSaveMode ? '⚠️' : '🔋', `Risparmio energetico <b>${P.saverLevel === 2 ? 'attivo (massimo)' : P.powerSaveMode ? 'attivo' : 'non attivo'}</b>${gps ? `: ${gps}` : ''}`, 'saver-settings', 'Modifica')}
                ${line('🪫', r.minBattery ? `Si ferma da solo sotto il <b>${r.minBattery}%</b> di batteria${r.maxHours ? ` o dopo <b>${r.maxHours} ore</b>` : ''}` : r.maxHours ? `Si ferma da solo dopo <b>${r.maxHours} ore</b>` : 'Non si ferma mai da solo', 'open-set', 'Cambia')}</div>`);
        }
        function renderSettings() { fieldBoxes.forEach((fn, box) => renderFields(box, !fn)); }
        /** own: nel pannello (con le voci che non fanno parte del profilo); altrimenti nel pannello di avvio */
        function renderFields(box, own) {
            const r = cfg.rec, off = recording();
            const field = (k, t, d, u) => row(t, d, `<label class="flex items-center gap-1.5 shrink-0"><input type="number" inputmode="numeric" data-rec="${k}" min="${LIMITS[k][0]}" max="${LIMITS[k][1]}" value="${r[k]}" class="w-20 min-h-[44px] text-right text-base font-semibold px-2 bg-slate-700 border border-slate-600 rounded-lg text-white"><span class="text-sm text-slate-300 w-7">${u}</span></label>`);
            set(box, `<div class="space-y-3">${off ? '<div class="text-xs text-amber-200">Le modifiche valgono dal prossimo avvio.</div>' : ''}${field('everyS', 'Una lettura ogni', 'Da 10 a 180 secondi. Più fitta: antenne più precise, più batteria.', 's')}${field('minM', 'Distanza minima', 'Da fermo non si salvano letture tutte uguali (0 = salva sempre).', 'm')}${field('minBattery', 'Ferma se la batteria scende sotto', '0 = mai. In carica non conta.', '%')}${field('maxHours', 'Ferma dopo', '0 = mai.', 'ore')}
                ${row('Rallenta da fermo', 'Dopo 10 minuti fermo spegne il GPS e legge circa una volta al minuto (a schermo spento anche più di rado); riparte appena ti muovi.', toggle('rec-slowStill', r.slowStill, 'Rallenta da fermo'))}
                ${row('Avvisa se perdi il segnale', 'Notifica quando il segnale manca e quando torna; il punto resta sulla mappa.', toggle('rec-alert', r.alert, 'Avvisa se perdi il segnale'))}
                ${row('Tieni sveglio il processore', 'Letture puntuali a schermo spento. Spento: meno batteria, possibili salti.', toggle('rec-keepAwake', r.keepAwake, 'Tieni sveglio il processore'))}
                ${own ? row('Insieme a GPS Tracking', 'Già pronto nel pannello di avvio del percorso, e attivo anche quando parti dal widget GPX. Puoi cambiarlo a ogni avvio.', toggle('link', cfg.link, 'Insieme a GPS Tracking')) : ''}</div>`);
            box.querySelectorAll('input[data-rec]').forEach(i => { if (i !== doc.activeElement) i.value = r[i.dataset.rec]; });
        }

        // ------------------------------------------------------------ mappa
        const position = () => (st.pos && Date.now() - st.pos.t < 180000 ? st.pos : null);
        const serving = () => { const c = st.scan && st.scan.serving; return c ? C.siteKey(c) : ''; };
        const INK = { on: '#0e7490', off: '#334155' };
        function buildMap() {
            if (map || !root.L) return;
            L = root.L;
            map = L.map($('cMap'), { zoomControl: true, attributionControl: true, maxZoom: 19, worldCopyJump: true });
            const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
            const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 19, maxNativeZoom: 17, subdomains: 'abc', attribution: '© OpenTopoMap (CC-BY-SA), © OpenStreetMap' });
            (cfg.base === 'topo' ? topo : osm).addTo(map);
            const canvas = L.canvas({ padding: 0.4 });
            map.createPane('sgReach').style.zIndex = 420; map.getPane('sgReach').style.pointerEvents = 'none';
            const G = map.sg = { canvas, hex: L.layerGroup().addTo(map), field: L.layerGroup().addTo(map), reach: L.layerGroup().addTo(map), path: L.layerGroup().addTo(map), sites: L.layerGroup().addTo(map), masts: L.layerGroup().addTo(map), me: L.layerGroup().addTo(map) };
            G.svg = L.svg({ pane: 'sgReach', padding: 0.5 }); const over = {};
            if (o.contourLayer) { G.contours = o.contourLayer(L); over['Curve di livello'] = ['contours', G.contours]; }
            Object.values(over).forEach(([k, l]) => { if (cfg[k]) l.addTo(map); });
            L.control.layers({ Stradale: osm, Topografica: topo }, Object.fromEntries(Object.entries(over).map(([n, x]) => [n, x[1]])), { collapsed: true }).addTo(map);
            map.on('baselayerchange', e => { cfg.base = e.name === 'Topografica' ? 'topo' : 'osm'; keep(); });
            map.on('overlayadd overlayremove', e => { const x = Object.values(over).find(v => v[1] === e.layer); if (!x) return; cfg[x[0]] = e.type === 'overlayadd'; keep(); drawMap(true); });
            map.on('moveend zoomend', () => drawMap(true));
            map.on('click', e => { const v = !st.pick && cfg.vEst && st.field && field.valueAt(st.field, e.latlng.lat, e.latlng.lng); if (v) L.popup().setLatLng(e.latlng).setContent(`<b>circa ${num(v.dbm)} dBm</b> · ${C.LEVEL_NAMES[C.level(v.gen, v.dbm)]}<br>${field.NET[v.gen]}, stima: ±${num(v.sd)} dB`).openOn(map); });
            // «Sposta a mano»: il tocco vale ovunque sulla mappa, anche sopra un punto del percorso o un'antenna
            $('cMap').addEventListener('click', e => { if (!st.pick || e.target.closest('.leaflet-control')) return; e.stopPropagation(); e.preventDefault(); onMapClick({ latlng: map.mouseEventToLatLng(e) }); }, true);
            map.on('dragstart', () => { st.dragged = Date.now(); });
            st.autofit = true;   // finite le prime stime si inquadrano tutte le antenne, se intanto la mappa non è stata toccata
            ['pointerdown', 'wheel'].forEach(n => $('cMap').addEventListener(n, () => { st.autofit = false; }, { capture: true, passive: true }));
            const ctl = L.control({ position: 'topright' });
            ctl.onAdd = () => {
                const d = L.DomUtil.create('div', 'leaflet-bar'), one = (t, tip, fn, fs) => { const b = L.DomUtil.create('button', '', d); b.type = 'button'; b.title = tip; b.setAttribute('aria-label', tip); b.textContent = t; if (fs) b.dataset.fsTarget = 'cMapBox'; b.style.cssText = 'display:block;width:40px;height:40px;background:#fff;color:#111;font-size:19px;line-height:38px;cursor:pointer;border-bottom:1px solid #ccc'; b.addEventListener('click', fn); };
                one('⛶', 'Schermo intero', () => { if (root.toggleSkyFullscreen) root.toggleSkyFullscreen('cMapBox'); }, true);
                one('◎', 'Centra sulla mia posizione', () => { const p = position(); if (p) map.setView([p.lat, p.lon], Math.max(15, map.getZoom())); else say(plugin ? 'Posizione non ancora disponibile.' : 'La posizione dal vivo c’è solo nell’app Android.'); });
                one('⤢', 'Mostra tutto', () => fit(true));
                one('ⓘ', 'Legenda dei simboli', () => showLegend(true));
                L.DomEvent.disableClickPropagation(d);
                return d;
            };
            ctl.addTo(map);
            const lg = L.control({ position: 'bottomleft' });
            lg.onAdd = () => { const d = L.DomUtil.create('div'); d.style.cssText = 'background:rgba(15,23,42,.85);color:#e2e8f0;font:12px Inter,system-ui;padding:5px 8px;border-radius:6px;display:flex;gap:5px;align-items:center;margin-bottom:24px'; map.sg.legend = d; return d; };
            lg.addTo(map);
            // a schermo intero il riquadro dei livelli non c'è: gli stessi tasti stanno sulla mappa
            const bar = doc.createElement('div'); bar.id = 'cLayBar'; bar.className = 'sg-laybar'; $('cMap').appendChild(bar); L.DomEvent.disableClickPropagation(bar); G.bar = bar; renderBar();
            if (root.ResizeObserver) new ResizeObserver(() => map.invalidateSize()).observe($('cMap'));
            fit(true);
        }
        function fit(all) {
            const pts = (st.sessPath ? st.sessPath.path.filter(p => p[1] !== null).map(p => [p[1], p[2]]) : []), me = position();
            if (me) pts.push([me.lat, me.lon]);
            const near = store.sites().filter(s => ok(s.lat) && (all || s.k === st.sel));
            // con un rilevamento aperto si inquadra quello e le sue antenne, non tutto l'archivio
            const seen = st.sessPath ? new Set(st.sessPath.keys.map(k => (keyInfo(k) || {}).site)) : null;
            near.forEach(s => { if (!seen || seen.has(s.k)) pts.push([s.lat, s.lon]); });
            if (!pts.length) near.forEach(s => pts.push([s.lat, s.lon]));
            if (!pts.length) map.setView([41.9, 12.5], 5);
            else if (pts.length === 1) map.setView(pts[0], 15);
            else map.fitBounds(pts, { paddingTopLeft: [44, 24], paddingBottomRight: [58, 30], maxZoom: 16 });
        }
        /** Tracciato di un rilevamento; se è stato fatto insieme a un percorso GPS si usano tutti i punti del percorso */
        async function loadPath(id) {
            const p = await store.path(id), s = store.S.sessions.find(x => x.id === id), t = trackOf(s);
            if (!p || !t) return p;
            const scans = await o.track().coverageScans(t.id).catch(() => null);
            if (!scans || scans.length < 2) return p;
            const full = C.sessionPath(scans), keys = full.keys.concat(p.keys.filter(k => !full.keys.includes(k)));
            return { keys, path: full.path, events: p.events };
        }
        /** Percorso GPS registrato insieme a un rilevamento, se c'è ancora */
        const trackOf = s => (s && s.settings && s.settings.track && o.track ? o.track().find(s.settings.track) : null);
        async function openPath(id) { st.sess = id; cfg.covOne = !!id; keep(); st.sessPath = id ? await loadPath(id) : null; st.pathKey = ''; if (map) { fit(true); drawMap(); } renderSessions(); renderMapInfo(); }
        /** Percorso mostrato: quello scelto, altrimenti il rilevamento in corso o l'ultimo */
        async function currentPath() {
            const cur = store.S.cur, id = st.sess || (cur ? cur.id : (store.S.sessions.slice().sort((a, b) => b.startedAt - a.startedAt)[0] || {}).id);
            if (!id) { st.sessPath = null; st.shown = null; return; }
            const key = `${id}|${cur && cur.id === id ? cur.scans.length : 'f'}`;
            if (st.pathKey === key && st.sessPath) return;
            st.pathKey = key; st.shown = id; st.sessPath = await loadPath(id);
        }
        const LAYERS = [['vSites', '📡', 'Antenne'], ['vMis', '⬡', 'Misure'], ['vEst', '🌈', 'Stima'], ['vReach', '📶', 'Portata']];
        function renderBar() { if (map && map.sg.bar) map.sg.bar.innerHTML = LAYERS.map(([k, i, t]) => `<button type="button" data-act="lay" data-v="${k}" aria-pressed="${!!cfg[k]}"><span>${i}</span>${t}</button>`).join(''); }
        /** Spiegazione dei simboli, dentro la mappa: c'è anche a schermo intero */
        function showLegend(on) {
            const old = $('cLegend'); if (old) old.remove();
            if (!on || !map) return;
            const ic = (css2, t) => `<i style="${css2}">${t || ''}</i>`, round2 = 'border-radius:50%;', sc = mapScale(), d = doc.createElement('div'); d.id = 'cLegend'; d.className = 'sg-maplegend'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Legenda dei simboli');
            const part = (t, l) => `<h4>${t}</h4>${l.map(([i, n, x]) => `<div class="r"><span class="k">${i}</span><div><b>${n}</b> ${x}</div></div>`).join('')}`;
            d.innerHTML = `<div class="h"><b>Legenda</b><button type="button" data-act="legend-off" aria-label="Chiudi la legenda">✕</button></div>`
                + part('📡 Antenne', [[ic(round2 + 'background:#0e7490', '📡'), 'Azzurra:', 'antenna in uso ora.'], [ic(round2 + 'background:#334155', '📡'), 'Scura:', 'altra antenna trovata. 🗼 = posizione confermata.'], [ic(round2 + 'border:2px dotted #111827'), 'Cerchio a puntini:', 'margine della posizione. L’antenna è probabilmente lì dentro. Non è la portata.'], [ic(round2 + 'border:2px dashed #334155;background:#fff;font-weight:700', '?'), 'Punto di domanda:', 'seconda posizione possibile, dall’altro lato della strada.']])
                + part('⬡ Misure', [[ic(round2 + `width:16px;height:16px;border:1px solid #1f2937;background:${sc[2]}`), 'Punto:', 'una lettura vera. Grigio = nessun segnale.'], [ic(`clip-path:polygon(50% 0,95% 25%,95% 75%,50% 100%,5% 75%,5% 25%);background:${sc[3]}`), 'Esagono:', 'media delle letture in quell’area.'], [ic('font-size:20px', '📵'), '📵 e 📶:', 'dove il segnale si è perso e dove è tornato.'], [ic('font-weight:800;color:#b91c1c;font-size:18px', '✕'), 'Croce:', 'potenza anomala, non conta nella posizione dell’antenna scelta.']])
                + part('🌈 Stima', [[ic(`background:linear-gradient(90deg,${sc.join()})`), 'Colore sfumato:', 'segnale calcolato anche dove non sei passato. Più trasparente = meno certo.']])
                + part('📶 Portata', [[ic('border:3px solid #0e7490;background:rgba(14,116,144,.2)'), 'Contorno pieno:', 'zona dove hai letto davvero quell’antenna.'], [ic('border:2px dashed #0e7490'), 'Tratteggio:', 'fin dove arriva secondo la stima.']])
                + part('Altro', [[ic(round2 + 'width:16px;height:16px;border:3px solid #fff;background:#2563eb;box-shadow:0 0 2px #000'), 'Punto blu:', 'sei tu. La linea tratteggiata va all’antenna in uso.'], [ic('transform:rotate(45deg);width:16px;height:16px;background:#7c3aed'), 'Rombo viola:', 'posizione secondo una fonte online.'], [ic('font-size:20px', '⭐'), 'Stella:', 'dove hai misurato il segnale migliore.']]);
            $('cMap').appendChild(d); L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d); d.querySelector('button').focus();
        }
        const siteIcon = (s, on, sel) => L.divIcon({ className: '', iconSize: [36, 36], iconAnchor: [18, 18], html: `<div style="width:36px;height:36px;border-radius:50%;background:${on ? INK.on : INK.off};border:${sel ? '3px solid #fbbf24' : '2px solid #fff'};box-shadow:0 1px 4px rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font-size:18px;${!s.fix && s.rel === 0 ? 'opacity:.75' : ''}">${s.fix ? '🗼' : '📡'}</div>` });
        const tag = (t, dy) => L.divIcon({ className: '', iconSize: [170, 18], iconAnchor: [85, dy], html: `<div style="white-space:nowrap;text-align:center;font:700 12px Inter,system-ui;color:#0f172a;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff,0 0 3px #fff">${esc(t)}</div>` });
        let drawing = null;
        function drawMap(moved) { if (!map || cfg.view !== 'mappa' || !st.visible) return; if (drawing) return; drawing = setTimeout(() => { drawing = null; paint(moved); }, moved ? 30 : 60); }
        async function paint() {
            await currentPath();
            if (!map) return;
            const G = map.sg, sc = mapScale(), Z = map.getZoom(), B = map.getBounds(), b = { s: B.getSouth(), n: B.getNorth(), w: B.getWest(), e: B.getEast() }, me = position(), on = serving();
            const inside = p => p.lat >= b.s && p.lat <= b.n && p.lon >= b.w && p.lon <= b.e;
            if (G.legend) G.legend.innerHTML = `debole ${sc.map(c => `<i style="width:16px;height:10px;border-radius:2px;background:${c};display:inline-block"></i>`).join('')} forte`;
            const src = await covSource(), gen = covGen(); if (!map) return;
            // misure: esagoni (media della cella in uso) e punti (una lettura ciascuno), con gli stessi filtri degli altri livelli
            G.hex.clearLayers(); G.path.clearLayers();
            if (cfg.vMis && cfg.mHex) C.hexes(null, { list: src.readings, size: C.HEX_BY_ZOOM(Math.round(Z)), gen, bounds: { s: b.s - 0.02, n: b.n + 0.02, w: b.w - 0.02, e: b.e + 0.02 } }).slice(0, 4000).forEach(h => L.polygon(h.pts, { renderer: G.canvas, color: '#fff', weight: 1, fillColor: sc[h.lvl], fillOpacity: cfg.vEst ? 0.9 : 0.7 }).bindPopup(`<b>${num(h.dbm)} dBm</b> · ${C.LEVEL_NAMES[h.lvl]}<br>${plural(h.n, 'lettura', 'letture')} in ${h.gen}G`).addTo(G.hex));
            drawField(b); drawReach(b);
            if (cfg.vMis && cfg.mDots) {
                const pts = []; src.paths.forEach(P => P.path.forEach(p => { if (p[1] === null || !inside({ lat: p[1], lon: p[2] }) || (gen && p[3] && p[3] !== gen && !(gen === 5 && ok(p[8])))) return; const q = field.keyPlmn(P.keys[p[7]]); if (q && src.op && q !== src.op) return; pts.push([p, P]); }));
                const step = Math.max(1, Math.ceil(pts.length / 4000));
                pts.forEach(([p, P], i) => { if (i % step) return; const five = gen === 5 && p[3] === 4, v = five ? p[8] : p[4], g5 = p[3] === 4 && ok(p[8]), lv = v === null ? -1 : C.level(five ? 5 : p[3], v); L.circleMarker([p[1], p[2]], { renderer: G.canvas, radius: 5.5, color: '#1f2937', weight: 1, fillColor: lv < 0 ? '#64748b' : sc[lv], fillOpacity: 1 }).bindPopup(() => { const k = P.keys[p[7]], i2 = k && keyInfo(k); return `<b>${v === null ? 'Nessun segnale' : `${g5 ? (five ? '5G ' : '4G ') : ''}${num(v)} dBm · ${C.LEVEL_NAMES[lv]}`}</b>${g5 ? `<br>${five ? `4G ${num(p[4])}` : `5G aggiunto ${num(p[8])}`} dBm` : ''}<br>${when(p[0], true)}${i2 ? `<br>${esc(i2.name)} · ${i2.sector}` : ''}`; }).addTo(G.path); });
                src.paths.forEach(P => (P.events || []).forEach(e => { if (!ok(e.lat) || !inside(e)) return; L.marker([e.lat, e.lon], { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div style="width:26px;height:26px;border-radius:50%;background:#fff;border:2px solid ${e.kind === 'lost' ? '#dc2626' : '#16a34a'};display:flex;align-items:center;justify-content:center;font-size:14px">${e.kind === 'lost' ? '📵' : '📶'}</div>` }) }).bindPopup(`${e.kind === 'lost' ? 'Segnale perso' : 'Segnale tornato'}<br>${when(e.t, true)}`).addTo(G.path); }));
            }
            // letture poco realistiche dell'antenna scelta (o in uso): non contano nella sua posizione
            const odd = cfg.vMis ? store.site(st.sel || on) : null;
            if (odd && !odd.fix && odd.est && shownSite(odd, src)) (odd.est.oddAt || []).forEach(([la, lo, v]) => L.marker([la, lo], { icon: L.divIcon({ className: 'sg-odd', iconSize: [22, 22], iconAnchor: [11, 11], html: '✕' }) }).bindPopup(`<b>${num(v)} dBm</b>: potenza anomala rispetto ai punti vicini.<br>Non conta nella posizione di ${esc(siteName(odd))}.`).addTo(G.path));
            // antenne
            const list = !cfg.vSites ? [] : src.sites.filter(s => inside(s) && shownSite(s, src)).sort((x, y) => y.n - x.n).slice(0, 300);
            if (cfg.vSites && on && !list.some(s => s.k === on)) { const s = store.site(on); if (s && ok(s.lat) && shownSite(s, src)) list.push(s); }
            G.sites.clearLayers();
            // nomi: prima l'antenna in uso e quella scelta; gli altri solo dove non si sovrappongono
            const named = new Set(), boxes = [];
            list.slice().sort((x, y) => ((y.k === on) - (x.k === on)) * 4 + ((y.k === st.sel) - (x.k === st.sel)) * 2 + Math.sign(y.n - x.n)).forEach(s => {
                const q = map.latLngToLayerPoint([s.lat, s.lon]), must = s.k === on || s.k === st.sel;
                if (!must && Z < 14 && !(list.length <= 12 && Z >= 11)) return;
                if (boxes.some(z => Math.abs(z.x - q.x) < 140 && Math.abs(z.y - q.y) < 20) || (!must && list.some(z => { if (z === s) return false; const w = map.latLngToLayerPoint([z.lat, z.lon]); return Math.abs(w.x - q.x) < 75 && w.y - q.y > 2 && w.y - q.y < 52; }))) return;
                boxes.push(q); named.add(s.k);
            });
            list.forEach(s => {
                const use = s.k === on, sel = s.k === st.sel, c = use ? INK.on : INK.off;
                if (s.r && (use || sel || list.length <= 12)) L.circle([s.lat, s.lon], { radius: s.r, color: '#111827', weight: 2, fillColor: c, fillOpacity: 0.12, dashArray: '1 6', lineCap: 'round', interactive: false }).addTo(G.sites);
                if ((sel || use || Z >= 12) && s.est && s.est.alt && !s.fix) { L.polyline([[s.lat, s.lon], [s.est.alt.lat, s.est.alt.lon]], { color: '#334155', weight: 1.5, dashArray: '3 5', interactive: false }).addTo(G.sites); L.marker([s.est.alt.lat, s.est.alt.lon], { icon: L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: '<div style="width:34px;height:34px;border-radius:50%;background:#fff;border:2px dashed #334155;color:#334155;display:flex;align-items:center;justify-content:center;font:700 18px Inter,system-ui">?</div>' }) }).bindPopup(`Altra posizione possibile (circa ${Math.round(s.est.altP * 100)}%): passa dall’altro lato della strada per decidere`).addTo(G.sites); }
                if (use && me) L.polyline([[me.lat, me.lon], [s.lat, s.lon]], { color: INK.on, weight: 2.5, dashArray: '6 6', interactive: false }).addTo(G.sites);
                L.marker([s.lat, s.lon], { icon: siteIcon(s, use, sel), zIndexOffset: sel ? 900 : use ? 800 : 0, keyboard: false }).on('click', () => select(s.k)).addTo(G.sites);
                if (named.has(s.k)) L.marker([s.lat, s.lon], { icon: tag(`${s.name || s.id}${store.partners(s.k).length ? ' · 5G' : ''}${s.r ? ` · ±${dist(s.r)}` : ''}${s.est && s.est.alt && !s.fix ? ' o «?»' : ''}`, -20), interactive: false }).addTo(G.sites);
            });
            // posizioni dalle fonti online
            G.masts.clearLayers();
            (st.masts || []).forEach(m => L.marker([m.lat, m.lon], { icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: `<div style="width:30px;height:30px;border-radius:8px;background:#fff;border:2px solid #15803d;display:flex;align-items:center;justify-content:center;font-size:16px">🗼</div>` }) }).on('click', () => { st.mast = m; renderSel(); }).addTo(G.masts));
            Object.values(st.online[st.sel] || {}).forEach(r => { if (!ok(r.lat)) return; if (r.r) L.circle([r.lat, r.lon], { radius: r.r, color: '#7c3aed', weight: 1, fillOpacity: 0.05, interactive: false }).addTo(G.masts); L.marker([r.lat, r.lon], { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div style="width:26px;height:26px;transform:rotate(45deg);background:#7c3aed;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5)"></div>' }) }).bindPopup(`Secondo ${r.name}`).addTo(G.masts); L.marker([r.lat, r.lon], { icon: tag(r.name, -14), interactive: false }).addTo(G.masts); });
            if (st.best) L.marker([st.best.lat, st.best.lon], { icon: L.divIcon({ className: '', iconSize: [32, 32], iconAnchor: [16, 16], html: '<div style="font-size:28px;line-height:32px;text-shadow:0 0 4px #fff">⭐</div>' }) }).bindPopup('Qui prende meglio').addTo(G.masts);
            drawMe();
            renderMapInfo();
        }
        // ------------------------------------------------------------ copertura stimata (cells-field.js)
        const field = o.field || null, EXPORT_CELLS = 250000;
        const covColors = () => mapScale().map(c => c.match(/\d+/g).map(Number));
        /** Operatore mostrato: quello scelto, quello della SIM in uso, altrimenti il più letto. Mai due insieme */
        const covOps = () => field.operators(store.S.agg);
        function covOp() { const l = covOps(), s = st.scan && st.scan.serving, now = s && s.mcc ? s.mcc + s.mnc : ''; return (l.find(x => x.plmn === cfg.plmn) || l.find(x => x.plmn === now) || l[0] || { plmn: '' }).plmn; }
        /** Reti con letture di quell'operatore: il 3G compare solo se c'è */
        function covGens() { const p = covOp(), g = new Set(); store.S.agg.cells.forEach(r => { if (r.used > 0 && field.plmnOf(r) === p) g.add(r.gen); }); store.S.agg.radios.forEach(r => { if (r.gen === 5 && field.plmnOf(r) === p) g.add(5); }); return g; }
        const covGen = () => { const g = +cfg.hexGen || 0; return g === 3 && !covGens().has(3) ? 0 : g; };
        const covSession = () => (cfg.covOne && st.sess && st.sessPath ? st.sessPath : null);
        /** Ciò che mostrano tutti i livelli: tutto l'archivio o solo il rilevamento aperto, un operatore. Si tiene finché non cambia qualcosa */
        const donePaths = new Map();   // tracciati dei rilevamenti finiti: non cambiano più
        async function covSource() {
            const op = covOp(), one = covSession() ? st.sess : '', cur = store.S.cur, n = [...store.S.agg.cells.values()].reduce((a, r) => a + r.n, 0), list = store.sites().filter(s => ok(s.lat));
            const key = [op, one, n, cur ? cur.scans.length : 0, store.S.sessions.map(s => s.id).join(), list.map(s => `${s.k}${s.lat}${s.lon}`).join()].join('|');
            if (st.covSrc && st.covSrc.key === key) return st.covSrc;
            let readings, paths, agg = store.S.agg, keys = null;
            if (one) {
                const scans = cur && cur.id === one ? cur.scans : await store.scansOf(one), p = st.sess === one && st.sessPath ? st.sessPath : await store.path(one);
                if (scans.length) { agg = C.emptyAgg(); scans.forEach(s => C.addScan(agg, s)); readings = field.readings(agg, op); } else { agg = null; readings = p ? field.pathReadings(p, op) : []; }
                paths = [p].filter(Boolean); keys = new Set(paths.flatMap(q => q.keys.map(k => (keyInfo(k) || {}).site)));
            } else {
                readings = field.readings(agg, op); paths = [];
                for (const s of store.S.sessions) { const k = `${s.id}|${s.endedAt}`; let p = donePaths.get(k); if (!p) { p = await store.path(s.id); if (p && !(cur && cur.id === s.id)) donePaths.set(k, p); } if (p) paths.push(p); }
                if (cur && !store.S.sessions.some(s => s.id === cur.id)) { const p = await store.path(cur.id); if (p) paths.push(p); }
            }
            return (st.covSrc = { key, op, one, readings, paths, agg, keys, lost: paths.flatMap(p => field.lostPoints(p, op)), sites: list });
        }
        /** L'antenna rispetta operatore, rete e registrazione scelti? */
        function shownSite(s, src) { const g = covGen(); return (!src.op || field.plmnOf(s) === src.op) && (!src.keys || src.keys.has(s.k)) && (!g || s.gen === g || (g === 5 && store.partners(s.k).length > 0)); }
        // quote del terreno: riquadri pubblici, tenuti sul telefono per riusarli senza rete
        const demTiles = new Map(), DEM_CACHE = 'sg-dem-v1', DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
        function demTile(key) {
            if (demTiles.has(key)) return demTiles.get(key);
            const job = (async () => {
                const url = `${DEM_URL}${key}.png`, box = root.caches ? await root.caches.open(DEM_CACHE).catch(() => null) : null;
                let r = box && await box.match(url).catch(() => null);
                if (!r) {
                    if (root.navigator.onLine === false || (o.inSnapshot && o.inSnapshot())) throw new Error('senza rete');
                    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 12000);
                    try { r = await root.fetch(url, { signal: stop.signal }); } finally { clearTimeout(t); }
                    if (!r.ok) throw new Error('quote ' + r.status);
                    if (box) await box.put(url, r.clone()).catch(() => {});
                }
                const img = await root.createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), cv = doc.createElement('canvas'); cv.width = cv.height = 256;
                const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 256, 256);
                const d = x.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
                for (let i = 0; i < 65536; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
                return out;
            })().catch(() => { demTiles.delete(key); return null; });
            demTiles.set(key, job);
            if (demTiles.size > 60) demTiles.delete(demTiles.keys().next().value);
            return job;
        }
        /** Funzione quota(lat, lon) per l'area indicata, oppure null se mancano troppi riquadri */
        async function loadDem(b) {
            const X = (lon, n) => (lon + 180) / 360 * n, Y = (lat, n) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
            let z = 12, x0, x1, y0, y1;
            for (; z > 5; z--) { const n = 2 ** z; x0 = Math.floor(X(b.w, n)); x1 = Math.floor(X(b.e, n)); y0 = Math.floor(Y(b.n, n)); y1 = Math.floor(Y(b.s, n)); if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 20) break; }
            const W = x1 - x0 + 1, jobs = [], n = 2 ** z;
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push(demTile(`${z}/${x}/${y}`));
            const T = await Promise.all(jobs);
            if (T.filter(Boolean).length < T.length * 0.7) return null;
            const px = (x, y) => { const i = Math.floor(x / 256) - x0, j = Math.floor(y / 256) - y0, t = i >= 0 && j >= 0 && i < W ? T[j * W + i] : null; return t ? t[(y & 255) * 256 + (x & 255)] : NaN; };
            return (lat, lon) => { const x = X(lon, n) * 256 - 0.5, y = Y(lat, n) * 256 - 0.5, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j; return (px(i, j) * (1 - u) + px(i + 1, j) * u) * (1 - v) + (px(i, j + 1) * (1 - u) + px(i + 1, j + 1) * u) * v; };
        }
        /** Calcolo a piccoli passi; alive() falso = superato da una richiesta più nuova */
        async function covCompute(src, b, cell, maxCells, progress, alive) {
            const gen = covGen(), m = 6000 / 111320, k = m / Math.cos((b.s + b.n) / 2 * Math.PI / 180);
            const dem = cfg.terrain ? await loadDem({ s: b.s - m, n: b.n + m, w: b.w - k, e: b.e + k }) : null;
            if (alive && !alive()) return undefined;
            const it = field.compute({ readings: src.readings, lost: src.lost, agg: store.S.agg, sites: src.sites, plmn: src.op, gen, bounds: b, cell, maxCells, dem });
            return runSteps(it, progress, alive);
        }
        async function runSteps(it, progress, alive) {
            let end = performance.now() + 14, shown = 0;
            for (; ;) {
                const r = it.next();
                if (r.done) return r.value;
                if (performance.now() < end) continue;
                if (progress && ok(r.value) && performance.now() - shown > 400) { shown = performance.now(); progress(r.value); }
                await new Promise(f => setTimeout(f, 0));
                if (alive && !alive()) return undefined;
                end = performance.now() + 14;
            }
        }
        function covImage(f, mercator) { const cv = doc.createElement('canvas'); cv.width = f.w; cv.height = f.h; cv.getContext('2d').putImageData(new ImageData(field.pixels(f, covColors(), mercator), f.w, f.h), 0, 0); return cv; }
        const MIN_ZOOM = 10;
        async function drawField(b) {
            const G = map.sg, my = st.covRun = (st.covRun || 0) + 1, alive = () => my === st.covRun && cfg.vEst && map && st.visible;
            if (!cfg.vEst || !field || map.getZoom() < MIN_ZOOM) { G.field.clearLayers(); st.field = null; st.covKey = ''; st.covBusy = false; renderCov(); return; }
            const Z = map.getZoom(), cell = Math.max(12, 6 * 156543 * Math.cos(map.getCenter().lat * Math.PI / 180) / 2 ** Z), src = await covSource();
            if (!alive()) return;
            const mode = [covGen(), cfg.terrain, src.op, covSession() ? st.sess : '', covColors().join()].join('|'), key = [Z, mode, src.key].join('|'), old = st.field && st.covKey === key ? field.boundsOf(st.field) : null;
            // già pronta per questa zona, oppure rilevamento in corso: durante la registrazione si aggiorna al massimo ogni 20 secondi
            const inside = old && old.s <= b.s && old.n >= b.n && old.w <= b.w && old.e >= b.e;
            if (inside) { st.covBusy = false; renderCov(); return; }
            if (recording() && st.field && st.covMode === Z + mode && st.covN === src.sites.length && Date.now() - st.covAt < 20000) { const q = field.boundsOf(st.field); if (q.s <= b.s && q.n >= b.n && q.w <= b.w && q.e >= b.e) { st.covBusy = false; return; } }
            if (st.covMode && st.covMode !== Z + mode && st.covMode.slice(String(Z).length) !== mode) G.field.clearLayers();   // altra rete o altro operatore: via subito il colore vecchio
            st.covBusy = true; renderCov();
            const dy = (b.n - b.s) * 0.25, dx = (b.e - b.w) * 0.25, area = { s: b.s - dy, n: b.n + dy, w: b.w - dx, e: b.e + dx };
            let f;
            try { f = await covCompute(src, area, cell, 60000, null, alive); } catch (e) { if (alive()) { st.covBusy = false; renderCov(); say('Copertura non calcolata: ' + (e.message || e)); } return; }
            if (f === undefined || !alive()) return;
            st.field = f; st.covKey = key; st.covMode = Z + mode; st.covN = src.sites.length; st.covAt = Date.now(); st.covBusy = false;
            G.field.clearLayers();
            if (f) { const q = field.boundsOf(f); L.imageOverlay(covImage(f, true).toDataURL(), [[q.s, q.w], [q.n, q.e]], { interactive: false, className: 'sg-field' }).addTo(G.field); }
            renderCov();
        }
        const covError = f => { const l = Object.values(f.nets).filter(n => ok(n.rmse)); if (!l.length) return 'Ancora poche letture per verificare l’errore.'; const t = l.reduce((a, n) => a + n.tested, 0); return `Errore verificato sulle tue letture: ±${num(l.reduce((a, n) => a + n.rmse * n.tested, 0) / t)} dB a ${field.F.hide} m di distanza.`; };
        // ------------------------------------------------------------ portata
        const REACH_INK = '#0e7490', SECTOR_INK = ['#6d28d9', '#be185d', '#1d4ed8', '#92400e', '#0f766e', '#334155'];
        const reachSite = () => store.site(st.sel || serving());
        async function reachCompute(src, sites, b, o2, progress, alive) {
            const m = 6000 / 111320, k = m / Math.cos((b.s + b.n) / 2 * Math.PI / 180), dem = cfg.terrain ? await loadDem({ s: b.s - m, n: b.n + m, w: b.w - k, e: b.e + k }) : null;
            if (alive && !alive()) return undefined;
            return runSteps(field.reach({ agg: store.S.agg, sites: src.sites, targets: sites.map(s => s.k), plmn: src.op, gen: covGen(), mode: cfg.reachMode, split: o2.split, bounds: b, readings: src.readings, seen: o2.seen, dem, maxCells: o2.maxCells }), progress, alive);
        }
        const reachSeen = src => (src.agg ? field.servedBy(src.agg, cfg.reachMode === 'hear') : src.paths.flatMap(field.pathServed));
        async function drawReach(b) {
            const G = map.sg, my = st.reachRun = (st.reachRun || 0) + 1, alive = () => my === st.reachRun && cfg.vReach && map && st.visible, src = await covSource();
            if (my !== st.reachRun) return;
            const one = reachSite(), list = !cfg.vReach ? [] : cfg.reachAll ? (map.getZoom() < MIN_ZOOM ? [] : src.sites.filter(s => shownSite(s, src) && s.lat > b.s && s.lat < b.n && s.lon > b.w && s.lon < b.e).sort((x, y) => y.n - x.n).slice(0, 40)) : one && ok(one.lat) && shownSite(one, src) ? [one] : [];
            if (!list.length) { G.reach.clearLayers(); st.reach = null; st.reachKey = ''; st.reachBusy = false; renderCov(); return; }
            const split = cfg.reachSplit && !cfg.reachAll, mode = [cfg.reachMode, cfg.reachAll ? map.getZoom() : one.k, split, covGen(), cfg.terrain, src.op, src.one].join('|'), key = mode + src.key, a = st.reachArea;
            const same = !cfg.reachAll || (a && a.s <= b.s && a.n >= b.n && a.w <= b.w && a.e >= b.e);
            if (st.reach && same && (st.reachKey === key || (recording() && st.reachMode === mode && st.reachN === src.sites.length && Date.now() - st.reachAt < 20000))) { st.reachBusy = false; paintReach(); renderCov(); return; }
            if (st.reachMode !== mode) G.reach.clearLayers();
            st.reachBusy = true; renderCov();
            let f, area;
            try {
                const seen = reachSeen(src), own = one && new Set(one.cells.map(c => c.k).concat(store.partners(one.k).map(r => r.k))), dy = (b.n - b.s) * 0.2, dx = (b.e - b.w) * 0.2;
                area = cfg.reachAll ? { s: b.s - dy, n: b.n + dy, w: b.w - dx, e: b.e + dx } : field.reachBounds(one, seen.filter(p => own.has(p.cell)));
                const pick = cfg.reachAll ? src.sites.filter(s => shownSite(s, src) && s.lat > area.s && s.lat < area.n && s.lon > area.w && s.lon < area.e).sort((x, y) => y.n - x.n).slice(0, 40) : list;
                f = await reachCompute(src, pick, area, { split, seen, maxCells: 14000 }, null, alive);
            } catch (e) { if (alive()) { st.reachBusy = false; renderCov(); say('Portata non calcolata: ' + (e.message || e)); } return; }
            if (f === undefined || !alive()) return;
            Object.assign(st, { reach: f, reachKey: key, reachMode: mode, reachN: src.sites.length, reachArea: area, reachAt: Date.now(), reachBusy: false, reachSplit: split, reachInk: null });
            paintReach(); renderCov();
        }
        /** Colore diverso da quello delle antenne più vicine */
        function reachInks() {
            if (st.reachInk) return st.reachInk;
            const m = new Map(), done = [];
            st.reach.areas.forEach(a => { if (m.has(a.k)) return; const s = store.site(a.k); if (!s) return; const near = done.slice().sort((x, y) => C.distanceM(s, x) - C.distanceM(s, y)).slice(0, 5).map(x => m.get(x.k)), c = SECTOR_INK.find(q => !near.includes(q)) || SECTOR_INK[m.size % 6]; m.set(a.k, c); done.push(s); });
            return (st.reachInk = m);
        }
        function paintReach() {
            const G = map.sg, f = st.reach, LL = pg => pg.map(p => p.map(ring => ring.map(q => [q[1], q[0]]))), look = { renderer: G.svg, pane: 'sgReach', interactive: false, lineJoin: 'round' }; G.reach.clearLayers();
            if (!f) return;
            f.areas.forEach(a => {
                const c = cfg.reachAll ? reachInks().get(a.k) : st.reachSplit ? SECTOR_INK[a.sector % 6] : REACH_INK, quiet = cfg.vEst || (cfg.vMis && cfg.mHex);
                if (a.est.length) { L.polygon(LL(a.est), Object.assign({ color: '#fff', weight: 5, opacity: 0.75, fillColor: c, fillOpacity: quiet ? 0 : 0.1 }, look)).addTo(G.reach); L.polygon(LL(a.est), Object.assign({ color: c, weight: 2.5, dashArray: '8 6', fill: false }, look)).addTo(G.reach); }
                if (a.seen.length) L.polygon(LL(a.seen), Object.assign({ color: c, weight: 2.5, fillColor: c, fillOpacity: quiet ? 0.05 : 0.16 }, look)).addTo(G.reach);
            });
        }
        function reachNote() {
            if (cfg.reachAll && map && map.getZoom() < MIN_ZOOM) return 'Avvicina la mappa per vedere la portata.';
            if (st.reachBusy) return '⏳ Calcolo della portata…';
            const f = st.reach, s = reachSite();
            if (!f || !f.areas.length) return cfg.reachAll ? 'Nessuna antenna in questa zona.' : !s ? 'Tocca un’antenna per vedere la sua portata.' : st.covSrc && !shownSite(s, st.covSrc) ? `${esc(siteName(s))} non rientra nei filtri scelti.` : 'Ancora poche letture di questa antenna.';
            const miss = cfg.terrain && !f.terrain ? ' <span class="text-amber-200">Quote del terreno non disponibili: rilievi esclusi.</span>' : '', how = 'Contorno pieno: zona letta davvero. Tratteggio: stima.' + miss;
            if (cfg.reachAll) return `${plural(new Set(f.areas.map(a => a.k)).size, 'antenna', 'antenne')}, un colore ciascuna. ${how}`;
            const one = a => `fino a ${dist(a.far)}${a.km2 >= 0.05 ? `, circa ${num(a.km2, a.km2 < 10 ? 1 : 0)} km²` : ''}`;
            return st.reachSplit ? `<b class="text-slate-100">${esc(siteName(s))}</b>${f.areas.map(a => `<div class="flex items-center gap-2 mt-1"><i class="shrink-0 w-3.5 h-3.5 rounded" style="background:${SECTOR_INK[a.sector % 6]}"></i><span>${ok(a.az) ? `verso ${C.compassName(a.az)} (${num(a.az)}°)` : 'direzione non ancora nota'}: ${one(a)}</span></div>`).join('')}<div class="mt-1">${how}</div>` : `<b class="text-slate-100">${esc(siteName(s))}</b>: ${one(f.areas[0])}. ${how}`;
        }
        function renderCov() {
            renderBar();
            if (!field || !$('cCov')) return;
            if (store.empty() || !store.S.agg.cells.size) { set('cCov', ''); return; }
            const ops = covOps(), g = covGens(), nets = [[0, 'Tutte'], [5, '5G'], [4, '4G']].concat(g.has(3) ? [[3, '3G']] : [], [[2, '2G']]), f = st.field, none = covGen() && !g.has(covGen());
            const s = st.sess && store.S.sessions.find(x => x.id === st.sess), far = map && map.getZoom() < MIN_ZOOM;
            const est = far ? 'Avvicina la mappa per vedere la copertura stimata.' : st.covBusy ? '⏳ Calcolo della copertura…' : !f ? 'In questa zona non ci sono letture.' : `${covError(f)}${cfg.terrain && !f.terrain ? ' <span class="text-amber-200">Quote del terreno non disponibili: rilievi esclusi.</span>' : ''} Dove il colore sfuma la stima è meno certa; tocca la mappa per il valore.`;
            const part = (t, ctl, note) => `<div class="mt-3 pt-3 border-t border-slate-700 space-y-2"><div class="text-sm font-semibold text-slate-100">${t}</div>${ctl}${note ? `<div class="text-sm text-slate-300" role="status">${note}</div>` : ''}</div>`;
            set('cCov', card(`<div class="text-sm font-semibold text-slate-100 mb-2">Cosa vedere sulla mappa</div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">${LAYERS.map(([k, i, t]) => `<button type="button" data-act="lay" data-v="${k}" aria-pressed="${!!cfg[k]}" class="relative min-h-[48px] pl-2 pr-1 py-2 rounded-xl border flex items-center gap-1 text-left text-[15px] font-semibold ${cfg[k] ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-700 text-slate-300 bg-slate-900/60'}"><span class="text-lg">${i}</span><span class="flex-1 min-w-0">${t}</span><span aria-hidden="true" class="absolute top-0.5 right-1.5 text-xs">${cfg[k] ? '✓' : ''}</span></button>`).join('')}</div>
                <div class="mt-2">${seg('hexgen', nets, covGen())}</div>
                ${ops.length > 1 ? `<label class="mt-2 flex items-center justify-between gap-3 text-sm text-slate-300"><span>Operatore</span><select id="cOp" class="min-h-[44px] max-w-[70%] px-3 bg-slate-700 border border-slate-600 rounded-lg text-white text-sm">${ops.map(x => `<option value="${esc(x.plmn)}" ${x.plmn === covOp() ? 'selected' : ''}>${esc(C.operator(x.mcc, x.mnc))}</option>`).join('')}</select></label>` : ''}
                ${s ? `<div class="mt-2">${seg('cov-one', [[0, 'Tutte le letture'], [1, 'Solo questa registrazione']], cfg.covOne ? 1 : 0)}</div>` : ''}
                ${none ? `<div class="text-sm text-amber-200 mt-2" role="status">Nessuna lettura ${{ 5: '5G', 4: '4G', 3: '3G', 2: '2G' }[covGen()]} di questo operatore.</div>` : ''}
                ${cfg.vMis ? part('⬡ Misure', chips('mis', [['mDots', 'Punti', cfg.mDots], ['mHex', 'Esagoni', cfg.mHex]])) : ''}
                ${cfg.vEst && !none ? part('🌈 Stima', '', est) : ''}
                ${cfg.vReach && !none ? part('📶 Portata', `${seg('reach-mode', [['use', 'Dove la usi'], ['hear', 'Fin dove si sente']], cfg.reachMode)}${chips('reach-opt', [['reachAll', 'Tutte le antenne', cfg.reachAll]].concat(cfg.reachAll ? [] : [['reachSplit', 'Per settore', cfg.reachSplit]]))}`, reachNote()) : ''}
                ${cfg.vEst || cfg.vReach ? `<div class="mt-3 pt-3 border-t border-slate-700">${row('⛰️ Ombra dei rilievi', 'Montagne e colline tra te e l’antenna. La prima volta in una zona serve la rete.', toggle('terrain', cfg.terrain, 'Ombra dei rilievi'))}</div>` : ''}`));
            const e = $('cOp'); if (e) e.value = covOp();
        }
        /** Formato valido per ciò che si esporta: le sole antenne non possono stare in un'immagine o in una griglia */
        const expFormat = () => (cfg.expCov ? cfg.expFmt : cfg.expFmt === 'geojson' ? 'geojson' : 'kmz');
        function exportBox() {
            const both = cfg.expSites && cfg.expCov, off = !cfg.expSites && !cfg.expCov && !cfg.expReach, fmt = expFormat(), one = covSession(), net = covGen() ? field.NET[covGen()] : 'tutte le reti', op = covOp();
            const ABOUT = { kmz: cfg.expCov ? `Per Google Earth: immagine già al suo posto, legenda${both ? ' e antenne' : ''}.` : 'KML per Google Earth: antenne con i dati e il cerchio dell’errore, e le aree della portata.', geojson: cfg.expCov ? `Aree colorate per rete e livello di segnale${both ? ', più le antenne' : ''}, in un solo file.` : 'Antenne come punti e portata come aree, con i loro dati.', tif: `Griglia per programmi GIS: potenza in dBm, incertezza e rete di ogni punto${both ? '. Con le antenne è uno zip' : ''}.`, png: `Zip con immagine trasparente, file delle coordinate e legenda${both ? ', più le antenne' : ''}.` };
            return `<div class="border-t border-slate-700 pt-3 space-y-3"><div class="text-sm font-semibold text-slate-100">🗺️ Esporta la mappa</div>
                ${row('📡 Antenne trovate', 'Coordinate, operatore ed errore stimato', toggle('exp-sites', cfg.expSites, 'Esporta le antenne'))}${row('🌈 Copertura stimata', `Il gradiente: ${net}${op ? `, ${esc(C.operator(op.slice(0, 3), op.slice(3)))}` : ''}`, toggle('exp-cov', cfg.expCov, 'Esporta la copertura stimata'))}${row('📶 Portata delle antenne', `${cfg.reachMode === 'hear' ? 'Fin dove si sente' : 'Dove la usi'}${cfg.reachSplit ? ', per settore' : ''}: un’area per antenna`, toggle('exp-reach', cfg.expReach, 'Esporta la portata delle antenne'))}
                <div class="text-xs text-slate-400">Valgono i filtri scelti sopra la mappa: ${net}${op ? `, ${esc(C.operator(op.slice(0, 3), op.slice(3)))}` : ''}.</div>
                <div class="space-y-1.5 ${off ? 'hidden' : ''}">${seg('exp-fmt', cfg.expCov ? [['kmz', 'KMZ'], ['geojson', 'GeoJSON'], ['tif', 'GeoTIFF'], ['png', 'PNG']] : [['kmz', 'KML'], ['geojson', 'GeoJSON']], fmt).replace('flex gap', 'flex flex-wrap gap')}<div class="text-xs text-slate-400">${ABOUT[fmt]}</div></div>
                ${!off ? seg('exp-area', [['all', 'Tutta la zona letta'], ['view', 'Zona sullo schermo']], cfg.expArea) : ''}${one ? '<div class="text-xs text-slate-400">Solo la registrazione aperta.</div>' : ''}
                ${btn('exp-map', st.exporting ? '⏳ Preparazione…' : '⬇️ Esporta', off || st.exporting ? 'disabled' : '', `w-full font-semibold ${off ? 'opacity-40' : 'bg-blue-600 border-blue-600 text-white'}`)}</div>`;
        }
        function drawMe() {
            if (!map) return;
            const p = position(), G = map.sg;
            G.me.clearLayers();
            if (!p) return;
            if (p.acc > 15) L.circle([p.lat, p.lon], { radius: p.acc, color: '#2563eb', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(G.me);
            L.circleMarker([p.lat, p.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(G.me);
            // durante il rilevamento la mappa ti segue, se non l'hai appena spostata tu
            if (recording() && st.centred && !st.pick && Date.now() - (st.dragged || 0) > 30000 && !map.getBounds().pad(-0.08).contains([p.lat, p.lon]) && Date.now() - p.t < 30000) map.panTo([p.lat, p.lon]);
            if (!st.centred) { st.centred = true; if (!st.sessPath || !st.sessPath.path.length) map.setView([p.lat, p.lon], 15); }
        }
        function onMapClick(e) {
            if (!st.pick) return;
            const k = st.pick; st.pick = null;
            store.editSite(k, { fix: { lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6), src: 'mano', ref: '', t: Date.now() } }).then(() => { say('Posizione dell’antenna salvata.', 4000); renderView(); drawMap(); });
        }
        function renderMapInfo() {
            const s = store.S.sessions.find(x => x.id === st.shown), cur = store.S.cur, left = store.pendingEstimates(), parts = [];
            if (st.pick) parts.push('<b class="text-amber-200">Tocca sulla mappa il punto dell’antenna</b>');
            if (cfg.covOne && st.sess && s && !(cur && cur.id === s.id)) parts.push(`Registrazione aperta: ${esc((trackOf(s) || s).name)}`);
            if (left > 2) parts.push(`⏳ calcolo di ${left} antenne`);
            renderCov();
            set('cMapInfo', `${parts.length ? `<div class="text-sm text-slate-300 px-1">${parts.join(' · ')}${st.pick ? ` <button type="button" data-act="nopick" class="underline ml-1">annulla</button>` : ''}</div>` : ''}`);
        }

        // ------------------------------------------------------------ antenna scelta
        function select(k, show) {
            st.sel = k; st.mast = null;
            st.autofit = false;
            if (show) { const s = store.site(k); if (s && ok(s.lat) && map) map.setView([s.lat, s.lon], Math.max(14, map.getZoom())); }
            renderSel(); drawMap();
        }
        const rangeText = (p, s) => `a ${dist(C.distanceM(p, s))} verso ${C.compassName(C.bearing(p, s))} (${Math.round(C.bearing(p, s))}°)`;
        function renderSel() {
            const k = st.sel || serving(), s = k ? store.site(k) : null, p = position();
            if (!s) {
                set('cSel', plugin && st.perm && !store.sites().length ? card(`<div class="text-sm text-slate-300">${recording() ? 'Le antenne compaiono qui dopo le prime letture con la posizione. Più ti muovi attorno, più la stima è precisa.' : 'Avvia il rilevamento e muoviti: dalle letture in punti diversi si stima dove si trova ogni antenna.'}</div>`) : '');
                return;
            }
            const use = s.k === serving(), e = s.est, rel = s.fix ? 'Confermata' : e ? C.REL_NAMES[e.rel] : '—', bandsSeen = [...new Set(s.cells.map(c => c.band).filter(Boolean))], nr = store.partners(s.k);
            const where = !ok(s.lat) ? (s.bins ? 'posizione in calcolo…' : 'nessuna lettura con posizione') : `${p ? rangeText(p, s) : `${num(s.lat, 5)}, ${num(s.lon, 5)}`}${s.fix ? '' : ` · errore circa ±${dist(s.r)}`}`;
            const SRC = { osm: 'OpenStreetMap', ocid: 'OpenCelliD', beacon: 'beaconDB', mano: 'messa a mano' };
            const on = st.online[s.k] || {}, mast = st.mast;
            const hint = s.fix ? `Posizione confermata (${SRC[s.fix.src] || 'archivio'}).` : !e ? '' : e.alt ? 'Due posizioni possibili, ai due lati della strada: passa anche da una traversa.' : e.rel >= 2 ? '' : e.sides < 3 ? `Vista da ${plural(e.sides, 'lato', 'lati')} su 8: girale attorno per migliorare la stima.` : 'Servono altre letture in punti diversi.';
            set('cSel', card(`<div class="flex items-center gap-2.5"><span class="text-2xl">${s.fix ? '🗼' : '📡'}</span><div class="flex-1 min-w-0"><div class="text-[15px] font-bold text-slate-100 break-words">${esc(siteName(s))}${use ? ' · in uso' : ''}</div><div ${I(['swhere', 'm', s.gen], where)} class="text-sm text-slate-300">${where}</div></div>${why()}</div>
                <div class="grid grid-cols-3 gap-2 mt-2.5">${kv('Letture', num(s.n), `in ${plural(s.bins, 'punto', 'punti')}`, ['sread', 'm'])}${kv('Celle viste', num(s.cells.length), esc(bandsSeen.join(' ') || '—'), ['scells', 'm'])}${kv('Affidabilità', rel[0].toUpperCase() + rel.slice(1), s.fix || !e ? '' : `${e.sides} ${e.sides === 1 ? 'lato' : 'lati'} su 8${e.ta ? ' · con TA' : ''}`, ['srel', 'm'])}</div>
                ${hint ? `<div class="text-sm text-amber-200 mt-2">${hint}</div>` : ''}
                ${!s.fix && e && e.odd ? `<div class="text-sm text-slate-300 mt-2">✕ ${plural(e.odd, 'lettura anomala ignorata', 'letture anomale ignorate')} nel calcolo della posizione${cfg.vMis ? '' : ' (le vedi con «Misure»)'}.</div>` : ''}
                <div ${I(['scode', 'm', s.gen], `codice ${esc(s.id)}`)} class="text-xs text-slate-400 mt-2">${esc(C.operator(s.mcc, s.mnc))} · ${s.gen}G · codice ${esc(s.id)} · vista l’ultima volta ${when(s.last)}${nr.length ? ` · con 5G${nr.some(r => r.band) ? ` ${esc([...new Set(nr.map(r => r.band).filter(Boolean))].join(' '))}` : ''}` : ''}</div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">${ok(s.lat) && plugin ? btn('point', '🧭 Punta', `data-k="${esc(s.k)}"`) : ''}${btn('centre', '◎ Centra', `data-k="${esc(s.k)}"`)}${btn('name', '✏️ Rinomina', `data-k="${esc(s.k)}"`)}${s.fix ? btn('unfix', '↩️ Torna alla stima', `data-k="${esc(s.k)}"`) : btn('pick', '📌 Sposta a mano', `data-k="${esc(s.k)}"`)}</div>
                ${mast ? `<div class="mt-3 border-t border-slate-700 pt-3"><div class="text-sm font-semibold text-slate-100">🗼 ${esc(mast.name || (mast.kind === 'torre' ? 'Torre' : mast.kind === 'palo' ? 'Palo' : 'Antenna') + ' su OpenStreetMap')}</div><div class="text-sm text-slate-300">${[mast.operator && esc(mast.operator), mast.height && `alta ${esc(mast.height)} m`, ok(s.lat) && !s.fix && `a ${dist(C.distanceM(s, mast))} dalla stima`].filter(Boolean).join(' · ') || 'nessun altro dato'}</div><div class="mt-2">${btn('fix-mast', `✅ È ${esc(siteName(s))}`, `data-k="${esc(s.k)}"`)}</div></div>` : ''}
                ${Object.values(on).map(r => `<div class="mt-3 border-t border-slate-700 pt-3 text-sm text-slate-300">${r.error ? `${esc(r.name)}: ${esc(r.error)}` : `<b class="text-slate-100">◆ ${esc(r.name)}</b>${r.r ? ` · raggio ${dist(r.r)}` : ''}${r.samples ? ` · ${plural(r.samples, 'lettura', 'letture')}` : ''}${ok(s.lat) && !s.fix ? ` · a ${dist(C.distanceM(s, r))} dalla stima` : ''}<div class="mt-2">${btn('fix-online', '✅ Usa questa posizione', `data-k="${esc(s.k)}" data-v="${r.src}"`)}</div>`}</div>`).join('')}`));
        }
        /** Dove il segnale è stato migliore, entro un chilometro da qui */
        function renderBest() {
            const p = position();
            if (!p || !store.S.agg.cells.size) { set('cBest', ''); return; }
            const op = st.scan && st.scan.serving && st.scan.serving.mcc ? st.scan.serving.mcc + st.scan.serving.mnc : '', dLat = 1000 / 111320, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
            const l = C.hexes(store.S.agg, { size: 40, plmn: op, bounds: { s: p.lat - dLat, n: p.lat + dLat, w: p.lon - dLon, e: p.lon + dLon } }).filter(h => h.n >= 2 && C.distanceM(p, h) <= 1000).sort((a, b) => (b.lvl - a.lvl) || (C.distanceM(p, a) - C.distanceM(p, b)));
            const b = l[0], now = st.scan && st.scan.serving ? st.scan.serving.lvl : -1;
            if (!b) { set('cBest', ''); return; }
            const here = b.lvl <= now || C.distanceM(p, b) < 45;
            set('cBest', card(`<div class="flex items-center gap-2.5"><span class="text-2xl">⭐</span><div ${I(['best', 'm'], `${C.LEVEL_NAMES[b.lvl]} (${num(b.dbm)} dBm)`, 'Il punto migliore')} class="flex-1 min-w-0"><div class="text-sm font-semibold text-slate-100">${here ? 'Qui prende già bene come nei dintorni' : `Prende meglio ${rangeText(p, b)}`}</div><div class="text-sm text-slate-300">${here ? 'Entro 1 km non hai misurato punti migliori.' : `${C.LEVEL_NAMES[b.lvl]} (${num(b.dbm)} dBm) nelle tue letture passate`}</div></div>${why()}</div>${here ? '' : `<div class="grid grid-cols-2 gap-2 mt-2.5">${btn('best-map', '🗺️ Mostra')}${btn('best-point', '🧭 Punta')}</div>`}`));
            st.bestSpot = here ? null : b;
        }
        function renderSites() {
            const all = store.sites(), p = position(), far = s => (p && ok(s.lat) ? C.distanceM(p, s) : Infinity);
            set('cSitesSide', num(all.length));
            if (!$('cSitesBox').open) return;
            const sort = { near: (a, b) => far(a) - far(b) || b.last - a.last, last: (a, b) => b.last - a.last, n: (a, b) => b.n - a.n }[cfg.siteSort] || ((a, b) => b.last - a.last);
            set('cSites', all.length ? `${seg('sitesort', [['near', 'Più vicine'], ['last', 'Più recenti'], ['n', 'Più lette']], cfg.siteSort)}${all.sort(sort).slice(0, st.more).map(s => `<button type="button" data-act="site" data-k="${esc(s.k)}" class="w-full text-left flex items-center gap-2.5 px-3 py-2 rounded-lg border ${s.k === st.sel ? 'border-blue-500 bg-blue-950/30' : 'border-slate-700 bg-slate-950/40'}"><span class="text-lg">${s.fix ? '🗼' : '📡'}</span><span class="flex-1 min-w-0"><span class="block text-sm font-semibold text-slate-100 truncate">${esc(siteName(s))}</span><span class="block text-xs text-slate-400">${esc(C.operator(s.mcc, s.mnc))} ${s.gen}G · ${plural(s.n, 'lettura', 'letture')} · ${when(s.last)}</span></span><span class="text-right text-sm text-slate-100 tabular-nums">${far(s) < Infinity ? dist(far(s)) : ''}<span class="block text-xs text-slate-400">${s.fix ? 'confermata' : ok(s.r) ? `±${dist(s.r)}` : 'senza posizione'}</span></span></button>`).join('')}${all.length > st.more ? btn('more', `Mostra altre (${all.length - st.more})`, '', 'w-full') : ''}` : '<div class="text-sm text-slate-400">Nessuna antenna ancora.</div>');
        }
        function renderSessions() {
            const l = store.S.sessions.filter(s => !s.live).sort((a, b) => b.startedAt - a.startedAt);
            set('cSessSide', num(l.length));
            if (!$('cSessBox').open) return;
            set('cSess', l.length ? l.map(s => { const u = s.summary || {}, on = st.shown === s.id, t = trackOf(s); return `<div class="px-3 py-2 rounded-lg border ${on ? 'border-blue-500 bg-blue-950/30' : 'border-slate-700 bg-slate-950/40'}"><div class="text-sm font-semibold text-slate-100 break-words">${t ? '🔗 ' : ''}${esc((t || s).name)}</div><div class="text-xs text-slate-400">${t ? 'percorso + antenne · ' : ''}${span(s.endedAt - s.startedAt)} · ${plural(u.scans || 0, 'lettura', 'letture')} · ${plural(u.sites || 0, 'antenna', 'antenne')} · ${num(u.km, u.km < 10 ? 1 : 0)} km${ok(u.avg) ? ` · media ${num(u.avg)} dBm` : ''}${REASONS[s.reason] ? ` · ${REASONS[s.reason]}` : ''}</div>${t && t.summary ? o.track().coverageBar(t.summary.coverage) : ''}${st.askDel === s.id ? `<div class="mt-2 rounded-lg border border-red-800 bg-red-950/30 p-2.5 space-y-2"><div class="text-sm text-slate-100">Cosa vuoi eliminare? Non si può annullare.</div><div class="grid grid-cols-2 gap-2">${btn('del-track', '🥾 Solo il percorso', `data-k="${s.id}"`)}${btn('del-cells', '📡 Solo le antenne', `data-k="${s.id}"`)}${btn('del-all', '🗑 Tutto', `data-k="${s.id}"`, 'bg-red-600 border-red-600 text-white')}${btn('del-no', 'Annulla')}</div></div>` : ''}<div class="grid ${t ? 'grid-cols-6' : 'grid-cols-[1.4fr_1fr_1.4fr_1fr]'} gap-1.5 mt-2 whitespace-nowrap ${st.askDel === s.id ? 'hidden' : ''}">${btn('sess-open', '👁 Apri', `data-k="${s.id}"`, t ? 'px-1 col-span-3' : 'px-1')}${t ? btn('sess-gpx', '⬇️ GPX', `data-k="${s.id}"`, 'px-1 col-span-3') : ''}${btn('sess-name', '✏️', `data-k="${s.id}" aria-label="Rinomina"`, t ? 'px-1 col-span-2' : 'px-1')}${s.imported ? '<span></span>' : btn('sess-csv', '⬇️ CSV', `data-k="${s.id}"`, t ? 'px-1 col-span-2' : 'px-1')}${btn('sess-del', '🗑', `data-k="${s.id}" aria-label="Elimina"`, `px-1 border-red-800 text-red-200 ${t ? 'col-span-2' : ''}`)}</div></div>`; }).join('') : '<div class="text-sm text-slate-400">Nessun rilevamento salvato.</div>');
        }
        function renderNet() {
            if (!$('cNetBox').open) return;
            const k = st.sel || serving(), s = k && store.site(k), name = s ? esc(siteName(s)) : '', dis = st.busy ? 'disabled' : '';
            set('cNet', `<div class="text-sm text-slate-300">Si usano solo quando premi un pulsante. Aiutano a confermare la posizione stimata dalle tue letture.</div>
                <div class="border-t border-slate-700 pt-2"><div class="text-sm font-semibold text-slate-100">OpenStreetMap: tralicci e antenne</div><div class="text-xs text-slate-400">Cerca nella zona mostrata sulla mappa (si invia solo quella). Tocca un 🗼 per abbinarlo all’antenna scelta.</div><div class="mt-2">${btn('osm', st.busy === 'osm' ? '⏳ Ricerca…' : '🗼 Cerca nella zona mostrata', dis, 'w-full')}</div>${st.mastsInfo ? `<div class="text-sm text-slate-300 mt-1">${esc(st.mastsInfo)}</div>` : ''}</div>
                <div class="border-t border-slate-700 pt-2"><div class="text-sm font-semibold text-slate-100">OpenCelliD</div><div class="text-xs text-slate-400">Posizione nota della cella più letta${name ? ` di ${name}` : ' dell’antenna scelta'} (si invia il suo codice). Serve la tua chiave gratuita, da opencellid.org: resta su questo dispositivo.</div><input id="cOcid" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Chiave (token) OpenCelliD" value="${esc(cfg.ocid)}" class="mt-2 w-full min-h-[44px] px-3 bg-slate-700 border border-slate-600 rounded-lg text-white text-sm"><div class="mt-2">${btn('ocid', st.busy === 'ocid' ? '⏳ Ricerca…' : '🔎 Cerca su OpenCelliD', s && !st.busy ? '' : 'disabled', 'w-full')}</div></div>
                <div class="border-t border-slate-700 pt-2"><div class="text-sm font-semibold text-slate-100">beaconDB (sperimentale)</div><div class="text-xs text-slate-400">Archivio libero, senza chiave e ancora incompleto. Si invia il codice della cella.</div><div class="mt-2">${btn('beacon', st.busy === 'beacon' ? '⏳ Ricerca…' : '🔎 Cerca su beaconDB', s && !st.busy ? '' : 'disabled', 'w-full')}</div></div>${s ? '' : '<div class="text-xs text-amber-200">Scegli prima un’antenna sulla mappa o nell’elenco.</div>'}`);
        }
        function renderArch() {
            if (!$('cArchBox').open) return;
            const none = store.empty();
            set('cArch', `<div class="text-sm text-slate-300">I file contengono i luoghi dove sei passato: condividili solo con chi vuoi.</div>${none ? '' : `<div class="grid grid-cols-2 gap-2">${btn('exp-json', '⬇️ Archivio completo')}${btn('exp-csv', '⬇️ Letture CSV')}</div>${exportBox()}`}${plugin && o.gg ? btn('gg', '🥾 Esporta per Gruppo Gite', `aria-expanded="${!!st.gg}"`, `w-full font-semibold ${st.gg ? 'bg-slate-700' : ''}`) + ggBox() : ''}${btn('import', '📂 Importa un archivio', '', 'w-full')}${none ? '' : btn('wipe', '🗑 Cancella antenne e letture', '', 'w-full border-red-800 text-red-200')}<div class="text-xs text-slate-400">«Archivio completo» è il file da importare su un altro telefono o sul sito. Il CSV si apre in un foglio di calcolo.</div>`);
        }
        function renderMappa() {
            renderRec(); renderSel(); renderBest(); renderSites(); renderSessions(); renderNet(); renderArch(); renderSettings(); renderMapInfo();
            const hide = !plugin && store.empty();
            $('cMapBox').classList.toggle('hidden', hide); $('cCov').classList.toggle('hidden', hide);
            if (!hide && store.S.loaded) { const first = !map; if (first) currentPath().then(() => { if (!map && st.visible && cfg.view === 'mappa') { buildMap(); drawMap(); } }); else drawMap(); }
        }

        // ------------------------------------------------------------ velocità
        function renderSpeed() {
            const T = st.test, l = store.S.speed.slice().sort((a, b) => b.t - a.t), r = T || l[0], run = !!(T && T.running), net = st.link || {};
            const phase = T && T.phase, n = (v, d) => (ok(v) ? num(v, v < 10 ? 2 : v < 100 ? 1 : 0) : d);
            const lbl = run ? 'Ora' : 'Ultima prova', cell = (t, v, on, id, x) => `<div ${I([id, 'v', 0, x], ok(x) ? `${v} Mbit/s` : '—', lbl)}><div class="text-sm ${on ? 'text-slate-100 font-semibold' : 'text-slate-400'}">${t}</div><div class="text-4xl sm:text-5xl leading-none font-bold text-slate-100 mt-1 tabular-nums">${v}</div><div class="text-sm text-slate-400 mt-1">Mbit/s</div></div>`;
            set('sNums', `<div class="flex justify-end -mb-2">${why()}</div><div class="grid grid-cols-2 gap-3 text-center">${cell('⬇ Download', n(r ? r.down : NaN, '—'), phase === 'down', 'down', r ? r.down : NaN)}${cell('⬆ Upload', n(r ? r.up : NaN, '—'), phase === 'up', 'up', r ? r.up : NaN)}</div>`);
            $('sChart').classList.toggle('hidden', !T || !T.downSamples);
            if (T && T.downSamples) speedChart(T);
            set('sMore', r ? `<div class="grid grid-cols-3 gap-2 mt-3">${kv('Ping', unit(r.ping, 'ms'), '', ['ping', 'v', 0, r.ping, lbl])}${kv('Variazione', unit(r.jitter, 'ms'), '', ['jitter', 'v', 0, r.jitter, lbl])}${kv('Dati usati', r.bytes ? unit(r.bytes / 1e6, 'MB', r.bytes < 1e7 ? 1 : 0) : '—', '', ['bytes', 'v', 0, NaN, lbl])}</div>${T ? '' : `<div class="text-xs text-slate-400 mt-1.5">Ultima prova: ${when(r.t)}</div>`}` : '');
            const mobile = net.type === 'cellular' || net.metered === true, mode = cfg.speed || (mobile ? 'light' : 'full');
            const names = { wifi: 'Wi‑Fi', cellular: 'rete mobile', ethernet: 'cavo', none: 'nessuna connessione' };
            if (o.inSnapshot && o.inSnapshot()) set('sCtl', '<div class="text-sm text-amber-200">Stai consultando uno snapshot offline: esci dallo snapshot per provare la velocità.</div>');
            else if (run) set('sCtl', `<div class="h-2 rounded-full bg-slate-800 overflow-hidden"><i class="block h-full bg-blue-500" style="width:${Math.round((T.share || 0) * 100)}%"></i></div><div class="text-sm text-slate-300 text-center">${{ ping: 'Misura del ping…', down: 'Download in corso…', up: 'Upload in corso…' }[phase] || 'Connessione al server…'}</div>${big('speed-stop', '✕ Annulla', 'bg-slate-600')}`);
            else set('sCtl', `${seg('speedmode', [['full', 'Completa<br><span class="font-normal text-xs">50–150 MB</span>'], ['light', 'Leggera<br><span class="font-normal text-xs">circa 10 MB</span>']], mode)}${big('speed', '▶ Avvia prova di velocità', 'bg-emerald-600')}<div class="text-sm ${mobile && mode === 'full' ? 'text-amber-200' : 'text-slate-400'}">${net.type && names[net.type] ? `Collegamento: ${names[net.type]}${net.vpn ? ' con VPN' : ''}. ` : ''}${mobile && mode === 'full' ? 'Sei su rete mobile: la prova completa consuma i giga del tuo piano.' : mode === 'light' ? 'La prova leggera è indicativa sulle reti molto veloci.' : ''}</div>${T && T.error ? `<div class="text-sm text-amber-200">${esc(T.error)}</div>` : ''}<div class="text-xs text-slate-400">Server pubblici di Cloudflare: ricevono il tuo indirizzo IP, come ogni sito. Le prove restano su questo dispositivo.</div>`);
            set('sList', l.length ? `<b class="block text-sm text-slate-100 px-1">Prove precedenti</b>${l.slice(0, 50).map(x => card(`<div class="flex items-center gap-2"><div class="flex-1 min-w-0"><div class="text-sm font-semibold text-slate-100">${when(x.t)}</div><div class="text-xs text-slate-400">${x.via === 'wifi' ? 'Wi‑Fi' : x.via === 'cellular' ? [x.net || 'rete mobile', x.band, x.dbm !== null && ok(x.dbm) ? `${num(x.dbm)} dBm` : ''].filter(Boolean).map(esc).join(' · ') : names[x.via] || 'rete'} · ping ${unit(x.ping, 'ms')}${x.mode === 'light' ? ' · leggera' : ''}</div></div><div class="text-sm tabular-nums text-slate-100 text-right leading-snug">⬇ <b>${n(x.down, '—')}</b><br>⬆ <b>${n(x.up, '—')}</b></div><button type="button" data-act="speed-del" data-v="${x.t}" aria-label="Elimina la prova" class="w-10 h-10 text-slate-400">🗑</button></div>`, 'pl-3 pr-1 py-1.5')).join('')}` : '');
        }
        function speedChart(T) {
            const cv = $('sChart'), w = cv.clientWidth, h = cv.clientHeight, d = Math.min(root.devicePixelRatio || 1, 3);
            if (!w) return;
            cv.width = w * d; cv.height = h * d;
            const x = cv.getContext('2d'); x.scale(d, d); x.font = '12px Inter, system-ui';
            const line = s => { const out = []; for (let i = 1; i < s.length; i++) { let j = i; while (j > 0 && s[i][0] - s[j][0] < 600) j--; if (s[i][0] > s[j][0]) out.push([s[i][0], (s[i][1] - s[j][1]) * 8 / (s[i][0] - s[j][0]) / 1000]); } return out; };
            const half = (w - 16) / 2;
            [[line(T.downSamples || []), 4, css('accent-400'), '⬇ download'], [line(T.upSamples || []), 12 + half, css('amber-400'), '⬆ upload']].forEach(([l, x0, c, t]) => {
                const top = Math.max(1, ...l.map(p => p[1])) * 1.15, end = Math.max(1000, l.length ? l[l.length - 1][0] : 0);
                x.strokeStyle = css('slate-700'); x.lineWidth = 1; x.beginPath(); x.moveTo(x0, h - 4); x.lineTo(x0 + half, h - 4); x.stroke();
                x.fillStyle = css('slate-300'); x.fillText(l.length ? `${t} · max ${num(top / 1.15, top < 12 ? 1 : 0)}` : t, x0, 12);
                x.strokeStyle = c; x.lineWidth = 2; x.lineJoin = 'round'; x.beginPath(); l.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](x0 + p[0] / end * half, h - 4 - p[1] / top * (h - 26))); x.stroke();
            });
        }
        async function linkInfo() {
            if (plugin) { try { st.link = await plugin.networkInfo(); } catch (e) { st.link = {}; } }
            else { const c = root.navigator.connection; st.link = root.navigator.onLine === false ? { type: 'none' } : c ? { type: c.type && c.type !== 'unknown' ? c.type : '', metered: c.saveData === true } : {}; }
            if (cfg.view === 'vel') renderSpeed();
        }
        async function speedTest() {
            if (st.test && st.test.running) return;
            await linkInfo();
            if (root.navigator.onLine === false || st.link.type === 'none') { st.test = null; say('Nessuna connessione: la prova non può partire.'); return; }
            const mobile = st.link.type === 'cellular' || st.link.metered === true, mode = cfg.speed || (mobile ? 'light' : 'full'), via = st.link.type || '';
            const ctrl = new AbortController(), T = st.test = { running: true, ctrl, mode, phase: '', share: 0, down: NaN, up: NaN, ping: NaN, jitter: NaN, bytes: 0 };
            renderSpeed();
            const c0 = st.scan && Date.now() - st.scan.t < 15000 ? st.scan : null;
            try {
                const r = await o.speed.run({ mode, signal: ctrl.signal, onProgress: p => { T.phase = p.phase; T.share = ({ ping: 0, down: 0.08, up: 0.56 }[p.phase]) + ({ ping: 0.08, down: 0.48, up: 0.44 }[p.phase]) * (p.share || 0); if (p.phase === 'ping') T.ping = p.ms; else { T[p.phase] = p.mbps; T[p.phase + 'Samples'] = p.samples; if (p.phase === 'down') T.downSamples = p.samples; T.bytes = p.bytes; } if (cfg.view === 'vel' && st.visible) renderSpeed(); } });
                Object.assign(T, r);
                if (r.upError) T.error = `Upload non misurato: ${r.upError}`;
                const s = via === 'cellular' ? (st.scan && Date.now() - st.scan.t < 15000 ? st.scan : c0) : null, c = s && s.serving, v = x => (ok(x) ? +x.toFixed(2) : null), pos = position();
                await store.addSpeed({ t: Date.now(), mode, down: v(r.down), up: v(r.up), ping: v(r.ping), jitter: v(r.jitter), bytes: Math.round(r.bytes), via, net: s ? label(s) : '', band: c ? c.band : '', dbm: c && ok(c.dbm) ? c.dbm : null, key: c ? C.cellKey(c) : '', lat: pos ? +pos.lat.toFixed(5) : null, lon: pos ? +pos.lon.toFixed(5) : null });
            } catch (e) { T.error = e.cancelled || ctrl.signal.aborted ? 'Prova annullata.' : root.navigator.onLine === false ? 'Connessione persa durante la prova.' : /fetch|network|load/i.test(e.message) ? 'Il server della prova non è raggiungibile da questa rete.' : e.message; }
            T.running = false; T.phase = '';
            if (st.open) { renderSpeed(); }
        }

        // ------------------------------------------------------------ statistiche
        function renderStat() {
            const now = Date.now(), d = C.daySum(store.days, cfg.period, now), N = [[5, '5G', 'accent-300'], [4, '4G', 'accent-500'], [3, '3G', 'accent-700'], [2, '2G', 'accent-800'], [0, 'Nessun segnale', 'slate-500']];
            const sc = scale(), share = v => (d.total ? v / d.total * 100 : 0), pc = v => (v > 0 && v < 1 ? '&lt;1%' : `${Math.round(v)}%`), inkOn = '#111';
            if (!store.S.loaded) return;
            const weak = [['day', 'Giorno'], ['week', 'Settimana'], ['month', 'Mese'], ['all', 'Tutto']].map(([k, n]) => [n, C.daySum(store.days, k, now)]);
            const bandUse = {}; store.S.agg.cells.forEach(r => { if (r.used > 0 && r.band) { const k = `${r.gen}G ${r.band}`; (bandUse[k] = bandUse[k] || [0, r.mhz])[0] += r.used; } });
            const B = Object.entries(bandUse).sort((a, b) => b[1][0] - a[1][0]).slice(0, 8), bt = B.reduce((a, b) => a + b[1][0], 0);
            const PER = { day: 'Oggi', week: 'Nella settimana', month: 'Nel mese', all: 'In tutto l’archivio' }, per = PER[cfg.period] || PER.all;
            const bar = (n, v, c, sub, i) => `<div ${I(i, pc(v), i && i[4] || per)} class="flex items-center gap-2 text-sm"><span class="w-[7.2rem] shrink-0 text-slate-200">${n}${sub ? ` <span class="text-xs text-slate-400">${sub}</span>` : ''}</span><span class="flex-1 h-3.5 rounded bg-slate-800"><i class="block h-full rounded" style="width:${v.toFixed(1)}%;background:${css(c)}"></i></span><b class="w-12 text-right text-slate-100 tabular-nums">${pc(v)}</b></div>`;
            const lvAll = d.lv.reduce((a, b) => a + b, 0);
            set('tBox', `${seg('period', [['day', 'Giorno'], ['week', 'Settimana'], ['month', 'Mese'], ['all', 'Tutto']], cfg.period)}${!d.total && !d.n ? card('<div class="text-sm text-slate-400">Nessuna lettura in questo periodo. Le statistiche contano le letture del rilevamento e quelle fatte con il pannello aperto.</div>')
                : `<div class="grid gap-3 lg:grid-cols-2">${card(`${title('Tempo per tipo di rete', `${span(d.total)} osservati`, true)}<div class="space-y-2 mt-2">${N.filter(([g]) => d.ms[g] > 0 || g === 4 || g === 5).map(([g, n, c]) => bar(n, share(d.ms[g]), c, '', ['tnet', 'g' + g, g])).join('')}</div>${d.on + d.off ? `<div ${I(['ton', 's'], `${Math.round(d.on / (d.on + d.off) * 100)}%`, per)} class="text-sm text-slate-300 mt-2.5">Dati mobili accesi ${Math.round(d.on / (d.on + d.off) * 100)}% · spenti ${Math.round(d.off / (d.on + d.off) * 100)}%</div>` : ''}`)}
                    ${card(`${title('Qualità del segnale', plural(lvAll, 'lettura', 'letture'), true)}<div ${I(['lvls', 's'], C.LEVEL_NAMES.map((n, i) => `${n} ${pc(lvAll ? d.lv[i] / lvAll * 100 : 0)}`).reverse().join(' · '), per)}><div class="flex gap-[2px] h-8 mt-2 text-sm font-bold" style="color:${inkOn}">${d.lv.map((v, i) => { const p = lvAll ? v / lvAll * 100 : 0; return p ? `<span class="flex items-center justify-center rounded overflow-hidden" style="width:${p}%;background:${sc[i]}" title="${C.LEVEL_NAMES[i]} ${pc(p)}">${p > 11 ? Math.round(p) + '%' : ''}</span>` : ''; }).join('')}</div><div class="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1 text-sm text-slate-300 mt-2">${C.LEVEL_NAMES.map((n, i) => `<span class="whitespace-nowrap"><i class="inline-block w-3 h-3 rounded-sm align-middle mr-1" style="background:${sc[i]}"></i>${n} <b class="text-slate-100">${pc(lvAll ? d.lv[i] / lvAll * 100 : 0)}</b></span>`).join('')}</div></div><div class="grid grid-cols-3 gap-2 mt-2.5">${kv('Minima', unit(d.min === null ? NaN : d.min, 'dBm'), '', ['pmin', 's', 4, d.min === null ? NaN : d.min, per])}${kv('Media', unit(d.avg, 'dBm'), '', ['pavg', 's', 4, d.avg, per])}${kv('Massima', unit(d.max === null ? NaN : d.max, 'dBm'), '', ['pmax', 's', 4, d.max === null ? NaN : d.max, per])}</div>`)}</div>`}
                ${card(`${title('Letture con segnale debole', 'pessimo o debole', true)}<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">${weak.map(([n, x]) => `<div ${I(['weak', n, 0, x.n ? x.weak / x.n * 100 : NaN], x.n ? `${num(x.weak)} su ${num(x.n)} (${pc(x.weak / x.n * 100)})` : '—', n)}>${kv(n, num(x.weak), x.n ? `su ${num(x.n)}` : '')}</div>`).join('')}</div>`)}
                ${B.length ? card(`${title('Bande usate', 'in tutto l’archivio', true)}<div class="space-y-2 mt-2">${B.map(([k, v]) => bar(esc(k), v[0] / bt * 100, 'accent-500', ok(v[1]) ? `${v[1]} MHz` : '', ['band', 'b' + k, +k[0], v[1], `${esc(k)} · quanto è usata`])).join('')}</div>`) : ''}
                ${store.days.length ? btn('stat-reset', '🗑 Azzera le statistiche', '', 'w-full') : ''}`);
        }

        // ------------------------------------------------------------ cronologia
        function renderLog() {
            const l = store.S.log.filter(e => cfg.log === 'all' || e.kind === cfg.log || (cfg.log === 'lost' && e.kind === 'back')).slice(-st.more * 4).reverse();
            set('kFilter', `<div class="flex items-center gap-2"><div class="flex-1 min-w-0">${seg('log', [['all', 'Tutto'], ['cell', 'Antenne'], ['net', 'Reti'], ['lost', 'Segnale']], cfg.log)}</div>${l.length ? why('#kBox') : ''}</div>`);
            set('kBox', l.length ? `<div class="grid gap-2 lg:grid-cols-2">${l.map(e => {
                const a = keyInfo(e.key), b = e.kind === 'cell' && e.from ? keyInfo(e.from) : null;
                const [i, t, d] = e.kind === 'lost' ? ['📵', 'Segnale perso', ''] : e.kind === 'back' ? ['📶', 'Segnale tornato', [e.after ? `dopo ${span(e.after)}` : '', a ? a.name : ''].filter(Boolean).join(' · ')]
                    : e.kind === 'net' ? ['🔀', `Da ${e.from}G a ${e.gen}G`, a ? a.name : ''] : b && a && b.site === a.site ? ['🔁', `Altra cella di ${a.name}`, `${b.sector} → ${a.sector}`] : ['📡', a ? a.name : 'Cella', [a && a.sector, b && `prima: ${b.name}`].filter(Boolean).join(' · ')];
                const sub = [e.band && e.kind !== 'lost' ? e.band : '', ok(e.dbm) ? `${num(e.dbm)} dBm` : ''].filter(Boolean).join(' · ');
                return `<div ${I([{ lost: 'evlost', back: 'evback', net: 'evnet' }[e.kind] || 'evcell', 'k' + e.t], esc([t, d].filter(Boolean).join(' · ')), when(e.t, true))} ${ok(e.lat) ? `data-act="log-map" data-lat="${e.lat}" data-lon="${e.lon}" role="button" tabindex="0"` : ''} class="bg-slate-900/60 border border-slate-700 rounded-xl px-3 py-2 flex items-center gap-2.5 ${ok(e.lat) ? 'cursor-pointer' : ''}"><span class="text-xl">${i}</span><div class="flex-1 min-w-0"><div class="text-sm font-semibold text-slate-100">${esc(t)}</div><div class="text-xs text-slate-400">${esc([d, sub].filter(Boolean).join(' · '))}</div></div><div class="text-right text-xs text-slate-300 tabular-nums shrink-0">${when(e.t, true)}${ok(e.lat) ? '<span class="block text-slate-400">🗺️ mappa</span>' : ''}</div></div>`;
            }).join('')}</div>${store.S.log.length > st.more * 4 ? btn('more', 'Mostra altri', '', 'w-full') : ''}${btn('log-reset', '🗑 Svuota la cronologia', '', 'w-full')}` : store.S.loaded && (plugin || !store.empty()) ? card('<div class="text-sm text-slate-400">Qui compaiono i cambi di antenna e di rete e i momenti senza segnale, letti dal rilevamento o con il pannello aperto.</div>') : '');
        }

        // ------------------------------------------------------------ telefono e SIM
        async function loadPhone() { if (!plugin) return; try { st.phone = await plugin.phoneInfo(); } catch (e) { st.phone = { error: e.message || String(e) }; } if (cfg.view === 'tel') renderTel(); }
        function renderTel() {
            const p = st.phone;
            if (!plugin) { set('pBox', ''); return; }
            if (!p) { set('pBox', card('<div class="text-sm text-slate-400">Lettura dei dati del telefono…</div>')); return; }
            if (p.error) { set('pBox', card(`<div class="text-sm text-amber-200">${esc(p.error)}</div>`)); return; }
            const country = c => { if (!c) return '—'; try { return new Intl.DisplayNames(['it'], { type: 'region' }).of(c.toUpperCase()); } catch (e) { return c.toUpperCase(); } };
            const net = n => (n ? `${(C.NETS[n] || [n])[0]}${C.netText(n) ? ` (${C.netText(n)})` : ''}` : '—'), yes = v => (v === undefined ? '—' : v ? 'sì' : 'no'), cc = c => (c && c.length > 3 ? `${c.slice(0, 3)}-${c.slice(3)}` : '—');
            const ACT = { 1: 'riceve', 2: 'invia', 3: 'riceve e invia', 4: 'in attesa' }, sims = (p.sims || []).map((s, i) => card(`${title(`${s.slot >= 0 ? `SIM ${s.slot + 1}` : p.sims.length > 1 ? (s.data ? 'SIM dei dati' : 'Altra SIM') : 'SIM'}${s.name ? ` · ${esc(s.name)}` : ''}`, [s.data ? 'dati' : '', s.voice ? 'chiamate' : '', s.esim ? 'eSIM' : ''].filter(Boolean).join(' · '), true)}${pairs([['Operatore della rete', esc(s.operator), ['pop', 'p' + i]], ['MCC-MNC della rete', cc(s.code), ['pcode', 'p' + i]], ['Paese della rete', esc(country(s.country)), ['pland', 'p' + i]], ['Operatore della SIM', esc(s.simOperator || s.carrier), ['psimop', 'p' + i]], ['MCC-MNC della SIM', cc(s.simCode), ['psimcode', 'p' + i]], ['Paese della SIM', esc(country(s.simCountry)), ['psimland', 'p' + i]], ['Stato della SIM', esc(s.state), ['pstate', 'p' + i]], ['Roaming', yes(s.roaming), ['roam', 'p' + i]], ['Rete dati', esc(net(s.dataType)), ['pdnet', 'p' + i]], i === 0 && st.scan && s.data && ['Mostrata come', esc(label(st.scan)), ['pshown', 'p' + i]], ['Rete voce', esc(s.voiceType ? net(s.voiceType) : '—'), ['pvoice', 'p' + i]], ['Dati mobili', s.dataEnabled === undefined ? '—' : s.dataEnabled ? 'accesi' : 'spenti', ['data', 'p' + i]], ['Stato dei dati', { 0: 'scollegati', 1: 'in collegamento', 2: 'collegati', 3: 'sospesi', 4: 'in scollegamento' }[s.dataState] || '—', ['pdstate', 'p' + i]], ACT[s.dataActivity] && ['Traffico ora', ACT[s.dataActivity], ['ptraf', 'p' + i]]])}`)).join('');
            const n = p.network || {};
            set('pBox', `${p.available === false ? card('<div class="text-sm text-slate-300">Questo dispositivo non ha la rete mobile.</div>') : sims}
                ${p.phonePermission || p.available === false ? '' : card(`<div class="flex items-center gap-3"><div class="flex-1"><b class="text-sm text-slate-100">Seconda SIM e dettagli</b><div class="text-sm text-slate-300 mt-0.5">Serve il permesso «Telefono». Android lo presenta con una frase sulle telefonate, ma SkyGuardian legge solo lo stato della rete: mai numeri, chiamate o messaggi. Tutto il resto funziona anche senza.</div></div>${btn(st.phoneBlocked ? 'app-settings' : 'phone', st.phoneBlocked ? 'Impostazioni' : 'Consenti')}</div>`)}
                ${card(`${title('Connessione in uso', '', true)}${pairs([['Collegamento', { wifi: 'Wi‑Fi', cellular: 'Rete mobile', ethernet: 'Cavo', none: 'Nessuno' }[n.type] || 'Altro', ['clink', 'n']], ['VPN', yes(n.vpn), ['cvpn', 'n']], ['A consumo', yes(n.metered), ['cmet', 'n']], n.downKbps > 0 && ['Stima di Android', `⬇ ${num(n.downKbps / 1000)} · ⬆ ${num(n.upKbps / 1000)} Mbit/s`, ['cest', 'n']]])}`)}
                ${card(`${title('Telefono', '', true)}${pairs([['Modello', esc(`${p.manufacturer || ''} ${p.model || ''}`.trim().replace(/^./, x => x.toUpperCase())), ['tmodel', 't']], ['Android', `${esc(p.android)} (API ${p.sdk})`, ['tos', 't']], ['Aggiornamento di sicurezza', esc(p.patch), ['tpatch', 't']], ['Processore', esc([p.soc, root.navigator.hardwareConcurrency ? `${root.navigator.hardwareConcurrency} core` : ''].filter(Boolean).join(' · ')), ['tsoc', 't']], ['Modem', esc(p.radio), ['tmodem', 't']], ['Reti del modem', esc(p.phoneType), ['tfam', 't']], ['Posti per le SIM', code(p.slots), ['tslots', 't']], p.slotStates && p.slotStates.length > 1 && ['Stato dei posti', p.slotStates.map((x, i) => `${i + 1}: ${esc(x)}`).join(' · '), ['tslotst', 't']]])}`)}`);
        }

        // ------------------------------------------------------------ esportazioni e fonti online
        async function output(name, type, parts) {
            if (plugin) {
                let first = true, buf = '';
                const push = async () => { await plugin.exportChunk({ name, text: buf, first }); first = false; buf = ''; };
                for await (const x of parts) { buf += x; if (buf.length > 200000) await push(); }
                if (buf || first) await push();
                await plugin.shareExport({ name, type });
                return;
            }
            const all = []; for await (const x of parts) all.push(x);
            const url = URL.createObjectURL(new Blob(all, { type })), a = doc.createElement('a');
            a.href = url; a.download = name; doc.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
        const stamp = () => { const d = new Date(); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`; };
        const siteRows = () => store.sites().filter(s => ok(s.lat)).map(s => ({ k: s.k, title: siteName(s), lat: s.lat, lon: s.lon, r: s.r || 0, text: `${C.operator(s.mcc, s.mnc)} ${s.gen}G, codice ${s.id}, ${s.n} letture${s.fix ? ', posizione confermata' : `, affidabilità ${C.REL_NAMES[s.rel]}`}`, props: { operatore: C.operator(s.mcc, s.mnc), generazione: s.gen, codice: s.id, letture: s.n, confermata: !!s.fix } }));
        /** File binario: nell'app passa al telefono a pezzi in base64 */
        async function outputBytes(name, type, bytes) {
            if (!plugin) { await output(name, type, [bytes]); return; }
            const STEP = 150000;   // multiplo di 3: ogni pezzo si decodifica da solo
            for (let p = 0; p === 0 || p < bytes.length; p += STEP) await plugin.exportChunk({ name, base64: field.base64(bytes.subarray(p, p + STEP)), first: p === 0 });
            await plugin.shareExport({ name, type });
        }
        async function finishEstimates() {   // prima si finiscono i calcoli, altrimenti mancherebbero delle antenne
            if (!store.pendingEstimates()) return;
            say('⏳ Calcolo delle ultime posizioni…');
            while (store.pendingEstimates()) { store.estimate(25); await new Promise(r => setTimeout(r, 0)); }
            say('');
        }
        const pngOf = cv => new Promise((res, rej) => cv.toBlob(b => (b ? b.arrayBuffer().then(a => res(new Uint8Array(a))) : rej(new Error('immagine non creata'))), 'image/png'));
        function legendImage(title) {
            const cv = doc.createElement('canvas'), x = cv.getContext('2d'), sc = covColors(); cv.width = 300; cv.height = 92;
            x.fillStyle = 'rgba(15,23,42,.88)'; x.fillRect(0, 0, 300, 92); x.fillStyle = '#fff'; x.font = '700 15px Inter, system-ui, sans-serif'; x.fillText(title, 12, 24, 276);
            const g = x.createLinearGradient(12, 0, 288, 0); sc.forEach((c, i) => g.addColorStop(0.1 + i * 0.2, field.hex(c))); x.fillStyle = g; x.fillRect(12, 36, 276, 16);
            x.fillStyle = '#e2e8f0'; x.font = '13px Inter, system-ui, sans-serif'; x.fillText('debole', 12, 72); x.textAlign = 'right'; x.fillText('forte', 288, 72); x.textAlign = 'center'; x.fillText('stima', 150, 72);
            return cv;
        }
        /** Antenne e/o copertura stimata, nel formato scelto */
        async function exportMap() {
            if (st.exporting) return;
            const wantSites = cfg.expSites, wantCov = cfg.expCov, wantReach = cfg.expReach, fmt = expFormat();
            if (!wantSites && !wantCov && !wantReach) return;
            st.exporting = true; renderArch();
            try {
                await finishEstimates();
                const src = await covSource(), view = cfg.expArea === 'view' && map ? map.getBounds() : null, picked = src.sites.filter(s => shownSite(s, src) && (!view || view.contains([s.lat, s.lon]))), ids = new Set(picked.map(s => s.k));
                let rows = wantSites ? siteRows().filter(r => ids.has(r.k)) : [], areas = [];
                if (wantReach) for (let i = 0; i < picked.length; i++) {
                    say(`⏳ Calcolo della portata: ${i + 1} di ${picked.length}`, 60000);
                    const s = picked[i], own = new Set(s.cells.map(c => c.k).concat(store.partners(s.k).map(r => r.k))), seen = (src.seenAll = src.seenAll || reachSeen(src)).filter(p => own.has(p.cell)), f = await reachCompute(src, [s], field.reachBounds(s, seen), { split: cfg.reachSplit, seen, maxCells: 6000 });
                    f.areas.forEach(x => areas.push(Object.assign(x, { title: siteName(s), operator: C.operator(s.mcc, s.mnc), mode: cfg.reachMode, color: cfg.reachSplit ? SECTOR_INK[x.sector % 6] : REACH_INK })));
                }
                src.seenAll = null;
                if (!wantCov) {
                    if (!rows.length && !areas.length) { say('Nessuna antenna con una posizione, con questi filtri.'); return; }
                    const gj = fmt === 'geojson';
                    await output(`antenne-${stamp()}.${gj ? 'geojson' : 'kml'}`, gj ? 'application/geo+json' : 'application/vnd.google-earth.kml+xml', [gj ? (areas.length ? field.withReach(C.sitesToGeoJson(rows), areas) : C.sitesToGeoJson(rows)) : field.reachKml(C.sitesToKml(rows, 'Antenne SkyGuardian'), areas)]);
                    say(plugin ? '' : 'File creato.', 5000);
                    return;
                }
                say('⏳ Calcolo della copertura…', 60000);
                const all = src.readings.filter(r => !covGen() || r.gen === covGen());
                if (!all.length) { say('Nessuna lettura con posizione per la rete scelta.'); return; }
                let b;
                if (cfg.expArea === 'view' && map) { const B = map.getBounds(); b = { s: B.getSouth(), n: B.getNorth(), w: B.getWest(), e: B.getEast() }; }
                else {
                    b = all.reduce((a, r) => ({ s: Math.min(a.s, r.lat), n: Math.max(a.n, r.lat), w: Math.min(a.w, r.lon), e: Math.max(a.e, r.lon) }), { s: 90, n: -90, w: 180, e: -180 });
                    const m = 1500 / 111320, k = m / Math.cos((b.s + b.n) / 2 * Math.PI / 180); b = { s: b.s - m, n: b.n + m, w: b.w - k, e: b.e + k };
                }
                const f = await covCompute(src, b, 25, EXPORT_CELLS, p => say(`⏳ Calcolo della copertura: ${Math.round(p * 100)}%`, 60000));
                if (!f || !f.conf.some(c => c > 0)) { say('Nell’area scelta non ci sono letture sufficienti.'); return; }
                const op = covOp(), name = op ? C.operator(op.slice(0, 3), op.slice(3)) : '', net = covGen() ? field.NET[covGen()] : 'tutte le reti', colors = covColors();
                const note = `Copertura stimata dalle letture del telefono (${net}${name ? ', ' + name : ''}), non misurata ovunque. Un punto ogni ${Math.round(f.cell)} m. ${covError(f)}${f.terrain ? ' Rilievi considerati.' : ''} Creata il ${new Date().toLocaleString('it-IT')} con SkyGuardian.`;
                const o2 = { title: `Copertura ${net}${name ? ' · ' + name : ''}`, note, colors, operator: name, sites: rows, areas }, base = `copertura-${stamp()}`;
                if (fmt === 'geojson') await output(`${base}.geojson`, 'application/geo+json', [field.withReach(field.toGeoJson(f, o2), areas)]);
                else if (fmt === 'tif') {
                    const tif = field.geoTiff(f, note);
                    if (rows.length || areas.length) await outputBytes(`${base}.zip`, 'application/zip', field.zip([['copertura.tif', tif]].concat(rows.length ? [['antenne.geojson', C.sitesToGeoJson(rows)]] : [], areas.length ? [['portata.geojson', field.withReach('', areas)]] : []))); else await outputBytes(`${base}.tif`, 'image/tiff', tif);
                } else {
                    const png = await pngOf(covImage(f, false)), leg = await pngOf(legendImage(o2.title));
                    if (fmt === 'kmz') await outputBytes(`${base}.kmz`, 'application/vnd.google-earth.kmz', field.kmz(f, png, leg, o2)); else await outputBytes(`${base}.zip`, 'application/zip', field.pngPack(f, png, leg, o2));
                }
                say(cfg.terrain && !f.terrain ? 'File creato, ma senza i rilievi: quote del terreno non disponibili.' : plugin ? '' : 'File creato.', 5000);
            } catch (e) { say('Esportazione non riuscita: ' + (e.message || e)); } finally { st.exporting = false; renderArch(); }
        }
        async function exportAs(kind, id) {
            try {
                if (kind !== 'csv') await finishEstimates();
                if (kind === 'json') await output(`reti-mobili-${stamp()}.json`, 'application/json', store.exportParts(st.status ? `${st.status.manufacturer || ''} ${st.status.model || ''}`.trim() : ''));
                else if (kind === 'csv') {
                    const list = id ? [id] : store.S.sessions.filter(s => !s.live && !s.imported).map(s => s.id);
                    if (!list.length) { say('Le letture una per una ci sono solo nei rilevamenti fatti su questo telefono.'); return; }
                    await output(`letture-${stamp()}.csv`, 'text/csv', (async function* () { let head = true; for (const k of list) { const t = C.scansToCsv(await store.scansOf(k)); yield head ? t : t.slice(t.indexOf('\n') + 1); head = false; } })());
                }
            } catch (e) { say('Esportazione non riuscita: ' + (e.message || e)); }
        }
        async function importFile(file) {
            try {
                const a = C.readArchive(await file.text());
                if (recording()) { say('Ferma prima il rilevamento in corso.'); return; }
                if (!store.empty() && !ask(`Importare «${file.name}»? Sostituisce antenne, letture, statistiche e cronologia che hai ora (${plural(store.sites().length, 'antenna', 'antenne')}). Non si può annullare.`)) return;
                await store.replaceAll(a);
                st.sel = null; st.sess = null; st.sessPath = null; st.pathKey = ''; st.best = null;
                if (map) { await currentPath(); fit(true); }
                say(`Archivio importato: ${plural(store.sites().length, 'antenna', 'antenne')}, ${plural(a.sessions.length, 'rilevamento', 'rilevamenti')}.`);
                pump(); renderView();
            } catch (e) { say(e.message || String(e), 9000); }
        }
        // ------------------------------------------------------------ esportazione per Gruppo Gite (gruppo-gite.js)
        const keepGg = () => { try { root.localStorage.setItem(o.gg.KEY, JSON.stringify(st.gg.prefs)); } catch (e) { /* solo per questa volta */ } };
        async function openGg() {
            if (st.gg) { if (!st.gg.busy) { st.gg = null; drawZones(); renderArch(); } return; }
            let t = null; try { t = root.localStorage.getItem(o.gg.KEY); } catch (e) { /* predefinite */ }
            const tracks = o.track ? await o.track().recordings() : [];
            st.gg = { prefs: o.gg.readPrefs(t), list: o.gg.recordings(store.S.sessions, tracks), size: 300, more: 30, busy: '', note: '' };
            keepGg(); drawZones(); renderArch();
        }
        const ggPicked = () => st.gg.list.filter(r => !st.gg.prefs.off.includes(r.id));
        function ggBox() {
            const g = st.gg; if (!g) return '';
            const n = ggPicked().length, dis = g.busy ? 'disabled' : '', part = (t, sub, h) => `<div class="border-t border-slate-700 pt-3 space-y-2"><div class="text-sm font-semibold text-slate-100">${t}</div>${sub ? `<div class="text-sm text-slate-300">${sub}</div>` : ''}${h}</div>`;
            const what = r => [r.track ? 'percorso' : '', r.session ? plural((r.session.summary || {}).scans || 0, 'lettura', 'letture') : '', r.track && !r.session ? 'senza antenne' : ''].filter(Boolean).join(' · ');
            return `<div id="ggBox" class="rounded-xl border border-blue-700 bg-slate-950/40 p-3 space-y-3">
                <div class="text-sm text-slate-300">Crea un file firmato con i tuoi percorsi e le letture della rete. Mandalo allo staff di Gruppo Gite: unito a quelli degli altri rende più precise antenne e copertura. L’app non lo invia da sola.</div>
                ${part('Il tuo soprannome (facoltativo)', '', `<input id="ggNick" type="text" maxlength="40" autocomplete="off" ${dis} placeholder="Per far sapere allo staff di chi è il file" value="${esc(g.prefs.nick)}" class="w-full min-h-[44px] px-3 bg-slate-700 border border-slate-600 rounded-lg text-white text-sm">`)}
                ${part(`Registrazioni: ${n} di ${num(g.list.length)}`, '', g.list.length ? `<div class="grid grid-cols-2 gap-2">${btn('gg-all', 'Tutte', dis)}${btn('gg-none', 'Nessuna', dis)}</div>${g.list.slice(0, g.more).map(r => `<div data-gg="${esc(r.id)}">${row(esc(r.name), `${when(r.startedAt)} · ${what(r)}`, toggle('gg-pick', !g.prefs.off.includes(r.id), `Esporta ${r.name}`, !!g.busy, `data-k="${esc(r.id)}"`))}</div>`).join('')}${g.list.length > g.more ? btn('gg-more', `Mostra altre (${num(g.list.length - g.more)})`, '', 'w-full') : ''}` : '<div class="text-sm text-amber-200">Nessuna registrazione finita.</div>')}
                ${part('🔒 Zone private', 'Ciò che hai registrato lì dentro non entra nel file. Aggiungi casa, lavoro e gli altri posti da non far sapere.', `${g.prefs.zones.map((z, i) => `<div data-zone="${i}" class="flex items-center justify-between gap-2"><span class="text-sm text-slate-100 min-w-0 break-words">${esc(z.name || `Zona ${i + 1}`)} · ${num(z.size)} m</span>${btn('gg-unzone', 'Togli', `data-v="${i}" ${dis}`)}</div>`).join('')}${seg('gg-size', o.gg.RADII.map(r => [r, `${num(r)} m`]), g.size)}<div class="grid grid-cols-2 gap-2">${btn('gg-here', '📍 Dove sono ora', dis)}${btn('gg-centre', '🗺️ Centro della mappa', dis)}</div><div class="text-xs text-slate-400">La zona usata è un po’ più grande e spostata a caso, così il suo centro non indica il posto esatto. Le zone restano su questo telefono.</div>`)}
                <div class="text-xs text-slate-400">Nel file ci sono anche il modello del telefono e un codice casuale, che serve a riconoscere i tuoi file successivi. Non ci sono email, numero o SIM.</div>
                ${g.note ? `<div class="text-sm text-amber-200" role="status">${esc(g.note)}</div>` : ''}
                ${btn('gg-go', g.busy || '⬇️ Crea il file', !n || g.busy ? 'disabled' : '', `w-full font-semibold ${!n ? 'opacity-40' : 'bg-blue-600 border-blue-600 text-white'}`)}</div>`;
        }
        function drawZones() {
            if (!map) return;
            if (st.ggLayer) { st.ggLayer.remove(); st.ggLayer = null; }
            if (st.gg) st.ggLayer = L.layerGroup(st.gg.prefs.zones.map(z => L.circle([z.lat, z.lon], { radius: z.r, color: '#be185d', weight: 2, dashArray: '6 6', fillOpacity: 0.12, interactive: false }))).addTo(map);
        }
        function addZone(p, missing) {
            const g = st.gg;
            if (!p) { g.note = missing; renderArch(); return; }
            const name = root.prompt('Nome della zona (lo vedi solo tu)', 'Casa'); if (name === null) return;
            g.prefs.zones.push(o.gg.makeZone(p, g.size, name)); g.note = ''; keepGg(); drawZones(); renderArch();
        }
        async function exportGg() {
            const g = st.gg; if (!g || g.busy) return;
            const tell = t => { g.busy = t; renderArch(); };
            g.note = ''; tell('⏳ Preparazione…');
            try {
                const r = await o.gg.build({ items: ggPicked(), prefs: g.prefs, sites: [...store.S.sites.values()], rawOf: store.rawOf, pathOf: store.path, gpxOf: (id, clean) => o.track().gpxOf(id, clean), crc32: field.crc32,
                    attest: async challenge => { tell('⏳ Firma del file…'); return (await plugin.attest({ challenge })).chain; }, app: o.version || '', device: st.status ? `${st.status.manufacturer || ''} ${st.status.model || ''}`.trim() : '',
                    progress: f => tell(`⏳ Preparazione: ${Math.round(f * 100)}%`) });
                await outputBytes(`gruppo-gite-${stamp()}.zip`, 'application/zip', r.bytes);
                g.note = `File creato: ${plural(r.tracks, 'percorso', 'percorsi')}, ${plural(r.sessions, 'rilevamento', 'rilevamenti')}, ${plural(r.scans, 'lettura', 'letture')}.${r.empty ? ` Senza dati da esportare: ${num(r.empty)}.` : ''}`;
            } catch (e) { g.note = 'File non creato. ' + (e.message || e); } finally { tell(''); }
        }
        const host = u => u.split('/')[2];
        async function online(kind, fn) {
            if (st.busy) return;
            if (o.inSnapshot && o.inSnapshot()) { say('Stai consultando uno snapshot offline: esci dallo snapshot per usare le fonti online.'); return; }
            if (root.navigator.onLine === false) { say('Nessuna connessione.'); return; }
            st.busy = kind; renderNet();
            try { await fn(); } catch (e) { say(`Ricerca non riuscita: ${e.message || e}`); }
            st.busy = ''; renderNet(); renderSel(); drawMap();
        }
        const searchOsm = () => online('osm', async () => {
            if (!map) return;
            if (map.getZoom() < 11) { st.mastsInfo = 'Avvicina la mappa: la zona è troppo grande.'; return; }
            const B = map.getBounds(), q = C.overpassQuery({ s: B.getSouth(), w: B.getWest(), n: B.getNorth(), e: B.getEast() }), u = 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q);
            const r = await o.http(u, { ms: 30000 });
            if (r.status === 429 || r.status === 504) throw new Error('OpenStreetMap è occupato, riprova tra un minuto.');
            if (r.status !== 200) throw new Error(`${host(u)} ha risposto ${r.status}`);
            st.masts = C.parseOverpass(r.json);
            st.mastsInfo = st.masts.length ? `${plural(st.masts.length, 'traliccio o antenna', 'tralicci e antenne')} sulla mappa. Dati © OpenStreetMap.` : 'Nessun traliccio segnato in questa zona su OpenStreetMap.';
        });
        const searchCell = src => online(src, async () => {
            const s = store.site(st.sel || serving());
            if (!s) return;
            const c = s.cells.slice().sort((a, b) => b.n - a.n)[0], name = src === 'ocid' ? 'OpenCelliD' : 'beaconDB';
            if (src === 'ocid' && !cfg.ocid) { say('Scrivi prima la tua chiave OpenCelliD.'); return; }
            let r;
            if (src === 'ocid') { const x = await o.http(C.openCellIdUrl(c, cfg.ocid), { ms: 20000 }); r = x.status === 401 || x.status === 403 ? { error: 'chiave non accettata' } : x.status === 429 ? { error: 'limite giornaliero raggiunto' } : C.parseOpenCellId(x.json); }
            else { const x = await o.http('https://api.beacondb.net/v1/geolocate', { ms: 20000, method: 'POST', body: C.beaconDbBody(c) }); r = C.parseBeaconDb(x.json); }
            st.sel = s.k; (st.online[s.k] = st.online[s.k] || {})[src] = Object.assign({ src, name }, r);
        });

        // ------------------------------------------------------------ dati dal telefono
        const reader = ({ name, offset }) => plugin.readFile({ name, offset });
        async function refresh() {
            if (!plugin) return;
            try {
                const s = await plugin.status();
                st.status = s; st.statusAt = Date.now(); st.perm = s.locationPermission;
                await store.load();
                let saved = null;
                for (const name of s.pending || []) { const r = await store.pull(name, false, reader, x => plugin.discardFile(x)); if (r.saved) saved = r.saved; }
                if (s.active) await pullCurrent(true);
                if (saved) { st.pathKey = ''; say(`💾 Rilevamento salvato: ${plural(saved.summary.scans, 'lettura', 'letture')}, ${plural(saved.summary.sites, 'antenna', 'antenne')}${REASONS[saved.reason] ? ` (${REASONS[saved.reason]})` : ''}.`); }
            } catch (e) { say('Archivio delle antenne non disponibile: ' + (e.message || e)); }
            pump();
        }
        async function pullCurrent(force) {
            if (!plugin || !recording() || (!force && Date.now() - lastFile < 4000)) return;
            lastFile = Date.now();
            const r = await store.pull('cells-current.csv', true, reader, x => plugin.discardFile(x));
            r.fresh.forEach(remember);
            const e = r.fresh[r.fresh.length - 1];
            if (e && ok(e.lat)) setPos({ lat: e.lat, lon: e.lon, acc: e.acc, t: e.t });
        }
        function setPos(p) { if (!st.pos || p.t >= st.pos.t) { st.pos = p; if (cfg.view === 'mappa' && st.visible) drawMe(); } }
        function onReading(e) {
            const s = C.normScan(C.parseScanLine(e.line));
            if (!ok(s.t)) return;
            st.meta = e; st.perm = e.permission !== false;
            if (st.scan && s.t < st.scan.t) return;
            st.scan = s; remember(s); store.seen(s);
            if (ok(s.lat)) setPos({ lat: s.lat, lon: s.lon, acc: s.acc, t: s.t });
            renderLive();
        }
        async function listen() {
            if (!plugin || handles.length) return;
            const on = async (ev, fn) => { try { handles.push(await plugin.addListener(ev, fn)); } catch (e) { /* app precedente */ } };
            await on('reading', onReading);
            await on('position', p => { setPos({ lat: p.lat, lon: p.lon, acc: p.acc, t: Date.now() }); });
            await on('stored', () => { if (st.visible) pullCurrent().then(() => { pump(); if (cfg.view === 'mappa') { renderRec(); renderSel(); renderSites(); drawMap(); } }).catch(() => {}); });
            for (const ev of ['started', 'paused', 'resumed', 'stopped']) await on(ev, () => { if (st.open || ev === 'stopped') refresh().then(renderView); });
        }
        /** Stima delle antenne a pezzetti di 10 ms, solo con il pannello in vista */
        function pump() {
            if (pumping || !st.visible || !store.pendingEstimates()) return;
            pumping = true;
            const step = () => {
                if (!st.visible) { pumping = false; store.flush(); return; }
                const done = store.estimate(10, serving() || st.sel);
                if (done.length && cfg.view === 'mappa') { drawMap(); if (done.includes(st.sel || serving())) renderSel(); renderMapInfo(); }
                if (store.pendingEstimates()) setTimeout(step, 20);
                else { pumping = false; store.flush(); if (cfg.view === 'mappa') { if (map && st.autofit && !st.sel) { st.autofit = false; fit(true); } renderSites(); renderSel(); renderMapInfo(); drawMap(); } }
            };
            setTimeout(step, 0);
        }

        // ------------------------------------------------------------ pagine
        function renderLive() {
            renderHead();
            const no = renderNeed(), v = cfg.view;
            if (!st.visible || (no && !plugin)) return;
            if (v === 'misura') renderMisura(); else if (v === 'celle') renderCelle(); else if (v === 'grafici') renderGrafici();
            else if (v === 'mappa') { const k = serving(); if (k !== st.lastServing) { st.lastServing = k; drawMap(); } renderSel(); renderBest(); }
        }
        function renderView() {
            renderHead(); renderMenu();
            const blocked = renderNeed(), v = cfg.view, hide = blocked && (!plugin || (v !== 'mappa' && !st.scan));
            VIEWS.forEach(([k]) => $('v_' + k).classList.toggle('hidden', k !== v || (hide && !(v === 'mappa' && plugin))));
            if (hide && v !== 'mappa') return;
            ({ misura: renderMisura, celle: renderCelle, mappa: renderMappa, grafici: renderGrafici, vel: renderSpeed, stat: renderStat, crono: renderLog, tel: renderTel })[v]();
        }
        async function startLive(askFor) {
            if (!plugin || !st.visible) return;
            const need = LIVE.includes(cfg.view) || cfg.view === 'vel' || cfg.view === 'tel' || cfg.view === 'stat' || cfg.view === 'crono';
            if (!need) return;
            try { const r = await plugin.startLive({ everyMs: 2000, gps: cfg.view === 'mappa', ask: !!askFor }); st.perm = r.locationPermission; renderView(); } catch (e) { /* plugin non pronto */ }
        }
        function enter() {
            st.visible = true; store.liveGap();
            renderView();
            store.load().then(async () => { await listen(); await refresh(); await startLive(); renderView(); pump(); }).catch(e => say('Archivio delle antenne non disponibile: ' + (e && e.message || e)));
            if (cfg.view === 'vel') linkInfo();
            if (cfg.view === 'tel') loadPhone();
            clearInterval(ticker);
            ticker = setInterval(() => { if (cfg.view === 'mappa') renderRec(); else if (cfg.view === 'grafici') renderGrafici(); else if (cfg.view === 'misura' && st.scan) set('mSpark', st.scan.serving ? spark() : ''); if (recording() && Date.now() - st.statusAt > 15000) plugin.status().then(s => { st.status = s; st.statusAt = Date.now(); }).catch(() => {}); }, 1000);
            if (map) setTimeout(() => map && map.invalidateSize(), 150);
        }
        function leave() {
            st.visible = false; clearInterval(ticker);
            if (plugin) plugin.stopLive().catch(() => {});
            if (st.test && st.test.running) st.test.ctrl.abort();
            store.flush();
        }
        const shown = () => st.open && doc.visibilityState !== 'hidden';
        function setOpen(open) { st.open = open; if (shown() && !st.visible) enter(); else if (!shown() && st.visible) leave(); }
        function go(v) { cfg.view = v; keep(); st.cross = {}; st.more = 30; renderView(); startLive(); if (v === 'vel') linkInfo(); if (v === 'tel') loadPhone(); if (map && v === 'mappa') setTimeout(() => { map.invalidateSize(); drawMap(); }, 60); pump(); }

        function pointAt(name, p) {
            if (!root.SkyNight || !root.SkyNight.point) return;
            root.SkyNight.point({ name, altAz: () => { const me = position(); return { alt: 0, az: me ? C.bearing(me, p) : 0 }; }, info: () => { const me = position(); return me ? rangeText(me, p) : 'posizione non disponibile'; }, hint: 'Tieni il telefono in verticale, come per una foto, e gira su te stesso. Bussola magnetica: muovi il telefono a «8» se sbaglia.', flat: true });
        }
        /** Solo antenne: '' se è partito, altrimenti il motivo */
        async function startRec() {
            try { const s = await plugin.start({ background: cfg.bg, settings: cfg.rec }); st.status = s; st.statusAt = Date.now(); st.sess = null; st.sel = null; st.pathKey = ''; if (cfg.bg && s.notifications === false) say('Notifiche negate: il rilevamento continua, ma senza i tasti Pausa e Ferma.'); renderView(); startLive(); return ''; }
            catch (e) { const why = e.message || String(e); say(why, 9000); return why; }
        }
        const ACTS = {
            view: d => go(d.v), info: (d, b) => info.openList(b), allow: () => startLive(true).then(() => refresh()).then(renderView),
            start: () => (o.onStart ? o.onStart() : startRec()), pause: async () => { const t = together(); if (t) { await t.pause(); await refresh(); renderView(); return; } st.status = await plugin.pause(); st.statusAt = Date.now(); renderView(); }, resume: async () => { const t = together(); if (t) { await t.resume(); await refresh(); renderView(); return; } st.status = await plugin.resume(); st.statusAt = Date.now(); renderView(); },
            stop: async () => { const t = together(); if (t) await t.stop(); else await plugin.stop(); await refresh(); renderView(); },
            'stop-cells': async () => { await plugin.stop(); await refresh(); renderView(); },
            bg: () => { if (recording()) return; cfg.bg = !cfg.bg; keep(); renderRec(); }, link: () => { cfg.link = !cfg.link; keep(); pushSettings(); renderSettings(); },
            'open-set': () => { const b = $('cSetBox'); b.open = true; renderSettings(); b.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
            exempt: () => (o.powerPlugin || plugin).requestBatteryExemption().catch(() => plugin.openAppSettings()), 'app-settings': () => plugin.openAppSettings(), 'note-settings': () => plugin.openNotificationSettings(), 'saver-settings': () => plugin.openBatterySaverSettings(), 'loc-settings': () => plugin.openLocationSettings(),
            range: d => { cfg.range = +d.v; keep(); st.cross = {}; renderGrafici(); }, series: d => { cfg.series[d.v] = !cfg.series[d.v]; keep(); renderGrafici(); }, sort: d => { cfg.sort = d.v; keep(); renderCelle(); }, hexgen: d => { cfg.hexGen = +d.v; keep(); drawMap(); renderMapInfo(); renderArch(); },
            sitesort: d => { cfg.siteSort = d.v; keep(); renderSites(); }, more: () => { st.more += 60; renderView(); },
            site: d => { if (cfg.view !== 'mappa') go('mappa'); currentPath().then(() => { if (!map) buildMap(); select(d.k, true); renderSites(); renderNet(); $('cMapBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); }); },
            centre: d => select(d.k, true), point: d => { const s = store.site(d.k); if (s) pointAt(siteName(s), s); },
            name: d => { const s = store.site(d.k), n = root.prompt('Nome dell’antenna (vuoto: torna al codice)', s.name); if (n === null) return; store.editSite(d.k, { name: n.trim().slice(0, 40) }).then(() => { renderView(); }); },
            pick: d => { st.sel = d.k; st.pick = d.k; renderMapInfo(); $('cMapBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); }, nopick: () => { st.pick = null; renderMapInfo(); },
            unfix: d => store.editSite(d.k, { fix: null }).then(renderView),
            'fix-mast': d => { const m = st.mast; store.editSite(d.k, { fix: { lat: m.lat, lon: m.lon, src: 'osm', ref: m.id, t: Date.now() } }).then(() => { st.mast = null; say('Posizione confermata.', 4000); renderView(); }); },
            'fix-online': d => { const r = st.online[d.k][d.v]; store.editSite(d.k, { fix: { lat: r.lat, lon: r.lon, src: d.v, ref: '', t: Date.now() } }).then(() => { delete st.online[d.k]; renderView(); }); },
            'best-map': () => { st.best = st.bestSpot; if (st.best && map) { map.setView([st.best.lat, st.best.lon], Math.max(15, map.getZoom())); drawMap(); $('cMapBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 'best-point': () => { if (st.bestSpot) pointAt('Dove prende meglio', st.bestSpot); },
            'sess-open': d => openPath(d.k).then(() => $('cMapBox').scrollIntoView({ behavior: 'smooth', block: 'start' })), 'sess-csv': d => exportAs('csv', d.k),
            'sess-gpx': d => { const t = trackOf(store.S.sessions.find(x => x.id === d.k)); return t && o.track().exportGpx(t.id); },
            'del-no': () => { st.askDel = null; renderSessions(); }, 'del-track': async d => { const t = trackOf(store.S.sessions.find(x => x.id === d.k)); st.askDel = null; if (t) await o.track().remove(t.id); st.pathKey = ''; renderView(); }, 'del-cells': d => dropSession(d.k), 'del-all': async d => { const t = trackOf(store.S.sessions.find(x => x.id === d.k)); await dropSession(d.k); if (t) await o.track().remove(t.id); renderView(); },
            'sess-name': d => { const s = store.S.sessions.find(x => x.id === d.k), t = trackOf(s), n = root.prompt(t ? 'Nome della registrazione' : 'Nome del rilevamento', (t || s).name); if (n !== null && t && n.trim()) o.track().rename(t.id, n).then(() => store.rename(d.k, n)).then(renderView); else if (n !== null) store.rename(d.k, n).then(renderView); },
            'sess-del': d => { const s = store.S.sessions.find(x => x.id === d.k); if (trackOf(s)) { st.askDel = s.id; renderSessions(); return; } if (!ask(`Eliminare «${s.name}»? ${s.imported ? 'Le antenne importate con l’archivio restano.' : 'Le sue letture si tolgono anche da antenne e mappa.'} Non si può annullare.`)) return; dropSession(d.k); },
            osm: searchOsm, ocid: () => searchCell('ocid'), beacon: () => searchCell('beacon'),
            gg: openGg, 'gg-go': exportGg, 'gg-more': () => { st.gg.more += 60; renderArch(); }, 'gg-all': () => { st.gg.prefs.off = []; keepGg(); renderArch(); }, 'gg-none': () => { st.gg.prefs.off = st.gg.list.map(r => r.id); keepGg(); renderArch(); },
            'gg-pick': d => { const p = st.gg.prefs; p.off = p.off.includes(d.k) ? p.off.filter(x => x !== d.k) : p.off.concat(d.k); keepGg(); renderArch(); }, 'gg-size': d => { st.gg.size = +d.v; renderArch(); },
            'gg-unzone': d => { st.gg.prefs.zones.splice(+d.v, 1); keepGg(); drawZones(); renderArch(); }, 'gg-here': () => addZone(position(), 'Posizione non ancora disponibile: aspetta il GPS o usa il centro della mappa.'), 'gg-centre': () => addZone(map ? { lat: map.getCenter().lat, lon: map.getCenter().lng } : null, 'Mappa non ancora pronta.'),
            'exp-json': () => exportAs('json'), 'exp-map': exportMap, 'exp-sites': () => { cfg.expSites = !cfg.expSites; keep(); renderArch(); }, 'exp-cov': () => { cfg.expCov = !cfg.expCov; keep(); renderArch(); }, 'exp-fmt': d => { cfg.expFmt = d.v; keep(); renderArch(); }, 'exp-area': d => { cfg.expArea = d.v; keep(); renderArch(); },
            lay: d => { if (!LAYERS.some(l => l[0] === d.v)) return; cfg[d.v] = !cfg[d.v]; keep(); if (map) map.closePopup(); drawMap(); renderCov(); },
            mis: d => { cfg[d.v] = !cfg[d.v]; if (!cfg.mDots && !cfg.mHex) { cfg[d.v] = true; cfg.vMis = false; } keep(); drawMap(); renderCov(); },   // spenti tutti e due: si spegne il livello
            'reach-mode': d => { cfg.reachMode = d.v === 'hear' ? 'hear' : 'use'; keep(); drawMap(); renderCov(); renderArch(); }, 'reach-opt': d => { if (d.v !== 'reachAll' && d.v !== 'reachSplit') return; cfg[d.v] = !cfg[d.v]; keep(); drawMap(); renderCov(); renderArch(); },
            'legend-off': () => showLegend(false), 'exp-reach': () => { cfg.expReach = !cfg.expReach; keep(); renderArch(); },
            terrain: () => { cfg.terrain = !cfg.terrain; keep(); drawMap(); renderCov(); }, 'cov-one': d => { cfg.covOne = d.v === '1'; keep(); drawMap(); renderCov(); renderArch(); }, 'exp-csv': () => exportAs('csv'), import: () => $('cFile').click(),
            wipe: async () => { if (recording()) { say('Ferma prima il rilevamento in corso.'); return; } if (!ask('Cancellare antenne, letture, rilevamenti, statistiche, cronologia e prove di velocità di «Reti mobili»? Non si può annullare.')) return; await wipe(); say('Archivio di «Reti mobili» cancellato.', 4000); renderView(); },
            speed: speedTest, 'speed-stop': () => { if (st.test) st.test.ctrl.abort(); }, speedmode: d => { cfg.speed = d.v; keep(); renderSpeed(); }, 'speed-del': d => store.removeSpeed(+d.v).then(renderSpeed),
            period: d => { cfg.period = d.v; keep(); renderStat(); }, 'stat-reset': () => { if (ask('Azzerare le statistiche? Antenne, mappa e cronologia restano.')) store.resetStats().then(renderStat); },
            log: d => { cfg.log = d.v; keep(); renderLog(); }, 'log-reset': () => { if (ask('Svuotare la cronologia?')) store.resetLog().then(renderLog); },
            'log-map': d => { go('mappa'); currentPath().then(() => { if (!map) buildMap(); map.setView([+d.lat, +d.lon], 16); L.popup().setLatLng([+d.lat, +d.lon]).setContent('Qui').openOn(map); $('cMapBox').scrollIntoView({ block: 'start' }); }); },
            phone: () => plugin.requestPhone().then(r => { st.phoneBlocked = !r.granted && r.blocked; loadPhone(); }),
        };
        async function dropSession(id) {
            await store.removeSession(id);
            st.askDel = null; if (st.sess === id) st.sess = null; st.pathKey = ''; st.sessPath = null; if (st.sel && !store.site(st.sel)) st.sel = null;
            pump(); if (st.visible) renderView();
            if (o.track) o.track().renderArchive();
        }
        // ------------------------------------------------------------ registrazioni insieme a GPS Tracking (t: ora di avvio del percorso)
        const sessionOf = t => store.S.sessions.find(s => !s.live && s.settings && s.settings.track === t) || null;
        /** Antenne lette in quel rilevamento, con la posizione: prima si finiscono i calcoli in sospeso */
        async function sitesOf(t) {
            const s = sessionOf(t), p = s && await store.path(s.id);
            if (!p) return [];
            while (store.pendingEstimates()) { store.estimate(25); await new Promise(r => setTimeout(r, 0)); }
            const keys = new Set(p.keys.map(k => (keyInfo(k) || {}).site));
            return siteRows().filter(x => keys.has(x.k));
        }
        async function wipe() { await store.wipe(); if (plugin) await plugin.wipe().catch(() => {}); Object.assign(st, { sel: null, sess: null, sessPath: null, pathKey: '', best: null, online: {}, masts: null, test: null, hist: [] }); }

        /** Prima di «Cancella tutti i dati»: nessuna lettura o scrittura resta in sospeso */
        async function retire() { setOpen(false); handles.splice(0).forEach(h => { try { h.remove(); } catch (e) { /* già tolto */ } }); await store.wipe().catch(() => {}); await store.close().catch(() => {}); }

        // spiegazioni: pressione lunga su una voce o tasto «i»
        const info = root.SkyCellsInfo.attach({ el, scope: () => [$('v_' + cfg.view), $('cHead')], colors: scale });
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-act]');
            if (!b || !el.contains(b) || b.disabled) return;
            const a = b.dataset.act;
            if (a.startsWith('rec-')) { const k = a.slice(4); edit({ [k]: !cfg.rec[k] }); return; }
            if (ACTS[a]) Promise.resolve(ACTS[a](b.dataset, b)).catch(x => say(x.message || String(x)));
        });
        el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) { e.preventDefault(); e.target.click(); } });
        el.addEventListener('change', e => {
            const t = e.target;
            if (t.dataset.rec) { edit({ [t.dataset.rec]: t.value === '' ? NaN : t.value }); t.value = cfg.rec[t.dataset.rec]; }
            else if (t.id === 'cOp') { cfg.plmn = t.value; keep(); drawMap(); renderCov(); renderArch(); }
            else if (t.id === 'cOcid') { cfg.ocid = t.value.trim().slice(0, 80); keep(); }
            else if (t.id === 'ggNick' && st.gg) { st.gg.prefs.nick = o.gg.cleanNick(t.value); keepGg(); }
            else if (t.id === 'cFile' && t.files[0]) { const f = t.files[0]; t.value = ''; importFile(f); }
        });
        el.addEventListener('toggle', e => { if (e.target.matches && e.target.matches('details') && e.target.open) { renderSites(); renderSessions(); renderNet(); renderArch(); renderSettings(); } }, true);
        root.addEventListener('resize', () => { if (st.visible && (cfg.view === 'grafici' || cfg.view === 'vel')) renderView(); });
        root.addEventListener('online', () => { if (st.visible && cfg.view === 'vel') linkInfo(); });
        if (root.navigator.connection && root.navigator.connection.addEventListener) root.navigator.connection.addEventListener('change', () => { if (st.visible && cfg.view === 'vel') linkInfo(); });

        // i campi mostrati nel pannello di avvio stanno fuori da questo riquadro: stessi comandi
        let launchBox = null;
        const onBox = e => {
            const t = e.target, b = e.type === 'click' && t.closest('[data-act^="rec-"]');
            if (b) { const k = b.dataset.act.slice(4); edit({ [k]: !cfg.rec[k] }); }
            else if (e.type === 'change' && t.dataset.rec) { edit({ [t.dataset.rec]: t.value === '' ? NaN : t.value }); t.value = cfg.rec[t.dataset.rec]; }
        };
        return { launch: { profile, mount(box, fn) { launchBox = box; fieldBoxes.set(box, fn); renderFields(box, false); box.addEventListener('click', onBox); box.addEventListener('change', onBox); }, unmount() { fieldBoxes.delete(launchBox); launchBox = null; } },
                 profile, settings: () => Object.assign({}, cfg.rec, { profileName: profile.label() }), start: startRec, started: () => refresh().then(() => { st.sess = null; st.sel = null; st.pathKey = ''; if (st.visible) { renderView(); startLive(); } }),
                 setBg(on) { if (recording()) return; cfg.bg = !!on; keep(); renderRec(); }, setLink(on) { cfg.link = !!on; keep(); pushSettings(); renderSettings(); },
                 ready: () => store.load(), sessionOf, sitesOf, removeOf: async t => { const s = sessionOf(t); if (s) await dropSession(s.id); },
                 setOpen, onVisibility: () => setOpen(st.open), refresh, wipe, retire, go, get recording() { return recording(); }, state: st, cfg, get map() { return map; } };
    }
    return { createPanel, KEY, clampRec, DEFAULTS, plot };
});
