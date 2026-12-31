/*
 * SkyGuardian — dati e piccoli calcoli per la scheda degli oggetti della Mappa Stellare:
 * descrizioni (incluse nell'app, offline), distanze indicative del profondo cielo, diametro apparente,
 * grafico dell'altezza nelle 24 ore, preferiti e binocoli.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) { module.exports = api; return; }
    root.SkyInfo = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const FAV = 'sg-sky-fav-v1', BINO = 'sg-sky-bino-v1';

    const TEXT = {
        sun: 'La nostra stella. Mai osservarla a occhio nudo, con binocoli o telescopi senza un filtro solare certificato.',
        moon: 'Il nostro satellite. Crateri e mari si vedono meglio lungo il terminatore, il confine tra luce e ombra.',
        mer: 'Il pianeta più vicino al Sole: si scorge solo basso, poco dopo il tramonto o poco prima dell\'alba.',
        ven: 'Il pianeta più luminoso, la «stella» del mattino o della sera. Al binocolo può mostrare la fase.',
        mar: 'Il pianeta rosso. La sua luminosità cambia molto: è grande e brillante vicino alle opposizioni.',
        jup: 'Il pianeta più grande. Con un binocolo ben fermo si vedono fino a quattro satelliti, i galileiani.',
        sat: 'Il pianeta degli anelli, che però richiedono un piccolo telescopio.',
        ura: 'Al limite dell\'occhio nudo sotto cieli molto bui; al binocolo è un punto verde-azzurro.',
        nep: 'Invisibile a occhio nudo: serve almeno un buon binocolo e una carta precisa.',
        M1: 'Resto della supernova vista esplodere nel 1054.', M6: 'Ammasso aperto nello Scorpione che ricorda una farfalla.',
        M7: 'Ammasso aperto luminoso, già citato da Tolomeo.', M8: 'Nebulosa dove nascono stelle, visibile a occhio nudo nei cieli bui d\'estate.',
        M11: 'Ammasso aperto molto ricco nello Scudo.', M13: 'Il più noto ammasso globulare del cielo boreale: centinaia di migliaia di stelle.',
        M16: 'Nebulosa che contiene le famose «colonne della creazione».', M17: 'Nebulosa a emissione nel Sagittario, detta anche Cigno.',
        M20: 'Nebulosa divisa da bande scure di polvere.', M22: 'Uno dei globulari più luminosi, nel Sagittario.',
        M27: 'Nebulosa planetaria grande e facile: l\'involucro espulso da una stella morente.',
        M31: 'La grande galassia più vicina: l\'oggetto più lontano visibile facilmente a occhio nudo.',
        M33: 'Galassia a spirale tenue: richiede un cielo molto buio.',
        M42: 'La nebulosa più spettacolare a occhio nudo, nella spada di Orione: un vivaio di stelle.',
        M44: 'Ammasso aperto nel Cancro, una macchia lattiginosa a occhio nudo.',
        M45: 'Le «sette sorelle»: ammasso di giovani stelle blu nel Toro.',
        M51: 'Coppia di galassie in interazione.', M57: 'Piccolo anello di gas tra due stelle della Lira.',
        M81: 'Galassia a spirale luminosa nell\'Orsa Maggiore.', M82: 'Galassia a forma di sigaro, vicina a M81, con intensa formazione di stelle.',
        M104: 'Galassia vista quasi di taglio, con una marcata banda di polvere.',
        Sirio: 'La stella più luminosa del cielo notturno.', Canopo: 'La seconda stella più luminosa; dall\'Italia si intravede solo dall\'estremo sud.',
        Arturo: 'Gigante arancione: si trova prolungando il timone del Grande Carro.', Vega: 'Vertice del Triangolo Estivo, un tempo riferimento per le magnitudini.',
        Capella: 'La stella luminosa più settentrionale: in realtà un sistema multiplo.', Rigel: 'Supergigante blu al piede di Orione.',
        Betelgeuse: 'Supergigante rossa: prima o poi esploderà come supernova.', Altair: 'Vertice del Triangolo Estivo, ruota rapidissima.',
        Aldebaran: 'L\'occhio rosso del Toro.', Antares: 'Supergigante rossa, il cuore dello Scorpione.', Spica: 'La stella principale della Vergine.',
        Deneb: 'Supergigante lontanissima, coda del Cigno e vertice del Triangolo Estivo.', Regolo: 'Il cuore del Leone, quasi sull\'eclittica.',
        Polare: 'Indica il nord: la sua altezza è circa uguale alla tua latitudine.', Procione: 'La stella principale del Cane Minore.',
        Algol: 'Binaria a eclisse: cala di luminosità ogni 2,9 giorni circa.', Mira: 'Gigante variabile: per mesi non si vede a occhio nudo.',
        Mizar: 'Nel timone del Grande Carro, con la compagna Alcor: una prova della vista.', Albireo: 'Coppia dai colori oro e blu, bella con un piccolo strumento.',
        Fomalhaut: 'Stella solitaria del cielo autunnale, bassa a sud.', Polluce: 'La più luminosa dei Gemelli.', Castore: 'Sistema di sei stelle nei Gemelli.',
        Ori: 'Il cacciatore: la cintura di tre stelle è il riferimento del cielo invernale.', UMa: 'Contiene il Grande Carro, che aiuta a trovare la Polare.',
        UMi: 'Il Piccolo Carro, con la Stella Polare.', Cas: 'La «W» opposta al Grande Carro rispetto alla Polare.',
        Cyg: 'La Croce del Nord, distesa lungo la Via Lattea estiva.', Lyr: 'Piccola costellazione con Vega.', Sco: 'Costellazione estiva bassa a sud, con Antares.',
        Sgr: 'Verso il centro della Galassia.', Tau: 'Con Aldebaran, le Iadi e le Pleiadi.', Leo: 'Riconoscibile per la «falce» della testa.',
        Gem: 'Castore e Polluce.', And: 'Qui si trova la galassia M31.', Per: 'Da qui sembrano partire le meteore di agosto.',
    };
    // distanze indicative in anni luce
    const DIST = { M1: 6500, M6: 1600, M7: 1000, M8: 4100, M11: 6200, M13: 22000, M16: 5700, M17: 5500, M20: 4100, M22: 10600, M27: 1360,
        M31: 2500000, M33: 2700000, M42: 1344, M44: 580, M45: 444, M51: 31000000, M57: 2300, M81: 12000000, M82: 12000000, M104: 31000000 };

    const BINOS = [null, { name: '7×50', fov: 7 }, { name: '8×42', fov: 7.5 }, { name: '10×50', fov: 6 }];

    const RADIUS_KM = { mer: 2440, ven: 6052, mar: 3390, jup: 69911, sat: 58232, ura: 25362, nep: 24622, moon: 1737.4, sun: 696000 };
    /** Diametro apparente in secondi d'arco */
    const diameterArcsec = (id, km) => (RADIUS_KM[id] && km > 0 ? 2 * Math.atan(RADIUS_KM[id] / km) * 180 / Math.PI * 3600 : null);
    const sizeText = sec => (sec === null ? '' : sec >= 90 ? `${(sec / 60).toFixed(1).replace('.', ',')}′` : `${sec.toFixed(1).replace('.', ',')}″`);

    /** Grafico dell'altezza nel giorno: sfondo secondo il Sole, curva dell'oggetto, istante scelto */
    function chartSvg(alt, sunAlt, start, end, now) {
        const W = 240, H = 74, n = 48, x = t => (t - start) / (end - start) * W, y = a => 36 - a / 90 * 32;
        let bg = '', pts = [];
        for (let i = 0; i < n; i++) {
            const s = sunAlt(start + (i + 0.5) * (end - start) / n);
            bg += `<rect x="${(i * W / n).toFixed(1)}" y="0" width="${(W / n + 0.5).toFixed(1)}" height="64" fill="${s > -0.8 ? '#3b6fb6' : s > -12 ? '#27325c' : s > -18 ? '#141b34' : '#070b18'}"/>`;
        }
        for (let i = 0; i <= n; i++) { const t = start + i * (end - start) / n; pts.push(`${x(t).toFixed(1)},${y(alt(t)).toFixed(1)}`); }
        const hours = [0, 6, 12, 18, 24].map(h => `<text x="${Math.max(6, Math.min(W - 6, h / 24 * W))}" y="73" font-size="8" text-anchor="middle" fill="#94a3b8">${h % 24}</text>`).join('');
        const cursor = now >= start && now <= end ? `<path d="M${x(now).toFixed(1)},0V64" stroke="#fff" stroke-width="1"/><circle cx="${x(now).toFixed(1)}" cy="${y(alt(now)).toFixed(1)}" r="3" fill="#fbbf24"/>` : '';
        return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Altezza nelle 24 ore">${bg}<path d="M0,${y(0)}H${W}" stroke="#86efac" stroke-opacity="0.7" stroke-dasharray="3 3"/>`
            + `<polyline points="${pts.join(' ')}" fill="none" stroke="#fbbf24" stroke-width="1.6"/>${cursor}${hours}</svg>`;
    }

    const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; } };
    const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* ignora */ } };
    const favorites = () => { const l = read(FAV, []); return Array.isArray(l) ? l.filter(f => f && typeof f.id === 'string') : []; };
    const isFavorite = id => favorites().some(f => f.id === id);
    function toggleFavorite(id, label) {
        const list = favorites(), i = list.findIndex(f => f.id === id);
        if (i >= 0) list.splice(i, 1); else list.push({ id, label });
        write(FAV, list);
        return i < 0;
    }
    const bino = () => BINOS[read(BINO, 0) % BINOS.length] || null;
    function nextBino() { const i = (read(BINO, 0) + 1) % BINOS.length; write(BINO, i); return BINOS[i]; }

    return { KEYS: [FAV, BINO], TEXT, DIST, BINOS, diameterArcsec, sizeText, chartSvg, favorites, isFavorite, toggleFavorite, bino, nextBino };
});
