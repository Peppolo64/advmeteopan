/*
 * SkyGuardian - Reti mobili: calcoli (nessun accesso alla pagina; provati da scripts/test-cells.js)
 *
 * - riconosce celle e bande (2G, 3G, 4G, 5G) dalle letture del telefono e scarta i valori impossibili;
 * - raccoglie le letture con posizione in riquadri di 25 m per cella (archivio compatto);
 * - stima la posizione delle antenne: per ogni punto di una griglia confronta la potenza ricevuta con quella
 *   attesa a quella distanza (legge logaritmica), con un'antenna a settori e con il tempo di risposta (TA),
 *   quando il telefono lo comunica. Il risultato è una probabilità: posizione più probabile e raggio che
 *   contiene il 68% dei casi;
 * - statistiche per giorno, cronologia dei cambi di cella, mappa a esagoni, esportazioni.
 *
 * Lettura grezza di una cella (stessa forma nel file nativo, CellCalc.java):
 *   [gen, stato, MCC, MNC, TAC/LAC, CID/ECI/NCI, PCI/PSC/BSIC, canale, banda, larghezza kHz, potenza dBm, qualità dB,
 *    disturbo dB, RSSI dBm, CQI, TA, CSI-RSRP, CSI-RSRQ, CSI-SINR, età ms, SIM]
 *   gen: 2 GSM, 3 UMTS, 4 LTE, 5 NR · stato: 1 in uso, 2 aggregata (5G NSA, LTE+), 0 vicina · valori assenti: null
 * Rilevazione: { t, lat, lon, acc, spd, fixAge, net, svc, data, cells: [letture grezze] }
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyCells = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const UNAVAILABLE = 2147483647;
    const num = v => (v === null || v === undefined || v === '' || typeof v === 'boolean' || !Number.isFinite(+v) ? NaN : +v);
    const ok = Number.isFinite;
    const inRange = (v, a, b) => (ok(v) && v >= a && v <= b ? v : NaN);
    const RAD = Math.PI / 180;

    // ---------------------------------------------------------------- bande e frequenze (3GPP TS 36.101, 38.101, 25.101, 45.005)
    // [banda, frequenza più bassa in discesa (MHz), primo canale, ultimo canale, nome]
    const LTE_BANDS = [
        [1, 2110, 0, 599, 2100], [2, 1930, 600, 1199, 1900], [3, 1805, 1200, 1949, 1800], [4, 2110, 1950, 2399, 2100], [5, 869, 2400, 2649, 850],
        [6, 875, 2650, 2749, 850], [7, 2620, 2750, 3449, 2600], [8, 925, 3450, 3799, 900], [9, 1844.9, 3800, 4149, 1800], [10, 2110, 4150, 4749, 2100],
        [11, 1475.9, 4750, 4949, 1500], [12, 729, 5010, 5179, 700], [13, 746, 5180, 5279, 700], [14, 758, 5280, 5379, 700], [17, 734, 5730, 5849, 700],
        [18, 860, 5850, 5999, 850], [19, 875, 6000, 6149, 850], [20, 791, 6150, 6449, 800], [21, 1495.9, 6450, 6599, 1500], [22, 3510, 6600, 7399, 3500],
        [23, 2180, 7500, 7699, 2000], [24, 1525, 7700, 8039, 1600], [25, 1930, 8040, 8689, 1900], [26, 859, 8690, 9039, 850], [27, 852, 9040, 9209, 850],
        [28, 758, 9210, 9659, 700], [29, 717, 9660, 9769, 700], [30, 2350, 9770, 9869, 2300], [31, 462.5, 9870, 9919, 450], [32, 1452, 9920, 10359, 1500],
        [33, 1900, 36000, 36199, 1900], [34, 2010, 36200, 36349, 2000], [35, 1850, 36350, 36949, 1900], [36, 1930, 36950, 37549, 1900], [37, 1910, 37550, 37749, 1900],
        [38, 2570, 37750, 38249, 2600], [39, 1880, 38250, 38649, 1900], [40, 2300, 38650, 39649, 2300], [41, 2496, 39650, 41589, 2500], [42, 3400, 41590, 43589, 3500],
        [43, 3600, 43590, 45589, 3700], [44, 703, 45590, 46589, 700], [45, 1447, 46590, 46789, 1500], [46, 5150, 46790, 54539, 5200], [47, 5855, 54540, 55239, 5900],
        [48, 3550, 55240, 56739, 3600], [49, 3550, 56740, 58239, 3600], [50, 1432, 58240, 59089, 1500], [51, 1427, 59090, 59139, 1500], [52, 3300, 59140, 60139, 3300],
        [53, 2483.5, 60140, 60254, 2500], [65, 2110, 65536, 66435, 2100], [66, 2110, 66436, 67335, 2100], [67, 738, 67336, 67535, 700], [68, 753, 67536, 67835, 700],
        [69, 2570, 67836, 68335, 2600], [70, 1995, 68336, 68585, 2000], [71, 617, 68586, 68935, 600], [72, 461, 68936, 68985, 450], [73, 460, 68986, 69035, 450],
        [74, 1475, 69036, 69465, 1500], [75, 1432, 69466, 70315, 1500], [76, 1427, 70316, 70365, 1500], [85, 728, 70366, 70545, 700], [87, 420, 70546, 70595, 410],
        [88, 422, 70596, 70645, 410], [103, 757, 70646, 70655, 700],
    ];
    // [banda, da MHz, a MHz, nome]: le bande 5G si sovrappongono, vince la prima adatta al Paese
    const NR_BANDS = { 1: [2110, 2170, 2100], 2: [1930, 1990, 1900], 3: [1805, 1880, 1800], 5: [869, 894, 850], 7: [2620, 2690, 2600], 8: [925, 960, 900], 12: [729, 746, 700],
        20: [791, 821, 800], 25: [1930, 1995, 1900], 28: [758, 803, 700], 38: [2570, 2620, 2600], 40: [2300, 2400, 2300], 41: [2496, 2690, 2500], 48: [3550, 3700, 3600],
        66: [2110, 2200, 2100], 70: [1995, 2020, 2000], 71: [617, 652, 600], 75: [1432, 1517, 1500], 76: [1427, 1432, 1500], 77: [3300, 4200, 3700], 78: [3300, 3800, 3500],
        79: [4400, 5000, 4700], 257: [26500, 29500, 28000], 258: [24250, 27500, 26000], 260: [37000, 40000, 39000], 261: [27500, 28350, 28000] };
    const NR_EU = [1, 3, 7, 8, 20, 28, 38, 40, 75, 76, 78, 77, 79, 258, 257, 260], NR_US = [71, 12, 5, 66, 70, 25, 41, 48, 77, 79, 261, 260, 257, 258];
    // [banda, scarto MHz, primo canale, ultimo canale, nome]: frequenza = scarto + canale / 5
    const WCDMA_BANDS = [[1, 0, 10562, 10838, 2100], [2, 0, 9662, 9938, 1900], [3, 1575, 1162, 1513, 1800], [4, 1805, 1537, 1738, 2100], [5, 0, 4357, 4458, 850], [8, 340, 2937, 3088, 900]];
    const isAmerica = mcc => +mcc >= 302 && +mcc <= 748 && !(+mcc >= 400 && +mcc < 700);

    function bandLte(earfcn) {
        const b = ok(earfcn) && LTE_BANDS.find(x => earfcn >= x[2] && earfcn <= x[3]);
        return b ? { band: b[0], name: b[4], freq: b[1] + 0.1 * (earfcn - b[2]), label: 'B' + b[0] } : null;
    }
    const nrFreq = n => (!ok(n) || n < 0 || n > 3279165 ? NaN : n < 600000 ? n * 0.005 : n < 2016667 ? 3000 + 0.015 * (n - 600000) : 24250.08 + 0.06 * (n - 2016667));
    function bandNr(arfcn, hint, mcc) {
        const f = nrFreq(arfcn);
        const has = b => NR_BANDS[b] && (!ok(f) || (f >= NR_BANDS[b][0] && f <= NR_BANDS[b][1]));
        const b = ok(hint) && has(hint) ? hint : ok(f) ? (isAmerica(mcc) ? NR_US : NR_EU).find(has) : undefined;
        return b ? { band: b, name: NR_BANDS[b][2], freq: f, label: 'n' + b } : (ok(f) ? { band: NaN, name: Math.round(f), freq: f, label: '' } : null);
    }
    function bandWcdma(uarfcn) {
        const b = ok(uarfcn) && WCDMA_BANDS.find(x => uarfcn >= x[2] && uarfcn <= x[3]);
        return b ? { band: b[0], name: b[4], freq: b[1] + uarfcn / 5, label: 'B' + b[0] } : null;
    }
    function bandGsm(n, mcc) {
        if (!ok(n)) return null;
        if (n >= 0 && n <= 124) return { band: 900, name: 900, freq: 935 + 0.2 * n, label: '900' };
        if (n >= 955 && n <= 1023) return { band: 900, name: 900, freq: 935 + 0.2 * (n - 1024), label: '900' };
        if (n >= 128 && n <= 251) return { band: 850, name: 850, freq: 869.2 + 0.2 * (n - 128), label: '850' };
        if (n >= 512 && n <= 885) return isAmerica(mcc) && n <= 810 ? { band: 1900, name: 1900, freq: 1930.2 + 0.2 * (n - 512), label: '1900' }
            : { band: 1800, name: 1800, freq: 1805.2 + 0.2 * (n - 512), label: '1800' };
        return null;
    }
    function bandOf(gen, arfcn, hint, mcc) {
        let b = gen === 5 ? bandNr(arfcn, hint, mcc) : gen === 4 ? bandLte(arfcn) : gen === 3 ? bandWcdma(arfcn) : gen === 2 ? bandGsm(arfcn, mcc) : null;
        if (!b && ok(hint) && hint > 0) {   // canale non comunicato: resta la banda dichiarata dal telefono
            const l = gen === 4 && LTE_BANDS.find(x => x[0] === hint);
            if (l) b = { band: hint, name: l[4], freq: l[1], label: 'B' + hint };
        }
        return b;
    }

    // ---------------------------------------------------------------- livelli di qualità
    const LEVEL_NAMES = ['Pessimo', 'Debole', 'Discreto', 'Buono', 'Ottimo'];
    // soglie in dBm della potenza del segnale di riferimento (RSRP 4G/5G, RSCP 3G, RxLev 2G)
    const LIMITS = { 2: [-105, -97, -89, -75], 3: [-105, -95, -85, -75], 4: [-110, -100, -90, -80], 5: [-110, -100, -90, -80] };
    const SCALE = { 2: [-113, -51], 3: [-120, -40], 4: [-140, -50], 5: [-140, -50] };   // estremi del quadrante
    const Q_LIMITS = [-18, -15, -12, -9], SNR_LIMITS = [0, 5, 13, 20];
    const levelIn = (lim, v) => (ok(v) ? lim.filter(x => v >= x).length : NaN);
    const level = (gen, dbm) => levelIn(LIMITS[gen] || LIMITS[4], dbm);
    const qLevel = q => levelIn(Q_LIMITS, q), snrLevel = s => levelIn(SNR_LIMITS, s);
    const POWER_NAME = { 2: 'RxLev', 3: 'RSCP', 4: 'RSRP', 5: 'SS-RSRP' }, QUAL_NAME = { 3: 'Ec/No', 4: 'RSRQ', 5: 'SS-RSRQ' }, SNR_NAME = { 4: 'SNR', 5: 'SS-SINR' };
    const TECH = { 2: 'GSM', 3: 'UMTS', 4: 'LTE', 5: 'NR' };
    const asu = (gen, dbm) => (!ok(dbm) ? NaN : gen === 2 ? Math.max(0, Math.min(31, Math.round((dbm + 113) / 2))) : gen === 3 ? Math.max(0, Math.min(96, dbm + 120)) : Math.max(0, Math.min(97, dbm + 140)));
    const powerPw = dbm => (ok(dbm) ? Math.pow(10, dbm / 10) * 1e9 : NaN);   // picowatt
    // tempo di risposta (Timing Advance): 4G 16 Ts = 78,07 m per passo (sola andata), 2G 553,5 m
    const TA_STEP = { 2: 553.5, 4: 78.07 };
    const taRange = (gen, ta) => (ok(ta) && TA_STEP[gen] ? [ta * TA_STEP[gen], (ta + 1) * TA_STEP[gen]] : null);

    // ---------------------------------------------------------------- operatori e tipi di rete
    const OPERATORS = { '22201': 'TIM', '22210': 'Vodafone', '22288': 'WINDTRE', '22250': 'iliad', '22299': 'WINDTRE', '22230': 'RFI' };
    const operator = (mcc, mnc) => OPERATORS[`${mcc}${mnc}`] || (mcc && mnc ? `${mcc}-${mnc}` : '');
    const NETS = {
        NR: ['5G', 5, '5G autonoma (SA)'], NR_NSA: ['5G', 5, '5G appoggiata al 4G (NSA)'], NR_ADVANCED: ['5G+', 5, '5G avanzata'], NR_NSA_MMWAVE: ['5G+', 5, '5G a onde millimetriche'],
        LTE: ['LTE', 4, '4G'], LTE_CA: ['LTE+', 4, '4G+ (più bande insieme)'], LTE_ADVANCED_PRO: ['LTE+', 4, '4G+ avanzata'], IWLAN: ['Wi-Fi', 0, 'chiamate su Wi-Fi'],
        HSPAP: ['H+', 3, '3G HSPA+'], HSPA: ['H', 3, '3G HSPA'], HSDPA: ['H', 3, '3G HSDPA'], HSUPA: ['H', 3, '3G HSUPA'], UMTS: ['3G', 3, '3G'], TD_SCDMA: ['3G', 3, '3G'],
        EDGE: ['E', 2, '2G EDGE'], GPRS: ['G', 2, '2G GPRS'], GSM: ['2G', 2, '2G'],
    };
    /** Etichetta breve della rete mostrata in alto: dal tipo comunicato dal telefono, altrimenti dalla cella in uso */
    function netLabel(net, serving) {
        const n = NETS[net];
        if (n && n[1]) return n[0];
        return serving ? { 2: '2G', 3: '3G', 4: 'LTE', 5: '5G' }[serving.gen] || '—' : n ? n[0] : '—';
    }
    const netGen = (net, serving) => (NETS[net] && NETS[net][1]) || (serving ? serving.gen : 0);
    /**
     * Copertura in una parola, uguale per tutti i telefoni (campo sg:coverage del GPX): 5G, LTE, 3G, EDGE, GPRS, 2G (se il telefono
     * non dice quale), NESSUNA (letto: non c'è segnale). Le varianti (LTE+, H+…) stanno in sg:net
     */
    const COVERAGE = ['5G', 'LTE', '3G', 'EDGE', 'GPRS', '2G', 'NESSUNA'];
    const coverage = (net, serving) => { if (!serving) return 'NESSUNA'; const g = netGen(net, serving); return net === 'EDGE' || net === 'GPRS' ? net : { 5: '5G', 4: 'LTE', 3: '3G', 2: '2G' }[g] || 'NESSUNA'; };
    /** Colori della copertura (validati per chi distingue male i colori), sempre insieme al nome */
    const COVERAGE_COLORS = { '5G': '#8b5cf6', LTE: '#0ea5e9', '3G': '#d97706', EDGE: '#db2777', GPRS: '#db2777', '2G': '#db2777', NESSUNA: '#64748b' };
    const netText = net => (NETS[net] ? NETS[net][2] : '');

    // ---------------------------------------------------------------- celle
    const fixSign = (v, lo, hi) => { if (!ok(v)) return NaN; let x = v; if (x > 0 && x >= 400) x /= 10; if (x > 0) x = -x; return inRange(x, lo, hi); };
    const str = (v, len) => (v === null || v === undefined || v === '' ? '' : String(v).padStart(len, '0'));
    /** Lettura grezza → cella con valori plausibili e codici ricavati */
    function normCell(r) {
        const gen = num(r[0]);
        if (!TECH[gen]) return null;
        const big = v => (v === UNAVAILABLE ? NaN : v);
        const mcc = /^\d{1,3}$/.test(r[2]) && +r[2] > 0 ? str(r[2], 3) : '', mnc = /^\d{1,3}$/.test(r[3]) ? str(r[3], 2) : '';
        const c = { gen, st: num(r[1]) || 0, mcc, mnc: mcc ? mnc : '', sim: num(r[20]) || 0, age: inRange(num(r[19]), 0, 1e9) };
        const cidMax = { 2: 65534, 3: 268435454, 4: 268435454, 5: 68719476735 }[gen];
        c.cid = inRange(big(num(r[5])), 1, cidMax);
        c.tac = inRange(big(num(r[4])), 1, gen === 5 ? 16777214 : 65533);
        c.pci = inRange(num(r[6]), 0, { 2: 63, 3: 511, 4: 503, 5: 1007 }[gen]);
        c.arfcn = inRange(num(r[7]), 0, gen === 5 ? 3279165 : 262143);
        c.bw = inRange(big(num(r[9])), 1, 400000);
        const b = bandOf(gen, c.arfcn, num(r[8]), mcc);
        c.band = b ? b.label : ''; c.mhz = b ? b.name : NaN; c.freq = b ? b.freq : NaN;
        let q = num(r[11]), s = num(r[12]);
        if (gen === 4) {
            c.dbm = fixSign(num(r[10]), -140, -40);
            if (ok(q) && Math.abs(q) > 40) q /= 10;
            if (q > 3) q = -q;
            c.q = inRange(q, -34, 3);
            if (ok(s) && Math.abs(s) > 40) s /= 10;
            c.snr = inRange(s, -23, 40);
            c.rssi = inRange(num(r[13]), -120, -25);
            c.cqi = inRange(num(r[14]), 1, 15);
            c.ta = inRange(num(r[15]), 0, 1281);
        } else if (gen === 5) {
            c.dbm = fixSign(num(r[10]), -156, -31);
            c.q = inRange(q, -43, 20); c.snr = inRange(s, -23, 40);
            c.rssi = NaN; c.cqi = inRange(num(r[14]), 0, 15); c.ta = NaN;   // il TA del 5G cambia unità con il modem: non si usa
            c.csiP = inRange(num(r[16]), -156, -31); c.csiQ = inRange(num(r[17]), -20, -3); c.csiS = inRange(num(r[18]), -23, 23);
        } else {
            c.dbm = gen === 3 ? inRange(num(r[10]), -121, -24) : inRange(num(r[10]), -113, -40);
            c.q = gen === 3 ? inRange(q, -24, 1) : NaN; c.snr = NaN; c.rssi = inRange(num(r[13]), -113, -40); c.cqi = NaN;
            c.ta = gen === 2 ? inRange(num(r[15]), 0, 219) : NaN;
        }
        if (gen === 4 && ok(c.cid)) { c.enb = Math.floor(c.cid / 256); c.lcid = c.cid % 256; }
        if (gen === 5 && ok(c.cid)) { c.enb = Math.floor(c.cid / 4096); c.lcid = c.cid % 4096; }
        if (gen === 3 && ok(c.cid)) { c.rnc = Math.floor(c.cid / 65536); c.lcid = c.cid % 65536; }
        if (gen === 2 && ok(c.cid)) c.lcid = c.cid;
        if (gen >= 4 && ok(c.pci)) c.nid = [Math.floor(c.pci / 3), c.pci % 3];
        c.lvl = level(gen, c.dbm);
        return c;
    }
    /** Codice unico della cella (solo se il telefono lo comunica) */
    const cellKey = c => (!ok(c.cid) || !c.mcc || (c.gen === 2 && !ok(c.tac)) ? '' : c.gen === 2 ? `2.${c.mcc}.${c.mnc}.${c.tac}.${c.cid}` : `${c.gen}.${c.mcc}.${c.mnc}.${c.cid}`);
    /** Canale + codice fisico: è ciò che si vede delle celle vicine */
    const radioKey = (c, mcc, mnc) => (ok(c.pci) && ok(c.arfcn) && (c.mcc || mcc) ? `${c.gen}.${c.mcc || mcc}.${c.mcc ? c.mnc : mnc}.${c.arfcn}.${c.pci}` : '');
    /**
     * 5G appoggiato al 4G di cui il telefono dà solo la potenza (niente codice, PCI e canale): si riconosce dalla cella 4G con
     * cui lavora. Forma: 5.MCC.MNC.0.<codice della cella 4G>; il canale 0 non esiste, quindi non si confonde con gli altri
     */
    const hostedKey = (c, main) => (c.gen === 5 && c.st === 2 && !c.sim === !(main && main.sim) && !cellKey(c) && !(ok(c.pci) && ok(c.arfcn)) && main && main.gen === 4 && cellKey(main) ? `5.${main.mcc}.${main.mnc}.0.${main.cid}` : '');
    /** Cella 4G di un codice creato da hostedKey, altrimenti '' */
    const hostCell = k => { const a = String(k).split('.'); return a.length === 5 && a[0] === '5' && a[3] === '0' ? `4.${a[1]}.${a[2]}.${a[4]}` : ''; };
    /** Codice del sito: celle con lo stesso eNB (4G), gNB (5G) o con lo stesso numero tranne l'ultima cifra (2G e 3G) stanno sulla stessa antenna */
    function siteKey(c) {
        const k = cellKey(c);
        if (!k) return '';
        if (c.gen >= 4) return `${c.gen}.${c.mcc}.${c.mnc}.${Math.floor(c.cid / (c.gen === 4 ? 256 : 4096))}`;
        if (c.gen === 3) return `3.${c.mcc}.${c.mnc}.${Math.floor(c.cid / 65536)}.${Math.floor((c.cid % 65536) / 10)}`;
        return `2.${c.mcc}.${c.mnc}.${c.tac}.${Math.floor(c.cid / 10)}`;
    }
    const siteId = key => key.split('.').slice(3).join('-');
    /** Settore: 4G, le tre terzine più usate (1-3, 11-13…, 0-2); negli altri casi il numero della cella */
    const sectorLabel = c => (ok(c.lcid) ? (c.gen === 4 ? `cella ${c.lcid}` : c.gen === 2 || c.gen === 3 ? `cella ${c.lcid % 10}` : `cella ${c.lcid}`) : '');

    /** Cella in uso per la SIM dei dati: quella registrata; con più candidate, quella con il codice noto */
    function pickServing(cells) {
        const reg = cells.filter(c => c.st === 1 && !c.sim);
        return (reg.length ? reg : cells.filter(c => c.st === 1)).sort((a, b) => (ok(b.cid) - ok(a.cid)) || ((ok(b.dbm) ? b.dbm : -200) - (ok(a.dbm) ? a.dbm : -200)))[0] || null;
    }
    const byPower = (a, b) => (ok(b.dbm) ? b.dbm : -999) - (ok(a.dbm) ? a.dbm : -999);
    function normScan(s) {
        const lat = num(s.lat), lon = num(s.lon);
        const pos = ok(lat) && ok(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
        const out = { t: num(s.t), lat: pos ? lat : NaN, lon: pos ? lon : NaN, acc: pos ? num(s.acc) : NaN, spd: num(s.spd), fixAge: num(s.fixAge), net: s.net || '', svc: num(s.svc) || 0, data: num(s.data) };
        out.cells = (s.cells || []).map(normCell).filter(Boolean);
        const main = pickServing(out.cells);
        out.serving = out.svc === 0 || main ? main : null;
        // le vicine non comunicano l'operatore: è lo stesso della cella in uso
        out.cells.forEach(c => { if (!c.mcc && main && !c.sim) { c.plmn = [main.mcc, main.mnc]; } else c.plmn = [c.mcc, c.mnc]; });
        const rest = out.cells.filter(c => c !== main);
        out.other = rest.filter(c => c.st === 1 && (c.sim || (main && c.mcc && c.mcc + c.mnc !== main.mcc + main.mnc)));   // altra SIM
        out.extra = rest.filter(c => c.st === 2 && !out.other.includes(c)).sort(byPower);                                    // aggregate (LTE+, 5G NSA)
        out.neigh = rest.filter(c => !out.other.includes(c) && !out.extra.includes(c)).sort(byPower);
        out.gen = netGen(out.net, main);
        return out;
    }

    // ---------------------------------------------------------------- file del telefono (CellStore.java)
    const cut = s => (s === '' || s === undefined ? null : s);
    function parseScanLine(line) {
        const parts = line.split('|'), h = parts[0].split(',');
        return { t: +h[1], lat: num(h[2]), lon: num(h[3]), acc: num(h[4]), spd: num(h[5]), fixAge: num(h[6]), net: h[7] || '', svc: num(h[8]) || 0, data: num(h[9]),
                 cells: parts.slice(1).filter(Boolean).map(c => c.split(':').map((v, i) => (i === 2 || i === 3 ? cut(v) : v === '' ? null : +v))) };
    }
    /** Righe S (inizio), N (rilevazione), X (segnale perso/tornato), P/R (pausa), F (fine, motivo), E (già in archivio) */
    function parseNative(lines) {
        const o = { startedAt: 0, background: false, settings: {}, scans: [], pauses: [], events: [], finished: false, finishedAt: 0, reason: '' };
        (lines || []).forEach(l => {
            const k = l[0];
            if (k === 'N') { const s = parseScanLine(l); if (ok(s.t)) o.scans.push(s); return; }
            const p = l.split(',');
            if (k === 'S') { o.startedAt = +p[1]; o.background = p[2] === '1'; try { o.settings = JSON.parse(p.slice(3).join(',')); } catch (e) { /* predefinite */ } }
            else if (k === 'X') o.events.push({ t: +p[1], lat: num(p[2]), lon: num(p[3]), kind: p[4] });
            else if (k === 'P') o.pauses.push([+p[1], 0]);
            else if (k === 'R' && o.pauses.length) o.pauses[o.pauses.length - 1][1] = +p[1];
            else if (k === 'F') { o.finished = true; o.finishedAt = +p[1]; o.reason = p[2] || ''; }
        });
        o.pauses.forEach(p => { if (!p[1] && o.finishedAt) p[1] = o.finishedAt; });
        return o;
    }
    // forma compatta per l'archivio: un vettore per rilevazione
    const packNum = (v, d) => (ok(v) ? (d === undefined ? v : +v.toFixed(d)) : null);
    const packScan = s => [s.t, packNum(s.lat, 6), packNum(s.lon, 6), packNum(s.acc, 1), packNum(s.spd, 1), packNum(s.fixAge), s.net || '', s.svc || 0, packNum(s.data), s.cells];
    const unpackScan = a => ({ t: a[0], lat: num(a[1]), lon: num(a[2]), acc: num(a[3]), spd: num(a[4]), fixAge: num(a[5]), net: a[6] || '', svc: a[7] || 0, data: num(a[8]), cells: a[9] || [] });

    // ---------------------------------------------------------------- geometria
    const M_LAT = 111320;
    const mLon = lat => M_LAT * Math.cos(lat * RAD);
    function distanceM(a, b) {
        const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD;
        const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
        return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
    }
    function bearing(a, b) {
        const f1 = a.lat * RAD, f2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
        return (Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / RAD + 360) % 360;
    }
    const ROSE = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
    const compassName = deg => ROSE[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
    function destination(p, deg, m) { return { lat: p.lat + m * Math.cos(deg * RAD) / M_LAT, lon: p.lon + m * Math.sin(deg * RAD) / mLon(p.lat) }; }

    // ---------------------------------------------------------------- archivio per cella (riquadri di 25 m)
    const BIN_M = 25;
    function binKey(lat, lon) {
        const iy = Math.floor(lat * M_LAT / BIN_M), w = mLon((iy + 0.5) * BIN_M / M_LAT);
        return `${iy}_${Math.floor(lon * w / BIN_M)}`;
    }
    const emptyAgg = () => ({ cells: new Map(), radios: new Map() });
    // riquadro: solo somme, così una registrazione eliminata si può togliere con precisione
    // [letture, Σ dBm, Σ lat, Σ lon, Σ TA, n TA, Σ qualità, n, Σ disturbo, n, letture «in uso»]
    function addToBin(rec, s, c, used, sign) {
        const k = binKey(s.lat, s.lon), b = rec.bins[k] || (rec.bins[k] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        b[0] += sign; b[1] += sign * c.dbm; b[2] += sign * s.lat; b[3] += sign * s.lon;
        if (used && ok(c.ta)) { b[4] += sign * c.ta; b[5] += sign; }
        if (ok(c.q)) { b[6] += sign * c.q; b[7] += sign; }
        if (ok(c.snr)) { b[8] += sign * c.snr; b[9] += sign; }
        if (used) b[10] += sign;
        if (b[0] <= 0) delete rec.bins[k];
    }
    const MAX_ACC = 60;   // letture con posizione più incerta: valgono per le statistiche, non per la mappa
    /** La posizione vale per questa lettura? Precisione sufficiente e, in movimento, dato del modem e fix non troppo vecchi */
    function usablePosition(s, c) {
        if (!ok(s.lat) || !(s.acc <= MAX_ACC)) return false;
        const v = ok(s.spd) ? s.spd : 0, late = Math.max(ok(c && c.age) ? c.age : 0, 0) + Math.max(ok(s.fixAge) ? s.fixAge : 0, 0);
        return v * late / 1000 <= 80 && late <= 120000;
    }
    /** Aggiunge una rilevazione (già normalizzata) o la toglie (sign −1); only: solo le celle con un codice che la supera. Restituisce i codici delle celle e dei canali toccati */
    function addScan(agg, s, sign, only) {
        sign = sign === -1 ? -1 : 1;
        const touched = [];
        const main = s.serving;
        s.cells.forEach(c => {
            if (!ok(c.dbm)) return;
            const key = cellKey(c), used = c === main || (s.other || []).includes(c);
            const rk = key ? '' : radioKey(c, c.plmn && c.plmn[0], c.plmn && c.plmn[1]) || hostedKey(c, main);
            if ((!key && !rk) || (only && !only(key || rk))) return;
            const where = usablePosition(s, c), map = key ? agg.cells : agg.radios, id = key || rk;
            let r = map.get(id);
            if (!r) {
                if (sign < 0 || (!key && !where)) return;
                r = { k: id, type: key ? 'c' : 'r', gen: c.gen, mcc: c.plmn ? c.plmn[0] : c.mcc, mnc: c.plmn ? c.plmn[1] : c.mnc, pci: null, arfcn: null, first: s.t, last: s.t, n: 0, used: 0, bins: {} };
                if (key) { r.cid = c.cid; r.site = siteKey(c); }
                map.set(id, r);
            }
            r.n += sign; if (used) r.used += sign;
            if (sign > 0) { r.last = Math.max(r.last, s.t); r.first = Math.min(r.first, s.t); }
            if (ok(c.pci)) r.pci = c.pci;
            if (ok(c.arfcn)) r.arfcn = c.arfcn;
            if (ok(c.tac)) r.tac = c.tac;
            if (c.band) { r.band = c.band; r.mhz = c.mhz; r.freq = ok(c.freq) ? Math.round(c.freq * 10) / 10 : null; }
            if (ok(c.bw)) r.bw = c.bw;
            if (where) {
                addToBin(r, s, c, used, sign);
                // 5G appoggiata al 4G: la cella 5G non ha codice, si ricorda l'antenna 4G con cui lavora
                if (!key && c.gen === 5 && c.st === 2 && main) { const a = siteKey(main); if (a) { r.anchor = r.anchor || {}; r.anchor[a] = Math.max(0, (r.anchor[a] || 0) + sign); } }
            }
            if (r.n <= 0) map.delete(id);
            touched.push(id);
        });
        return touched;
    }
    const binsOf = rec => Object.values(rec.bins).filter(b => b[0] > 0).map(b => ({ lat: b[2] / b[0], lon: b[3] / b[0], dbm: b[1] / b[0], n: b[0], ta: b[5] > 0 ? b[4] / b[5] : NaN, taN: b[5],
                                                                                        q: b[7] > 0 ? b[6] / b[7] : NaN, snr: b[9] > 0 ? b[8] / b[9] : NaN, used: b[10] }));
    /** Punto con il segnale migliore di una cella o di un gruppo di celle */
    const bestBin = recs => [].concat(recs).reduce((a, r) => binsOf(r).reduce((x, b) => (!x || b.dbm > x.dbm ? b : x), a), null);
    /** Il modem comunica davvero il TA? Alcuni Samsung danno sempre 0: si usa solo se compare un valore maggiore di zero */
    function taTrusted(agg) {
        let n = 0;
        agg.cells.forEach(r => { if (r.gen === 4 || r.gen === 2) Object.values(r.bins).forEach(b => { if (b[5] > 0 && b[4] > 0) n++; }); });
        return n >= 2;
    }
    /** Antenne (siti): celle raggruppate per codice del sito */
    function groupSites(agg) {
        const sites = new Map();
        agg.cells.forEach(r => {
            if (!r.site) return;
            let s = sites.get(r.site);
            if (!s) sites.set(r.site, s = { k: r.site, gen: r.gen, mcc: r.mcc, mnc: r.mnc, id: siteId(r.site), cells: [], n: 0, first: Infinity, last: 0, bins: 0 });
            s.cells.push(r); s.n += r.n; s.first = Math.min(s.first, r.first); s.last = Math.max(s.last, r.last); s.bins += Object.keys(r.bins).length;
        });
        sites.forEach(s => s.cells.sort((a, b) => a.cid - b.cid));
        return sites;
    }
    const centroid = rec => { const l = binsOf(rec); return l.length ? { lat: l.reduce((a, b) => a + b.lat, 0) / l.length, lon: l.reduce((a, b) => a + b.lon, 0) / l.length } : null; };
    const REUSE_M = 12000;   // lo stesso PCI sullo stesso canale si riusa a diversi chilometri
    /** Letture «da vicina» (solo canale e PCI) attribuite alla cella nota più vicina con gli stessi valori */
    function neighbourBins(rec, agg, index) {
        if (!ok(num(rec.pci)) || !ok(num(rec.arfcn)) || !rec.mcc) return [];
        const rk = `${rec.gen}.${rec.mcc}.${rec.mnc}.${rec.arfcn}.${rec.pci}`, radio = agg.radios.get(rk);
        if (!radio) return [];
        const mine = index.get(rk) || [rec], here = centroid(rec);
        if (!here) return [];
        const rivals = mine.filter(r => r !== rec).map(centroid).filter(Boolean);
        return binsOf(radio).filter(b => { const d = distanceM(b, here); return d <= REUSE_M && rivals.every(r => distanceM(b, r) > d); });
    }
    function radioIndex(agg) {
        const ix = new Map();
        agg.cells.forEach(r => { if (ok(num(r.pci)) && ok(num(r.arfcn))) { const k = `${r.gen}.${r.mcc}.${r.mnc}.${r.arfcn}.${r.pci}`; if (!ix.has(k)) ix.set(k, []); ix.get(k).push(r); } });
        return ix;
    }

    // ---------------------------------------------------------------- stima della posizione di un'antenna
    const EST_VERSION = 2;
    const EST = {
        sigma: 8,                   // dispersione della potenza attorno alla legge media (dB); cresce se le letture sono più sparse
        corrM: 90,                  // letture più vicine di così non sono indipendenti (ombre degli edifici)
        n: 3.5, nSd: 0.35,          // esponente di attenuazione
        p0Sd: 10,                   // incertezza sulla potenza a 1 km
        p0: { 2: -72, 3: -85, 4: -95, 5: -97 },   // potenza attesa a 1 km a 1800 MHz
        beam: 65, back: 20,         // antenna a settore: apertura a −3 dB (°) e attenuazione massima sul retro (dB)
        near: 80,                   // sotto l'antenna il segnale non cresce più (m)
        maxBins: 160, maxCells: 12, // limiti di calcolo
        odd: 16, oddFar: 22, oddMax: 0.2,   // potenza anomala: scarto dalle letture vicine, scarto dal modello (dB), quota massima
    };
    const AZ = 24, AZ_STEP = 360 / AZ;
    const TA_BIAS = [[-78, 0.15], [0, 0.45], [78, 0.3], [156, 0.1]];   // scarto fisso del TA (modem, riflessioni): uguale per tutte le letture
    const PATTERN = (() => { const t = new Float64Array(AZ); for (let i = 0; i < AZ; i++) { const d = Math.min(i, AZ - i) * AZ_STEP; t[i] = Math.min(EST.back, 12 * (d / EST.beam) ** 2); } return t; })();

    /** Letture del sito in metri attorno a un'origine, sfoltite e con il peso che tiene conto della vicinanza */
    function siteObservations(site, agg, index, useTa) {
        let cells = site.cells.map(rec => ({ rec, bins: binsOf(rec).concat(neighbourBins(rec, agg, index)) })).filter(c => c.bins.length);
        cells.sort((a, b) => b.bins.length - a.bins.length);
        cells = cells.slice(0, EST.maxCells);
        if (!cells.length) return null;
        const best = cells.flatMap(c => c.bins).reduce((a, b) => (b.dbm > a.dbm ? b : a));
        const o = { lat: best.lat, lon: best.lon }, kx = mLon(o.lat);
        const list = cells.map(c => {
            let step = 0, pts = c.bins.map(b => ({ x: (b.lon - o.lon) * kx, y: (b.lat - o.lat) * M_LAT, p: b.dbm, n: b.n, ta: useTa && b.taN ? b.ta : NaN, tn: b.taN || 0 }));
            while (pts.length > EST.maxBins) {   // troppi riquadri: si uniscono a 50, 100, 200 m…
                step = step ? step * 2 : 50;
                const m = new Map();
                pts.forEach(p => { const k = `${Math.floor(p.x / step)}_${Math.floor(p.y / step)}`, g = m.get(k) || { x: 0, y: 0, p: 0, c: 0, n: 0, ta: 0, tn: 0 };
                    g.x += p.x; g.y += p.y; g.p += p.p; g.c++; g.n += p.n; if (ok(p.ta)) { g.ta += p.ta * p.tn; g.tn += p.tn; } m.set(k, g); });
                pts = [...m.values()].map(g => ({ x: g.x / g.c, y: g.y / g.c, p: g.p / g.c, n: g.n, ta: g.tn ? g.ta / g.tn : NaN, tn: g.tn }));
            }
            const N = pts.length, X = new Float64Array(N), Y = new Float64Array(N), P = new Float64Array(N), W = new Float64Array(N), T = new Float64Array(N), WT = new Float64Array(N);
            pts.forEach((p, i) => { X[i] = p.x; Y[i] = p.y; P[i] = p.p; T[i] = ok(p.ta) ? (p.ta + 0.5) * TA_STEP[c.rec.gen] : NaN; });
            for (let i = 0; i < N; i++) {
                let near = 0;
                for (let j = 0; j < N; j++) near += Math.exp(-Math.hypot(X[i] - X[j], Y[i] - Y[j]) / EST.corrM);
                W[i] = 1 / (EST.sigma * EST.sigma * near);
                WT[i] = ok(T[i]) ? Math.min(1, 2 / near) : 0;
            }
            const f = ok(num(c.rec.freq)) && c.rec.freq > 100 ? c.rec.freq : 1800;
            return { k: c.rec.k, gen: c.rec.gen, N, X, Y, P, W, T, WT, hasTa: pts.some(p => ok(p.ta)), mu: EST.p0[c.rec.gen] - 30 * Math.log10(f / 1800), lat: null };
        });
        return { o, kx, list, best, hasTa: list.some(c => c.hasTa) };
    }

    /** Verosimiglianza logaritmica (a meno di una costante) di un'antenna in (x, y); con «want» restituisce anche le direzioni dei settori */
    function logLike(obs, x, y, buf, want) {
        let total = 0, chi = 0;
        const TAS = buf.TA.fill(0);
        const near2 = EST.near * EST.near, ip0 = 1 / (EST.p0Sd * EST.p0Sd), inn = 1 / (EST.nSd * EST.nSd);
        const dirs = want ? [] : null;
        for (const c of obs.list) {
            const N = c.N, L = buf.L, B = buf.B;
            let S0 = 0, S1 = 0, S2 = 0;
            for (let i = 0; i < N; i++) {
                const dx = c.X[i] - x, dy = c.Y[i] - y, d2 = dx * dx + dy * dy, w = c.W[i];
                const l = 5 * Math.log10((d2 + near2) / 1e6);
                L[i] = l; S0 += w; S1 += w * l; S2 += w * l * l;
                let a = Math.atan2(dx, dy); if (a < 0) a += 2 * Math.PI;
                B[i] = Math.round(a / (2 * Math.PI) * AZ) % AZ;
                if (c.WT[i]) {   // tempo di risposta: la strada del segnale non può essere più corta della linea d'aria
                    const d = Math.sqrt(d2);
                    for (let b = 0; b < TA_BIAS.length; b++) { const e = c.T[i] - TA_BIAS[b][0] - d, z = e < 0 ? e / 65 : e / (110 + 0.12 * d); TAS[b] += c.WT[i] * Math.log(0.92 * Math.exp(-0.5 * z * z) + 0.08 * 0.02); }
                }
            }
            const a11 = S0 + ip0, a12 = -S1, a22 = S2 + inn, det = a11 * a22 - a12 * a12;
            let bestJ = Infinity, bestAz = -1, bestP = 0, bestN = 0, sum = 0;
            const J = buf.J;
            for (let az = -1; az < AZ; az++) {   // −1: antenna che irradia in tutte le direzioni
                let T0 = 0, T1 = 0, TT = 0;
                for (let i = 0; i < N; i++) {
                    let yv = c.P[i];
                    if (az >= 0) { let k = B[i] - az; if (k < 0) k += AZ; yv += PATTERN[k]; }
                    const wy = c.W[i] * yv;
                    T0 += wy; T1 += wy * L[i]; TT += wy * yv;
                }
                const b1 = T0 + c.mu * ip0, b2 = -T1 + EST.n * inn;
                const p0 = (b1 * a22 - a12 * b2) / det, n = (a11 * b2 - a12 * b1) / det;
                const j = TT + c.mu * c.mu * ip0 + EST.n * EST.n * inn - b1 * p0 - b2 * n;
                J[az + 1] = j;
                if (j < bestJ) { bestJ = j; bestAz = az; bestP = p0; bestN = n; }
            }
            for (let k = 0; k <= AZ; k++) sum += Math.exp(-0.5 * (J[k] - bestJ)) * (k ? 0.85 / AZ : 0.15);
            total += -0.5 * bestJ + Math.log(sum); chi += bestJ;
            if (want) {
                // direzione affidabile solo se la probabilità si concentra attorno a un valore
                let sx = 0, sy = 0, sw = 0;
                for (let k = 1; k <= AZ; k++) { const w = Math.exp(-0.5 * (J[k] - bestJ)); sx += w * Math.cos((k - 1) * AZ_STEP * RAD); sy += w * Math.sin((k - 1) * AZ_STEP * RAD); sw += w; }
                const r = sw ? Math.hypot(sx, sy) / sw : 0, omni = Math.exp(-0.5 * (J[0] - bestJ)) * 0.15, sect = (sw / AZ) * 0.85;
                const res = new Float64Array(N); for (let i = 0; i < N; i++) { let p = bestP - bestN * L[i]; if (bestAz >= 0) { let k = B[i] - bestAz; if (k < 0) k += AZ; p -= PATTERN[k]; } res[i] = c.P[i] - p; }
                dirs.push({ k: c.k, res, az: bestAz < 0 ? NaN : (Math.atan2(sy, sx) / RAD + 360) % 360, sharp: r * sect / (sect + omni) });
            }
        }
        if (obs.hasTa) { const m = Math.max(...TAS); let s = 0; TA_BIAS.forEach(([, w], b) => { s += w * Math.exp(TAS[b] - m); }); total += m + Math.log(s); }
        return want ? { total, dirs, chi } : total;
    }

    /**
     * Letture con una potenza poco realistica (galleria, telefono coperto): molto diverse da quelle vicine della stessa cella,
     * o lontanissime dal modello. Non contano nella posizione. Restituisce coppie [cella, lettura], dalla più anomala.
     */
    function oddReadings(obs, dirs) {
        const all = [], total = obs.list.reduce((a, c) => a + c.N, 0);
        if (total < 10) return [];
        const abs = dirs.flatMap(d => [...d.res].map(Math.abs)).sort((a, b) => a - b), s = 1.48 * abs[abs.length >> 1], far = Math.max(EST.oddFar, 3.2 * s);
        // Quando il telefono è coperto calano insieme tutte le celle lette in quel punto: si confronta la loro media con i punti attorno.
        // Un ostacolo vero vale anche per i punti vicini, e quindi non risulta anomalo.
        const P = obs.list.flatMap((c, q) => Array.from(c.X, (x, i) => [x, c.Y[i], dirs[q].res[i], q, i]));
        P.forEach(([x, y, v, q, i]) => {
            const here = [], ring = [];
            P.forEach(p => { const d = Math.hypot(p[0] - x, p[1] - y); if (d < 20) here.push(p[2]); else if (d < 130) ring.push(p[2]); });
            ring.sort((m, n) => m - n);
            const g = here.reduce((m, n) => m + n, 0) / here.length, d = ring.length >= 4 ? g - ring[ring.length >> 1] : 0;
            if (Math.abs(v) > far) all.push([q, i, Math.abs(v)]);
            else if (Math.abs(d) > EST.odd / 2 + EST.odd / 2 / Math.sqrt(here.length) && v * d > 0) all.push([q, i, Math.abs(d)]);
        });
        return all.sort((x, y) => y[2] - x[2]).slice(0, Math.floor(total * EST.oddMax));
    }

    /**
     * Stima a griglia, dal largo allo stretto. Generatore: cede il passo dopo ogni riga della griglia, così la pagina
     * resta fluida; il valore finale è la stima (null senza letture con posizione).
     */
    function* estimateSteps(site, agg, o) {
        o = o || {};
        const index = o.index || radioIndex(agg), obs = siteObservations(site, agg, index, o.ta === undefined ? taTrusted(agg) : o.ta);
        if (!obs) return null;
        const maxN = Math.max(...obs.list.map(c => c.N)), buf = { L: new Float64Array(maxN), B: new Int32Array(maxN), J: new Float64Array(AZ + 1), TA: new Float64Array(TA_BIAS.length) };
        const indepOf = () => obs.list.reduce((a, c) => a + c.W.reduce((x, w) => x + w, 0), 0) * EST.sigma * EST.sigma, indep = indepOf();
        // area di ricerca: attorno alle letture, larga quanto può essere lontana l'antenna con il segnale migliore
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, reach = 400;
        obs.list.forEach(c => {
            let top = -999;
            for (let i = 0; i < c.N; i++) { if (c.P[i] > top) top = c.P[i]; x0 = Math.min(x0, c.X[i]); x1 = Math.max(x1, c.X[i]); y0 = Math.min(y0, c.Y[i]); y1 = Math.max(y1, c.Y[i]); }
            reach = Math.max(reach, 1000 * Math.pow(10, (c.mu + 12 - top) / (10 * EST.n)));
        });
        reach = Math.min(reach, 25000);
        // attorno al segnale migliore, non attorno a tutto il percorso: su tratti lunghi l'antenna non è a decine di km
        let ax = Math.max(x0 - reach, -reach - 3000), bx = Math.min(x1 + reach, reach + 3000), ay = Math.max(y0 - reach, -reach - 3000), by = Math.min(y1 + reach, reach + 3000);
        const start = [ax, bx, ay, by], W0 = obs.list.map(c => Float64Array.from(c.W)); let grid = null, odd = null;
        for (let pass = 0; pass < 6; pass++) {
            const G = pass === 0 ? 37 : 27, sx = (bx - ax) / (G - 1), sy = (by - ay) / (G - 1), V = new Float64Array(G * G);
            let top = -Infinity, ti = 0;
            for (let j = 0; j < G; j++) {
                for (let i = 0; i < G; i++) { const v = logLike(obs, ax + i * sx, ay + j * sy, buf); V[j * G + i] = v; if (v > top) { top = v; ti = j * G + i; } }
                yield;
            }
            grid = { G, ax, ay, sx, sy, V, top, x: ax + (ti % G) * sx, y: ay + Math.floor(ti / G) * sy };
            if (pass === 1 && !odd) {   // via le letture poco realistiche, poi si ricomincia senza
                odd = oddReadings(obs, logLike(obs, grid.x, grid.y, buf, true).dirs);
                if (odd.length) { obs.list.forEach((c, q) => c.W.set(W0[q])); odd.forEach(([q, i]) => { obs.list[q].W[i] = 0; }); [ax, bx, ay, by] = start; pass = -1; continue; }
            }
            if (pass < 2) {   // letture più sparse del previsto: pesano meno, e il raggio cresce di conseguenza
                const spread = logLike(obs, grid.x, grid.y, buf, true).chi / Math.max(1, indepOf() - obs.list.length * 1.5);
                if (spread > 1.05) { const k = 1 / Math.min(3, spread); obs.list.forEach(c => { for (let i = 0; i < c.N; i++) c.W[i] *= k; }); for (let i = 0; i < V.length; i++) V[i] = top + (V[i] - top) * k; }
            }
            // riquadro che contiene tutta la probabilità che conta
            let l = G, r = -1, b = G, t = -1;
            for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) if (V[j * G + i] > top - 7) { l = Math.min(l, i); r = Math.max(r, i); b = Math.min(b, j); t = Math.max(t, j); }
            const span = Math.max((r - l) * sx, (t - b) * sy);
            if (pass && ((r - l >= 12 && t - b >= 12) || Math.max(sx, sy) < 8)) break;
            l = Math.max(0, l - 1.5); r += 1.5; b -= 1.5; t += 1.5;
            const nax = ax + l * sx, nbx = ax + r * sx, nay = ay + b * sy, nby = ay + t * sy;
            ax = nax; bx = Math.max(nbx, nax + 60); ay = nay; by = Math.max(nby, nay + 60);
            if (!(span >= 0)) break;
        }
        // posizione più probabile, baricentro della probabilità, raggio al 68% e al 95%
        const { G, V, top } = grid, pts = [];
        let sum = 0;
        for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const w = Math.exp(V[j * G + i] - top); if (w > 1e-6) { pts.push([grid.ax + i * grid.sx, grid.ay + j * grid.sy, w]); sum += w; } }
        const radius = (cx, cy, share, keep) => {
            const s = (keep ? pts.filter(keep) : pts).map(p => [Math.hypot(p[0] - cx, p[1] - cy), p[2]]).sort((a, b) => a[0] - b[0]), all = s.reduce((a, p) => a + p[1], 0);
            let c = 0; for (const [d, w] of s) { c += w; if (c >= share * all) return d; } return s.length ? s[s.length - 1][0] : 0;
        };
        const mx = pts.reduce((a, p) => a + p[0] * p[2], 0) / sum, my = pts.reduce((a, p) => a + p[1] * p[2], 0) / sum;
        // due zone separate (tipico di una strada dritta: l'antenna può stare a destra o a sinistra)?
        let alt = null;
        const near = radius(grid.x, grid.y, 0.35);
        const far = pts.filter(p => Math.hypot(p[0] - grid.x, p[1] - grid.y) > Math.max(2.5 * near, 150));
        if (far.length) {
            const f = far.reduce((a, b) => (b[2] > a[2] ? b : a)), mid = [(f[0] + grid.x) / 2, (f[1] + grid.y) / 2];
            const valley = logLike(obs, mid[0], mid[1], buf), v = Math.log(f[2]);
            const share = far.filter(p => Math.hypot(p[0] - f[0], p[1] - f[1]) < Math.hypot(p[0] - grid.x, p[1] - grid.y)).reduce((a, p) => a + p[2], 0) / sum;
            if (v > -2 && valley - top < v - 0.7 && share > 0.18) alt = { x: f[0], y: f[1], p: share };
        }
        // con una sola zona il baricentro è la scelta con l'errore medio minore; con due vale la più probabile
        const ex = alt ? grid.x : mx, ey = alt ? grid.y : my;
        const at = logLike(obs, ex, ey, buf, true);
        const LL = (x, y) => ({ lat: +(obs.o.lat + y / M_LAT).toFixed(6), lon: +(obs.o.lon + x / obs.kx).toFixed(6) });
        const grain = Math.max(grid.sx, grid.sy) / 2;
        const mine = alt ? p => Math.hypot(p[0] - ex, p[1] - ey) <= Math.hypot(p[0] - alt.x, p[1] - alt.y) : null;   // con due zone il raggio è quello della zona scelta
        const e = Object.assign(LL(ex, ey), { v: EST_VERSION, r68: Math.round(Math.max(30, radius(ex, ey, 0.68, mine), grain)), r95: Math.round(Math.max(50, radius(ex, ey, 0.95, mine), grain)) });
        if (alt) { e.alt = LL(alt.x, alt.y); e.altP = +alt.p.toFixed(2); }
        // da quante parti è stata vista, quante letture indipendenti, con o senza TA
        const seen = new Set();
        let bins = 0, ta = 0;
        obs.list.forEach(c => { for (let i = 0; i < c.N; i++) { seen.add(Math.floor(((Math.atan2(c.X[i] - ex, c.Y[i] - ey) / RAD) + 360) % 360 / 45)); bins++; if (c.WT[i]) ta++; } });
        e.sides = seen.size; e.indep = Math.round(indep); e.bins = bins; e.ta = ta;
        e.az = {}; at.dirs.forEach(d => { if (ok(d.az) && d.sharp > 0.55) e.az[d.k] = Math.round(d.az); });
        e.odd = (odd || []).length;
        if (e.odd) e.oddAt = odd.slice(0, 40).map(([q, i]) => { const c = obs.list[q], p = LL(c.X[i], c.Y[i]); return [p.lat, p.lon, Math.round(c.P[i]), c.k]; });
        e.rel = reliability(e);
        return e;
    }
    /** 0 scarsa … 3 ottima: conta il raggio, da quante parti è stata vista e quante letture indipendenti ci sono */
    function reliability(e) {
        let r = e.r68 <= 120 ? 3 : e.r68 <= 300 ? 2 : e.r68 <= 800 ? 1 : 0;
        if (e.alt) r = Math.min(r, 1);
        if (e.indep < 4 || (e.sides < 2 && !e.ta)) r = Math.min(r, 1);
        if (e.indep < 2) r = 0;
        return r;
    }
    const REL_NAMES = ['scarsa', 'discreta', 'buona', 'ottima'];
    function estimateSite(site, agg, o) { const g = estimateSteps(site, agg, o); let r; do r = g.next(); while (!r.done); return r.value; }

    // ---------------------------------------------------------------- statistiche per giorno
    const pad = n => String(n).padStart(2, '0');
    const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const emptyDay = d => ({ d, ms: { 0: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, lv: [0, 0, 0, 0, 0], n: 0, sum: 0, min: null, max: null, on: 0, off: 0 });
    /** Una rilevazione vale per il tempo passato dalla precedente (al massimo «cap»: a telefono sospeso non si inventa) */
    function dayAdd(day, s, dtMs) {
        const dt = Math.max(0, dtMs || 0), c = s.serving, lost = !c || (s.svc !== 0 && !ok(c.dbm));
        day.ms[lost ? 0 : s.gen || c.gen] = (day.ms[lost ? 0 : s.gen || c.gen] || 0) + dt;
        if (ok(s.data)) { if (s.data > 0) day.on += dt; else day.off += dt; }
        if (!lost && ok(c.dbm)) { day.n++; day.lv[c.lvl]++; day.sum += c.dbm; day.min = day.min === null ? c.dbm : Math.min(day.min, c.dbm); day.max = day.max === null ? c.dbm : Math.max(day.max, c.dbm); }
        return day;
    }
    const PERIODS = { day: 1, week: 7, month: 30, all: Infinity };
    function daySum(days, period, now) {
        const from = ok(PERIODS[period]) ? dayKey(new Date(new Date(now).setHours(12, 0, 0, 0)).getTime() - (PERIODS[period] - 1) * 86400000) : '';
        const o = emptyDay(period);
        days.filter(d => d.d >= from).forEach(d => {
            Object.keys(d.ms).forEach(k => { o.ms[k] = (o.ms[k] || 0) + d.ms[k]; });
            d.lv.forEach((n, i) => { o.lv[i] += n; }); o.n += d.n; o.sum += d.sum; o.on += d.on; o.off += d.off;
            if (d.min !== null && (o.min === null || d.min < o.min)) o.min = d.min;
            if (d.max !== null && (o.max === null || d.max > o.max)) o.max = d.max;
        });
        o.weak = o.lv[0] + o.lv[1]; o.avg = o.n ? o.sum / o.n : NaN; o.total = Object.values(o.ms).reduce((a, b) => a + b, 0);
        return o;
    }

    // ---------------------------------------------------------------- cronologia
    /** Eventi tra due rilevazioni: cambio di cella, cambio di rete (2G…5G), segnale perso o tornato. «prev» è lo stato precedente */
    function changes(prev, s) {
        const c = s.serving, key = c ? cellKey(c) : '', lost = !c, out = [];
        const base = { t: s.t, lat: packNum(s.lat, 6), lon: packNum(s.lon, 6), gen: s.gen || 0, net: s.net || '', key, band: c ? c.band : '', pci: c ? packNum(c.pci) : null, dbm: c ? packNum(c.dbm) : null };
        if (prev) {
            if (lost && !prev.lost) out.push(Object.assign({ kind: 'lost' }, base));
            else if (!lost && prev.lost) out.push(Object.assign({ kind: 'back', after: prev.lostAt ? s.t - prev.lostAt : null }, base));
            else if (!lost && key && prev.key && key !== prev.key) out.push(Object.assign({ kind: 'cell', from: prev.key }, base));
            else if (!lost && s.gen && prev.gen && s.gen !== prev.gen) out.push(Object.assign({ kind: 'net', from: prev.gen }, base));
        } else if (!lost && key) out.push(Object.assign({ kind: 'cell', from: '' }, base));
        return { events: out, state: { key: key || (prev && !lost ? prev.key : ''), gen: s.gen || (prev ? prev.gen : 0), lost, lostAt: lost ? (prev && prev.lost ? prev.lostAt : s.t) : 0 } };
    }

    // ---------------------------------------------------------------- registrazioni
    /** Traccia leggera per la mappa: [ora, lat, lon, gen, dBm, qualità, disturbo, indice della cella]; lat null = senza posizione */
    /** Tracciato leggero: [ora, lat, lon, rete, dBm, qualità, disturbo, cella] e, se c'è il 5G aggiunto al 4G, i suoi dBm */
    function sessionPath(scans) {
        const keys = [], ix = new Map(), path = [];
        scans.forEach(s => {
            const c = s.serving, k = c ? cellKey(c) : '';
            if (k && !ix.has(k)) { ix.set(k, keys.length); keys.push(k); }
            const where = ok(s.lat) && s.acc <= 2 * MAX_ACC;
            path.push([s.t, where ? packNum(s.lat, 6) : null, where ? packNum(s.lon, 6) : null, c ? c.gen : 0, c ? packNum(c.dbm) : null, c ? packNum(c.q) : null, c ? packNum(c.snr) : null, k ? ix.get(k) : -1]);
            const nr = c && c.gen === 4 && (s.extra || []).find(x => x.gen === 5 && ok(x.dbm));
            if (nr) path[path.length - 1].push(packNum(nr.dbm));
        });
        return { keys, path };
    }
    function sessionSummary(scans) {
        let km = 0, last = null, n = 0, sum = 0, min = NaN, max = NaN, lost = 0;
        const cells = new Set(), sites = new Set();
        scans.forEach(s => {
            const c = s.serving;
            if (!c) lost++;
            else { const k = cellKey(c); if (k) { cells.add(k); sites.add(siteKey(c)); } if (ok(c.dbm)) { n++; sum += c.dbm; min = ok(min) ? Math.min(min, c.dbm) : c.dbm; max = ok(max) ? Math.max(max, c.dbm) : c.dbm; } }
            if (ok(s.lat) && s.acc <= MAX_ACC) { if (last) { const d = distanceM(last, s); if (d > Math.max(15, s.acc)) { km += d / 1000; last = s; } } else last = s; }
        });
        return { scans: scans.length, km: +km.toFixed(2), cells: cells.size, sites: sites.size, avg: n ? Math.round(sum / n) : null, min: packNum(min), max: packNum(max), lost };
    }

    // ---------------------------------------------------------------- mappa della copertura a esagoni
    const HEX_BY_ZOOM = z => (z >= 16 ? 40 : z >= 15 ? 60 : z >= 14 ? 100 : z >= 13 ? 200 : z >= 12 ? 400 : z >= 11 ? 800 : z >= 10 ? 1600 : z >= 9 ? 3200 : 6400);
    /** Celle dell'archivio → esagoni con la potenza media della cella in uso. o: { size (m), ref (lat), plmn, gen, bounds } */
    function hexes(agg, o) {
        const size = o.size, ref = ok(o.ref) ? o.ref : 42, kx = mLon(ref), dx = size * Math.sqrt(3), dy = size * 1.5, map = new Map(), B = o.bounds;
        // o.list: letture già scelte { gen, lat, lon, dbm, n } (operatore, rilevamento), altrimenti tutto l'archivio
        (o.list ? [0] : [...agg.cells.values()]).forEach(r => {
            if (r && ((o.plmn && r.mcc + r.mnc !== o.plmn) || (o.gen && r.gen !== o.gen))) return;
            (r ? binsOf(r) : o.list).forEach(b => {
                const gen = r ? r.gen : b.gen; if (!r) { if (o.gen && gen !== o.gen) return; b = { lat: b.lat, lon: b.lon, dbm: b.dbm, used: b.n }; }
                if (!b.used || (B && (b.lat < B.s || b.lat > B.n || b.lon < B.w || b.lon > B.e))) return;
                const x = b.lon * kx, y = b.lat * M_LAT;
                // esagono più vicino: si confrontano le due righe possibili
                const j0 = Math.floor(y / dy); let bi = 0, bj = 0, bd = Infinity;
                for (let j = j0; j <= j0 + 1; j++) { const off = j & 1 ? dx / 2 : 0, i = Math.round((x - off) / dx), d = (i * dx + off - x) ** 2 + (j * dy - y) ** 2; if (d < bd) { bd = d; bi = i; bj = j; } }
                const k = bi + '|' + bj; let h = map.get(k);
                if (!h) map.set(k, h = { i: bi, j: bj, g: {} });
                const g = h.g[gen] || (h.g[gen] = [0, 0]);
                g[0] += b.used; g[1] += b.used * b.dbm;
            });
        });
        return [...map.values()].map(h => {
            const [gen, g] = Object.entries(h.g).sort((a, b) => b[1][0] * (b[0] === '5' ? 1.5 : 1) - a[1][0] * (a[0] === '5' ? 1.5 : 1))[0], cx = h.i * dx + (h.j & 1 ? dx / 2 : 0), cy = h.j * dy, dbm = g[1] / g[0], pts = [];
            for (let k = 0; k < 6; k++) pts.push([(cy + size * Math.cos(k * Math.PI / 3)) / M_LAT, (cx + size * Math.sin(k * Math.PI / 3)) / kx]);
            return { lat: cy / M_LAT, lon: cx / kx, gen: +gen, dbm, n: g[0], lvl: level(+gen, dbm), pts };
        });
    }

    // ---------------------------------------------------------------- esportazioni e archivio
    const xml = x => String(x === null || x === undefined ? '' : x).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
    const csvCell = v => { const s = v === null || v === undefined || (typeof v === 'number' && !ok(v)) ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const ROLE = { 0: 'vicina', 1: 'in uso', 2: 'aggregata' };
    const CSV_HEAD = ['ora', 'lat', 'lon', 'precisione_m', 'velocita_ms', 'rete', 'ruolo', 'tecnologia', 'mcc', 'mnc', 'tac', 'cella', 'sito', 'numero_cella', 'pci', 'canale', 'banda', 'potenza_dbm', 'qualita_db', 'disturbo_db', 'rssi_dbm', 'cqi', 'ta', 'eta_ms'];
    function scansToCsv(scans) {
        const rows = [CSV_HEAD.join(',')];
        scans.forEach(s => {
            const h = [new Date(s.t).toISOString(), packNum(s.lat, 6), packNum(s.lon, 6), packNum(s.acc, 1), packNum(s.spd, 1), s.net];
            if (!s.cells.length) rows.push(h.concat(['nessun segnale']).concat(Array(17).fill('')).map(csvCell).join(','));
            s.cells.forEach(c => rows.push(h.concat([ROLE[c.st] || 'vicina', TECH[c.gen], c.plmn ? c.plmn[0] : c.mcc, c.plmn ? c.plmn[1] : c.mnc, c.tac, c.cid, ok(c.enb) ? c.enb : '', ok(c.lcid) ? c.lcid : '', c.pci, c.arfcn, c.band, c.dbm, c.q, c.snr, c.rssi, c.cqi, c.ta, c.age]).map(csvCell).join(',')));
        });
        return rows.join('\n') + '\n';
    }
    /** Antenne in KML: punto con i dati e cerchio dell'errore */
    function sitesToKml(list, name) {
        const ring = (p, r) => { const a = []; for (let k = 0; k <= 36; k++) { const q = destination(p, k * 10, r); a.push(`${q.lon.toFixed(6)},${q.lat.toFixed(6)},0`); } return a.join(' '); };
        return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(name || 'Antenne SkyGuardian')}</name>
<Style id="c"><LineStyle><color>ff907e0e</color><width>1.5</width></LineStyle><PolyStyle><color>33907e0e</color></PolyStyle></Style>
${list.map(a => `<Placemark><name>${xml(a.title)}</name><description>${xml(a.text)}</description><Point><coordinates>${a.lon.toFixed(6)},${a.lat.toFixed(6)},0</coordinates></Point></Placemark>${a.r ? `
<Placemark><name>${xml(a.title)}: errore ±${a.r} m</name><styleUrl>#c</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring(a, a.r)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>` : ''}`).join('\n')}
</Document></kml>\n`;
    }
    const sitesToGeoJson = list => JSON.stringify({ type: 'FeatureCollection', features: list.map(a => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [+a.lon.toFixed(6), +a.lat.toFixed(6)] }, properties: Object.assign({ nome: a.title, errore_m: a.r || null }, a.props) })) }, null, 1);

    const ARCHIVE_TYPE = 'skyguardian-reti-mobili', ARCHIVE_V = 1;
    /** Controlla un archivio importato e tiene solo ciò che ha la forma giusta (testi puliti, numeri finiti) */
    function readArchive(text) {
        let j;
        try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { throw new Error('Il file non è un archivio JSON leggibile.'); }
        if (!j || j.type !== ARCHIVE_TYPE) throw new Error('Questo file non è un archivio «Reti mobili» di SkyGuardian.');
        if (!(j.v <= ARCHIVE_V)) throw new Error('Archivio creato da una versione più recente: aggiorna SkyGuardian.');
        const arr = x => (Array.isArray(x) ? x : []), n = v => (ok(num(v)) ? num(v) : null), t = (v, l) => String(v === null || v === undefined ? '' : v).slice(0, l || 60);
        const KEY = /^[2-5]\.\d{3}\.\d{2,3}(\.\d+){1,2}$/;
        const pos = o => o && ok(num(o.lat)) && ok(num(o.lon)) && Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180;
        const cells = arr(j.cells).filter(r => r && KEY.test(r.k) && (r.type === 'c' || r.type === 'r') && TECH[r.gen] && r.bins && typeof r.bins === 'object').map(r => {
            const bins = {};
            Object.keys(r.bins).forEach(k => { const b = r.bins[k]; if (/^-?\d+_-?\d+$/.test(k) && Array.isArray(b) && b.length === 11 && b.every(v => ok(v)) && b[0] > 0 && Math.abs(b[2] / b[0]) <= 90 && Math.abs(b[3] / b[0]) <= 180) bins[k] = b.slice(); });
            const o = { k: r.k, type: r.type, gen: +r.gen, mcc: t(r.mcc, 3), mnc: t(r.mnc, 3), pci: n(r.pci), arfcn: n(r.arfcn), first: n(r.first) || 0, last: n(r.last) || 0, n: n(r.n) || 0, used: n(r.used) || 0, band: t(r.band, 6), mhz: n(r.mhz), freq: n(r.freq), bins };
            if (ok(num(r.tac))) o.tac = +r.tac;
            if (ok(num(r.bw))) o.bw = +r.bw;
            if (r.type === 'c') { o.cid = n(r.cid); o.site = KEY.test(r.site) || /^[2-5](\.\d+)+$/.test(r.site) ? r.site : ''; }
            if (r.anchor && typeof r.anchor === 'object') { o.anchor = {}; Object.keys(r.anchor).forEach(k => { if (/^[2-5](\.\d+)+$/.test(k) && ok(num(r.anchor[k]))) o.anchor[k] = +r.anchor[k]; }); }
            return o;
        });
        const sites = arr(j.sites).filter(r => r && /^[2-5](\.\d+)+$/.test(r.k)).map(r => { const o = { k: r.k, name: t(r.name, 40), op: t(r.op, 40) }; if (pos(r.fix)) o.fix = { lat: +r.fix.lat, lon: +r.fix.lon, src: t(r.fix.src, 12), ref: t(r.fix.ref, 40), t: n(r.fix.t) || 0 }; return o; });
        const sessions = arr(j.sessions).filter(r => r && /^c\d+$/.test(r.id) && ok(num(r.startedAt))).map(r => ({
            id: r.id, name: t(r.name, 80), startedAt: +r.startedAt, endedAt: n(r.endedAt) || +r.startedAt, background: !!r.background, reason: t(r.reason, 20), summary: r.summary && typeof r.summary === 'object' ? Object.fromEntries(Object.entries(r.summary).filter(([, v]) => v === null || ok(v))) : {},
            keys: arr(r.keys).filter(k => KEY.test(k)), path: arr(r.path).filter(p => Array.isArray(p) && (p.length === 8 || p.length === 9) && p.every(v => v === null || ok(v))), events: arr(r.events).filter(e => e && ok(num(e.t))).map(e => ({ t: +e.t, lat: n(e.lat), lon: n(e.lon), kind: e.kind === 'back' ? 'back' : 'lost' })), imported: true }));
        const days = arr(j.days).filter(d => d && /^\d{4}-\d\d-\d\d$/.test(d.d) && Array.isArray(d.lv) && d.lv.length === 5 && d.ms).map(d => { const o = emptyDay(d.d); Object.keys(o.ms).forEach(k => { o.ms[k] = n(d.ms[k]) || 0; }); o.lv = d.lv.map(v => n(v) || 0); ['n', 'sum', 'on', 'off'].forEach(k => { o[k] = n(d[k]) || 0; }); o.min = n(d.min); o.max = n(d.max); return o; });
        const speed = arr(j.speed).filter(r => r && ok(num(r.t))).map(r => ({ t: +r.t, mode: r.mode === 'light' ? 'light' : 'full', down: n(r.down), up: n(r.up), ping: n(r.ping), jitter: n(r.jitter), bytes: n(r.bytes), via: t(r.via, 12), net: t(r.net, 20), band: t(r.band, 6), dbm: n(r.dbm), key: KEY.test(r.key) ? r.key : '', lat: n(r.lat), lon: n(r.lon) }));
        const log = arr(j.log).filter(r => r && ok(num(r.t)) && ['cell', 'net', 'lost', 'back'].includes(r.kind)).map(r => ({ t: +r.t, kind: r.kind, lat: n(r.lat), lon: n(r.lon), gen: n(r.gen) || 0, net: t(r.net, 20), key: KEY.test(r.key) ? r.key : '', from: typeof r.from === 'number' ? r.from : KEY.test(r.from) ? r.from : '', band: t(r.band, 6), pci: n(r.pci), dbm: n(r.dbm), after: n(r.after) }));
        return { cells, sites, sessions, days, speed, log, exportedAt: n(j.exportedAt) || 0, device: t(j.device, 40) };
    }

    // ---------------------------------------------------------------- fonti online (solo su richiesta dell'utente)
    /** Tralicci e antenne di OpenStreetMap nel riquadro: si invia solo la zona della mappa */
    function overpassQuery(b) {
        const box = [b.s, b.w, b.n, b.e].map(v => v.toFixed(4)).join(',');
        return `[out:json][timeout:25];(nwr["tower:type"="communication"](${box});nwr["communication:mobile_phone"="yes"](${box});nwr["man_made"="communications_tower"](${box});nwr["telecom"="antenna"](${box}););out center tags 300;`;
    }
    function parseOverpass(j) {
        return ((j && j.elements) || []).map(e => {
            const lat = num(e.lat !== undefined ? e.lat : e.center && e.center.lat), lon = num(e.lon !== undefined ? e.lon : e.center && e.center.lon), g = e.tags || {};
            return ok(lat) && ok(lon) ? { id: `${e.type}/${e.id}`, lat, lon, operator: String(g.operator || '').slice(0, 60), height: String(g.height || '').slice(0, 10), kind: g.man_made === 'mast' ? 'palo' : g.man_made === 'tower' || g.man_made === 'communications_tower' ? 'torre' : 'antenna',
                                          name: String(g.name || g.ref || '').slice(0, 60), mobile: g['communication:mobile_phone'] === 'yes' } : null;
        }).filter(Boolean);
    }
    const RADIO_NAME = { 2: 'GSM', 3: 'UMTS', 4: 'LTE', 5: 'NR' };
    function openCellIdUrl(r, key) {
        return `https://opencellid.org/cell/get?key=${encodeURIComponent(key)}&mcc=${+r.mcc}&mnc=${+r.mnc}&lac=${+r.tac || 0}&cellid=${r.cid}&radio=${RADIO_NAME[r.gen]}&format=json`;
    }
    function parseOpenCellId(j) {
        if (!j || j.error || !ok(num(j.lat)) || !ok(num(j.lon))) return { error: String((j && (j.error || j.message)) || 'cella non presente nell\'archivio').slice(0, 120) };
        return { lat: +j.lat, lon: +j.lon, r: ok(num(j.range)) ? Math.round(+j.range) : null, samples: ok(num(j.samples)) ? +j.samples : null };
    }
    /** beaconDB (formato Ichnaea): si invia la cella cercata, senza ripiego sull'indirizzo IP */
    function beaconDbBody(r) {
        const c = { radioType: { 2: 'gsm', 3: 'wcdma', 4: 'lte', 5: 'nr' }[r.gen], mobileCountryCode: +r.mcc, mobileNetworkCode: +r.mnc, locationAreaCode: +r.tac || 0, cellId: r.cid };
        if (ok(num(r.pci)) && r.gen >= 3) c.psc = +r.pci;
        return { considerIp: false, fallbacks: { ipf: false, lacf: false }, cellTowers: [c] };
    }
    function parseBeaconDb(j) {
        if (!j || j.error || !j.location || !ok(num(j.location.lat)) || !ok(num(j.location.lng))) return { error: j && j.error && +j.error.code === 404 ? 'cella non presente nell\'archivio' : String((j && j.error && j.error.message) || 'risposta non valida').slice(0, 120) };
        if (j.fallback) return { error: 'cella non presente nell\'archivio' };   // posizione ricavata dall'IP o dalla zona: non è la cella
        return { lat: +j.location.lat, lon: +j.location.lng, r: num(j.accuracy) > 0 ? Math.round(+j.accuracy) : null };
    }

    // ---------------------------------------------------------------- prova di velocità
    /** Campioni [ms, byte totali] → Mbit/s: si esclude la partenza (primo quarto del tempo) */
    function throughput(samples) {
        if (samples.length < 2) return NaN;
        const t0 = samples[0][0], t1 = samples[samples.length - 1][0], cutAt = t0 + (t1 - t0) * 0.25;
        let i = samples.findIndex(x => x[0] >= cutAt);
        if (i < 0 || i >= samples.length - 1) i = 0;
        const a = samples[i], b = samples[samples.length - 1];
        return b[0] > a[0] ? (b[1] - a[1]) * 8 / (b[0] - a[0]) / 1000 : NaN;
    }
    const median = l => { const a = l.filter(ok).sort((x, y) => x - y), m = a.length >> 1; return !a.length ? NaN : a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
    const jitterOf = l => { const a = l.filter(ok); return a.length < 2 ? NaN : a.slice(1).reduce((s, v, i) => s + Math.abs(v - a[i]), 0) / (a.length - 1); };

    // ---------------------------------------------------------------- segnale lungo un percorso GPS
    /**
     * Riga del segnale salvata nei percorsi: [ora, gen, dBm, qualità, disturbo, MCC, MNC, cella, PCI, canale, rete].
     * gen 0: in quel punto non c'era segnale (c null)
     */
    const trackSignal = a => {
        if (!a || !ok(num(a[0]))) return null;
        const c = num(a[1]) > 0 ? normCell([a[1], 1, a[5], a[6], null, a[7], a[8], a[9], null, null, a[2], a[3], a[4]]) : null;
        return num(a[1]) > 0 && !c ? null : { t: +a[0], net: a[10] || '', c };
    };
    /** Riga «C» scritta dal telefono (CellCalc.trackLine) → riga del segnale */
    const parseTrackLine = l => { const p = l.split(','); return p[0] === 'C' && p.length >= 12 ? p.slice(1, 12).map((v, i) => (i === 5 || i === 6 || i === 10 ? v : v === '' ? null : +v)) : null; };
    /** Lettura del segnale più vicina a un istante (entro maxAge ms) in un elenco ordinato per ora */
    function signalAt(list, t, maxAge) {
        if (!list || !list.length) return null;
        let lo = 0, hi = list.length - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t) lo = m + 1; else hi = m; }
        const b = lo > 0 && Math.abs(list[lo - 1].t - t) <= Math.abs(list[lo].t - t) ? list[lo - 1] : list[lo];
        return Math.abs(b.t - t) <= (maxAge || 30000) ? b : null;
    }

    /** Cinque colori dal rosso al verde del tema (rgb: nome → [r, g, b]), sempre insieme al nome del livello */
    function levelColors(rgb) {
        const mix = (a, b, k) => `rgb(${a.map((v, i) => Math.round(v * (1 - k) + b[i] * k)).join(',')})`, r = rgb('red-500'), a = rgb('amber-400'), e = rgb('emerald-500');
        return [mix(r, r, 0), mix(r, a, 0.5), mix(a, a, 0), mix(a, e, 0.55), mix(e, e, 0)];
    }

    const api = {
        levelColors, dayKey, emptyDay, dayAdd, daySum, PERIODS, changes, sessionPath, sessionSummary, hexes, HEX_BY_ZOOM, scansToCsv, CSV_HEAD, sitesToKml, sitesToGeoJson, ARCHIVE_TYPE, ARCHIVE_V, readArchive,
        overpassQuery, parseOverpass, openCellIdUrl, parseOpenCellId, beaconDbBody, parseBeaconDb, throughput, median, jitterOf, trackSignal, parseTrackLine, signalAt, bestBin, coverage, COVERAGE, COVERAGE_COLORS,
        EST, EST_VERSION, LTE_BANDS, NR_BANDS, LEVEL_NAMES, LIMITS, SCALE, Q_LIMITS, SNR_LIMITS, POWER_NAME, QUAL_NAME, SNR_NAME, TECH, NETS, REL_NAMES, BIN_M, MAX_ACC, TA_STEP,
        bandLte, bandNr, bandWcdma, bandGsm, bandOf, nrFreq, level, qLevel, snrLevel, asu, powerPw, taRange, operator, netLabel, netGen, netText,
        normCell, normScan, pickServing, cellKey, radioKey, hostedKey, hostCell, siteKey, siteId, sectorLabel, parseScanLine, parseNative, packScan, unpackScan,
        distanceM, bearing, compassName, destination, binKey, emptyAgg, addScan, usablePosition, binsOf, taTrusted, groupSites, neighbourBins, radioIndex, siteObservations, logLike,
        estimateSteps, estimateSite, oddReadings, reliability,
    };
    return api;
});
