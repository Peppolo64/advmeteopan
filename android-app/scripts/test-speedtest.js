// Prova di velocità (speedtest.js) con un server finto: limiti di tempo e dati, errori, annullamento
const assert = require('assert'), path = require('path');
const S = require(path.join(__dirname, '..', '..', 'speedtest.js'));
let n = 0;
const wait = ms => new Promise(r => realTimeout(r, ms));
const test = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
// Orologio simulato: quando nessuno ha altro da fare si salta al prossimo appuntamento (preciso e immediato)
const realTimeout = setTimeout, clock = { t: 0, q: [], on: false };
function at(ms, fn) { const e = { t: clock.t + Math.max(0, ms), fn }; clock.q.push(e); if (!clock.on) { clock.on = true; setImmediate(tick); } return e; }
function tick() { if (!clock.q.length) { clock.on = false; return; } let k = 0; clock.q.forEach((e, i) => { if (e.t < clock.q[k].t) k = i; }); const e = clock.q.splice(k, 1)[0]; clock.t = e.t; e.fn(); setImmediate(tick); }
global.setTimeout = (f, ms) => at(ms || 0, f);
global.clearTimeout = e => { clock.q = clock.q.filter(x => x !== e); };
/** Server finto: mbps down/up, ping in ms */
function server(o) {
    const now = () => clock.t, log = { down: 0, up: 0, calls: [] };
    const sleep = (ms, signal) => new Promise((res, rej) => { const e = at(ms, res); if (signal) signal.addEventListener('abort', () => { clock.q = clock.q.filter(x => x !== e); rej(Object.assign(new Error('aborted'), { name: 'AbortError' })); }); });
    // la banda si divide tra le richieste in corso: un solo «cavo»
    const pipe = { free: 0 }, pass = async (bytes, mbps, signal) => { const ms = bytes * 8 / mbps / 1000; pipe.free = Math.max(pipe.free, now()) + ms; await sleep(pipe.free - now(), signal); };
    const fetch = async (url, i = {}) => {
        log.calls.push(url);
        if (o.fail && o.fail(url, log)) return { ok: false, status: o.status || 429, arrayBuffer: async () => new ArrayBuffer(0) };
        if (o.offline && o.offline(url)) throw new TypeError('Failed to fetch');
        if (/__up/.test(url)) { assert.strictEqual(i.method, 'POST'); assert.match(i.body.type, /^text\/plain/); await pass(i.body.size, o.up, i.signal); log.up += i.body.size; return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }; }
        const bytes = +url.match(/bytes=(\d+)/)[1];
        if (!bytes) { await sleep(o.ping, i.signal); return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }; }
        let left = bytes;
        return { ok: true, body: { getReader: () => ({ read: async () => { if (!left) return { done: true }; const b = Math.min(left, 262144); await pass(b, o.down, i.signal); left -= b; log.down += b; return { done: false, value: { byteLength: b } }; } }) } };
    };
    return { fetch, now, log };
}
(async () => {
    await test('rete normale: ping, download e upload vicini al vero, fasi in ordine', async () => {
        const v = server({ down: 60, up: 15, ping: 30 }), phases = [];
        const r = await S.run({ mode: 'full', fetch: v.fetch, now: v.now, onProgress: p => { if (phases[phases.length - 1] !== p.phase) phases.push(p.phase); assert.ok(p.share >= 0 && p.share <= 1); } });
        assert.deepStrictEqual(phases, ['ping', 'down', 'up']);
        assert.ok(r.ping >= 30 && r.ping < 130, 'ping ' + r.ping); assert.ok(r.jitter >= 0);
        assert.ok(Math.abs(r.down - 60) < 15, 'down ' + r.down); assert.ok(Math.abs(r.up - 15) < 6, 'up ' + r.up);
        assert.ok(v.log.calls.every(u => u.startsWith(S.HOST)));
    });
    await test('rete velocissima: si ferma ai byte previsti, leggera entro 10 MB', async () => {
        for (const [mode, max] of [['light', 10e6], ['full', 150e6]]) {
            const v = server({ down: 4000, up: 2000, ping: 5 }), r = await S.run({ mode, fetch: v.fetch, now: v.now });
            assert.ok(v.log.down + v.log.up <= max + 1, `${mode}: ${v.log.down + v.log.up}`); assert.strictEqual(r.bytes, v.log.down + v.log.up);
            assert.ok(r.down > 300 && r.up > 50, `${r.down} ${r.up}`);
        }
    });
    await test('rete lentissima: si ferma al tempo previsto con una misura', async () => {
        const t0 = clock.t, v = server({ down: 1, up: 0.5, ping: 200 }), r = await S.run({ mode: 'light', fetch: v.fetch, now: v.now });
        assert.ok(clock.t - t0 < 15000, 'durata ' + (clock.t - t0)); assert.ok(r.down > 0.4 && r.down < 2, 'down ' + r.down);
    });
    await test('troppe prove (429) e server irraggiungibile: messaggi chiari', async () => {
        await assert.rejects(S.run({ mode: 'light', ...server({ fail: () => true, ping: 1 }) }), /troppe prove/);
        await assert.rejects(S.run({ mode: 'light', ...server({ fail: () => true, status: 503, ping: 1 }) }), /HTTP 503/);
        await assert.rejects(S.run({ mode: 'light', ...server({ offline: () => true, ping: 1 }) }), /Failed to fetch/);
    });
    await test('upload rifiutato: il download misurato resta', async () => {
        const v = server({ down: 50, up: 10, ping: 10, fail: u => /__up/.test(u) }), r = await S.run({ mode: 'light', fetch: v.fetch, now: v.now });
        assert.ok(r.down > 20); assert.ok(Number.isNaN(r.up)); assert.match(r.upError, /troppe prove/);
    });
    await test('annullata in ogni fase: si ferma subito e non continua a scaricare', async () => {
        for (const phase of ['ping', 'down', 'up']) {
            const v = server({ down: 20, up: 5, ping: 20 }), c = new AbortController();
            await assert.rejects(S.run({ mode: 'full', fetch: v.fetch, now: v.now, signal: c.signal, onProgress: p => { if (p.phase === phase) c.abort(); } }), e => e.cancelled === true);
            const b = v.log.down + v.log.up, k = v.log.calls.length; await wait(60); assert.strictEqual(v.log.down + v.log.up, b); assert.strictEqual(v.log.calls.length, k);
        }
    });
    console.log(`\n${n} test superati`);
})().catch(e => { console.error(e); process.exit(1); });
