/*
 * SkyGuardian — dati della Mappa Stellare che arrivano dopo l'apertura: cataloghi inclusi nell'app (cartella sky/),
 * orbite di comete e satelliti, profilo reale dell'orizzonte, stelle deboli. Dentro uno snapshot non scarica nulla.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyMapData = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const DAY = 86400000, ORBITS = 'sg-sky-orbits-v1', HORIZON = 'sg-sky-horizon-v1';
    const MPC = 'https://www.minorplanetcenter.net/iau/MPCORB/CometEls.txt', STEL = 'https://raw.githubusercontent.com/Stellarium/stellarium/master/data/ssystem_minor.ini';
    const read = k => { try { return JSON.parse(root.localStorage.getItem(k)); } catch (e) { return null; } };
    const write = (k, v) => { try { root.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* memoria piena: resta per questa sessione */ } };

    /** Tycho-2 (testo TSV di VizieR) -> [[AR, Dec, V, B−V]] */
    function parseTycho(text) {
        const out = [];
        String(text).split(/\r?\n/).forEach(l => {
            const c = l.split('\t');
            if (c.length < 4 || !/^\s*\d/.test(c[0])) return;
            const ra = parseFloat(c[0]), dec = parseFloat(c[1]), bt = parseFloat(c[2]), vt = parseFloat(c[3]);
            if (!isFinite(ra + dec + vt)) return;
            const d = isFinite(bt) ? bt - vt : 0.7;
            out.push([ra, dec, vt - 0.09 * d, 0.85 * d]);
        });
        return out;
    }

    /** opts: { core, snapshot(): dati della mappa nello snapshot aperto o null, inSnapshot(), fetchText(url, ms), nativeText(url) o null, fetchTle(gruppo) } */
    function create(opts) {
        const C = opts.core, scripts = {};
        let orbits = read(ORBITS) || {};
        const online = () => navigator.onLine !== false && !opts.inSnapshot();
        /** Uno dei file della cartella sky/ (inclusi nell'app) */
        function script(name, variable) {
            if (root[variable]) return Promise.resolve(root[variable]);
            return scripts[name] || (scripts[name] = new Promise((ok, ko) => {
                const s = document.createElement('script');
                s.src = `sky/${name}`;
                s.onload = () => (root[variable] ? ok(root[variable]) : ko(new Error(`${name} non valido`)));
                s.onerror = () => { delete scripts[name]; s.remove(); ko(new Error(`${name} non disponibile`)); };
                document.head.appendChild(s);
            }));
        }
        async function catalogs(view) {
            for (const [file, variable, key] of [['minor.js', 'SkyMinor', 'minor'], ['cultures.js', 'SkyCultures', 'cultures'], ['dso.js', 'SkyDSO', 'dso']]) {
                try { view.setCatalogs({ [key]: await script(file, variable) }); } catch (e) { console.warn('Mappa Stellare:', e.message); }
            }
        }
        const today = () => new Date().toLocaleDateString('it-IT');
        /** Mette sulla mappa le orbite già scaricate (o quelle dello snapshot) */
        function apply(view) {
            const s = opts.inSnapshot() ? opts.snapshot() : null, o = s && (s.tle || s.comets) ? s : orbits;
            if (o.comets && o.comets.length) view.setComets(o.comets, o.cometDate || '');
            if (o.tle && o.tle.length) view.setSatellites(o.tle);
        }
        const tooOld = (t, days) => !(Date.now() - t < days * DAY);
        /** Scarica le orbite se sono vecchie (o sempre, con force). what: { comets, tle } */
        async function refresh(what, force) {
            if (opts.inSnapshot()) return 'Sei in uno snapshot: uso le orbite salvate.';
            if (navigator.onLine === false) return 'Sei offline: uso le ultime orbite scaricate.';
            const notes = [];
            if (what.comets && (force || tooOld(orbits.cometTime, 5))) {
                let list = null;
                if (opts.nativeText) try { list = C.parseMpcComets(await opts.nativeText(MPC)); } catch (e) { /* si prova l'altra fonte */ }
                if (!list || list.length < 50) try { list = C.parseStelComets(await opts.fetchText(STEL, 30000)); } catch (e) { list = null; }
                list = list && C.usefulComets(list, Date.now());
                if (list && list.length) { Object.assign(orbits, { comets: list, cometTime: Date.now(), cometDate: today() }); notes.push(`${list.length} comete`); } else notes.push('comete non disponibili');
            }
            if (what.tle && (force || tooOld(orbits.tleTime, 1))) {
                const got = [];
                for (const g of ['stations', 'visual']) try { got.push(...await opts.fetchTle(g)); } catch (e) { /* l'altro gruppo può bastare */ }
                if (got.length) { Object.assign(orbits, { tle: got, tleTime: Date.now() }); notes.push(`${got.length} satelliti`); } else notes.push('satelliti non disponibili');
            }
            if (notes.length) write(ORBITS, orbits);
            return notes.length ? `Aggiornate: ${notes.join(', ')}.` : 'Orbite già aggiornate.';
        }

        // ------------------------------------------------ orizzonte reale
        const demTile = key => new Promise(ok => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                try {
                    const c = document.createElement('canvas'); c.width = c.height = 256;
                    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 256, 256);
                    const d = x.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
                    for (let i = 0; i < 65536; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
                    ok(out);
                } catch (e) { ok(null); }
            };
            img.onerror = () => ok(null);
            img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`;
        });
        const running = {};
        async function horizon(lat, lon) {
            const key = `${lat.toFixed(3)}|${lon.toFixed(3)}`;
            if (opts.inSnapshot()) { const s = opts.snapshot(); if (s && Array.isArray(s.horizon) && s.horizon.length === C.HN) return Float32Array.from(s.horizon, x => x / 10); }
            const saved = read(HORIZON) || [], hit = saved.find(x => x.key === key);
            if (hit) return Float32Array.from(hit.h, x => x / 10);
            if (!online()) return null;
            return running[key] || (running[key] = (async () => {
                const tiles = {}, keys = C.horizonTiles(lat, lon);
                await Promise.all(keys.map(async k => { tiles[k] = await demTile(k); }));
                const at = (t, x, y) => t[Math.max(0, Math.min(255, y)) * 256 + Math.max(0, Math.min(255, x))];
                const h = C.horizonFromDem(lat, lon, (z, x, y) => {
                    const t = tiles[`${z}/${Math.floor(x)}/${Math.floor(y)}`];
                    if (!t) return NaN;
                    const px = (x - Math.floor(x)) * 256 - 0.5, py = (y - Math.floor(y)) * 256 - 0.5, x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
                    return (at(t, x0, y0) * (1 - fx) + at(t, x0 + 1, y0) * fx) * (1 - fy) + (at(t, x0, y0 + 1) * (1 - fx) + at(t, x0 + 1, y0 + 1) * fx) * fy;
                });
                // con troppi tile mancanti il profilo sarebbe falso
                if (!h || Object.values(tiles).filter(Boolean).length < keys.length * 0.7) return null;
                write(HORIZON, [{ key, h: Array.from(h, x => Math.round(x * 10)) }].concat(saved).slice(0, 6));
                return h;
            })().finally(() => { delete running[key]; }));
        }

        async function faintStars(ra, dec, radius) {
            if (!online()) return null;
            const url = `https://vizier.cds.unistra.fr/viz-bin/asu-tsv?-source=I/259/tyc2&-c=${ra.toFixed(4)}%20${dec >= 0 ? '%2B' : ''}${dec.toFixed(4)}&-c.rd=${radius.toFixed(2)}&-out=RAmdeg,DEmdeg,BTmag,VTmag&-out.max=6000&VTmag=%3C11.6`;
            return parseTycho(await opts.fetchText(url, 15000));
        }
        /** Dati in più da salvare nello snapshot insieme allo stato della mappa */
        async function forSnapshot(lat, lon, landscape) {
            await refresh({ comets: true, tle: true });
            const out = {};
            if (orbits.comets) Object.assign(out, { comets: orbits.comets, cometDate: orbits.cometDate });
            if (orbits.tle) out.tle = orbits.tle;
            if (landscape === 'reale') { const h = await horizon(lat, lon).catch(() => null); if (h) out.horizon = Array.from(h, x => Math.round(x * 10)); }
            return out;
        }
        return { script, catalogs, apply, refresh, horizon, faintStars, forSnapshot, online };
    }
    return { KEYS: [ORBITS, HORIZON], parseTycho, create };
});
