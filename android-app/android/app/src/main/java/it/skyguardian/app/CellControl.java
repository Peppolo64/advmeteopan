package it.skyguardian.app;

import android.content.Context;

import org.json.JSONObject;

/**
 * Avvio, pausa e fine del rilevamento delle antenne, da qualunque parte arrivino: pannello «Reti mobili», widget «Rete»,
 * notifica, GPS Tracking (se collegati). Con «Esegui in background» lavora CellService; altrimenti il rilevamento vive qui
 * e si sospende quando l'app non è in primo piano.
 */
final class CellControl {
    private static CellRecorder foreground;
    static final String DEFAULTS = "{\"everyS\":15,\"minM\":25,\"minBattery\":15,\"maxHours\":12,\"slowStill\":true,\"alert\":true,\"keepAwake\":true}";

    private CellControl() { }

    /** Ultime impostazioni scelte nell'app (le riusano il widget e l'avvio insieme a GPS Tracking) */
    static String lastSettings(Context c) { return WidgetPrefs.prefs(c).getString("cells.settings", DEFAULTS); }
    static void saveSettings(Context c, String json, boolean link) { WidgetPrefs.prefs(c).edit().putString("cells.settings", json).putBoolean("cells.link", link).apply(); }
    static boolean linkEnabled(Context c) { return WidgetPrefs.prefs(c).getBoolean("cells.link", false); }

    /** @return "" se avviato, altrimenti il motivo */
    static synchronized String start(Context c, boolean background, String settings, boolean linked) {
        CellStore.init(c.getFilesDir());
        if (CellStore.isActive()) return "";
        if (!CellReader.available(c)) return "Questo dispositivo non ha la rete mobile";
        if (!TrackRecorder.hasFine(c)) return "Serve la posizione PRECISA: Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione";
        CellStore.begin(background, settings, linked);
        synchronized (RECENT) { RECENT.clear(); }
        if (background) {
            try { CellService.command(c, CellService.ACTION_START); }
            catch (Exception e) { CellStore.end("error"); return "Impossibile avviare il rilevamento in background: " + e.getMessage(); }
        } else {
            foreground = new CellRecorder(c, CellRecorder.settingsFrom(settings), false, new Out(c));
            if (!foreground.start()) { foreground = null; CellStore.end("error"); return "Permesso di posizione negato"; }
        }
        CellPlugin.notifyEvent("started", linked ? "track" : "");
        NetWidget.updateAll(c);
        return "";
    }

    static synchronized void pause(Context c, String from) {
        if (!CellStore.isActive() || CellStore.isPaused()) return;
        if (CellStore.isBackground()) { CellService.pauseNow(c); }
        else { CellStore.pause(System.currentTimeMillis()); if (foreground != null) foreground.stop(); }
        CellPlugin.notifyEvent("paused", from);
        NetWidget.updateAll(c);
    }
    static synchronized void resume(Context c, String from) {
        if (!CellStore.isActive() || !CellStore.isPaused()) return;
        if (CellStore.isBackground()) { CellService.resumeNow(c); }
        else { CellStore.resume(System.currentTimeMillis()); if (foreground != null) foreground.start(); }
        CellPlugin.notifyEvent("resumed", from);
        NetWidget.updateAll(c);
    }
    static synchronized void stop(Context c, String reason) {
        if (!CellStore.isActive()) return;
        boolean bg = CellStore.isBackground();
        NetWidget.rememberLast(c);
        CellStore.end(reason);
        if (bg) CellService.stop(c);
        if (foreground != null) { foreground.stop(); foreground = null; }
        CellPlugin.notifyEvent("stopped", reason);
        NetWidget.updateAll(c);
    }

    // ---------------------------------------------------------------- app in primo piano o no (rilevamento senza background)
    static synchronized void appPaused() { if (foreground != null) foreground.stop(); }
    static synchronized void appResumed() { if (foreground != null && CellStore.isActive() && !CellStore.isPaused()) foreground.start(); }
    static synchronized void appClosed(Context c) { if (foreground != null) stop(c, "closed"); }

    // ---------------------------------------------------------------- ultime letture per il grafico del widget «Rete»
    private static final java.util.ArrayDeque<Float> RECENT = new java.util.ArrayDeque<>();
    static float[] series() {
        synchronized (RECENT) { float[] v = new float[RECENT.size()]; int i = 0; for (Float f : RECENT) v[i++] = f; return v; }
    }
    private static void remember(CellCalc.Scan s) {
        CellCalc.Cell c = CellCalc.serving(s.cells);
        synchronized (RECENT) { RECENT.addLast(c == null ? Float.NaN : (float) CellCalc.dbm(c)); while (RECENT.size() > 90) RECENT.removeFirst(); }
    }

    /** Lettura, avvisi e fine automatica: uguali con e senza background */
    static class Out implements CellRecorder.Out {
        final Context c;
        Out(Context ctx) { c = ctx.getApplicationContext(); }
        @Override public void onScan(CellCalc.Scan s, CellReader.Result r, boolean stored) {
            if (stored) CellStore.add(s);
            remember(s);
            CellPlugin.reading(s, r);
        }
        @Override public void onSignal(String kind, CellCalc.Scan s, long lostForMs) {
            boolean lost = kind.equals("lost");
            CellStore.event(kind, s.t, s.lat, s.lon);
            CellPlugin.notifyEvent(kind, "");
            if (CellRecorder.settingsFrom(CellStore.settings()).alert) CellService.signalNotice(c, lost, s, lostForMs);
        }
        @Override public void onAutoStop(String reason) {
            int n = CellStore.stats.scans, sites = CellStore.stats.sites.size();
            stop(c, reason);
            CellService.stopNotice(c, reason, n, sites);
        }
    }

    // ---------------------------------------------------------------- insieme a GPS Tracking
    static void trackStarted(Context c, boolean background) {
        if (!linkEnabled(c)) return;
        CellStore.init(c.getFilesDir());
        if (CellStore.isActive()) return;   // già avviato a mano: resta indipendente
        String s = lastSettings(c);
        String why = start(c, background, s, true);
        if (!why.isEmpty()) TrackRecorder.log("antenne: non avviate con il percorso: " + why);
    }
    static void trackPaused(Context c) { if (CellStore.isLinked()) pause(c, "track"); }
    static void trackResumed(Context c) { if (CellStore.isLinked()) resume(c, "track"); }
    static void trackStopped(Context c) { if (CellStore.isLinked()) stop(c, "track"); }

    static boolean optBool(String json, String k, boolean d) { try { return new JSONObject(json).optBoolean(k, d); } catch (Exception e) { return d; } }
}
