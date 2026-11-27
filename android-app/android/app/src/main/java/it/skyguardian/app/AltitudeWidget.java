package it.skyguardian.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.view.Gravity;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Widget Altitudine: si aggiorna SOLO al tocco (misura di 10 s; da 4 colonne si sceglie 10/30/60 s).
 * 1x1 quota stimata; 2x1 + coordinate; 2x2 + GPS, barometro e terreno con i pesi; 4x1/4x2 anche QNH
 * (METAR, modello, ricostruito dal GPS) e coordinate in gradi/primi/secondi.
 */
public class AltitudeWidget extends BaseWidget {
    static final String ACTION_STOP = "it.skyguardian.app.widget.MEASURE_STOP";

    /** ⏹ durante la misura: si ferma subito e si calcola con i dati raccolti fino a quel momento */
    @Override
    public void onReceive(Context ctx, android.content.Intent intent) {
        if (ACTION_STOP.equals(intent.getAction())) { AltitudeService.requestStop(); return; }
        super.onReceive(ctx, intent);
    }

    @Override String panel() { return "sectionAltimetro"; }
    @Override boolean scheduled() { return false; }

    /** Tocco = misura (finestra lampo, poi servizio con notifica) */
    @Override
    RemoteViews root(Context ctx, int id, WidgetPrefs p) {
        WidgetKit.Size s = current != null ? current : WidgetKit.size(AppWidgetManager.getInstance(ctx), id, defaultW(), defaultH());
        int dur = s.cols >= 4 ? p.duration() : 10;
        return WidgetKit.withSettings(ctx, id, WidgetKit.root(ctx, p.alpha(), WidgetKit.action(ctx, WidgetActionActivity.MEASURE, id, dur), WidgetKit.openApp(ctx, panel(), id)));
    }

    static void drawOne(Context ctx, int id) {
        if (id != 0) new AltitudeWidget().draw(ctx, id);
    }

    private static String m(double v) { return Double.isNaN(v) ? "—" : String.format(Locale.ITALY, "%,d m", Math.round(v)); }
    private static String pm(double s) { return "± " + AltitudeCalc.roundSigma(s) + " m"; }
    private static String pct(double w) { return Math.round(w * 100) + "%"; }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        RemoteViews rv = root(ctx, id, p);
        AltitudeService.Live live = AltitudeService.live;
        boolean wide = s.cols >= 4;

