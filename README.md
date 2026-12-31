# SkyGuardian

`index.html` è l'unica sorgente della pagina: viene pubblicata da Vercel e usata anche per creare l'APK. La build Android genera `android-app/www/index.html` partendo da questo file, sostituendo le CDN con copie locali delle librerie. I moduli `snapshot.js` e `tilestore.js` sono condivisi; i controlli e la modalità snapshot vengono attivati solo nell'app Capacitor.

## Interfaccia (v3)

Interfaccia OLED a **moduli e sotto-schede** (`ui.js`): Meteo, Sole & Luna, Cielo, Altimetro & GPS, Snapshot & App. Su desktop i moduli sono nella barra laterale, su telefono nella barra in basso. La **barra del contesto osservativo** (ex Pannello di Controllo: località, ricerca, coordinate, «📍 Usa coordinate dispositivo», data, mappa, Aggiorna) resta in alto; su telefono si richiude in una riga dopo «Aggiorna». I pannelli sono gli stessi `<details>` di prima: una scheda visitata si apre e resta aperta, quindi entra negli snapshot; nella pagina **Snapshot & App** gli interruttori scelgono quali pannelli salvare. Le schede nascoste fermano fotocamera, sensori e rendering 3D (la registrazione GPS continua). L'indicatore Online/Offline/Snapshot mostra lo stato reale della rete. Collegamento diretto a un modulo: `index.html#modulo=cielo`.

**Temi**: i colori Tailwind (slate, blu/ciano, ambra, smeraldo, rosso) puntano a variabili CSS definite da `sg-theme.js`, condiviso con la build dell'app (`android-app/tailwind.config.js`). Dalla pagina Snapshot & App (`sg-themes-ui.js`) si scelgono dieci preset (OLED Ciano, **Chiaro**, **Ice**, **Sabbia**, Visione notturna, Ambra, **Foresta**, **Tramonto**, **Viola notte**, Classico v2; i temi chiari invertono da soli le tonalità degli accenti) in griglia a due per riga anche su telefono, e si modificano 11 colori (esadecimale o RGB), si sceglie un preset e si gestiscono i **propri temi**: applica, modifica con «Salva modifiche» (indicatore «modifiche non salvate», «Annulla modifiche»), salva come nuovo, duplica (anche i preset), rinomina, elimina. I temi restano sul dispositivo (anche dopo «Cancella tutti i dati dell'app») e si portano tra app e sito con **Esporta / Importa** (codice `SKYGUARDIAN-TEMI:…` da copiare o file). I numeri usano JetBrains Mono (`fonts/`, licenza OFL), il resto il carattere di sistema. Wear OS mantiene la fisarmonica con Open-Meteo e Sole e Luna.

## Effemeridi 3D

Pannello in fondo alla dashboard (`ephemeris.js`, grafica con Three.js 0.149). Mostra la sfera celeste completa con griglia azimutale per le coordinate del Pannello di Controllo, oppure per la posizione del dispositivo (tasto «Usa coordinate dispositivo», vale solo per questo pannello fino al prossimo «Aggiorna»).

- **Livelli** (barra a destra): posizione e traiettoria del Sole, ora d'oro, ora blu, crepuscoli civile/nautico/astronomico (spicchi all'orizzonte), posizione e traiettoria della Luna, sorgere/tramonto e posizione della Via Lattea.
- **Cursore del tempo**: 24 ore, 1 ora o 365 giorni (tasto `24h`). Parte dalla data del pannello all'ora corrente; data e ora si cambiano toccandole. Gli eventi vicini al cursore si evidenziano nell'elenco.
- **A mano**: trascina per ruotare, pizzica o usa la rotella per lo zoom, ⊙ per la vista dall'alto.
- **Fotocamera**: vista dall'interno della sfera sopra l'immagine della fotocamera, guidata da giroscopio e bussola (telefoni e tablet, sito su HTTPS e app Android).

Tutto è calcolato in locale (SunCalc + formule standard per la Via Lattea): funziona offline e entra negli snapshot. Sul sito Three.js viene scaricato dal CDN solo all'apertura del pannello; nell'app è incluso in `www/vendor`.

## Mappa Stellare

