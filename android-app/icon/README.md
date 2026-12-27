# Icona dell'app

`icon.png` è l'**unica sorgente** dell'icona di SkyGuardian (telefono e Wear OS) e della schermata di avvio.

## Come cambiarla
1. Prepara un PNG **quadrato**, consigliato **1024×1024** (se non è quadrato si usa il quadrato centrale).
2. Tieni il disegno importante nel **cerchio centrale** (circa il 66% del lato): i launcher Android ritagliano l'icona a cerchio, goccia o quadrato arrotondato.
3. Su GitHub apri questa cartella → **Add file › Upload files** → carica il file chiamandolo esattamente `icon.png` (sostituisce quello attuale) → *Commit*.
4. La build dell'APK (GitHub Actions, da avviare a mano: **Actions → Build Android APK → Run workflow**) esegue `node scripts/build-icons.js` e genera tutte le misure:
   icone `mipmap-*` (normale, rotonda, adattiva), colore di fondo dell'icona adattiva (preso dall'angolo in alto a sinistra) e schermate di avvio nere.

In locale: `cd android-app && npm run icons`.
