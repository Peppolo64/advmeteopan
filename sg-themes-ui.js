/*
 * SkyGuardian — gestione dei temi grafici (pagina Snapshot & App).
 * Preset fissi + temi dell'utente: applica, modifica (con «Salva modifiche»), duplica, rinomina, elimina,
 * esporta / importa (codice di testo o file) per portarli tra app e sito. Tutto resta sul dispositivo.
 */
(function () {
    'use strict';
    const doc = document;
    const $ = id => doc.getElementById(id);
    const T = () => window.SkyTheme;
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const same = (a, b) => !!a && !!b && T().FIELDS.every(f => String(a[f.key]).toLowerCase() === String(b[f.key]).toLowerCase());
    const BTN = 'text-[10px] sm:text-[11px] px-1.5 sm:px-2 py-1 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-700 transition';

    // ---------------- stato ----------------
    function activeInfo() {
        const th = T(), cur = th.load();
        let a = th.getActive();
        if (a && a.kind === 'preset' && !th.PRESETS[a.id]) a = null;
        let base = null, name = '';
        if (a && a.kind === 'preset') { base = th.PRESETS[a.id].colors; name = th.PRESETS[a.id].name; }
        if (a && a.kind === 'saved') {
            const t = th.listSaved().find(x => x.id === a.id);
            if (t) { base = t.colors; name = t.name; } else a = null;
        }
        if (!a) {   // colori uguali a un preset o a un tema salvato: lo riconosce
            const pk = Object.keys(th.PRESETS).find(k => same(th.PRESETS[k].colors, cur));
            const sv = !pk && th.listSaved().find(t => same(t.colors, cur));
            if (pk) { a = { kind: 'preset', id: pk }; base = th.PRESETS[pk].colors; name = th.PRESETS[pk].name; }
            else if (sv) { a = { kind: 'saved', id: sv.id }; base = sv.colors; name = sv.name; }
        }
        return { a, base, name, cur, dirty: !base || !same(base, cur) };
    }
    const manual = () => { if (window.SkyAutoTheme && window.SkyAutoTheme.suspend()) msg('Tema automatico spento: ora scegli tu.'); };
    function use(colors, active) {
        manual();
        const th = T();
        th.save(colors);
        th.apply(colors);
        th.setActive(active);
    }
    function msg(text, bad) {
        const m = $('sgThemeMsg');
        if (m) { m.textContent = text || ''; m.className = 'text-[11px] min-h-[1em] ' + (bad ? 'text-red-300' : 'text-emerald-300'); }
    }

    // ---------------- disegno ----------------
    function preview(c) {
        return `<div class="h-12 sm:h-14 rounded-lg border p-1.5 flex gap-1.5" style="background:${c.bg};border-color:${c.border}">`
            + `<div class="flex-1 rounded-md border p-1.5" style="background:${c.card};border-color:${c.interactive}">`
            + `<div class="h-1.5 w-3/4 rounded" style="background:${c.text}"></div><div class="h-1 w-1/2 rounded mt-1" style="background:${c.muted}"></div>`
            + `<div class="h-2.5 w-2/3 rounded mt-1.5" style="background:${c.interactive};border:1px solid ${c.border}"></div></div>`
            + `<div class="w-7 flex flex-col gap-1 rounded-md p-1" style="background:${c.surface}"><div class="h-3 rounded" style="background:${c.accent}"></div>`
            + `<div class="h-1.5 rounded" style="background:${c.amber}"></div><div class="h-1.5 rounded" style="background:${c.emerald}"></div><div class="h-1.5 rounded" style="background:${c.red}"></div></div></div>`;
    }
    function card(kind, id, name, colors, info) {
        const isActive = info.a && info.a.kind === kind && info.a.id === id;
        const badge = isActive ? `<span class="shrink-0 whitespace-nowrap text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">${info.dirty ? 'in uso*' : 'in uso'}</span>` : '';
        const actions = kind === 'preset'
            ? `<button type="button" class="${BTN}" data-th="dup" title="Crea una copia modificabile" aria-label="Duplica">⧉<span class="hidden sm:inline"> Duplica</span></button>`
            : `<button type="button" class="${BTN}" data-th="edit" title="Modifica" aria-label="Modifica">✏️<span class="hidden sm:inline"> Modifica</span></button>`
              + `<button type="button" class="${BTN}" data-th="dup" title="Duplica" aria-label="Duplica">⧉<span class="hidden sm:inline"> Duplica</span></button>`
              + `<button type="button" class="${BTN}" data-th="ren" title="Rinomina" aria-label="Rinomina">🏷️<span class="hidden sm:inline"> Rinomina</span></button>`
              + `<button type="button" class="${BTN} hover:text-red-300" data-th="del" title="Elimina" aria-label="Elimina">🗑️</button>`;
        return `<div class="p-1.5 sm:p-2 rounded-xl border min-w-0 ${isActive ? 'border-cyan-400 bg-cyan-500/5' : 'border-slate-700 bg-slate-900'} space-y-2" data-th-kind="${kind}" data-th-id="${esc(id)}">`
            + `<button type="button" class="block w-full text-left space-y-1.5" data-th="apply" title="Applica">${preview(colors)}`
            + `<span class="flex items-center justify-between gap-1 min-w-0"><span class="text-xs sm:text-sm text-slate-100 truncate">${esc(name)}</span>${badge}</span></button>`
            + `<div class="flex flex-wrap gap-1">${actions}</div></div>`;
    }
    function render() {
        const th = T();
        if (!th || !$('sgThemeFields')) return;
        const info = activeInfo();
        $('sgThemePresets').innerHTML = Object.keys(th.PRESETS).map(k => card('preset', k, th.PRESETS[k].name, th.PRESETS[k].colors, info)).join('');
        const saved = th.listSaved();
        $('sgThemeSaved').innerHTML = saved.length ? saved.map(t => card('saved', t.id, t.name, t.colors, info)).join('')
            : '<p class="text-[11px] text-slate-500 col-span-2">Nessun tema salvato. Duplica un preset oppure cambia i colori qui sotto e premi «Salva come nuovo».</p>';

        let head;
        if (info.a && info.a.kind === 'saved') head = `<span class="text-sm text-slate-200">Stai modificando <strong class="text-white">«${esc(info.name)}»</strong></span>`;
        else if (info.a) head = `<span class="text-sm text-slate-200">Preset <strong class="text-white">«${esc(info.name)}»</strong> <span class="text-[11px] text-slate-400">(le modifiche si salvano come nuovo tema)</span></span>`;
        else head = '<span class="text-sm text-slate-200">Colori personalizzati</span>';
        if (info.dirty) head += '<span class="text-[11px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">● modifiche non salvate</span>';
        head += '<span class="flex-1"></span>';
        if (info.dirty && info.a && info.a.kind === 'saved') head += '<button type="button" data-th-act="save" class="px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold transition">💾 Salva modifiche</button>';
        head += `<button type="button" data-th-act="savenew" class="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200 text-xs hover:bg-slate-700 transition">＋ Salva come nuovo</button>`;
        if (info.dirty && info.base) head += `<button type="button" data-th-act="revert" class="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-300 text-xs hover:bg-slate-700 transition">↩️ Annulla modifiche</button>`;
        $('sgThemeEditHead').innerHTML = head;

        $('sgThemeFields').innerHTML = th.FIELDS.map(f => {
            const hex = info.cur[f.key];
            return `<div class="flex items-center gap-3" data-sg-field="${f.key}">`
                + `<input type="color" class="sg-swatch cursor-pointer bg-transparent" value="${hex}" aria-label="${esc(f.label)}">`
                + `<div class="min-w-0 flex-1"><div class="text-sm text-slate-100">${esc(f.label)}</div><div class="text-[10px] text-slate-500 truncate">${esc(f.hint)}</div></div>`
                + `<input type="text" class="sg-hex w-[5.6rem] px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 focus:border-cyan-400 focus:outline-none" value="${hex}" spellcheck="false" aria-label="${esc(f.label)} esadecimale">`
                + `<input type="text" class="sg-rgb w-[7.2rem] px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 focus:border-cyan-400 focus:outline-none hidden sm:block" value="${th.parseHex(hex).join(', ')}" spellcheck="false" aria-label="${esc(f.label)} RGB">`
                + `</div>`;
        }).join('');
    }
    // ---------------- campi colore ----------------
    function parseColor(v) {
        v = String(v || '').trim();
        const th = T();
        if (th.parseHex(v)) return th.toHex(th.parseHex(v));
        const m = /^(?:rgb\s*\()?\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)?$/i.exec(v);
        if (m) { const rgb = [m[1], m[2], m[3]].map(Number); if (rgb.every(x => x <= 255)) return th.toHex(rgb); }
        return null;
    }
    function onField(e) {
        manual();
        const row = e.target.closest('[data-sg-field]');
        if (!row) return;
        const hex = parseColor(e.target.value), final = e.type === 'change';
        if (!hex) { if (final) e.target.classList.add('border-red-500'); return; }
        e.target.classList.remove('border-red-500');
        const th = T(), cur = th.load();
        cur[row.dataset.sgField] = hex;
        th.save(cur);
        th.apply(cur);   // il tema attivo resta lo stesso: ora risulta «modificato»
        row.querySelector('.sg-swatch').value = hex;
        if (e.target.classList.contains('sg-swatch') || final) row.querySelector('.sg-hex').value = hex;
        if (!e.target.classList.contains('sg-rgb') || final) row.querySelector('.sg-rgb').value = th.parseHex(hex).join(', ');
        if (final) render();
    }

    // ---------------- azioni sui temi ----------------
    function askName(question, def) {
        const n = window.prompt(question, def || '');
        return n === null ? null : T().cleanName(n);
    }
    function onCard(e) {
        const btn = e.target.closest('[data-th]');
        const box = e.target.closest('[data-th-kind]');
        if (!btn || !box) return;
        const th = T(), kind = box.dataset.thKind, id = box.dataset.thId, act = btn.dataset.th;
        const saved = th.listSaved();
        const src = kind === 'preset' ? { name: th.PRESETS[id].name, colors: th.PRESETS[id].colors } : saved.find(t => t.id === id);
        if (!src) return;
        if (act === 'apply' || act === 'edit') {
            const info = activeInfo();
            if (info.dirty && info.a && info.a.kind === 'saved' && !(info.a.kind === kind && info.a.id === id)
                && !confirm(`Il tema «${info.name}» ha modifiche non salvate. Passare a «${src.name}» e perderle?`)) return;
            use(src.colors, { kind, id });
            render();
            msg(act === 'edit' ? `Modifica i colori qui sotto, poi premi «Salva modifiche».` : `Tema «${src.name}» applicato.`);
            if (act === 'edit') { const f = $('sgThemeEditHead'); if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
            return;
        }
        if (act === 'dup') {
            if (saved.length >= th.MAX_SAVED) { msg(`Puoi salvare al massimo ${th.MAX_SAVED} temi: eliminane uno.`, true); return; }
            const t = { id: th.newId(), name: th.uniqueName(`${src.name} (copia)`, saved), colors: src.colors };
            saved.push(t);
            if (!th.writeSaved(saved)) { msg('Salvataggio non riuscito (memoria non disponibile).', true); return; }
            use(t.colors, { kind: 'saved', id: t.id });
            render();
            msg(`Creato «${t.name}»: ora puoi modificarlo.`);
            return;
        }
        if (act === 'ren') {
            const n = askName('Nuovo nome del tema:', src.name);
            if (!n) return;
            src.name = th.uniqueName(n, saved, src.id);
            th.writeSaved(saved);
            render();
            msg(`Tema rinominato in «${src.name}».`);
            return;
        }
        if (act === 'del') {
            if (!confirm(`Eliminare il tema «${src.name}»?`)) return;
            const info = activeInfo();
            th.writeSaved(saved.filter(t => t.id !== id));
            if (info.a && info.a.kind === 'saved' && info.a.id === id) th.setActive(null);   // i colori restano in uso, non più legati al tema
            render();
            msg(`Tema «${src.name}» eliminato.`);
        }
    }
    function onHead(e) {
        const b = e.target.closest('[data-th-act]');
        if (!b) return;
        const th = T(), info = activeInfo(), saved = th.listSaved();
        if (b.dataset.thAct === 'save' && info.a && info.a.kind === 'saved') {
            const t = saved.find(x => x.id === info.a.id);
            if (!t) return;
            t.colors = info.cur;
            th.writeSaved(saved);
            render();
            msg(`Modifiche salvate in «${t.name}».`);
        } else if (b.dataset.thAct === 'savenew') {
            if (saved.length >= th.MAX_SAVED) { msg(`Puoi salvare al massimo ${th.MAX_SAVED} temi: eliminane uno.`, true); return; }
            const n = askName('Nome del nuovo tema:', info.a ? th.uniqueName(`${info.name} (modificato)`, saved) : 'Il mio tema');
            if (!n) return;
            const t = { id: th.newId(), name: th.uniqueName(n, saved), colors: info.cur };
            saved.push(t);
            if (!th.writeSaved(saved)) { msg('Salvataggio non riuscito (memoria non disponibile).', true); return; }
            th.setActive({ kind: 'saved', id: t.id });
            render();
            msg(`Tema «${t.name}» salvato su questo dispositivo.`);
        } else if (b.dataset.thAct === 'revert' && info.base) {
            use(info.base, info.a);
            render();
            msg('Modifiche annullate.');
        }
    }

    // ---------------- esporta / importa ----------------
    function showIO(mode) {
        const box = $('sgThemeIO'), th = T();
        if (!box.classList.contains('hidden') && box.dataset.mode === mode) { box.classList.add('hidden'); return; }
        box.dataset.mode = mode;
        box.classList.remove('hidden');
        const native = doc.documentElement.classList.contains('native-app');
        if (mode === 'export') {
            const saved = th.listSaved();
            if (!saved.length) { box.innerHTML = '<p class="text-xs text-slate-400">Non ci sono temi salvati da esportare.</p>'; return; }
            box.innerHTML = `<p class="text-xs text-slate-300">Codice con i tuoi ${saved.length} temi: copialo e incollalo in «Importa» nell'app o sul sito.</p>`
                + `<textarea id="sgThemeCode" readonly rows="3" class="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] font-mono text-slate-200">${esc(th.exportCode(saved))}</textarea>`
                + `<div class="flex flex-wrap gap-2"><button type="button" data-io="copy" class="px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold">📋 Copia codice</button>`
                + (native ? '' : `<button type="button" data-io="file" class="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200 text-xs hover:bg-slate-700">💾 Scarica file</button>`) + `</div>`;
        } else {
            box.innerHTML = `<p class="text-xs text-slate-300">Incolla il codice esportato oppure scegli il file dei temi. I temi con lo stesso nome vengono aggiunti con un numero.</p>`
                + `<textarea id="sgThemeImportText" rows="3" placeholder="SKYGUARDIAN-TEMI:…" class="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] font-mono text-slate-200"></textarea>`
                + `<div class="flex flex-wrap items-center gap-2"><button type="button" data-io="import" class="px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold">⬇️ Importa</button>`
                + `<label class="px-3 py-1.5 rounded-lg border border-slate-600 text-slate-200 text-xs hover:bg-slate-700 cursor-pointer">📂 Scegli file<input id="sgThemeFile" type="file" accept=".json,.txt,application/json,text/plain" class="hidden"></label></div>`;
            $('sgThemeFile').addEventListener('change', ev => {
                const f = ev.target.files && ev.target.files[0];
                if (!f) return;
                f.text().then(txt => { $('sgThemeImportText').value = txt; doImport(); }).catch(() => msg('File non leggibile.', true));
            });
        }
    }
    function doImport() {
        const th = T();
        let list;
        try { list = th.parseImport($('sgThemeImportText').value); } catch (err) { msg('Importazione non riuscita: ' + err.message + '.', true); return; }
        const saved = th.listSaved();
        let added = 0;
        for (const t of list) {
            if (saved.length >= th.MAX_SAVED) break;
            if (saved.some(s => same(s.colors, t.colors) && s.name.toLowerCase() === t.name.toLowerCase())) continue;   // già presente
            saved.push({ id: th.newId(), name: th.uniqueName(t.name, saved), colors: t.colors });
            added++;
        }
        th.writeSaved(saved);
        $('sgThemeIO').classList.add('hidden');
        render();
        msg(added ? `Importati ${added} temi.` : 'Nessun tema nuovo da importare (già presenti o limite raggiunto).', !added);
    }
    function onIO(e) {
        const b = e.target.closest('[data-io]');
        if (!b) return;
        const code = $('sgThemeCode');
        if (b.dataset.io === 'copy' && code) {
            const done = () => msg('Codice copiato negli appunti.');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.value).then(done, () => { code.select(); doc.execCommand('copy'); done(); });
            else { code.select(); doc.execCommand('copy'); done(); }
        } else if (b.dataset.io === 'file' && code) {
            const a = doc.createElement('a');
            a.href = URL.createObjectURL(new Blob([code.value], { type: 'text/plain' }));
            a.download = 'skyguardian-temi.txt';
            doc.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        } else if (b.dataset.io === 'import') doImport();
    }

    function init() {
        if (!T() || !$('sgThemeCard')) return;
        render();
        $('sgThemeFields').addEventListener('input', onField);
        $('sgThemeFields').addEventListener('change', onField);
        $('sgThemePresets').addEventListener('click', onCard);
        $('sgThemeSaved').addEventListener('click', onCard);
        $('sgThemeEditHead').addEventListener('click', onHead);
        $('sgThemeIO').addEventListener('click', onIO);
        $('sgThemeCard').querySelectorAll('[data-sg-theme-act]').forEach(b => b.addEventListener('click', () => showIO(b.dataset.sgThemeAct)));
    }

    window.SkyThemesUI = { init, render };
})();
