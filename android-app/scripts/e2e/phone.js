// Finto telefono per le prove di «Reti mobili» nel browser: plugin Cells con letture, file e impostazioni. Dati inventati.
// Si usa da cells.js (Node + Playwright) con page.addInitScript(phone, opzioni).
module.exports = function phone(o) {
    o = o || {};
    const M = 111320, LAT = 37.9, LON = 14.05, KX = M * Math.cos(LAT * Math.PI / 180), rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const towers = [{ enb: 123456, x: -950, y: 750, pci: 268, az: 20 }, { enb: 123470, x: 2350, y: 420, pci: 411, az: 80 }, { enb: 123502, x: -2900, y: -1700, pci: 86, az: 60 }, { enb: 123518, x: -350, y: 3050, pci: 150, az: 0 }];
    const roads = [[-6000, -1500], [-3500, -900], [-1800, -1300], [0, -700], [700, 300], [-300, 1500], [-1500, 1800], [-2000, 700], [-1200, -200], [0, -700], [1700, -1000], [3200, -200], [3000, 1500], [1500, 2400], [-500, 2500], [-2000, 2500]];
    const at = m => { let k = 0; while (k < roads.length - 1) { const [a, b] = [roads[k], roads[k + 1]], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (m <= d) return [a[0] + (b[0] - a[0]) * m / d, a[1] + (b[1] - a[1]) * m / d]; m -= d; k++; } return roads[roads.length - 1]; };
    const power = (t, s, x, y, mhz) => { const d = Math.hypot(t.x - x, t.y - y), b = Math.atan2(x - t.x, y - t.y) * 180 / Math.PI, off = Math.abs(((b - t.az - s * 120 + 540) % 360 + 360) % 360 - 180); return Math.round(-90 - (mhz > 1000 ? 8 : 0) - 35 * Math.log10(Math.max(60, d) / 1000) - Math.min(20, 12 * (off / 65) ** 2) + (rnd() - 0.5) * 6); };
    const cell = a => a.map(v => (v === null || v === undefined ? '' : v)).join(':');
    const line = (t, x, y, more) => {
        const list = []; towers.forEach(w => [0, 1, 2].forEach(s => [[1350, 1800, 1], [6400, 800, 11]].forEach(([ch, mhz, base]) => list.push({ w, s, ch, mhz, lc: base + s, p: power(w, s, x, y, mhz) }))));
        list.sort((a, b) => b.p - a.p);
        const on = list[0], d = Math.hypot(on.w.x - x, on.w.y - y), cells = [cell([4, 1, 222, 99, 3471, on.w.enb * 256 + on.lc, on.w.pci + on.s, on.ch, on.mhz > 1000 ? 3 : 20, on.mhz > 1000 ? 20000 : 10000, on.p, -10 - Math.round(rnd() * 3), 8 + Math.round(rnd() * 6), on.p + 29, 9, o.noTa ? null : Math.floor(d / 78.07), null, null, null, 400, 0])];
        list.slice(1, 14).filter(c => c.p > -122).forEach(c => cells.push(cell([4, 0, null, null, null, null, c.w.pci + c.s, c.ch, c.mhz > 1000 ? 3 : 20, null, c.p, -14, null, null, null, null, null, null, null, 400, 0])));
        // nr: 'bare' = telefoni che del 5G aggiunto danno solo la potenza
        if (o.nr) cells.push(cell([5, 2, null, null, null, null, ...(o.nr === 'bare' ? [null, null, null] : [501, 636666, 78]), null, on.p - 3, -11, 14, null, null, null, null, null, null, 400, 0]));
        if (more) cells.push(more);
        return `N,${t},${(LAT + y / M).toFixed(7)},${(LON + x / KX).toFixed(7)},6.0,9.5,300,${o.nr ? 'NR_NSA' : 'LTE_CA'},0,1|${cells.join('|')}`;
    };
    const lost = (t, x, y) => `N,${t},${(LAT + y / M).toFixed(7)},${(LON + x / KX).toFixed(7)},6.0,9.5,300,,1,0`;
    /** File di un rilevamento: n letture ogni 15 s lungo la strada */
    const file = (t0, n, end, gap) => { const l = [`S,${t0},1,{"everyS":15}`]; for (let i = 0; i < n; i++) { const [x, y] = at(i * 130), t = t0 + (i + 1) * 15000; if (gap && i === gap) l.push(`X,${t},${(LAT + y / M).toFixed(7)},${(LON + x / KX).toFixed(7)},lost`); l.push(gap && i >= gap && i < gap + 5 ? lost(t, x, y) : line(t, x, y)); if (gap && i === gap + 5) l.push(`X,${t},${(LAT + y / M).toFixed(7)},${(LON + x / KX).toFixed(7)},back`); } if (end) l.push(`F,${t0 + n * 15000 + 3000},${end}`); return l; };
    const P = window.__phone = { calls: [], files: {}, step: 0, where: [-700, -950], on: {}, live: null, line, file, at, lost,
        st: { ignoringBatteryOptimizations: !!o.exempt, backgroundRestricted: false, powerSaveMode: false, saverLevel: 0, locationPowerSaveMode: 0, manufacturer: 'samsung', model: 'Modello Demo', sdk: 34, notifications: true, battery: 72, charging: false, available: o.available !== false, active: false, paused: false, background: false, linked: false, startedAt: 0, elapsed: 0, settings: '{}', size: 0, count: 0, still: false, link: false, locationPermission: o.permission !== false, coarse: false, phonePermission: false, motionSensor: true },
        emit(ev, d) { (P.on[ev] || []).forEach(f => f(d || {})); },
        reading(l) { P.emit('reading', { line: l || line(Date.now(), ...P.where), fresh: true, permission: P.st.locationPermission, locationOn: o.locationOn !== false, operator: 'Operatore Demo', simOperator: 'Operatore Demo', roaming: false, ca: true, dataState: 2, dataActivity: 3, sdk: 34 }); } };
    if (o.past && window.name !== 'visto') P.files['cells-pending-1.csv'] = file(Date.now() - 26 * 3600000, o.past, 'notification', o.gap || 0);
    // percorso GPS finito ad app chiusa, con il segnale ogni 10 s (o.track = secondi)
    if (o.track) {
        const t0 = Date.now() - 7200000, l = P.track = [`S,${t0},1,{"profile":"car"}`];
        for (let i = 0; i <= o.track; i += 2) { const [x, y] = at(i * 12); l.push(`T,${t0 + i * 1000},${(LAT + y / M).toFixed(7)},${(LON + x / KX).toFixed(7)},5,12,0.3,600,640,3,,20,,0`); if (i % 10 === 0) { const c = line(0, x, y).split('|')[1].split(':'), dead = i > o.track * 0.6 && i < o.track * 0.7; l.push(dead ? `C,${t0 + i * 1000},0,,,,,,,,,` : `C,${t0 + i * 1000},4,${c[10]},${c[11]},${c[12]},222,99,${c[5]},${c[6]},${c[7]},LTE_CA`); } }
        l.push(`F,${t0 + o.track * 1000}`);
    }
    if (o.current) { const t0 = Date.now() - o.current * 15000 - 2000; P.files['cells-current.csv'] = file(t0, o.current); Object.assign(P.st, { active: true, background: true, startedAt: t0, elapsed: Date.now() - t0 }); P.step = o.current; P.where = at(o.current * 130); }
    window.name = 'visto';   // dopo un ricaricamento della pagina il telefono non ha più file da salvare
    const S = () => Object.assign({}, P.st, { pending: Object.keys(P.files).filter(n => n !== 'cells-current.csv' || !P.st.active), elapsed: P.st.active ? Date.now() - P.st.startedAt : 0 });
    const calls = (n, f) => async a => { P.calls.push([n, a]); return f ? f(a || {}) : undefined; };
    const Cells = {
        addListener: async (ev, f) => { (P.on[ev] = P.on[ev] || []).push(f); return { remove() {} }; },
        startLive: calls('startLive', a => { if (a.ask) P.st.locationPermission = true; clearInterval(P.live); if (P.st.locationPermission && P.st.available) { P.live = setInterval(() => P.reading(), a.everyMs); setTimeout(() => P.reading(), 30); } return { locationPermission: P.st.locationPermission, coarse: false }; }),
        stopLive: calls('stopLive', () => { clearInterval(P.live); P.live = null; }), status: calls('status', S), powerStatus: calls('powerStatus', S), saveSettings: calls('saveSettings'),
        start: calls('start', a => { const t = Date.now(); Object.assign(P.st, { active: true, paused: false, background: !!a.background, startedAt: t, settings: JSON.stringify(a.settings) }); P.files['cells-current.csv'] = [`S,${t},${a.background ? 1 : 0},${JSON.stringify(a.settings)}`]; return S(); }),
        pause: calls('pause', () => { P.st.paused = true; P.files['cells-current.csv'].push(`P,${Date.now()}`); return S(); }), resume: calls('resume', () => { P.st.paused = false; P.files['cells-current.csv'].push(`R,${Date.now()}`); return S(); }),
        stop: calls('stop', () => { P.st.active = false; P.files['cells-current.csv'].push(`F,${Date.now()},page`); return S(); }),
        readFile: calls('readFile', a => { const all = (P.files[a.name] || []).map(x => x + '\n'); let pos = 0, i = 0; while (i < all.length && pos < a.offset) pos += all[i++].length; const part = all.slice(i, i + 700); return { lines: part.map(x => x.trim()), next: pos + part.join('').length, more: i + part.length < all.length, size: all.join('').length }; }),
        discardFile: calls('discardFile', a => { delete P.files[a.name]; }), wipe: calls('wipe', () => { P.files = {}; return { ok: true }; }),
        requestPhone: calls('requestPhone', () => { P.st.phonePermission = true; return { granted: true }; }), networkInfo: calls('networkInfo', () => ({ type: o.net || 'cellular', vpn: false, metered: (o.net || 'cellular') === 'cellular', downKbps: 84000, upKbps: 21000 })),
        phoneInfo: calls('phoneInfo', () => ({ manufacturer: 'samsung', model: 'Modello Demo', android: '14', sdk: 34, patch: '2026-12-01', soc: 'SoC Demo', radio: 'XYZ.1.0', phonePermission: P.st.phonePermission, available: P.st.available, slots: 2, phoneType: 'GSM / UMTS / LTE / 5G', slotStates: ['pronta', 'pronta'], network: { type: o.net || 'cellular', vpn: false, metered: true, downKbps: 84000, upKbps: 21000 },
            sims: [{ slot: P.st.phonePermission ? 0 : -1, data: true, voice: true, state: 'pronta', simOperator: 'Operatore Demo', simCode: '22299', simCountry: 'it', operator: 'Operatore Demo', code: '22299', country: 'it', roaming: false, dataState: 2, dataActivity: 4, dataEnabled: true, dataType: 'LTE', voiceType: 'LTE' }].concat(P.st.phonePermission ? [{ slot: 1, data: false, voice: false, name: 'Lavoro', esim: true, state: 'pronta', simOperator: 'Altro Demo', simCode: '22298', simCountry: 'it', operator: 'Altro Demo', code: '22298', country: 'it', roaming: false, dataState: 0, dataActivity: 0, dataEnabled: false, dataType: '', voiceType: 'LTE' }] : []) })),
        exportChunk: calls('exportChunk', a => { if (a.base64 !== undefined) { P.bin = (a.first ? [] : P.bin).concat([...atob(a.base64)].map(c => c.charCodeAt(0))); P.binName = a.name; } else P.export = (a.first ? '' : P.export) + a.text; }), shareExport: calls('shareExport'), attest: calls('attest', async a => ({ chain: await window.__attest(a.challenge) })),
        openAppSettings: calls('openAppSettings'), openNotificationSettings: calls('openNotificationSettings'), openBatterySaverSettings: calls('openBatterySaverSettings'), openLocationSettings: calls('openLocationSettings'),
    };
    /** Il telefono avanza di n letture lungo la strada, mentre il rilevamento è attivo */
    P.drive = (n, every) => { for (let i = 0; i < n; i++) { P.step++; P.where = at(P.step * 130); const last = P.files['cells-current.csv'], t = Math.max(Date.now() + i * (every || 1), 0); last.push(line(t, ...P.where)); P.st.count++; } P.reading(); P.emit('stored', { count: P.st.count, size: 1 }); };
    // ---------- GPS Tracking: avvio (anche insieme alle antenne, come CellControl.withTrack), pausa, fine e letture
    const TK = P.tk = { on: {}, active: false, paused: false, background: false, startedAt: 0, settings: '{}', points: [], signals: [], pauses: [] };
    const tell = (ev, d) => (TK.on[ev] || []).slice().forEach(f => f(d || {}));
    /** Viaggio di s secondi: un punto ogni 5 s, copertura e letture delle antenne con l'intervallo scelto. nets: [fino a (0…1), rete, gen] */
    P.ride = (s, nets) => {
        const every = JSON.parse(TK.settings).signalEveryS || 10, t0 = TK.startedAt;
        nets = nets || [[1, 'LTE_CA', 4]];
        for (let i = 0; i <= s; i += 5) {
            const [x, y] = at(i * 12), t = t0 + i * 1000, n = nets.find(z => i / s <= z[0]);
            const a = [t, +(LAT + y / M).toFixed(7), +(LON + x / KX).toFixed(7), 5, 12, 0.3, 600, 640, 3, null, 20, null, 0]; TK.points.push(a); tell('point', { p: a });
            if (i % every) continue;
            const l = line(t, x, y), c = l.split('|')[1].split(':'), low = n[2] === 2 ? '2:1:222:99:100:5001:12:62:::-88:::::::::::0' : '';
            TK.signals.push(!n[2] ? `C,${t},0,,,,,,,,,` : low ? `C,${t},2,-88,,,222,99,5001,12,62,${n[1]}` : `C,${t},4,${c[10]},${c[11]},${c[12]},222,99,${c[5]},${c[6]},${c[7]},${n[1]}`);
            if (P.st.active && P.st.linked) { P.files['cells-current.csv'].push(!n[2] ? lost(t, x, y) : low ? l.split('|')[0].replace('LTE_CA', n[1]).replace(/,1$/, ',1') + '|' + low : l.replace(',LTE_CA,', `,${n[1]},`)); P.st.count++; }
        }
        if (P.st.active) P.emit('stored', { count: P.st.count, size: 1 });
    };
    const endCells = () => { if (P.st.active && P.st.linked) { P.st.active = false; P.st.linked = false; P.files['cells-current.csv'].push(`F,${TK.startedAt + (o.back || 0)},track`); P.emit('stopped', { from: 'track' }); } };
    const Tracker = {
        addListener: async (ev, f) => { (TK.on[ev] = TK.on[ev] || []).push(f); return { remove() { TK.on[ev] = TK.on[ev].filter(x => x !== f); } }; },
        requestBatteryExemption: calls('requestBatteryExemption', () => { P.st.ignoringBatteryOptimizations = true; return {}; }), powerStatus: async () => S(),
        status: async () => Object.assign(S(), { active: TK.active, paused: TK.paused, background: TK.background, startedAt: TK.startedAt, settings: TK.settings }),
        start: calls('trackStart', a => {
            if (o.trackFails) throw new Error(o.trackFails);
            const s = Object.assign({}, a.settings), both = a.withCells && !P.st.active && P.st.available;
            if (both) Object.assign(s, { linked: true, signal: true, signalEveryS: a.cells.everyS });
            Object.assign(TK, { active: true, paused: false, background: !!a.background, startedAt: Date.now() - (o.back || 0), settings: JSON.stringify(s), points: [], signals: [], pauses: [] });
            if (both && !o.cellsFail) { const c = JSON.stringify(Object.assign({}, a.cells, { track: TK.startedAt })); Object.assign(P.st, { active: true, linked: true, paused: false, background: !!a.background, startedAt: TK.startedAt, settings: c }); P.files['cells-current.csv'] = [`S,${TK.startedAt},1,${c}`]; P.emit('started', { from: 'track' }); }
            return Object.assign(S(), { startedAt: TK.startedAt, background: TK.background, settings: TK.settings, cellsError: both && o.cellsFail || '' });
        }),
        pause: calls('trackPause', () => { TK.paused = true; if (P.st.linked) { P.st.paused = true; P.emit('paused'); } return {}; }), resume: calls('trackResume', () => { TK.paused = false; if (P.st.linked) { P.st.paused = false; P.emit('resumed'); } return {}; }),
        stop: calls('trackStop', () => { TK.active = false; endCells(); return { count: TK.points.length }; }),
        getPoints: async a => ({ points: TK.points.slice(a.from), beats: [], beatsFrom: a.beatsFrom, signals: TK.signals.slice(a.signalsFrom), signalsFrom: a.signalsFrom, pauses: TK.pauses, paused: TK.paused }), markArchived: async () => {},
        recover: async () => (P.track ? { found: true, lines: P.track } : { found: false }), discardRecovered: async () => { P.track = null; }, exportGpx: calls('exportGpx'), setSettings: async () => {}, setSpeedSource: async () => {}, startPreview: async () => ({}), stopPreview: async () => {},
    };
    const known = { Cells, Tracker };
    if (o.native !== false) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: n => !!known[n], Plugins: Object.assign({}, known, o.http ? { CapacitorHttp: { request: async a => { P.calls.push(['http', a]); return window.__http(a); }, get: async a => window.__http(a) } } : {}), registerPlugin: () => ({}) };
};