Pannello dopo le Effemeridi (`starmap.js` + dati `skydata.js`, grafica Three.js): il cielo visto dall'osservatore come in un planetario, per le coordinate del Pannello di Controllo o del dispositivo.

- **Contenuti**: 41.487 stelle fino a magnitudine 8 (zoomando compaiono le più deboli), figure, nomi italiani e confini delle costellazioni, Via Lattea, 110 oggetti Messier, Sole, Luna con la fase, pianeti da Mercurio a Nettuno, griglie azimutale ed equatoriale, eclittica e meridiano, suolo, atmosfera diurna e modalità notte (rossa). Tutto si attiva dalla barra a destra.
- **Dettagli**: toccando un oggetto si apre la scheda (nome, sigle, costellazione, magnitudine, colore, tipo spettrale, distanza, coordinate, altezza/azimut, orari di sorgere/culminazione/tramonto) con il tasto «Centra». La ricerca trova stelle, costellazioni, pianeti e Messier.
- **Navigazione**: a mano (trascina, pizzica/rotella o +/− per lo zoom) oppure con giroscopio e bussola, senza fotocamera.
- **Tempo**: cursore 24 ore o 365 giorni, data e ora modificabili, scorrimento ▶ a 1 min/s, 10 min/s o 1 h/s.

Dati: stelle dal catalogo HYG v4.1 (CC BY-SA 4.0, D. Nash / astronexus), costellazioni, Via Lattea e Messier da d3-celestial (BSD-3-Clause, O. Frohn), pianeti con gli elementi orbitali JPL. Il file `skydata.js` è generato e distribuito con licenza CC BY-SA 4.0; si rigenera con:

```bash
node android-app/scripts/build-skydata.js hygdata_v41.csv d3-celestial/data
```

## Posizione e Altitudine

Ultimo pannello (`altimeter.js`, geoide `geoid.js`, plugin Android `AltimeterPlugin.java`). Il tasto «Calcola coordinate e altitudine» raccoglie i campioni per 10, 30 o 60 s e mostra:

- **coordinate** mediate (gradi/primi/secondi e decimali) con la precisione stimata, satelliti usati e quanti in doppia frequenza L5;
- **altitudine per metodo**: GPS (quota s.l.m. nativa di Android 14+ o ellissoide − geoide EGM96 nel browser), barometro tarato sul QNH del METAR più vicino e del modello Open-Meteo (con correzione di temperatura), quota del terreno Copernicus GLO-90; offline il barometro usa la mappa QNH degli snapshot;
- **altitudine complessiva**: media pesata 1/σ² con margine di errore (68% e 95%), allargato se i metodi non concordano;
- **QNH e pressione**: stazione, distanza e orario del METAR, valore del modello, QNH ricostruito dal GPS, pressione misurata e pressione attesa nel punto.

Il barometro è disponibile solo nell'app Android (i browser non lo espongono). Nell'app il METAR viene scaricato dal plugin nativo. Con il pannello aperto, lo snapshot salva la **mappa QNH** (griglia di pressione e temperatura, più i METAR della zona). Dalla pagina Snapshot & App, scheda «🧭 Mappa QNH negli snapshot», si scelgono: fonti (modelli Open-Meteo e/o METAR), uno o più modelli (miglior modello, ECMWF IFS, GFS, ICON, Météo-France), raggio (25–200 km), griglia (5×5 … 13×13), previsione (12–48 h), storico (fino a −72 h), passo (1/3/6 h) e aggiornamento automatico da online ogni 3–24 h. Una stima mostra richieste e kB prima del salvataggio. Le scelte sono predefinite sul dispositivo (predefiniti: modello + METAR, 100 km, 9×9, 48 h, passo 1 h); ogni snapshot conserva le impostazioni con cui è stato creato. I sensori sono accesi solo durante la misura e si spengono quando l'app va in secondo piano.

