package it.skyguardian.app;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Rilevamento delle antenne in corso, condiviso tra CellPlugin, CellService e il widget «Rete».
 * Ogni lettura salvata è una riga del file cells-current.csv: se il sistema chiude l'app, alla riapertura la pagina
 * la recupera. Righe: S (inizio e impostazioni), N (lettura, vedi CellCalc.Scan), X (segnale perso o tornato),
 * P/R (pausa e ripresa), F (fine, con il motivo), E (già nell'archivio dell'app).
 * La pagina legge il file a pezzi (read), così anche un rilevamento di molte ore non passa tutto insieme.
 */
final class CellStore {
    static final String CURRENT = "cells-current.csv";
    private static final String PENDING = "cells-pending-";

    interface Listener { void onStored(int count, long size); }

    private static File dir;
    private static boolean active, paused, background, linked;
    private static long startedAt, pausedAt, pausedMs;
    private static String settings = "{}";
    private static Listener listener;
    static final CellCalc.Stats stats = new CellCalc.Stats();

    private CellStore() { }

    static synchronized void init(File filesDir) { if (dir == null) dir = filesDir; }
    static synchronized boolean isActive() { return active; }
    static synchronized boolean isPaused() { return paused; }
    static synchronized boolean isBackground() { return background; }
    /** Avviato insieme a GPS Tracking: si ferma con lui */
    static synchronized boolean isLinked() { return linked; }
    static synchronized long startedAt() { return startedAt; }
    /** Tempo di rilevamento, pause escluse (ms) */
    static synchronized long elapsed(long now) { return !active ? 0 : Math.max(0, (paused ? pausedAt : now) - startedAt - pausedMs); }
    static synchronized String settings() { return settings; }
    static synchronized void setListener(Listener l) { listener = l; }
    static synchronized long size() { File f = current(); return f != null && f.exists() ? f.length() : 0; }

    private static File current() { return dir == null ? null : new File(dir, CURRENT); }

    private static void write(String line, boolean append) {
        File f = current();
        if (f == null) return;
        try (FileWriter w = new FileWriter(f, append)) { w.write(line); w.write('\n'); } catch (Exception ignored) { }
    }

    static synchronized void begin(boolean inBackground, String settingsJson, boolean withTrack) {
        File f = current();
        if (f != null && f.exists() && !archivedAlready(f)) {   // rilevamento precedente non ancora nell'archivio: si conserva a parte
            if (!f.renameTo(new File(dir, PENDING + System.currentTimeMillis() + ".csv"))) { /* si sovrascrive: meglio che bloccare l'avvio */ }
        }
        active = true; paused = false; background = inBackground; linked = withTrack;
        startedAt = System.currentTimeMillis(); pausedMs = 0; pausedAt = 0;
        settings = settingsJson == null || settingsJson.isEmpty() ? "{}" : settingsJson;
        stats.clear();
        write("S," + startedAt + "," + (background ? 1 : 0) + "," + settings.replace('\n', ' '), false);
    }

    static void add(CellCalc.Scan s) {
        Listener l; int n; long size;
        synchronized (CellStore.class) {
            if (!active || paused) return;
            String line = s.line();
            write(line, true);
            stats.add(s);
            stats.last = line;
            l = listener; n = stats.scans; size = size();
        }
        if (l != null) l.onStored(n, size);
    }

    static synchronized void event(String kind, long t, double lat, double lon) {
        if (!active) return;
        write("X," + t + "," + (CellCalc.fin(lat) && CellCalc.fin(lon) ? String.format(Locale.ROOT, "%.7f,%.7f", lat, lon) : ",") + "," + kind, true);
    }

    static synchronized void pause(long t) {
        if (!active || paused) return;
        paused = true; pausedAt = t;
        write("P," + t, true);
    }
    static synchronized void resume(long t) {
        if (!active || !paused) return;
        paused = false; pausedMs += Math.max(0, t - pausedAt);
        write("R," + t, true);
    }
    static synchronized void end(String reason) {
        if (!active) return;
        active = false; paused = false; linked = false;
        write("F," + System.currentTimeMillis() + "," + reason, true);
    }

