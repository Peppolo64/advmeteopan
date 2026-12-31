/*
 * SkyGuardian - Mappa Stellare
 *
 * Cielo visto dall'osservatore, come un planetario: 41.000 stelle fino a mag 8 (più deboli dalla rete quando si ingrandisce),
 * costellazioni e culture del cielo, Via Lattea, Messier, NGC e IC, Sole, Luna e pianeti con disco reale, satelliti di Giove,
 * comete, asteroidi e satelliti artificiali, griglie, paesaggi, atmosfera, modalità notte.
 *
 * Disegno: ogni punto viene portato da J2000 all'orizzonte (matrici di Astronomy Engine, con nutazione e precessione),
 * corretto per aberrazione e rifrazione e proiettato con la proiezione scelta (skycore.js). La stessa formula è scritta due volte,
 * negli shader (VERTEX) e in projectHor(): se ne cambi una, cambia anche l'altra.
 *
 * - SkyStarMap.astro: calcoli puri (precessione, colori, decodifica dati) testabili con Node
 * - SkyStarMap.createView(opts): vista. I comandi avanzati stanno in starmap-panel.js
 * Dati: skydata.js (build-skydata.js) e cartella sky/ (build-sky.py), caricata solo quando serve.
 */
(function (root) {
    'use strict';

    const E = root.SkyEphemeris || (typeof require === 'function' ? require('./ephemeris.js') : null);
    const A = E.astro;
    const C = root.SkyCore || (typeof require === 'function' ? require('./skycore.js') : null);
    const DEG = Math.PI / 180, MIN = 60000, HOUR = 3600000, DAY = 86400000;
    const OBLIQUITY = 23.43928 * DEG;

    // =====================================================================
    // ASTRONOMIA
    // =====================================================================
    // Matrici 3x3 come array di 9 elementi (riga per riga)
    function mul3(a, b) {
        const r = new Array(9);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
            r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
        return r;
    }
    const apply3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
    const transpose3 = m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
    const eqVec = (raDeg, decDeg) => {
        const a = raDeg * DEG, d = decDeg * DEG;
        return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
    };
    const vecToEq = v => ({ ra: A.norm360(Math.atan2(v[1], v[0]) / DEG), dec: Math.asin(Math.max(-1, Math.min(1, v[2]))) / DEG });

    // Precessione J2000 -> equinozio medio della data (IAU 1976, Meeus cap. 21)
    function precessionMatrix(ms) {
        const T = (A.julianDay(ms) - 2451545.0) / 36525;
        const as = DEG / 3600;
        const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) * as;
        const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) * as;
        const theta = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) * as;
        const Rz = a => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
        const Ry = t => [Math.cos(t), 0, -Math.sin(t), 0, 1, 0, Math.sin(t), 0, Math.cos(t)];
        return mul3(Rz(z), mul3(Ry(theta), Rz(zeta)));
    }

    // Equatoriali della data -> orizzontali (x=Est, y=Zenit, z=Sud): colonne = immagini degli assi
    function eqToHorMatrix(ms, lat, lon) {
        const cols = [[0, 0], [90, 0], [0, 90]].map(([ra, dec]) => {
            const h = A.equToHor(ra, dec, ms, lat, lon);
            return A.horToVec(h.alt, h.az);
        });
        return [cols[0][0], cols[1][0], cols[2][0], cols[0][1], cols[1][1], cols[2][1], cols[0][2], cols[1][2], cols[2][2]];
    }
    // J2000 -> orizzontali
    function j2000ToHorMatrix(ms, lat, lon) { return mul3(eqToHorMatrix(ms, lat, lon), precessionMatrix(ms)); }

    // Posizione eliocentrica eclittica J2000 (UA) dagli elementi kepleriani JPL
    function helio(p, ms) {
        const T = (A.julianDay(ms) - 2451545.0) / 36525;
        const [a0, e0, i0, L0, W0, N0] = p.el, [da, de, di, dL, dW, dN] = p.rate;
        const a = a0 + da * T, e = e0 + de * T, i = (i0 + di * T) * DEG;
        const L = L0 + dL * T, W = W0 + dW * T, N = (N0 + dN * T) * DEG;
        const w = (W - N0 - dN * T) * DEG;
        let M = A.norm360(L - W) * DEG;
        if (M > Math.PI) M -= 2 * Math.PI;
        let Ek = M + e * Math.sin(M);
        for (let k = 0; k < 8; k++) Ek -= (Ek - e * Math.sin(Ek) - M) / (1 - e * Math.cos(Ek));
        const xp = a * (Math.cos(Ek) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(Ek);
        const cw = Math.cos(w), sw = Math.sin(w), cN = Math.cos(N), sN = Math.sin(N), ci = Math.cos(i), si = Math.sin(i);
        return [
            (cw * cN - sw * sN * ci) * xp + (-sw * cN - cw * sN * ci) * yp,
            (cw * sN + sw * cN * ci) * xp + (-sw * sN + cw * cN * ci) * yp,
            (sw * si) * xp + (cw * si) * yp,
        ];
    }
    const eclToEq = v => [v[0], v[1] * Math.cos(OBLIQUITY) - v[2] * Math.sin(OBLIQUITY), v[1] * Math.sin(OBLIQUITY) + v[2] * Math.cos(OBLIQUITY)];
    const MAG_FORMULA = {
        mer: a => -0.42 + 0.0380 * a - 0.000273 * a * a + 0.000002 * a * a * a,
        ven: a => -4.40 + 0.0009 * a + 0.000239 * a * a - 0.00000065 * a * a * a,
        mar: a => -1.52 + 0.016 * a,
        jup: a => -9.40 + 0.005 * a,
        sat: a => -8.88 + 0.044 * a,
        ura: () => -7.19,
        nep: () => -6.87,
    };
    // Pianeta geocentrico: AR/Dec J2000, distanza (UA), magnitudine, elongazione dal Sole, fase illuminata
    function planetGeo(planets, id, ms) {
        const earth = planets.find(p => p.id === 'ter');
        const pl = planets.find(p => p.id === id);
        const E3 = helio(earth, ms), P3 = helio(pl, ms);
        const g = [P3[0] - E3[0], P3[1] - E3[1], P3[2] - E3[2]];
        const delta = Math.hypot(...g), r = Math.hypot(...P3), R = Math.hypot(...E3);
        const eq = eclToEq(g).map(x => x / delta);
        const phaseAng = Math.acos(Math.max(-1, Math.min(1, (r * r + delta * delta - R * R) / (2 * r * delta)))) / DEG;
        const elong = Math.acos(Math.max(-1, Math.min(1, (R * R + delta * delta - r * r) / (2 * R * delta)))) / DEG;
        const mag = MAG_FORMULA[id] ? MAG_FORMULA[id](phaseAng) + 5 * Math.log10(r * delta) : null;
        return Object.assign(vecToEq(eq), { vec: eq, dist: delta, r, mag, elong, phase: (1 + Math.cos(phaseAng * DEG)) / 2 });
    }
    // Sole geocentrico dagli stessi elementi (per i test)
    function sunGeo(planets, ms) {
        const e = helio(planets.find(p => p.id === 'ter'), ms).map(x => -x);
        const d = Math.hypot(...e);
        return vecToEq(eclToEq(e).map(x => x / d));
    }

    // Colore approssimato della stella dall'indice B-V
    const BV_TABLE = [[-0.4, [0.61, 0.71, 1.0]], [0.0, [0.79, 0.85, 1.0]], [0.4, [1.0, 0.98, 0.95]], [0.8, [1.0, 0.9, 0.74]],
                      [1.2, [1.0, 0.8, 0.58]], [1.6, [1.0, 0.7, 0.45]], [2.2, [1.0, 0.58, 0.33]]];
    function starColor(bv) {
        if (bv <= BV_TABLE[0][0]) return BV_TABLE[0][1];
        for (let i = 1; i < BV_TABLE.length; i++) {
            if (bv <= BV_TABLE[i][0]) {
                const [b0, c0] = BV_TABLE[i - 1], [b1, c1] = BV_TABLE[i];
                const k = (bv - b0) / (b1 - b0);
                return c0.map((c, j) => c + (c1[j] - c) * k);
            }
        }
        return BV_TABLE[BV_TABLE.length - 1][1];
    }
    function colorName(bv) {
        if (bv < -0.1) return 'azzurra'; if (bv < 0.15) return 'bianco-azzurra'; if (bv < 0.5) return 'bianca';
        if (bv < 0.85) return 'gialla'; if (bv < 1.4) return 'arancione'; return 'rossa';
    }
    const SPECT_CLASS = { O: 'stella blu molto calda', B: 'stella blu-bianca calda', A: 'stella bianca', F: 'stella bianco-gialla',
                          G: 'stella gialla (come il Sole)', K: 'stella arancione', M: 'stella rossa', C: 'stella al carbonio', S: 'stella di tipo S',
                          W: 'stella di Wolf-Rayet', D: 'nana bianca' };
    const LUM_CLASS = [['VII', 'nana bianca'], ['VI', 'subnana'], ['IV', 'subgigante'], ['V', 'sequenza principale'],
                       ['III', 'gigante'], ['II', 'gigante brillante'], ['Ia', 'supergigante'], ['Ib', 'supergigante'], ['I', 'supergigante']];
    function spectDescription(sp) {
        if (!sp) return '';
        const cls = SPECT_CLASS[sp[0]] || '';
        // la prima classe di luminosità che compare nella sigla (es. "F7Ib-IIv" -> Ib, supergigante)
        let lum = null, at = Infinity;
        LUM_CLASS.forEach(([k, label]) => {
            const m = new RegExp(`${k}(?![IV])`).exec(sp.slice(1));
            if (m && (m.index < at || (m.index === at && k.length > lum.k.length))) { at = m.index; lum = { k, label }; }
        });
        return [cls, lum ? lum.label : ''].filter(Boolean).join(', ');
    }

    // Decodifica di skydata.js
    function b64ToBytes(s) {
        if (typeof atob === 'function') {
            const bin = atob(s), out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
        }
        return new Uint8Array(Buffer.from(s, 'base64'));
    }
    function decodeStars(data) {
        const s = data.stars;
        const typed = (key, T) => { const b = b64ToBytes(s[key]); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); };
        const ra = typed('ra', Float32Array), dec = typed('dec', Float32Array);
        const mag100 = typed('mag', Int16Array), bv1000 = typed('bv', Int16Array);
        const out = { n: s.n, ra, dec, mag: new Float32Array(s.n), bv: new Float32Array(s.n),
                      hip: typed('hip', Uint32Array), hd: typed('hd', Uint32Array), ly: new Float32Array(s.n), con: typed('con', Uint8Array),
                      spect: s.spect.split('|'), names: s.names, vec: new Float32Array(s.n * 3) };
        const ly = typed('ly', Uint16Array);
        for (let i = 0; i < s.n; i++) {
            out.mag[i] = mag100[i] / 100; out.bv[i] = bv1000[i] / 1000;
            out.ly[i] = !ly[i] ? 0 : ly[i] < 10000 ? ly[i] / 10 : (ly[i] - 10000) * 10;
            const v = eqVec(ra[i], dec[i]);
            out.vec[i * 3] = v[0]; out.vec[i * 3 + 1] = v[1]; out.vec[i * 3 + 2] = v[2];
        }
        return out;
    }

    // Magnitudine limite in base al campo visivo e alla luce del Sole (atmosfera).
    // nelm = limite a occhio nudo del cielo (Bortle), cap = stelle più deboli disponibili
    function limitingMagnitude(fovDeg, sunAlt, atmosphere, nelm, cap) {
        const base = nelm || 6.2;
        const zoom = base + 2.3 * Math.log10(60 / Math.max(0.5, fovDeg));
        let lim = Math.max(base - 1.4, Math.min(cap || 8.4, zoom));
        if (atmosphere) {
            if (sunAlt > -0.5) lim = Math.min(lim, -1.5);
            else if (sunAlt > -18) {
                const k = (-sunAlt - 0.5) / 17.5;          // 0 al tramonto, 1 a fine crepuscolo astronomico
                lim = Math.min(lim, -1.5 + (lim + 1.5) * Math.pow(k, 0.9));
            }
        }
        return lim;
    }

    const normalize = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
    const formatRa = ra => { const h = A.norm360(ra) / 15; const hh = Math.floor(h), mm = Math.floor((h - hh) * 60), ss = Math.round(((h - hh) * 60 - mm) * 60);
        return `${hh}h ${String(mm).padStart(2, '0')}m ${String(Math.min(59, ss)).padStart(2, '0')}s`; };
    const formatDec = dec => { const v = Math.abs(dec), d = Math.floor(v), m = Math.round((v - d) * 60);
        return `${dec < 0 ? '−' : '+'}${d}° ${String(Math.min(59, m)).padStart(2, '0')}′`; };

    const astro = { mul3, apply3, transpose3, eqVec, vecToEq, precessionMatrix, eqToHorMatrix, j2000ToHorMatrix, helio, planetGeo, sunGeo,
                    starColor, colorName, spectDescription, decodeStars, limitingMagnitude, normalize, formatRa, formatDec };

    // =====================================================================
    // LIVELLI (barra a destra)
    // =====================================================================
    const ICONS = {
        stars: '<path d="M12 3l2.2 5.6 6 .5-4.6 3.9 1.5 5.9L12 15.7 6.9 18.9l1.5-5.9L3.8 9.1l6-.5z"/>',
        starNames: '<path d="M4 7h11M4 12h16M4 17h8"/><circle cx="19" cy="7" r="1.6" fill="currentColor" stroke="none"/>',
        conLines: '<path d="M4 18l5-7 5 3 6-9"/><circle cx="4" cy="18" r="1.6" fill="currentColor"/><circle cx="9" cy="11" r="1.6" fill="currentColor"/><circle cx="14" cy="14" r="1.6" fill="currentColor"/><circle cx="20" cy="5" r="1.6" fill="currentColor"/>',
        conNames: '<path d="M3 18L7.5 6 12 18M4.7 14h5.6M14 18V9h3.5a2.3 2.3 0 0 1 0 4.5H14h4a2.3 2.3 0 0 1 0 4.5H14"/>',
        art: '<path d="M4 20l1.2-4.6L16.6 4a1.9 1.9 0 0 1 2.7 0l.7.7a1.9 1.9 0 0 1 0 2.7L8.6 18.8z"/><path d="M14.5 6.2l3.3 3.3"/>',
        borders: '<path d="M4 4h16v16H4z" stroke-dasharray="3 2.5"/>',
        sunMoon: '<circle cx="8" cy="9" r="3.5"/><path d="M8 2.5v1.5M8 14v1.5M1.5 9H3M13 9h1.5"/><path d="M20 15.5a5 5 0 1 1-6-5.4 4 4 0 0 0 6 5.4z" fill="currentColor" stroke="none"/>',
        planets: '<circle cx="12" cy="12" r="4.5"/><ellipse cx="12" cy="12" rx="10" ry="3.2" transform="rotate(-20 12 12)"/>',
        messier: '<ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-30 12 12)"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
        milkyWay: '<path d="M2 16c6-7 14-9 20-10" stroke-width="3.2" opacity="0.55"/><circle cx="7" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="8.5" r="1" fill="currentColor"/>',
        azGrid: '<path d="M2 19h20M4 19a8 8 0 0 1 16 0M7.5 19a4.5 8 0 0 1 9 0M12 11v8"/>',
        eqGrid: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
        ecliptic: '<path d="M2 15c6-5 14-7 20-7" stroke-dasharray="3 2"/><path d="M12 2v20" opacity="0.6"/><circle cx="15" cy="9.5" r="2.2" fill="currentColor"/>',
        ground: '<path d="M2 18l6-7 4 4 3-3 7 6z" fill="currentColor" fill-opacity="0.35"/>',
        atmosphere: '<path d="M3 16a9 9 0 0 1 18 0"/><path d="M12 3v2M5.6 5.6L7 7M18.4 5.6L17 7"/><path d="M2 20h20"/>',
        clouds: '<path d="M7 18a4.5 4.5 0 0 1 0-9 6 6 0 0 1 11.3 1.5A3.8 3.8 0 0 1 17.5 18z"/>',
        night: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
    };
    const LAYERS = [
        { id: 'stars', name: 'Stelle', short: 'Stelle', color: '#f8fafc', on: true },
        { id: 'starNames', name: 'Nomi delle stelle', short: 'Nomi', color: '#e2e8f0', on: true },
        { id: 'conLines', name: 'Figure delle costellazioni', short: 'Figure', color: '#60a5fa', on: true },
        { id: 'conNames', name: 'Nomi delle costellazioni', short: 'Costell.', color: '#7dd3fc', on: true },
        { id: 'art', name: 'Disegni delle costellazioni', short: 'Disegni', color: '#a5b4fc', on: false },
        { id: 'borders', name: 'Confini delle costellazioni', short: 'Confini', color: '#c08457', on: false },
        { id: 'sunMoon', name: 'Sole e Luna', short: 'Sole·Luna', color: '#facc15', on: true },
        { id: 'planets', name: 'Pianeti', short: 'Pianeti', color: '#fb923c', on: true },
        { id: 'messier', name: 'Oggetti Messier', short: 'Messier', color: '#f472b6', on: true },
        { id: 'milkyWay', name: 'Via Lattea', short: 'Via Lattea', color: '#c4b5fd', on: true },
        { id: 'azGrid', name: 'Griglia azimutale', short: 'Gr. Az.', color: '#a3e635', on: false },
        { id: 'eqGrid', name: 'Griglia equatoriale', short: 'Gr. Eq.', color: '#38bdf8', on: false },
        { id: 'ecliptic', name: 'Eclittica e meridiano', short: 'Eclittica', color: '#fbbf24', on: false },
        { id: 'ground', name: 'Suolo e orizzonte', short: 'Suolo', color: '#86efac', on: true },
        { id: 'atmosphere', name: 'Atmosfera (cielo diurno)', short: 'Atmosf.', color: '#93c5fd', on: true },
        { id: 'clouds', name: 'Nuvole previste (disposizione indicativa)', short: 'Nuvole', color: '#cbd5e1', on: false },
        { id: 'night', name: 'Modalità notte (rossa)', short: 'Notte', color: '#f87171', on: false },
    ];
    const LAYER_BY_ID = Object.fromEntries(LAYERS.map(l => [l.id, l]));
    const MESSIER_TYPES = { oc: 'Ammasso aperto', gc: 'Ammasso globulare', pn: 'Nebulosa planetaria', e: 'Galassia ellittica',
                            s: 'Galassia a spirale', i: 'Galassia irregolare', rn: 'Nebulosa a riflessione', snr: 'Resto di supernova',
                            sfr: 'Nebulosa a emissione', pos: 'Asterismo / stella doppia',
                            gg: 'Gruppo di galassie', cn: 'Ammasso con nebulosa', neb: 'Nebulosa', dn: 'Nebulosa oscura', st: 'Stella', ds: 'Stella doppia', x: 'Oggetto incerto' };
    const JUP_MOONS = [['io', 'Io', 5.0], ['europa', 'Europa', 5.3], ['ganymede', 'Ganimede', 4.6], ['callisto', 'Callisto', 5.7]];
    // ingrandimento minimo e massimo dei dischi, km
    const AU = 149597870.7, R_KM = { sun: 695700, moon: 1737.4, mer: 2439.7, ven: 6051.8, mar: 3389.5, jup: 69911, sat: 58232, ura: 25362, nep: 24622 };
    const CFG_KEY = 'sg-starmap-v1';
    // impostazioni del pannello ⚙ (la barra laterale non viene salvata, tranne i disegni: cfg.art)
    const CFG = { proj: 'stereo', refraction: true, extinction: true, bortle: 4, landscape: 'piatto', culture: 'iau', art: false, asterisms: false, radiants: false,
                  equator: false, galactic: false, points: false, dso: true, minor: true, sats: false, faint: true, photos: true, starSize: 1, labels: 1, mw: 1, magMax: 0 };
    function loadCfg() {
        let saved = {};
        try { saved = JSON.parse(root.localStorage.getItem(CFG_KEY)) || {}; } catch (e) { /* impostazioni di fabbrica */ }
        const out = Object.assign({}, CFG);
        Object.keys(CFG).forEach(k => { if (typeof saved[k] === typeof CFG[k]) out[k] = saved[k]; });
        if (!C.PROJ[out.proj]) out.proj = CFG.proj;
        if (!C.LANDSCAPES[out.landscape]) out.landscape = CFG.landscape;
        if (!C.BORTLE[out.bortle]) out.bortle = CFG.bortle;
        return out;
    }
    const PLANET_COLORS = { mer: '#cbd5e1', ven: '#fef3c7', mar: '#f87171', jup: '#fde68a', sat: '#fcd34d', ura: '#99f6e4', nep: '#93c5fd' };

    // =====================================================================
    // VISTA
    // =====================================================================
    function createView(opts) {
        const THREE = opts.THREE, SunCalc = opts.SunCalc, el = opts.elements, data = opts.data, AE = opts.AE;
        const onChange = opts.onChange || function () {};
        const S = decodeStars(data);
        const CONS = data.constellations;
        const PLANETS = data.planets;
        const cfg = loadCfg();

        const state = {
            lat: 38.1157, lon: 13.3615, source: 'panel',
            t: Date.now(), scale: '24h',
            layers: Object.assign(Object.fromEntries(LAYERS.map(l => [l.id, l.on])), { art: cfg.art }),
            az: 180, alt: 30, fov: 70,
            mode: 'manual', active: true,
            playing: false, speed: 600, live: false,
            selected: null, measure: null, track: false,
        };
        // cataloghi caricati dopo l'apertura (cartella sky/ e rete)
        const extra = { dso: null, dsoIndex: null, asteroids: [], comets: [], cometDate: '', sats: [], cultures: null };
        let HP = null, HPt = null, HD = null;      // J2000 -> orizzontali (vere), sua inversa, equatoriali della data -> orizzontali
        let AB = [0, 0, 0];                        // aberrazione: velocità della Terra / c
        let obs = null, earthH = [1, 0, 0];
        let sun = null, moon = null, moonIllum = null, planetPos = [], jupMoons = [], minorPos = [], satPos = [], shadow = null, eclipsed = 0;
        let day = null, dayKey = '';

        // ---------- Three.js ----------
        const renderer = new THREE.WebGLRenderer({ canvas: el.canvas, antialias: true, alpha: false });
        renderer.setClearColor(0x000000, 1);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 20);   // usata solo per l'orientamento: la proiezione è negli shader
        camera.position.set(0, 0, 0);
        const groups = {};
        const layerGroup = id => { if (!groups[id]) { groups[id] = new THREE.Group(); scene.add(groups[id]); } return groups[id]; };

        // ---------- Shader comuni ----------
        const U = { uCam: { value: new THREE.Matrix3() }, uK: { value: new THREE.Vector2(1, 1) }, uProj: { value: 0 } };
        const refK = { value: 1 }, zero3 = { value: new THREE.Vector3() };
        // riferimenti: stelle J2000, equatoriali della data, orizzonte
        const FRAME = {
            eq: { uFrame: { value: new THREE.Matrix3() }, uRef: refK, uAb: { value: new THREE.Vector3() } },
            date: { uFrame: { value: new THREE.Matrix3() }, uRef: refK, uAb: zero3 },
            hor: { uFrame: { value: new THREE.Matrix3() }, uRef: { value: 0 }, uAb: zero3 },
        };
        const frameUniforms = (frame, more) => Object.assign({}, U, FRAME[frame], more);
        const VERTEX = `uniform mat3 uFrame; uniform mat3 uCam; uniform vec2 uK; uniform float uRef; uniform vec3 uAb; varying float vOut;
            ${C.PROJ_GLSL} ${C.REFR_GLSL}
            vec3 sgHor(vec3 p){
                vec3 h = normalize(uFrame * (normalize(p) + uAb));
                if (uRef > 0.0) {
                    float a = degrees(asin(clamp(h.y, -1.0, 1.0))); float b = radians(min(90.0, a + uRef * sgRefr(a)));
                    float c = max(length(h.xz), 1e-7); h = vec3(h.x / c * cos(b), sin(b), h.z / c * cos(b));
                }
                return h;
            }
            vec4 sgProj(vec3 h){
                vec3 c = uCam * h; float s = length(c.xy); float t = atan(s, -c.z); float m = sgMax();
                vOut = t > m ? 1.0 : 0.0;
                vec2 d = s > 1e-9 ? c.xy / s : vec2(0.0);
                return vec4(d * sgR(min(t, m)) * uK, 0.0, 1.0);
            }`;
        // riquadro a tutto schermo: per ogni pixel la direzione del cielo (h) secondo la proiezione
        const quadGeo = new THREE.PlaneGeometry(2, 2);
        function skyQuad(uniforms, order, body, helpers) {
            const m = new THREE.Mesh(quadGeo, new THREE.ShaderMaterial({
                uniforms: Object.assign({}, U, uniforms), transparent: order > 0, depthWrite: false, depthTest: false,
                vertexShader: 'uniform vec2 uK; varying vec2 vP; void main(){ vP = position.xy / uK; gl_Position = vec4(position.xy, 0.0, 1.0); }',
                fragmentShader: `precision highp float; varying vec2 vP; uniform mat3 uCam; ${C.PROJ_GLSL} ${helpers || ''}
                    void main(){
                        float r = length(vP), t = sgInv(r);
                        if (t < 0.0 || t > sgMax()) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
                        vec2 d = r > 1e-9 ? vP / r : vec2(0.0);
                        vec3 h = vec3(d * sin(t), -cos(t)) * uCam;
                        ${body}
                    }`,
            }));
            m.frustumCulled = false; m.renderOrder = order; scene.add(m);
            return m;
        }

        // Cielo: gradiente in base all'altezza del Sole, più il chiarore delle luci artificiali (Bortle)
        const skyUniforms = { uSunDir: { value: new THREE.Vector3(0, -1, 0) }, uSunAlt: { value: -30 }, uGlow: { value: 0 }, uWide: { value: 1 } };
        const sky = skyQuad(skyUniforms, -10, `
            float dayK = smoothstep(-4.0, 8.0, uSunAlt);
            float tw = smoothstep(-18.0, -2.0, uSunAlt) * (1.0 - dayK);
            vec3 zen = mix(vec3(0.0, 0.004, 0.016), vec3(0.03, 0.07, 0.2), tw);
            zen = mix(zen, vec3(0.16, 0.38, 0.82), dayK);
            vec3 hor = mix(vec3(0.006, 0.012, 0.03), vec3(0.32, 0.2, 0.3), tw);
            hor = mix(hor, vec3(0.6, 0.78, 0.98), dayK);
            float e = clamp(h.y, 0.0, 1.0);
            vec3 c = mix(hor, zen, pow(e, 0.45));
            c += uGlow * (1.0 - dayK) * (vec3(0.5, 0.36, 0.22) * pow(1.0 - e, 3.0) + vec3(0.17, 0.145, 0.14));
            float near = max(dot(h, uSunDir), 0.0);
            c += vec3(1.0, 0.55, 0.25) * pow(near, 6.0) * (tw * 0.8 + dayK * 0.25 * (0.3 + 0.7 * uWide));
            c += vec3(1.0, 0.95, 0.85) * pow(near, 300.0) * dayK * uWide;   // ingrandendo, il bagliore lascia vedere il disco
            gl_FragColor = vec4(c, 1.0);`, 'uniform vec3 uSunDir; uniform float uSunAlt; uniform float uGlow; uniform float uWide;');

        // Nuvole previste: il modello dà solo la percentuale di cielo coperto, la disposizione è di fantasia
        const cloudUniforms = { uCover: { value: 0 }, uHigh: { value: 0 } };
        groups.clouds = skyQuad(cloudUniforms, 20, `
            if (h.y < 0.0) discard;
            vec3 p = h * 3.5;
            float v = n(p)*0.55 + n(p*2.3)*0.3 + n(p*5.1)*0.15;
            // soglia scelta perché la frazione coperta segua la percentuale prevista
            float edge = 0.5 + (0.5 - uCover) * 0.62;
            float a = uCover <= 0.02 ? 0.0 : smoothstep(edge - 0.07, edge + 0.07, v) * 0.85;
            if (uCover > 0.98) a = 0.85;
            a = max(a, uHigh * 0.25 * n(h * vec3(2.0, 9.0, 2.0)));
            if (a < 0.01) discard;
            gl_FragColor = vec4(vec3(0.55, 0.6, 0.68), a);`, `uniform float uCover; uniform float uHigh;
            float hs(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
            float n(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
                return mix(mix(mix(hs(i), hs(i+vec3(1,0,0)), f.x), mix(hs(i+vec3(0,1,0)), hs(i+vec3(1,1,0)), f.x), f.y),
                           mix(mix(hs(i+vec3(0,0,1)), hs(i+vec3(1,0,1)), f.x), mix(hs(i+vec3(0,1,1)), hs(i+vec3(1,1,1)), f.x), f.y), f.z); }`);

        // Suolo: sotto il profilo dell'orizzonte (altezze a 16 bit in una texture, −10°…+80°)
        const hzBytes = new Uint8Array(C.HN * 4), hzTex = new THREE.DataTexture(hzBytes, C.HN, 1, THREE.RGBAFormat);
        hzTex.minFilter = hzTex.magFilter = THREE.NearestFilter;
        const groundUniforms = { uHz: { value: hzTex }, uKind: { value: 0 }, uDay: { value: 0 }, uPx: { value: 500 }, uTw: { value: 0 } };
        groups.ground = skyQuad(groundUniforms, 30, `
            float az = degrees(atan(h.x, -h.z)); az = az < 0.0 ? az + 360.0 : az;
            float alt = degrees(asin(clamp(h.y, -1.0, 1.0)));
            float x = az * 2.0, i = floor(x);
            float hz = mix(hzv(i), hzv(i + 1.0), x - i);
            float w = degrees(1.0 / uPx) * 0.8;
            float a = smoothstep(hz + w, hz - w, alt);
            if (a < 0.004) discard;
            float depth = clamp((hz - alt) / 25.0, 0.0, 1.0);
            vec3 night = vec3(0.012, 0.024, 0.016), dayC = vec3(0.13, 0.24, 0.13);
            if (uKind == 2 || uKind == 6) { night = vec3(0.016, 0.02, 0.03); dayC = mix(vec3(0.34, 0.38, 0.45), vec3(0.14, 0.24, 0.14), smoothstep(2.0, -4.0, alt)); }
            if (uKind == 3) { night = vec3(0.006, 0.016, 0.032); dayC = vec3(0.07, 0.24, 0.4); }
            if (uKind == 4) { night = vec3(0.006, 0.016, 0.009); dayC = vec3(0.06, 0.16, 0.07); }
            if (uKind == 5) { night = vec3(0.02, 0.022, 0.032); dayC = vec3(0.3, 0.32, 0.36); }
            vec3 c = mix(night, dayC, uDay) * (1.0 - 0.45 * depth) + vec3(0.05, 0.025, 0.02) * uTw * (1.0 - depth);
            if (uKind == 5 && alt > 0.0) {                                   // finestre accese
                vec2 g = vec2(az * 2.2, alt * 2.4), q = fract(g), id = floor(g);
                float lit = step(0.72, fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453));
                c += lit * step(0.25, q.x) * step(q.x, 0.7) * step(0.3, q.y) * step(q.y, 0.75) * vec3(0.8, 0.6, 0.3) * (1.0 - uDay) * 0.75;
            }
            c = mix(c, vec3(0.42, 0.48, 0.56), 0.55 * smoothstep(3.0 * w, 0.0, abs(alt - hz)));
            gl_FragColor = vec4(c, a);`, `uniform sampler2D uHz; uniform int uKind; uniform float uDay; uniform float uPx; uniform float uTw;
            float hzv(float i){ vec4 v = texture2D(uHz, vec2((mod(i, ${C.HN}.0) + 0.5) / ${C.HN}.0, 0.5)); return (floor(v.r * 255.0 + 0.5) * 256.0 + floor(v.g * 255.0 + 0.5)) / 65535.0 * 90.0 - 10.0; }`);
        let horizon = C.landscape('piatto');
        function setHorizon(h, kind) {
            horizon = h;
            for (let i = 0; i < C.HN; i++) { const v = Math.round((Math.max(-10, Math.min(80, h[i])) + 10) / 90 * 65535); hzBytes[i * 4] = v >> 8; hzBytes[i * 4 + 1] = v & 255; hzBytes[i * 4 + 3] = 255; }
            hzTex.needsUpdate = true;
            groundUniforms.uKind.value = kind;
        }

        // Stelle (shader: dimensione e luminosità dalla magnitudine e dalla magnitudine limite)
        const starUniforms = { uLimit: { value: 6.5 }, uPR: { value: 1 }, uSize: { value: 1 }, uExt: { value: 1 } };
        const starMat = new THREE.ShaderMaterial({
            uniforms: frameUniforms('eq', starUniforms), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
            vertexShader: `attribute float aMag; attribute vec3 aColor; uniform float uLimit; uniform float uPR; uniform float uSize; uniform float uExt;
                varying vec3 vColor; varying float vAlpha; ${VERTEX}
                void main(){
                    vec3 h = sgHor(position);
                    float s = max(h.y, 0.0);
                    float d = uLimit - aMag - uExt * (h.y < -0.035 ? 9.0 : 0.2 * (1.0 / (s + 0.025 * exp(-11.0 * s)) - 1.0));   // aria attraversata
                    gl_Position = sgProj(h);
                    if (d < 0.0 || vOut > 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
                    gl_PointSize = clamp((2.6 + d * 1.55) * uSize, 2.2, 26.0) * uPR;
                    vAlpha = clamp(0.4 + d * 0.45, 0.0, 1.0);
                    vColor = aColor;
                }`,
            fragmentShader: `varying vec3 vColor; varying float vAlpha;
                void main(){
                    vec2 p = gl_PointCoord - 0.5; float r2 = dot(p, p) * 4.0;
                    if (r2 > 1.0) discard;
                    float a = exp(-r2 * 3.2) + 0.22 * exp(-r2 * 1.0);   // nucleo più largo + alone: niente stelle da 1 pixel
                    gl_FragColor = vec4(vColor * a * vAlpha, 1.0);
                }`,
        });
        function starPoints(vec, mag, bv) {
            const geo = new THREE.BufferGeometry(), n = mag.length, col = new Float32Array(n * 3);
            for (let i = 0; i < n; i++) col.set(starColor(bv[i]), i * 3);
            geo.setAttribute('position', new THREE.BufferAttribute(vec, 3));
            geo.setAttribute('aMag', new THREE.BufferAttribute(mag, 1));
            geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
            const pts = new THREE.Points(geo, starMat);
            pts.frustumCulled = false;
            return pts;
        }
        const starMesh = starPoints(S.vec, S.mag, S.bv);
        layerGroup('stars').add(starMesh);
        // moto proprio delle stelle veloci (mas/anno), applicato quando l'anno cambia
        const hipIndex = new Map();
        for (let i = 0; i < S.n; i++) if (S.hip[i]) hipIndex.set(S.hip[i], i);
        let pmList = null, pmYear = 2000;
        function applyProperMotion() {
            if (!pmList) return;
            const y = 2000 + (A.julianDay(state.t) - 2451545) / 365.25;
            if (Math.abs(y - pmYear) < 0.5) return;
            pmYear = y;
            pmList.forEach(m => {
                const a = m.ra * DEG, d = m.dec * DEG, k = (y - 2000) / 3600000 * DEG;
                const v = [m.v[0] + k * (-Math.sin(a) * m.pa - Math.sin(d) * Math.cos(a) * m.pd), m.v[1] + k * (Math.cos(a) * m.pa - Math.sin(d) * Math.sin(a) * m.pd), m.v[2] + k * Math.cos(d) * m.pd];
                const l = Math.hypot(...v);
                S.vec[m.i * 3] = v[0] / l; S.vec[m.i * 3 + 1] = v[1] / l; S.vec[m.i * 3 + 2] = v[2] / l;
            });
            starMesh.geometry.attributes.position.needsUpdate = true;
        }

        // Via Lattea (punti morbidi additivi, livello di luminosità 1-5)
        const mwUniforms = { uPx: { value: 500 }, uAlpha: { value: 1 } };
        (function buildMilkyWay() {
            const m = data.mw, n = m.length / 3;
            const pos = new Float32Array(n * 3), lev = new Float32Array(n);
            for (let i = 0; i < n; i++) { pos.set(eqVec(m[i * 3] / 10, m[i * 3 + 1] / 10), i * 3); lev[i] = m[i * 3 + 2]; }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            geo.setAttribute('aLevel', new THREE.BufferAttribute(lev, 1));
            const pts = new THREE.Points(geo, new THREE.ShaderMaterial({
                uniforms: frameUniforms('eq', mwUniforms), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
                vertexShader: `attribute float aLevel; uniform float uPx; varying float vL; ${VERTEX}
                    void main(){ vL = aLevel; gl_Position = sgProj(sgHor(position)); gl_PointSize = min(0.065 * uPx, 512.0); if (vOut > 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
                fragmentShader: `varying float vL; uniform float uAlpha;
                    void main(){ vec2 p = gl_PointCoord - 0.5; float r2 = dot(p, p) * 4.0; if (r2 > 1.0) discard;
                        float a = exp(-r2 * 3.2) * 0.016 * vL * uAlpha;   // macchie larghe e tenui: si fondono in una nebulosità continua
                        gl_FragColor = vec4(vec3(0.62, 0.62, 0.8) * a, 1.0); }`,
            }));
            pts.frustumCulled = false; pts.renderOrder = -5;
            layerGroup('milkyWay').add(pts);
        })();

        function lineMat(color, opacity, frame, dashed) {
            return new THREE.ShaderMaterial({
                uniforms: frameUniforms(frame || 'eq', { uColor: { value: new THREE.Color(color) }, uOp: { value: opacity } }), transparent: true, depthWrite: false, depthTest: false,
                vertexShader: `${dashed ? 'attribute float lineDistance; varying float vD;' : ''} ${VERTEX} void main(){ ${dashed ? 'vD = lineDistance;' : ''} gl_Position = sgProj(sgHor(position)); }`,
                fragmentShader: `uniform vec3 uColor; uniform float uOp; varying float vOut; ${dashed ? 'varying float vD;' : ''}
                    void main(){ if (vOut > 0.0) discard; ${dashed ? 'if (mod(vD, 0.012) > 0.006) discard;' : ''} gl_FragColor = vec4(uColor, uOp); }`,
            });
        }
        function addLines(id, pts, mat) {
            const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat);
            l.frustumCulled = false; l.renderOrder = -2;
            layerGroup(id).add(l);
            return l;
        }
        const V = a => new THREE.Vector3(a[0], a[1], a[2]);
        const eqV = ([ra, dec]) => V(eqVec(ra, dec));
        // densifica i segmenti lunghi (archi sulla sfera)
        function arcPoints(a, b, r) { return arcVec(V(eqVec(a[0], a[1])), V(eqVec(b[0], b[1])), r); }
        function arcVec(va, vb, r) {
            const ang = va.angleTo(vb), n = Math.max(1, Math.ceil(ang / (2 * DEG)));
            const out = [];
            for (let i = 0; i <= n; i++) out.push(va.clone().lerp(vb, i / n).normalize().multiplyScalar(r || 1));
            return out;
        }
        const lineMats = {};
        (function buildLines() {
            // figure delle costellazioni
            lineMats.conLines = lineMat(0x5b8fd8, 0.6);
            lineMats.asterisms = lineMat(0xd946ef, 0.55);
            const segs = [];
            CONS.forEach(c => c.lines.forEach(pl => { for (let i = 1; i < pl.length; i++) { const arc = arcPoints(pl[i - 1], pl[i], 0.999); for (let k = 1; k < arc.length; k++) segs.push(arc[k - 1], arc[k]); } }));
            addLines('conLines', segs, lineMats.conLines);
            // confini (tratteggiati)
            lineMats.borders = lineMat(0xb07a4a, 0.55, 'eq', true);
            const bsegs = [];
            data.borders.forEach(pl => { for (let i = 1; i < pl.length; i++) { const arc = arcPoints(pl[i - 1], pl[i], 0.998); for (let k = 1; k < arc.length; k++) bsegs.push(arc[k - 1], arc[k]); } });
            addLines('borders', bsegs, lineMats.borders).computeLineDistances();
            // griglia equatoriale (della data)
            lineMats.eqGrid = lineMat(0x3b82f6, 0.32, 'date');
            const eg = [];
            for (let dec = -80; dec <= 80; dec += 10) for (let ra = 0; ra < 360; ra += 2) eg.push(eqV([ra, dec]).multiplyScalar(0.997), eqV([ra + 2, dec]).multiplyScalar(0.997));
            for (let ra = 0; ra < 360; ra += 15) for (let dec = -88; dec < 88; dec += 2) eg.push(eqV([ra, dec]).multiplyScalar(0.997), eqV([ra, dec + 2]).multiplyScalar(0.997));
            addLines('eqGrid', eg, lineMats.eqGrid);
            // equatore celeste ed equatore galattico (pannello ⚙)
            lineMats.equator = lineMat(0x38bdf8, 0.6, 'date'); lineMats.galactic = lineMat(0xc4b5fd, 0.55);
            const qe = [], ge = [];
            for (let a = 0; a < 360; a += 1.5) {
                qe.push(eqV([a, 0]), eqV([a + 1.5, 0]));
                const g = l => { const e = A.galToEqu(l, 0); return eqV([e.ra, e.dec]); };
                ge.push(g(a), g(a + 1.5));
            }
            addLines('equator', qe, lineMats.equator); addLines('galactic', ge, lineMats.galactic);
            // eclittica
            lineMats.ecliptic = lineMat(0xf59e0b, 0.65);
            const ec = [];
            const eclV = l => V(eclToEq([Math.cos(l * DEG), Math.sin(l * DEG), 0])).multiplyScalar(0.996);
            for (let l = 0; l < 360; l += 1.5) ec.push(eclV(l), eclV(l + 1.5));
            addLines('ecliptic', ec, lineMats.ecliptic);
            // meridiano locale (Nord - Zenit - Sud), nel riferimento dell'orizzonte
            const mer = [];
            for (let a = 0; a < 360; a += 1.5) {
                const p = x => new THREE.Vector3(0, Math.sin(x * DEG), -Math.cos(x * DEG)).multiplyScalar(0.996);
                mer.push(p(a), p(a + 1.5));
            }
            lineMats.meridian = lineMat(0x4ade80, 0.5, 'hor');
            addLines('meridian', mer, lineMats.meridian);
            // griglia azimutale
            lineMats.azGrid = lineMat(0x84cc16, 0.3, 'hor');
            const ag = [];
            const hv = (alt, az) => V(A.horToVec(alt, az, 0.995));
            for (let alt = -80; alt <= 80; alt += 10) { if (alt === 0) continue; for (let az = 0; az < 360; az += 2) ag.push(hv(alt, az), hv(alt, az + 2)); }
            for (let az = 0; az < 360; az += 15) for (let alt = -88; alt < 88; alt += 2) ag.push(hv(alt, az), hv(alt + 2, az));
            addLines('azGrid', ag, lineMats.azGrid);
        })();

        // linea dell'orizzonte matematico, visibile quando il suolo è spento
        (function () {
            const pts = [];
            for (let az = 0; az < 360; az += 1) pts.push(new THREE.Vector3(...A.horToVec(0, az)), new THREE.Vector3(...A.horToVec(0, az + 1)));
            addLines('horizon', pts, lineMat(0x94a3b8, 0.8, 'hor'));
        })();

        // ---------- Testo e simboli (canvas 2D sovrapposto) ----------
        const octx = el.overlay.getContext('2d');
        let W = 0, H = 0, dpr = 1;
        // Proiezione usata per testi, simboli e tocchi: identica a quella degli shader
        let camM = [1, 0, 0, 0, 1, 0, 0, 0, 1], P = C.PROJ[cfg.proj], ppr = 500;
        function updateProjection() {
            P = C.PROJ[cfg.proj];
            state.fov = Math.min(state.fov, P.fov);
            ppr = Math.min(W, H) / 2 / P.r(state.fov * DEG / 2);
            const m = camera.matrixWorldInverse.elements;
            camM = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
            U.uCam.value.set(...camM);
            U.uK.value.set(2 * ppr / Math.max(1, W), 2 * ppr / Math.max(1, H));
            U.uProj.value = P.i;
        }
        // Vettore (altezza apparente) nel riferimento dell'orizzonte -> [x, y] in px CSS, o null se fuori campo
        function projectHor(v, margin) {
            const c = apply3(camM, v), s = Math.hypot(c[0], c[1]), t = Math.atan2(s, -c[2]);
            if (t > P.max) return null;
            const r = s > 1e-12 ? P.r(t) * ppr / s : 0, x = W / 2 + c[0] * r, y = H / 2 - c[1] * r;
            const m = margin === undefined ? 40 : margin;
            if (x < -m || x > W + m || y < -m || y > H + m) return null;
            return [x, y];
        }
        function unproject(x, y) {
            const dx = (x - W / 2) / ppr, dy = (H / 2 - y) / ppr, r = Math.hypot(dx, dy), t = P.inv(r);
            if (!(t <= P.max)) return null;
            const k = r > 1e-12 ? Math.sin(t) / r : 0;
            return apply3(transpose3(camM), [dx * k, dy * k, -Math.cos(t)]);
        }
        const refrOn = () => cfg.refraction && state.layers.atmosphere;
        const altOf = v => Math.asin(Math.max(-1, Math.min(1, v[1]))) / DEG;
        const azOf = v => A.norm360(Math.atan2(v[0], -v[2]) / DEG);
        function lift(h) {
            if (!refrOn()) return h;
            const a = altOf(h), b = Math.min(90, a + C.refraction(a)) * DEG, c = Math.hypot(h[0], h[2]) || 1e-9;
            return [h[0] / c * Math.cos(b), Math.sin(b), h[2] / c * Math.cos(b)];
        }
        // J2000 -> posizione apparente sull'orizzonte (aberrazione e rifrazione comprese)
        function appHor(M, ab, v) {
            const w = [v[0] + ab[0], v[1] + ab[1], v[2] + ab[2]], l = Math.hypot(...w);
            return lift(apply3(M, [w[0] / l, w[1] / l, w[2] / l]));
        }
        const toHor = v => appHor(HP, AB, v);
        // posizione apparente -> J2000
        function fromHor(h) {
            const a = altOf(h), b = (refrOn() ? C.unrefract(a) : a) * DEG, c = Math.hypot(h[0], h[2]) || 1e-9;
            const v = apply3(HPt, [h[0] / c * Math.cos(b), Math.sin(b), h[2] / c * Math.cos(b)]).map((x, i) => x - AB[i]), l = Math.hypot(...v);
            return v.map(x => x / l);
        }
        const pxPerRad = () => ppr;

        function labelCollides(boxes, b) {
            for (const o of boxes) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return true;
            boxes.push(b);
            return false;
        }
        function text(x, y, s, color, font, align, boxes) {
            octx.font = font;
            const w = octx.measureText(s).width, h = 12;
            let x0 = align === 'center' ? x - w / 2 : x;
            const b = [x0 - 2, y - h, x0 + w + 2, y + 3];
            if (boxes && labelCollides(boxes, b)) return false;
            octx.fillStyle = 'rgba(2,6,23,0.75)';
            octx.fillText(s, x0 + 1, y + 1);
            octx.fillStyle = color;
            octx.fillText(s, x0, y);
            return true;
        }
        const groundOn = () => state.layers.ground;
        // coperto dal suolo (secondo il profilo del paesaggio scelto)
        const hidden = h => groundOn() && altOf(h) < C.horizonAt(horizon, azOf(h)) - 0.1;
        const starVec = i => [S.vec[i * 3], S.vec[i * 3 + 1], S.vec[i * 3 + 2]];

        function starName(i) {
            const e = S.names[i];
            if (!e) return '';
            return e.it || e.n || '';
        }
        function starDesignation(i) {
            const e = S.names[i] || {};
            const c = CONS[S.con[i]];
            if (e.b && c) return `${e.b} ${c.gen}`;
            if (e.f && c) return `${e.f} ${c.gen}`;
            if (S.hip[i]) return `HIP ${S.hip[i]}`;
            if (S.hd[i]) return `HD ${S.hd[i]}`;
            return `Stella n. ${i}`;
        }

        let limitMag = 6.5, skyLimit = 6.5, dayK = 0;   // skyLimit: senza il limite scelto a mano (vale per i pianeti)
        // il «Limite di magnitudine» vale per stelle, oggetti profondi, comete e asteroidi; senza magnitudine nota l'oggetto si nasconde
        const within = m => !cfg.magMax || (m !== null && m <= cfg.magMax);
        function drawOverlay() {
            octx.setTransform(dpr, 0, 0, dpr, 0, 0);
            octx.clearRect(0, 0, W, H);
            octx.textBaseline = 'alphabetic';
            const boxes = [];
            const ppr = pxPerRad();
            const fovShort = shortFov();

            drawCultureNames(boxes);
            if (extra.cultures) drawAsterismNames(boxes, fovShort);

            // Sole, Luna, pianeti
            const F12 = '600 12px system-ui, sans-serif';
            if (state.layers.sunMoon && sun) {
                const p = projectHor(sun.hor, 60);
                if (p && !hidden(sun.hor)) {
                    const true_ = R_KM.sun / AU / sun.dist * ppr, r = Math.max(7, true_);
                    const g = octx.createRadialGradient(p[0], p[1], r * 0.6, p[0], p[1], r * 3.2);
                    g.addColorStop(0, `rgba(253,224,71,${0.95 * (1 - eclipsed * 0.8)})`); g.addColorStop(1, 'rgba(253,186,116,0)');
                    octx.fillStyle = g; octx.beginPath(); octx.arc(p[0], p[1], r * 3.2, 0, 2 * Math.PI); octx.fill();
                    octx.fillStyle = '#fffbe6'; octx.beginPath(); octx.arc(p[0], p[1], r * 0.98, 0, 2 * Math.PI); octx.fill();
                    text(p[0] + r + 6, p[1] + 4, eclipsed > 0.005 ? `Sole · eclissi ${Math.round(eclipsed * 100)}%` : 'Sole', '#fde68a', F12, 'left', boxes);
                }
            }
            if (state.layers.planets) {
                if (cfg.minor && dayK < 0.85) drawMinor(boxes, fovShort);
                planetPos.forEach(pl => {
                    const p = projectHor(pl.hor, 60);
                    if (!p || hidden(pl.hor) || pl.mag > skyLimit + 1.5) return;
                    const r = drawPlanet(pl, p);
                    text(p[0] + r + 5, p[1] + 4, pl.it, '#fdba74', F12, 'left', boxes);
                });
                if (fovShort < 4) jupMoons.forEach(m => {
                    const p = projectHor(m.hor, 20);
                    if (!p || hidden(m.hor) || m.hidden || dayK > 0.6) return;
                    octx.fillStyle = '#fef9c3'; octx.beginPath(); octx.arc(p[0], p[1], 1.8, 0, 2 * Math.PI); octx.fill();
                    if (fovShort < 1.2) text(p[0] + 5, p[1] + 3, m.it, '#fde68a', '500 10px system-ui, sans-serif', 'left', boxes);
                });
            }
            if (state.layers.sunMoon && moon) {
                const p = projectHor(moon.hor, 80);
                if (p && !hidden(moon.hor)) {
                    const r = Math.max(6, R_KM.moon / moon.dist * ppr);
                    drawMoon(p, r);
                    if (eclipsed < 0.005) text(p[0] + r + 6, p[1] + 4, shadow && shadow.umbra > 0 ? `Luna · eclissi ${Math.round(shadow.umbra * 100)}%` : `Luna ${Math.round(moonIllum.fraction * 100)}%`, '#e5e7eb', F12, 'left', boxes);
                }
            }
            if (cfg.sats) drawSats(boxes, fovShort);
            if (cfg.radiants) drawRadiants(boxes);

            // Oggetti del cielo profondo: Messier e, ingrandendo, NGC e IC
            if (state.layers.messier && dayK < 0.6) {
                data.messier.forEach(m => {
                    if ((m.mag !== null && m.mag > limitMag + 1.2) || !within(m.mag)) return;
                    const h = toHor(m.vec), p = projectHor(h, 20);
                    if (!p || hidden(h)) return;
                    drawDeepSymbol(p, m.type);
                    if (fovShort < 90 || (m.mag !== null && m.mag < 5)) {
                        const lbl = fovShort < 25 && m.it ? `${m.id} ${m.it}` : m.id;
                        text(p[0] + 8, p[1] + 4, lbl, '#f9a8d4', '500 11px system-ui, sans-serif', 'left', boxes);
                    }
                });
                if (cfg.dso && extra.dso) drawDso(boxes, fovShort);
            }

            // Nomi delle stelle (le più luminose prima: l'array è ordinato per magnitudine)
            if (state.layers.stars && state.layers.starNames && dayK < 0.85) {
                const nameLimit = Math.min(limitMag - 0.8, 1.8 + 2.6 * Math.log10(70 / Math.max(1, fovShort)) + (cfg.labels - 1) * 1.6);
                let count = 0;
                for (let i = 0; i < S.n && count < 70 * cfg.labels; i++) {
                    if (S.mag[i] > nameLimit) break;
                    const e = S.names[i];
                    if (!e) continue;
                    const zoomed = fovShort < 20;
                    const label = e.it || e.n || (zoomed ? (e.b || e.f ? `${e.b || e.f}` : '') : '');
                    if (!label) continue;
                    const h = toHor(starVec(i)), p = projectHor(h, 0);
                    if (!p || hidden(h) || S.mag[i] + ext(altOf(h)) > limitMag) continue;
                    if (text(p[0] + 6, p[1] - 4, label, 'rgba(226,232,240,0.92)', '500 11px system-ui, sans-serif', 'left', boxes)) count++;
                }
            }

            // Punti cardinali sull'orizzonte
            [['N', 0, '#f87171'], ['NE', 45], ['E', 90], ['SE', 135], ['S', 180], ['SO', 225], ['O', 270], ['NO', 315]].forEach(([s, az, c]) => {
                const p = projectHor(A.horToVec(groundOn() ? Math.max(0.6, C.horizonAt(horizon, az) - 2.5) : 0.6, az), 10);
                if (p) text(p[0], p[1], s, c || (s.length === 1 ? '#e2e8f0' : '#94a3b8'), `700 ${s.length === 1 ? 15 : 12}px system-ui, sans-serif`, 'center', null);
            });

            const I = root.SkyInfo, b = I && I.bino();
            if (b) {
                const r = ppr * P.r(b.fov / 2 * DEG);
                octx.strokeStyle = 'rgba(248,113,113,0.85)'; octx.lineWidth = 1.2;
                octx.beginPath(); octx.arc(W / 2, H / 2, r, 0, 2 * Math.PI); octx.stroke();
                octx.fillStyle = 'rgba(248,113,113,0.95)'; octx.font = '600 11px system-ui, sans-serif'; octx.textAlign = 'center';
                octx.fillText(`${b.name} · ${String(b.fov).replace('.', ',')}°`, W / 2, Math.min(H - 6, H / 2 + r + 14));
                octx.textAlign = 'left';
            }
            if (cfg.points) drawPoints(boxes);
            if (state.track && state.selected) drawTrack();
            if (state.selected && state.selected.type === 'con') drawFigure(CONS[state.selected.i].lines);
            if (state.measure) drawMeasure();
            if (state.guide && state.selected) drawGuide();

            // Selezione
            if (state.selected) {
                const info = selectedPosition();
                if (info) {
                    const p = projectHor(info.hor, 30);
                    if (p) {
                        octx.strokeStyle = '#fbbf24'; octx.lineWidth = 1.6;
                        if (hidden(info.hor)) octx.setLineDash([3, 3]);
                        const r = Math.max(11, discRadius(state.selected) + 6);
                        octx.beginPath();
                        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
                            octx.moveTo(p[0] + sx * r, p[1] + sy * (r - 5)); octx.lineTo(p[0] + sx * r, p[1] + sy * r); octx.lineTo(p[0] + sx * (r - 5), p[1] + sy * r);
                        });
                        octx.stroke(); octx.setLineDash([]);
                    }
                }
            }
        }

        // freccia dal centro verso l'oggetto scelto, con le indicazioni per arrivarci
        function drawGuide() {
            const info = selectedPosition();
            if (!info) return;
            const turn = ((info.az - state.az + 540) % 360) - 180, lift = info.alt - state.alt;
            const side = Math.abs(turn) * Math.cos(info.alt * DEG);
            const found = Math.hypot(side, lift) < Math.max(3, state.fov / 10);
            const a = Math.atan2(turn * Math.cos(info.alt * DEG), lift);
            octx.save();
            octx.translate(W / 2, H / 2);
            if (!found) {
                octx.rotate(a);
                octx.fillStyle = '#fbbf24';
                octx.beginPath(); octx.moveTo(0, -74); octx.lineTo(14, -48); octx.lineTo(5, -48); octx.lineTo(5, -26); octx.lineTo(-5, -26); octx.lineTo(-5, -48); octx.lineTo(-14, -48); octx.closePath(); octx.fill();
                octx.rotate(-a);
            }
            const parts = [];
            if (side >= 2) parts.push(`${turn > 0 ? 'destra' : 'sinistra'} ${Math.round(Math.abs(turn))}°`);
            if (Math.abs(lift) >= 2) parts.push(`${lift > 0 ? 'su' : 'giù'} ${Math.round(Math.abs(lift))}°`);
            const msg = found ? '🎯 Eccolo' : parts.join(' · ');
            octx.font = '700 13px system-ui, sans-serif'; octx.textAlign = 'center';
            const w = octx.measureText(msg).width + 16;
            octx.fillStyle = 'rgba(2,6,23,0.75)'; octx.fillRect(-w / 2, 84, w, 22);
            octx.fillStyle = '#fbbf24'; octx.fillText(msg, 0, 99);
            octx.restore();
        }

        const ext = alt => (cfg.extinction && state.layers.atmosphere ? C.extinction(alt) : 0);
        // angolo sullo schermo verso un'altra direzione del cielo (h2) partendo da h, disegnato in p
        function angleTo(p, h, h2) {
            const d = h2[0] * h[0] + h2[1] * h[1] + h2[2] * h[2], tv = [h2[0] - d * h[0], h2[1] - d * h[1], h2[2] - d * h[2]], l = Math.hypot(...tv) || 1;
            const a = apply3(camM, h), b = apply3(camM, h.map((x, i) => x + tv[i] / l * 1e-4)), pa = planePoint(a), pb = planePoint(b);
            return Math.atan2(pb[1] - pa[1], pb[0] - pa[0]);
        }
        function planePoint(c) { const s = Math.hypot(c[0], c[1]) || 1e-12, r = P.r(Math.min(P.max, Math.atan2(s, -c[2]))) / s; return [c[0] * r, -c[1] * r]; }
        const northAngle = (p, vecJ, h) => angleTo(p, h, toHor(vecToN(vecJ)));
        const vecToN = v => { const l = Math.hypot(v[0], v[1], v[2] + 1e-3); return [v[0] / l, v[1] / l, (v[2] + 1e-3) / l]; };
        /** Raggio in pixel del disco vero di un corpo (0 se non ne ha) */
        function discRadius(ref) {
            if (ref.type === 'sun') return R_KM.sun / AU / sun.dist * ppr;
            if (ref.type === 'moon') return R_KM.moon / moon.dist * ppr;
            if (ref.type === 'planet') { const pl = planetPos.find(x => x.id === ref.id); return R_KM[ref.id] / AU / pl.dist * ppr; }
            return 0;
        }
        // parte in ombra di un disco: k = frazione illuminata, il Sole sta verso +x
        function darkSide(r, k) {
            octx.beginPath();
            octx.arc(0, 0, r, Math.PI / 2, -Math.PI / 2, false);
            octx.ellipse(0, 0, Math.abs(1 - 2 * k) * r, r, 0, -Math.PI / 2, Math.PI / 2, k > 0.5);
            octx.closePath();
        }
        function drawPlanet(pl, p) {
            const real = R_KM[pl.id] / AU / pl.dist * ppr, col = PLANET_COLORS[pl.id] || '#fff';
            const dot = Math.max(2.5, Math.min(6, 4.2 - pl.mag * 0.55));
            if (real < 3.5) {
                octx.fillStyle = col; octx.beginPath(); octx.arc(p[0], p[1], dot, 0, 2 * Math.PI); octx.fill();
                if (pl.id === 'sat') { octx.strokeStyle = col; octx.lineWidth = 1.2; octx.beginPath(); octx.ellipse(p[0], p[1], dot * 2.1, dot * 0.75, -0.35, 0, 2 * Math.PI); octx.stroke(); }
                return dot;
            }
            // ingrandito: disco vero, con fase, bande di Giove e anelli di Saturno orientati secondo l'asse
            const ax = AE.RotationAxis(C.BODY[pl.id], new Date(state.t)).north;
            const pole = angleTo(p, pl.hor, toHor([pl.vec[0] + ax.x * 1e-3, pl.vec[1] + ax.y * 1e-3, pl.vec[2] + ax.z * 1e-3].map((x, i, v) => x / Math.hypot(...v))));
            octx.save(); octx.translate(p[0], p[1]); octx.rotate(pole + Math.PI / 2);
            const tilt = (pl.ring || 0) * DEG, sinB = Math.abs(Math.sin(tilt));
            const ring = front => [[1.24, 1.95, 0.85], [2.03, 2.27, 0.55]].forEach(([a, b, o]) => {
                const mid = (a + b) / 2 * real;
                octx.strokeStyle = `rgba(233,206,150,${o})`; octx.lineWidth = (b - a) * real * Math.max(0.25, sinB);
                octx.beginPath(); octx.ellipse(0, 0, mid, mid * sinB, 0, front ? 0 : Math.PI, front ? Math.PI : 2 * Math.PI); octx.stroke();
            });
            if (pl.id === 'sat') ring(tilt < 0);
            octx.fillStyle = col; octx.beginPath(); octx.arc(0, 0, real, 0, 2 * Math.PI); octx.fill();
            if (pl.id === 'jup' || pl.id === 'sat') {
                octx.save(); octx.beginPath(); octx.arc(0, 0, real, 0, 2 * Math.PI); octx.clip();
                octx.fillStyle = pl.id === 'jup' ? 'rgba(146,84,40,0.5)' : 'rgba(150,110,60,0.25)';
                [[-0.42, 0.17], [0.16, 0.16], [-0.72, 0.07], [0.55, 0.07]].forEach(([y, h]) => octx.fillRect(-real, y * real, 2 * real, h * real));
                octx.restore();
            }
            if (pl.id === 'sat') ring(tilt >= 0);
            octx.restore();
            if (pl.phase < 0.985) { octx.save(); octx.translate(p[0], p[1]); octx.rotate(angleTo(p, pl.hor, sun.hor)); octx.fillStyle = 'rgba(3,6,16,0.93)'; darkSide(real + 0.6, pl.phase); octx.fill(); octx.restore(); }
            return pl.id === 'sat' ? real * 2.3 : real;
        }
        function drawMoon(p, r) {
            const k = moonIllum.fraction, big = r > 16;
            octx.save();
            octx.beginPath(); octx.arc(p[0], p[1], r, 0, 2 * Math.PI); octx.clip();
            octx.fillStyle = '#e8eaed'; octx.fillRect(p[0] - r, p[1] - r, 2 * r, 2 * r);
            if (big) drawMaria();
            octx.restore();
            octx.save(); octx.translate(p[0], p[1]); octx.rotate(angleTo(p, moon.hor, sun.hor));
            darkSide(r + 0.7, k);
            octx.globalCompositeOperation = 'destination-out'; octx.fill();   // di giorno la parte in ombra ha il colore del cielo
            octx.globalCompositeOperation = 'source-over';
            octx.fillStyle = eclipsed > 0 ? `rgba(20,30,55,${0.55 + 0.4 * eclipsed})` : `rgba(15,19,31,${0.92 * (1 - dayK)})`; octx.fill();
            octx.restore();
            if (shadow && shadow.pen > 0) {                                  // ombra e penombra della Terra
                const c = projectHor(shadow.hor, 1e5);
                if (c) {
                    octx.save(); octx.beginPath(); octx.arc(p[0], p[1], r, 0, 2 * Math.PI); octx.clip();
                    const s = r / (R_KM.moon / moon.dist * ppr), cx = p[0] + (c[0] - p[0]) * s, cy = p[1] + (c[1] - p[1]) * s;
                    octx.fillStyle = 'rgba(20,14,10,0.28)'; octx.beginPath(); octx.arc(cx, cy, shadow.rP * ppr * s, 0, 2 * Math.PI); octx.fill();
                    octx.fillStyle = shadow.umbra > 0.98 ? 'rgba(96,24,8,0.72)' : 'rgba(40,12,8,0.85)'; octx.beginPath(); octx.arc(cx, cy, shadow.rU * ppr * s, 0, 2 * Math.PI); octx.fill();
                    octx.restore();
                }
            }
        }
        // mari lunari alla posizione vera (asse e rotazione della Luna: la librazione è inclusa)
        function drawMaria() {
            const ax = AE.RotationAxis('Moon', new Date(state.t)), z = [ax.north.x, ax.north.y, ax.north.z], ra = ax.ra * 15 * DEG, W0 = ax.spin * DEG;
            const n = [-Math.sin(ra), Math.cos(ra), 0], q = [z[1] * n[2] - z[2] * n[1], z[2] * n[0] - z[0] * n[2], z[0] * n[1] - z[1] * n[0]];
            const x = n.map((c, i) => c * Math.cos(W0) + q[i] * Math.sin(W0)), y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
            const D = moon.dist / R_KM.moon;
            octx.fillStyle = 'rgba(92,102,122,0.42)';
            C.MARIA.forEach(([lon, lat, a, b]) => {
                octx.beginPath();
                let started = false;
                for (let k = 0; k <= 24; k++) {
                    const t = k / 12 * Math.PI, f = (lat + b * Math.sin(t)) * DEG, l = (lon + a * Math.cos(t) / Math.max(0.3, Math.cos(f))) * DEG;
                    const s = x.map((c, i) => c * Math.cos(f) * Math.cos(l) + y[i] * Math.cos(f) * Math.sin(l) + z[i] * Math.sin(f));
                    if (s[0] * moon.vec[0] + s[1] * moon.vec[1] + s[2] * moon.vec[2] > 0) continue;       // sulla faccia nascosta
                    const w = moon.vec.map((c, i) => c * D + s[i]), L = Math.hypot(...w), pt = projectHor(toHor(w.map(c => c / L)), 1e5);
                    if (!pt) continue;
                    if (started) octx.lineTo(pt[0], pt[1]); else { octx.moveTo(pt[0], pt[1]); started = true; }
                }
                octx.fill();
            });
        }
        function drawMinor(boxes, fov) {
            minorPos.forEach(m => {
                const chosen = state.selected && state.selected.type === m.type && state.selected.id === m.id;
                if (!chosen && (m.mag > limitMag + (m.type === 'com' ? 2 : 0.4) || !within(m.mag) || m.old)) return;
                const p = projectHor(m.hor, 20);
                if (!p || hidden(m.hor)) return;
                if (m.type === 'com') {
                    const a = angleTo(p, m.hor, sun.hor) + Math.PI, L = Math.max(14, Math.min(70, 40 - m.mag * 4));      // la coda punta lontano dal Sole
                    const g = octx.createLinearGradient(p[0], p[1], p[0] + Math.cos(a) * L, p[1] + Math.sin(a) * L);
                    g.addColorStop(0, 'rgba(165,243,252,0.85)'); g.addColorStop(1, 'rgba(165,243,252,0)');
                    octx.strokeStyle = g; octx.lineWidth = 3.5; octx.beginPath(); octx.moveTo(p[0], p[1]); octx.lineTo(p[0] + Math.cos(a) * L, p[1] + Math.sin(a) * L); octx.stroke();
                    octx.fillStyle = '#a5f3fc'; octx.beginPath(); octx.arc(p[0], p[1], 3.2, 0, 2 * Math.PI); octx.fill();
                } else { octx.fillStyle = '#d6d3d1'; octx.beginPath(); octx.arc(p[0], p[1], 2.2, 0, 2 * Math.PI); octx.fill(); }
                if (fov < 90 || chosen) text(p[0] + 7, p[1] + 4, m.short, m.type === 'com' ? '#a5f3fc' : '#d6d3d1', '500 11px system-ui, sans-serif', 'left', boxes);
            });
        }
        function drawSats(boxes, fov) {
            satPos.forEach(m => {
                const chosen = state.selected && state.selected.type === 'sat' && state.selected.id === m.id;
                if (!chosen && !m.lit) return;
                const p = projectHor(m.hor, 10);
                if (!p || hidden(m.hor)) return;
                octx.fillStyle = m.lit ? '#bbf7d0' : '#64748b';
                octx.beginPath(); octx.moveTo(p[0], p[1] - 4); octx.lineTo(p[0] + 4, p[1]); octx.lineTo(p[0], p[1] + 4); octx.lineTo(p[0] - 4, p[1]); octx.fill();
                if (fov < 60 || chosen || /^ISS/.test(m.name)) text(p[0] + 7, p[1] + 4, m.name, '#86efac', '500 10.5px system-ui, sans-serif', 'left', boxes);
            });
        }
        function drawRadiants(boxes) {
            const list = root.SkyTonight ? root.SkyTonight.SHOWERS : [], y = new Date(state.t).getFullYear();
            list.forEach(([name, mo, d, , ra, dec]) => {
                const days = Math.min(...[y - 1, y, y + 1].map(k => Math.abs(new Date(k, mo - 1, d).getTime() - state.t))) / DAY;
                if (days > 10) return;
                const h = toHor(eqVec(ra, dec)), p = projectHor(h, 10);
                if (!p || hidden(h)) return;
                octx.strokeStyle = '#fca5a5'; octx.lineWidth = 1.3; octx.beginPath();
                for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; octx.moveTo(p[0] + Math.cos(a) * 4, p[1] + Math.sin(a) * 4); octx.lineTo(p[0] + Math.cos(a) * 10, p[1] + Math.sin(a) * 10); }
                octx.stroke();
                text(p[0] + 13, p[1] + 4, name, '#fca5a5', '600 11px system-ui, sans-serif', 'left', boxes);
            });
        }
        function drawPoints(boxes) {
            [['Zenit', [0, 1, 0]], ['Polo nord celeste', toHor(fromDate([0, 0, 1]))], ['Polo sud celeste', toHor(fromDate([0, 0, -1]))], ['Polo galattico', toHor(eqVec(192.859, 27.128))], ['Centro galattico', toHor(eqVec(266.405, -28.936))]].forEach(([n, h]) => {
                const p = projectHor(h, 10);
                if (!p || hidden(h)) return;
                octx.strokeStyle = '#e2e8f0'; octx.lineWidth = 1; octx.beginPath(); octx.moveTo(p[0] - 5, p[1]); octx.lineTo(p[0] + 5, p[1]); octx.moveTo(p[0], p[1] - 5); octx.lineTo(p[0], p[1] + 5); octx.stroke();
                text(p[0] + 8, p[1] + 4, n, '#cbd5e1', '500 10.5px system-ui, sans-serif', 'left', boxes);
            });
        }
        const fromDate = v => apply3(HPt, apply3(HD, v));
        // spezzata di punti J2000 [AR, Dec]
        function polyline(vecs, color, width) {
            octx.strokeStyle = color; octx.lineWidth = width; octx.beginPath();
            let on = false;
            vecs.forEach(v => { const p = v && projectHor(toHor(v), 4000); if (!p) { on = false; return; } if (on) octx.lineTo(p[0], p[1]); else { octx.moveTo(p[0], p[1]); on = true; } });
            octx.stroke();
        }
        function drawFigure(lines) { lines.forEach(l => polyline(l.map(([ra, dec]) => eqVec(ra, dec)), 'rgba(251,191,36,0.9)', 2)); }
        // traccia nel cielo: 60 giorni per i corpi del Sistema solare, il passaggio in corso per i satelliti
        let trackMemo = { key: '', pts: [] };
        function drawTrack() {
            const s = state.selected, sat = s.type === 'sat';
            if (!['planet', 'moon', 'sun', 'ast', 'com', 'sat'].includes(s.type)) return;
            const step = sat ? 20000 : s.type === 'moon' ? 3 * HOUR : DAY, n = sat ? 45 : s.type === 'moon' ? 112 : 60, base = sat ? Math.round(state.t / 60000) * 60000 - 5 * MIN : day.start;
            const key = `${JSON.stringify(s)}|${base}`;
            if (trackMemo.key !== key) { const pts = []; for (let i = 0; i <= n; i++) { const t = base + i * step; pts.push([t, sat ? satHor(s.id, t) : vecAt(s, t)]); } trackMemo = { key, pts }; }
            octx.strokeStyle = 'rgba(251,191,36,0.75)'; octx.lineWidth = 1.5; octx.beginPath();
            let on = false;
            const marks = [];
            trackMemo.pts.forEach(([t, v], i) => {
                const h = v && (sat ? v : toHor(v)), p = h && projectHor(h, 4000);
                if (!p) { on = false; return; }
                if (on) octx.lineTo(p[0], p[1]); else { octx.moveTo(p[0], p[1]); on = true; }
                if (sat ? new Date(t).getSeconds() < 20 : s.type === 'moon' ? i % 8 === 0 : i % 10 === 0) marks.push([p, t]);
            });
            octx.stroke();
            marks.forEach(([p, t]) => {
                octx.fillStyle = '#fbbf24'; octx.beginPath(); octx.arc(p[0], p[1], 2.4, 0, 2 * Math.PI); octx.fill();
                text(p[0] + 5, p[1] - 4, sat ? A.hhmm(t) : new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }), '#fde68a', '500 10px system-ui, sans-serif', 'left', null);
            });
        }
        function drawMeasure() {
            const m = state.measure, pts = [m.a, m.b].filter(Boolean);
            pts.forEach(q => { const p = projectHor(toHor(q.vec), 20); if (!p) return; octx.strokeStyle = '#22d3ee'; octx.lineWidth = 2; octx.beginPath(); octx.arc(p[0], p[1], 7, 0, 2 * Math.PI); octx.stroke(); });
            if (!m.b) return;
            const va = V(m.a.vec), vb = V(m.b.vec), arc = arcVec(va, vb);
            polyline(arc.map(v => [v.x, v.y, v.z]), '#22d3ee', 2);
            const mid = va.clone().add(vb).normalize(), p = projectHor(toHor([mid.x, mid.y, mid.z]), 0);
            if (p) text(p[0], p[1] - 8, sepText(measureNow().sep), '#67e8f9', '700 13px system-ui, sans-serif', 'center', null);
        }
        const sepText = d => (d >= 1 ? `${d.toFixed(d < 10 ? 2 : 1).replace('.', ',')}°` : d * 60 >= 1 ? `${(d * 60).toFixed(1).replace('.', ',')}′` : `${(d * 3600).toFixed(0)}″`);
        const measureNow = () => C.measure(vecToEq(state.measure.a.vec), vecToEq(state.measure.b.vec));

        // ---------- Cielo profondo ----------
        const GAL = { e: 1, s: 1, i: 1, gg: 1 }, FAINT_TYPES = { st: 1, ds: 1, x: 1 };
        function drawDso(boxes, fov) {
            const D = extra.dso, lim = Math.min(15.5, limitMag + (fov < 10 ? 2.5 : fov < 30 ? 1.2 : fov < 60 ? 0.2 : -0.9)), max = 160 * cfg.labels;
            let count = 0;
            const c = fromHor(A.horToVec(state.alt, state.az)), cos = Math.cos(Math.min(3.1, state.fov * DEG * Math.max(W, H) / Math.min(W, H) * 0.75));
            for (let i = 0; i < D.n && count < max; i++) {
                const mag = D.mag[i];
                if (mag > lim && !(mag === 99 && fov < 3)) { if (mag < 99 && fov >= 3) break; if (mag < 99) continue; }
                if (!within(mag)) continue;
                const x = D.vec[i * 3], y = D.vec[i * 3 + 1], z = D.vec[i * 3 + 2];
                if (x * c[0] + y * c[1] + z * c[2] < cos) continue;
                const r = D.rows[i];
                if (FAINT_TYPES[r[1]] && fov > 4) continue;
                const h = toHor([x, y, z]), p = projectHor(h, 10);
                if (!p || hidden(h)) continue;
                count++;
                const px = r[5] / 60 * DEG * ppr / 2;
                if (px > 8 && r[5]) {                                        // abbastanza grande: contorno alle dimensioni reali
                    octx.save(); octx.translate(p[0], p[1]);
                    octx.rotate(northAngle(p, [x, y, z], h) - (r[7] >= 0 ? r[7] * DEG : 0));
                    octx.strokeStyle = GAL[r[1]] ? '#f87171' : r[1] === 'oc' || r[1] === 'gc' ? '#fde047' : '#4ade80'; octx.lineWidth = 1.1; octx.globalAlpha = 0.8;
                    if (r[1] === 'oc') octx.setLineDash([3, 3]);
                    octx.beginPath(); octx.ellipse(0, 0, px, Math.max(2, (r[6] || r[5]) / 60 * DEG * ppr / 2), 0, 0, 2 * Math.PI); octx.stroke(); octx.restore();
                } else drawDeepSymbol(p, r[1]);
                if (fov < 40 || mag < 5) text(p[0] + 8, p[1] + 4, r[8] && fov < 40 ? `${r[0]} ${r[8]}` : r[0], '#fbcfe8', '500 10.5px system-ui, sans-serif', 'left', boxes);
            }
        }
        function drawDeepSymbol(p, type) {
            octx.save();
            octx.translate(p[0], p[1]);
            octx.lineWidth = 1.3;
            if (GAL[type]) {
                octx.strokeStyle = '#f87171'; octx.beginPath(); octx.ellipse(0, 0, 6.5, 3.2, -0.5, 0, 2 * Math.PI); octx.stroke();
            } else if (type === 'gc') {
                octx.strokeStyle = '#fde047'; octx.beginPath(); octx.arc(0, 0, 5, 0, 2 * Math.PI); octx.moveTo(-5, 0); octx.lineTo(5, 0); octx.moveTo(0, -5); octx.lineTo(0, 5); octx.stroke();
            } else if (type === 'oc' || type === 'pos') {
                octx.strokeStyle = '#fde047'; octx.setLineDash([2, 2]); octx.beginPath(); octx.arc(0, 0, 5.5, 0, 2 * Math.PI); octx.stroke();
            } else if (type === 'pn') {
                octx.strokeStyle = '#4ade80'; octx.beginPath(); octx.arc(0, 0, 4, 0, 2 * Math.PI); octx.moveTo(-7, 0); octx.lineTo(-4, 0); octx.moveTo(4, 0); octx.lineTo(7, 0); octx.moveTo(0, -7); octx.lineTo(0, -4); octx.moveTo(0, 4); octx.lineTo(0, 7); octx.stroke();
            } else if (FAINT_TYPES[type]) {
                octx.strokeStyle = '#94a3b8'; octx.beginPath(); octx.moveTo(-4, 0); octx.lineTo(4, 0); octx.moveTo(0, -4); octx.lineTo(0, 4); octx.stroke();
            } else {
                octx.strokeStyle = '#4ade80'; octx.strokeRect(-5, -5, 10, 10);
            }
            octx.restore();
        }

        // ---------- Costellazioni: culture del cielo, asterismi, disegni ----------
        const cultureNow = () => (cfg.culture !== 'iau' && extra.cultures ? extra.cultures.list.find(c => c.id === cfg.culture) : null);
        const hipVec = h => { const i = hipIndex.get(h); if (i !== undefined) return starVec(i); const e = extra.cultures && extra.cultures.extra[h]; return e ? eqVec(e[0], e[1]) : null; };
        const CON_BY_ID = {}; CONS.forEach((c, i) => { if (!(c.id in CON_BY_ID)) CON_BY_ID[c.id] = i; });
        function mean(vs) { const m = vs.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]), l = Math.hypot(...m) || 1; return m.map(x => x / l); }
        function figureSegments(figs) {
            const segs = [];
            figs.forEach(lines => lines.forEach(l => { const vs = l.map(hipVec); for (let i = 1; i < vs.length; i++) if (vs[i - 1] && vs[i]) { const arc = arcVec(V(vs[i - 1]), V(vs[i])); for (let k = 1; k < arc.length; k++) segs.push(arc[k - 1], arc[k]); } }));
            return segs;
        }
        function rebuildFigures() {
            const cu = cultureNow(), mesh = groups.conLines.children[0];
            mesh.geometry.dispose();
            if (cu) {
                mesh.geometry = new THREE.BufferGeometry().setFromPoints(figureSegments(cu.cons.map(c => c[2])));
                cu.cons.forEach(c => { if (!c.vec) c.vec = mean(c[2].flat().map(hipVec).filter(Boolean)); });
            } else {
                const segs = [];
                CONS.forEach(c => c.lines.forEach(pl => { for (let i = 1; i < pl.length; i++) { const arc = arcPoints(pl[i - 1], pl[i]); for (let k = 1; k < arc.length; k++) segs.push(arc[k - 1], arc[k]); } }));
                mesh.geometry = new THREE.BufferGeometry().setFromPoints(segs);
            }
            if (extra.cultures && !groups.asterisms) {
                addLines('asterisms', figureSegments(extra.cultures.asterisms.map(a => a[1])), lineMats.asterisms);
                extra.cultures.asterisms.forEach(a => { a.vec = mean(a[1].flat().map(hipVec).filter(Boolean)); });
            }
        }
        function drawCultureNames(boxes) {
            if (!state.layers.conNames || dayK >= 0.85) return;
            const cu = cultureNow(), fov = shortFov(), F = 'italic 600 10.5px system-ui, sans-serif', col = 'rgba(125,211,252,0.78)';
            const put = (v, name) => { const h = toHor(v), p = projectHor(h, 0); if (p && !hidden(h)) text(p[0], p[1], name, col, F, 'center', boxes); };
            if (cu && cu.id !== 'western') cu.cons.forEach(c => { if (fov < 100 || c[2].flat().length > 5) put(c.vec, c[1] && fov < 45 ? `${c[0]} (${c[1]})` : c[0]); });
            else CONS.forEach(c => { if (fov <= 100 || c.rank <= 2) put(c.vec, c.it.toUpperCase()); });
        }
        function drawAsterismNames(boxes, fov) {
            if (!cfg.asterisms || dayK >= 0.85) return;
            extra.cultures.asterisms.forEach(a => { const h = toHor(a.vec), p = projectHor(h, 0); if (p && !hidden(h) && (fov < 60 || a[1].flat().length > 5)) text(p[0], p[1] + 14, a[0], 'rgba(240,171,252,0.9)', '600 10.5px system-ui, sans-serif', 'center', boxes); });
        }
        // disegni delle figure: ogni immagine è ancorata a tre stelle; si caricano solo quelle inquadrate
        const artMeshes = {};
        const artCulture = () => cfg.culture === 'iau' || /^western/.test(cfg.culture);
        function updateArt() {
            const g = layerGroup('art');
            g.visible = state.layers.art && !!extra.cultures && dayK < 0.85 && artCulture();
            if (!g.visible) return;
            const c = fromHor(A.horToVec(state.alt, state.az)), lim = Math.cos(Math.min(3.1, (state.fov * Math.max(W, H) / Math.min(W, H) / 2 + 25) * DEG));
            Object.keys(extra.cultures.art).forEach(id => {
                const con = CONS[CON_BY_ID[id]];
                if (artMeshes[id] || !con || con.vec[0] * c[0] + con.vec[1] * c[1] + con.vec[2] * c[2] < lim) return;
                const [file, size, anchors] = extra.cultures.art[id];
                artMeshes[id] = true;
                new THREE.TextureLoader().load('sky/art/' + file, tex => {
                    // matrice immagine -> cielo dalle tre stelle di riferimento
                    const Pm = new THREE.Matrix3().set(anchors[0][0], anchors[1][0], anchors[2][0], anchors[0][1], anchors[1][1], anchors[2][1], 1, 1, 1).invert();
                    const v = anchors.map(a => eqVec(a[2], a[3])), Vm = new THREE.Matrix3().set(v[0][0], v[1][0], v[2][0], v[0][1], v[1][1], v[2][1], v[0][2], v[1][2], v[2][2]);
                    const M = Vm.multiply(Pm), n = 14, pos = [], uv = [], idx = [];
                    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) { const w = new THREE.Vector3(x / n * size[0], y / n * size[1], 1).applyMatrix3(M).normalize(); pos.push(w.x, w.y, w.z); uv.push(x / n, 1 - y / n); }
                    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
                    const geo = new THREE.BufferGeometry();
                    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
                    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
                        uniforms: frameUniforms('eq', { uTex: { value: tex }, uOp: artOpacity }), transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
                        vertexShader: `varying vec2 vUv; ${VERTEX} void main(){ vUv = uv; gl_Position = sgProj(sgHor(position)); }`,
                        fragmentShader: 'uniform sampler2D uTex; uniform float uOp; varying vec2 vUv; varying float vOut; void main(){ if (vOut > 0.0) discard; vec4 c = texture2D(uTex, vUv); gl_FragColor = vec4(c.rgb * vec3(0.72, 0.86, 1.15) * c.a * uOp, 1.0); }',
                    }));
                    mesh.frustumCulled = false; mesh.renderOrder = -4;
                    g.add(mesh); requestRender();
                }, undefined, () => { artMeshes[id] = null; });
            });
        }
        const artOpacity = { value: 0.55 };

        // vettori precalcolati
        CONS.forEach(c => { c.vec = eqVec(c.ra, c.dec); c.key = normalize(c.it) + ' ' + normalize(c.la); });
        data.messier.forEach(m => { m.vec = eqVec(m.ra, m.dec); });

        // ---------- Tempo e posizioni ----------
        const bodyDate = t => new Date(t);
        // matrici all'istante t: [J2000 -> orizzonte, equatoriali della data -> orizzonte]; Astronomy Engine usa x=nord, y=ovest, z=zenit
        const horRows = r => [-r.rot[0][1], -r.rot[1][1], -r.rot[2][1], r.rot[0][2], r.rot[1][2], r.rot[2][2], -r.rot[0][0], -r.rot[1][0], -r.rot[2][0]];
        const matMemo = new Map();
        let matPlace = '';
        function matJ(t) {
            const pl = `${state.lat}|${state.lon}`;
            if (matPlace !== pl || matMemo.size > 600) { matMemo.clear(); matPlace = pl; }
            let m = matMemo.get(t);
            if (!m) { m = horRows(AE.Rotation_EQJ_HOR(AE.MakeTime(bodyDate(t)), obs)); matMemo.set(t, m); }
            return m;
        }
        const matD = t => horRows(AE.Rotation_EQD_HOR(AE.MakeTime(bodyDate(t)), obs));
        const unit = v => { const l = Math.hypot(v.x, v.y, v.z); return [v.x / l, v.y / l, v.z / l]; };
        // corpo visto da qui (parallasse compresa): direzione J2000 e distanza in UA
        function topo(id, t) { const e = AE.Equator(C.BODY[id], bodyDate(t), obs, false, false); return { vec: unit(e.vec), dist: e.dist }; }
        const earthAt = t => { const e = AE.HelioVector('Earth', bodyDate(t)); return [e.x, e.y, e.z]; };
        let illumMemo = { h: null, v: {} };
        function illum(id) {
            const h = Math.floor(state.t / HOUR);
            if (illumMemo.h !== h) illumMemo = { h, v: {} };
            return illumMemo.v[id] || (illumMemo.v[id] = AE.Illumination(C.BODY[id], bodyDate(state.t)));
        }
        const place = (o, h) => Object.assign(o, { hor: h, alt: altOf(h), az: azOf(h) });
        const angSep = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
        let minorMemo = { t: NaN, n: -1, list: [] };
        function updateMinor() {
            const n = extra.asteroids.length + extra.comets.length;
            if (!cfg.minor && !(state.selected && /^(ast|com)$/.test(state.selected.type))) { minorPos = []; return; }
            if (minorMemo.n !== n || !(Math.abs(state.t - minorMemo.t) < 10 * MIN)) {
                earthH = earthAt(state.t);
                minorMemo = { t: state.t, n, list: extra.asteroids.map(a => minorBody('ast', a)).concat(extra.comets.map(c => minorBody('com', c))) };
            }
            minorPos = minorMemo.list;
            minorPos.forEach(m => place(m, toHor(m.vec)));
        }
        function minorBody(type, el) {
            const g = C.minorGeo(type, el, state.t, earthH), name = type === 'com' ? el[0] : el[1];
            // gli elementi di una cometa valgono intorno al perielio
            return Object.assign(g, { type, id: type === 'com' ? el[0] : `${el[0]}`, name, short: type === 'com' ? (/\((.+)\)/.exec(name) || [0, name])[1] : name, el, old: type === 'com' && Math.abs(C.jd(state.t) - el[1]) > 900 });
        }
        // satelliti artificiali: posizione dalla SGP4 di satellite.js
        function satHor(id, t) {
            const s = extra.sats.find(x => x.id === id);
            const r = s && satLook(s, t);
            return r && r.alt > -5 ? r.hor : null;
        }
        function satLook(s, t) {
            const lib = root.satellite, d = new Date(t);
            try {
                const pv = lib.propagate(s.rec, d);
                if (!pv || !pv.position) return null;
                const g = lib.gstime(d), l = lib.ecfToLookAngles({ latitude: state.lat * DEG, longitude: state.lon * DEG, height: 0 }, lib.eciToEcf(pv.position, g));
                const alt = l.elevation / DEG, az = l.azimuth / DEG;
                return { alt, az, hor: A.horToVec(alt, az), km: l.rangeSat, pos: pv.position };
            } catch (e) { return null; }
        }
        function updateSats() {
            if (!extra.sats.length || !(cfg.sats || (state.selected && state.selected.type === 'sat'))) { satPos = []; return; }
            const sv = root.SkyTonight ? root.SkyTonight.sunVector(state.t) : null;
            satPos = [];
            extra.sats.forEach(s => { const r = satLook(s, state.t); if (r && r.alt > -1) satPos.push(Object.assign(r, { id: s.id, name: s.name, lit: sun.alt < -4 && (!sv || root.SkyTonight.sunlit(r.pos, sv)) })); });
        }
        function updatePositions() {
            const d = bodyDate(state.t), t = AE.MakeTime(d);
            obs = new AE.Observer(state.lat, state.lon, 0);
            HP = matJ(state.t); HPt = transpose3(HP); HD = matD(state.t);
            const bv = AE.BaryState('Earth', t);
            AB = [bv.vx, bv.vy, bv.vz].map(x => x / 173.1446326846693);
            FRAME.eq.uFrame.value.set(...HP); FRAME.eq.uAb.value.set(...AB); FRAME.date.uFrame.value.set(...HD);
            refK.value = refrOn() ? 1 : 0;
            applyProperMotion();
            const S0 = topo('sun', state.t), M0 = topo('moon', state.t);
            sun = place(S0, toHor(S0.vec));
            moon = place({ vec: M0.vec, dist: M0.dist * AU }, toHor(M0.vec));
            moonIllum = { fraction: illum('moon').phase_fraction, phase: AE.MoonPhase(d) / 360 };
            planetPos = PLANETS.filter(p => p.id !== 'ter').map(p => {
                const g = topo(p.id, state.t), I = illum(p.id);
                return place({ id: p.id, it: p.it, vec: g.vec, dist: g.dist, mag: I.mag, phase: I.phase_fraction, r: I.helio_dist, ring: I.ring_tilt || 0, elong: angSep(g.vec, sun.vec) / DEG }, toHor(g.vec));
            });
            const jup = planetPos.find(p => p.id === 'jup'), jm = AE.JupiterMoons(new Date(state.t - jup.dist * 499004.78));   // com'erano quando la luce è partita
            jupMoons = JUP_MOONS.map(([k, it, mag]) => {
                const q = jm[k], v = [jup.vec[0] * jup.dist + q.x, jup.vec[1] * jup.dist + q.y, jup.vec[2] * jup.dist + q.z], l = Math.hypot(...v), vec = v.map(x => x / l);
                return place({ id: k, it, mag, vec, dist: l, hidden: l > jup.dist && angSep(vec, jup.vec) < R_KM.jup / AU / jup.dist }, toHor(vec));
            });
            // eclissi: ombra della Terra sulla Luna, disco della Luna sul Sole
            shadow = null; eclipsed = 0;
            if (moonIllum.fraction > 0.98) {
                const sg = AE.GeoVector('Sun', d, false), mg = AE.GeoVector('Moon', d, false), o = AE.ObserverVector(d, obs, false);
                const dS = sg.Length() * AU, dM = mg.Length() * AU, su = unit(sg), pm = 6378.14 / dM, ss = R_KM.sun / dS, ps = 6378.14 / dS;
                const c = [-su[0] * dM - o.x * AU, -su[1] * dM - o.y * AU, -su[2] * dM - o.z * AU], l = Math.hypot(...c), vec = c.map(x => x / l);
                const rU = 1.02 * (0.99834 * pm + ps - ss) * dM / l, rP = 1.02 * (0.99834 * pm + ps + ss) * dM / l, rM = R_KM.moon / moon.dist, sep = angSep(vec, moon.vec);
                if (sep < rP + rM) shadow = { hor: toHor(vec), rU, rP, umbra: Math.max(0, Math.min(1, (rU + rM - sep) / (2 * rM))), pen: C.overlap(rM, rP, sep) };
            } else if (moonIllum.fraction < 0.02) eclipsed = C.overlap(R_KM.sun / AU / sun.dist, R_KM.moon / moon.dist, angSep(sun.vec, moon.vec));
            updateMinor();
            updateSats();
            const cl = opts.cloudsAt ? opts.cloudsAt(state.t) : null;
            // nubi basse e medie coprono; quelle alte solo velano
            cloudUniforms.uCover.value = cl ? Math.max(cl.low === null ? cl.total : cl.low, cl.mid || 0) / 100 : 0;
            cloudUniforms.uHigh.value = cl ? (cl.high || 0) / 100 : 0;
            skyUniforms.uSunDir.value.set(...sun.hor);
            applyBrightness();
        }
        // altezza del Sole ai fini della luce: nella totalità di un'eclissi il cielo si fa crepuscolare
        const lightAlt = () => { const k = Math.max(0, Math.min(1, (eclipsed - 0.97) / 0.03)); return sun.alt + (Math.min(sun.alt, -8) - sun.alt) * k; };
        function starCap() {
            let cap = 8.4;
            if (cfg.faint && faint.count) cap = 11.5;
            // ingrandendo si arriva a stelle più deboli, ma un cielo chiaro ne nasconde sempre una parte
            if (state.layers.atmosphere) cap -= (C.BORTLE[1][0] - C.BORTLE[cfg.bortle][0]) * 0.5 * Math.min(1, shortFov() / 6);
            return cap;
        }
        /** Perché adesso il buio del cielo (Bortle) non si nota: 'atm', 'giorno', 'crepuscolo', 'limite' o '' se ha effetto */
        function bortleBlocked() {
            const la = lightAlt();
            if (!state.layers.atmosphere) return 'atm';
            if (la > -0.5) return 'giorno';
            if (la > -10) return 'crepuscolo';
            return cfg.magMax && cfg.magMax <= C.BORTLE[cfg.bortle][0] - 0.5 ? 'limite' : '';
        }
        function applyBrightness() {
            const atm = state.layers.atmosphere, la = lightAlt();
            sky.visible = atm;
            skyUniforms.uSunAlt.value = la;
            skyUniforms.uWide.value = Math.max(0.12, Math.min(1, shortFov() / 25));
            skyUniforms.uGlow.value = [0, 0, 0.015, 0.05, 0.11, 0.2, 0.32, 0.46, 0.62, 0.8][cfg.bortle];
            dayK = atm ? Math.max(0, Math.min(1, (la + 6) / 12)) : 0;
            const nelm = atm ? C.BORTLE[cfg.bortle][0] : C.BORTLE[1][0];
            limitMag = limitingMagnitude(shortFov(), la, atm, nelm, starCap());
            // il limite scelto a mano vale sempre, anche sotto quello naturale del cielo
            skyLimit = limitMag;
            if (cfg.magMax) limitMag = Math.min(limitMag, cfg.magMax);
            starUniforms.uLimit.value = limitMag;
            starUniforms.uSize.value = cfg.starSize;
            starUniforms.uExt.value = cfg.extinction && atm ? 1 : 0;
            const fade = 1 - dayK * 0.85, op = (m, v) => { lineMats[m].uniforms.uOp.value = v; };
            const twilight = atm ? Math.max(0, Math.min(1, (-la - 4) / 12)) : 1;
            mwUniforms.uAlpha.value = twilight * (shortFov() < 8 ? shortFov() / 8 : 1) * cfg.mw * (atm ? [0, 1.5, 1.35, 1.2, 1, 0.75, 0.5, 0.28, 0.12, 0.04][cfg.bortle] : 1.4);
            op('conLines', 0.6 * fade); op('asterisms', 0.55 * fade); op('borders', 0.55 * fade);
            op('eqGrid', 0.32 * fade + 0.1); op('azGrid', 0.3 * fade + 0.1); op('ecliptic', 0.65 * fade + 0.15);
            groundUniforms.uDay.value = dayK; groundUniforms.uTw.value = atm ? Math.max(0, 1 - Math.abs(la + 3) / 9) : 0;
        }

        // date civili anche per anni lontani (new Date(50, …) sarebbe il 1950)
        function localDate(y, mo, d, h, mi, s) { const x = new Date(2000, 0, 1, h || 0, mi || 0, s || 0); x.setFullYear(y, mo, d); return x.getTime(); }
        const dayStart = (t, add) => { const d = new Date(t); return localDate(d.getFullYear(), d.getMonth(), d.getDate() + (add || 0)); };
        function ensureDay() {
            const start = dayStart(state.t), key = `${start}|${state.lat.toFixed(4)}|${state.lon.toFixed(4)}`;
            if (key === dayKey) return;
            dayKey = key;
            day = { start, end: dayStart(state.t, 1) };
            timelineCache = null;
        }

        // limiti entro cui le teorie usate restano affidabili
        const T_MIN = Date.UTC(-2999, 0, 1), T_MAX = Date.UTC(5000, 0, 1);
        // live: segue l'orologio (vale solo per gli aggiornamenti automatici)
        function setTime(t, quiet, live) {
            if (!isFinite(t)) return;
            state.t = Math.max(T_MIN, Math.min(T_MAX, Math.round(t)));
            if (!live) state.live = false;
            ensureDay();
            updatePositions();
            renderHeader();
            renderInfo();
            drawTimeline();
            requestRender();
            if (!quiet) onChange();
        }

        // ---------- Camera ----------
        function shortFov() { return state.fov; }
        function applyCamera() {
            if (state.mode === 'manual') {
                const alt = Math.max(-89.5, Math.min(89.5, state.alt));
                const d = A.horToVec(alt, state.az);
                camera.up.set(0, 1, 0);
                camera.lookAt(d[0], d[1], d[2]);
            }
        }

        let rafPending = false;
        function requestRender() {
            if (rafPending || !state.active) return;
            rafPending = true;
            requestAnimationFrame(renderFrame);
        }
        let lastFrame = 0, carry = 0;
        function renderFrame(now) {
            rafPending = false;
            if (!state.active) return;
            resizeIfNeeded();
            if (state.playing) {
                const dt = lastFrame ? Math.min(0.25, (now - lastFrame) / 1000) : 0;
                lastFrame = now;
                if (dt > 0) {
                    carry += dt * state.speed * 1000;
                    const whole = Math.trunc(carry);
                    if (whole) { carry -= whole; setTime(state.t + whole, true); }
                    if (state.t <= T_MIN || state.t >= T_MAX) setPlaying(false);
                }
            } else lastFrame = 0;
            if (state.mode === 'gyro' && sensor.has) {
                camera.quaternion.slerp(sensor.q, sensor.first ? 1 : 0.25);
                sensor.first = false;
                const f = new THREE.Vector3(); camera.getWorldDirection(f);
                const h = A.vecToHor(f.x, f.y, f.z);
                state.az = h.az; state.alt = h.alt;
            }
            if (state.follow && state.selected && state.mode === 'manual') {
                const f = selectedPosition();
                if (f) { state.az = f.az; state.alt = Math.max(-89.5, Math.min(89.5, f.alt)); }
            }
            applyCamera();
            drawScene();
            renderReadout();
            if (state.playing || state.mode === 'gyro') requestRender();
        }
        function drawScene() {
            camera.updateMatrixWorld();
            updateProjection();
            applyBrightness();
            updateArt();
            starUniforms.uPR.value = renderer.getPixelRatio();
            mwUniforms.uPx.value = ppr * renderer.getPixelRatio();
            groundUniforms.uPx.value = ppr;
            renderer.render(scene, camera);
            drawOverlay();
            wantFaint();
        }
        let lastW = 0, lastH = 0;
        function resizeIfNeeded() {
            const w = el.viewer.clientWidth, h = el.viewer.clientHeight;
            if (!w || !h || (w === lastW && h === lastH)) return;
            lastW = w; lastH = h; W = w; H = h;
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            renderer.setPixelRatio(dpr);
            renderer.setSize(w, h, false);
            el.overlay.width = Math.round(w * dpr); el.overlay.height = Math.round(h * dpr);
            drawTimeline();
        }
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { requestRender(); drawTimeline(); }) : null;
        if (ro) { ro.observe(el.viewer); ro.observe(el.timeline); }

        // ---------- Interazione: trascina, pizzica, rotella, tocco per selezionare ----------
        const pointers = new Map();
        let pinch0 = 0, fov0 = 0, downAt = null, holdTimer = null;
        // A schermo intero il tocco breve mostra o nasconde i comandi, quello lungo apre la scheda dell'oggetto.
        const HOLD_MS = 500, SLOP = 10;
        const inFs = () => !!(el.stage && el.stage.classList.contains('sg-fs'));
        const cancelHold = () => { clearTimeout(holdTimer); holdTimer = null; };
        function toggleUi() { if (inFs()) el.stage.classList.toggle('sm-ui-hidden'); }
        if (el.uiBtn) el.uiBtn.addEventListener('click', toggleUi);
        el.overlay.addEventListener('contextmenu', e => e.preventDefault());   // su Android interromperebbe il tocco lungo
        el.overlay.addEventListener('pointerdown', e => {
            el.overlay.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            downAt = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0, held: false };
            cancelHold();
            if (pointers.size === 1 && !state.measure) {
                const me = downAt, radius = e.pointerType === 'touch' ? 26 : 16;
                holdTimer = setTimeout(() => {
                    if (downAt !== me || me.moved > SLOP || pointers.size !== 1) return;
                    me.held = true;
                    const r = el.overlay.getBoundingClientRect();
                    pickAt(me.x - r.left, me.y - r.top, radius);
                }, HOLD_MS);
            }
            if (pointers.size >= 2) downAt.multi = true;
            if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); fov0 = state.fov; }
        });
        el.overlay.addEventListener('pointermove', e => {
            if (!pointers.has(e.pointerId)) return;
            const prev = pointers.get(e.pointerId);
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            // distanza dal punto di partenza (non la somma dei tremolii del dito, che faceva perdere i tocchi)
            if (downAt) downAt.moved = Math.max(downAt.moved, Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y));
            if (pointers.size > 1 || (downAt && downAt.moved > SLOP)) cancelHold();
            if (pointers.size === 1 && state.mode === 'manual') {
                if (downAt && downAt.moved <= SLOP) return;
                if (state.follow && downAt) { state.follow = false; lastInfoKey = ''; renderInfo(); }
                const k = 1 / DEG / ppr;
                state.az = A.norm360(state.az - (e.clientX - prev.x) * k / Math.max(0.25, Math.cos(state.alt * DEG)));
                state.alt = Math.max(-89.5, Math.min(89.5, state.alt + (e.clientY - prev.y) * k));
                requestRender();
            } else if (pointers.size === 2 && pinch0) {
                const [a, b] = [...pointers.values()];
                setFov(fov0 * pinch0 / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)));
            }
        });
        const endPointer = e => {
            const wasSingle = pointers.size === 1 && pointers.has(e.pointerId);
            cancelHold();
            pointers.delete(e.pointerId);
            if (pointers.size < 2) pinch0 = 0;
            if (wasSingle && downAt && !downAt.held && !downAt.multi && downAt.moved <= SLOP && e.type === 'pointerup') {
                if (inFs() && !state.measure) { toggleUi(); downAt = null; return; }
                const r = el.overlay.getBoundingClientRect();
                pickAt(e.clientX - r.left, e.clientY - r.top, e.pointerType === 'touch' ? 26 : 16);
            }
            if (!pointers.size) downAt = null;
        };
        el.overlay.addEventListener('pointerup', endPointer);
        el.overlay.addEventListener('pointercancel', endPointer);
        el.overlay.addEventListener('wheel', e => { e.preventDefault(); setFov(state.fov * (1 + e.deltaY * 0.0012)); }, { passive: false });
        function setFov(f) { state.fov = Math.max(0.05, Math.min(C.PROJ[cfg.proj].fov, f)); requestRender(); }
        if (el.zoomIn) el.zoomIn.addEventListener('click', () => setFov(state.fov / 1.5));
        if (el.zoomOut) el.zoomOut.addEventListener('click', () => setFov(state.fov * 1.5));

        if (el.binoBtn) el.binoBtn.addEventListener('click', () => {
            if (!root.SkyInfo) return;
            const b = root.SkyInfo.nextBino();
            say(b ? `Cerchio del binocolo ${b.name}` : 'Cerchio del binocolo spento', 2000);
            requestRender();
        });

        // ---------- Selezione e scheda dettagli ----------
        function pickAt(x, y, radius) {
            let best = null, bestScore = Infinity;
            const consider = (obj, p, bonus) => {
                if (!p) return;
                const d = Math.hypot(p[0] - x, p[1] - y);
                if (d > radius) return;
                const score = d - bonus;
                if (score < bestScore) { bestScore = score; best = obj; }
            };
            const vis = (h, margin) => !hidden(h) && projectHor(h, margin);
            if (state.layers.sunMoon) {
                consider({ type: 'sun' }, vis(sun.hor), 8 + discRadius({ type: 'sun' }));
                consider({ type: 'moon' }, vis(moon.hor), 8 + discRadius({ type: 'moon' }));
            }
            if (state.layers.planets) {
                planetPos.forEach(pl => { if (pl.mag <= skyLimit + 1.5) consider({ type: 'planet', id: pl.id }, vis(pl.hor), 14); });
                if (cfg.minor) minorPos.forEach(m => { if (!m.old && within(m.mag) && m.mag <= limitMag + (m.type === 'com' ? 2 : 0.4)) consider({ type: m.type, id: m.id }, vis(m.hor), 4); });
                if (shortFov() < 4) jupMoons.forEach(m => { if (!m.hidden) consider({ type: 'jm', id: m.id }, vis(m.hor), 2); });
            }
            if (cfg.sats) satPos.forEach(m => { if (m.lit) consider({ type: 'sat', id: m.id }, vis(m.hor), 6); });
            if (state.layers.messier) {
                data.messier.forEach((m, i) => { if (within(m.mag) && (m.mag === null || m.mag <= limitMag + 1.2)) consider({ type: 'messier', i }, vis(toHor(m.vec)), 6); });
                if (cfg.dso && extra.dso && dayK < 0.6) {
                    const D = extra.dso, fov = shortFov(), lim = Math.min(15.5, limitMag + (fov < 10 ? 2.5 : fov < 30 ? 1.2 : fov < 60 ? 0.2 : -0.9)), at = unproject(x, y), v = at && fromHor(at);
                    if (v) for (let i = 0; i < D.n; i++) {
                        if (!within(D.mag[i]) || (D.mag[i] > lim && !(D.mag[i] === 99 && fov < 3)) || (FAINT_TYPES[D.rows[i][1]] && fov > 4)) continue;
                        if (D.vec[i * 3] * v[0] + D.vec[i * 3 + 1] * v[1] + D.vec[i * 3 + 2] * v[2] < Math.cos(Math.min(3, radius * 1.5 / ppr))) continue;
                        consider({ type: 'dso', id: D.rows[i][0] }, vis(toHor([D.vec[i * 3], D.vec[i * 3 + 1], D.vec[i * 3 + 2]])), 1);
                    }
                }
            }
            if (state.layers.stars) {
                for (let i = 0; i < S.n; i++) {
                    if (S.mag[i] > limitMag) break;
                    const h = toHor(starVec(i));
                    if (S.mag[i] + ext(altOf(h)) > limitMag) continue;
                    consider({ type: 'star', i }, vis(h, 0), (limitMag - S.mag[i]) * 2.2);   // tra vicine vince la più luminosa
                }
                if (!best && cfg.faint) faint.fields.forEach(f => f.mag.forEach((m, i) => { if (m <= limitMag) consider({ type: 'pt', ra: f.ra[i], dec: f.dec[i], name: `Stella di magnitudine ${m.toFixed(1).replace('.', ',')}`, sub: 'Catalogo Tycho-2', mag: m, bv: f.bv[i] }, vis(toHor([f.vec[i * 3], f.vec[i * 3 + 1], f.vec[i * 3 + 2]]), 0), 0); }));
            }
            if (state.measure) { measureTap(best, x, y); return; }
            if (!best && inFs()) { say('Qui non c\'è nessun oggetto.', 1500); return; }
            if (!best || !state.selected || JSON.stringify(best) !== JSON.stringify(state.selected)) { state.follow = false; state.guide = false; }
            state.selected = best;
            renderInfo();
            requestRender();
            onChange();
        }
        /** Direzione J2000 di un oggetto (vista da qui) all'istante t; null se non ha coordinate fisse nel cielo o non è caricato */
        function vecAt(s, t) {
            if (s.type === 'sun' || s.type === 'moon') return topo(s.type, t).vec;
            if (s.type === 'planet') return topo(s.id, t).vec;
            if (s.type === 'messier') return data.messier[s.i] ? data.messier[s.i].vec : null;
            if (s.type === 'star') return s.i < S.n ? starVec(s.i) : null;
            if (s.type === 'con') return CONS[s.i] ? CONS[s.i].vec : null;
            if (s.type === 'pt') return eqVec(s.ra, s.dec);
            if (s.type === 'dso') { const i = extra.dso ? extra.dso.byName.get(s.id) : undefined; return i === undefined ? null : [extra.dso.vec[i * 3], extra.dso.vec[i * 3 + 1], extra.dso.vec[i * 3 + 2]]; }
            if (s.type === 'jm') { const m = jupMoons.find(x => x.id === s.id); return m ? m.vec : null; }
            if (s.type === 'ast' || s.type === 'com') { const e = minorEl(s); return e ? C.minorGeo(s.type, e, t, t === state.t ? earthH : earthAt(t)).vec : null; }
            return null;
        }
        const minorEl = s => (s.type === 'com' ? extra.comets.find(c => c[0] === s.id) : extra.asteroids.find(a => `${a[0]}` === s.id));
        /** Vettore apparente sull'orizzonte all'istante t */
        function horAt(s, t) {
            if (s.type === 'sat') return satHor(s.id, t);
            const v = vecAt(s, t);
            return v && appHor(t === state.t ? HP : matJ(t), AB, v);
        }
        function selectedPosition() {
            const s = state.selected;
            if (!s) return null;
            const hor = horAt(s, state.t);
            return hor ? { hor, alt: altOf(hor), az: azOf(hor) } : null;
        }
        // Sorge / culmina / tramonta nel giorno locale, per un oggetto con funzione altezza(t)
        let rtsMemo = { key: '', value: '' };
        function riseTransitSet(ref, threshold) {
            const key = `${JSON.stringify(state.selected)}|${dayKey}`;
            if (rtsMemo.key === key) return rtsMemo.value;
            rtsMemo = { key, value: computeRiseTransitSet(ref, threshold) };
            return rtsMemo.value;
        }
        function computeRiseTransitSet(ref, threshold) {
            const altFn = altFunction(ref);
            const cross = A.findCrossings(altFn, day.start, day.end, threshold, 10 * MIN);
            // culminazione: passaggio al meridiano da est verso ovest
            const mer = A.findCrossings(t => { const h = horAt(ref, t); return h ? h[0] : 0; }, day.start, day.end, 0, 10 * MIN).find(c => !c.rising);
            const top = mer ? { t: mer.t, alt: altFn(mer.t) } : { t: 0, alt: -90 }, now = altFn(day.start);
            const rise = cross.find(c => c.rising), set = cross.find(c => !c.rising);
            if (!cross.length) return now > threshold ? 'Sempre sopra l\'orizzonte (circumpolare)' : 'Non sorge in questo giorno';
            return [rise ? `sorge ${A.hhmm(rise.t)}` : '', top.alt > threshold ? `culmina ${A.hhmm(top.t)} (${top.alt.toFixed(0)}°)` : '', set ? `tramonta ${A.hhmm(set.t)}` : '']
                .filter(Boolean).join(' · ');
        }
        /** Quando l'oggetto spunta e sparisce dietro il profilo reale del terreno */
        let hzMemo = { key: '', value: '' };
        function behindRelief(s) {
            if (cfg.landscape !== 'reale' || !horizonOk || s.type === 'sat') return '';
            const key = `${JSON.stringify(s)}|${dayKey}|${horizonOk}`;
            if (hzMemo.key !== key) {
                const cross = A.findCrossings(t => { const h = horAt(s, t); return h ? altOf(h) - C.horizonAt(horizon, azOf(h)) : -90; }, day.start, day.end, 0, 10 * MIN);
                hzMemo = { key, value: cross.length ? cross.map(c => `${c.rising ? 'spunta' : 'sparisce'} ${A.hhmm(c.t)}`).join(' · ') : 'nessun passaggio dietro il rilievo oggi' };
            }
            return hzMemo.value;
        }
        const dec = (x, n) => x.toFixed(n).replace('.', ',').replace('-', '−');
        function row(k, v) { return v ? `<div class="flex gap-2"><span class="text-slate-400 shrink-0 w-24">${k}</span><span class="text-slate-100">${v}</span></div>` : ''; }
        function altAzRow(pos) { return row('Altezza / Az.', `${pos.alt >= 0 ? '+' : ''}${dec(pos.alt, 1)}° · ${Math.round(pos.az)}° ${A.cardinal(pos.az)}${pos.alt < 0 ? ' (sotto l\'orizzonte)' : hidden(pos.hor) ? ' (dietro il profilo)' : ''}`); }
        function eqRows(vecJ2000) {
            const j = vecToEq(vecJ2000);
            return row('AR / Dec J2000', `${formatRa(j.ra)} · ${formatDec(j.dec)}`);
        }
        // ---- identità stabile di un oggetto (per i preferiti) ----
        function refId(ref) {
            if (ref.type === 'star') return S.hip[ref.i] ? `hip:${S.hip[ref.i]}` : `star:${ref.i}`;
            if (ref.type === 'messier') return `m:${data.messier[ref.i].id}`;
            if (ref.type === 'con') return `con:${CONS[ref.i].id}`;
            if (ref.type === 'pt') return `pt:${ref.ra.toFixed(4)}:${ref.dec.toFixed(4)}:${ref.name}`;
            if (ref.type === 'planet') return `pl:${ref.id}`;
            return ref.id === undefined ? ref.type : `${ref.type}:${ref.id}`;
        }
        let idMap = null;
        function refById(id) {
            if (!idMap) {
                idMap = new Map();
                searchIndex.forEach(it => idMap.set(refId(it.ref), it.ref));
            }
            if (idMap.has(id)) return idMap.get(id);
            const g = /^(dso|ast|com|sat|jm):(.+)$/.exec(id);
            if (g) { const ref = { type: g[1], id: g[2] }; return g[1] === 'sat' ? (extra.sats.some(x => x.id === g[2]) ? ref : null) : vecAt(ref, state.t) ? ref : null; }
            const q = /^pt:([\d.]+):(-?[\d.]+):(.*)$/.exec(id);
            if (q) return { type: 'pt', ra: +q[1], dec: +q[2], name: q[3] };
            const m = /^(hip|star):(\d+)$/.exec(id);
            if (!m) return null;
            const i = m[1] === 'star' ? +m[2] : S.hip.indexOf(+m[2]);
            return i >= 0 && i < S.n ? { type: 'star', i } : null;
        }
        // costellazione esatta secondo i confini ufficiali
        function constellationAt(v) {
            const q = vecToEq(v), c = AE.Constellation(q.ra / 15, q.dec), i = CON_BY_ID[c.symbol];
            return i === undefined ? c.name : CONS[i].it;
        }
        /** Altezza apparente dell'oggetto in funzione del tempo */
        function altFunction(s) { return t => { const h = horAt(s, t); return h ? altOf(h) : -90; }; }
        let chartMemo = { key: '', svg: '' };
        function chart(s) {
            const I = root.SkyInfo;
            const key = `${refId(s)}|${dayKey}|${Math.round(state.t / (5 * MIN))}`;
            if (chartMemo.key !== key) chartMemo = { key, svg: I.chartSvg(altFunction(s), t => A.sunAltAz(SunCalc, t, state.lat, state.lon).alt, day.start, day.end, state.t) };
            return chartMemo.svg;
        }
        /** Righe in più della scheda: coordinate della data, diametro, distanza, costellazione, descrizione, grafico */
        function extraInfo(s) {
            const I = root.SkyInfo;
            if (!I) return '';
            let vecJ = s.type === 'sat' ? null : vecAt(s, state.t), key = s.type === 'sat' ? '' : s.type, rows = '';
            if (s.type === 'planet') { const pl = planetPos.find(p => p.id === s.id); key = s.id; rows += row('Diametro', I.sizeText(I.diameterArcsec(s.id, pl.dist * AU))); if (s.id === 'sat') rows += row('Anelli', `inclinati di ${Math.abs(pl.ring).toFixed(0)}°`); }
            if (s.type === 'moon') rows += row('Diametro', I.sizeText(I.diameterArcsec('moon', moon.dist)));
            if (s.type === 'sun') rows += row('Diametro', I.sizeText(I.diameterArcsec('sun', sun.dist * AU)));
            if (s.type === 'star') key = (S.names[s.i] || {}).it || (S.names[s.i] || {}).n || '';
            if (s.type === 'messier') {
                const m = data.messier[s.i]; key = m.id;
                if (I.DIST[m.id]) rows += row('Distanza', `circa ${I.DIST[m.id].toLocaleString('it-IT')} anni luce`);
            }
            if (s.type === 'con') key = CONS[s.i].id;
            if (vecJ && s.type !== 'star' && s.type !== 'con') rows += row('Costellazione', constellationAt(vecJ));
            if (vecJ) { const d = vecToEq(apply3(transpose3(HD), apply3(HP, vecJ))); rows += row('AR / Dec data', `${formatRa(d.ra)} · ${formatDec(d.dec)}`); }
            const seen = s.type === 'con' || s.type === 'sat' ? '' : visibility(s);
            rows += row('Come vederlo', seen) + row('Profilo terreno', behindRelief(s));
            const text = I.TEXT[key];
            return rows + (text ? `<p class="pt-1 text-slate-300">${text}</p>` : '') + photo(s, vecJ) + (s.type === 'sat' ? '' : `<div class="pt-1">${chart(s)}</div>`);
        }
        /** Magnitudine e tipo di visione: 'eye' occhio nudo, 'bino' binocolo, '' nessuno dei due, null non si sa */
        const EXTENDED = { messier: 1, dso: 1, com: 1 };
        function sight(s) {
            const m = magOf(s);
            if (s.type === 'jm') return 'bino';          // a occhio nudo si perdono nella luce di Giove
            if (m === null) return null;
            const nelm = C.BORTLE[cfg.bortle][0] - (EXTENDED[s.type] ? 1 : 0);   // gli oggetti estesi hanno la luce sparsa
            return m <= nelm ? 'eye' : m <= nelm + 3.7 ? 'bino' : '';
        }
        function magOf(s) {
            if (s.type === 'sun') return -26.7;
            if (s.type === 'moon') return illum('moon').mag;
            if (s.type === 'planet') return planetPos.find(p => p.id === s.id).mag;
            if (s.type === 'star') return S.mag[s.i];
            if (s.type === 'messier') return data.messier[s.i].mag;
            if (s.type === 'dso') { const i = extra.dso.byName.get(s.id); return extra.dso.mag[i] === 99 ? null : extra.dso.mag[i]; }
            if (s.type === 'jm') return jupMoons.find(m => m.id === s.id).mag;
            if (s.type === 'ast' || s.type === 'com') { const e = minorEl(s); return e ? C.minorGeo(s.type, e, state.t, earthAt(state.t)).mag : null; }
            return isFinite(s.mag) ? s.mag : null;
        }
        function visibility(s) {
            if (s.type === 'sun') return 'solo con un filtro solare certificato';
            const k = sight(s);
            return k === null ? '' : `${k === 'eye' ? 'a occhio nudo' : k === 'bino' ? 'con un binocolo' : 'serve un telescopio'} (cielo Bortle ${cfg.bortle})`;
        }
        // foto reale (Digitized Sky Survey) dalla rete, mai dentro uno snapshot
        function photo(s, v) {
            if (!cfg.photos || !v || !['messier', 'dso', 'star'].includes(s.type) || navigator.onLine === false || (opts.online && !opts.online())) return '';
            const q = vecToEq(v);
            let fov = 0.25;
            if (s.type === 'messier') { const d = Math.max(...String(data.messier[s.i].dim || '10').split(/[^\d.]+/).map(Number).filter(isFinite), 6); fov = d / 60 * 1.6; }
            if (s.type === 'dso') fov = Math.max(6, extra.dso.rows[extra.dso.byName.get(s.id)][5] || 6) / 60 * 1.6;
            const url = `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&width=360&height=240&fov=${Math.min(6, fov).toFixed(3)}&projection=TAN&coordsys=icrs&ra=${q.ra.toFixed(5)}&dec=${q.dec.toFixed(5)}&format=jpg`;
            return `<figure class="pt-1" data-sm-photo><img src="${url}" alt="Foto dell'oggetto" loading="lazy" class="w-full rounded border border-slate-700"><figcaption class="text-[10px] text-slate-500">Foto DSS2 (CDS Strasburgo, STScI) · campo ${Math.min(6, fov) >= 1 ? `${Math.min(6, fov).toFixed(1).replace('.', ',')}°` : `${Math.round(fov * 60)}′`}</figcaption></figure>`;
        }
        const action = (name, label, on) => `<button type="button" data-sm-${name} aria-pressed="${on ? 'true' : 'false'}" class="text-[11px] px-2 py-1 rounded border ${on ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700'}">${label}</button>`;
        let lastInfoKey = '';
        function renderInfo() {
            if (!el.info) return;
            const s = state.selected;
            if (!s) { el.info.classList.add('hidden'); lastInfoKey = ''; return; }
            let pos = selectedPosition();
            if (!pos && s.type === 'sat') { const o = extra.sats.find(x => x.id === s.id), r = o && satLook(o, state.t); pos = r; }
            if (!pos) { el.info.classList.add('hidden'); lastInfoKey = ''; return; }
            const upDown = thr => row('Nel giorno', riseTransitSet(s, thr || 0));
            let title = '', sub = '', body = '', swatch = '#fff';
            if (s.type === 'star') {
                const i = s.i, e = S.names[i] || {};
                const c = CONS[S.con[i]];
                title = starName(i) || starDesignation(i);
                const ids = [];
                if (starName(i)) ids.push(starDesignation(i));
                if (e.it && e.n) ids.push(e.n);
                if (e.f && e.b && c) ids.push(`${e.f} ${c.id}`);
                if (S.hip[i]) ids.push(`HIP ${S.hip[i]}`);
                if (S.hd[i]) ids.push(`HD ${S.hd[i]}`);
                if (e.v) ids.push(`variabile ${e.v}`);
                sub = ids.filter((x, k, a) => a.indexOf(x) === k).join(' · ');
                const rgb = starColor(S.bv[i]).map(x => Math.round(x * 255));
                swatch = `rgb(${rgb.join(',')})`;
                const sp = S.spect[i];
                body = row('Costellazione', c ? `${c.it} (${c.la})` : '') +
                    row('Magnitudine', dec(S.mag[i], 2)) +
                    row('Colore', `${colorName(S.bv[i])} (B−V ${(Math.abs(S.bv[i]) < 0.005 ? 0 : S.bv[i]).toFixed(2).replace('-', '−').replace('.', ',')})`) +
                    row('Tipo spettrale', sp ? `${sp}${spectDescription(sp) ? ' · ' + spectDescription(sp) : ''}` : '') +
                    row('Distanza', S.ly[i] ? `${S.ly[i].toLocaleString('it-IT', { maximumFractionDigits: S.ly[i] < 100 ? 1 : 0 })} anni luce` : 'non nota') +
                    eqRows(starVec(i)) + altAzRow(pos) + upDown();
            } else if (s.type === 'planet') {
                const pl = planetPos.find(p => p.id === s.id);
                title = pl.it; sub = 'Pianeta'; swatch = PLANET_COLORS[pl.id];
                body = row('Magnitudine', dec(pl.mag, 1)) +
                    row('Distanza', `${dec(pl.dist, 3)} UA · ${dec(pl.dist * 149.598, 1)} milioni di km`) +
                    row('Elongazione', `${dec(pl.elong, 1)}° dal Sole`) +
                    (pl.id === 'mer' || pl.id === 'ven' || pl.id === 'mar' ? row('Fase', `${Math.round(pl.phase * 100)}% illuminato`) : '') +
                    eqRows(pl.vec) + altAzRow(pos) + upDown();
            } else if (s.type === 'sun') {
                title = 'Sole'; sub = 'Stella di tipo G2V'; swatch = '#fde047';
                body = altAzRow(pos) + row('Fase', A.sunPhase(sun.alt).label.toLowerCase()) + row('Distanza', `${dec(sun.dist * 149.598, 1)} milioni di km`) +
                    row('Eclissi', eclipsed > 0.001 ? `coperto dalla Luna al ${Math.round(eclipsed * 100)}%` : '') + upDown(-0.266);
            } else if (s.type === 'moon') {
                const k = moonIllum.fraction, ph = moonIllum.phase;
                const phaseName = ph < 0.03 || ph > 0.97 ? 'Luna nuova' : ph < 0.22 ? 'Falce crescente' : ph < 0.28 ? 'Primo quarto' : ph < 0.47 ? 'Gibbosa crescente'
                    : ph < 0.53 ? 'Luna piena' : ph < 0.72 ? 'Gibbosa calante' : ph < 0.78 ? 'Ultimo quarto' : 'Falce calante';
                title = 'Luna'; sub = phaseName; swatch = '#e5e7eb';
                body = row('Illuminata', `${Math.round(k * 100)}%`) + row('Distanza', `${Math.round(moon.dist).toLocaleString('it-IT')} km`) + altAzRow(pos) +
                    row('Eclissi', shadow ? (shadow.umbra > 0 ? `nell'ombra della Terra per il ${Math.round(shadow.umbra * 100)}%` : `nella penombra per il ${Math.round(shadow.pen * 100)}%`) : '') + upDown(-0.26);
            } else if (s.type === 'messier') {
                const m = data.messier[s.i];
                title = m.it ? `${m.id} · ${m.it}` : m.id; sub = [m.ngc, MESSIER_TYPES[m.type]].filter(Boolean).join(' · '); swatch = '#f472b6';
                body = row('Magnitudine', m.mag !== null ? String(m.mag).replace('.', ',') : '') + row('Dimensioni', m.dim ? `${m.dim}′` : '') +
                    eqRows(m.vec) + altAzRow(pos) + upDown();
            } else if (s.type === 'con') {
                const c = CONS[s.i];
                title = c.it; sub = `${c.la} · genitivo ${c.gen} · sigla ${c.id}`; swatch = '#7dd3fc';
                body = altAzRow(pos) + upDown();
            } else if (s.type === 'dso') {
                const r = extra.dso.rows[extra.dso.byName.get(s.id)], fmt = x => String(x).replace('.', ',');
                title = r[8] ? `${r[0]} · ${r[8]}` : r[0]; sub = [r[9], MESSIER_TYPES[r[1]]].filter(Boolean).join(' · '); swatch = '#fbcfe8';
                body = row('Magnitudine', r[4] === null ? 'non nota' : fmt(r[4])) + row('Dimensioni', r[5] ? `${fmt(r[5])}′${r[6] && r[6] !== r[5] ? ` × ${fmt(r[6])}′` : ''}` : '') + eqRows(vecAt(s, state.t)) + altAzRow(pos) + upDown();
            } else if (s.type === 'ast' || s.type === 'com') {
                const e = minorEl(s), g = C.minorGeo(s.type, e, state.t, earthAt(state.t));
                title = s.type === 'com' ? e[0] : e[1]; sub = s.type === 'com' ? 'Cometa' : `Asteroide${e[0] ? ` n. ${e[0]}` : ''}`; swatch = s.type === 'com' ? '#a5f3fc' : '#d6d3d1';
                body = row('Magnitudine', `${s.type === 'com' ? 'circa ' : ''}${g.mag.toFixed(1).replace('.', ',')}`) + row('Dalla Terra', `${g.dist.toFixed(2).replace('.', ',')} UA`) + row('Dal Sole', `${g.r.toFixed(2).replace('.', ',')} UA`) + row('Elongazione', `${g.elong.toFixed(0)}° dal Sole`) +
                    (s.type === 'com' ? row('Perielio', new Date((e[1] - 2440587.5) * DAY).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })) : '') + eqRows(g.vec) + altAzRow(pos) + upDown() +
                    (s.type === 'com' ? `<p class="pt-1 text-slate-400">La luminosità delle comete è solo una stima.${extra.cometDate ? ` Orbite del ${extra.cometDate}.` : ''}${Math.abs(C.jd(state.t) - e[1]) > 900 ? ' Lontano dal perielio la posizione è indicativa.' : ''}</p>` : '');
            } else if (s.type === 'jm') {
                const m = jupMoons.find(x => x.id === s.id);
                title = m.it; sub = 'Satellite di Giove'; swatch = '#fef9c3';
                body = row('Magnitudine', m.mag.toFixed(1).replace('.', ',')) + row('Da Giove', sepText(angSep(m.vec, planetPos.find(p => p.id === 'jup').vec) / DEG)) + row('Stato', m.hidden ? 'dietro il pianeta' : '') + altAzRow(pos);
            } else if (s.type === 'sat') {
                const o = extra.sats.find(x => x.id === s.id), r = satLook(o, state.t), sv = root.SkyTonight && root.SkyTonight.sunVector(state.t);
                title = o.name; sub = `Satellite artificiale · NORAD ${o.id}`; swatch = '#bbf7d0';
                body = row('Distanza', `${Math.round(r.km).toLocaleString('it-IT')} km`) + altAzRow(pos) + row('Luce', !sv || root.SkyTonight.sunlit(r.pos, sv) ? 'illuminato dal Sole' : 'nell\'ombra della Terra') +
                    `<p class="pt-1 text-slate-400">Orbite del ${o.date}. Con «Traccia» vedi il passaggio. Oltre una o due settimane dalla data la posizione non è più affidabile.</p>`;
            } else if (s.type === 'pt') {
                title = s.name; sub = s.sub || 'Punto del cielo'; swatch = s.bv === undefined ? '#e2e8f0' : `rgb(${starColor(s.bv).map(x => Math.round(x * 255)).join(',')})`;
                body = eqRows(eqVec(s.ra, s.dec)) + altAzRow(pos) + upDown();
            }
            const fav = !!root.SkyInfo && root.SkyInfo.isFavorite(refId(s));
            const key = `${title}|${Math.round(state.t / MIN)}|${pos.alt.toFixed(1)}|${fav}|${!!state.follow}|${!!state.guide}|${!!state.track}|${cfg.bortle}|${hidden(pos.hor)}`;
            if (key === lastInfoKey) return;
            lastInfoKey = key;
            el.info.innerHTML = `
                <div class="flex items-start gap-2">
                    <span class="mt-1 w-3 h-3 rounded-full shrink-0" style="background:${swatch}"></span>
                    <div class="min-w-0 flex-1">
                        <div class="font-bold text-white text-sm leading-tight">${title}</div>
                        <div class="text-[11px] text-slate-400 leading-tight">${sub}</div>
                    </div>
                    <button type="button" data-sm-close class="text-slate-400 hover:text-white text-lg leading-none px-1" title="Chiudi">×</button>
                </div>
                <div class="mt-2 flex flex-wrap gap-1">${action('center', '🎯 Centra')}${action('follow', '🔒 Segui', state.follow)}${action('guide', '🧭 Guidami', state.guide)}${action('fav', fav ? '★ Preferito' : '☆ Preferito', fav)}${['planet', 'moon', 'ast', 'com', 'sat'].includes(s.type) ? action('track', '〰️ Traccia', state.track) : ''}</div>
                <div class="mt-2 space-y-0.5 text-[11px]">${body}${extraInfo(s)}</div>`;
            el.info.classList.remove('hidden');
            const on = (name, fn) => el.info.querySelector(`[data-sm-${name}]`).addEventListener('click', fn);
            const ph = el.info.querySelector('[data-sm-photo] img');
            if (ph) ph.addEventListener('error', () => ph.closest('figure').remove());
            const tr = el.info.querySelector('[data-sm-track]');
            if (tr) tr.addEventListener('click', () => { state.track = !state.track; renderInfo(); requestRender(); });
            on('close', () => { state.selected = null; state.follow = false; state.guide = false; renderInfo(); requestRender(); onChange(); });
            on('center', centerSelected);
            on('follow', () => {
                if (state.mode === 'gyro') { say('In modalità giroscopio la vista segue il telefono: usa «Guidami».', 3000); return; }
                state.follow = !state.follow;
                if (state.follow) centerSelected();
                renderInfo(); requestRender();
            });
            on('guide', () => {
                state.guide = !state.guide;
                if (state.guide) { state.follow = false; if (state.mode !== 'gyro' && gyroSupported()) startGyro(); }
                renderInfo(); requestRender();
            });
            on('fav', () => { if (root.SkyInfo) root.SkyInfo.toggleFavorite(refId(state.selected), title); renderInfo(); });
        }
        function centerSelected() {
            const pos = selectedPosition();
            if (!pos) return;
            if (state.mode !== 'manual') { say('🧭 In modalità giroscopio muovi il telefono verso l\'oggetto (riquadro giallo).', 3000); return; }
            state.az = pos.az; state.alt = Math.max(-89.5, Math.min(89.5, pos.alt));
            if (hidden(pos.hor)) say('L\'oggetto è sotto l\'orizzonte: disattiva «Suolo» per vederlo.', 3500);
            requestRender();
        }

        // ---------- Ricerca ----------
        const searchIndex = [];
        (function buildSearch() {
            for (let i = 0; i < S.n; i++) {
                const e = S.names[i];
                if (!e) continue;
                const c = CONS[S.con[i]];
                const names = [e.it, e.n, e.b && c ? `${e.b} ${c.gen}` : '', e.b && c ? `${e.b} ${c.id}` : '', e.f && c ? `${e.f} ${c.gen}` : ''].filter(Boolean);
                if (!e.it && !e.n && S.mag[i] > 4.5) continue;
                searchIndex.push({ label: e.it || e.n || starDesignation(i), sub: `Stella · mag ${S.mag[i].toFixed(1)}${c ? ' · ' + c.it : ''}`, key: names.map(normalize).join(' | '), mag: S.mag[i], ref: { type: 'star', i } });
            }
            CONS.forEach((c, i) => searchIndex.push({ label: c.it, sub: `Costellazione · ${c.la}`, key: c.key + ' | ' + normalize(c.id), mag: -5, ref: { type: 'con', i } }));
            PLANETS.filter(p => p.id !== 'ter').forEach(p => searchIndex.push({ label: p.it, sub: 'Pianeta', key: normalize(p.it), mag: -6, ref: { type: 'planet', id: p.id } }));
            searchIndex.push({ label: 'Sole', sub: 'Stella', key: 'sole sun', mag: -9, ref: { type: 'sun' } });
            searchIndex.push({ label: 'Luna', sub: 'Satellite', key: 'luna moon', mag: -8, ref: { type: 'moon' } });
            data.messier.forEach((m, i) => searchIndex.push({ label: m.it ? `${m.id} · ${m.it}` : m.id, sub: `${MESSIER_TYPES[m.type] || 'Oggetto Messier'}${m.ngc ? ' · ' + m.ngc : ''}`,
                key: normalize(`${m.id} m ${m.id.slice(1)} ${m.it} ${m.ngc}`), mag: m.mag === null ? 9 : m.mag, ref: { type: 'messier', i } }));
        })();
        // cataloghi caricati dopo: NGC/IC, asteroidi, comete, satelliti, figure delle altre culture
        function extraSearch(n) {
            const starts = [], contains = [], put = (keys, item) => { if (keys.some(k => k.startsWith(n) || k.split(' ').some(w => w.startsWith(n)))) starts.push(item()); else if (keys.some(k => k.includes(n))) contains.push(item()); };
            const D = extra.dso;
            if (D) {
                const compact = n.replace(/^(ngc|ic)\s*0*(\d)/, '$1 $2'), exact = D.byKey.get(compact);
                const al = D.alias[Object.keys(D.alias).find(k => normalize(k) === compact)];
                const item = i => { const r = D.rows[i]; return { label: r[8] ? `${r[0]} · ${r[8]}` : r[0], sub: `${MESSIER_TYPES[r[1]] || ''}${r[4] === null ? '' : ` · mag ${String(r[4]).replace('.', ',')}`}`, mag: r[4] === null ? 20 : r[4], ref: { type: 'dso', id: r[0] } }; };
                if (exact !== undefined) starts.push(Object.assign(item(exact), { mag: -20 }));
                else if (al && D.byName.has(al)) starts.push(Object.assign(item(D.byName.get(al)), { mag: -20 }));
                if (n.length > 2 && !/^(ngc|ic) ?\d*$/.test(n)) D.named.forEach(([i, k]) => put([k], () => item(i)));
            }
            extra.asteroids.forEach(a => put([normalize(a[1]), `${a[0]}`], () => ({ label: a[1], sub: `Asteroide${a[0] ? ` n. ${a[0]}` : ''}`, mag: 7 + a[2] / 10, ref: { type: 'ast', id: `${a[0]}` } })));
            extra.comets.forEach(c => put([normalize(c[0]), 'cometa ' + normalize(c[0]).replace(/[()]/g, '')], () => ({ label: c[0], sub: 'Cometa', mag: 8 + Math.abs(C.jd(state.t) - c[1]) / 400, ref: { type: 'com', id: c[0] } })));
            extra.sats.forEach(x => put([normalize(x.name), 'satellite ' + x.id], () => ({ label: x.name, sub: 'Satellite artificiale', mag: 6, ref: { type: 'sat', id: x.id } })));
            jupMoons.forEach(m => put([normalize(m.it)], () => ({ label: m.it, sub: 'Satellite di Giove', mag: m.mag, ref: { type: 'jm', id: m.id } })));
            const cu = cultureNow();
            if (cu && cu.id !== 'western') cu.cons.forEach(c => put([normalize(c[0]), normalize(c[1])], () => { const q = vecToEq(c.vec); return { label: c[0], sub: `Figura · cultura ${cu.name}`, mag: 0, ref: { type: 'pt', ra: q.ra, dec: q.dec, name: c[0], sub: `Figura della cultura ${cu.name}` } }; }));
            return { starts, contains };
        }
        function search(q) {
            const n = normalize(q);
            if (!n) return [];
            const starts = [], contains = [];
            for (const it of searchIndex) {
                const parts = it.key.split(' | ');
                if (parts.some(p => p.startsWith(n) || p.split(' ').some(w => w.startsWith(n)))) starts.push(it);
                else if (it.key.includes(n)) contains.push(it);
            }
            const more = extraSearch(n);
            starts.push(...more.starts); contains.push(...more.contains);
            const pt = C.parseCoords(q);
            if (pt) return [{ label: `${formatRa(pt.ra)} ${formatDec(pt.dec)}`, sub: 'Vai alle coordinate J2000', mag: 0, ref: { type: 'pt', ra: pt.ra, dec: pt.dec, name: 'Coordinate' } }];
            const byMag = (a, b) => a.mag - b.mag;
            return starts.sort(byMag).concat(contains.sort(byMag)).slice(0, 8);
        }
        if (el.search && el.searchList) {
            let results = [];
            const close = () => { el.searchList.classList.add('hidden'); };
            const choose = it => {
                state.follow = false; state.guide = false;
                state.selected = it.ref;
                if (it.ref.type === 'planet' || it.ref.type === 'sun' || it.ref.type === 'moon') {
                    const lay = it.ref.type === 'planet' ? 'planets' : 'sunMoon';
                    if (!state.layers[lay]) { state.layers[lay] = true; applyLayers(); }
                }
                if ((it.ref.type === 'messier' || it.ref.type === 'dso') && !state.layers.messier) { state.layers.messier = true; applyLayers(); }
                if (it.ref.type === 'sat' && !cfg.sats) setCfg('sats', true);
                el.search.value = '';
                close();
                el.search.blur();
                renderInfo();
                centerSelected();
                onChange();
            };
            const list = () => {
                const empty = !el.search.value.trim();
                results = !empty ? search(el.search.value) : (root.SkyInfo ? root.SkyInfo.favorites() : [])
                    .map(f => ({ label: f.label, sub: '★ preferito', ref: refById(f.id) })).filter(r => r.ref);
                el.searchList.innerHTML = results.map((r, k) => `<li><button type="button" data-k="${k}" class="w-full text-left px-3 py-1.5 hover:bg-slate-600"><span class="text-white">${r.label}</span> <span class="text-[11px] text-slate-400">${r.sub}</span></button></li>`).join('')
                    || (empty ? '' : '<li class="px-3 py-1.5 text-slate-400 italic">Nessun risultato</li>');
                el.searchList.classList.toggle('hidden', !el.searchList.innerHTML);
                el.searchList.querySelectorAll('[data-k]').forEach(b => b.addEventListener('click', () => choose(results[Number(b.dataset.k)])));
            };
            el.search.addEventListener('input', list);
            el.search.addEventListener('focus', list);
            el.search.addEventListener('keydown', e => {
                if (e.key === 'Enter' && results.length) { e.preventDefault(); choose(results[0]); }
                if (e.key === 'Escape') close();
            });
            el.search.addEventListener('blur', () => setTimeout(close, 200));
        }

        // ---------- Modalità giroscopio ----------
        const sensor = { q: new THREE.Quaternion(), has: false, first: true, absolute: false, handler: null, timer: null };
        const zee = new THREE.Vector3(0, 0, 1), euler = new THREE.Euler(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
        const screenAngle = () => ((screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0)) * DEG;
        function onOrientation(e) {
            if (e.alpha === null || e.beta === null) return;
            let alpha = e.alpha;
            if (e.type === 'deviceorientation' && typeof e.webkitCompassHeading === 'number') { alpha = 360 - e.webkitCompassHeading; sensor.absolute = true; }
            else if (e.type === 'deviceorientationabsolute' || e.absolute) sensor.absolute = true;
            euler.set(e.beta * DEG, alpha * DEG, -e.gamma * DEG, 'YXZ');
            sensor.q.setFromEuler(euler).multiply(q1).multiply(q0.setFromAxisAngle(zee, -screenAngle()));
            sensor.has = true;
        }
        function gyroSupported() { return typeof DeviceOrientationEvent !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches; }
        async function startGyro() {
            if (!gyroSupported()) { say('🧭 La modalità giroscopio richiede un telefono o tablet con giroscopio e bussola.'); return; }
            let denied = false;
            if (typeof DeviceOrientationEvent.requestPermission === 'function') {
                try { denied = (await DeviceOrientationEvent.requestPermission()) !== 'granted'; } catch (err) { denied = true; }
            }
            state.mode = 'gyro';
            sensor.has = false; sensor.first = true; sensor.absolute = false; sensor.handler = onOrientation;
            if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', sensor.handler);
            else window.addEventListener('deviceorientation', sensor.handler);
            say('🧭 Punta il telefono verso il cielo: la mappa segue il movimento.', 3500);
            clearTimeout(sensor.timer);
            sensor.timer = setTimeout(() => {
                if (state.mode !== 'gyro') return;
                if (!sensor.has) say(denied ? '🧭 Permesso ai sensori di movimento negato: consentilo nelle impostazioni del browser.' : '🧭 Nessun dato dai sensori di orientamento su questo dispositivo.');
                else if (!sensor.absolute) say('🧭 Bussola non disponibile: la direzione del Nord potrebbe non essere allineata.');
            }, 2500);
            renderModeButtons();
            requestRender();
        }
        function stopGyro() {
            if (state.mode !== 'gyro') return;
            state.mode = 'manual';
            clearTimeout(sensor.timer);
            if (sensor.handler) {
                window.removeEventListener('deviceorientationabsolute', sensor.handler);
                window.removeEventListener('deviceorientation', sensor.handler);
                sensor.handler = null;
            }
            renderModeButtons();
            requestRender();
        }
        function renderModeButtons() {
            el.modeButtons.forEach(b => {
                const on = b.dataset.smMode === state.mode;
                b.classList.toggle('bg-blue-600', on); b.classList.toggle('text-white', on); b.classList.toggle('text-slate-300', !on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
                if (b.dataset.smMode === 'gyro') {
                    b.disabled = !gyroSupported();
                    b.title = b.disabled ? 'Disponibile su telefono o tablet con giroscopio e bussola' : 'Muovi il telefono per esplorare il cielo';
                }
            });
        }
        el.modeButtons.forEach(b => b.addEventListener('click', () => { if (b.dataset.smMode === 'gyro') { if (state.mode !== 'gyro') startGyro(); } else stopGyro(); }));

        // ---------- Barra delle impostazioni ----------
        function applyLayers() {
            LAYERS.forEach(l => { if (groups[l.id]) groups[l.id].visible = !!state.layers[l.id]; });
            if (groups.meridian) groups.meridian.visible = !!state.layers.ecliptic;
            if (groups.horizon) groups.horizon.visible = !state.layers.ground;
            if (groups.equator) groups.equator.visible = cfg.equator;
            if (groups.galactic) groups.galactic.visible = cfg.galactic;
            if (groups.asterisms) groups.asterisms.visible = cfg.asterisms;
            refK.value = refrOn() ? 1 : 0;
            if (el.stage) el.stage.classList.toggle('sm-night', !!state.layers.night);
            renderLayerBar();
            requestRender();
            if (opts.onLayers) opts.onLayers();
        }
        function renderLayerBar() {
            if (!el.layerBar.children.length) {
                LAYERS.forEach(l => {
                    const b = document.createElement('button');
                    b.type = 'button'; b.dataset.layer = l.id; b.title = l.name; b.setAttribute('aria-label', l.name);
                    b.className = 'eph-layer-btn';
                    b.innerHTML = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[l.id]}</svg><span>${l.short}</span>`;
                    b.addEventListener('click', () => {
                        state.layers[l.id] = !state.layers[l.id];
                        applyLayers();
                        if (l.id === 'atmosphere') updatePositions();
                        if (l.id === 'art') setCfg('art', state.layers.art);
                        const why = l.id === 'art' && state.layers.art && (!artCulture() ? 'ci sono solo con le culture occidentali (⚙️ Cielo)' : dayK >= 0.85 ? 'si vedono quando fa buio' : '');
                        say(why ? `${l.name}: ${why}` : `${l.name}: ${state.layers[l.id] ? 'attivo' : 'disattivato'}`, why ? 4000 : 1600);
                        onChange();
                    });
                    el.layerBar.appendChild(b);
                });
            }
            Array.from(el.layerBar.children).forEach(b => {
                const l = LAYER_BY_ID[b.dataset.layer];
                b.style.setProperty('--eph-color', l.color);
                b.classList.toggle('is-on', !!state.layers[l.id]);
                b.setAttribute('aria-pressed', state.layers[l.id] ? 'true' : 'false');
            });
        }

        // ---------- Messaggi e letture ----------
        let sayTimer = null;
        function say(msg, ms) {
            if (!el.status) return;
            clearTimeout(sayTimer);
            el.status.textContent = msg || '';
            if (ms) sayTimer = setTimeout(() => { el.status.textContent = ''; }, ms);
        }
        let lastReadout = '';
        function renderReadout() {
            if (!el.readout) return;
            const txt = `${state.mode === 'gyro' ? '🧭 ' : ''}${Math.round(state.az)}° ${A.cardinal(state.az)} · ${state.alt >= 0 ? '+' : ''}${Math.round(state.alt)}° · campo ${state.fov < 1 ? `${(state.fov * 60).toFixed(0)}′` : `${state.fov < 10 ? state.fov.toFixed(1) : Math.round(state.fov)}°`}${limitMag > 0 ? ` · mag ≤ ${limitMag.toFixed(1).replace('.', ',')}` : ''} · ${A.sunPhase(sun.alt).label.toLowerCase()}`;
            if (txt !== lastReadout) { el.readout.textContent = txt; lastReadout = txt; }
        }
        function renderHeader() {
            if (el.place) el.place.textContent = state.source === 'device' ? `Posizione del dispositivo (${A.gmtLabel(state.t)})` : `Località del Pannello di Controllo (${A.gmtLabel(state.t)})`;
            if (el.coords) el.coords.textContent = A.formatCoords(state.lat, state.lon);
            if (el.deviceBtn) el.deviceBtn.classList.toggle('hidden', state.source === 'device');
            if (el.panelBtn) el.panelBtn.classList.toggle('hidden', state.source !== 'device');
            const d = new Date(state.t);
            if (el.scaleBtn) el.scaleBtn.textContent = state.scale;
            if (el.yearLabel) el.yearLabel.textContent = d.getFullYear();
            if (el.dateLabel) el.dateLabel.textContent = d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
            if (el.timeLabel) el.timeLabel.textContent = A.hhmm(state.t);
            if (opts.onTime) opts.onTime(state);
            if (el.dateInput && document.activeElement !== el.dateInput) el.dateInput.value = d.getFullYear() >= 1000 ? A.localDateStr(state.t) : '';
            if (el.timeInput && document.activeElement !== el.timeInput) el.timeInput.value = A.hhmm(state.t);
            if (el.playBtn) { el.playBtn.textContent = state.playing ? '⏸' : '▶'; el.playBtn.title = state.playing ? 'Ferma lo scorrimento del tempo' : 'Fai scorrere il tempo'; }
            if (el.speedBtn) el.speedBtn.textContent = speedText(state.speed);
        }

        // ---------- Barra del tempo (24h / 365d) ----------
        const SCALES = ['24h', '365d'];
        const SPEEDS = [1, 60, 600, 3600, 86400];
        const SPEED_LABEL = { 1: 'tempo reale', 60: '1 min/s', 600: '10 min/s', 3600: '1 h/s', 86400: '1 giorno/s' };
        const speedText = v => (v < 0 ? '−' : '') + (SPEED_LABEL[Math.abs(v)] || `×${Math.abs(v)}`);
        let timelineCache = null;
        const TL = { top: 16, bottom: 16 };
        const minutesOfDay = ms => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
        function timeRange() {
            const d = new Date(state.t);
            if (state.scale === '365d') return { t0: localDate(d.getFullYear(), 0, 1), t1: localDate(d.getFullYear() + 1, 0, 1) };
            return { t0: day.start, t1: day.end };
        }
        const altToY = (alt, h) => { const mid = TL.top + (h - TL.top - TL.bottom) / 2; return mid - (alt / 90) * (h - TL.top - TL.bottom) / 2; };
        function timelineSize() {
            const c = el.timeline, w = Math.max(200, c.clientWidth), h = Math.max(60, c.clientHeight), r = Math.min(window.devicePixelRatio || 1, 3);
            if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); timelineCache = null; }
            return { w, h, r };
        }
        function buildTimelineCache(w, h, r) {
            const { t0, t1 } = timeRange();
            const mins = minutesOfDay(state.t);
            const key = `${state.scale}|${t0}|${w}|${h}|${dayKey}|${state.scale === '365d' ? mins : ''}`;
            if (timelineCache && timelineCache.key === key) return timelineCache;
            const off = document.createElement('canvas');
            off.width = Math.round(w * r); off.height = Math.round(h * r);
            const ctx = off.getContext('2d');
            ctx.setTransform(r, 0, 0, r, 0, 0);
            const year = new Date(t0).getFullYear(), nDays = Math.round((t1 - t0) / DAY);
            const timeAt = x => state.scale === '365d'
                ? localDate(year, 0, 1 + Math.min(nDays - 1, Math.floor(x / w * nDays)), Math.floor(mins / 60), mins % 60)
                : t0 + (x / w) * (t1 - t0);
            const bandH = h - TL.top - TL.bottom, sunC = [], moonC = [];
            for (let x = 0; x <= w; x += 2) {
                const t = timeAt(x), s = A.sunAltAz(SunCalc, t, state.lat, state.lon).alt, c = A.skyColor(s);
                ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.fillRect(x, TL.top, 2.5, bandH);
                sunC.push([x, s]); moonC.push([x, A.moonAltAz(SunCalc, t, state.lat, state.lon).alt]);
            }
            ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(0, altToY(0, h)); ctx.lineTo(w, altToY(0, h)); ctx.stroke();
            [[moonC, '#4ade80', 1.8], [sunC, '#fde047', 2]].forEach(([pts, col, lw]) => {
                ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
                pts.forEach(([x, a], i) => { const y = altToY(a, h); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
                ctx.stroke();
            });
            ctx.fillStyle = '#94a3b8'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
            if (state.scale === '365d') {
                for (let m = 0; m < 12; m++) {
                    const x = (Math.round((localDate(year, m, 1) - t0) / DAY) + 0.5) / nDays * w;
                    ctx.fillText(new Date(year, m, 1).toLocaleDateString('it-IT', { month: 'short' }), Math.min(w - 12, x + 10), h - TL.bottom + 3);
                }
            } else {
                for (let t = t0; t <= t1; t += 3 * HOUR) {
                    const x = (t - t0) / (t1 - t0) * w;
                    ctx.fillText(String(new Date(t).getHours()), Math.max(8, Math.min(w - 10, x)), h - TL.bottom + 3);
                    ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(x, TL.top, 1, bandH); ctx.fillStyle = '#94a3b8';
                }
            }
            timelineCache = { key, canvas: off, timeAt, t0, t1, nDays };
            return timelineCache;
        }
        function drawTimeline() {
            if (!el.timeline || !day || !state.active) return;
            const { w, h, r } = timelineSize();
            const cache = buildTimelineCache(w, h, r);
            const ctx = el.timeline.getContext('2d');
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, el.timeline.width, el.timeline.height);
            ctx.drawImage(cache.canvas, 0, 0);
            ctx.setTransform(r, 0, 0, r, 0, 0);
            let x;
            if (state.scale === '365d') {
                const d = new Date(state.t);
                x = (Math.round((localDate(d.getFullYear(), d.getMonth(), d.getDate()) - cache.t0) / DAY) + 0.5) / cache.nDays * w;
            } else x = (state.t - cache.t0) / (cache.t1 - cache.t0) * w;
            x = Math.max(1, Math.min(w - 1, x));
            ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, TL.top - 4, 2, h - TL.top - TL.bottom + 8);
            [[moon.alt, '#4ade80'], [sun.alt, '#fde047']].forEach(([a, col]) => {
                ctx.beginPath(); ctx.arc(x, altToY(a, h), 5, 0, 2 * Math.PI); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#0f172a'; ctx.stroke();
            });
            ctx.font = '700 10px system-ui, sans-serif'; ctx.textBaseline = 'top'; ctx.fillStyle = '#e2e8f0'; ctx.textAlign = 'left';
            const label = state.scale === '365d' ? new Date(state.t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) : A.sunPhase(sun.alt).label;
            const lw = ctx.measureText(label).width;
            ctx.fillText(label, Math.max(2, Math.min(w - lw - 2, x - lw / 2)), 2);
        }
        let dragging = false, pendingX = null, dragRaf = 0;
        function timelinePointer(e) {
            const r = el.timeline.getBoundingClientRect();
            pendingX = Math.max(0, Math.min(r.width, e.clientX - r.left));
            if (dragRaf) return;
            dragRaf = requestAnimationFrame(() => {
                dragRaf = 0;
                const cache = timelineCache || buildTimelineCache(r.width, r.height, Math.min(window.devicePixelRatio || 1, 3));
                let t = cache.timeAt(pendingX);
                if (state.scale !== '365d') t = Math.round(t / MIN) * MIN;
                setTime(Math.min(cache.t1 - MIN, t));
            });
        }
        el.timeline.addEventListener('pointerdown', e => { dragging = true; el.timeline.setPointerCapture(e.pointerId); timelinePointer(e); });
        el.timeline.addEventListener('pointermove', e => { if (dragging) timelinePointer(e); });
        el.timeline.addEventListener('pointerup', () => { dragging = false; });
        el.timeline.addEventListener('pointercancel', () => { dragging = false; });
        if (el.scaleBtn) el.scaleBtn.addEventListener('click', () => {
            state.scale = SCALES[(SCALES.indexOf(state.scale) + 1) % SCALES.length];
            timelineCache = null;
            say(state.scale === '24h' ? 'Cursore: le 24 ore del giorno' : 'Cursore: i 365 giorni dell\'anno alla stessa ora', 2000);
            setTime(state.t);
        });
        function shift(sign) {
            const d = new Date(state.t);
            if (state.scale === '365d') setTime(localDate(d.getFullYear() + sign, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()));
            else setTime(localDate(d.getFullYear(), d.getMonth(), d.getDate() + sign, d.getHours(), d.getMinutes()));
        }
        if (el.prevBtn) el.prevBtn.addEventListener('click', () => shift(-1));
        if (el.nextBtn) el.nextBtn.addEventListener('click', () => shift(1));
        if (el.dateInput) el.dateInput.addEventListener('change', () => {
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(el.dateInput.value);
            if (!m) return;
            const mins = minutesOfDay(state.t);
            setTime(new Date(+m[1], +m[2] - 1, +m[3], Math.floor(mins / 60), mins % 60).getTime());
        });
        if (el.timeInput) el.timeInput.addEventListener('change', () => {
            const m = /^(\d{2}):(\d{2})/.exec(el.timeInput.value);
            if (!m) return;
            const d = new Date(state.t);
            setTime(localDate(d.getFullYear(), d.getMonth(), d.getDate(), +m[1], +m[2]));
        });
        function setPlaying(on) { state.playing = !!on; if (on) state.live = false; lastFrame = 0; carry = 0; renderHeader(); requestRender(); }
        if (el.playBtn) el.playBtn.addEventListener('click', () => setPlaying(!state.playing));
        if (el.speedBtn) el.speedBtn.addEventListener('click', () => { state.speed = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length]; renderHeader(); });

        // ---------- API ----------
        function setLocation(lat, lon, source) { state.lat = lat; state.lon = lon; state.source = source || 'panel'; dayKey = ''; setTime(state.t, true, state.live); loadHorizon(); }
        function setDate(dateStr) {
            const now = new Date(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
            const today = !m || dateStr === A.localDateStr(now.getTime());
            setTime(today ? now.getTime() : localDate(+m[1], +m[2] - 1, +m[3], now.getHours(), now.getMinutes()), true, today);
            state.live = today;
        }
        function setLive(on) { state.live = !!on; if (on) { setPlaying(false); state.live = true; setTime(Date.now(), true, true); } }

        // ---------- Impostazioni del pannello ⚙ ----------
        function setCfg(k, v) {
            if (!(k in CFG)) return;
            cfg[k] = v;
            try { root.localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* solo per questa sessione */ }
            if (k === 'culture') rebuildFigures();
            if (k === 'art') state.layers.art = !!v;
            if (k === 'landscape') loadHorizon();
            if (k === 'refraction' || k === 'minor' || k === 'sats') { rtsMemo.key = ''; chartMemo.key = ''; minorMemo.n = -1; updatePositions(); }
            applyLayers();
            lastInfoKey = ''; renderInfo();
            requestRender();
        }
        // profilo dell'orizzonte: disegnato, oppure calcolato dalle quote del terreno (dalla rete o dallo snapshot)
        let horizonOk = 0, horizonReq = 0;
        async function loadHorizon() {
            const id = cfg.landscape, mine = ++horizonReq;
            horizonOk = 0; hzMemo.key = '';
            if (id !== 'reale') { setHorizon(C.landscape(id), C.LANDSCAPES[id].i); requestRender(); return true; }
            let h = null;
            try { h = opts.horizon ? await opts.horizon(state.lat, state.lon) : null; } catch (e) { /* sotto */ }
            if (mine !== horizonReq) return false;
            if (h) { setHorizon(h, 6); horizonOk = mine; } else { setHorizon(C.landscape('piatto'), 0); say('Orizzonte reale non disponibile: servono le quote del terreno dalla rete.', 4000); }
            lastInfoKey = ''; renderInfo(); requestRender();
            return !!h;
        }

        // ---------- Cataloghi ----------
        function setCatalogs(c) {
            if (c.dso) {
                const rows = c.dso.rows, n = rows.length, vec = new Float32Array(n * 3), mag = new Float32Array(n), byName = new Map(), byKey = new Map(), named = [];
                rows.forEach((r, i) => { vec.set(eqVec(r[2], r[3]), i * 3); mag[i] = r[4] === null ? 99 : r[4]; byName.set(r[0], i); byKey.set(normalize(r[0]), i); if (r[8] || r[9]) named.push([i, normalize(`${r[8]} ${r[9] || ''}`)]); });
                extra.dso = { rows, n, vec, mag, byName, byKey, named, alias: c.dso.alias };
            }
            if (c.cultures) { extra.cultures = c.cultures; rebuildFigures(); }
            if (c.minor) {
                extra.asteroids = c.minor.asteroids;
                if (!extra.comets.length) { extra.comets = c.minor.comets; extra.cometDate = c.minor.date.split('-').reverse().join('/'); }
                const L = c.minor.pm; pmList = [];
                for (let k = 0; k < L.length; k += 3) { const i = hipIndex.get(L[k]); if (i !== undefined) pmList.push({ i, ra: S.ra[i], dec: S.dec[i], v: eqVec(S.ra[i], S.dec[i]), pa: L[k + 1], pd: L[k + 2] }); }
            }
            idMap = null; minorMemo.n = -1;
            applyLayers(); updatePositions(); lastInfoKey = ''; renderInfo(); requestRender();
        }
        /** Orbite aggiornate delle comete: si aggiungono a quelle incluse e sostituiscono le omonime */
        function setComets(list, date) {
            const key = n => { const m = /^(\d+[PDI](?:-\w+)?)\/?|([CPA]\/\d+ \w+)/.exec(n); return m ? m[1] || m[2] : n; };
            const fresh = new Set(list.map(c => key(c[0])));
            extra.comets = list.concat(extra.comets.filter(c => !fresh.has(key(c[0]))));
            extra.cometDate = date; idMap = null; minorMemo.n = -1;
            updatePositions(); requestRender();
        }
        function setSatellites(entries) {
            const lib = root.satellite;
            if (!lib) return;
            extra.sats = [];
            entries.forEach(e => {
                try {
                    const rec = lib.twoline2satrec(e.l1, e.l2), id = String(parseInt(e.l1.slice(2, 7), 10) || e.name), yy = +e.l1.slice(18, 20);
                    if (extra.sats.some(x => x.id === id)) return;
                    extra.sats.push({ id, name: e.name, rec, date: new Date(Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (parseFloat(e.l1.slice(20, 32)) - 1) * DAY).toLocaleDateString('it-IT') });
                } catch (x) { /* elementi non validi */ }
            });
            updatePositions(); requestRender();
        }

        // ---------- Stelle deboli dalla rete (Tycho-2), solo quando si ingrandisce ----------
        const faint = { fields: [], count: 0, busy: false, timer: null, failed: 0 };
        function wantFaint() {
            if (!opts.faintStars || !cfg.faint || state.fov > 8 || state.fov < 0.15 || faint.busy || faint.failed > 2 || !state.layers.stars || dayK > 0.5) return;
            clearTimeout(faint.timer);
            faint.timer = setTimeout(async () => {
                const c = fromHor(A.horToVec(state.alt, state.az)), need = Math.min(5, state.fov * 0.75), q = vecToEq(c);
                if (state.fov > 8 || faint.fields.some(f => angSep(f.c, c) / DEG + need * 0.6 < f.r)) return;
                faint.busy = true;
                try {
                    const list = await opts.faintStars(q.ra, q.dec, Math.min(5.5, need * 1.4));
                    if (list) {
                        const keep = list.filter(x => x[2] > 7.95), f = { c, r: Math.min(5.5, need * 1.4), ra: keep.map(x => x[0]), dec: keep.map(x => x[1]), mag: Float32Array.from(keep, x => x[2]), bv: keep.map(x => x[3]), vec: new Float32Array(keep.length * 3) };
                        keep.forEach((x, i) => f.vec.set(eqVec(x[0], x[1]), i * 3));
                        f.mesh = starPoints(f.vec, f.mag, f.bv); groups.stars.add(f.mesh);
                        faint.fields.push(f);
                        if (faint.fields.length > 6) { const o = faint.fields.shift(); groups.stars.remove(o.mesh); o.mesh.geometry.dispose(); }
                        faint.count = faint.fields.reduce((a, x) => a + x.mag.length, 0); faint.failed = 0;
                    }
                } catch (e) { faint.failed++; }
                faint.busy = false;
                requestRender();
            }, 700);
        }

        // ---------- Strumenti ----------
        function measureTap(best, x, y) {
            const at = unproject(x, y);
            if (!at) return;
            const h = best && horAt(best, state.t), v = h ? fromHor(h) : fromHor(at), pt = { vec: v, name: best ? refLabel(best) : 'punto' };
            if (!state.measure.a || state.measure.b) state.measure = { a: pt, b: null };
            else state.measure.b = pt;
            if (opts.onMeasure) opts.onMeasure(measureInfo());
            requestRender();
        }
        function measureInfo() {
            const m = state.measure;
            if (!m) return null;
            if (!m.a) return { step: 0 };
            if (!m.b) return { step: 1, a: m.a.name };
            const r = measureNow(), I = root.SkyInfo, b = I && I.BINOS.filter(Boolean).find(x => r.sep < x.fov);
            return { step: 2, a: m.a.name, b: m.b.name, sep: sepText(r.sep), deg: r.sep, pa: Math.round(r.pa), bino: b ? b.name : '' };
        }
        function setMeasure(on) { state.measure = on ? { a: null, b: null } : null; if (opts.onMeasure) opts.onMeasure(measureInfo()); requestRender(); }
        function refLabel(ref) {
            if (ref.type === 'star') return starName(ref.i) || starDesignation(ref.i);
            if (ref.type === 'messier') { const m = data.messier[ref.i]; return m.it ? `${m.id} ${m.it}` : m.id; }
            if (ref.type === 'con') return CONS[ref.i].it;
            if (ref.type === 'planet') return PLANETS.find(p => p.id === ref.id).it;
            if (ref.type === 'dso') { const r = extra.dso.rows[extra.dso.byName.get(ref.id)]; return r[8] ? `${r[0]} ${r[8]}` : r[0]; }
            if (ref.type === 'ast' || ref.type === 'com') { const e = minorEl(ref); return e ? (ref.type === 'com' ? e[0] : e[1]) : ref.id; }
            if (ref.type === 'jm') return jupMoons.find(m => m.id === ref.id).it;
            if (ref.type === 'sat') return (extra.sats.find(x => x.id === ref.id) || {}).name || ref.id;
            return { sun: 'Sole', moon: 'Luna' }[ref.type] || ref.name || '';
        }
        /** Immagine della vista (cielo e scritte) con data, luogo e direzione */
        function image() {
            drawScene();
            const c = document.createElement('canvas'); c.width = el.canvas.width; c.height = el.canvas.height;
            const x = c.getContext('2d'), k = c.width / W;
            x.drawImage(el.canvas, 0, 0); x.drawImage(el.overlay, 0, 0, c.width, c.height);
            x.font = `600 ${11 * k}px system-ui, sans-serif`; x.fillStyle = 'rgba(2,6,23,0.65)'; x.fillRect(0, c.height - 22 * k, c.width, 22 * k);
            x.fillStyle = '#e2e8f0'; x.fillText(`SkyGuardian · ${new Date(state.t).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })} · ${A.cardinal(state.az)} ${Math.round(state.alt)}° · campo ${Math.round(state.fov)}°`, 8 * k, c.height - 7 * k);
            return c;
        }
        /** Oggetti candidati per la serata: preferiti, pianeti, Luna e il meglio alla portata di occhio nudo e binocolo */
        function planCandidates() {
            const out = [], seen = new Set(), add = (ref, fav) => { const id = refId(ref); if (seen.has(id)) return; const k = sight(ref); if (!fav && !k) return; seen.add(id); out.push({ ref, id, fav: !!fav, sight: k, label: refLabel(ref), mag: magOf(ref), alt: clearance(ref) }); };
            if (root.SkyInfo) root.SkyInfo.favorites().forEach(f => { const r = refById(f.id); if (r && r.type !== 'sun' && r.type !== 'sat' && r.type !== 'con') add(r, true); });
            add({ type: 'moon' }); PLANETS.forEach(p => { if (p.id !== 'ter') add({ type: 'planet', id: p.id }); });
            data.messier.forEach((m, i) => { if (m.mag !== null) add({ type: 'messier', i }); });
            if (extra.dso) extra.dso.rows.slice(0, 260).forEach(r => { if (r[4] !== null && r[4] < 6.6 && r[8] && !FAINT_TYPES[r[1]]) add({ type: 'dso', id: r[0] }); });
            minorPos.forEach(m => { if (!m.old && m.mag < 9) add({ type: m.type, id: m.id }); });
            return out;
        }
        // altezza sopra il profilo dell'orizzonte (−90 se coperto)
        const clearance = s => t => { const h = horAt(s, t); if (!h) return -90; const a = altOf(h); return a > C.horizonAt(horizon, azOf(h)) ? a : -90; };
        const sunAltAt = t => A.sunAltAz(SunCalc, t, state.lat, state.lon).alt;
        extra.brightest = type => {
            const e = earthAt(state.t);
            return (type === 'com' ? extra.comets : extra.asteroids).filter(x => type !== 'com' || Math.abs(C.jd(state.t) - x[1]) < 900)
                .map(x => ({ id: type === 'com' ? x[0] : `${x[0]}`, name: type === 'com' ? x[0] : x[1], g: C.minorGeo(type, x, state.t, e) }))
                .sort((a, b) => a.g.mag - b.g.mag).slice(0, 8).map(x => { const h = toHor(x.g.vec); return { id: x.id, name: x.name, mag: x.g.mag, alt: altOf(h), az: azOf(h) }; });
        };
        /** Porta la vista su un oggetto a un certo istante */
        function goTo(ref, t) {
            if (isFinite(t)) setTime(t);
            if (!ref) return;
            state.follow = false; state.guide = false; state.selected = ref;
            if (ref.type === 'sat' && !cfg.sats) setCfg('sats', true);
            updatePositions(); renderInfo(); centerSelected(); requestRender(); onChange();
        }
        function setActive(on) {
            state.active = !!on;
            if (!on) { stopGyro(); setPlaying(false); }
            else { lastW = 0; requestRender(); drawTimeline(); }
        }
        function getState() {
            return { layers: Object.assign({}, state.layers), scale: state.scale, t: state.t, az: state.az, alt: state.alt, fov: state.fov,
                     selected: state.selected ? Object.assign({}, state.selected) : null };
        }
        function applyState(s) {
            if (!s) return;
            if (s.layers) LAYERS.forEach(l => { if (typeof s.layers[l.id] === 'boolean') state.layers[l.id] = s.layers[l.id]; });
            if (SCALES.includes(s.scale)) state.scale = s.scale;
            ['az', 'alt', 'fov'].forEach(k => { if (isFinite(s[k])) state[k] = s[k]; });
            state.selected = s.selected || null;
            if (Array.isArray(s.tle) && s.tle.length) setSatellites(s.tle);
            if (Array.isArray(s.comets) && s.comets.length) setComets(s.comets, s.cometDate || '');
            applyLayers();
            if (isFinite(s.t)) setTime(s.t, true);
        }

        // orologio dal vivo: più svelto quando si inquadra stretto o si guardano i satelliti
        let tick = 0;
        setInterval(() => {
            tick++;
            if (!state.active || state.playing || dragging || !state.live || document.visibilityState === 'hidden') return;
            const every = cfg.sats && satPos.length ? 1 : state.fov < 10 ? 2 : 5;
            if (tick % every === 0) setTime(Date.now(), true, true);
        }, 1000);

        setHorizon(C.landscape(cfg.landscape === 'reale' ? 'piatto' : cfg.landscape), cfg.landscape === 'reale' ? 0 : C.LANDSCAPES[cfg.landscape].i);
        renderModeButtons();
        obs = new AE.Observer(state.lat, state.lon, 0);
        setTime(state.t, true);
        applyLayers();
        return { setLocation, setDate, setTime, setActive, getState, applyState, search, setLive, setPlaying, setFov, setCfg, setCatalogs, setComets, setSatellites, loadHorizon,
                 setMeasure, measureInfo, image, planCandidates, sunAltAt, bortleBlocked, toggleUi,
                 setLayer(id, on) { if (LAYER_BY_ID[id]) { state.layers[id] = !!on; applyLayers(); if (id === 'atmosphere') updatePositions(); onChange(); } }, goTo, localDate, say, speedText, SPEEDS,
                 setSpeed(v) { state.speed = v; renderHeader(); },
                 lookAt(az, alt) { stopGyro(); state.follow = false; state.az = A.norm360(az); state.alt = alt; requestRender(); },
                 cfg, extra, state,
                 select(ref) { state.selected = ref; renderInfo(); requestRender(); },
                 get mode() { return state.mode; }, get source() { return state.source; } };
    }

    const api = { astro, LAYERS, CFG_KEY, createView };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SkyStarMap = api;
})(typeof window !== 'undefined' ? window : globalThis);