        if (live != null && live.widgetId == id) {   // ---------- misura in corso: il tocco (o ⏹) la ferma e calcola subito
            PendingIntent stop = WidgetKit.broadcast(ctx, AltitudeWidget.class, ACTION_STOP, id, 5, 0);
            rv = WidgetKit.withSettings(ctx, id, WidgetKit.root(ctx, p.alpha(), stop, WidgetKit.openApp(ctx, panel(), id)));
            long el = Math.min(live.durationS, (System.currentTimeMillis() - live.t0) / 1000);
            float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
            boolean btn = s.cols >= 2 && H > 70;
            float sp = WidgetKit.fit(H - (btn ? 34 : 0), 4.2f, W, 20, 7, 15);
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER);
            if (live.computing) {
                WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b("🧮 Calcolo…", WidgetKit.WHITE).get(), sp * 1.15f, WidgetKit.WHITE));
                WidgetKit.add(rv, WidgetKit.blockC(ctx, "METAR, modello e terreno (serve la rete)", sp * 0.85f, WidgetKit.MUTED, 2));
                return rv;
            }
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b("⏳ Misura " + el + "/" + live.durationS + " s", WidgetKit.WHITE).get(), sp * 1.15f, WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "🛰️ " + live.fixes + " fix" + (Double.isNaN(live.lastAcc) ? "" : " · ±" + Math.round(live.lastAcc) + " m"), sp, WidgetKit.SOFT));
            if (!Double.isNaN(live.pressure)) WidgetKit.add(rv, WidgetKit.lineC(ctx, "🧭 " + WidgetKit.f(live.pressure, 2) + " hPa", sp, WidgetKit.SOFT));
            if (live.fixes == 0 && el > 4) WidgetKit.add(rv, WidgetKit.blockC(ctx, "in attesa del GPS (meglio all'aperto)", sp * 0.85f, WidgetKit.MUTED, 2));
            if (btn) WidgetKit.add(rv, WidgetKit.rowOf(ctx, WidgetKit.button(ctx, "⏹ Stop e calcola", R.drawable.widget_btn_red, stop)));
            else WidgetKit.add(rv, WidgetKit.lineC(ctx, "tocca per fermare", sp * 0.8f, WidgetKit.MUTED));
            return rv;
        }

        JSONObject r;
        try { r = p.data() != null ? new JSONObject(p.data()) : null; } catch (Exception e) { r = null; }
        if (r == null) {
            WidgetKit.add(rv, WidgetKit.blockC(ctx, s.cols == 1 ? "⛰️\nTocca per misurare" : "⛰️ Tocca per misurare l'altitudine (" + (wide ? p.duration() : 10) + " s)", 11, WidgetKit.MUTED, 3));
            if (wide) { WidgetKit.add(rv, WidgetKit.spacer(ctx)); WidgetKit.add(rv, durations(ctx, id, p)); }
            return rv;
        }
        boolean ok = r.optBoolean("ok", false);
        double h = r.optDouble("h", Double.NaN), sigma = r.optDouble("sigma", Double.NaN);
        String stamp = WidgetKit.stamp(r.optLong("t", 0)) + " · " + r.optInt("dur", 10) + " s" + (r.optBoolean("online", true) ? "" : " · offline");
        boolean hasPos = r.has("lat");
        double lat = r.optDouble("lat", Double.NaN), lon = r.optDouble("lon", Double.NaN);
        String coords = hasPos ? String.format(Locale.ROOT, "%.5f, %.5f", lat, lon) : "coordinate non disponibili";

        if (!ok) {
            WidgetKit.add(rv, WidgetKit.blockC(ctx, "⚠️ " + r.optString("msg", "Misura non riuscita"), s.cols == 1 ? 8.5f : 10, WidgetKit.RED, 4));
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            if (wide) WidgetKit.add(rv, durations(ctx, id, p));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, stamp, 7, WidgetKit.DIM));
            return rv;
        }

        CharSequence alt = WidgetKit.txt().b(m(h), WidgetKit.WHITE).get();
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        if (s.cols == 1) {   // ---------- 1x1
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
            float sp = WidgetKit.fit(H * 0.45f, 2.4f + (s.rows >= 2 && hasPos ? 2 : 0), W, 11, 7, 14);
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "⛰️ altitudine", sp * 0.85f, WidgetKit.MUTED));
            WidgetKit.add(rv, WidgetKit.big(ctx, alt, 18, WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, pm(sigma), sp, WidgetKit.SOFT));
            if (s.rows >= 2 && hasPos) WidgetKit.add(rv, WidgetKit.blockC(ctx, String.format(Locale.ROOT, "%.5f\n%.5f", lat, lon), sp * 0.9f, WidgetKit.MUTED, 2));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.stamp(r.optLong("t", 0)), Math.max(6.5f, sp * 0.65f), WidgetKit.DIM));
            return rv;
        }

        JSONObject gps = r.optJSONObject("gps"), baro = r.optJSONObject("baro"), dem = r.optJSONObject("dem");
        String gpsTxt = gps != null ? "🛰️ GPS " + m(gps.optDouble("h")) + " " + pm(gps.optDouble("sigma")) + " · peso " + pct(gps.optDouble("w")) : "🛰️ GPS: nessun fix con quota";
        String baroTxt = baro != null && baro.has("h") ? "🧭 Baro " + m(baro.optDouble("h")) + " " + pm(baro.optDouble("sigma")) + " · peso " + pct(baro.optDouble("w"))
            : baro != null ? "🧭 Baro " + WidgetKit.f(baro.optDouble("p"), 1) + " hPa (QNH non disponibile)" : "🧭 Barometro assente";
        String demTxt = dem != null ? "🗻 Terreno " + m(dem.optDouble("h")) + " " + pm(dem.optDouble("sigma")) + " · peso " + pct(dem.optDouble("w")) : null;
        String agree = r.optInt("n", 1) + (r.optInt("n", 1) == 1 ? " metodo" : " metodi") + " · accordo " + r.optString("agreement", "—");
        String gpsDetail = gps != null ? "    " + Math.round(gps.optDouble("sats")) + " satelliti" + (gps.optDouble("l5") > 0 ? " (" + Math.round(gps.optDouble("l5")) + " L5)" : "")
            + " · vert. ±" + WidgetKit.f(gps.optDouble("vAcc"), 1) + " m · " + (gps.optBoolean("native") ? "quota s.l.m. di Android" : "geoide EGM96") : null;
        String qnhTxt = null;
        if (baro != null) {
            StringBuilder q = new StringBuilder("    " + WidgetKit.f(baro.optDouble("p"), 2) + " hPa");
            JSONArray qs = baro.optJSONArray("sources");
            for (int i = 0; qs != null && i < qs.length(); i++) {
                JSONObject o = qs.optJSONObject(i);
                q.append(" · ").append(shortLabel(o.optString("label"))).append(" ").append(WidgetKit.f(o.optDouble("qnh"), 1)).append(" ±").append(WidgetKit.f(o.optDouble("sigma"), 1));
            }
            if (baro.has("qnhGps")) q.append(" · dal GPS ").append(WidgetKit.f(baro.optDouble("qnhGps"), 1)).append(" ±").append(WidgetKit.f(baro.optDouble("qnhGpsSigma"), 1));
            qnhTxt = q.toString();
        }
        String posTxt = hasPos ? "📍 " + coords + " · ±" + WidgetKit.f(r.optDouble("posSigma"), 1) + " m" : "📍 " + coords;
        String dmsTxt = hasPos ? "    " + AltitudeCalc.dms(lat, "N", "S") + "  " + AltitudeCalc.dms(lon, "E", "O") : null;

        if (!wide && s.rows == 1) {   // ---------- 2x1, 3x1: quota | coordinate
            float colW = (W - 8) / 2;
            float sp = WidgetKit.fit(H, 5.6f, colW, 13, 7, 15);
            RemoteViews row = WidgetKit.row(ctx);
            RemoteViews main = WidgetKit.col(ctx);
            WidgetKit.addTo(main, WidgetKit.lineC(ctx, "⛰️ altitudine", sp * 0.85f, WidgetKit.MUTED));
            WidgetKit.addTo(main, WidgetKit.lineC(ctx, alt, Math.min(sp * 2.2f, colW / (WidgetKit.chars(m(h)) * (WidgetKit.CHAR_EM + 0.02f))), WidgetKit.WHITE));
            WidgetKit.addTo(main, WidgetKit.lineC(ctx, pm(sigma), sp, WidgetKit.SOFT));
            WidgetKit.addTo(row, main);
            WidgetKit.addTo(row, WidgetKit.gap(ctx));
            RemoteViews c = WidgetKit.col(ctx);
            c.setInt(R.id.w_box, "setGravity", Gravity.START);
            WidgetKit.addTo(c, WidgetKit.line(ctx, "📍 coordinate", sp * 0.85f, WidgetKit.MUTED));
            WidgetKit.addTo(c, WidgetKit.line(ctx, hasPos ? String.format(Locale.ROOT, "%.5f° %s", Math.abs(lat), lat >= 0 ? "N" : "S") : "—", sp, WidgetKit.TEXT));
            if (hasPos) WidgetKit.addTo(c, WidgetKit.line(ctx, String.format(Locale.ROOT, "%.5f° %s", Math.abs(lon), lon >= 0 ? "E" : "O"), sp, WidgetKit.TEXT));
            if (hasPos) WidgetKit.addTo(c, WidgetKit.line(ctx, "± " + WidgetKit.f(r.optDouble("posSigma"), 1) + " m", sp * 0.85f, WidgetKit.MUTED));
            WidgetKit.addTo(row, c);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, row);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, stamp, Math.max(6.5f, sp * 0.65f), WidgetKit.DIM));
            return rv;
        }

        if (wide && s.rows == 1) {   // ---------- 4x1: quota a sinistra, metodi a destra, durate sotto
            float topH = H - 34;
            List<String> lines = new ArrayList<>();
            lines.add(gpsTxt); lines.add(baroTxt);
            if (demTxt != null) lines.add(demTxt);
            lines.add(posTxt);
            float rightW = (W - 8) * 0.64f;
            float sp = WidgetKit.fit(topH, lines.size() + 0.1f, rightW, WidgetKit.maxChars(lines.toArray(new String[0])), 7, 14);
            RemoteViews top = WidgetKit.rowFill(ctx);
            RemoteViews main = WidgetKit.colFill(ctx);
            main.setInt(R.id.w_box, "setGravity", Gravity.CENTER);
            WidgetKit.addTo(main, WidgetKit.lineC(ctx, alt, Math.min(topH / 2.2f, (W - rightW - 8) / (WidgetKit.chars(m(h)) * (WidgetKit.CHAR_EM + 0.02f))), WidgetKit.WHITE));
            WidgetKit.addTo(main, WidgetKit.lineC(ctx, pm(sigma), sp, WidgetKit.SOFT));
            WidgetKit.addTo(main, WidgetKit.lineC(ctx, stamp, Math.max(6.5f, sp * 0.65f), WidgetKit.DIM));
            WidgetKit.addTo(top, main);
            WidgetKit.addTo(top, WidgetKit.gap(ctx));
            RemoteViews right = WidgetKit.colFill(ctx);
            right.setInt(R.id.w_box, "setGravity", Gravity.CENTER_VERTICAL | Gravity.START);
            for (int i = 0; i < lines.size(); i++) WidgetKit.addTo(right, WidgetKit.line(ctx, lines.get(i), sp, i == lines.size() - 1 ? WidgetKit.SOFT : WidgetKit.TEXT));
            WidgetKit.addTo(top, right);
            WidgetKit.add(rv, top);
            WidgetKit.add(rv, durations(ctx, id, p));
            return rv;
        }

        // ---------- 2x2 e oltre, 4x2 e oltre: tutto in colonna, testo grande quanto lo spazio permette
        List<String[]> lines = new ArrayList<>();   // {testo, colore: t testo, m attenuato, s chiaro}
        lines.add(new String[] { gpsTxt, "t" });
        if (wide && gpsDetail != null) lines.add(new String[] { gpsDetail, "m" });
        lines.add(new String[] { baroTxt, "t" });
        if (wide && qnhTxt != null) lines.add(new String[] { qnhTxt, "m" });
        if (demTxt != null) lines.add(new String[] { demTxt, "t" });
        lines.add(new String[] { posTxt, "s" });
        if (wide && dmsTxt != null) lines.add(new String[] { dmsTxt, "m" });
        int ch = 0;
        for (String[] l : lines) ch = Math.max(ch, WidgetKit.chars(l[0]));
        float avail = H - (wide ? 36 : 0);
        float sp = WidgetKit.fit(avail, lines.size() + 0.7f + 4.6f, W, ch, 7, 16);
        float bigSp = Math.min(sp * 2.6f, W / (WidgetKit.chars(m(h)) * (WidgetKit.CHAR_EM + 0.02f)));
        RemoteViews main = WidgetKit.vbox(ctx);
        main.setInt(R.id.w_box, "setGravity", Gravity.CENTER_HORIZONTAL);
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, "⛰️ altitudine s.l.m.", sp * 0.85f, WidgetKit.MUTED));
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, alt, bigSp, WidgetKit.WHITE));
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, pm(sigma) + (W / (sp * 0.4f) > 26 ? " · al 95% ± " + AltitudeCalc.roundSigma(2 * sigma) + " m" : ""), sp, WidgetKit.SOFT));
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, agree, sp * 0.85f, WidgetKit.MUTED));
        WidgetKit.add(rv, main);
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        for (String[] l : lines) {
            boolean detail = "m".equals(l[1]);
            WidgetKit.add(rv, WidgetKit.line(ctx, l[0], detail ? sp * 0.88f : sp, detail ? WidgetKit.MUTED : "s".equals(l[1]) ? WidgetKit.SOFT : WidgetKit.TEXT));
        }
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        WidgetKit.add(rv, WidgetKit.line(ctx, stamp, Math.max(6.5f, sp * 0.65f), WidgetKit.DIM));
        if (wide) WidgetKit.add(rv, durations(ctx, id, p));
        return rv;
    }

    private static String shortLabel(String l) {
        if (l.startsWith("METAR ")) { int i = l.indexOf(' ', 6); return i > 0 ? l.substring(0, i) : l; }
        return l.startsWith("Modello") ? "modello" : l;
    }

    /** Pulsanti 10/30/60 s: ognuno avvia subito una misura di quella durata (e la ricorda per il tocco) */
    private RemoteViews durations(Context ctx, int id, WidgetPrefs p) {
        RemoteViews row = WidgetKit.row(ctx);
        int cur = p.duration();
        for (int d : new int[] { 10, 30, 60 }) {
            WidgetKit.addTo(row, WidgetKit.button(ctx, "▶ " + d + " s", d == cur ? R.drawable.widget_btn_blue : R.drawable.widget_btn_slate,
                WidgetKit.action(ctx, WidgetActionActivity.MEASURE, id, d)));
        }
        return row;
    }
}
