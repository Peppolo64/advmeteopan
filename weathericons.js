/*
 * SkyGuardian - icone meteo disegnate (giorno con il sole, notte con la falce di luna).
 * Unica fonte: l'app le usa come SVG, il widget Android come vettoriali generati da
 * android-app/scripts/build-weather-icons.js (res/drawable/wx_*.xml e WeatherIcons.java).
 * Area di disegno 64×64; solo tracciati (riempimento o tratto), così SVG e VectorDrawable coincidono.
 */
(function (root) {
    'use strict';

    const C = { sun: '#FBBF24', moon: '#FDE68A', cloud: '#E2E8F0', cloudDark: '#94A3B8', cloudBack: '#64748B', drop: '#60A5FA', flake: '#E0F2FE', bolt: '#FACC15', fog: '#CBD5E1', hail: '#F1F5F9' };
    const r1 = x => Math.round(x * 10) / 10;
    const pts = list => 'M' + list.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L') + ' Z';

    // cerchio come poligono (verso orario sullo schermo: tutte le forme piene nello stesso verso, l'unione non lascia buchi)
    function circlePts(cx, cy, r, n) {
        const out = [];
        n = n || 28;
        for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
        return out;
    }
    const circle = (cx, cy, r, n) => pts(circlePts(cx, cy, r, n));
    function roundRect(x, y, w, h, r) {
        const out = [], arc = (cx, cy, a0) => { for (let i = 0; i <= 6; i++) { const a = a0 + Math.PI / 2 * i / 6; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
        arc(x + w - r, y + r, -Math.PI / 2);   // alto a destra
        arc(x + w - r, y + h - r, 0);           // basso a destra
        arc(x + r, y + h - r, Math.PI / 2);     // basso a sinistra
        arc(x + r, y + r, Math.PI);             // alto a sinistra
        return pts(out);
    }

    // ---------- elementi
    function sun(cx, cy, r) {
        const rays = [];
        for (let i = 0; i < 8; i++) {
            const a = Math.PI / 4 * i;
            rays.push(`M${r1(cx + (r + 3.5) * Math.cos(a))} ${r1(cy + (r + 3.5) * Math.sin(a))} L${r1(cx + (r + 8) * Math.cos(a))} ${r1(cy + (r + 8) * Math.sin(a))}`);
        }
        return [{ d: rays.join(' '), stroke: C.sun, sw: 3 }, { d: circle(cx, cy, r), fill: C.sun }];
    }
    // falce: il disco (cx,cy,r) meno un disco spostato in alto a destra
    function moon(cx, cy, r) {
        const c2x = cx + 0.52 * r, c2y = cy - 0.36 * r, rr = 0.86 * r;
        const dx = c2x - cx, dy = c2y - cy, d = Math.hypot(dx, dy);
        const a = (r * r - rr * rr + d * d) / (2 * d), h = Math.sqrt(r * r - a * a);
        const px = cx + a * dx / d, py = cy + a * dy / d;
        const i1 = [px + h * dy / d, py - h * dx / d], i2 = [px - h * dy / d, py + h * dx / d];
        const ang = (p, x, y) => Math.atan2(p[1] - y, p[0] - x);
        const norm = x => { while (x < 0) x += 2 * Math.PI; while (x >= 2 * Math.PI) x -= 2 * Math.PI; return x; };
        const far = Math.atan2(-dy, -dx);   // punto del disco lontano dal morso
        let a1 = ang(i1, cx, cy), a2 = ang(i2, cx, cy);
        // arco esterno da i1 a i2 passando per «far»
        let span = norm(a2 - a1);
        const passes = norm(far - a1) < span;
        if (!passes) span = span - 2 * Math.PI;
        const out = [];
        for (let i = 0; i <= 30; i++) { const t = a1 + span * i / 30; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
        // arco interno (del disco che morde) da i2 a i1, passando vicino al centro della luna
        const b1 = ang(i2, c2x, c2y), b2 = ang(i1, c2x, c2y), near = Math.atan2(cy - c2y, cx - c2x);
        let sp2 = norm(b2 - b1);
        if (!(norm(near - b1) < sp2)) sp2 = sp2 - 2 * Math.PI;
        for (let i = 1; i < 20; i++) { const t = b1 + sp2 * i / 20; out.push([c2x + rr * Math.cos(t), c2y + rr * Math.sin(t)]); }
        return [{ d: pts(out), fill: C.moon }];
    }
    // nuvola: unione di cerchi e di una base arrotondata, larga 48 a scala 1 (origine in alto a sinistra)
    function cloud(ox, oy, s, color) {
        const P = (x, y) => [ox + x * s, oy + y * s];
        const parts = [circle(...P(15, 17), 9 * s), circle(...P(27, 12), 12 * s), circle(...P(38, 18), 8.5 * s)];
        const [rx, ry] = P(6, 15);
        parts.push(roundRect(rx, ry, 40 * s, 14 * s, 7 * s));
        return [{ d: parts.join(' '), fill: color || C.cloud }];
    }
    function drops(list, len) {
        return [{ d: list.map(([x, y]) => `M${x} ${y} L${r1(x - 2.2)} ${r1(y + (len || 6))}`).join(' '), stroke: C.drop, sw: 3 }];
    }
    function flakes(list) {
        const d = [];
        list.forEach(([x, y]) => {
            for (let i = 0; i < 3; i++) {
                const a = Math.PI / 3 * i + Math.PI / 2, c = Math.cos(a) * 3.5, sn = Math.sin(a) * 3.5;
                d.push(`M${r1(x - c)} ${r1(y - sn)} L${r1(x + c)} ${r1(y + sn)}`);
            }
        });
        return [{ d: d.join(' '), stroke: C.flake, sw: 2 }];
    }
    const bolt = (x, y) => [{ d: pts([[x + 4, y], [x - 3, y + 11], [x + 2, y + 11], [x - 2, y + 20], [x + 9, y + 7], [x + 4, y + 7], [x + 8, y]]), fill: C.bolt }];
    const hail = list => [{ d: list.map(([x, y]) => circle(x, y, 2.2, 12)).join(' '), fill: C.hail }];
    const fogLines = ys => [{ d: ys.map(([y, x0, x1]) => `M${x0} ${y} L${x1} ${y}`).join(' '), stroke: C.fog, sw: 3.5 }];
    const lum = (night, cx, cy, r) => night ? moon(cx, cy, r * 1.25) : sun(cx, cy, r);

    // ---------- tipi di icona (codici WMO di Open-Meteo)
    const KINDS = {
        clear:      { lum: true, draw: n => lum(n, 32, 32, 13) },
        mostly:     { lum: true, draw: n => [...lum(n, 25, 24, 11), ...cloud(20, 30, 0.82)] },
        partly:     { lum: true, draw: n => [...lum(n, 22, 21, 10), ...cloud(12, 25, 1.0)] },
        overcast:   { lum: false, draw: () => [...cloud(2, 12, 0.85, C.cloudBack), ...cloud(12, 23, 1.0, C.cloud)] },
        fog:        { lum: true, draw: n => [...lum(n, 32, 22, 9), ...fogLines([[38, 10, 54], [46, 14, 50], [54, 10, 54]])] },
        drizzle:    { lum: true, draw: n => [...lum(n, 20, 17, 9), ...cloud(12, 17, 0.95), ...drops([[24, 50], [34, 50], [44, 50]], 4)] },
        rain:       { lum: true, draw: n => [...lum(n, 20, 17, 9), ...cloud(12, 17, 0.95), ...drops([[22, 48], [31, 50], [40, 48], [49, 50]])] },
        rain_heavy: { lum: false, draw: () => [...cloud(8, 10, 1.0, C.cloudDark), ...drops([[18, 44], [27, 46], [36, 44], [45, 46], [22, 54], [40, 54]], 7)] },
        snow:       { lum: true, draw: n => [...lum(n, 20, 17, 9), ...cloud(12, 17, 0.95), ...flakes([[22, 51], [34, 54], [46, 51]])] },
        snow_heavy: { lum: false, draw: () => [...cloud(8, 10, 1.0, C.cloudDark), ...flakes([[16, 47], [28, 50], [40, 47], [52, 50], [22, 58], [46, 58]])] },
        thunder:    { lum: false, draw: () => [...cloud(8, 8, 1.0, C.cloudDark), ...bolt(30, 36), ...drops([[18, 44], [48, 44]], 6)] },
        hail:       { lum: false, draw: () => [...cloud(8, 8, 1.0, C.cloudDark), ...bolt(30, 36), ...hail([[17, 46], [48, 46], [22, 56], [44, 56]])] },
    };
    function kindOf(code) {
        code = +code;
        if (code === 0) return 'clear';
        if (code === 1) return 'mostly';
        if (code === 2) return 'partly';
        if (code === 3) return 'overcast';
        if (code === 45 || code === 48) return 'fog';
        if (code >= 51 && code <= 57) return 'drizzle';
        if ([61, 63, 80, 81].includes(code)) return 'rain';
        if ([65, 66, 67, 82].includes(code)) return 'rain_heavy';
        if ([71, 73, 77, 85].includes(code)) return 'snow';
        if ([75, 86].includes(code)) return 'snow_heavy';
        if (code === 95) return 'thunder';
        if (code === 96 || code === 99) return 'hail';
        return 'overcast';
    }
    const CODES = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];

    /** Nome dell'icona: wx_<tipo>_day / wx_<tipo>_night, o wx_<tipo> se uguale di giorno e di notte */
    function name(code, night) { const k = kindOf(code); return 'wx_' + k + (KINDS[k].lum ? (night ? '_night' : '_day') : ''); }
    function elements(code, night) { return KINDS[kindOf(code)].draw(!!night); }

    function svg(code, night, size, title) {
        const s = size || 32;
        const body = elements(code, night).map(e => e.fill
            ? `<path d="${e.d}" fill="${e.fill}"/>`
            : `<path d="${e.d}" fill="none" stroke="${e.stroke}" stroke-width="${e.sw}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}" role="img"${title ? ` aria-label="${String(title).replace(/"/g, '&quot;')}"` : ''} style="display:inline-block;vertical-align:middle">${title ? `<title>${String(title).replace(/</g, '&lt;')}</title>` : ''}${body}</svg>`;
    }

    /** Notte: sole sotto l'orizzonte (−0,833°, come alba e tramonto) per la località e l'ora indicate */
    function isNight(ms, lat, lon, sunCalc) {
        const S = sunCalc || root.SunCalc;
        if (!S || !isFinite(lat) || !isFinite(lon)) return false;
        return S.getPosition(new Date(ms), lat, lon).altitude < -0.833 * Math.PI / 180;
    }

    const api = { KINDS, CODES, kindOf, name, elements, svg, isNight, COLORS: C };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.SkyWeatherIcons = api;
})(typeof window !== 'undefined' ? window : globalThis);
