/*
 * SkyGuardian — profili di registrazione.
 * Profili personalizzati con nome per GPS Tracking («track») e per le antenne di Reti mobili («cells»), combinazioni dei due
 * (un nome solo per entrambi) e pannello di avvio unico: da una parte o dall'altra si registra il percorso, le antenne o tutti e due.
 * I valori in uso restano nei rispettivi pannelli: qui stanno solo i profili salvati.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    root.SkyProfiles = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';
    const KEY = 'sg-profiles-v1', MAX_NAME = 40;
    const KINDS = ['track', 'cells', 'combos'];
    const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const copy = v => JSON.parse(JSON.stringify(v));
    /** Confronto che non dipende dall'ordine dei campi */
    const canon = v => (v && typeof v === 'object' && !Array.isArray(v) ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v));
    const same = (a, b) => canon(a) === canon(b);

    // ---------------------------------------------------------------- preset delle antenne
    // l'avviso di segnale perso è una scelta personale: i preset non lo toccano
    const CELL_PRESETS = {
        balanced: { label: 'Equilibrato', hint: 'Il giusto compromesso per tutti i giorni.', everyS: 15, minM: 25, minBattery: 15, maxHours: 12, slowStill: true, keepAwake: true },
        precise: { label: 'Preciso', hint: 'Molte letture ravvicinate: antenne stimate meglio, più batteria.', everyS: 10, minM: 10, minBattery: 15, maxHours: 12, slowStill: true, keepAwake: true },
        walk: { label: 'A piedi', hint: 'Passo lento: rallenta quando ti fermi.', everyS: 20, minM: 20, minBattery: 15, maxHours: 12, slowStill: true, keepAwake: true },
        vehicle: { label: 'Veicolo', hint: 'Letture fitte, senza rallentare ai semafori.', everyS: 10, minM: 50, minBattery: 15, maxHours: 12, slowStill: false, keepAwake: true },
        battery: { label: 'Risparmio energetico', hint: 'Poche letture, si ferma prima: a schermo spento possono esserci salti.', everyS: 60, minM: 100, minBattery: 25, maxHours: 12, slowStill: true, keepAwake: false },
        long: { label: 'Lunga durata', hint: 'Per viaggi di più giorni: nessun limite di ore.', everyS: 120, minM: 200, minBattery: 15, maxHours: 0, slowStill: true, keepAwake: false },
    };
    const values = p => { const o = copy(p); delete o.label; delete o.hint; return o; };
    /** Preset con gli stessi valori (per le impostazioni salvate prima dei profili), altrimenti 'custom' */
    const matchCells = r => Object.keys(CELL_PRESETS).find(k => { const v = values(CELL_PRESETS[k]); return Object.keys(v).every(x => v[x] === r[x]); }) || 'custom';

    // ---------------------------------------------------------------- archivio dei profili
    let db = null;
    function clean(d) {
        const out = { v: 1 };
        KINDS.forEach(k => {
            const seen = new Set();
            out[k] = (d && Array.isArray(d[k]) ? d[k] : []).filter(r => r && typeof r.id === 'string' && /^[\w-]+$/.test(r.id) && !seen.has(r.id) && seen.add(r.id) && typeof r.name === 'string' && (k === 'combos' ? r.track && r.cells && r.track.data && r.cells.data : r.data && typeof r.data === 'object'));
        });
        return out;
    }
    function load() {
        if (db) return db;
        let d = null;
        try { d = JSON.parse(root.localStorage.getItem(KEY) || 'null'); } catch (e) { /* si riparte da zero */ }
        return (db = clean(d));
    }
    function save() {
        let ok = true;
        try { root.localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { ok = false; }
        if (root.dispatchEvent && root.CustomEvent) root.dispatchEvent(new root.CustomEvent('sg-profiles'));
        return ok;
    }
    const list = kind => load()[kind].slice().sort((a, b) => a.name.localeCompare(b.name, 'it'));
    const get = (kind, id) => load()[kind].find(r => r.id === id) || null;
    /** Nome pulito e mai doppio: «Moto», «Moto 2»… */
    function freeName(kind, name, except) {
        const base = String(name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) || 'Profilo', used = new Set(load()[kind].filter(r => r.id !== except).map(r => r.name.toLowerCase()));
        let n = base, i = 2;
        while (used.has(n.toLowerCase())) { const t = ` ${i++}`; n = base.slice(0, MAX_NAME - t.length) + t; }
        return n;
    }
    let seq = 0;
    function add(kind, name, rec) {
        const r = Object.assign({ id: Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 5), name: freeName(kind, name) }, copy(rec));
        load()[kind].push(r); save();
        return r;
    }
    function update(kind, id, patch) { const r = get(kind, id); if (!r) return null; if (patch.name !== undefined) patch = Object.assign({}, patch, { name: freeName(kind, patch.name, id) }); Object.assign(r, copy(patch)); save(); return r; }
    function duplicate(kind, id, name) { const r = get(kind, id); if (!r) return null; const c = copy(r); delete c.id; delete c.name; return add(kind, name || `${r.name} (copia)`, c); }
    function remove(kind, id) { load(); db[kind] = db[kind].filter(r => r.id !== id); save(); }

    // ---------------------------------------------------------------- profilo in uso di un pannello
    /**
     * Collega i profili alle impostazioni di un pannello. o: { kind, presets: { chiave: { label, hint } }, get() → impostazioni (con «profile»),
     * set(impostazioni), preset(chiave) → impostazioni, pick(impostazioni) → solo i valori che fanno parte del profilo, summary(impostazioni) → testo, locked() }
     */
    function adapter(o) {
        const idOf = p => (typeof p === 'string' && p.startsWith('u:') ? p.slice(2) : '');
        const a = {
            kind: o.kind, presets: o.presets, locked: o.locked || (() => false), summary: () => o.summary(o.get()), data: () => o.pick(o.get()),
            /** Chiave valida: preset, «u:codice» o 'custom' */
            key() { const p = o.get().profile, id = idOf(p); return id ? (get(o.kind, id) ? p : 'custom') : o.presets[p] ? p : 'custom'; },
            user() { const id = idOf(a.key()); return id ? get(o.kind, id) : null; },
            dirty() { const r = a.user(); return !!r && !same(o.pick(r.data), a.data()); },
            name() { const k = a.key(), r = a.user(); return r ? r.name : o.presets[k] ? o.presets[k].label : 'Personalizzato'; },
            label: () => a.name() + (a.dirty() ? ' (modificato)' : ''),
            /** Dopo un ritocco a mano: un profilo tuo resta scelto (con le modifiche da salvare), un preset diventa «Personalizzato» */
            edited: () => (a.user() ? a.key() : 'custom'),
            apply(k) { const id = idOf(k), r = id && get(o.kind, id); if (r) o.set(Object.assign({}, o.get(), copy(r.data), { profile: k })); else if (o.presets[k]) o.set(Object.assign(o.preset(k), { profile: k })); else o.set(Object.assign({}, o.get(), { profile: 'custom' })); },
            restore(data) { o.set(Object.assign({}, o.get(), copy(data), { profile: 'custom' })); },
            saveAs(name) { const r = add(o.kind, name, { data: a.data() }); o.set(Object.assign({}, o.get(), { profile: 'u:' + r.id })); return r; },
            saveChanges() { const r = a.user(); if (r) update(o.kind, r.id, { data: a.data() }); },
            /** Copia dei valori in uso con un altro nome, subito scelta */
            duplicate: name => a.saveAs(name || `${a.name()} (copia)`),
            remove() { const r = a.user(); if (!r) return; o.set(Object.assign({}, o.get(), { profile: 'custom' })); remove(o.kind, r.id); },
        };
        return a;
    }

    // ---------------------------------------------------------------- combinazioni
    /** Foto di un profilo in uso: il riferimento se è pulito, e sempre i valori (valgono se il profilo viene eliminato) */
    const snap = a => ({ p: a.dirty() ? 'custom' : a.key(), data: a.data() });
    const comboOf = (trk, cel) => ({ track: snap(trk), cells: snap(cel) });
    function applyPart(a, part) { const known = part.p !== 'custom' && (a.presets[part.p] || (part.p.startsWith('u:') && get(a.kind, part.p.slice(2)))); if (known) a.apply(part.p); else a.restore(part.data); }
    const partName = (a, part) => (a.presets[part.p] ? a.presets[part.p].label : part.p.startsWith('u:') && get(a.kind, part.p.slice(2)) ? get(a.kind, part.p.slice(2)).name : 'personalizzato');
    /** La combinazione corrisponde ancora a ciò che è scelto? I profili per riferimento, gli altri per valore */
    const partSame = (a, part) => (part.p !== 'custom' && (a.presets[part.p] || get(a.kind, part.p.slice(2))) ? a.key() === part.p && !a.dirty() : same(part.data, a.data()));
    const comboSame = (c, trk, cel) => partSame(trk, c.track) && partSame(cel, c.cells);

    // ---------------------------------------------------------------- interfaccia
    const B = 'min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-40 ';
    const btn = (act, t, cls, attr) => `<button type="button" data-p="${act}" ${attr || ''} class="${B}${cls || 'border border-slate-600 text-slate-100 hover:bg-slate-700'}">${t}</button>`;
    const BLUE = 'bg-blue-600 text-white hover:brightness-110', RED = 'bg-red-600 text-white hover:brightness-110';
    const toggle = (act, on, label, off) => `<button type="button" role="switch" data-p="${act}" aria-checked="${!!on}" aria-label="${esc(label)}" ${off ? 'disabled' : ''} class="relative shrink-0 w-12 h-7 rounded-full transition-colors ${on ? 'bg-blue-600' : 'bg-slate-600'} ${off ? 'opacity-40' : ''}"><i class="absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}"></i></button>`;
    const nameBox = (v, ask, ok) => `<div class="rounded-lg border border-blue-500 bg-blue-950/30 p-2.5 space-y-2"><label class="block text-sm text-slate-200">${ask}<input data-name type="text" maxlength="${MAX_NAME}" value="${esc(v)}" autocomplete="off" enterkeyhint="done" class="mt-1.5 w-full min-h-[46px] px-3 bg-slate-700 border border-slate-600 rounded-lg text-white text-base"></label><div class="grid grid-cols-2 gap-2">${btn('ok', ok || 'Salva', BLUE)}${btn('no', 'Annulla')}</div></div>`;
    const askBox = t => `<div class="rounded-lg border border-red-800 bg-red-950/30 p-2.5 space-y-2"><div class="text-sm text-slate-100">${t}</div><div class="grid grid-cols-2 gap-2">${btn('ok', 'Elimina', RED)}${btn('no', 'Annulla')}</div></div>`;
    function focusName(el) { const i = el.querySelector('[data-name]'); if (!i) return; i.focus({ preventScroll: true }); i.select(); i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.querySelector('[data-p="ok"]').click(); } if (e.key === 'Escape') { e.stopPropagation(); el.querySelector('[data-p="no"]').click(); } }); }

    /** Scelta del profilo con salva, rinomina, duplica ed elimina. id: codice del menù a tendina */
    function bar(el, a, o) {
        o = o || {};
        let mode = '';
        function render() {
            const k = a.key(), u = a.user(), dirty = a.dirty(), off = a.locked(), mine = list(a.kind), P = a.presets[k];
            if (off) mode = '';
            const acts = off ? '' : mode === 'save' ? nameBox(u ? `${u.name} 2` : 'Il mio profilo', 'Nome del nuovo profilo') : mode === 'rename' && u ? nameBox(u.name, 'Nuovo nome') : mode === 'dup' ? nameBox(`${a.name()} (copia)`, 'Nome della copia', 'Duplica')
                : mode === 'del' && u ? askBox(`Eliminare il profilo «${esc(u.name)}»? I valori restano in uso come «Personalizzato».`)
                : `<div class="grid ${u && !dirty ? 'grid-cols-3' : dirty ? 'grid-cols-2' : 'grid-cols-1'} gap-2">${dirty ? btn('keep', '💾 Salva modifiche', BLUE) + btn('undo', '↩ Annulla modifiche') + btn('save', '➕ Salva come nuovo', '', 'style="grid-column:1/-1"')
                    : u ? btn('rename', '✏️ Rinomina') + btn('dup', '⧉ Duplica') + btn('del', '🗑 Elimina', 'border border-red-800 text-red-200 hover:bg-red-950') : k === 'custom' ? btn('save', '💾 Salva con nome', BLUE) : btn('dup', '⧉ Duplica e personalizza')}</div>`;
            el.innerHTML = `<div class="space-y-2"><label class="block"><span class="sr-only">Profilo</span><select ${o.id ? `id="${o.id}"` : ''} data-sel ${off ? 'disabled' : ''} class="w-full min-h-[48px] px-3 text-base font-semibold bg-slate-700 border border-slate-600 rounded-lg text-white disabled:opacity-50">
                <optgroup label="Predefiniti">${Object.entries(a.presets).map(([x, p]) => `<option value="${x}" ${x === k ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</optgroup>
                ${mine.length ? `<optgroup label="I miei profili">${mine.map(r => `<option value="u:${r.id}" ${'u:' + r.id === k ? 'selected' : ''}>${esc(r.name)}${'u:' + r.id === k && dirty ? ' (modificato)' : ''}</option>`).join('')}</optgroup>` : ''}
                ${k === 'custom' ? '<option value="custom" selected>Personalizzato</option>' : ''}</select></label>
                <div class="text-sm text-slate-300">${esc(a.summary())}</div>${P && P.hint ? `<div class="text-xs text-slate-400">${esc(P.hint)}</div>` : ''}${acts}</div>`;
            focusName(el);
            if (o.onRender) o.onRender();
        }
        el.addEventListener('change', e => { if (e.target.matches('[data-sel]')) { mode = ''; a.apply(e.target.value); render(); } });
        el.addEventListener('click', e => {
            const b = e.target.closest('[data-p]');
            if (!b || b.disabled) return;
            const x = b.dataset.p, name = (el.querySelector('[data-name]') || {}).value;
            if (x === 'ok') { const m = mode, u = a.user(); mode = ''; if (m === 'save') a.saveAs(name); else if (m === 'dup') a.duplicate(name); else if (m === 'rename' && u) update(a.kind, u.id, { name: name || u.name }); else if (m === 'del') a.remove(); }
            else if (x === 'keep') a.saveChanges();
            else if (x === 'undo') a.apply(a.key());
            else mode = x === 'no' ? '' : x;
            render();
        });
        const again = () => { if (!mode) render(); };
        if (root.addEventListener) root.addEventListener('sg-profiles', again);
        render();
        return { render, destroy: () => root.removeEventListener('sg-profiles', again) };
    }

    // ---------------------------------------------------------------- pannello di avvio
    const UI_KEY = 'sg-launch-v1';
    let sheet = null;
    /**
     * o: { from: 'track'|'cells', track: parte, cells: parte | null, both (ultima scelta), cellsWhy / trackWhy (perché non si può), everyS() , power() → stato batteria, fix(cosa), start({ track, cells }) }
     * parte: { profile (adapter), mount(elemento) → { render }, unmount() }
     */
    function openLaunch(o) {
        if (sheet) return sheet.done;
        const doc = root.document, wrap = doc.createElement('div');
        let resolve;
        const done = new Promise(r => { resolve = r; });
        const S = { track: o.from === 'track' || (!!o.both && !o.trackWhy), cells: o.from === 'cells' || (!!o.both && !o.cellsWhy), mode: '', combo: '', busy: false, power: null, err: '' };
        if (!o.cells || o.cellsWhy) S.cells = false;
        if (o.trackWhy) S.track = false;
        const combos = () => (o.cells ? list('combos') : []), both = () => S.track && S.cells;
        try { S.combo = root.localStorage.getItem(UI_KEY) || ''; } catch (e) { /* nessuna */ }
        if (!get('combos', S.combo)) S.combo = '';
        if (S.combo && !(both() && comboSame(get('combos', S.combo), o.track.profile, o.cells.profile))) S.combo = '';

        wrap.id = 'sgLaunch';
        wrap.className = 'fixed inset-0 flex items-end sm:items-center justify-center bg-black/70';
        wrap.style.zIndex = 95;
        const part = (k, icon, t) => `<section data-part="${k}" class="min-w-0 rounded-xl border p-3"><div class="flex items-center gap-3"><span class="text-2xl leading-none">${icon}</span><div class="flex-1 min-w-0"><div class="text-base font-bold text-slate-100">${t}</div><div data-sub class="text-sm text-slate-400"></div></div><span data-tg></span></div>
            <div data-body class="mt-3 space-y-2"><div data-bar></div><details class="rounded-lg border border-slate-700 bg-slate-950/40"><summary class="list-none cursor-pointer min-h-[46px] px-3 flex items-center justify-between gap-2 text-sm font-semibold text-slate-100 [&::-webkit-details-marker]:hidden"><span>⚙️ Personalizza i valori</span><span>▾</span></summary><div data-fields class="px-2.5 pb-2.5"></div></details></div></section>`;
        wrap.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="sgLaunchT" class="w-full max-w-4xl flex flex-col bg-slate-900 border border-slate-700 rounded-t-2xl sm:rounded-2xl shadow-2xl" style="max-height:94vh;max-height:94dvh">
            <div class="flex items-center justify-between gap-3 px-4 pt-3 pb-2"><h2 id="sgLaunchT" tabindex="-1" class="text-lg font-bold text-slate-100 outline-none">Cosa registri?</h2><button type="button" data-p="close" aria-label="Chiudi" class="w-11 h-11 -mr-2 rounded-full text-xl text-slate-300 hover:bg-slate-700">✕</button></div>
            <div data-scroll class="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-3 space-y-3"><div data-combos></div><div class="grid gap-3 ${o.cells ? 'md:grid-cols-2 md:items-start' : ''}">${part('track', '🥾', 'Percorso GPS')}${o.cells ? part('cells', '📡', 'Antenne') : ''}</div><div data-link></div><div data-bg></div></div>
            <div data-foot class="border-t border-slate-700 px-4 pt-3" style="padding-bottom:max(12px,env(safe-area-inset-bottom))"></div></div>`;
        let waiting = false;
        const q = s => wrap.querySelector(s), box = k => q(`[data-part="${k}"]`);
        const parts = { track: o.track, cells: o.cells }, mounts = {};
        // ogni ritocco fatto qui aggiorna anche combinazioni, riepilogo e pulsante
        Object.keys(parts).forEach(k => { const p = parts[k]; if (!p) return; mounts[k] = { bar: bar(box(k).querySelector('[data-bar]'), p.profile, { onRender: () => later() }), fields: p.mount(box(k).querySelector('[data-fields]'), () => { mounts[k].bar.render(); }) }; });
        function later() { if (waiting) return; waiting = true; Promise.resolve().then(() => { waiting = false; if (sheet) render(); }); }

        function renderCombos() {
            const el = q('[data-combos]'), l = combos(), c = get('combos', S.combo), T = o.track.profile, N = o.cells && o.cells.profile;
            if (!l.length || !o.cells || o.trackWhy || o.cellsWhy) { el.innerHTML = ''; return; }
            const dirty = c && !(both() && comboSame(c, T, N));
            el.innerHTML = `<div class="text-sm font-semibold text-slate-300 mb-1.5">Le mie combinazioni</div><div class="flex flex-wrap gap-2">${l.map(x => `<button type="button" data-p="combo" data-id="${x.id}" aria-pressed="${x.id === S.combo}" class="min-h-[52px] max-w-full text-left px-3 py-1.5 rounded-xl border ${x.id === S.combo ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-600 bg-slate-800 text-slate-100'}"><span class="block text-sm font-bold break-words">${esc(x.name)}${x.id === S.combo && dirty ? ' •' : ''}</span><span class="block text-xs ${x.id === S.combo ? '' : 'text-slate-400'}">${esc(partName(T, x.track))} + ${esc(partName(N, x.cells))}</span></button>`).join('')}</div>
                ${!c ? '' : S.mode === 'c-rename' ? `<div class="mt-2">${nameBox(c.name, 'Nuovo nome')}</div>` : S.mode === 'c-dup' ? `<div class="mt-2">${nameBox(`${c.name} (copia)`, 'Nome della copia', 'Duplica')}</div>` : S.mode === 'c-del' ? `<div class="mt-2">${askBox(`Eliminare la combinazione «${esc(c.name)}»? I due profili restano.`)}</div>`
                    : `<div class="grid ${dirty ? 'grid-cols-2' : 'grid-cols-3'} gap-2 mt-2">${dirty ? btn('c-keep', '💾 Salva modifiche', BLUE) + btn('c-undo', '↩ Annulla modifiche') : btn('c-rename', '✏️ Rinomina') + btn('c-dup', '⧉ Duplica') + btn('c-del', '🗑 Elimina', 'border border-red-800 text-red-200 hover:bg-red-950')}</div>`}`;
            focusName(el);
        }
        function render() {
            const scroll = q('[data-scroll]').scrollTop;
            if (!/^c-/.test(S.mode) || !q('[data-combos] [data-name]')) renderCombos();
            [['track', o.trackWhy], ['cells', o.cellsWhy]].forEach(([k, why]) => {
                const b = box(k); if (!b) return;
                b.className = `min-w-0 rounded-xl border p-3 ${S[k] ? 'border-blue-500 bg-slate-950/50' : 'border-slate-700 bg-slate-950/20'}`;
                b.querySelector('[data-body]').classList.toggle('hidden', !S[k]);
                b.querySelector('[data-sub]').textContent = why || (S[k] ? '' : k === 'track' ? 'Non registrare il percorso' : 'Non rilevare le antenne');
                b.querySelector('[data-tg]').innerHTML = toggle('on-' + k, S[k], k === 'track' ? 'Percorso GPS' : 'Antenne', !!why);
            });
            const s = o.everyS ? o.everyS() : 10, link = q('[data-link]');
            if (!(S.mode === 'c-new' && link.querySelector('[data-name]') && both())) {
                link.innerHTML = !both() ? '' : `<div class="rounded-xl border border-slate-700 bg-slate-950/40 p-3 space-y-2"><div class="flex gap-2.5"><span class="text-xl leading-none">🔗</span><div class="text-sm text-slate-300"><b class="text-slate-100">Una sola registrazione.</b> La apri da GPS Tracking e da Reti mobili. Ogni punto del GPX riporta la copertura (5G, LTE, 3G, EDGE…), letta ogni ${s} s: a 50 km/h circa ogni ${Math.round(s * 50 / 3.6 / 10) * 10} m.</div></div>${S.mode === 'c-new' ? nameBox('La mia combinazione', 'Nome della combinazione') : S.combo ? '' : btn('c-new', '💾 Salva questa combinazione', 'w-full border border-slate-600 text-slate-100 hover:bg-slate-700')}</div>`;
                if (S.mode === 'c-new') focusName(link);
            }
            q('[data-bg]').innerHTML = powerBox(S.power);
            q('[data-foot]').innerHTML = `${S.err ? `<div role="alert" class="text-sm text-amber-200 pb-2">${esc(S.err)}</div>` : ''}<button type="button" data-p="start" ${S.busy || !(S.track || S.cells) ? 'disabled' : ''} class="w-full min-h-[52px] rounded-xl bg-emerald-600 text-white text-base font-bold shadow-lg hover:brightness-110 transition disabled:opacity-40">${S.busy ? '⏳ Avvio…' : both() ? '▶ Avvia percorso + antenne' : S.track ? '▶ Avvia percorso' : S.cells ? '▶ Avvia antenne' : 'Scegli cosa registrare'}</button>`;
            q('[data-scroll]').scrollTop = scroll;
        }
        /** Sempre visibile (solo app): cosa può interrompere la registrazione a schermo spento */
        function powerBox(P) {
            if (!P) return '';
            const line = (i, t, what, b) => `<div class="flex items-center gap-2"><span class="shrink-0">${i}</span><div class="flex-1 min-w-0">${t}</div>${btn('fix', b, '', `data-what="${what}"`)}</div>`;
            return `<div class="rounded-xl border border-slate-700 bg-slate-950/40 p-3 space-y-2 text-sm text-slate-300"><div class="font-bold text-slate-100">Per registrare senza interruzioni</div><div class="text-slate-400">La registrazione continua anche ad app chiusa e a schermo spento, con una notifica. Si chiude con Ferma.</div>
                ${line(P.ignoringBatteryOptimizations ? '✅' : '⚠️', `Batteria dell’app: <b>${P.ignoringBatteryOptimizations ? 'Senza restrizioni' : 'Ottimizzata'}</b>`, 'exempt', 'Scegli')}
                ${line(P.backgroundRestricted ? '⚠️' : '✅', `Attività in background <b>${P.backgroundRestricted ? 'limitata' : 'consentita'}</b>`, 'app', 'Apri')}
                ${line(P.notifications === false ? '⚠️' : '✅', `Notifiche <b>${P.notifications === false ? 'bloccate' : 'consentite'}</b>`, 'app', 'Apri')}
                ${line(P.powerSaveMode ? '⚠️' : '🔋', `Risparmio energetico <b>${P.saverLevel === 2 ? 'attivo (massimo)' : P.powerSaveMode ? 'attivo' : 'non attivo'}</b>`, 'saver', 'Modifica')}</div>`;
        }
        function setCombo(id) { S.combo = id; try { root.localStorage.setItem(UI_KEY, id); } catch (e) { /* ignora */ } }
        function useCombo(c) { S.track = S.cells = true; applyPart(o.track.profile, c.track); applyPart(o.cells.profile, c.cells); mounts.track.bar.render(); mounts.cells.bar.render(); }
        async function readPower() { try { S.power = o.power ? await o.power() : null; } catch (e) { S.power = null; } if (sheet) render(); }
        const ACTS = {
            close: () => close(), 'on-track': () => { S.track = !S.track; }, 'on-cells': () => { S.cells = !S.cells; },
            combo: d => { S.mode = ''; setCombo(d.id); useCombo(get('combos', d.id)); },
            'c-keep': () => { update('combos', S.combo, comboOf(o.track.profile, o.cells.profile)); S.track = S.cells = true; }, 'c-undo': () => useCombo(get('combos', S.combo)),
            fix: d => Promise.resolve(o.fix && o.fix(d.what)).catch(() => {}).then(readPower),
            no: () => { S.mode = ''; q('[data-combos]').innerHTML = ''; },
            ok: d => {
                const m = S.mode, i = (wrap.querySelector(m === 'c-new' ? '[data-link] [data-name]' : '[data-combos] [data-name]') || {}).value; S.mode = '';
                if (m === 'c-new') setCombo(add('combos', i || 'La mia combinazione', comboOf(o.track.profile, o.cells.profile)).id);
                else if (m === 'c-rename') update('combos', S.combo, { name: i || get('combos', S.combo).name });
                else if (m === 'c-dup') setCombo(duplicate('combos', S.combo, i).id);
                else if (m === 'c-del') { const id = S.combo; setCombo(''); remove('combos', id); }
                renderCombos();
            },
            start: async () => {
                S.busy = true; S.err = ''; render();
                let why = '';
                try { why = await o.start({ track: S.track, cells: S.cells }) || ''; } catch (e) { why = e.message || String(e); }
                S.busy = false;
                if (why) { S.err = why; return; }
                close(true);
            },
        };
        wrap.addEventListener('click', async e => {
            if (e.target === wrap) { close(); return; }
            const b = e.target.closest('[data-p]');
            if (!b || b.disabled || b.closest('[data-bar]')) return;   // i profili hanno i loro pulsanti
            const x = b.dataset.p;
            if (ACTS[x]) await ACTS[x](b.dataset); else if (/^c-/.test(x)) { S.mode = x; if (x !== 'c-new') renderCombos(); }
            if (sheet) render();
        });
        const onKey = e => {
            if (e.key === 'Escape') { e.preventDefault(); close(); return; }
            if (e.key !== 'Tab') return;
            const f = [...wrap.querySelectorAll('button:not([disabled]),select:not([disabled]),input:not([disabled]),summary')].filter(x => x.offsetParent);
            if (!f.length) return;
            if (e.shiftKey && (doc.activeElement === f[0] || !wrap.contains(doc.activeElement))) { e.preventDefault(); f[f.length - 1].focus(); }
            else if (!e.shiftKey && doc.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
        };
        // tasto Indietro del telefono: chiude il pannello invece di lasciare la pagina
        const onPop = () => close(false, true);
        const before = doc.activeElement, overflow = doc.body.style.overflow;
        function close(ok, popped) {
            if (!sheet || S.busy) return;
            sheet = null;
            root.removeEventListener('popstate', onPop); doc.removeEventListener('keydown', onKey, true); root.removeEventListener('focus', readPower);
            Object.keys(parts).forEach(k => { if (parts[k]) { parts[k].unmount(); mounts[k].bar.destroy(); } });
            wrap.remove(); doc.body.style.overflow = overflow;
            if (!popped && root.history.state && root.history.state.sgLaunch) root.history.back();
            if (before && before.focus) before.focus({ preventScroll: true });
            resolve(!!ok);
        }
        sheet = { done, close };
        doc.body.appendChild(wrap); doc.body.style.overflow = 'hidden';
        try { root.history.pushState({ sgLaunch: 1 }, ''); } catch (e) { /* ignora */ }
        root.addEventListener('popstate', onPop); doc.addEventListener('keydown', onKey, true); root.addEventListener('focus', readPower);
        render(); readPower(); q('#sgLaunchT').focus({ preventScroll: true });
        return done;
    }

    return { KEY, UI_KEY, CELL_PRESETS, presetValues: values, matchCells, list, get, add, update, duplicate, remove, freeName, adapter, bar, openLaunch, comboOf, comboSame, applyPart, same, reload: () => { db = null; } };
});
