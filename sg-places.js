/*
 * SkyGuardian — località predefinite modificabili (menu «Località predefinite» in Snapshot & App).
 * La prima della lista è quella caricata all'avvio. Restano sul dispositivo (anche dopo «Cancella tutti i dati»).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyPlaces = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const KEY = 'sg-places-v1';
    const MAX = 60, MAX_NAME = 40;
    const DEFAULTS = [
        ['Palermo', 38.1157, 13.3615], ['Ficuzza (Paese)', 37.882734, 13.377292], ['Rocca Busambra', 37.855219, 13.395388],
        ['Piana degli Albanesi', 37.978765, 13.290819], ['Monte Pizzuta', 37.993958, 13.263495], ['Eremo di San Felice', 37.950206, 13.609353],
        ['Piano Battaglia', 37.875479, 14.027481], ['Pizzo Carbonara', 37.894083, 14.025414], ['Piano Pomo', 37.895988, 14.066772],
        ['Piano Provenzana', 37.799139, 15.039498], ['Pizzo Deneri', 37.762688, 15.021520],
    ].map(([name, lat, lon]) => ({ name, lat, lon }));

    const num = v => {
        const s = String(v === null || v === undefined ? '' : v).trim().replace(',', '.');
        return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN;
    };
    // Una località valida {name, lat, lon}, oppure null
    function clean(p) {
        if (!p) return null;
        const name = String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
        const lat = num(p.lat), lon = num(p.lon);
        if (!name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
        return { name, lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
    }
    const value = p => `${p.lat},${p.lon}`;
    const defaults = () => DEFAULTS.map(p => Object.assign({}, p));

    function store(storage) {
        const st = () => storage || (typeof localStorage !== 'undefined' ? localStorage : null);
        function list() {
            try {
                const raw = JSON.parse(st().getItem(KEY));
                const out = Array.isArray(raw) ? raw.map(clean).filter(Boolean).slice(0, MAX) : [];
                return out.length ? out : defaults();
            } catch (e) { return defaults(); }
        }
        function write(arr) {
            try { st().setItem(KEY, JSON.stringify(arr)); return true; } catch (e) { return false; }
        }
        // index = -1: nuova località in coda. Ritorna l'indice salvato oppure -1 (dati non validi o lista piena).
        function put(index, place) {
            const p = clean(place), arr = list();
            if (!p) return -1;
            if (index >= 0 && index < arr.length) arr[index] = p;
            else { if (arr.length >= MAX) return -1; index = arr.push(p) - 1; }
            return write(arr) ? index : -1;
        }
        function remove(index) {
            const arr = list();
            if (arr.length <= 1 || index < 0 || index >= arr.length) return false;   // ne resta sempre almeno una
            arr.splice(index, 1);
            return write(arr);
        }
        function move(index, step) {
            const arr = list(), to = index + step;
            if (index < 0 || index >= arr.length || to < 0 || to >= arr.length) return false;
            arr.splice(to, 0, arr.splice(index, 1)[0]);
            return write(arr);
        }
        function reset() { try { st().removeItem(KEY); } catch (e) { /* ignora */ } }
        return { list, put, remove, move, reset };
    }

    // ---------- interfaccia ----------
    // opts: { select, onChange(), pickOnMap(lat, lon, cb), locate(cb, errCb) }
    function mount(opts) {
        const doc = document, $ = id => doc.getElementById(id);
        const S = store(), select = opts.select;
        let editing = null;   // indice in modifica, -1 = nuova, null = editor chiuso
        const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

        function fillSelect() {
            const current = select.value;
            select.textContent = '';
            S.list().forEach(p => { const o = doc.createElement('option'); o.value = value(p); o.textContent = p.name; select.appendChild(o); });
            select.value = current;   // se la località scelta non c'è più, nessuna selezione
            if (select.value !== current) select.value = '';
        }
        const BTN = 'shrink-0 text-sm w-8 h-8 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-700 transition disabled:opacity-30';
        function render() {
            const box = $('sgPlacesList');
            if (!box) return;
            const arr = S.list();
            box.innerHTML = arr.map((p, i) => `<div class="flex items-center gap-1 p-2 rounded-xl bg-slate-900 border border-slate-700" data-i="${i}">`
                + `<div class="min-w-0 flex-1"><div class="text-sm text-slate-100 truncate">${esc(p.name)}</div>`
                + `<div class="text-[10px] font-mono text-slate-400 truncate">${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}</div>`
                + (i === 0 ? '<div class="text-[10px] text-cyan-300">all\'avvio</div>' : '') + '</div>'
                + `<button type="button" class="${BTN}" data-pl="up" title="Sposta su" aria-label="Sposta su"${i === 0 ? ' disabled' : ''}>▲</button>`
                + `<button type="button" class="${BTN}" data-pl="down" title="Sposta giù" aria-label="Sposta giù"${i === arr.length - 1 ? ' disabled' : ''}>▼</button>`
                + `<button type="button" class="${BTN}" data-pl="edit" title="Modifica" aria-label="Modifica">✏️</button>`
                + `<button type="button" class="${BTN}" data-pl="del" title="Elimina" aria-label="Elimina"${arr.length === 1 ? ' disabled' : ''}>🗑️</button></div>`).join('');
            $('sgPlacesCount').textContent = String(arr.length);
        }
        const msg = (text, bad) => { const m = $('sgPlaceMsg'); m.textContent = text || ''; m.className = 'text-[11px] ' + (bad ? 'text-red-300' : 'text-slate-400'); };
        function setCoords(lat, lon) { $('sgPlaceLat').value = Number(lat).toFixed(6); $('sgPlaceLon').value = Number(lon).toFixed(6); }
        function openEditor(i) {
            editing = i;
            const p = i >= 0 ? S.list()[i] : null;
            $('sgPlaceTitle').textContent = p ? 'Modifica località' : 'Nuova località';
            $('sgPlaceName').value = p ? p.name : '';
            $('sgPlaceLat').value = p ? p.lat : '';
            $('sgPlaceLon').value = p ? p.lon : '';
            msg('');
            $('sgPlaceEditor').classList.remove('hidden');
            $('sgPlaceEditor').scrollIntoView({ block: 'nearest' });
        }
        function closeEditor() { editing = null; $('sgPlaceEditor').classList.add('hidden'); }
        function changed() { fillSelect(); render(); if (opts.onChange) opts.onChange(); }

        function save() {
            const data = { name: $('sgPlaceName').value, lat: $('sgPlaceLat').value, lon: $('sgPlaceLon').value };
            if (!clean(data)) { msg('Servono un nome e coordinate valide (latitudine ±90, longitudine ±180).', true); return; }
            const old = editing >= 0 ? S.list()[editing] : null;
            const wasSelected = old && select.value === value(old);
            if (S.put(editing, data) < 0) { msg('Impossibile salvare (lista piena o spazio esaurito).', true); return; }
            closeEditor();
            if (wasSelected) {   // la località in uso cambia: aggiorna la dashboard
                select.textContent = '';
                changed();
                select.value = value(clean(data));
                select.dispatchEvent(new Event('change'));
            } else changed();
        }

        $('sgPlacesCard').addEventListener('click', ev => {
            const b = ev.target.closest('[data-pl]');
            if (!b) return;
            const act = b.dataset.pl, row = b.closest('[data-i]'), i = row ? +row.dataset.i : -1;
            if (act === 'add') openEditor(-1);
            else if (act === 'edit') openEditor(i);
            else if (act === 'up' || act === 'down') { if (S.move(i, act === 'up' ? -1 : 1)) { closeEditor(); changed(); } }
            else if (act === 'del') { const p = S.list()[i]; if (p && confirm(`Eliminare «${p.name}»?`) && S.remove(i)) { closeEditor(); changed(); } }
            else if (act === 'reset') { if (confirm('Ripristinare l\'elenco iniziale? Le tue modifiche andranno perse.')) { S.reset(); closeEditor(); changed(); } }
            else if (act === 'save') save();
            else if (act === 'cancel') closeEditor();
            else if (act === 'map') {
                const c = clean({ name: 'x', lat: $('sgPlaceLat').value, lon: $('sgPlaceLon').value });
                opts.pickOnMap(c ? c.lat : NaN, c ? c.lon : NaN, (lat, lon) => { setCoords(lat, lon); msg(''); });
            } else if (act === 'device') {
                msg('Rilevamento della posizione…');
                opts.locate((lat, lon, acc) => { setCoords(lat, lon); msg(`Posizione del dispositivo (±${Math.round(acc)} m).`); }, text => msg(text, true));
            }
        });
        // incolla «38.11, 13.36» nel campo latitudine
        $('sgPlaceLat').addEventListener('change', () => {
            const m = /^\s*([+-]?\d+(?:\.\d+)?)\s*[,;\s]\s+([+-]?\d+(?:\.\d+)?)\s*$/.exec($('sgPlaceLat').value);
            if (m) setCoords(m[1], m[2]);
        });
        fillSelect();
        render();
    }

    return { KEY, MAX, DEFAULTS, clean, value, store, mount };
});
