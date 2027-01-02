/*
 * SkyGuardian — «Esporta per Gruppo Gite»: il file che il Mappario di Gruppo Gite importa.
 * Nessun accesso alla pagina; provato da android-app/scripts/test-gruppo-gite.js.
 *
 * ZIP:
 *   indice.json           chi esporta (codice casuale e soprannome), registrazioni e percorsi
 *   misure/<id>-<n>.json  letture originali di un rilevamento, a pezzi; mai sommate, così il Mappario non le conta due volte
 *   gpx/<id>.gpx          percorsi, con la rete mobile punto per punto
 *   antenne.json          antenne con la posizione confermata dall'utente
 *   manifesto.txt         una riga «sha256  percorso» per ognuno dei file qui sopra, in ordine
 *   firma.json            certificati con cui il chip del telefono attesta l'impronta del manifesto
 *
 * Il gradiente della copertura non c'è: il Mappario lo ricalcola dalle letture di tutti.
 * Zone private: ciò che è stato registrato lì dentro non entra in nessun file.
 */
(function (root, factory) {
    const api = factory(typeof module === 'object' && module.exports ? require('./cells.js') : root.SkyCells, root);
    if (typeof module === 'object' && module.exports) module.exports = api; else root.SkyGruppoGite = api;
})(typeof self !== 'undefined' ? self : globalThis, function (C, root) {
    'use strict';
    const TYPE = 'skyguardian-gruppo-gite', V = 1, KEY = 'sg-gruppogite-v1', PART = 1500000;
    const RADII = [200, 300, 500, 1000], ok = Number.isFinite;
    const enc = s => new TextEncoder().encode(s);
    const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    const sha256 = async b => hex(new Uint8Array(await root.crypto.subtle.digest('SHA-256', b)));

    // ---------------------------------------------------------------- scelte dell'utente (restano sul telefono)
    const newCode = () => hex(root.crypto.getRandomValues(new Uint8Array(16)));
    const cleanNick = s => String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
    /** Scelte salvate, con valori sempre validi. off: registrazioni tolte dall'esportazione */
    function readPrefs(text) {
        let j = null;
        try { j = JSON.parse(text || 'null'); } catch (e) { /* predefinite */ }
        j = j && typeof j === 'object' ? j : {};
        return { code: /^[0-9a-f]{32}$/.test(j.code) ? j.code : newCode(), nick: cleanNick(j.nick),
                 zones: (Array.isArray(j.zones) ? j.zones : []).filter(z => z && ok(z.lat) && ok(z.lon) && z.r > 0).map(z => ({ name: cleanNick(z.name), lat: z.lat, lon: z.lon, r: z.r, size: z.size || z.r })),
                 off: (Array.isArray(j.off) ? j.off : []).filter(x => /^[ct]\d+$/.test(x)) };
    }
    /**
     * Zona privata di size metri attorno a un punto. Il cerchio usato è più grande e spostato a caso: altrimenti il
     * centro del «buco» lasciato dai percorsi indicherebbe proprio il posto da nascondere.
     */
    function makeZone(p, size, name, random) {
        const rnd = random || Math.random, c = C.destination(p, rnd() * 360, size * (0.15 + 0.35 * rnd()));
        return { name: cleanNick(name), lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6), r: Math.round(size * 1.5), size };
    }
    /** Il punto può stare in una zona privata? Conta anche l'errore della posizione */
    const inZone = (zones, lat, lon, acc) => zones.some(z => C.distanceM(z, { lat, lon }) <= z.r + Math.min(ok(acc) ? Math.max(0, acc) : 0, 500));

    // ---------------------------------------------------------------- zone private: cosa resta
    /**
     * Righe con [ora, lat, lon, …]. Con una zona privata si tolgono anche quelle senza posizione: il codice della cella
     * letta in casa, senza GPS, direbbe comunque dove si è.
     */
    const hides = (zones, lat, lon, acc) => zones.length > 0 && (!ok(lat) || !ok(lon) || lat === null || lon === null || inZone(zones, lat, lon, acc));
    /** Percorso senza i punti nelle zone private. Ogni tratto tolto diventa una pausa: la linea non lo attraversa */
    function cleanTrack(rec, zones) {
        if (!zones.length) return rec;
        const points = [], cuts = [];
        let from = null, last = null;
        rec.points.forEach(p => {
            if (hides(zones, p[1], p[2], p[3])) { if (from === null) from = p[0]; last = p[0]; return; }
            if (from !== null) { cuts.push([from, last]); from = null; }
            points.push(p);
        });
        if (from !== null) cuts.push([from, last]);
        if (!cuts.length) return rec;
        const near = 30000, hidden = t => cuts.some(([a, b]) => t >= a - near && t <= b + near);   // segnale letto appena prima o dopo: può essere ancora la cella di casa
        return Object.assign({}, rec, { points, pauses: (rec.pauses || []).concat(cuts).sort((a, b) => a[0] - b[0]), signals: (rec.signals || []).filter(s => s && !hidden(s[0])) });
    }
    /** Rilevamento → letture da esportare. raw: letture compatte; path: tracciato leggero, per gli archivi importati da un altro telefono */
    function cleanSession(s, raw, path, zones) {
        const events = (s.events || []).filter(e => !hides(zones, e.lat, e.lon)).map(e => ({ t: e.t, lat: ok(e.lat) ? e.lat : null, lon: ok(e.lon) ? e.lon : null, kind: e.kind }));
        if (raw.length) return { mode: 'full', rows: raw.filter(a => !hides(zones, a[1], a[2], a[3])), events };
        const keys = [], ix = new Map(), rows = [];
        (path ? path.path : []).forEach(p => {
            if (hides(zones, p[1], p[2])) return;
            const k = path.keys[p[7]], q = p.slice();
            if (k) { if (!ix.has(k)) { ix.set(k, keys.length); keys.push(k); } q[7] = ix.get(k); } else q[7] = -1;
            rows.push(q);
        });
        return { mode: 'path', rows, keys, events };
    }
    /** Codici delle antenne e operatori (MCC+MNC della cella, non della SIM) presenti nelle letture */
    function contentOf(c, sites, nets) {
        const add = x => { const k = C.siteKey(x); if (k) { sites.add(k); nets[x.mcc + x.mnc] = (nets[x.mcc + x.mnc] || 0) + 1; } };
        if (c.mode === 'full') { c.rows.forEach(a => (a[9] || []).forEach(r => { const x = C.normCell(r); if (x) add(x); })); return; }
        const cells = c.keys.map(k => { const a = k.split('.'); return { gen: +a[0], mcc: a[1], mnc: a[2], tac: a.length > 4 ? +a[3] : NaN, cid: +a[a.length - 1] }; });
        c.rows.forEach(r => { if (cells[r[7]]) add(cells[r[7]]); });
    }

    // ---------------------------------------------------------------- elenco da mostrare
    /** Registrazioni esportabili, dalla più recente. Percorso e antenne registrati insieme sono una voce sola */
    function recordings(sessions, tracks) {
        const out = [], used = new Set();
        sessions.filter(s => !s.live).forEach(s => {
            const t = s.settings && s.settings.track ? tracks.find(x => x.startedAt === s.settings.track) : null;
            if (t) used.add(t.id);
            out.push({ id: s.id, session: s, track: t || null, name: (t || s).name, startedAt: s.startedAt });
        });
        tracks.filter(t => !used.has(t.id)).forEach(t => out.push({ id: t.id, session: null, track: t, name: t.name, startedAt: t.startedAt }));
        return out.sort((a, b) => b.startedAt - a.startedAt);
    }

    // ---------------------------------------------------------------- ZIP
    async function deflate(b) {
        try {
            const z = new Uint8Array(await new root.Response(new root.Blob([b]).stream().pipeThrough(new root.CompressionStream('deflate-raw'))).arrayBuffer());
            return z.length < b.length ? z : null;
        } catch (e) { return null; }   // WebView vecchia: il file resta senza compressione
    }
    /** files: [[percorso, byte]] */
    async function zip(files, crc32, when) {
        const d = when || new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
        const parts = [], dir = [];
        let at = 0;
        for (const [name, data] of files) {
            const n = enc(name), z = await deflate(data), body = z || data, crc = crc32(data);
            const head = central => {
                const v = new DataView(new ArrayBuffer(central ? 46 : 30)); let p = 0;
                const s = x => { v.setUint16(p, x, true); p += 2; }, l = x => { v.setUint32(p, x, true); p += 4; };
                l(central ? 0x02014b50 : 0x04034b50); if (central) s(20); s(20); s(0x0800); s(z ? 8 : 0); s(time); s(day); l(crc); l(body.length); l(data.length); s(n.length); s(0);
                if (central) { s(0); s(0); s(0); l(0); l(at); }
                return new Uint8Array(v.buffer);
            };
            dir.push(head(true), n); parts.push(head(false), n, body); at += 30 + n.length + body.length;
        }
        const size = dir.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
        const all = parts.concat(dir, new Uint8Array(end.buffer)), out = new Uint8Array(all.reduce((a, x) => a + x.length, 0));
        let p = 0; all.forEach(x => { out.set(x, p); p += x.length; });
        return out;
    }

    // ---------------------------------------------------------------- firma: attestazione della chiave
    // Il telefono crea una chiave nel chip chiedendo di attestarne una «sfida»: qui è l'impronta del manifesto, quindi i
    // certificati valgono solo per questo file. Dentro c'è anche l'impronta della firma dell'APK. Il Mappario controlla
    // la catena fino alla radice di Google; qui si guarda solo se il telefono è adatto, per dirlo subito.
    const challengeOf = manifest => sha256(enc(`${TYPE}-v${V}\n${manifest}`));
    const OID = [0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0xd6, 0x79, 0x02, 0x01, 0x11];
    /** Un elemento DER in b dalla posizione p: { tag (numero), from, to } del contenuto */
    function der(b, p) {
        const first = b[p++]; let tag = first & 31;
        if (tag === 31) { tag = 0; let x; do { x = b[p++]; tag = tag * 128 + (x & 127); } while (x & 128); }
        let n = b[p++];
        if (n & 128) { const k = n & 127; if (!k || k > 4) throw new Error('DER'); n = 0; for (let i = 0; i < k; i++) n = n * 256 + b[p++]; }
        if (!(p + n <= b.length)) throw new Error('DER');
        return { tag, ctx: (first & 192) === 128, from: p, to: p + n };
    }
    const kids = (b, e) => { const l = []; for (let p = e.from; p < e.to;) { const x = der(b, p); l.push(x); p = x.to; } return l; };
    /** Dati dell'attestazione nel primo certificato della catena; null se non ce ne sono */
    function readAttestation(cert) {
        try {
            let at = -1;
            for (let i = 0; i + OID.length < cert.length && at < 0; i++) if (OID.every((x, j) => cert[i + j] === x)) at = i + OID.length;
            if (at < 0) return null;
            let e = der(cert, at);
            if (e.tag === 1) e = der(cert, e.to);   // «critical»
            const k = kids(cert, der(cert, e.from)), bytes = x => cert.subarray(x.from, x.to), find = (list, tag) => kids(cert, list).find(x => x.ctx && x.tag === tag);
            const out = { level: bytes(k[1])[0], challenge: hex(bytes(k[4])), locked: false, boot: -1, packages: [], digests: [] };
            const rot = find(k[7], 704);
            if (rot) { const r = kids(cert, der(cert, rot.from)); out.locked = bytes(r[1])[0] !== 0; out.boot = bytes(r[2])[0]; }
            const id = find(k[6], 709) || find(k[7], 709);
            if (id) {
                const [pk, dg] = kids(cert, der(cert, der(cert, id.from).from));
                out.packages = kids(cert, pk).map(x => new TextDecoder().decode(bytes(kids(cert, x)[0]))); out.digests = kids(cert, dg).map(x => hex(bytes(x)));
            }
            return out;
        } catch (err) { return null; }
    }
    const unbase64 = s => Uint8Array.from(root.atob(s), c => c.charCodeAt(0));
    /** '' se il telefono può firmare, altrimenti il motivo */
    function whyNot(chain, challenge) {
        const a = Array.isArray(chain) && chain.length > 1 ? readAttestation(unbase64(chain[0])) : null;
        if (!a || a.level < 1) return 'Questo telefono non ha un chip di sicurezza che possa firmare il file: il Mappario non lo accetterebbe.';
        if (a.challenge !== challenge) return 'La firma del telefono non corrisponde al file. Riprova.';
        if (!a.locked || a.boot !== 0) return 'Il sistema di questo telefono risulta modificato (bootloader sbloccato o Android non originale): il Mappario non accetterebbe il file.';
        return '';
    }

    // ---------------------------------------------------------------- creazione del file
    const json = x => enc(JSON.stringify(x));
    /**
     * o: { items (da recordings), prefs, sites (antenne dell'archivio), rawOf(id), pathOf(id), gpxOf(id, pulisci), attest(sfida) → catena,
     *      crc32, app, device, now, progress(frazione) }. Restituisce { bytes, sessions, tracks, scans, empty }; empty: registrazioni rimaste senza dati
     */
    async function build(o) {
        const zones = o.prefs.zones, files = [], sessions = [], tracks = [], sites = new Set(), nets = {}, pause = () => new Promise(r => setTimeout(r, 0));
        let scans = 0, empty = 0;
        for (let i = 0; i < o.items.length; i++) {
            const it = o.items[i]; let some = false, gpx = null;
            if (it.track) {
                const r = await o.gpxOf(it.track.id, rec => cleanTrack(rec, zones));
                if (r && r.points > 1) { gpx = `gpx/${it.track.id}.gpx`; files.push([gpx, enc(r.gpx)]); tracks.push({ id: it.track.id, name: it.track.name, startedAt: it.track.startedAt, endedAt: it.track.endedAt, file: gpx, points: r.points, signal: r.signal }); some = true; }
            }
            if (it.session) {
                const s = it.session, raw = await o.rawOf(s.id), c = cleanSession(s, raw, raw.length ? null : await o.pathOf(s.id), zones);
                if (c.rows.length) {
                    const own = {}; contentOf(c, sites, own); Object.keys(own).forEach(k => { nets[k] = (nets[k] || 0) + own[k]; });
                    const parts = []; let rows = [], size = 0;
                    const push = () => { const f = `misure/${s.id}-${parts.length + 1}.json`; files.push([f, json(Object.assign({ id: s.id, mode: c.mode }, c.keys ? { keys: c.keys } : {}, { rows }))]); parts.push(f); rows = []; size = 0; };
                    c.rows.forEach(r => { const n = JSON.stringify(r).length; if (size + n > PART && rows.length) push(); rows.push(r); size += n + 1; });
                    push();
                    sessions.push({ id: s.id, name: s.name, startedAt: s.startedAt, endedAt: s.endedAt, track: gpx ? it.track.id : null, mode: c.mode, scans: c.rows.length, operators: own, pauses: s.pauses || [], events: c.events, files: parts });
                    scans += c.rows.length; some = true;
                }
            }
            if (!some) empty++;
            if (o.progress) o.progress((i + 1) / (o.items.length + 1));
            await pause();
        }
        if (!sessions.length && !tracks.length) throw new Error('Non resta nulla da esportare: controlla le registrazioni scelte e le zone private.');
        // solo antenne sentite nelle registrazioni esportate: le altre direbbero dove si è stati con quelle tolte
        files.push(['antenne.json', json(o.sites.filter(s => s.fix && sites.has(s.k) && !inZone(zones, s.fix.lat, s.fix.lon)).map(s => ({ k: s.k, lat: s.fix.lat, lon: s.fix.lon, src: s.fix.src || '', ref: s.fix.ref || '', t: s.fix.t || 0 })))]);
        files.unshift(['indice.json', json({ type: TYPE, v: V, createdAt: o.now || Date.now(), app: o.app || '', device: o.device || '', contributor: { code: o.prefs.code, nick: o.prefs.nick }, operators: nets, sessions, tracks })]);
        const manifest = (await Promise.all(files.map(async ([p, b]) => `${await sha256(b)}  ${p}`))).sort().join('\n');
        const challenge = await challengeOf(manifest), chain = await o.attest(challenge), why = whyNot(chain, challenge);
        if (why) throw new Error(why);
        files.push(['manifesto.txt', enc(manifest)], ['firma.json', json({ v: V, type: 'android-key-attestation', challenge, chain })]);
        return { bytes: await zip(files, o.crc32), sessions: sessions.length, tracks: tracks.length, scans, empty };
    }

    return { TYPE, V, KEY, RADII, readPrefs, cleanNick, makeZone, inZone, cleanTrack, cleanSession, recordings, zip, challengeOf, readAttestation, whyNot, build };
});
