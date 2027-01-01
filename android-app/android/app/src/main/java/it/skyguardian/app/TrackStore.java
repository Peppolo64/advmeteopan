package it.skyguardian.app;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Punti grezzi del percorso in corso (condivisi tra TrackerPlugin e TrackingService). I filtri
 * (precisione, salti, pausa automatica…) sono applicati dalla pagina, sempre sui dati grezzi.
 * Ogni punto: [t (ms), lat, lon, hAcc, speed (m/s), speedAcc, mslAlt, ellAlt, vAcc, pressure (hPa),
 *              satelliti usati, satelliti su L5, direzione (°), fattore di carico (g), accelerazione dinamica (m/s²)];
 *              i valori assenti sono NaN (gli ultimi due solo in volo, con l'accelerometro acceso).
 * Con «Segnale della rete» attivo, ogni 10 s una riga C con la cella in uso (CellCalc.trackLine).
 * I punti sono anche scritti su file man mano: se il sistema chiude l'app durante un percorso,
 * alla riapertura il percorso si recupera (recover()). Un percorso fermato fuori dall'app (widget,
 * notifica) termina con «F»: resta da salvare nell'archivio finché la pagina non lo conferma («E»).
 * Se ne inizia un altro prima, il precedente è conservato in track-pending-<inizio>.csv.
 */
final class TrackStore {
    static final int FIELDS = 16;   // 13: fattore di carico, 14: accelerazione dinamica (m/s²), solo in volo; 15: fonte (1 GPS, 2 Fused)

    interface Listener { void onPoint(double[] p); }

    private static final List<double[]> points = new ArrayList<>();
    private static final List<long[]> pauses = new ArrayList<>();   // [inizio, fine (0 = in corso)]
    // Battiti ogni 5 s, indipendenti dal GPS: [ora, elapsedRealtime, uptimeMillis, satelliti visti, usati, (segue)
    // GPS acceso, schermo acceso, batteria senza restrizioni, livello risparmio energetico]
    // ..., età ultimo aggiornamento satelliti, età ultimo fix, motore GNSS acceso, limiti GPS del risparmio energetico]
    static final int HB_FIELDS = 13;
    private static final List<long[]> beats = new ArrayList<>();
    private static final List<String> signals = new ArrayList<>();   // righe C: segnale della rete mobile lungo il percorso
    private static boolean active = false, background = false, paused = false;
    private static long startedAt = 0;
    private static String settingsJson = "{}";
    private static Listener listener;
    private static File file;

    private TrackStore() { }

    static synchronized void init(File dir) { if (file == null) file = new File(dir, "track-current.csv"); }

    /** Ultima riga del file del percorso ("" se assente) */
    private static String lastLine(File f) {
        String last = "";
        try (BufferedReader r = new BufferedReader(new FileReader(f))) {
            String s;
            while ((s = r.readLine()) != null) if (!s.isEmpty()) last = s;
        } catch (Exception ignored) { }
        return last;
    }

    static synchronized void begin(boolean inBackground, String settings) {
        // percorso precedente non ancora salvato nell'archivio dell'app: si conserva a parte
        if (file != null && file.exists() && !lastLine(file).startsWith("E,")) {
            File keep = new File(file.getParentFile(), "track-pending-" + System.currentTimeMillis() + ".csv");
            if (!file.renameTo(keep)) { /* si sovrascrive: meglio che bloccare l'avvio */ }
        }
        points.clear();
        pauses.clear();
        beats.clear();
        signals.clear();
        active = true; paused = false;
        background = inBackground;
        startedAt = System.currentTimeMillis();
        settingsJson = settings == null ? "{}" : settings;
        write("S," + startedAt + "," + (background ? 1 : 0) + "," + settingsJson.replace('\n', ' '), false);
    }

    /** Fine del percorso: «F» = concluso, da salvare nell'archivio (lo conferma la pagina con archived()) */
    static synchronized void end() {
        if (!active) return;
        if (paused) closePause(System.currentTimeMillis());
        active = false; paused = false;
        write("F," + System.currentTimeMillis(), true);
    }

    /** La pagina ha salvato il percorso concluso nell'archivio */
    static synchronized void archived() {
        if (!active && file != null && file.exists() && !lastLine(file).startsWith("E,")) write("E," + System.currentTimeMillis(), true);
    }

