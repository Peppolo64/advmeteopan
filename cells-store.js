/*
 * SkyGuardian — archivio di «Reti mobili»: letture, antenne, rilevamenti, statistiche, cronologia e prove di velocità.
 * I calcoli stanno in cells.js; qui si decide cosa si salva e quando. Il salvataggio è a blocchi unici: letture, somme
 * per cella e punto del file già letto entrano insieme, così una chiusura improvvisa non perde né conta due volte nulla.
 * create({ backend }) accetta un archivio diverso da IndexedDB (nei test: memoria).
 */
(function (root, factory) {
    const api = factory(typeof module === 'object' && module.exports ? require('./cells.js') : root.SkyCells, root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyCellStore = api;
})(typeof self !== 'undefined' ? self : this, function (C, root) {
    'use strict';
    const DB_NAME = 'skyguardian-cells';
    const STORES = { sessions: 'id', paths: 'id', raw: 'id', cells: 'k', sites: 'k', days: 'd', speed: 't', log: 'id' };
    const CHUNK = 200, MAX_LOG = 3000, LIVE_STAT_MS = 15000;
    const ok = Number.isFinite;

    // ---------------------------------------------------------------- dove si salva
    /** ops: { s: archivio, put } | { s, del: chiave } | { s, prefix } (tutte le chiavi che iniziano così) | { s, clear } */
    function idbBackend(idb) {
        let opening = null;
        const open = () => opening || (opening = new Promise((res, rej) => {
            const r = idb.open(DB_NAME, 1);
            r.onupgradeneeded = () => Object.keys(STORES).forEach(s => r.result.createObjectStore(s, { keyPath: STORES[s] }));
            r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; res(r.result); };
            r.onerror = () => { opening = null; rej(r.error); };
        }));
        const range = p => root.IDBKeyRange.bound(p, p + '\uffff');
        const run = async (stores, mode, fn) => {
            const db = await open();
            return new Promise((res, rej) => { const t = db.transaction(stores, mode); let out; fn(t, v => { out = v; }); t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error || new Error('archivio non disponibile')); });
        };
        return {
            all: s => run([s], 'readonly', (t, done) => { const r = t.objectStore(s).getAll(); r.onsuccess = () => done(r.result); }),
            get: (s, k) => run([s], 'readonly', (t, done) => { const r = t.objectStore(s).get(k); r.onsuccess = () => done(r.result); }),
            prefix: (s, p) => run([s], 'readonly', (t, done) => { const r = t.objectStore(s).getAll(range(p)); r.onsuccess = () => done(r.result); }),
            commit: ops => (ops.length ? run([...new Set(ops.map(o => o.s))], 'readwrite', t => ops.forEach(o => { const s = t.objectStore(o.s); if (o.clear) s.clear(); else if (o.prefix) s.delete(range(o.prefix)); else if (o.put) s.put(o.put); else s.delete(o.del); })) : Promise.resolve()),
            close: async () => { if (opening) { const d = await opening; d.close(); opening = null; } },
        };
    }
    function memoryBackend() {
        const db = Object.fromEntries(Object.keys(STORES).map(s => [s, new Map()])), copy = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
        const sorted = (s, f) => [...db[s].entries()].filter(([k]) => !f || f(k)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(e => copy(e[1]));
        return { db, all: async s => sorted(s), get: async (s, k) => copy(db[s].get(k)), prefix: async (s, p) => sorted(s, k => String(k).startsWith(p)), close: async () => {},
                 commit: async ops => ops.forEach(o => { const m = db[o.s]; if (o.clear) m.clear(); else if (o.prefix) [...m.keys()].forEach(k => { if (k.startsWith(o.prefix)) m.delete(k); }); else if (o.put) m.set(o.put[STORES[o.s]], copy(o.put)); else m.delete(o.del); }) };
    }

    const pad = (n, l) => String(n).padStart(l, '0');
    const defaultName = t => { const d = new Date(t); return `Rilevamento ${d.toLocaleDateString('it-IT')} ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`; };

    function create(o) {
        o = o || {};
        const db = o.backend || idbBackend(root.indexedDB);
        const S = { agg: C.emptyAgg(), sites: new Map(), sessions: [], days: new Map(), speed: [], log: [], cur: null, loaded: false };
        let chain = Promise.resolve(), groups = null, index = null, trust = false, live = { t: 0, state: null };
        const dirtyCells = new Set(), dirtyDays = new Set(), newLog = [], dirtySites = new Set();
        const queue = new Set();          // antenne da (ri)calcolare
        /** Una operazione alla volta: due letture dello stesso file insieme conterebbero doppio */
        const serial = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };

        const load = () => serial(async () => {
            if (S.loaded) return S;
            const [cells, sites, sessions, days, speed, log] = await Promise.all(['cells', 'sites', 'sessions', 'days', 'speed', 'log'].map(s => db.all(s)));
            cells.forEach(r => (r.type === 'c' ? S.agg.cells : S.agg.radios).set(r.k, r));
            sites.forEach(r => S.sites.set(r.k, r));
            S.sessions = sessions; days.forEach(d => S.days.set(d.d, d)); S.speed = speed; S.log = log.sort((a, b) => a.t - b.t);
            await recoverHosted();
            S.loaded = true; regroup();
            groups.forEach((g, k) => need(k));
            return S;
        });
        /** Fino alla 3.25.0 il 5G senza codice si perdeva: si recupera una volta sola dalle letture conservate nei rilevamenti */
        async function recoverHosted() {
            const list = S.sessions.filter(s => !s.nsa);
            for (const s of list) {
                const scans = s.imported ? [] : await scansOf(s.id), ops = []; let n = 0;
                scans.forEach(x => C.addScan(S.agg, x, 1, k => !!C.hostCell(k)).forEach(k => { dirtyCells.add(k); n++; }));
                s.nsa = 1; ops.push({ s: 'sessions', put: s });
                if (n && !s.live) ops.push({ s: 'paths', put: Object.assign({ id: s.id }, C.sessionPath(scans)) });
                await save(ops);   // letture e segno insieme: se l'app si chiude a metà non contano doppio
            }
        }
        function regroup() { groups = C.groupSites(S.agg); index = null; trust = C.taTrusted(S.agg); }

        // ------------------------------------------------------------ letture
        const day = t => { const k = C.dayKey(t); let d = S.days.get(k); if (!d) S.days.set(k, d = C.emptyDay(k)); dirtyDays.add(k); return d; };
        function addLog(ev) { ev.forEach(e => { e.id = `${pad(e.t, 15)}-${e.kind}`; S.log.push(e); newLog.push(e); }); }
        function changeOps() {
            const ops = [];
            dirtyCells.forEach(k => { const c = S.agg.cells.get(k) || S.agg.radios.get(k); ops.push(c ? { s: 'cells', put: c } : { s: 'cells', del: k }); });
            dirtyDays.forEach(k => ops.push({ s: 'days', put: S.days.get(k) }));
            dirtySites.forEach(k => ops.push(S.sites.has(k) ? { s: 'sites', put: S.sites.get(k) } : { s: 'sites', del: k }));
            newLog.forEach(e => ops.push({ s: 'log', put: e }));
            if (S.log.length > MAX_LOG + 300) S.log.splice(0, S.log.length - MAX_LOG).forEach(e => ops.push({ s: 'log', del: e.id }));
            return ops;
        }
        function clean() { dirtyCells.clear(); dirtyDays.clear(); dirtySites.clear(); newLog.length = 0; }
        const save = async extra => { const ops = changeOps().concat(extra || []); await db.commit(ops); clean(); };

        /** Antenne toccate dalle celle indicate: si ricalcolano se hanno abbastanza letture nuove */
        function touch(keys) {
            regroup();
            const near = new Set();
            keys.forEach(k => { const c = S.agg.cells.get(k); if (c) near.add(c.site); else { index = index || C.radioIndex(S.agg); (index.get(k) || []).forEach(r => near.add(r.site)); } });
            near.forEach(k => need(k));
        }
        function need(k, force) {
            const g = groups.get(k), r = S.sites.get(k);
            if (!g) return;
            if (!force && r && r.estV === C.EST_VERSION && ok(r.estN) && Math.abs(g.n - r.estN) < Math.max(3, r.estN * 0.05)) return;
            queue.add(k);
        }

        const sessionRec = c => ({ id: c.id, name: c.name, startedAt: c.startedAt, endedAt: c.endedAt, background: c.background, reason: c.reason, settings: c.settings, pauses: c.pauses, events: c.events, offset: c.offset, seq: c.seq, state: c.state, live: c.live, nsa: 1, summary: c.summary || null });
        async function openSession(header) {
            const p = C.parseNative([header]), id = 'c' + p.startedAt;
            if (!p.startedAt) return null;
            const old = S.sessions.find(s => s.id === id);
            if (old && !old.live) return { id, done: true };
            const c = old ? Object.assign({}, old) : { id, name: defaultName(p.startedAt), startedAt: p.startedAt, endedAt: p.startedAt, background: p.background, settings: p.settings, reason: '', pauses: [], events: [], offset: 0, seq: 0, state: { t: 0, ch: null }, live: true };
            const chunks = old ? await db.prefix('raw', id + '#') : [];
            c.scans = chunks.flatMap(x => x.scans).map(a => C.normScan(C.unpackScan(a)));
            const last = chunks[chunks.length - 1];
            c.chunk = last && last.scans.length < CHUNK ? last : { id: `${id}#${pad(c.seq, 5)}`, scans: [] };
            return c;
        }
        /** Righe nuove del file del telefono; next: fin dove si è letto. Entrano tutte insieme nell'archivio */
        async function feed(c, lines, next) {
            const cap = Math.max(200000, 2000 * (c.settings.everyS || 15)), touched = new Set(), ops = [], fresh = [];
            lines.forEach(l => {
                const p = l.split(',', 3);
                if (l[0] === 'N') {
                    const raw = C.parseScanLine(l), s = C.normScan(raw);
                    if (!ok(s.t) || s.t <= c.state.t) return;
                    C.addScan(S.agg, s).forEach(k => { touched.add(k); dirtyCells.add(k); });
                    C.dayAdd(day(s.t), s, c.state.t && !c.state.paused ? Math.min(cap, s.t - c.state.t) : 0);
                    const ch = C.changes(c.state.ch, s);
                    addLog(ch.events);
                    c.state.ch = ch.state; c.state.t = s.t; c.state.paused = false; c.endedAt = s.t;
                    c.scans.push(s); fresh.push(s); c.chunk.scans.push(C.packScan(raw));
                    if (c.chunk.scans.length >= CHUNK) { ops.push({ s: 'raw', put: c.chunk }); c.seq++; c.chunk = { id: `${c.id}#${pad(c.seq, 5)}`, scans: [] }; }
                } else if (l[0] === 'X') { const q = l.split(','); c.events.push({ t: +q[1], lat: q[2] === '' ? null : +q[2], lon: q[3] === '' ? null : +q[3], kind: q[4] }); }
                else if (l[0] === 'P') { c.pauses.push([+p[1], 0]); c.state.paused = true; }
                else if (l[0] === 'R') { const q = c.pauses[c.pauses.length - 1]; if (q) q[1] = +p[1]; }
                else if (l[0] === 'F') { c.endedAt = +p[1]; c.reason = p[2] || 'page'; }
            });
            c.offset = next;
            if (c.chunk.scans.length) ops.push({ s: 'raw', put: c.chunk });
            const rec = sessionRec(c);
            ops.push({ s: 'sessions', put: rec });
            await save(ops);
            const i = S.sessions.findIndex(s => s.id === c.id);
            if (i < 0) S.sessions.push(rec); else S.sessions[i] = rec;
            if (touched.size) touch(touched);
            return fresh;
        }
        async function finish(c) {
            c.live = false;
            c.pauses.forEach(p => { if (!p[1]) p[1] = c.endedAt; });
            if (!c.reason) c.reason = 'killed';
            if (!c.scans.length) { await db.commit([{ s: 'sessions', del: c.id }, { s: 'raw', prefix: c.id + '#' }]); S.sessions = S.sessions.filter(s => s.id !== c.id); return null; }
            c.summary = C.sessionSummary(c.scans);
            const rec = sessionRec(c);
            delete rec.offset; delete rec.state;
            await db.commit([{ s: 'sessions', put: rec }, { s: 'paths', put: Object.assign({ id: c.id }, C.sessionPath(c.scans)) }]);
            S.sessions = S.sessions.map(s => (s.id === c.id ? rec : s));
            return rec;
        }
        /**
         * Porta nell'archivio un file del telefono. active: il rilevamento è ancora in corso.
         * read({ name, offset }) → { lines, next, more }; discard({ name }) quando è tutto salvato.
         */
        const pull = (name, active, read, discard) => serial(async () => {
            const fresh = [];
            let c = S.cur && S.cur.file === name ? S.cur : null;
            const head = await read({ name, offset: 0, head: true });
            if (!head.lines || !head.lines.length) { if (S.cur === c) S.cur = null; return { fresh, saved: null }; }
            if (!c || c.id !== 'c' + C.parseNative([head.lines[0]]).startedAt) {
                c = await openSession(head.lines[0]);
                if (!c || c.done) { if (!active) await discard({ name }); return { fresh, saved: null }; }
                c.file = name;
            }
            for (let k = 0; k < 4000; k++) {
                const r = c.offset === 0 ? head : await read({ name, offset: c.offset });
                // salvataggio non riuscito (memoria piena…): si butta ciò che è in memoria e si riparte da quello che c'è nell'archivio
                if (r.next > c.offset) try { fresh.push(...await feed(c, r.lines || [], r.next)); } catch (e) { reset(); S.loaded = false; throw e; }
                if (!r.more) break;
            }
            if (active) { S.cur = c; return { fresh, saved: null }; }
            if (S.cur && S.cur.id === c.id) S.cur = null;
            const saved = await finish(c);
            await discard({ name });
            return { fresh, saved };
        });
        /** Lettura dal vivo senza rilevamento: vale solo per statistiche e cronologia (una ogni 15 secondi) */
        const seen = s => {
            if (S.cur || !S.loaded) return;
            const ch = C.changes(live.state, s);
            if (live.state) addLog(ch.events);   // la prima lettura non è un cambio
            live.state = ch.state;
            if (s.t - live.t < LIVE_STAT_MS) return;
            C.dayAdd(day(s.t), s, s.t - live.t <= 4 * LIVE_STAT_MS ? s.t - live.t : 0);
            live.t = s.t;
        };
        const flush = () => serial(() => (dirtyDays.size || newLog.length || dirtySites.size ? save() : null));
        const liveGap = () => { live = { t: 0, state: null }; };

        // ------------------------------------------------------------ stima delle antenne, a piccoli passi
        let job = null;
        const clock = () => (root.performance && root.performance.now ? root.performance.now() : Date.now());
        /** Calcola per al massimo ms millisecondi; restituisce le antenne aggiornate. urgent: antenna da calcolare per prima */
        function estimate(ms, urgent) {
            const end = clock() + ms, done = [];
            while (clock() < end) {
                if (!job) {
                    const k = urgent && queue.has(urgent) ? urgent : queue.values().next().value;
                    if (k === undefined) break;
                    queue.delete(k);
                    const g = groups.get(k);
                    if (!g) continue;
                    index = index || C.radioIndex(S.agg);
                    job = { k, n: g.n, it: C.estimateSteps(g, S.agg, { index, ta: trust }) };
                }
                const r = job.it.next();
                if (r.done) {
                    const s = S.sites.get(job.k) || { k: job.k };
                    s.est = r.value; s.estN = job.n; s.estV = C.EST_VERSION; s.estT = Date.now();
                    S.sites.set(job.k, s); dirtySites.add(job.k); done.push(job.k); job = null;
                }
            }
            return done;
        }
        const pendingEstimates = () => queue.size + (job ? 1 : 0);

        // ------------------------------------------------------------ antenne
        /** Antenna con posizione (confermata o stimata) e dati; null se non è mai stata letta */
        function site(k) {
            const g = groups && groups.get(k), r = S.sites.get(k) || {};
            if (!g) return null;
            const p = r.fix || r.est;
            return { k, gen: g.gen, mcc: g.mcc, mnc: g.mnc, id: g.id, cells: g.cells, n: g.n, bins: g.bins, first: g.first, last: g.last, name: r.name || '', est: r.est || null, fix: r.fix || null, ready: !!r.estV,
                     lat: p ? p.lat : NaN, lon: p ? p.lon : NaN, r: r.fix ? 0 : r.est ? r.est.r68 : NaN, rel: r.est ? r.est.rel : NaN };
        }
        const sites = () => (groups ? [...groups.keys()].map(site) : []);
        /** Cella nota con lo stesso canale e codice fisico di una vicina, la più vicina alla posizione indicata */
        function knownNeighbour(c, pos) {
            index = index || C.radioIndex(S.agg);
            const l = (index.get(C.radioKey(c, c.plmn && c.plmn[0], c.plmn && c.plmn[1])) || []).filter(r => r.site);
            if (l.length < 2 || !pos) return l.length === 1 ? l[0] : null;
            const far = r => { const s = site(r.site); return s && ok(s.lat) ? C.distanceM(pos, s) : Infinity; };
            return l.map(r => [far(r), r]).sort((a, b) => a[0] - b[0])[0][1];
        }
        /** Celle 5G viste insieme a un'antenna 4G (il telefono non ne comunica il codice) */
        const partners = k => [...S.agg.radios.values()].filter(r => r.gen === 5 && r.anchor && Object.entries(r.anchor).sort((a, b) => b[1] - a[1])[0][0] === k && r.anchor[k] > 0);
        const editSite = (k, patch) => serial(async () => {
            const r = Object.assign({ k }, S.sites.get(k), patch);
            Object.keys(patch).forEach(f => { if (patch[f] === null || patch[f] === '') delete r[f]; });
            S.sites.set(k, r); dirtySites.add(k); await save();
        });

        // ------------------------------------------------------------ rilevamenti
        const path = async id => {
            if (S.cur && S.cur.id === id) return Object.assign({ events: S.cur.events }, C.sessionPath(S.cur.scans));
            const p = await db.get('paths', id), s = S.sessions.find(x => x.id === id);
            return p ? { keys: p.keys, path: p.path, events: (s && s.events) || [] } : null;
        };
        /** Letture come sono state salvate (forma compatta, SkyCells.packScan) */
        const rawOf = async id => (await db.prefix('raw', id + '#')).flatMap(x => x.scans);
        const scansOf = async id => (await rawOf(id)).map(a => C.normScan(C.unpackScan(a)));
        const rename = (id, name) => serial(async () => { const s = S.sessions.find(x => x.id === id); if (!s) return; s.name = String(name).trim().slice(0, 80) || defaultName(s.startedAt); await db.commit([{ s: 'sessions', put: s }]); });
        /** Elimina un rilevamento e toglie le sue letture da antenne e mappa (le statistiche per giorno restano) */
        const removeSession = id => serial(async () => {
            const touched = new Set();
            const before = new Set(groups.keys());
            (await scansOf(id)).forEach(s => C.addScan(S.agg, s, -1).forEach(k => { touched.add(k); dirtyCells.add(k); }));
            touch(touched);
            before.forEach(k => { if (!groups.has(k) && S.sites.has(k)) { S.sites.delete(k); dirtySites.add(k); } });
            touched.forEach(k => { const c = S.agg.cells.get(k); if (c) need(c.site, true); });
            await save([{ s: 'sessions', del: id }, { s: 'paths', del: id }, { s: 'raw', prefix: id + '#' }]);
            S.sessions = S.sessions.filter(s => s.id !== id);
        });
        const resetStats = () => serial(async () => { S.days.clear(); dirtyDays.clear(); liveGap(); await db.commit([{ s: 'days', clear: true }]); });
        const resetLog = () => serial(async () => { S.log = []; newLog.length = 0; await db.commit([{ s: 'log', clear: true }]); });
        const addSpeed = r => serial(async () => { S.speed.push(r); await db.commit([{ s: 'speed', put: r }]); });
        const removeSpeed = t => serial(async () => { S.speed = S.speed.filter(r => r.t !== t); await db.commit([{ s: 'speed', del: t }]); });

        // ------------------------------------------------------------ archivio intero
        const empty = () => !S.agg.cells.size && !S.sessions.length && !S.days.size && !S.speed.length && !S.log.length;
        function reset() { S.agg = C.emptyAgg(); S.sites = new Map(); S.sessions = []; S.days = new Map(); S.speed = []; S.log = []; S.cur = null; queue.clear(); job = null; clean(); liveGap(); regroup(); }
        const clearOps = () => Object.keys(STORES).map(s => ({ s, clear: true }));
        const wipe = () => serial(async () => { await db.commit(clearOps()); reset(); });
        /** Pezzi di testo del file JSON (uniti formano l'archivio): anche molti MB senza un'unica stringa enorme */
        async function* exportParts(device) {
            const list = function* (arr, f) { let first = true; for (const x of arr) { yield (first ? '' : ',\n') + JSON.stringify(f ? f(x) : x); first = false; } };
            const r6 = r => Object.assign({}, r, { bins: Object.fromEntries(Object.entries(r.bins).map(([k, b]) => [k, b.map(v => +v.toFixed(6))])) });
            yield `{"type":"${C.ARCHIVE_TYPE}","v":${C.ARCHIVE_V},"exportedAt":${Date.now()},"device":${JSON.stringify(device || '')},\n"cells":[`;
            yield* list([...S.agg.cells.values(), ...S.agg.radios.values()], r6);
            yield '],\n"sites":['; yield* list([...S.sites.values()].filter(s => s.fix || s.name), s => ({ k: s.k, name: s.name, op: s.op, fix: s.fix }));
            yield '],\n"sessions":[';
            let first = true;
            for (const s of S.sessions.filter(x => !x.live)) {
                const p = await db.get('paths', s.id);
                yield (first ? '' : ',\n') + JSON.stringify({ id: s.id, name: s.name, startedAt: s.startedAt, endedAt: s.endedAt, background: s.background, reason: s.reason, summary: s.summary, events: s.events, keys: p ? p.keys : [], path: p ? p.path : [] });
                first = false;
            }
            for (const [name, arr] of [['days', [...S.days.values()]], ['speed', S.speed], ['log', S.log]]) { yield `],\n"${name}":[`; yield* list(arr); }
            yield ']}\n';
        }
        /** Sostituisce tutto con un archivio già controllato (SkyCells.readArchive) */
        const replaceAll = a => serial(async () => {
            const ops = clearOps();
            a.cells.forEach(r => ops.push({ s: 'cells', put: r })); a.sites.forEach(r => ops.push({ s: 'sites', put: r }));
            a.sessions.forEach(x => { const { keys, path: p, ...s } = x; ops.push({ s: 'sessions', put: s }, { s: 'paths', put: { id: s.id, keys, path: p } }); });
            a.days.forEach(d => ops.push({ s: 'days', put: d })); a.speed.forEach(r => ops.push({ s: 'speed', put: r }));
            a.log.forEach(e => { e.id = `${pad(e.t, 15)}-${e.kind}`; ops.push({ s: 'log', put: e }); });
            await db.commit(ops);
            reset();
            a.cells.forEach(r => (r.type === 'c' ? S.agg.cells : S.agg.radios).set(r.k, r)); a.sites.forEach(r => S.sites.set(r.k, r));
            S.sessions = a.sessions.map(({ keys, path: p, ...s }) => s); a.days.forEach(d => S.days.set(d.d, d)); S.speed = a.speed; S.log = a.log.slice().sort((x, y) => x.t - y.t);
            regroup(); groups.forEach((g, k) => need(k));
        });

        return { S, load, pull, seen, flush, liveGap, estimate, pendingEstimates, need, site, sites, knownNeighbour, partners, editSite, path, rawOf, scansOf, rename, removeSession, resetStats, resetLog, addSpeed, removeSpeed,
                 empty, wipe, exportParts, replaceAll, close: () => serial(() => db.close()), get trust() { return trust; }, get days() { return [...S.days.values()]; } };
    }
    return { create, memoryBackend, idbBackend, DB_NAME, STORES };
});
