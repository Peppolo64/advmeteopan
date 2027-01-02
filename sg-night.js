/*
 * SkyGuardian — modalità notte sul campo: schermo rosso e poco luminoso, e bussola che guida il telefono
 * verso l'oggetto scelto (si punta col retro del telefono, come una fotocamera). Il nord è quello magnetico.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyNight = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
    'use strict';
    const DEG = Math.PI / 180;
    /** Orientamento del dispositivo (gradi, ordine ZXY) → direzione del retro del telefono {alt, az} */
    function pointing(alpha, beta, gamma) {
        const a = alpha * DEG, b = beta * DEG, g = gamma * DEG;
        const x = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
        const y = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
        const z = -(Math.cos(b) * Math.cos(g));
        return { alt: Math.asin(Math.max(-1, Math.min(1, z))) / DEG, az: (Math.atan2(x, y) / DEG + 360) % 360 };
    }
    /** Cosa fare per arrivare sul bersaglio */
    function guide(now, target) {
        const turn = ((target.az - now.az + 540) % 360) - 180, lift = target.alt - now.alt;
        // vicino allo zenit l'azimut conta poco
        const side = Math.abs(turn) * Math.cos(target.alt * DEG);
        const found = side < 8 && Math.abs(lift) < 8;
        const parts = [];
        if (side >= 8) parts.push(`gira a ${turn > 0 ? 'destra' : 'sinistra'} di ${Math.round(Math.abs(turn))}°`);
        if (Math.abs(lift) >= 8) parts.push(`${lift > 0 ? 'alza' : 'abbassa'} di ${Math.round(Math.abs(lift))}°`);
        return { turn, lift, found, text: found ? 'Eccolo: è qui davanti a te' : parts.join(' · ') };
    }
    if (typeof document === 'undefined') return { pointing, guide };

    const doc = document;
    let on = false, lock = null, stop = null;
    const plugin = () => root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins.Night;

    function set(value) {
        on = !!value;
        let veil = doc.getElementById('sgNightVeil'), pill = doc.getElementById('sgNightOff');
        if (on && !veil) {
            veil = doc.createElement('div');
            veil.id = 'sgNightVeil';
            // moltiplica per il rosso: tutto ciò che è verde o blu si spegne
            veil.style.cssText = 'position:fixed;inset:0;background:#e00000;mix-blend-mode:multiply;pointer-events:none;z-index:2147483000';
            pill = doc.createElement('button');
            pill.id = 'sgNightOff'; pill.type = 'button'; pill.textContent = '✕ Esci dalla modalità notte';
            pill.style.cssText = 'position:fixed;right:12px;bottom:84px;z-index:2147482999;padding:8px 12px;border-radius:999px;background:#111827;border:1px solid #fff;color:#fff;font-size:12px';
            pill.onclick = () => set(false);
            doc.body.append(pill, veil);
        } else if (!on && veil) { veil.remove(); pill.remove(); }
        if (plugin()) plugin().set({ on }).catch(() => {});
        else if (on && navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { lock = l; }).catch(() => {});
        else if (!on && lock) { lock.release().catch(() => {}); lock = null; }
    }

    function close() {
        if (stop) stop();
        stop = null;
        const box = doc.getElementById('sgPointer');
        if (box) box.remove();
    }
    /** target = { name, altAz(ms) → {alt, az}, flat (conta solo la direzione), info() e hint: testi al posto di quelli per il cielo } */
    function point(target) {
        close();
        const box = doc.createElement('div');
        box.id = 'sgPointer';
        box.style.cssText = 'position:fixed;inset:0;z-index:2147482990;background:#020617;color:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center';
        box.innerHTML = '<div data-n style="font-size:22px;font-weight:700"></div><div data-w style="font-size:13px;color:#cbd5e1"></div>'
            + '<div data-a style="font-size:120px;line-height:1;transition:transform .15s">⬆</div>'
            + '<div data-g style="font-size:18px;font-weight:600;min-height:3em"></div>'
            + '<div data-h style="font-size:12px;color:#94a3b8">Tieni il telefono in verticale e punta il retro verso il cielo. Bussola magnetica: muovi il telefono a «8» se sbaglia.</div>'
            + '<div style="display:flex;gap:8px"><button type="button" data-night style="padding:10px 16px;border-radius:12px;border:1px solid #64748b">🔴 Modalità notte</button><button type="button" data-close style="padding:10px 16px;border-radius:12px;border:1px solid #64748b">Chiudi</button></div>';
        const q = s => box.querySelector(s);
        q('[data-n]').textContent = target.name;
        if (target.hint) q('[data-h]').textContent = target.hint;
        q('[data-close]').onclick = close;
        q('[data-night]').onclick = () => set(!on);
        doc.body.appendChild(box);

        let heard = false;
        const where = () => {
            const p = target.altAz(Date.now());
            q('[data-w]').textContent = target.info ? target.info() : p.alt < 0 ? `Ora è sotto l'orizzonte (azimut ${Math.round(p.az)}°)` : `Ora: azimut ${Math.round(p.az)}°, altezza ${Math.round(p.alt)}°`;
            return p;
        };
        where();
        const handle = e => {
            // iOS dà la bussola a parte; Android la include in alpha negli eventi «absolute»
            const compass = typeof e.webkitCompassHeading === 'number' ? 360 - e.webkitCompassHeading : (e.absolute ? e.alpha : null);
            if (compass === null || compass === undefined || e.beta === null) return;
            heard = true;
            const now = pointing(compass, e.beta, e.gamma), p = where();
            const g = guide(now, target.flat ? { alt: 0, az: p.az } : p);
            if (target.flat) { g.found = Math.abs(g.turn) < 8; g.text = g.found ? 'È in questa direzione' : `gira a ${g.turn > 0 ? 'destra' : 'sinistra'} di ${Math.round(Math.abs(g.turn))}°`; }
            q('[data-g]').textContent = g.text;
            const arrow = q('[data-a]');
            arrow.textContent = g.found ? '🎯' : '⬆';
            arrow.style.transform = g.found ? '' : `rotate(${target.flat ? g.turn : Math.atan2(g.turn, g.lift) / DEG}deg)`;
        };
        const kind = 'ondeviceorientationabsolute' in root ? 'deviceorientationabsolute' : 'deviceorientation';
        const start = () => {
            root.addEventListener(kind, handle);
            const timer = setTimeout(() => { if (!heard) q('[data-g]').textContent = 'Bussola non disponibile su questo dispositivo: usa azimut e altezza qui sopra.'; }, 2500);
            stop = () => { clearTimeout(timer); root.removeEventListener(kind, handle); };
        };
        const D = root.DeviceOrientationEvent;
        if (D && typeof D.requestPermission === 'function') D.requestPermission().then(start, start);
        else start();
    }

    return { pointing, guide, set, isOn: () => on, point, close };
});