Il geoide si rigenera con `node android-app/scripts/build-geoid.js <egm96-universal/dist/egm96-universal.cjs.js>` (griglia EGM96 dell'NGA).

## GPS Tracking

Pannello in fondo (`tracker.js`, plugin Android `TrackerPlugin` + servizio `TrackingService`): velocità GPS istantanea con errore e registrazione del percorso con **Avvia / Pausa / Riprendi / Ferma** (in pausa il GPS è spento e il tempo non conta nella media), grafico in tempo reale, mappa, **archivio** dei percorsi (apri, esporta GPX, elimina) ed esportazione GPX.

**Impostazioni di registrazione** (con profili Camminata, Corsa, Bicicletta, Auto, Rilievo di precisione, Risparmio batteria): intervallo tra i punti, distanza minima, precisione minima del punto, precisione per iniziare, errore di velocità ammesso, velocità minima e massima plausibile, pausa automatica (soglia e tempo), fonte della quota (GPS, barometro, combinata), tracciamento GNSS completo, processore sveglio, dati extra nel GPX (precisione, satelliti, velocità e direzione in formato Garmin, pressione). I dati grezzi restano salvati: le impostazioni si applicano al calcolo e all'esportazione. La frequenza L1/L5 la sceglie il chip GNSS (Android non la fa scegliere alle app).

**Esegui in background** (switch, solo app): servizio in primo piano con notifica «SkyGuardian sta registrando» e tasti Pausa/Riprendi e Ferma, wake lock parziale durante la registrazione, richiesta di esenzione dall'ottimizzazione batteria e controllo delle impostazioni del telefono (su Samsung: Batteria «Senza restrizioni» e «Consenti attività in background»). I punti sono scritti su file man mano: se il sistema chiude l'app, il percorso si recupera alla riapertura. Senza background il GPS si ferma con l'app: quei periodi valgono velocità zero e abbassano la media. Il workflow ammette solo questo servizio e i relativi permessi; continua a bloccare receiver, avvio automatico e posizione in background.

### Altitudine e velocità verticale istantanee

Nel riquadro della velocità, a pannello aperto (anche durante un percorso): altitudine con gli stessi metodi del pannello Posizione e Altitudine (`livealt.js` usa `SkyAltimeter.calc`): GPS, barometro tarato sul QNH del METAR più vicino e del modello Open-Meteo (all'apertura, poi ogni 30 minuti o dopo 20 km; offline sulla mappa QNH degli snapshot), quota del terreno (riletta dopo 150 m), con pesi, accordo e QNH ricostruito dal GPS. La riga ⚙️ apre le tendine: fonte della velocità verticale (barometro, quota complessiva, GPS), intervallo della media (5 s … 1 h), unità (m/h o ft/min; quota in m o ft), aggiornamento 1/2/3 Hz, volo (automatico/sempre); preimpostazioni 🥾 Trekking (complessiva, 10 min), 🧗 Arrampicata (barometro, 30 min), ✈️ Aereo (GPS, 10 s, ft/min, ft).

**In volo** (oltre 200 km/h, o più di 300 m sopra il terreno a più di 50 km/h; oppure scelto, o profilo «✈️ Volo in aereo») barometro e terreno sono esclusi: la cabina è pressurizzata (≈ 1.800–2.400 m) e il terreno è lontano; la velocità compare anche in nodi.

**Accelerazione (solo con il volo scelto:** preset Aereo, volo «sempre», profilo Volo in aereo; mai col solo rilevamento): sotto la velocità, accelerazione dal GPS — longitudinale (variazione della velocità Doppler, 3 s), laterale (velocità × variazione della rotta, 3 s), verticale (curvatura della quota GPS, 5 s) e totale — e dall'accelerometro: fattore di carico (|a|/g, 1,00 in volo livellato) con minimo e massimo degli ultimi 30 s, e accelerazione dinamica (a meno la gravità stimata con filtro lento, componenti verticale e orizzontale). Modulo e proiezioni sulla gravità stimata rendono la misura indipendente da come è tenuto il telefono; la media di 1 s attenua vibrazioni e mano (`AccelFilter.java`). Fuori dal volo l'accelerometro è spento. In g e m/s²; anche nei widget Tempo reale (preset Volo) e GPX (profilo Volo) dal 4x2; nella traccia fattore di carico e dinamica per punto, grafico «Accelerazione», massimi nelle statistiche, `<sg:accel>`, `<sg:gload>`, `<sg:dynacc>` nel GPX.

**Nella traccia.** La pressione è salvata in ogni punto (anche in background); a fine percorso, o alla prima apertura con la rete, si scaricano una volta il QNH storico ora per ora lungo il percorso (Open-Meteo; archivio storico oltre 3 mesi) e la quota del terreno, salvati nell'archivio. La quota «Complessiva» (predefinita per camminata, corsa, bici e rilievo) usa il barometro tarato su quel QNH per il profilo e ne corregge la costante con la media pesata di GPS e terreno su tutto il percorso; in volo usa il GPS. Il grafico ha la curva «Vel. verticale» con fonte, intervallo e unità modificabili (salvati nel percorso); le statistiche mostrano salita e discesa più rapide e la media in salita; il GPX ha `<sg:vspeed>` (m/s) e `<sg:flight>` per ogni punto.

### Fermato dal sistema o GPS senza segnale?

Durante la registrazione l'app scrive un battito ogni 5 s, indipendente dal GPS, con due orologi di Android (`elapsedRealtime`, che avanza anche nel sonno, e `uptimeMillis`, che si ferma), i satelliti visti/usati, lo stato energetico e — dalla 2.3 — la **vitalità del GNSS**: da quanto tempo non arrivano aggiornamenti dei satelliti, da quanto non arriva un fix, se il motore GNSS è avviato o fermato, e i limiti del GPS imposti dal risparmio energetico (`getLocationPowerSaveMode`). Ogni buco nei punti è classificato così:

| Situazione nel buco | Classificazione |
|---|---|
| battiti assenti o processore addormentato | 🟨 app congelata dal sistema |
| posizione disattivata | 🟨 posizione disattivata |
| motore GNSS fermato o satelliti non più aggiornati, con l'app attiva | 🟨 GPS fermato dal sistema |
| satelliti agganciati (≥ 4 usati) ma nessun fix consegnato | 🟨 posizioni trattenute dal sistema |
| fix in arrivo ma scartati dai filtri di precisione | 🟥 segnale debole |
| GNSS attivo e aggiornato, meno di 4 satelliti usati | 🟥 senza segnale |

La tabella «Confronto delle prove» dà l'esito di ogni combinazione batteria × risparmio energetico guardando **solo** il tempo fermato dal sistema (🟨): ✅ zero, ⚠️ meno dell'1% della durata, ❌ 1% o più. Il tempo senza segnale (🟥) dipende dal luogo e non conta. Le prove registrate con la 2.2 non avevano lo stato del GNSS (un GPS fermato dal sistema con l'app viva risultava «senza segnale»): sono indicate come «da ripetere». Il livello «Massimo» di Samsung non ha un'API pubblica: è rilevato dalle impostazioni interne quando possibile.

## Widget Android

Cinque widget ridimensionabili, nativi (Java, `RemoteViews`): mostrano più o meno informazioni a seconda della dimensione. Alla creazione (e da «Impostazioni widget» tenendo premuto) si scelgono località, aggiornamento e opacità dello sfondo. Tocco sul widget = aggiorna; icona ↗ = apre l'app sul pannello corrispondente.

| Widget | 1x1 | Più grande |
|---|---|---|
| 🌙 Fase lunare | immagine, fase, % illuminazione, età, sorgere/tramonto | prossime Luna piena/nuova, distanza e diametro (superluna), altezza/azimut; da 4 colonne i prossimi 7 giorni |
| 🌅 Alba e tramonto | alba e tramonto con azimut, zenit, ore di luce | da 2x1 crepuscoli astronomico/nautico/civile, ora blu e ora d'oro |
| 🌤️ Meteo di oggi | simbolo, descrizione, massima/minima e percepite | 2x1 pioggia, vento, UV; da 4x1 o 2 righe previsione oraria 48 h a pagine (◀ ▶) |
| ⛰️ Altitudine | quota stimata (misura di 10 s) | 2x1 coordinate; 2x2 GPS, barometro e terreno con i pesi; 4x1/4x2 QNH (METAR, modello, dal GPS), coordinate DMS, durata 10/30/60 s |
| 🛰️ Registrazione GPX | — (da 4x1) | 4x1 Avvia/Pausa/Ferma, durata e distanza; 4x2 tutti i parametri e il risparmio energetico; 4x3–4x4 mappa con la traccia |

**🧭 Posizione dinamica** (Luna, Sole, Meteo): nelle impostazioni del widget la località è «Fissa» (scelta a mano) o «Dinamica». Con la dinamica il tocco apre per un istante la finestra trasparente, legge un fix rapido e approssimativo (subito se il telefono ne ha uno di meno di 2 minuti, altrimenti il primo da fused/rete/GPS, al massimo 6 s; poi l'ultimo noto) e aggiorna il widget; il nome del comune arriva dopo i dati. Nessuna posizione in background: l'aggiornamento giornaliero usa l'ultima letta (`LocationFix.java`).

**📈 Tempo reale** (da 1x1 a 4x5; completo in 4x4/4x5): la parte in tempo reale del pannello GPS Tracking con ▶/⏹. Da ▶ (finestra lampo) a ⏹ (widget o notifica) gira un servizio con notifica che misura a 1 Hz, fisso: velocità, altitudine con GPS, barometro sul QNH e terreno (pesi e accordo, come nel riquadro: `LiveCalc.java`, testato contro `livealt.js`), velocità verticale. A schermo spento misura ma non ridisegna. Scelte proprie di ogni widget con chip toccabili: fonte (complessiva → barometro → GPS), intervallo (5 s, 10 s, 30 s, 1 min, 5 min), preset 🥾 Trekking (complessiva, 5 min) ↔ ✈️ Volo (GPS, 10 s, volo sempre attivo: barometro e terreno esclusi). Unità metriche con i piedi in piccolo. Da 4 colonne tutto su due colonne (velocità e altitudine | metodi e QNH), velocità verticale su una riga, chip e ▶/⏹ insieme; in 4x4 e 4x5 testo più grande e riquadro QNH completo (METAR con distanza ed età, modello, dal GPS, quota risultante). In 4x1 ci sta tutto il 4x2 (`LiveCompact.java`): tre colonne (velocità e altitudine | GPS, barometro e terreno con i pesi e QNH su 1–4 righe con ✈️ METAR (distanza, età), 🌐 Open-Meteo, 🛰️ dal GPS e pressione misurata; in Volo l'accelerazione | velocità verticale) e una colonna di quattro comandi (fonte, intervallo, preset, ▶/⏹); il tocco sui dati apre l'app. Ogni testo è misurato col font del telefono; larghezze delle colonne e caratteri si scelgono provando tutte le combinazioni, in modo che il testo più piccolo sia il più grande possibile. Screenshot senza telefono: `android-app/widget-shots/run.sh`. Stringendo: 3x2 senza le righe dei metodi; 2x2 senza velocità verticale; 2x1/3x1 e 1x1 solo velocità e altitudine con ▶/⏹.

**Avvio del GPS (app e widget).** Come Google Maps: il GPS di Android (`GPS_PROVIDER`) insieme al Fused Location Provider dei Google Play Services, che dà subito una posizione da rete/Wi-Fi/celle mentre il GPS aggancia i satelliti; appena arriva il GPS il Fused viene ignorato (ogni punto registra la fonte: 1 GPS, 2 Fused). Se la pagina non avvia l'anteprima, la avvia la diagnostica nativa; dopo una pausa dell'app l'anteprima riparte da sola. Quando non arrivano posizioni il pannello mostra il **Registro GPS** (ultime righe: richieste, avvii, errori, prima posizione) e il widget l'ultima riga.

**Quando si attivano.** Luna, Sole e Meteo: solo al tocco, oppure una volta al giorno all'ora scelta (sveglia inesatta: Android può ritardarla di qualche minuto; un ricevitore riprogramma le sveglie dopo il riavvio e non fa altro). Il meteo senza rete mostra gli ultimi dati e riprova una sola volta dopo un'ora. Altitudine: solo al tocco. GPX: solo durante una registrazione (aggiornato ogni 10 s a schermo acceso); da fermo non fa nulla. Il processore resta sveglio solo durante una registrazione o una misura di altitudine.

**GPS dal widget.** Android concede la posizione a un servizio avviato in background solo con «Consenti sempre», che l'app non chiede: il tocco su Misura/Avvia apre per un istante una «finestra lampo» trasparente che avvia il servizio (con notifica) e si chiude. Il percorso GPX usa le ultime impostazioni scelte nell'app; fermato dal widget o dalla notifica ad app chiusa, si salva nell'archivio alla successiva apertura dell'app.

**Compatibilità (Samsung, Pixel, GrapheneOS, Xiaomi/Redmi/POCO, Huawei, Oppo, Vivo, OnePlus…).** Su Android 12+ i widget usano layout responsivi: il widget prepara un layout per ogni dimensione comunicata dal launcher (verticale e orizzontale) e il sistema sceglie quello giusto, con qualsiasi launcher. La dimensione del testo tiene conto dei font di sistema più larghi (MiSans, ColorOS…). Dove il launcher non offre «Impostazioni widget» tenendo premuto (Xiaomi/HyperOS, Android < 12) compare l'icona ⚙; se il launcher non apre la configurazione alla creazione, il widget mostra «Tocca per scegliere la località». Sui telefoni con «Avvio automatico» (Xiaomi, Huawei, Oppo, Vivo, OnePlus) la configurazione spiega cosa abilitare per l'aggiornamento giornaliero e apre direttamente la pagina giusta; su Xiaomi anche «Mostra finestre pop-up in background» per la finestra lampo. Senza servizi Google (GrapheneOS) la posizione attuale usa solo il GPS e il nome della località arriva da OpenStreetMap.

Calcoli nativi verificati in `scripts/test-widgets.js`: Sole e Luna identici a SunCalc 1.9 (la libreria del pannello Sole e Luna), altitudine identica ad `altimeter.js`. Il controllo di sicurezza del manifest (`scripts/check-manifest.js`, eseguito dalla build) ammette solo questi ricevitori e servizi.

## Icone meteo

Icone disegnate (`weathericons.js`) al posto delle emoji, uguali su ogni telefono: il sole di giorno e la falce di luna nelle ore notturne (sole sotto l'orizzonte nella località), anche con nuvole, pioggia, neve, nebbia; coperto, pioggia forte, neve forte e temporale sono uguali di giorno e di notte. Il riepilogo del giorno usa l'icona diurna. Unica fonte per app e widget: `android-app/scripts/build-weather-icons.js` genera i vettoriali Android (`res/drawable/wx_*.xml`) e `WeatherIcons.java`; i test verificano che siano aggiornati.

## Versione

Unica fonte: `version.js` (`window.SKY_VERSION = 'MAGGIORE.MINORE.CORREZIONE'`). Il workflow aggiunge il numero di build come quarto numero: l'APK si chiama `SkyGuardian-v2.4.0.32.apk` (`versionName` «2.4.0.32», `versionCode` crescente) e la versione è visibile nella barra laterale e nella pagina Snapshot & App. Il sito mostra solo i primi tre numeri.

## Aggiornare l'APK senza disinstallare

`android/signing.gradle` firma l'APK con una chiave fissa ricostruita dai segreti GitHub `SKYGUARDIAN_KEYSTORE_BASE64` e `SKYGUARDIAN_KEYSTORE_PASSWORD` (Settings → Secrets and variables → Actions) e usa il numero della build come `versionCode`. Senza segreti l'APK resta firmato con una chiave di debug temporanea.

## Schermo intero

Mappa Stellare ed Effemeridi hanno il tasto ⛶: il riquadro occupa tutto lo schermo insieme alla barra dei livelli e al cursore del tempo. Si esce con ✕, con Esc o con il tasto Indietro (anche nell'app Android).

## Deploy web

Vercel continua a pubblicare la cartella principale come sito statico. Le configurazioni, dipendenze e risorse generate per Android si trovano in `android-app/` e sono escluse dal deploy tramite `.vercelignore`.

## Logo

Snapshot & App → «🎯 Logo»: l'originale più 8 disegni × 12 palette (`sg-logos.js`, unica definizione). Nell'app Android il logo scelto diventa anche l'icona sulla Home: `scripts/build-logos.js` genera in build un'icona e un `activity-alias` per combinazione, e `LogoPlugin.java` ne attiva uno. Il contorno (cerchio, goccia, quadrato) lo decide il launcher.

## Schede e voci

Snapshot & App → «🧭 Schede e voci»: nomi, ordine e visibilità delle schede; nomi e ordine delle voci, spostabili da una scheda all'altra; scheda o voce di apertura e Pannello di controllo aperto o chiuso all'avvio (`sg-nav.js`).

## Testi e densità

Snapshot & App → «🔠 Testi e densità»: quattro dimensioni dei testi e densità comoda o compatta (`sg-display.js`).

## Tema automatico

Snapshot & App → «🌓 Tema automatico»: scegli un tema per il giorno e uno per la notte (Sole sotto −6°, per la località del pannello); `sg-autotheme.js`. Scegliere un tema a mano lo spegne.

## Unità di misura

Snapshot & App → «📏 Unità di misura»: °C/°F, km/h, m/s o nodi, metri o piedi; valgono per app e widget (`sg-units.js`, `Units.java`). Dati salvati, GPX e calcoli restano metrici; restano metriche anche distanze in km, soglie del GPS e spiegazioni tecniche dell'altimetro.

## Nuvole & stasera

Scheda Cielo → voto del cielo notturno, nuvole ora per ora per fascia, sezione del cielo con gli strati alle loro quote, posizione rispetto alle nuvole e accordo tra ECMWF, GFS e ICON (`sg-clouds.js`, dati Open-Meteo; tipo, base e spessore delle nuvole sono stime). Inclusa negli snapshot.

## Cosa guardare

Scheda Cielo → pianeti, Via Lattea, oggetti profondi e costellazioni della notte; eventi in arrivo (sciami, eclissi, congiunzioni, ISS) con le nuvole previste; seeing e trasparenza da 7Timer (`sg-tonight.js`). Nella Mappa stellare il livello «Nuvole» vela il cielo secondo la copertura prevista.

## Sul campo

«🔴 Modalità notte» (in Cosa guardare): schermo rosso, poco luminoso nell'APK e sempre acceso. «🧭 Punta» accanto a un oggetto: bussola che dice dove girare il telefono (`sg-night.js`). Widget Android «Cielo stasera»: voto, ore migliori, Luna.

## Mappa stellare

Schermo intero immersivo (tocco sul vuoto: nasconde o mostra i comandi), scheda con grafico dell'altezza e descrizione, «Segui», «Guidami», preferiti (casella di ricerca vuota) e cerchio del binocolo.

## Build APK

Il workflow GitHub Actions `.github/workflows/build-apk.yml` **non parte ai push**: per risparmiare minuti si avvia solo a mano (scheda **Actions** → **Build Android APK** → **Run workflow**, ramo `main`) e compila il solo APK del telefono (debug), pubblicato come artefatto `SkyGuardian-v<versione>.<build>`. L'APK Wear OS non viene più compilato dal workflow.

Per creare l'APK in locale servono Node.js 18+, Java 17 e Android SDK:

```sh
cd android-app
npm ci
npm test
npx cap add android   # solo la prima volta
npm run sync
cd android
./gradlew :app:assembleDebug
```

`npm test` verifica la logica degli snapshot, il manifest Android e che i file dell'app siano generati dalla sorgente principale. `npm run test:e2e` è un test browser opzionale e richiede Playwright e Chromium.

### Wear OS

`android/wear` è una build autonoma della dashboard Capacitor per smartwatch Wear OS (Android 11/API 30 o successivo). Sul watch il **Pannello di Controllo** mantiene tutti i controlli disponibili nell'app Android; **Open-Meteo** e **Sole e Luna** sono aperti all'avvio, disposti in colonna e ottimizzati per il display circolare. Gli altri pannelli sono nascosti soltanto nella versione watch: l'APK Android del telefono non viene modificato.

La cattura e la consultazione degli snapshot offline usano gli stessi moduli JavaScript e il plugin nativo `OfflineWebCache` dell'app Android. Lo snapshot salva i dati dei pannelli aperti: sul watch Open-Meteo e Sole e Luna sono aperti per impostazione predefinita. Il dato Open-Meteo viene conservato per la consultazione offline e Sole e Luna viene ricalcolato localmente da coordinate e data.

Per compilare soltanto l'APK Wear OS, da `android-app/` eseguire:

```sh
npm run sync
cd android
./gradlew :wear:assembleDebug
```

Il file generato è `android-app/android/wear/build/outputs/apk/debug/wear-debug.apk`. Per installarlo sul watch si può usare ADB tramite Wi-Fi/debug wireless oppure l'installazione di app da Galaxy Wearable.

### Icona Android e schermata di avvio

L'icona (telefono e Wear OS) e la schermata di avvio nascono da **un solo file**: `android-app/icon/icon.png` (PNG quadrato, consigliato 1024×1024). Per cambiarla basta caricare su GitHub un nuovo `icon.png` in quella cartella (istruzioni in `android-app/icon/README.md`): la build esegue `node scripts/build-icons.js` (in locale `npm run icons`) e rigenera `mipmap-*` (normale, rotonda, adattiva con il disegno nella zona sicura centrale), il colore di fondo adattivo e gli `splash.png` neri. Da Android 12 la schermata di avvio di sistema è nera con l'icona (`styles.xml`, `windowSplashScreenBackground`).

### Archivio web negli snapshot Android

Durante la navigazione, il plugin nativo `OfflineWebCache` traccia l'URL corrente dei frame (incluse le navigazioni SPA) anche quando il sito è cross-origin. Alla cattura, l'app ricarica gli iframe dei pannelli aperti partendo da quegli URL e intercetta le richieste GET dei frame, salvando le risposte nell'area privata dell'app, in una cartella distinta per ID snapshot. Il limite è 48 MiB per snapshot e 12 MiB per singola risorsa. In consultazione la WebView usa `LOAD_CACHE_ONLY` e il plugin serve le risorse archiviate per quello snapshot: le risposte non vengono condivise o sovrascritte dagli snapshot successivi. Eliminazione, scadenza e **Cancella tutti i dati** rimuovono anche i relativi file.

Il plugin è registrato in `MainActivity` e il bundle statico lo richiama tramite il bridge Android `Capacitor.Plugins.OfflineWebCache`. Per una build locale, eseguire `npm run sync` prima di Gradle; il workflow GitHub sincronizza automaticamente il progetto Android prima di compilare l'APK.

Gli snapshot creati da versioni precedenti non contengono l'archivio privato e continuano a usare la vecchia cache WebView condivisa.

Se il plugin Android non è presente o non riesce ad attivarsi, lo snapshot dei dati locali continua a caricarsi; vengono disattivati solo gli iframe e il relativo pannello spiega il motivo.

La cattura è best-effort, non un salvataggio completo del sito. Sono archiviate solo richieste GET completate durante la cattura; POST, risposte oltre i limiti, risorse con `Cache-Control: no-store`, contenuti caricati successivamente, richieste senza un referrer associabile, autenticazioni/cookie dinamici e servizi che cambiano origine possono mancare. Risorse web mancanti vengono bloccate durante la consultazione, invece di essere prese dalla cache condivisa o dalla rete; il banner mostra un **Web cache fault** con il numero e alcuni dettagli delle risorse mancanti. I dati dei siti terzi potrebbero quindi apparire incompleti o non interattivi.

L'archivio privato viene mantenuto per le 48h dello snapshot. La dimensione mostrata nella lista distingue i dati strutturati dai MiB web archiviati. Questa funzione è disponibile nell'app Android; la versione web pubblica non può intercettare le risposte cross-origin degli iframe.


Nella pagina Snapshot & App le sezioni (Mappa QNH, Pannelli inclusi, Temi, Preset, I miei temi, Modifica colori) sono tendine richiudibili; chiuse all'avvio, l'ultimo stato è ricordato sul dispositivo.

**Località predefinite** (Snapshot & App, `sg-places.js`): si aggiungono, modificano, riordinano ed eliminano le voci del menu in alto, con nome e coordinate (digitate, scelte sulla mappa o dalla posizione del dispositivo). La prima è caricata all'avvio; «Ripristina elenco iniziale» torna alle voci di fabbrica. Restano sul dispositivo anche dopo «Cancella tutti i dati dell'app».
