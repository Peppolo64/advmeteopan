# Screenshot del widget Tempo reale 4x1

`./run.sh` disegna `LiveCompact` (widget Tempo reale 4x1) con il motore grafico vero di Android (Robolectric, grafica nativa, API 34)
in più misure (356×80 come un Samsung a 411 dp, 356×70, 356×100, 400×90, 320×80) e in tre stati (Trekking, Volo, spento),
e salva i PNG in `shots/`, con le dimensioni dei caratteri e delle colonne scelte. Serve per provare il layout senza telefono.

Requisiti: Java 17, Maven, `aapt2` e `android.jar` API 23 (`apt-get install aapt android-sdk-platform-23`).
Le classi di `androidx.test` usate da Robolectric sono sostituite da versioni minime in `stubs/` (non serve il Google Maven).
Su Maven Central conviene un mirror (es. `maven-central.storage-download.googleapis.com`) per il jar di Android, molto grande.
