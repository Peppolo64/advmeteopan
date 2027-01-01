package it.skyguardian.app;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Widget «Rete» (da 2x1 a 4x4): tipo di rete, segnale e antenna in uso, con Avvia, Pausa e Ferma del rilevamento.
 * Da fermo mostra l'ultima lettura e si aggiorna solo al tocco (finestra lampo: con l'app visibile per un istante Android
 * concede la lettura delle celle); durante un rilevamento lo aggiorna CellService ogni 10 s a schermo acceso.
 */
public class NetWidget extends BaseWidget {
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override String panel() { return "sectionReti"; }
    @Override boolean scheduled() { return false; }
    @Override int defaultW() { return 356; }
    @Override int defaultH() { return 170; }

    static void updateAll(Context ctx) {
        final Context app = ctx.getApplicationContext();
        final int[] ids = AppWidgetManager.getInstance(app).getAppWidgetIds(new ComponentName(app, NetWidget.class));
        if (ids == null || ids.length == 0) return;
        worker.execute(() -> { for (int id : ids) new NetWidget().draw(app, id); });
    }

    /** Lettura fatta dal tocco sul widget: resta visibile finché non se ne fa un'altra */
    static void saveReading(Context c, CellReader.Result r) {
        try {
            WidgetPrefs.prefs(c).edit().putString("cells.reading", new JSONObject().put("line", r.copy().line()).put("op", r.operator).put("ok", r.permission && r.locationOn).put("loc", r.locationOn).toString()).apply();
        } catch (Exception ignored) { }
    }
    /** Riepilogo dell'ultimo rilevamento (prima di chiuderlo) */
    static void rememberLast(Context c) {
        CellCalc.Stats s = CellStore.stats;
        WidgetPrefs.prefs(c).edit().putString("cells.last", CellService.count(s.sites.size(), "antenna", "antenne") + " · " + km(s.km) + " · " + WidgetKit.fmt("dd/MM HH:mm", CellStore.startedAt(), null)).apply();
    }
    private static String km(double v) { return String.format(Locale.ITALY, v < 10 ? "%.1f km" : "%.0f km", v); }

    static NetLayout.Data data(Context c) {
        NetLayout.Data d = new NetLayout.Data();
        CellStore.init(c.getFilesDir());
        d.active = CellStore.isActive(); d.paused = CellStore.isPaused();
        CellCalc.Scan s = null; String op = ""; boolean ok = true, loc = true;
        CellReader.Result r = d.active && CellReader.available(c) ? CellReader.get(c).last() : null;
        if (r != null) { s = r.scan; op = r.operator; ok = r.permission && r.locationOn; loc = r.locationOn; }
        else try {
            String saved = WidgetPrefs.prefs(c).getString("cells.reading", null);
            if (saved != null) { JSONObject o = new JSONObject(saved); s = CellCalc.Scan.parse(o.getString("line")); op = o.optString("op", ""); ok = o.optBoolean("ok", true); loc = o.optBoolean("loc", true); }
        } catch (Exception ignored) { }
        fill(d, s, op, ok, loc, CellReader.available(c));
        long now = System.currentTimeMillis();
        if (d.active) {
            CellCalc.Stats st = CellStore.stats;
            d.time = WidgetKit.dur(CellStore.elapsed(now));
            d.counts = CellService.count(st.sites.size(), "antenna", "antenne") + " · " + km(st.km);
            d.series = CellControl.series();
            d.stamp = (d.paused ? "in pausa" : "agg. " + WidgetKit.fmt("HH:mm:ss", now, null)) + " · " + CellService.count(st.scans, "lettura", "letture") + (CellService.still() ? " · fermo: una lettura al minuto" : "");
        } else {
            String last = WidgetPrefs.prefs(c).getString("cells.last", null);
            if (last != null) d.last = last;
            d.stamp = s == null ? "tocca per leggere la rete" : WidgetKit.stamp(s.t) + " · tocca per aggiornare";
        }
        return d;
    }

    static void fill(NetLayout.Data d, CellCalc.Scan s, String op, boolean ok, boolean locationOn, boolean telephony) {
        d.operator = op;
        if (!telephony) { d.message = "Questo dispositivo non ha la rete mobile"; return; }
        if (s == null) { d.message = "Tocca per leggere la rete"; return; }
        CellCalc.Cell c = CellCalc.serving(s.cells);
        if (c == null) {
            d.message = s.svc == 3 ? "Modalità aereo" : !locationOn ? "Accendi la posizione del telefono" : !ok ? "Serve la posizione precisa" : s.svc == 2 ? "Solo chiamate di emergenza" : "Nessun segnale";
            return;
        }
        double v = CellCalc.dbm(c);
        d.level = CellCalc.level(c.gen, v);
        d.net = CellCalc.netLabel(s.net, c);
        d.value = CellCalc.fin(v) ? CellCalc.dbmText(v) : "—";
        d.quality = d.level >= 0 ? CellCalc.LEVEL[d.level] : "";
        String site = CellCalc.siteId(CellCalc.siteKey(c));
        d.site = site.isEmpty() ? (CellCalc.fin(c.pci) ? "Cella con PCI " + CellCalc.num(c.pci) : "") : "Antenna " + site + " · " + CellCalc.sector(c);
        d.band = CellCalc.bandText(c);
        int n = 0;
        for (CellCalc.Cell x : s.cells) if (x.st == 0 && x.sim == c.sim) n++;
        d.more = CellService.count(n, "vicina", "vicine");
    }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        NetLayout.Data d = data(ctx);
        d.open = WidgetKit.openApp(ctx, panel(), id);
        d.read = WidgetKit.action(ctx, WidgetActionActivity.CELL_READ, id, 0);
        d.start = WidgetKit.action(ctx, WidgetActionActivity.CELL_START, id, 0);
        d.tap = d.active ? d.open : d.read;
        if (d.active) {
            d.pause = CellStore.isBackground() ? WidgetKit.cellService(ctx, d.paused ? CellService.ACTION_RESUME : CellService.ACTION_PAUSE, 51) : d.open;
            d.stop = CellStore.isBackground() ? WidgetKit.cellService(ctx, CellService.ACTION_STOP, 52) : d.open;
        }
        RemoteViews rv = WidgetKit.withSettings(ctx, id, WidgetKit.root(ctx, p.alpha(), d.tap, d.open));
        NetLayout.render(ctx, rv, s, d);
        return rv;
    }
}
