/*
 * SkyGuardian — prova di velocità: ping, variazione, download e upload verso i server pubblici di Cloudflare
 * (speed.cloudflare.com, gli stessi della loro pagina di prova). Parte solo quando l'utente preme il pulsante.
 * La prova si ferma al primo dei due limiti: tempo o dati. Nessun dato dell'utente viene inviato: l'upload manda byte casuali.
 */
(function (root, factory) {
    const api = factory(typeof module === 'object' && module.exports ? require('./cells.js') : root.SkyCells, root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkySpeed = api;
})(typeof self !== 'undefined' ? self : this, function (C, root) {
    'use strict';
    const HOST = 'https://speed.cloudflare.com';
    const MB = 1e6;
    // limiti: download e upload [ms, byte totali, richieste insieme, byte per richiesta]
    const MODES = {
        full: { down: [9000, 110 * MB, 4, 25 * MB], up: [8000, 40 * MB, 3, 4 * MB], pings: 14, label: 'completa', about: '50–150 MB' },
        light: { down: [6000, 7.5 * MB, 2, 2.5 * MB], up: [6000, 2.5 * MB, 2, 0.5 * MB], pings: 8, label: 'leggera', about: '10 MB' },
    };
    const SAMPLE_MS = 100;
    function failure(status) { return new Error(status === 429 ? 'Il server ha ricevuto troppe prove da questa rete: riprova tra qualche minuto.' : `Il server della prova non risponde (HTTP ${status}).`); }

    /**
     * o: { mode, onProgress({ phase, mbps, ms, samples, bytes }), signal, fetch, now }
     * → { ping, jitter, down, up, bytes, downSamples, upSamples }; down/up in Mbit/s, NaN se non misurabili
     */
    async function run(o) {
        const M = MODES[o.mode] || MODES.light, get = o.fetch || ((u, i) => root.fetch(u, i)), now = o.now || (() => root.performance.now()), tell = o.onProgress || (() => {});
        const stopped = () => { if (o.signal && o.signal.aborted) { const e = new Error('Prova annullata.'); e.cancelled = true; throw e; } };
        const out = { ping: NaN, jitter: NaN, down: NaN, up: NaN, bytes: 0, downSamples: [], upSamples: [] };
        const url = bytes => `${HOST}/__down?bytes=${Math.round(bytes)}`;

        // ping: richieste vuote una dopo l'altra; la prima apre la connessione e non conta
        const pings = [];
        for (let i = 0; i <= M.pings; i++) {
            stopped();
            const t = now();
            const r = await get(url(0), { cache: 'no-store', signal: o.signal });
            if (!r.ok) throw failure(r.status);
            await r.arrayBuffer();
            if (i) { pings.push(now() - t); tell({ phase: 'ping', ms: C.median(pings), share: i / M.pings }); }
        }
        out.ping = C.median(pings); out.jitter = C.jitterOf(pings);

        /** Fino a n richieste insieme, entro tempo e byte; worker(io) → false quando ha finito */
        async function phase(name, [maxMs, maxBytes, n, chunk], worker) {
            const ctrl = new AbortController(), t0 = now(), samples = [[0, 0]];
            let total = 0, left = maxBytes, last = 0, ended = false, error = null;
            const cancel = () => ctrl.abort();
            if (o.signal) o.signal.addEventListener('abort', cancel);
            const timer = setTimeout(() => { ended = true; ctrl.abort(); }, maxMs);
            const io = {
                signal: ctrl.signal, chunk, take: want => { const b = Math.min(want, left); left -= b; return b; }, running: () => !ended && !ctrl.signal.aborted,
                add: b => {
                    total += b; const t = now() - t0;
                    if (t - last < SAMPLE_MS && left > 0) { samples.pending = [t, total]; return; }
                    last = t; samples.pending = null; samples.push([t, total]);
                    tell({ phase: name, mbps: recent(samples), samples, share: Math.min(1, Math.max(t / maxMs, total / maxBytes)), bytes: out.bytes + total });
                },
            };
            try { await Promise.all(Array.from({ length: n }, () => worker(io).catch(e => { if (!ended && !ctrl.signal.aborted) { error = error || e; ctrl.abort(); } }))); }
            finally { clearTimeout(timer); if (o.signal) o.signal.removeEventListener('abort', cancel); }
            stopped();
            if (samples.pending) samples.push(samples.pending);
            delete samples.pending;
            out.bytes += total;
            if (error && !total) throw error;
            return samples;
        }
        // velocità dell'ultimo secondo e mezzo: è il numero che si muove durante la prova
        function recent(s) { const b = s[s.length - 1]; let i = s.length - 1; while (i > 0 && b[0] - s[i][0] < 1500) i--; return b[0] > s[i][0] ? (b[1] - s[i][1]) * 8 / (b[0] - s[i][0]) / 1000 : NaN; }

        out.downSamples = await phase('down', M.down, async io => {
            while (io.running()) {
                const size = io.take(io.chunk);
                if (size <= 0) return;
                const r = await get(url(size), { cache: 'no-store', signal: io.signal });
                if (!r.ok) throw failure(r.status);
                if (r.body && r.body.getReader) { const rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; io.add(value.byteLength); } }
                else io.add((await r.arrayBuffer()).byteLength);
            }
        });
        out.down = C.throughput(out.downSamples);

        // upload: pezzi sempre più grandi finché ognuno dura circa mezzo secondo (fetch non dice quanti byte sono partiti)
        const noise = new Uint8Array(65536);
        if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(noise);
        const body = size => { const parts = []; for (let k = 0; k < size; k += noise.length) parts.push(noise.subarray(0, Math.min(noise.length, size - k))); return new Blob(parts, { type: 'text/plain' }); };
        try {
            out.upSamples = await phase('up', M.up, async io => {
                let want = 65536;
                while (io.running()) {
                    const size = io.take(want);
                    if (size <= 0) return;
                    const t = now(), r = await get(`${HOST}/__up`, { method: 'POST', body: body(size), signal: io.signal });
                    if (!r.ok) throw failure(r.status);
                    await r.arrayBuffer().catch(() => {});
                    io.add(size);
                    const ms = now() - t;
                    want = Math.max(32768, Math.min(io.chunk, ms < 250 ? want * 3 : ms < 500 ? want * 1.5 : ms > 1500 ? want / 2 : want));
                }
            });
            out.up = C.throughput(out.upSamples);
        } catch (e) { if (e.cancelled) throw e; out.upError = e.message; }   // il download misurato resta valido
        return out;
    }
    return { run, MODES, HOST };
});
