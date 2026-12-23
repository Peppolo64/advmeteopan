/*
 * SkyGuardian — temi grafici (v3).
 * Le famiglie di colori Tailwind usate dall'interfaccia (slate, blue/cyan/sky, amber, emerald/green, red)
 * puntano a variabili CSS: il menu Temi cambia i colori di tutta l'app senza toccare l'HTML.
 * - Sito: caricato dopo il CDN Tailwind, imposta tailwind.config e applica il tema salvato.
 * - App: android-app/tailwind.config.js lo importa per compilare vendor/tailwind.css con le stesse variabili.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyTheme = api;
    if (root.tailwind) root.tailwind.config = api.tailwindConfig;
    try { api.apply(api.load()); } catch (e) { /* i colori predefiniti restano nel CSS */ }
})(typeof self !== 'undefined' ? self : this, function () {
    const STORAGE_KEY = 'sg-theme-v1';
    const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

    /** Colori modificabili dal menu Temi */
    const FIELDS = [
        { key: 'bg', label: 'Sfondo', hint: 'Sfondo della pagina (nero OLED)' },
        { key: 'surface', label: 'Superficie', hint: 'Barre, menu e riquadri interni' },
        { key: 'card', label: 'Pannelli', hint: 'Sfondo dei pannelli e delle schede' },
        { key: 'interactive', label: 'Controlli', hint: 'Campi, pulsanti e bordi leggeri' },
        { key: 'border', label: 'Bordi', hint: 'Bordi marcati e pulsanti secondari' },
        { key: 'text', label: 'Testo', hint: 'Testo principale' },
        { key: 'muted', label: 'Testo secondario', hint: 'Etichette e note' },
        { key: 'accent', label: 'Accento', hint: 'Schede attive, link, pulsanti principali' },
        { key: 'amber', label: 'Avviso / Snapshot', hint: 'Snapshot offline e avvisi' },
        { key: 'emerald', label: 'Positivo', hint: 'Online, valori buoni' },
        { key: 'red', label: 'Allarme', hint: 'Errori e valori critici' },
    ];

    const PRESETS = {
        oled: { name: 'OLED Ciano', colors: {
            bg: '#000000', surface: '#06090f', card: '#0c111b', interactive: '#131b2b', border: '#263247',
            text: '#f1f5f9', muted: '#94a3b8', accent: '#22d3ee', amber: '#f59e0b', emerald: '#10b981', red: '#ef4444' } },
        chiaro: { name: 'Chiaro', colors: {
            bg: '#f1f5f9', surface: '#f8fafc', card: '#ffffff', interactive: '#e2e8f0', border: '#cbd5e1',
            text: '#0f172a', muted: '#475569', accent: '#2563eb', amber: '#d97706', emerald: '#059669', red: '#dc2626' } },
        ice: { name: 'Ice', colors: {
            bg: '#e6f3fb', surface: '#f2f9fe', card: '#ffffff', interactive: '#d3e8f6', border: '#a9cfe6',
            text: '#0b2a3d', muted: '#476a80', accent: '#0284c7', amber: '#d97706', emerald: '#0d9488', red: '#dc2626' } },
        sabbia: { name: 'Sabbia', colors: {
            bg: '#f3ecdd', surface: '#f9f4e8', card: '#fffdf7', interactive: '#e9dfc9', border: '#d3c4a4',
            text: '#2b2217', muted: '#6e5f49', accent: '#b45309', amber: '#c2410c', emerald: '#4d7c0f', red: '#b91c1c' } },
        notte: { name: 'Visione notturna', colors: {
            bg: '#000000', surface: '#0a0303', card: '#120606', interactive: '#1f0b0b', border: '#3b1414',
            text: '#fecaca', muted: '#b77b7b', accent: '#f87171', amber: '#fb923c', emerald: '#f59e0b', red: '#ef4444' } },
        ambra: { name: 'Ambra', colors: {
            bg: '#000000', surface: '#0a0805', card: '#110e09', interactive: '#1c170f', border: '#3a3020',
            text: '#fef3c7', muted: '#a8a29e', accent: '#fbbf24', amber: '#f97316', emerald: '#84cc16', red: '#ef4444' } },
        foresta: { name: 'Foresta', colors: {
            bg: '#030a05', surface: '#07120a', card: '#0c1a10', interactive: '#13271a', border: '#24402d',
            text: '#e8f5ec', muted: '#8aa595', accent: '#34d399', amber: '#f59e0b', emerald: '#84cc16', red: '#ef4444' } },
        tramonto: { name: 'Tramonto', colors: {
            bg: '#0a0508', surface: '#120a0f', card: '#1a0f16', interactive: '#2a1622', border: '#4a2638',
            text: '#fdeef2', muted: '#b58a99', accent: '#fb7185', amber: '#fb923c', emerald: '#2dd4bf', red: '#ef4444' } },
        viola: { name: 'Viola notte', colors: {
            bg: '#05030c', surface: '#0b0716', card: '#120d22', interactive: '#1c1533', border: '#35294f',
            text: '#f1ecfd', muted: '#a299c0', accent: '#a78bfa', amber: '#f59e0b', emerald: '#34d399', red: '#f87171' } },
        classico: { name: 'Classico (v2)', colors: {
            bg: '#0f172a', surface: '#0f172a', card: '#1e293b', interactive: '#334155', border: '#475569',
            text: '#f1f5f9', muted: '#94a3b8', accent: '#3b82f6', amber: '#f59e0b', emerald: '#10b981', red: '#ef4444' } },
    };
    const DEFAULT = PRESETS.oled.colors;

    // ---------- colori ----------
    function parseHex(hex) {
        const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(hex || '').trim());
        if (!m) return null;
        let h = m[1];
        if (h.length === 3) h = h.split('').map(c => c + c).join('');
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    function toHex(rgb) {
        return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
    }
    function mix(a, b, t) { return a.map((v, i) => v + (b[i] - v) * t); }
    const WHITE = [255, 255, 255], BLACK = [0, 0, 0];

    const luminance = rgb => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
    /** Tema chiaro: lo sfondo è più luminoso del testo */
    const isLight = c => luminance(parseHex(c.bg)) > luminance(parseHex(c.text));

    /** Scala grigia dell'interfaccia: ogni gradino Tailwind corrisponde a un ruolo */
    function neutralScale(c) {   // c: colori già completi
        const bg = parseHex(c.bg), surface = parseHex(c.surface), card = parseHex(c.card), inter = parseHex(c.interactive),
            border = parseHex(c.border), text = parseHex(c.text), muted = parseHex(c.muted);
        return {
            50: isLight(c) ? text : mix(text, WHITE, 0.5), 100: text, 200: mix(muted, text, 0.72), 300: mix(muted, text, 0.42), 400: muted,
            500: mix(border, muted, 0.5), 600: border, 700: inter, 800: card, 900: surface, 950: bg,
        };
    }
    /** Scala di un colore d'accento a partire dal tono base (gradino 500) */
    function accentScale(hex, light) {
        const b = parseHex(hex);
        // su sfondo chiaro i gradini «testo» (50-400) diventano scuri e quelli «sfondo» (700-950) tinte chiare
        if (light) return {
            50: mix(b, BLACK, 0.62), 100: mix(b, BLACK, 0.55), 200: mix(b, BLACK, 0.45), 300: mix(b, BLACK, 0.32), 400: mix(b, BLACK, 0.18),
            500: b, 600: mix(b, BLACK, 0.12), 700: mix(b, WHITE, 0.5), 800: mix(b, WHITE, 0.72), 900: mix(b, WHITE, 0.84), 950: mix(b, WHITE, 0.9),
        };
        return {
            50: mix(b, WHITE, 0.9), 100: mix(b, WHITE, 0.8), 200: mix(b, WHITE, 0.62), 300: mix(b, WHITE, 0.42), 400: mix(b, WHITE, 0.2),
            500: b, 600: mix(b, BLACK, 0.16), 700: mix(b, BLACK, 0.32), 800: mix(b, BLACK, 0.48), 900: mix(b, BLACK, 0.6), 950: mix(b, BLACK, 0.74),
        };
    }
    /** Variabili CSS (--sg-<famiglia>-<gradino>: "r g b") per un insieme di colori */
    function variables(colors) {
        const c = Object.assign({}, DEFAULT, colors || {});
        const light = isLight(c);
        const fams = { slate: neutralScale(c), accent: accentScale(c.accent, light), amber: accentScale(c.amber, light), emerald: accentScale(c.emerald, light), red: accentScale(c.red, light) };
        const out = { '--sg-white': light ? parseHex(c.text).join(' ') : '255 255 255' };
        Object.keys(fams).forEach(f => STEPS.forEach(s => { out[`--sg-${f}-${s}`] = fams[f][s].map(Math.round).join(' '); }));
        return out;
    }
    function cssText(colors) {
        const v = variables(colors);
        return ':root{' + Object.keys(v).map(k => `${k}:${v[k]};`).join('') + '}';
    }

    // ---------- stato ----------
    function sanitize(colors) {
        const out = {};
        FIELDS.forEach(f => { out[f.key] = parseHex(colors && colors[f.key]) ? toHex(parseHex(colors[f.key])) : DEFAULT[f.key]; });
        return out;
    }
    function load() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? sanitize(JSON.parse(raw)) : Object.assign({}, DEFAULT);
        } catch (e) { return Object.assign({}, DEFAULT); }
    }
    function save(colors) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitize(colors))); } catch (e) { /* solo per questa sessione */ }
    }
    // ---------- temi salvati dall'utente (su questo dispositivo/browser) ----------
    const SAVED_KEY = 'sg-themes-saved-v1';
    const ACTIVE_KEY = 'sg-theme-active-v1';
    const MAX_SAVED = 30;
    const CODE_PREFIX = 'SKYGUARDIAN-TEMI:';
    const newId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    function listSaved() {
        try {
            const arr = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
            return Array.isArray(arr) ? arr.filter(t => t && cleanName(t.name))
                .map(t => ({ id: typeof t.id === 'string' && t.id ? t.id : newId(), name: cleanName(t.name), colors: sanitize(t.colors) })) : [];
        } catch (e) { return []; }
    }
    function writeSaved(arr) {
        try { localStorage.setItem(SAVED_KEY, JSON.stringify(arr.map(t => ({ id: t.id, name: t.name, colors: sanitize(t.colors) })))); return true; } catch (e) { return false; }
    }
    function uniqueName(name, arr, exceptId) {
        name = cleanName(name) || 'Tema';
        const taken = n => arr.some(t => t.id !== exceptId && t.name.toLowerCase() === n.toLowerCase());
        if (!taken(name)) return name;
        for (let i = 2; ; i++) { const n = cleanName(`${name.slice(0, 34)} (${i})`); if (!taken(n)) return n; }
    }
    /** Tema attivo: { kind: 'preset' | 'saved', id } oppure null (colori personalizzati non salvati) */
    function getActive() {
        try { const a = JSON.parse(localStorage.getItem(ACTIVE_KEY) || 'null'); return a && (a.kind === 'preset' || a.kind === 'saved') && a.id ? a : null; } catch (e) { return null; }
    }
    function setActive(a) {
        try { if (a) localStorage.setItem(ACTIVE_KEY, JSON.stringify({ kind: a.kind, id: a.id })); else localStorage.removeItem(ACTIVE_KEY); } catch (e) { /* ignora */ }
    }
    /** Codice di esportazione (testo) con i temi indicati */
    function exportCode(themes) {
        const json = JSON.stringify({ v: 1, themes: themes.map(t => ({ name: t.name, colors: sanitize(t.colors) })) });
        return CODE_PREFIX + btoa(unescape(encodeURIComponent(json)));
    }
    /** Legge un codice o un file esportato: ritorna [{name, colors}] o lancia un errore leggibile */
    function parseImport(text) {
        text = String(text || '').trim();
        let json = text;
        if (text.startsWith(CODE_PREFIX)) {
            try { json = decodeURIComponent(escape(atob(text.slice(CODE_PREFIX.length).replace(/\s+/g, '')))); } catch (e) { throw new Error('codice non valido o incompleto'); }
        }
        let data;
        try { data = JSON.parse(json); } catch (e) { throw new Error('non è un codice o un file di temi SkyGuardian'); }
        const arr = Array.isArray(data) ? data : data && Array.isArray(data.themes) ? data.themes : null;
        if (!arr) throw new Error('nessun tema trovato');
        const out = arr.filter(t => t && cleanName(t.name) && t.colors && typeof t.colors === 'object')
            .map(t => ({ name: cleanName(t.name), colors: sanitize(t.colors) }));
        if (!out.length) throw new Error('nessun tema valido');
        return out;
    }
    const PROTECTED_KEYS = [STORAGE_KEY, SAVED_KEY, ACTIVE_KEY];

    function reset() {
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignora */ }
        apply(DEFAULT);
    }
    function apply(colors) {
        if (typeof document === 'undefined') return;
        const c = sanitize(colors);
        const v = variables(c);
        const st = document.documentElement.style;
        Object.keys(v).forEach(k => st.setProperty(k, v[k]));
        st.setProperty('--sg-bg', c.bg);
        document.documentElement.classList.toggle('sg-light', isLight(c));
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', c.bg);
    }

    // ---------- Tailwind ----------
    function family(name) {
        const o = {};
        STEPS.forEach(s => { o[s] = `rgb(var(--sg-${name}-${s}) / <alpha-value>)`; });
        return o;
    }
    const tailwindConfig = {
        theme: {
            extend: {
                textColor: { white: 'rgb(var(--sg-white) / <alpha-value>)' },
                colors: {
                    slate: family('slate'),
                    blue: family('accent'), cyan: family('accent'), sky: family('accent'),
                    amber: family('amber'),
                    emerald: family('emerald'), green: family('emerald'),
                    red: family('red'),
                },
                fontFamily: {
                    mono: ['"SG Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
                },
            },
        },
    };

    return { STORAGE_KEY, SAVED_KEY, ACTIVE_KEY, MAX_SAVED, PROTECTED_KEYS, newId, cleanName, listSaved, writeSaved, uniqueName, getActive, setActive, exportCode, parseImport, FIELDS, PRESETS, DEFAULT, isLight, parseHex, toHex, variables, cssText, sanitize, load, save, reset, apply, tailwindConfig };
});