    // ---------------------------------------------------------------- recupero dalla pagina
    private static boolean valid(String name) { return name != null && (name.equals(CURRENT) || name.matches(PENDING + "\\d{1,16}\\.csv")); }

    private static boolean archivedAlready(File f) {
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            int n = (int) Math.min(64, r.length());
            byte[] b = new byte[n];
            r.seek(r.length() - n); r.readFully(b);
            String[] l = new String(b, StandardCharsets.UTF_8).split("\n");
            return l.length > 0 && l[l.length - 1].startsWith("E,");
        } catch (Exception e) { return false; }
    }
    private static boolean started(File f) {
        try (BufferedReader r = new BufferedReader(new FileReader(f))) { String s = r.readLine(); return s != null && s.startsWith("S,"); } catch (Exception e) { return false; }
    }

    /** File da salvare nell'archivio dell'app, dal più vecchio; quello corrente solo se il rilevamento non è in corso */
    static synchronized List<String> pending() {
        List<String> out = new ArrayList<>();
        if (dir == null) return out;
        File[] l = dir.listFiles((d, n) -> n.startsWith(PENDING) && valid(n));
        if (l != null) {
            Arrays.sort(l, (a, b) -> a.getName().compareTo(b.getName()));
            for (File f : l) { if (started(f) && !archivedAlready(f)) out.add(f.getName()); else { //noinspection ResultOfMethodCallIgnored
                f.delete(); } }
        }
        File c = current();
        if (!active && c.exists() && started(c) && !archivedAlready(c)) out.add(CURRENT);
        return out;
    }

    /** Pezzo di un file: righe intere a partire da offset */
    static final class Chunk { final List<String> lines = new ArrayList<>(); long next, size; boolean more; }
    static synchronized Chunk read(String name, long offset, int maxBytes) {
        Chunk c = new Chunk();
        c.next = Math.max(0, offset);
        if (dir == null || !valid(name)) return c;
        File f = new File(dir, name);
        if (!f.exists()) return c;
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            c.size = r.length();
            if (c.next >= c.size) return c;
            byte[] b = new byte[(int) Math.min(Math.max(4096, maxBytes), c.size - c.next)];
            r.seek(c.next); r.readFully(b);
            int end = b.length;
            while (end > 0 && b[end - 1] != '\n') end--;   // l'ultima riga potrebbe essere incompleta
            if (end == 0) { if (c.next + b.length < c.size) { c.next += b.length; c.more = true; } return c; }   // riga più lunga del pezzo: si salta
            for (String s : new String(b, 0, end, StandardCharsets.UTF_8).split("\n")) if (!s.isEmpty()) c.lines.add(s);
            c.next += end;
            c.more = c.next < c.size && end < b.length + 1 && c.size - c.next > 0 && hasNewline(r, c.next);
        } catch (Exception ignored) { }
        return c;
    }
    private static boolean hasNewline(RandomAccessFile r, long from) throws java.io.IOException {
        r.seek(from);
        byte[] b = new byte[4096]; int n;
        while ((n = r.read(b)) > 0) for (int i = 0; i < n; i++) if (b[i] == '\n') return true;
        return false;
    }

    /** La pagina ha salvato (o scartato) il file */
    static synchronized void discard(String name) {
        if (dir == null || !valid(name)) return;
        if (name.equals(CURRENT)) { File c = current(); if (!active && c.exists() && !archivedAlready(c)) write("E," + System.currentTimeMillis(), true); }
        else { //noinspection ResultOfMethodCallIgnored
            new File(dir, name).delete(); }
    }

    /** «Cancella anche le antenne»: via tutti i file, se non c'è un rilevamento in corso */
    static synchronized boolean wipe() {
        if (active || dir == null) return false;
        File[] l = dir.listFiles((d, n) -> valid(n));
        boolean ok = true;
        if (l != null) for (File f : l) ok &= f.delete();
        stats.clear();
        return ok;
    }
}