    static synchronized void pause(long t) {
        if (!active || paused) return;
        paused = true;
        pauses.add(new long[] { t, 0 });
        write("P," + t, true);
    }

    static synchronized void resume(long t) {
        if (!active || !paused) return;
        closePause(t);
        paused = false;
        write("R," + t, true);
    }

    private static void closePause(long t) {
        if (!pauses.isEmpty()) pauses.get(pauses.size() - 1)[1] = t;
    }

    static synchronized boolean isActive() { return active; }
    static synchronized boolean isPaused() { return paused; }
    static synchronized boolean isBackground() { return background; }
    static synchronized long startedAt() { return startedAt; }
    static synchronized int size() { return points.size(); }
    static synchronized String settings() { return settingsJson; }
    static synchronized List<long[]> pauses() {
        List<long[]> out = new ArrayList<>();
        for (long[] p : pauses) out.add(new long[] { p[0], p[1] });
        return out;
    }

    static void add(double[] p) {
        Listener l;
        synchronized (TrackStore.class) {
            if (!active || paused) return;
            points.add(p);
            StringBuilder sb = new StringBuilder("T");
            for (double v : p) sb.append(',').append(Double.isNaN(v) ? "" : String.format(Locale.ROOT, "%.7f", v));
            write(sb.toString(), true);
            l = listener;
        }
        if (l != null) l.onPoint(p);
    }

    static synchronized void beat(long[] b) {
        if (!active || paused) return;
        beats.add(b);
        StringBuilder sb = new StringBuilder("H");
        for (long v : b) sb.append(',').append(v);
        write(sb.toString(), true);
    }

    static synchronized void signal(String line) {
        if (!active || paused) return;
        signals.add(line);
        write(line, true);
    }
    static synchronized List<String> signalsFrom(int index) {
        int i = Math.max(0, Math.min(index, signals.size()));
        return new ArrayList<>(signals.subList(i, signals.size()));
    }

    static synchronized List<long[]> beatsFrom(int index) {
        int i = Math.max(0, Math.min(index, beats.size()));
        return new ArrayList<>(beats.subList(i, beats.size()));
    }

    static synchronized double[] last() { return points.isEmpty() ? null : points.get(points.size() - 1); }

    static synchronized List<double[]> from(int index) {
        int i = Math.max(0, Math.min(index, points.size()));
        return new ArrayList<>(points.subList(i, points.size()));
    }

    static synchronized void setListener(Listener l) { listener = l; }

    private static void write(String line, boolean append) {
        if (file == null) return;
        try (FileWriter w = new FileWriter(file, append)) { w.write(line); w.write('\n'); } catch (Exception ignored) { }
    }

    /** Percorsi conservati a parte, dal più vecchio */
    private static File[] pending() {
        if (file == null) return new File[0];
        File[] f = file.getParentFile().listFiles((d, n) -> n.startsWith("track-pending-") && n.endsWith(".csv"));
        if (f == null) return new File[0];
        java.util.Arrays.sort(f, (a, b) -> a.getName().compareTo(b.getName()));
        return f;
    }

    private static List<String> read(File f) {
        List<String> lines = new ArrayList<>();
        try (BufferedReader r = new BufferedReader(new FileReader(f))) {
            String s;
            while ((s = r.readLine()) != null) lines.add(s);
        } catch (Exception e) { return null; }
        if (lines.isEmpty() || !lines.get(0).startsWith("S,")) return null;
        if (lines.get(lines.size() - 1).startsWith("E,")) return null;   // già nell'archivio
        return lines;
    }

    /**
     * Percorso da salvare nell'archivio: interrotto dal sistema (senza «F»/«E») o concluso fuori dall'app («F»).
     * Righe del file, oppure null. Prima i percorsi conservati a parte, poi quello corrente (se non in corso).
     */
    static synchronized List<String> recover() {
        if (file == null) return null;
        for (File f : pending()) {
            List<String> l = read(f);
            if (l != null) return l;
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
        if (active || !file.exists()) return null;
        return read(file);
    }

    /** Il percorso restituito da recover() è stato salvato (o scartato) dalla pagina */
    static synchronized void discardRecovered() {
        File[] p = pending();
        if (p.length > 0) { //noinspection ResultOfMethodCallIgnored
            p[0].delete(); return; }
        if (!active && file != null && file.exists()) write("E," + System.currentTimeMillis(), true);
    }
}
