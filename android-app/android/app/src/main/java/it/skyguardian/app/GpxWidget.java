package it.skyguardian.app;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Widget Registrazione GPX (da 4x1 a 4x4). Avvia (finestra lampo → servizio in background con notifica,
 * con le ultime impostazioni usate nell'app), Pausa/Riprendi e Ferma. Durante la registrazione il servizio
 * lo aggiorna ogni 10 s a schermo acceso; da fermo non fa nulla. Il percorso finito si salva nell'archivio
 * dell'app alla prossima apertura.
 */
public class GpxWidget extends BaseWidget {
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override String panel() { return "sectionTracking"; }
    @Override boolean scheduled() { return false; }
    @Override boolean responsive() { return false; }
    @Override int defaultW() { return 360; }
    @Override int defaultH() { return 200; }

    /** Ridisegna tutti i widget GPX fuori dal thread principale (la mappa può scaricare tile) */
    static void updateAll(Context ctx) {
        final Context app = ctx.getApplicationContext();
        int[] ids = AppWidgetManager.getInstance(app).getAppWidgetIds(new ComponentName(app, GpxWidget.class));
        if (ids == null || ids.length == 0) return;
        worker.execute(() -> { for (int id : ids) new GpxWidget().draw(app, id); });
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        final PendingResult pr = goAsync();
        final Context app = ctx.getApplicationContext();
        worker.execute(() -> { try { for (int id : ids) draw(app, id); } finally { pr.finish(); } });
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager m, int id, Bundle o) {
        final PendingResult pr = goAsync();
        final Context app = ctx.getApplicationContext();
        worker.execute(() -> { try { draw(app, id); } finally { pr.finish(); } });
    }

    @Override
    void refresh(Context ctx, int id, WidgetPrefs p, boolean scheduledRun) { draw(ctx, id); }

    /** Avvio dal widget (chiamato dalla finestra lampo, con l'app visibile: il GPS è concesso) */
    static boolean startTracking(Context ctx) {
        TrackStore.init(ctx.getFilesDir());
        if (TrackStore.isActive()) return true;
        String settings = WidgetPrefs.lastTrackSettings(ctx);
        if (settings == null) settings = "{\"profile\":\"walk\",\"intervalS\":2,\"minDistanceM\":2,\"maxHAcc\":20,\"maxSpeedAccKmh\":3,\"minSpeedKmh\":1.2,"
            + "\"maxSpeedKmh\":25,\"warmupAcc\":15,\"autoPause\":true,\"autoPauseKmh\":1,\"autoPauseS\":30,\"elevation\":\"combined\",\"fullGnss\":false,\"keepAwake\":true}";
        String cells = CellControl.lastSettings(ctx);
        TrackStore.begin(true, CellControl.withTrack(ctx, settings, null, cells));
        try {
            TrackingService.command(ctx, TrackingService.ACTION_START);
        } catch (Exception e) {
            TrackStore.end();
            return false;
        }
        CellControl.trackStarted(ctx, true, cells);
        TrackerPlugin.notifyEvent("started", "widget");
        updateAll(ctx);
        return true;
    }

    /** Riepilogo dell'ultimo percorso per il widget (prima di chiuderlo) */
    static void rememberLast(Context ctx) {
        if (!TrackStore.isActive()) return;
        try {
            long now = System.currentTimeMillis();
            TrackSummary.Result st = TrackSummary.compute(TrackStore.from(0), TrackStore.pauses(), TrackStore.startedAt(), now, settingsOf(TrackStore.settings()));
            WidgetPrefs.setLastTrackSummary(ctx, km(st.distance) + " · " + WidgetKit.dur(st.elapsed) + " · " + WidgetKit.fmt("dd/MM HH:mm", TrackStore.startedAt(), null));
        } catch (Exception ignored) { }
    }

    static TrackSummary.Settings settingsOf(String json) {
        TrackSummary.Settings s = new TrackSummary.Settings();
        try {
            JSONObject o = new JSONObject(json);
            s.maxHAcc = o.optDouble("maxHAcc", s.maxHAcc); s.warmupAcc = o.optDouble("warmupAcc", s.warmupAcc);
            s.maxSpeedKmh = o.optDouble("maxSpeedKmh", s.maxSpeedKmh); s.minSpeedKmh = o.optDouble("minSpeedKmh", s.minSpeedKmh);
            s.intervalS = o.optDouble("intervalS", s.intervalS);
            s.speedSrc = o.optString("speedSrc", "auto");
        } catch (Exception ignored) { }
        return s;
    }

    static String profileName(String json) {
        try {
            JSONObject o = new JSONObject(json);
            String p = o.optString("profile", ""), own = o.optString("profileName", "");
            if (p.startsWith("u:") && !own.isEmpty()) return own;   // profilo personale: il suo nome
            switch (p) {
                case "plane": return "Volo";
                case "walk": return "Camminata";
                case "run": return "Corsa";
                case "bike": return "Bicicletta";
                case "car": return "Auto / moto";
                case "survey": return "Rilievo";
                case "battery": return "Risparmio batteria";
                default: return "Personalizzato";
            }
        } catch (Exception e) { return "Camminata"; }
    }

    private static double sq0(double x) { return AltitudeCalc.fin(x) ? x : 0; }
    private static String kmh(double v) { return Double.isNaN(v) ? "—" : String.format(Locale.ITALY, "%.1f", Units.speed(v)); }
    private static String km(double m) { return m < 1000 ? Math.round(m) + " m" : String.format(Locale.ITALY, "%.2f km", m / 1000); }

    private static CharSequence power(Context ctx) {
        boolean unr = PowerInfo.ignoringBatteryOptimizations(ctx);
        int saver = PowerInfo.saverLevel(ctx), loc = PowerInfo.locationPowerSaveMode(ctx);
        WidgetKit.Txt t = WidgetKit.txt().add("🔋 ").c(unr ? "Senza restrizioni" : "Ottimizzata", unr ? WidgetKit.EMERALD : WidgetKit.AMBER)
            .add(" · risparmio ").c(saver == 2 ? "MASSIMO" : saver == 1 ? "STANDARD" : "spento", saver == 0 ? WidgetKit.EMERALD : WidgetKit.AMBER);
        if (loc == 1 || loc == 2 || loc == 4) t.c(" · ⚠️ GPS limitato a schermo spento", WidgetKit.RED);
        return t.get();
    }

    private static RemoteViews stat(Context ctx, String label, String value, float sp) {
        RemoteViews c = WidgetKit.col(ctx);
        WidgetKit.addTo(c, WidgetKit.lineC(ctx, label, sp * 0.72f, WidgetKit.MUTED));
        WidgetKit.addTo(c, WidgetKit.lineC(ctx, WidgetKit.txt().b(value, WidgetKit.WHITE).get(), sp, WidgetKit.WHITE));
        return c;
    }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        RemoteViews rv = WidgetKit.withSettings(ctx, id, WidgetKit.root(ctx, p.alpha(), WidgetKit.broadcast(ctx, GpxWidget.class, WidgetKit.ACTION_REFRESH, id, 0, 0), WidgetKit.openApp(ctx, panel(), id)));
        TrackStore.init(ctx.getFilesDir());
        boolean active = TrackStore.isActive(), paused = TrackStore.isPaused(), bg = TrackStore.isBackground();
        String settings = active ? TrackStore.settings() : WidgetPrefs.lastTrackSettings(ctx);
        if (settings == null) settings = "{\"profile\":\"walk\"}";

        if (!active) {   // ---------- pronto
            String last = WidgetPrefs.lastTrackSummary(ctx);
            RemoteViews info = s.rows == 1 ? WidgetKit.col(ctx) : WidgetKit.vbox(ctx);
            info.setInt(R.id.w_box, "setGravity", Gravity.START);
            WidgetKit.addTo(info, WidgetKit.line(ctx, WidgetKit.txt().b("🛰️ Registrazione GPX", WidgetKit.WHITE).c(" · pronto", WidgetKit.MUTED).get(), 12, WidgetKit.WHITE));
            WidgetKit.addTo(info, WidgetKit.line(ctx, "Profilo: " + profileName(settings) + (WidgetPrefs.lastTrackSettings(ctx) != null ? " (ultime impostazioni dell'app)" : ""), 8.5f, WidgetKit.SOFT));
            WidgetKit.addTo(info, WidgetKit.line(ctx, power(ctx), 8.5f, WidgetKit.SOFT));
            if (last != null) WidgetKit.addTo(info, WidgetKit.line(ctx, "Ultimo: " + last, 8.5f, WidgetKit.MUTED));
            RemoteViews start = WidgetKit.button(ctx, "▶ Avvia", R.drawable.widget_btn_green, WidgetKit.action(ctx, WidgetActionActivity.GPX_START, id, 0));
            if (s.rows == 1) {
                RemoteViews row = WidgetKit.rowFill(ctx);
                WidgetKit.addTo(row, info);
                RemoteViews bc = WidgetKit.row(ctx);
                WidgetKit.addTo(bc, start);
                RemoteViews right = WidgetKit.colFill(ctx);
                WidgetKit.addTo(right, bc);
                WidgetKit.addTo(row, right);
                WidgetKit.add(rv, row);
            } else {
                WidgetKit.add(rv, info);
                WidgetKit.add(rv, WidgetKit.spacer(ctx));
                if (s.rows >= 3) WidgetKit.add(rv, WidgetKit.blockC(ctx, "Avvia: registrazione in background con notifica, GPS e processore attivi solo durante il percorso. Il percorso si salva nell'archivio dell'app.", 8.5f, WidgetKit.MUTED, 3));
                if (s.rows >= 3) WidgetKit.add(rv, WidgetKit.spacer(ctx));
                WidgetKit.add(rv, WidgetKit.rowOf(ctx, start));
            }
            return rv;
        }

        // ---------- in registrazione / in pausa
        long now = System.currentTimeMillis();
        TrackSummary.Result st = TrackSummary.compute(TrackStore.from(0), TrackStore.pauses(), TrackStore.startedAt(), now, settingsOf(settings));
        String state = paused ? "⏸ In pausa" : "⏺ Registrazione";
        RemoteViews buttons = WidgetKit.row(ctx);
        if (bg) {
            WidgetKit.addTo(buttons, paused
                ? WidgetKit.button(ctx, "▶ Riprendi", R.drawable.widget_btn_green, WidgetKit.trackingService(ctx, TrackingService.ACTION_RESUME, 1))
                : WidgetKit.button(ctx, "⏸ Pausa", R.drawable.widget_btn_amber, WidgetKit.trackingService(ctx, TrackingService.ACTION_PAUSE, 2)));
            WidgetKit.addTo(buttons, WidgetKit.button(ctx, "⏹ Ferma", R.drawable.widget_btn_red, WidgetKit.trackingService(ctx, TrackingService.ACTION_STOP, 3)));
        } else {
            WidgetKit.addTo(buttons, WidgetKit.button(ctx, "Registrazione nell'app: apri", R.drawable.widget_btn_slate, WidgetKit.openApp(ctx, panel(), id)));
        }
        String gpsTxt = (Double.isNaN(st.hAcc) ? "in attesa del GPS" : "±" + Math.round(st.hAcc) + " m") + (st.sats >= 0 ? " · " + st.sats + " sat" : "");

        if (s.rows == 1) {   // ---------- 4x1
            RemoteViews row = WidgetKit.rowFill(ctx);
            RemoteViews info = WidgetKit.col(ctx);
            info.setInt(R.id.w_box, "setGravity", Gravity.START);
            WidgetKit.addTo(info, WidgetKit.line(ctx, WidgetKit.txt().c(state + " · ", paused ? WidgetKit.AMBER : WidgetKit.RED).b(WidgetKit.dur(st.elapsed) + " · " + km(st.distance), WidgetKit.WHITE).get(), 12, WidgetKit.WHITE));
            WidgetKit.addTo(info, WidgetKit.line(ctx, kmh(st.curKmh) + " " + Units.speedU() + " · media " + kmh(st.avgKmh) + " · max " + kmh(st.maxKmh), 9, WidgetKit.SOFT));
            WidgetKit.addTo(info, WidgetKit.line(ctx, "⛰️ +" + Units.alt(st.gain) + " · " + gpsTxt, 8.5f, WidgetKit.MUTED));
            WidgetKit.addTo(row, info);
            RemoteViews right = WidgetKit.colFill(ctx);
            WidgetKit.addTo(right, buttons);
            WidgetKit.addTo(row, right);
            WidgetKit.add(rv, row);
            return rv;
        }

        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        // valori delle statistiche grandi quanto lo spazio permette (con la mappa, metà altezza resta a lei)
        float sp = WidgetKit.fit((s.rows >= 3 ? H * 0.42f : H) - 34, 6.2f, W / 4, 9, 10, 20);
        WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.txt().c(state, paused ? WidgetKit.AMBER : WidgetKit.RED).add(" · ").add(profileName(settings)).small(" · " + st.accepted + "/" + st.total + " punti", WidgetKit.MUTED).get(), sp * 0.8f, WidgetKit.SOFT));
        RemoteViews r1 = WidgetKit.row(ctx), r2 = WidgetKit.row(ctx);
        WidgetKit.addTo(r1, stat(ctx, "Distanza", km(st.distance), sp));
        WidgetKit.addTo(r1, stat(ctx, "Durata", WidgetKit.dur(st.elapsed), sp));
        WidgetKit.addTo(r1, stat(ctx, "In movimento", WidgetKit.dur(st.moving), sp));
        WidgetKit.addTo(r1, stat(ctx, "Attuale", kmh(st.curKmh) + " " + Units.speedU(), sp));
        WidgetKit.addTo(r2, stat(ctx, "Media", kmh(st.avgKmh) + " " + Units.speedU(), sp - 1));
        WidgetKit.addTo(r2, stat(ctx, "Massima", kmh(st.maxKmh) + " " + Units.speedU(), sp - 1));
        WidgetKit.addTo(r2, stat(ctx, "Dislivello", "+" + Math.round(Units.len(st.gain)) + " / −" + Math.round(Units.len(st.loss)), sp - 1));
        WidgetKit.addTo(r2, stat(ctx, "Quota", Double.isNaN(st.alt) ? "—" : Units.alt(st.alt), sp - 1));
        WidgetKit.add(rv, r1);
        WidgetKit.add(rv, r2);
        if (s.rows >= 3) {   // ---------- mappa
            float dens = WidgetKit.density(ctx);
            int wPx = Math.min(1000, Math.round((s.wDp - 18) * dens));
            int hPx = Math.min(800, Math.round(Math.max(60, s.hDp - 175) * dens));
            double k = Math.sqrt(480000.0 / ((double) wPx * hPx));   // immagine ≤ ~1 MB (limite dei widget)
            if (k < 1) { wPx = (int) (wPx * k); hPx = (int) (hPx * k); dens *= (float) k; }
            WidgetKit.add(rv, WidgetKit.gap(ctx));
            WidgetKit.add(rv, WidgetKit.imageFill(ctx, WidgetMap.render(ctx, st.latLon, st.segmentStarts, wPx, hPx, dens)));
            WidgetKit.add(rv, WidgetKit.gap(ctx));
        } else WidgetKit.add(rv, WidgetKit.spacer(ctx));
        if (settings.contains("\"flight\":true")) {   // profilo Volo in aereo: accelerazione GPS e accelerometro
            java.util.List<double[]> pts = TrackStore.from(Math.max(0, TrackStore.size() - 12));
            int n = pts.size();
            double[] t = new double[n], v = new double[n], c = new double[n], h = new double[n];
            for (int i = 0; i < n; i++) { double[] q = pts.get(i); t[i] = q[0]; v[i] = q[4]; c[i] = q[12]; h[i] = AltitudeCalc.fin(q[6]) ? q[6] : q[7]; }
            double[] g = LiveCalc.accelGps(t, v, c, h, n > 0 ? (long) t[n - 1] : now);
            double[] last = n > 0 ? pts.get(n - 1) : null;
            String gs = AltitudeCalc.fin(g[3]) ? String.format(java.util.Locale.ITALY, "ACC. GPS %.2f g (%.2f m/s²) · long %+.2f lat %+.2f vert %+.2f g", g[3] / AccelFilter.G, g[3], g[0] / AccelFilter.G, sq0(g[1]) / AccelFilter.G, sq0(g[2]) / AccelFilter.G) : "ACC. GPS —";
            String as = last != null && last.length > 14 && AltitudeCalc.fin(last[13]) ? String.format(java.util.Locale.ITALY, "ACCELEROMETRO carico %.2f g · dinamica %.2f m/s² (%.2f g)", last[13], last[14], last[14] / AccelFilter.G) : "ACCELEROMETRO —";
            float asp = Math.max(7, Math.min(sp * 0.7f, W / (60 * WidgetKit.CHAR_EM)));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, gs, asp, WidgetKit.TEXT));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, as, asp, WidgetKit.TEXT));
        }
        CharSequence pw = WidgetKit.txt().add("🛰️ " + gpsTxt + "  ").add(power(ctx)).get();
        WidgetKit.add(rv, WidgetKit.line(ctx, pw, Math.max(7.5f, Math.min(sp * 0.7f, W / (WidgetKit.chars(pw) * WidgetKit.CHAR_EM))), WidgetKit.SOFT));
        WidgetKit.add(rv, buttons);
        WidgetKit.add(rv, WidgetKit.line(ctx, "agg. " + WidgetKit.fmt("HH:mm:ss", now, null) + " · ogni 10 s a schermo acceso", Math.max(7, sp * 0.55f), WidgetKit.DIM));
        return rv;
    }
}
