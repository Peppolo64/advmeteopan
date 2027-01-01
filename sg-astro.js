/*
 * SkyGuardian — stime per l'astrofotografia (scheda «Nuvole & stasera»): seeing, trasparenza, vento in quota,
 * strati turbolenti, acqua precipitabile, magnitudine limite, rugiada, tramonto colorato.
 * Tutto parte dai livelli di pressione e dagli aerosol di Open-Meteo: sono STIME, non misure.
 * Solo calcoli puri (testabili con Node).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyAstro = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const PRESSURE = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200];
    const SURFACE = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'apparent_temperature', 'precipitation_probability', 'surface_pressure'];
    const ALOFT = ['temperature', 'relative_humidity', 'wind_speed', 'wind_direction'];

    const url = (lat, lon) => `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=7`
        + `&hourly=${SURFACE.concat(PRESSURE.flatMap(p => ALOFT.map(v => `${v}_${p}hPa`).concat(`geopotential_height_${p}hPa`))).join(',')}`;
    const airUrl = (lat, lon) => `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=5&hourly=aerosol_optical_depth,dust,pm2_5`;

    const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    /** Risposte di Open-Meteo → Map t(ms) → ora. Ognuna delle due può mancare. */
    function parse(data, air) {
        const out = new Map();
        const get = t => { let o = out.get(t); if (!o) { o = { levels: [] }; out.set(t, o); } return o; };
        const h = data && data.hourly;
        if (h && Array.isArray(h.time)) h.time.forEach((t, i) => {
            const at = k => num(h[k] && h[k][i]);
            const o = get(t * 1000);
            o.wind = at('wind_speed_10m'); o.windDir = at('wind_direction_10m'); o.gust = at('wind_gusts_10m');
            o.feels = at('apparent_temperature'); o.pop = at('precipitation_probability'); o.pressure = at('surface_pressure');
            o.levels = PRESSURE.map(p => ({ p, h: at(`geopotential_height_${p}hPa`), temp: at(`temperature_${p}hPa`), rh: at(`relative_humidity_${p}hPa`), ws: at(`wind_speed_${p}hPa`), wd: at(`wind_direction_${p}hPa`) }))
                .filter(l => l.h !== null).sort((a, b) => a.h - b.h);
        });
        const a = air && air.hourly;
        if (a && Array.isArray(a.time)) a.time.forEach((t, i) => {
            const o = get(t * 1000);
            o.aod = num(a.aerosol_optical_depth && a.aerosol_optical_depth[i]); o.dust = num(a.dust && a.dust[i]); o.pm25 = num(a.pm2_5 && a.pm2_5[i]);
        });
        return out;
    }

    const uv = l => [-(l.ws / 3.6) * Math.sin(l.wd * Math.PI / 180), -(l.ws / 3.6) * Math.cos(l.wd * Math.PI / 180)];
    const windy = l => l.ws !== null && l.wd !== null;
    /** Vento massimo tra 300 e 200 hPa (corrente a getto), km/h */
    function jet(levels) {
        const top = levels.filter(l => l.p <= 300 && l.ws !== null);
        return top.length ? top.reduce((m, l) => (l.ws > m.ws ? l : m)) : null;
    }
    /**
     * Strati turbolenti sopra il luogo: dove il vento cambia molto con la quota (wind shear) e l'aria è poco stabile
     * (numero di Richardson basso). shear in m/s per km.
     */
    function turbulence(levels, ground) {
        const lv = levels.filter(l => windy(l) && l.temp !== null && l.h >= ground);
        const out = [];
        for (let i = 1; i < lv.length; i++) {
            const a = lv[i - 1], b = lv[i], dz = b.h - a.h;
            if (dz < 50) continue;
            const [u1, v1] = uv(a), [u2, v2] = uv(b), dv = Math.hypot(u2 - u1, v2 - v1), shear = dv / dz * 1000;
            const th = l => (l.temp + 273.15) * Math.pow(1000 / l.p, 0.286);
            const ri = dv > 0.1 ? (9.81 / ((th(a) + th(b)) / 2)) * ((th(b) - th(a)) / dz) / Math.pow(dv / dz, 2) : 99;
            if (shear >= 10 || (shear >= 5 && ri < 1)) out.push({ base: a.h, top: b.h, shear, ri });
        }
        return out;
    }
    /**
     * Seeing in secondi d'arco (più basso è meglio): profilo di turbolenza di Hufnagel-Valley con il vento
     * tra 5 e 20 km, il termine al suolo dal vento a 10 m e un contributo per ogni strato turbolento.
     */
    function seeing(o, ground) {
        const high = o.levels.filter(l => l.h >= 5000 && l.ws !== null);
        if (!high.length) return null;
        const v = Math.sqrt(high.reduce((s, l) => s + Math.pow(l.ws / 3.6, 2), 0) / high.length);
        const w = (o.wind || 0) / 3.6, gust = Math.max(0, (o.gust || 0) / 3.6 - w);
        const surface = clamp(0.25 + 0.08 * w + 0.04 * gust, 0.25, 2);
        const layers = Math.min(4, turbulence(o.levels, ground + 500).length);
        const j = 0.00594 * Math.pow(v / 27, 2) * 3.6288e-11 + 2.7e-16 * 1500 + 1.7e-14 * surface * 100 + 1.5e-13 * layers;
        const k = 2 * Math.PI / 5e-7;
        const r0 = Math.pow(0.423 * k * k * j, -0.6);
        return 0.98 * 5e-7 / r0 * 206265;
    }
    /**
     * Strato «cattivo»: dove la temperatura cambia più in fretta con la quota (oltre 0,5 K ogni 100 m), da 500 m
     * sopra il suolo a 15 km. Si indica solo il tratto più ripido tra due livelli del modello.
     */
    function badLayer(levels, ground) {
        const lv = levels.filter(l => l.temp !== null && l.h >= ground + 500 && l.h <= 15000), steps = [];
        for (let i = 1; i < lv.length; i++) if (lv[i].h - lv[i - 1].h >= 50) steps.push({ base: lv[i - 1].h, top: lv[i].h, g: Math.abs(lv[i].temp - lv[i - 1].temp) / (lv[i].h - lv[i - 1].h) * 100 });
        let top = -1;
        steps.forEach((s, i) => { if (s.g > 0.5 && (top < 0 || s.g > steps[top].g)) top = i; });
        if (top < 0) return null;
        return { base: steps[top].base, top: steps[top].top, gradient: steps[top].g };
    }
    /** Secondo indice: lo stesso seeing, penalizzato da strati turbolenti e salti di temperatura */
    const seeing2 = (see, turb, bad) => (see === null ? null : see * (1 + 0.15 * Math.min(4, turb.length) + (bad ? 0.8 * Math.max(0, bad.gradient - 0.65) : 0)));

    const SCALE = ['pessimo', 'scarso', 'discreto', 'buono', 'ottimo'];
    const seeingScore = s => (s === null ? null : s < 1 ? 5 : s < 1.5 ? 4 : s < 2 ? 3 : s < 2.8 ? 2 : 1);
    const label = score => (score === null ? '—' : SCALE[score - 1]);

    /** Acqua precipitabile (mm) dal suolo a 200 hPa */
    function pwv(levels, ground) {
        const lv = levels.filter(l => l.temp !== null && l.rh !== null && l.h >= ground - 100);
        if (lv.length < 3) return null;
        const q = l => {
            const e = l.rh / 100 * 6.112 * Math.exp(17.62 * l.temp / (243.12 + l.temp));
            return 0.622 * e / (l.p - 0.378 * e);
        };
        const byP = lv.slice().sort((a, b) => b.p - a.p);
        let sum = 0;
        for (let i = 1; i < byP.length; i++) sum += (q(byP[i - 1]) + q(byP[i])) / 2 * (byP[i - 1].p - byP[i].p) * 100;
        return sum / 9.81;
    }
    /** Estinzione in magnitudini per massa d'aria (banda visuale): aria, ozono, aerosol e vapore */
    function extinction(o, ground) {
        const p = o.pressure || 1013 * Math.exp(-ground / 8400), water = pwv(o.levels, ground);
        const aod = num(o.aod);
        return 0.1066 * p / 1013 + 0.016 + 1.086 * (aod === null ? 0.1 : aod) + 0.001 * (water || 15);
    }
    const transparencyScore = k => (k < 0.2 ? 5 : k < 0.27 ? 4 : k < 0.36 ? 3 : k < 0.5 ? 2 : 1);

    /**
     * Magnitudine limite a occhio nudo allo zenit. sky = limite del luogo senza Luna (dalla scala di Bortle).
     * null = cielo coperto.
     */
    function limitingMag(o) {
        if (o.total !== null && o.total !== undefined && o.total >= 85) return null;
        let m = o.sky - Math.max(-0.15, o.ext - 0.25);
        if (o.moon && o.moon.alt > 0) m -= 2.4 * o.moon.illum * Math.min(1, o.moon.alt / 35);
        if (o.sunAlt > -18) m -= (Math.min(o.sunAlt, -6) + 18) * 0.3;
        m -= ((o.high || 0) * 1.2 + (o.mid || 0) * 2.5 + (o.low || 0) * 3) / 100;
        return clamp(Math.round(m * 10) / 10, 0, 7.8);
    }
    /** Stelle sopra l'orizzonte fino a quella magnitudine (ordine di grandezza) */
    const starCount = m => (m === null ? 0 : Math.round(Math.pow(10, 0.48 * m + 0.85) / 2 / 10) * 10);

    /** Rischio di condensa sulle lenti dalla differenza tra temperatura e punto di rugiada */
    function dew(temp, dewPoint) {
        if (temp === null || dewPoint === null) return null;
        const spread = temp - dewPoint;
        return { spread, level: spread < 2 ? 'alto' : spread < 4 ? 'medio' : 'basso' };
    }

    /** Voti 0–10 per profondo cielo e per pianeti/Luna. clouds = { low, mid, high, rain } */
    function astroScores(clouds, lm, see) {
        const c = v => (v || 0) / 100;
        const free = (clouds.rain || 0) > 0.1 ? 0 : (1 - c(clouds.low)) * (1 - c(clouds.mid)) * (1 - 0.6 * c(clouds.high));
        const deep = lm === null ? 0 : Math.round(10 * free * clamp((lm - 2.5) / 4, 0, 1));
        const s = seeingScore(see);
        return { deep, planets: s === null ? null : Math.round(10 * free * s / 5) };
    }

    /** Probabilità (0–100) di un tramonto o di un'alba colorati: servono nubi alte o medie e orizzonte libero */
    function colorSky(h) {
        if (!h || h.total === null) return null;
        const canvas = Math.min(100, (h.high || 0) + 0.7 * (h.mid || 0));
        const shape = canvas < 20 ? 0.2 + canvas / 40 : canvas <= 70 ? 1 : Math.max(0.15, (110 - canvas) / 40);
        return Math.round(100 * clamp(shape * (1 - (h.low || 0) / 100) * ((h.rain || 0) > 0.2 ? 0.3 : 1), 0, 1));
    }

    return { PRESSURE, url, airUrl, parse, jet, turbulence, seeing, seeing2, badLayer, seeingScore, label, pwv, extinction, transparencyScore, limitingMag, starCount, dew, astroScores, colorSky };
});
