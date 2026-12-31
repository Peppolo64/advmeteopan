/*
 * SkyGuardian — pannello ⚙ della Mappa Stellare: tempo, eventi, aspetto del cielo, cataloghi, strumenti e fonti.
 * La barra laterale dei livelli resta quella di sempre: qui ci sono solo le funzioni in più.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyMapPanel = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const MIN = 60000, HOUR = 3600000, DAY = 86400000;
    const STEPS = [['1 min', MIN], ['1 ora', HOUR], ['1 giorno', 'd'], ['1 g. siderale', 86164091], ['1 settimana', 'w'], ['1 mese lunare', 29.530588 * DAY], ['1 anno', 'y']];
    const TABS = [['tempo', '🕒', 'Tempo'], ['eventi', '🗓️', 'Eventi'], ['cielo', '🌌', 'Cielo'], ['oggetti', '☄️', 'Oggetti'], ['strumenti', '📐', 'Strumenti'], ['fonti', 'ℹ️', 'Fonti']];
    const FILTERS = [['', 'Tutti', () => true], ['luna', 'Luna', e => /[🌑🌓🌕🌗]/u.test(e.icon)], ['ecl', 'Eclissi', e => /Eclissi|Transito/.test(e.title)], ['pian', 'Pianeti', e => /[🪐☉]|↔/u.test(e.icon)],
                     ['vic', 'Incontri', e => /vicini/.test(e.title)], ['sci', 'Meteore', e => e.icon === '☄️']];
    const CREDITS = [
        ['Stelle', 'HYG v4.1, David Nash (astronexus) — CC BY-SA 4.0'], ['Sole, Luna, pianeti, eclissi', 'Astronomy Engine, Don Cross — licenza MIT'],
        ['NGC e IC', 'OpenNGC, Mattia Verga — CC BY-SA 4.0'], ['Culture del cielo e asterismi', 'stellarium-skycultures, autori di Stellarium — CC BY-SA'],
        ['Disegni delle costellazioni', 'Johan Meuris — Free Art License'], ['Figure, confini, Via Lattea, Messier', 'd3-celestial, Olaf Frohn — licenza BSD'],
        ['Comete e asteroidi', 'Minor Planet Center e JPL Horizons, raccolti da Stellarium'], ['Satelliti', 'CelesTrak; calcolo con satellite.js (MIT)'],
        ['Foto degli oggetti', 'Digitized Sky Survey (STScI), servizio hips2fits del CDS di Strasburgo'], ['Stelle deboli', 'Tycho-2, VizieR (CDS)'], ['Quote del terreno', 'Terrain Tiles, AWS Open Data (Mapzen)'],
    ];
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const hm = t => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const chip = (attrs, label, on) => `<button type="button" ${attrs} aria-pressed="${on ? 'true' : 'false'}" class="px-2.5 py-1 rounded-full border text-xs ${on ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700'}">${label}</button>`;
    const head = t => `<h4 class="text-[11px] uppercase tracking-wide text-slate-400 pt-1">${t}</h4>`;
    const field = 'px-2 py-1 text-sm bg-slate-700 border border-slate-600 text-white rounded focus:ring-2 focus:ring-blue-500 focus:outline-none';

    /** opts: { box, view, AE, core, refresh(force): orbite dalla rete, saveImage(canvas), onClose } */
    function mount(opts) {
        const { box, view, core: C, AE } = opts, cfg = view.cfg, st = view.state;
        let tab = 'tempo', step = 1, evFilter = '', events = { key: '', list: [], busy: false }, plan = { key: '', list: null, dark: null }, planMode = 'bino', busy = '';

        const check = (k, label, hint) => `<label class="flex items-start gap-2 text-sm text-slate-100 py-0.5"><input type="checkbox" data-cfg="${k}" ${cfg[k] ? 'checked' : ''} class="mt-1 accent-blue-500"><span>${label}${hint ? `<span class="block text-[11px] text-slate-400">${hint}</span>` : ''}</span></label>`;
        const select = (k, label, items) => `<label class="block text-sm text-slate-100">${label}<select data-cfg-sel="${k}" class="mt-1 w-full ${field}">${items.map(([v, n]) => `<option value="${v}" ${String(cfg[k]) === String(v) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
        const range = (k, label, min, max, s, text) => `<label class="block text-sm text-slate-100"><span class="flex justify-between gap-2"><span>${label}</span><span class="text-slate-400" data-out="${k}">${text(cfg[k])}</span></span><input type="range" data-cfg-num="${k}" min="${min}" max="${max}" step="${s}" value="${cfg[k]}" class="w-full accent-blue-500"></label>`;
        const NUM = { bortle: v => `${v} · ${C.BORTLE[v][1]}`, starSize: v => `×${(+v).toFixed(1).replace('.', ',')}`, labels: v => (+v < 0.6 ? 'poche' : +v > 1.5 ? 'molte' : 'normali'), mw: v => `${Math.round(v * 100)}%`, magMax: v => (+v ? `fino a ${String(v).replace('.', ',')}` : 'automatico') };

        const NOTES = { atm: ['Ora non ha effetto: il livello «Atmosfera» è spento.', chip('data-atm', 'Accendi Atmosfera')], giorno: ['Ora non ha effetto: è giorno e le stelle non si vedono sotto nessun cielo.', chip('data-moment="dark"', '🌌 Vai al buio pieno')],
            crepuscolo: ['Effetto ridotto: c\'è ancora la luce del crepuscolo.', chip('data-moment="dark"', '🌌 Vai al buio pieno')], limite: ['Sulle stelle non ha effetto: comanda il «Limite di magnitudine» impostato qui sotto.', ''] };
        function bortleNote() {
            const n = NOTES[view.bortleBlocked()];
            return n ? `<div class="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-950/50 px-2 py-1.5 text-xs text-amber-200"><span class="flex-1 min-w-[9rem]">⚠️ ${n[0]}</span>${n[1]}</div>` : '';
        }
        let noteKey = null;
        function updateNote() {
            const e = box.querySelector('[data-bortle-note]'), k = view.bortleBlocked();
            if (!e) { noteKey = null; return; }
            if (k !== noteKey || !!e.firstChild !== !!k) { noteKey = k; e.innerHTML = bortleNote(); }
        }

        // ------------------------------------------------ schede
        const PAGES = {
            tempo() {
                const d = new Date(st.t), y = d.getFullYear();
                return `<div class="flex items-center justify-between gap-2"><span data-now class="font-mono text-sm text-white"></span>${chip('data-live', '● Adesso', st.live)}</div>
                    ${head('Sposta di')}<div class="flex flex-wrap gap-1">${STEPS.map((s, i) => chip(`data-step="${i}"`, s[0], i === step)).join('')}</div>
                    <div class="grid grid-cols-2 gap-2"><button type="button" data-jump="-1" class="py-2 rounded-lg border border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700">◀ Indietro</button><button type="button" data-jump="1" class="py-2 rounded-lg border border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700">Avanti ▶</button></div>
                    ${head('Scorrimento')}<div class="flex flex-wrap gap-1">${chip('data-play="-1"', '⏪ All\'indietro', st.playing && st.speed < 0)}${chip('data-play="0"', '⏸ Fermo', !st.playing)}${chip('data-play="1"', '⏩ In avanti', st.playing && st.speed > 0)}</div>
                    <div class="flex flex-wrap gap-1">${view.SPEEDS.map(v => chip(`data-speed="${v}"`, view.speedText(v), Math.abs(st.speed) === v)).join('')}</div>
                    ${head('Momenti di questo giorno')}<div class="flex flex-wrap gap-1">${[['rise', '🌅 Alba'], ['set', '🌇 Tramonto'], ['dark', '🌌 Buio pieno'], ['mid', '🌙 Metà notte']].map(([k, n]) => chip(`data-moment="${k}"`, n)).join('')}</div>
                    ${head('Data libera (dall\'anno −2999 al 4999)')}
                    <div class="flex flex-wrap items-end gap-1.5 text-[11px] text-slate-400">${[['D', 'Giorno', d.getDate(), 1, 31, 'w-14'], ['M', 'Mese', d.getMonth() + 1, 1, 12, 'w-14'], ['Y', 'Anno', y, -2999, 4999, 'w-20'], ['h', 'Ore', d.getHours(), 0, 23, 'w-14'], ['m', 'Min.', d.getMinutes(), 0, 59, 'w-14']].map(([k, n, v, a, b, w]) => `<label>${n}<input type="number" data-date="${k}" min="${a}" max="${b}" value="${v}" class="block ${w} ${field}"></label>`).join('')}<button type="button" data-godate class="px-3 py-1.5 text-sm rounded bg-blue-600 text-white hover:bg-blue-500">Vai</button></div>
                    <p class="text-[11px] text-slate-500">Gli anni prima dell'1 usano la numerazione astronomica (0 = 1 a.C.) e il calendario gregoriano esteso.</p>`;
            },
            eventi() {
                ensureEvents();
                const f = FILTERS.find(x => x[0] === evFilter)[2], list = events.list.filter(f);
                return `<p class="text-xs text-slate-400">I prossimi 12 mesi dalla data della mappa. Tocca un evento per andarci.</p><div class="flex flex-wrap gap-1">${FILTERS.map(x => chip(`data-evf="${x[0]}"`, x[1], x[0] === evFilter)).join('')}</div>
                    ${events.busy ? '<p class="text-xs text-amber-300">Calcolo in corso…</p>' : ''}
                    <ul class="divide-y divide-slate-700">${list.map(e => `<li><button type="button" data-ev="${events.list.indexOf(e)}" class="w-full text-left py-1.5 flex gap-2 hover:bg-slate-700/50 rounded"><span class="text-lg leading-none pt-0.5">${e.icon}</span><span class="min-w-0"><span class="block text-sm text-white">${esc(e.title)}</span><span class="block text-[11px] text-slate-400">${new Date(e.t).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}, ${hm(e.t)}${e.text ? ` · ${esc(e.text)}` : ''}</span></span></button></li>`).join('') || (events.busy ? '' : '<li class="py-2 text-sm text-slate-400">Nessun evento.</li>')}</ul>`;
            },
            cielo() {
                const cu = view.extra.cultures;
                return `<div>${range('bortle', 'Buio del cielo (scala di Bortle)', 1, 9, 1, NUM.bortle)}<div data-bortle-note>${bortleNote()}</div></div>
                    ${select('landscape', 'Paesaggio', Object.entries(C.LANDSCAPES).map(([k, v]) => [k, v.name]))}
                    ${select('proj', 'Proiezione', Object.entries(C.PROJ).map(([k, v]) => [k, `${v.name} — ${v.hint}`]))}
                    ${select('culture', 'Cultura del cielo', [['iau', 'Moderna (IAU)']].concat(cu ? cu.list.map(c => [c.id, c.name]) : []))}
                    ${head('Mostra anche')}<div class="grid sm:grid-cols-2 gap-x-4">${check('asterisms', 'Asterismi', 'Grande Carro, Triangolo Estivo…')}${check('radiants', 'Radianti degli sciami', 'nei giorni vicini al massimo')}${check('equator', 'Equatore celeste')}${check('galactic', 'Equatore galattico')}${check('points', 'Poli, zenit e centro galattico')}</div>
                    ${head('Aspetto')}${range('starSize', 'Grandezza delle stelle', 0.5, 2, 0.1, NUM.starSize)}${range('labels', 'Etichette', 0.2, 2.4, 0.2, NUM.labels)}${range('mw', 'Via Lattea', 0, 2.5, 0.1, NUM.mw)}${range('magMax', 'Limite di magnitudine', 0, 11, 0.5, NUM.magMax)}<p class="text-[11px] text-slate-400">Nasconde stelle, oggetti profondi, comete e asteroidi più deboli. Pianeti, Sole e Luna restano.</p>
                    ${head('Realismo')}${check('refraction', 'Rifrazione atmosferica', 'gli astri bassi appaiono fino a mezzo grado più alti')}${check('extinction', 'Assorbimento dell\'aria', 'vicino all\'orizzonte le stelle si spengono')}`;
            },
            oggetti() {
                const E = view.extra, up = m => (m.alt > 0 ? `${Math.round(m.alt)}° ${root.SkyEphemeris.astro.cardinal(m.az)}` : 'sotto l\'orizzonte');
                const near = type => E.brightest(type).slice(0, 5).map(m => `<li><button type="button" data-go='${esc(JSON.stringify({ type, id: m.id }))}' class="w-full text-left py-1 text-sm text-white hover:bg-slate-700/50 rounded">${esc(m.name)} <span class="text-[11px] text-slate-400">mag ${m.mag.toFixed(1).replace('.', ',')} · ${up(m)}</span></button></li>`).join('');
                return `${check('dso', 'Oggetti NGC e IC', `${E.dso ? E.dso.n.toLocaleString('it-IT') : '…'} oggetti, sempre offline: compaiono ingrandendo (livello «Messier» acceso)`)}
                    ${check('minor', 'Comete e asteroidi', `${E.comets.length} comete e ${E.asteroids.length} asteroidi (livello «Pianeti» acceso)`)}
                    ${check('sats', 'Satelliti artificiali', E.sats.length ? `${E.sats.length} satelliti luminosi, quando sono al Sole` : 'servono le orbite: si scaricano con la rete')}
                    ${check('faint', 'Stelle più deboli dalla rete', 'fino a mag 11 quando il campo è sotto 8°')}
                    ${check('photos', 'Foto reali nella scheda', 'solo con la rete')}
                    <div class="flex flex-wrap items-center gap-2 pt-1"><button type="button" data-refresh class="px-3 py-1.5 text-sm rounded border border-slate-600 bg-slate-700 text-slate-100 hover:bg-slate-600">🔄 Aggiorna le orbite</button><span class="text-[11px] text-slate-400">${busy || (E.cometDate ? `Comete: elementi del ${E.cometDate}` : '')}</span></div>
                    ${head('Comete più luminose in questa data')}<ul>${near('com') || '<li class="text-sm text-slate-400">Nessuna.</li>'}</ul>${head('Asteroidi più luminosi')}<ul>${near('ast') || '<li class="text-sm text-slate-400">Nessuno.</li>'}</ul>`;
            },
            strumenti() {
                const m = view.measureInfo();
                const say = !m ? 'Misura la distanza tra due punti del cielo.' : m.step === 0 ? 'Tocca il primo punto sulla mappa.' : m.step === 1 ? `Da ${esc(m.a)}: tocca il secondo punto.`
                    : `<b class="text-cyan-300">${m.sep}</b> tra ${esc(m.a)} e ${esc(m.b)}, angolo di posizione ${m.pa}°.${m.bino ? ` Stanno insieme nel campo di un ${m.bino}.` : m.deg < 25 ? ` Circa ${fist(m.deg)} a braccio teso.` : ''}`;
                return `${head('Guarda verso')}<div class="flex flex-wrap gap-1">${[['N', 0, 30], ['E', 90, 30], ['S', 180, 30], ['O', 270, 30], ['Zenit', 180, 89]].map(([n, a, h]) => chip(`data-look="${a},${h}"`, n)).join('')}${chip('data-img', '📷 Salva immagine')}</div>
                    ${head('Misura')}<div class="flex items-start gap-2">${chip('data-measure', m ? 'Fine' : '📐 Misura', !!m)}<p class="text-sm text-slate-200" data-measure-text>${say}</p></div>
                    ${head('Pianificatore della serata')}<div class="flex flex-wrap gap-1">${[['eye', '👁️ Occhio nudo'], ['bino', '🔭 Anche binocolo'], ['fav', '★ Solo preferiti']].map(([k, n]) => chip(`data-plan="${k}"`, n, plan.list && planMode === k)).join('')}</div>${planHtml()}`;
            },
            fonti: () => `<ul class="space-y-1 text-xs text-slate-300">${CREDITS.map(([a, b]) => `<li><b class="text-slate-100">${a}</b>: ${b}</li>`).join('')}</ul>
                <p class="text-[11px] text-slate-500">Precisione: Sole, Luna e pianeti entro circa un primo d'arco nei secoli vicini al nostro; le date molto lontane sono via via meno precise. Nuvole e disegno dei paesaggi sono indicativi.</p>`,
        };
        const fist = d => (d < 1.5 ? 'un mignolo' : d < 7 ? `${Math.round(d / 1.5)} dita` : `${Math.max(1, Math.round(d / 10))} ${Math.round(d / 10) > 1 ? 'pugni' : 'pugno'}`);

        // ------------------------------------------------ eventi (a passi, per non bloccare la mappa)
        function ensureEvents() {
            const t0 = Math.floor(st.t / DAY) * DAY, key = `${Math.floor(t0 / (3 * DAY))}|${st.lat.toFixed(1)}|${st.lon.toFixed(1)}`;
            if (events.key === key) return;
            const mine = events = { key, list: [], busy: true }, out = [], steps = C.eventSteps(AE, t0, t0 + 365 * DAY, st.lat, st.lon, root.SkyTonight ? root.SkyTonight.SHOWERS : null, out);
            const run = () => {
                if (mine !== events) return;
                const end = performance.now() + 25;
                while (steps.length && performance.now() < end) { try { steps.shift()(); } catch (e) { console.warn('Eventi:', e); } }
                if (steps.length) { setTimeout(run, 0); return; }
                mine.busy = false; mine.list = out.sort((a, b) => a.t - b.t);
                if (tab === 'eventi') render();
            };
            setTimeout(run, 30);
        }

        // ------------------------------------------------ pianificatore
        const noonOf = t => { const d = new Date(t); return view.localDate(d.getFullYear(), d.getMonth(), d.getDate() - (d.getHours() < 12 ? 1 : 0), 12); };
        function makePlan() {
            const dark = C.darkWindow(view.sunAltAt, noonOf(st.t));
            plan = { list: [], dark };
            if (!dark) return;
            const items = view.planCandidates().filter(x => (planMode === 'fav' ? x.fav : x.fav || x.sight === 'eye' || (planMode === 'bino' && x.sight === 'bino')));
            plan.list = C.plan(items, dark, 15);
            if (planMode !== 'fav' && plan.list.length > 40) { const keep = new Set(plan.list.slice().sort((a, b) => (b.fav - a.fav) || a.mag - b.mag).slice(0, 40)); plan.list = plan.list.filter(x => keep.has(x)); }
        }
        const planLine = x => `${x.label}: ${hm(x.from)}–${hm(x.to)}, meglio alle ${hm(x.best)} (${Math.round(x.top)}°)`;
        function planHtml() {
            if (!plan.list) return '<p class="text-sm text-slate-400">Scegli cosa vuoi osservare: l\'elenco segue l\'ordine in cui gli oggetti spariscono.</p>';
            if (!plan.dark) return '<p class="text-sm text-slate-400">In questa data da qui non fa mai abbastanza buio.</p>';
            const [a, b, lim] = plan.dark;
            return `<p class="text-xs text-slate-300">Notte del ${new Date(a).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}: ${lim === -18 ? 'buio pieno' : 'cielo più scuro'} dalle ${hm(a)} alle ${hm(b)} · Luna al ${Math.round(AE.Illumination('Moon', new Date((a + b) / 2)).phase_fraction * 100)}%</p>
                <ul class="divide-y divide-slate-700">${plan.list.map((x, i) => `<li><button type="button" data-planitem="${i}" class="w-full text-left py-1.5 hover:bg-slate-700/50 rounded"><span class="text-sm text-white">${x.fav ? '★ ' : ''}${x.sight === 'eye' ? '👁️' : x.sight === 'bino' ? '🔭' : '·'} ${esc(x.label)}</span><span class="block text-[11px] text-slate-400">${hm(x.from)}–${hm(x.to)} · meglio alle ${hm(x.best)}, alto ${Math.round(x.top)}°${x.mag === null ? '' : ` · mag ${x.mag.toFixed(1).replace('.', ',').replace('-', '−')}`}</span></button></li>`).join('') || '<li class="py-2 text-sm text-slate-400">Niente sopra i 15° durante il buio.</li>'}</ul>
                ${plan.list.length ? chip('data-copy', '📋 Copia il programma') : ''}`;
        }

        // ------------------------------------------------ disegno e comandi
        function render() {
            if (box.classList.contains('hidden')) return;
            const body = box.querySelector('[data-body]'), y = body ? body.scrollTop : 0, same = box.dataset.tab === tab;
            box.dataset.tab = tab;
            box.innerHTML = `<div class="flex items-center gap-1 pb-2"><div class="flex-1 grid grid-cols-6 gap-1" role="tablist">${TABS.map(([id, ic, n]) => `<button type="button" role="tab" aria-selected="${id === tab}" data-tab-id="${id}" class="min-w-0 py-1 rounded-lg text-[10px] leading-tight ${id === tab ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-700'}"><span class="block text-base leading-none pb-0.5">${ic}</span>${n}</button>`).join('')}</div><button type="button" data-close title="Chiudi" class="shrink-0 px-2 text-xl leading-none text-slate-300 hover:text-white">×</button></div><div data-body class="space-y-2 overflow-y-auto sm-panel-body">${PAGES[tab]()}</div>`;
            if (same) box.querySelector('[data-body]').scrollTop = y;
            tick();
        }
        function tick() {
            updateNote();
            const n = box.querySelector('[data-now]');
            if (!n) return;
            const d = new Date(st.t);
            n.textContent = `${d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' })} ${d.getFullYear()} · ${d.toLocaleTimeString('it-IT')}`;
            const l = box.querySelector('[data-live]');
            if (l && (l.getAttribute('aria-pressed') === 'true') !== !!st.live) render();
        }
        function jump(sign) {
            const s = STEPS[step][1], d = new Date(st.t);
            if (typeof s === 'number') { view.setTime(st.t + sign * s); return; }
            view.setTime(view.localDate(d.getFullYear() + (s === 'y' ? sign : 0), d.getMonth(), d.getDate() + (s === 'd' ? sign : s === 'w' ? 7 * sign : 0), d.getHours(), d.getMinutes(), d.getSeconds()));
        }
        function moment(k) {
            const d = new Date(st.t), start = view.localDate(d.getFullYear(), d.getMonth(), d.getDate()), F = root.SkyEphemeris.astro.findCrossings;
            const c = F(view.sunAltAt, start, start + DAY, k === 'dark' ? -18 : -0.833).find(x => x.rising === (k === 'rise'));
            if (k === 'mid') { const w = C.darkWindow(view.sunAltAt, start + DAY / 2); if (w) view.setTime((w[0] + w[1]) / 2); return; }
            if (c) view.setTime(c.t); else view.say('In questo giorno non succede.', 2500);
        }
        const actions = {
            atm: () => view.setLayer('atmosphere', true),
            tabId: v => { tab = v; render(); }, close: () => close(),
            live: () => { view.setLive(!st.live); render(); }, step: v => { step = +v; render(); }, jump: v => { jump(+v); render(); },
            play: v => { if (+v) { view.setSpeed(Math.abs(st.speed) * +v); view.setPlaying(true); } else view.setPlaying(false); render(); },
            speed: v => { view.setSpeed(+v * (st.speed < 0 ? -1 : 1)); render(); }, moment: v => { moment(v); render(); },
            godate: () => {
                const g = k => parseInt(box.querySelector(`[data-date="${k}"]`).value, 10), v = ['Y', 'M', 'D', 'h', 'm'].map(g);
                if (v.some(x => !isFinite(x))) { view.say('Completa la data.', 2000); return; }
                view.setTime(view.localDate(v[0], v[1] - 1, v[2], v[3], v[4])); render();
            },
            evf: v => { evFilter = v; render(); }, ev: v => { const e = events.list[+v], k = events.key; view.goTo(e.ref, e.t); events.key = k; if (box.closest('.sg-fs')) close(); },
            go: v => { view.goTo(JSON.parse(v)); if (box.closest('.sg-fs')) close(); },
            refresh: async () => { busy = 'Scarico…'; render(); busy = await opts.refresh(true); render(); },
            look: v => { const [a, h] = v.split(',').map(Number); view.lookAt(a, h); },
            img: () => opts.saveImage(view.image()),
            measure: () => { view.setMeasure(!view.measureInfo()); render(); },
            plan: v => { planMode = v; makePlan(); render(); }, planitem: v => { const x = plan.list[+v]; view.goTo(x.ref, x.best); if (box.closest('.sg-fs')) close(); },
            copy: () => { const txt = [`Programma del ${new Date(plan.dark[0]).toLocaleDateString('it-IT')}`].concat(plan.list.map(planLine)).join('\n'); if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => view.say('Programma copiato.', 2000), () => view.say('Copia non riuscita.', 2000)); },
        };
        box.addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b || !box.contains(b)) return;
            const k = Object.keys(b.dataset).find(x => actions[x]);
            if (k) actions[k](b.dataset[k]);
        });
        box.addEventListener('change', e => {
            const d = e.target.dataset;
            if (d.cfgNum) { clearTimeout(peek); peek = setTimeout(endPeek, 500); }
            if (d.cfg) { view.setCfg(d.cfg, e.target.checked); if (d.cfg === 'sats' && e.target.checked && !view.extra.sats.length) actions.refresh(); }
            if (d.cfgSel) view.setCfg(d.cfgSel, e.target.value);
        });
        let peek = null;
        const endPeek = () => { clearTimeout(peek); box.classList.remove('sm-peek'); box.querySelectorAll('.sm-peek-on').forEach(x => x.classList.remove('sm-peek-on')); };
        box.addEventListener('input', e => {
            const k = e.target.dataset.cfgNum;
            if (!k) return;
            // mentre si trascina il cursore il pannello si fa trasparente, per vedere l'effetto sul cielo
            box.classList.add('sm-peek'); e.target.closest('label').classList.add('sm-peek-on');
            clearTimeout(peek); peek = setTimeout(endPeek, 1500);
            view.setCfg(k, +e.target.value); updateNote();
            box.querySelector(`[data-out="${k}"]`).textContent = NUM[k](+e.target.value);
        });
        function open(t) { if (t) tab = t; box.classList.remove('hidden'); render(); }
        function close() { box.classList.add('hidden'); if (view.measureInfo()) view.setMeasure(false); if (opts.onClose) opts.onClose(); }
        return { open, close, toggle: () => (box.classList.contains('hidden') ? open() : close()), tick, render, onLayers: updateNote, onMeasure: () => { if (tab === 'strumenti') render(); } };
    }
    return { mount, CREDITS };
});
