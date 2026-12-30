package it.skyguardian.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.widget.RemoteViews;

/**
 * Base dei widget SkyGuardian. Nessun aggiornamento periodico del sistema (updatePeriodMillis = 0):
 * il widget si ridisegna al tocco, quando cambia dimensione e, se scelto, una volta al giorno all'ora
 * impostata (WidgetScheduler). Fuori da questi momenti l'app non viene avviata.
 * Con la posizione dinamica il tocco passa da WidgetActionActivity, che legge la posizione e poi chiede l'aggiornamento.
 */
abstract class BaseWidget extends AppWidgetProvider {
    /** Pannello dell'app aperto dall'icona ↗ */
    abstract String panel();
    /** Dimensione predefinita (dp) se il launcher non la comunica */
    int defaultW() { return 180; }
    int defaultH() { return 100; }
    /** Il widget ha località e orario (Luna, Sole, Meteo) */
    boolean scheduled() { return true; }

    /** Disegna il widget con i dati attuali (o in cache) */
    abstract RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s);

    /** Aggiornamento richiesto (tocco o ora prefissata): di base ricalcola e ridisegna. Il meteo scarica i dati. */
    void refresh(Context ctx, int id, WidgetPrefs p, boolean scheduledRun) {
        p.setUpdated(System.currentTimeMillis());
        draw(ctx, id);
    }

    void onPage(Context ctx, int id, WidgetPrefs p, int delta) { }
    void onDuration(Context ctx, int id, WidgetPrefs p, int seconds) { }

    /**
     * Layout responsivi (Android 12+): un layout per ogni dimensione comunicata dal launcher, e il sistema
     * sceglie quello giusto (verticale/orizzontale, ridimensionamenti) senza avviare l'app. Funziona con
     * qualsiasi launcher (Samsung, Pixel, Xiaomi, GrapheneOS…). Il GPX no: la mappa è pesante e si aggiorna spesso.
     */
    boolean responsive() { return true; }

    /** Dimensione per cui si sta disegnando (per i metodi chiamati da render) */
    WidgetKit.Size current;

    final void draw(Context ctx, int id) {
        Units.load(ctx);
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        WidgetPrefs p = new WidgetPrefs(ctx, id);
        RemoteViews rv;
        try {
            if (!p.configured() && scheduled()) rv = notConfigured(ctx, id);
            else {
                java.util.List<WidgetKit.Size> sizes = WidgetKit.sizes(m, id, defaultW(), defaultH());
                if (Build.VERSION.SDK_INT >= 31 && responsive() && sizes.size() > 1) {
                    java.util.Map<android.util.SizeF, RemoteViews> map = new java.util.LinkedHashMap<>();
                    for (WidgetKit.Size s : sizes) { current = s; map.put(new android.util.SizeF(s.wDp, s.hDp), render(ctx, id, p, s)); }
                    rv = new RemoteViews(map);
                } else {
                    current = sizes.get(0);
                    rv = render(ctx, id, p, current);
                }
            }
        } catch (Exception e) {
            rv = WidgetKit.root(ctx, 85, WidgetKit.broadcast(ctx, getClass(), WidgetKit.ACTION_REFRESH, id, 0, 0), null);
            WidgetKit.add(rv, WidgetKit.blockC(ctx, "⚠️ " + e.getClass().getSimpleName() + ": tocca per riprovare", 11, WidgetKit.RED, 3));
        }
        m.updateAppWidget(id, rv);
    }

    /** Alcuni launcher (es. Xiaomi) non aprono la configurazione alla creazione: il tocco la apre */
    private RemoteViews notConfigured(Context ctx, int id) {
        RemoteViews rv = WidgetKit.root(ctx, 85, WidgetKit.configure(ctx, id), null);
        WidgetKit.add(rv, WidgetKit.blockC(ctx, "⚙️ Tocca per scegliere la località e l'aggiornamento", 11, WidgetKit.MUTED, 4));
        return rv;
    }

    /** Contenitore con tocco = aggiorna e ↗ = apri il pannello */
    RemoteViews root(Context ctx, int id, WidgetPrefs p) {
        android.app.PendingIntent tap = scheduled() && p.dynamic() ? WidgetKit.locate(ctx, getClass(), id)
            : WidgetKit.broadcast(ctx, getClass(), WidgetKit.ACTION_REFRESH, id, 0, 0);
        return WidgetKit.withSettings(ctx, id, WidgetKit.root(ctx, p.alpha(), tap, WidgetKit.openApp(ctx, panel(), id)));
    }

    static void drawAll(Context ctx, Class<? extends BaseWidget> cls) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, cls));
        if (ids == null || ids.length == 0) return;
        try {
            BaseWidget w = cls.newInstance();
            for (int id : ids) w.draw(ctx, id);
        } catch (Exception ignored) { }
    }

    static BaseWidget forClassName(String name) {
        try { return (BaseWidget) Class.forName(name).newInstance(); } catch (Exception e) { return null; }
    }

    // ---------- ciclo di vita
    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        // il sistema chiede di ridisegnare (widget aggiunto, riavvio, aggiornamento dell'app): solo dati in cache
        for (int id : ids) {
            draw(ctx, id);
            if (scheduled()) WidgetScheduler.schedule(ctx, getClass(), id);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager m, int id, Bundle newOptions) {
        draw(ctx, id);   // dimensione cambiata: stessi dati, disposizione diversa
    }

    @Override
    public void onDeleted(Context ctx, int[] ids) {
        for (int id : ids) {
            WidgetScheduler.cancel(ctx, getClass(), id);
            new WidgetPrefs(ctx, id).clear();
        }
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID || a == null || !a.startsWith("it.skyguardian.app.widget.")) {
            super.onReceive(ctx, intent);
            return;
        }
        final WidgetPrefs p = new WidgetPrefs(ctx, id);
        final int value = intent.getIntExtra(WidgetKit.EXTRA_VALUE, 0);
        final Context app = ctx.getApplicationContext();
        switch (a) {
            case WidgetKit.ACTION_REFRESH:
            case WidgetKit.ACTION_DAILY:
            case WidgetKit.ACTION_RETRY: {
                final boolean auto = !WidgetKit.ACTION_REFRESH.equals(a);
                if (WidgetKit.ACTION_DAILY.equals(a)) WidgetScheduler.schedule(app, getClass(), id);   // prossimo giorno
                if (WidgetKit.ACTION_RETRY.equals(a)) p.setRetry(false);
                final PendingResult pr = goAsync();   // il lavoro (anche di rete) finisce entro pochi secondi
                new Thread(() -> {
                    try {
                        refresh(app, id, p, auto);
                        if (p.dynamic() && p.needsName()) {   // prima i dati, poi il nome del posto
                            double la = p.lat(), lo = p.lon();
                            String name = PlaceName.of(app, la, lo);
                            if (name != null && la == p.lat() && lo == p.lon()) { p.setName(name); draw(app, id); }
                        }
                    } catch (Exception ignored) { } finally { pr.finish(); }
                }, "skyguardian-widget").start();
                break;
            }
            case WidgetKit.ACTION_PAGE: onPage(app, id, p, value); break;
            case WidgetKit.ACTION_DURATION: onDuration(app, id, p, value); break;
            default: super.onReceive(ctx, intent);
        }
    }
}
