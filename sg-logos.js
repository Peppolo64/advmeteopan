/*
 * SkyGuardian — loghi dell'app. UNICA definizione di disegni e palette: la usa la pagina (logo in app e favicon)
 * e android-app/scripts/build-logos.js (icone della schermata Home), così i due coincidono.
 * Coordinate 108×108 come le icone adattive Android: visibile il quadrato centrale 72×72, disegno entro raggio 30.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyLogos = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const KEY = 'sg-logo-v1', ORIGINAL = 'original';

    // bg1→bg2: sfumatura dall'alto a sinistra; fg: disegno; accent: dettaglio
    const PALETTES = [
        ['oled', 'OLED Ciano', '#0c2a33', '#000000', '#22d3ee', '#f59e0b'],
        ['chiaro', 'Chiaro', '#ffffff', '#dbe4ef', '#1d4ed8', '#ea580c'],
        ['ice', 'Ice', '#f2f9fe', '#b9ddf2', '#075985', '#0ea5e9'],
        ['sabbia', 'Sabbia', '#fffaf0', '#e6d6b5', '#7c3f06', '#c2410c'],
        ['notte', 'Visione notturna', '#1f0505', '#000000', '#f87171', '#fb923c'],
        ['ambra', 'Ambra', '#2a1d05', '#000000', '#fbbf24', '#f97316'],
        ['foresta', 'Foresta', '#14532d', '#03140a', '#86efac', '#fde047'],
        ['tramonto', 'Tramonto', '#9f1239', '#2a0a3a', '#ffe4e6', '#fdba74'],
        ['viola', 'Viola notte', '#4c2a9e', '#0e0626', '#e9defe', '#f0abfc'],
        ['classico', 'Classico', '#2563eb', '#0f172a', '#f1f5f9', '#38bdf8'],
        ['grafite', 'Grafite', '#3f3f46', '#111113', '#fafafa', '#a1a1aa'],
        ['alba', 'Alba', '#fdba74', '#be185d', '#ffffff', '#fef08a'],
    ].map(([id, name, bg1, bg2, fg, accent]) => ({ id, name, bg1, bg2, fg, accent }));

    const n = v => Math.round(v * 100) / 100;
    const circle = (x, y, r) => `M${n(x - r)},${y}a${r},${r} 0 1,0 ${n(2 * r)},0a${r},${r} 0 1,0 ${n(-2 * r)},0z`;
    // livelli: fill/stroke = 'fg' | 'accent'; w = spessore del tratto; a = opacità
    const fill = (d, c, a) => ({ d, fill: c, a: a || 1 });
    const line = (d, c, w, a) => ({ d, stroke: c, w, a: a || 1 });
    const star = (x, y, r) => `M${x},${y - r}L${n(x + r * 0.28)},${n(y - r * 0.28)}L${x + r},${y}L${n(x + r * 0.28)},${n(y + r * 0.28)}L${x},${y + r}L${n(x - r * 0.28)},${n(y + r * 0.28)}L${x - r},${y}L${n(x - r * 0.28)},${n(y - r * 0.28)}z`;
    const CLOUD = 'M38,68a11,11 0 0,1 1,-22a15,15 0 0,1 29,-2a12,12 0 0,1 2,24z';

    const DESIGNS = [
        { id: 'vetta', name: 'Vetta', layers: [fill('M27,72L49,40L57,52L63,45L81,72z', 'fg'), fill('M49,40L55,49L51,48L48,52L45,46z', 'accent'), fill(circle(68, 35, 6), 'accent')] },
        { id: 'cime', name: 'Cime', layers: [line('M27,70L45,44L56,60L65,50L81,70', 'fg', 5), line('M32,79L76,79', 'fg', 3, 0.45), fill(star(62, 33, 9), 'accent')] },
        { id: 'bussola', name: 'Bussola', layers: [line(circle(54, 54, 27), 'fg', 4), fill('M54,32L61,54L47,54z', 'accent'), fill('M54,76L47,54L61,54z', 'fg', 0.75), fill(circle(54, 54, 3.5), 'fg')] },
        { id: 'mirino', name: 'Mirino', layers: [line(circle(54, 54, 21), 'fg', 4, 0.45), line('M54,24L54,35M54,73L54,84M24,54L35,54M73,54L84,54', 'fg', 4), line('M44,64L63,45', 'fg', 5), fill(circle(65, 43, 5), 'accent'), fill(circle(54, 54, 4), 'fg')] },
        { id: 'luna', name: 'Luna', layers: [fill('M60,28a27,27 0 1,0 20,40a22,22 0 0,1 -20,-40z', 'fg'), fill(star(72, 40, 8), 'accent'), fill(star(65, 55, 4), 'accent')] },
        { id: 'pianeta', name: 'Pianeta', layers: [fill(circle(54, 54, 17), 'fg'), line('M38,47C26,54 24,62 30,65C39,69 63,62 76,52C86,44 83,38 70,41', 'accent', 4), fill(circle(72, 71, 3), 'fg'), fill(circle(35, 34, 2.5), 'fg')] },
        { id: 'sole', name: 'Sole e nuvole', layers: [fill(circle(66, 40, 9), 'accent'), line('M66,24L66,27M82,40L79,40M77,29L75,31M55,29L57,31M77,51L75,49', 'accent', 3), fill(CLOUD, 'fg')] },
        { id: 'fulmine', name: 'Temporale', layers: [fill('M38,60a11,11 0 0,1 1,-22a15,15 0 0,1 29,-2a12,12 0 0,1 2,24z', 'fg'), fill('M56,52L44,70L53,70L49,84L66,63L56,63L62,52z', 'accent')] },
    ];

    const palette = id => PALETTES.find(p => p.id === id) || null;
    const design = id => DESIGNS.find(d => d.id === id) || null;
    /** 'vetta_oled' → {design, palette}; null per l'originale o un id sconosciuto */
    function parse(id) {
        const [d, p, extra] = String(id || '').split('_');
        return !extra && design(d) && palette(p) ? { design: d, palette: p } : null;
    }
    const clean = id => (parse(id) ? id : ORIGINAL);

    function svg(designId, paletteId) {
        const d = design(designId), p = palette(paletteId), g = `sgl-${d.id}-${p.id}`;
        const shapes = d.layers.map(l => l.fill
            ? `<path d="${l.d}" fill="${p[l.fill]}" fill-opacity="${l.a}"/>`
            : `<path d="${l.d}" fill="none" stroke="${p[l.stroke]}" stroke-width="${l.w}" stroke-opacity="${l.a}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="100%" height="100%"><defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1">`
            + `<stop offset="0" stop-color="${p.bg1}"/><stop offset="1" stop-color="${p.bg2}"/></linearGradient></defs>`
            + `<rect x="18" y="18" width="72" height="72" fill="url(#${g})"/>${shapes}</svg>`;
    }

    // Palette più vicina ai colori di un tema (accento e sfondo)
    function paletteFor(colors) {
        const rgb = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16) || 0);
        const dist = (a, b) => rgb(a).reduce((s, v, i) => s + (v - rgb(b)[i]) ** 2, 0);
        let best = PALETTES[0], score = Infinity;
        PALETTES.forEach(p => {
            const s = Math.min(dist(p.fg, colors.accent), dist(p.bg1, colors.accent)) + 0.6 * Math.min(dist(p.bg2, colors.bg), dist(p.bg1, colors.bg));
            if (s < score) { score = s; best = p; }
        });
        return best.id;
    }

    // ---------- interfaccia ----------
    // opts: { plugin: plugin nativo Logo (solo app Android) oppure null }
    function mount(opts) {
        const doc = document, $ = id => doc.getElementById(id), plugin = opts.plugin;
        let current = ORIGINAL, pick = null;
        try { current = clean(localStorage.getItem(KEY)); } catch (e) { /* resta l'originale */ }

        const original = '<img src="icon-192.png" alt="" style="width:100%;height:100%;object-fit:cover">';
        const art = id => { const c = parse(id); return c ? svg(c.design, c.palette) : original; };
        function show(id) {
            doc.querySelectorAll('.sg-logo').forEach(el => { el.innerHTML = art(id); });
            const link = doc.querySelector('link[rel="icon"][sizes="32x32"], link[rel="icon"]');
            const c = parse(id);
            if (link && c) link.href = 'data:image/svg+xml,' + encodeURIComponent(svg(c.design, c.palette));
        }
        const msg = text => { const m = $('sgLogoMsg'); if (m) m.textContent = text || ''; };
        const chosen = () => (pick.design === ORIGINAL ? ORIGINAL : `${pick.design}_${pick.palette}`);
        function render() {
            if (!$('sgLogoDesigns')) return;
            const tile = (id, name, inner) => `<button type="button" data-logo-design="${id}" aria-pressed="${pick.design === id}" class="p-2 rounded-xl border ${pick.design === id ? 'border-cyan-400 bg-cyan-500/10' : 'border-slate-700 bg-slate-900'} flex flex-col items-center gap-1 min-w-0">`
                + `<span class="block w-14 h-14 rounded-2xl overflow-hidden">${inner}</span><span class="text-[10px] text-slate-300 truncate max-w-full">${name}</span></button>`;
            $('sgLogoDesigns').innerHTML = tile(ORIGINAL, 'Originale', original) + DESIGNS.map(d => tile(d.id, d.name, svg(d.id, pick.palette))).join('');
            $('sgLogoPalettes').innerHTML = PALETTES.map(p => `<button type="button" data-logo-palette="${p.id}" title="${p.name}" aria-label="${p.name}" aria-pressed="${pick.palette === p.id}" class="h-9 rounded-lg border-2 ${pick.palette === p.id ? 'border-cyan-400' : 'border-slate-700'}" style="background:linear-gradient(135deg,${p.bg1},${p.bg2});color:${p.fg}">●<span style="color:${p.accent}">●</span></button>`).join('');
            $('sgLogoPalettesBox').classList.toggle('hidden', pick.design === ORIGINAL);
            $('sgLogoPreview').innerHTML = art(chosen());
            $('sgLogoName').textContent = pick.design === ORIGINAL ? 'Originale' : `${design(pick.design).name} · ${palette(pick.palette).name}`;
            $('sgLogoApply').disabled = chosen() === current;
        }
        function setCurrent(id) {
            current = id;
            try { localStorage.setItem(KEY, id); } catch (e) { /* ignora */ }
            show(id);
        }
        const fromCurrent = () => { pick = parse(current) || { design: ORIGINAL, palette: 'oled' }; };

        async function apply() {
            const id = chosen();
            if (plugin) {
                if (!confirm('Cambiare il logo? Cambia anche l\'icona sulla Home: l\'app potrebbe chiudersi e l\'icona potrebbe spostarsi (in quel caso rimettila dal cassetto delle app).')) return;
                const before = current;
                setCurrent(id);
                try { await plugin.set({ id }); msg('✅ Logo cambiato. La Home può impiegare qualche secondo ad aggiornarsi.'); }
                catch (e) { setCurrent(before); msg('⚠️ Icona non cambiata: ' + (e && e.message || e)); }
            } else { setCurrent(id); msg('✅ Logo cambiato.'); }
            render();
        }

        const card = $('sgLogoCard');
        if (card) card.addEventListener('click', ev => {
            const d = ev.target.closest('[data-logo-design]'), p = ev.target.closest('[data-logo-palette]');
            if (d) pick.design = d.dataset.logoDesign;
            else if (p) pick.palette = p.dataset.logoPalette;
            else if (ev.target.closest('#sgLogoTheme')) {
                pick.palette = paletteFor(window.SkyTheme ? SkyTheme.load() : { accent: '#22d3ee', bg: '#000000' });
                if (pick.design === ORIGINAL) pick.design = 'mirino';
            } else if (ev.target.closest('#sgLogoApply')) { apply(); return; }
            else return;
            msg('');
            render();
        });

        fromCurrent(); show(current); render();
        // nell'app fa fede l'icona realmente attiva sulla Home
        if (plugin) plugin.get().then(r => { const id = clean(r && r.id); if (id !== current) { setCurrent(id); fromCurrent(); render(); } }).catch(() => {});
    }

    return { KEY, ORIGINAL, PALETTES, DESIGNS, parse, clean, svg, paletteFor, mount };
});
