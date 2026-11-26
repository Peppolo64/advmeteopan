package it.skyguardian.app;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.view.Gravity;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/**
 * Widget Altitudine: si aggiorna SOLO al tocco (misura di 10 s; da 4 colonne si sceglie 10/30/60 s).
 * 1x1 quota stimata; 2x1 + coordinate; 2x2 + GPS, barometro e terreno con i pesi; 4x1/4x2 anche QNH
 * (METAR, modello, ricostruito dal GPS) e coordinate in gradi/primi/secondi.
 */
public class AltitudeWidget extends BaseWidget {
    @Override String panel() { return "sectionAltimetro"; }
    @Override boolean scheduled() { return false; }

    /** Tocco = misura (finestra lampo, poi servizio con notifica) */
    @Override
    RemoteViews root(Context ctx, int id, WidgetPrefs p) {
        WidgetKit.Size s = WidgetKit.size(AppWidgetManager.getInstance(ctx), id, defaultW(), defaultH());
        int dur = s.cols >= 4 ? p.duration() : 10;
        return WidgetKit.root(ctx, p.alpha(), WidgetKit.action(ctx, WidgetActionActivity.MEASURE, id, dur), WidgetKit.openApp(ctx, panel(), id));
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

        if (live != null && live.widgetId == id) {   // ---------- misura in corso
            long el = Math.min(live.durationS, (System.currentTimeMillis() - live.t0) / 1000);
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER);
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "⏳ Misura " + el + "/" + live.durationS + " s", s.cols == 1 ? 10 : 12, WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "🛰️ " + live.fixes + " fix" + (Double.isNaN(live.lastAcc) ? "" : " · ±" + Math.round(live.lastAcc) + " m"), 9, WidgetKit.SOFT));
            if (!Double.isNaN(live.pressure)) WidgetKit.add(rv, WidgetKit.lineC(ctx, "🧭 " + WidgetKit.f(live.pressure, 2) + " hPa", 9, WidgetKit.SOFT));
            if (live.fixes == 0 && el > 4) WidgetKit.add(rv, WidgetKit.blockC(ctx, "in attesa del GPS (meglio all'aperto)", 8, WidgetKit.MUTED, 2));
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
        if (s.cols == 1) {   // ---------- 1x1
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "⛰️ altitudine", 8, WidgetKit.MUTED));
            WidgetKit.add(rv, WidgetKit.big(ctx, alt, 18, WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, pm(sigma), 9, WidgetKit.SOFT));
            if (s.rows >= 2 && hasPos) WidgetKit.add(rv, WidgetKit.blockC(ctx, String.format(Locale.ROOT, "%.5f\n%.5f", lat, lon), 8, WidgetKit.MUTED, 2));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.stamp(r.optLong("t", 0)), 7, WidgetKit.DIM));
            return rv;
        }

        JSONObject gps = r.optJSONObject("gps"), baro = r.optJSONObject("baro"), dem = r.optJSONObject("dem");
        String gpsTxt = gps != null ? "🛰️ GPS " + m(gps.optDouble("h")) + " " + pm(gps.optDouble("sigma")) + " · peso " + pct(gps.optDouble("w")) : "🛰️ GPS: nessun fix con quota";
        String baroTxt = baro != null && baro.has("h") ? "🧭 Baro " + m(baro.optDouble("h")) + " " + pm(baro.optDouble("sigma")) + " · peso " + pct(baro.optDouble("w"))
            : baro != null ? "🧭 Baro " + WidgetKit.f(baro.optDouble("p"), 1) + " hPa (QNH non disponibile)" : "🧭 Barometro assente";
        String demTxt = dem != null ? "🗻 Terreno " + m(dem.optDouble("h")) + " " + pm(dem.optDouble("sigma")) + " · peso " + pct(dem.optDouble("w")) : null;
        String agree = r.optInt("n", 1) + (r.optInt("n", 1) == 1 ? " metodo" : " metodi") + " · accordo " + r.optString("agreement", "—");

        RemoteViews main = s.rows == 1 ? WidgetKit.col(ctx) : WidgetKit.vbox(ctx);
        main.setInt(R.id.w_box, "setGravity", Gravity.CENTER_HORIZONTAL);
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, "⛰️ altitudine s.l.m.", 8, WidgetKit.MUTED));
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, alt, s.rows >= 2 ? 26 : 20, WidgetKit.WHITE));
        WidgetKit.addTo(main, WidgetKit.lineC(ctx, pm(sigma) + (s.rows >= 2 || wide ? " · al 95% ± " + AltitudeCalc.roundSigma(2 * sigma) + " m" : ""), 9, WidgetKit.SOFT));
        if (wide || s.rows >= 2) WidgetKit.addTo(main, WidgetKit.lineC(ctx, agree, 8, WidgetKit.MUTED));

        if (!wide && s.rows == 1) {   // ---------- 2x1, 3x1
            RemoteViews row = WidgetKit.row(ctx);
            WidgetKit.addTo(row, main);
            RemoteViews c = WidgetKit.col(ctx);
            c.setInt(R.id.w_box, "setGravity", Gravity.START);
            WidgetKit.addTo(c, WidgetKit.line(ctx, "📍 coordinate", 8, WidgetKit.MUTED));
            WidgetKit.addTo(c, WidgetKit.line(ctx, hasPos ? String.format(Locale.ROOT, "%.5f° %s", Math.abs(lat), lat >= 0 ? "N" : "S") : "—", 9.5f, WidgetKit.TEXT));
            if (hasPos) WidgetKit.addTo(c, WidgetKit.line(ctx, String.format(Locale.ROOT, "%.5f° %s", Math.abs(lon), lon >= 0 ? "E" : "O"), 9.5f, WidgetKit.TEXT));
            if (hasPos) WidgetKit.addTo(c, WidgetKit.line(ctx, "± " + WidgetKit.f(r.optDouble("posSigma"), 1) + " m", 8, WidgetKit.MUTED));
            WidgetKit.addTo(row, c);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, row);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, stamp, 7, WidgetKit.DIM));
            return rv;
        }

        float sp = s.rows >= 2 ? 9.5f : 8.5f;
        RemoteViews methods = WidgetKit.vbox(ctx);
        methods.setInt(R.id.w_box, "setGravity", Gravity.START);
        WidgetKit.addTo(methods, WidgetKit.line(ctx, gpsTxt, sp, WidgetKit.TEXT));
        if (gps != null && (wide && s.rows >= 2)) WidgetKit.addTo(methods, WidgetKit.line(ctx, "   " + Math.round(gps.optDouble("sats")) + " satelliti" + (gps.optDouble("l5") > 0 ? " (" + Math.round(gps.optDouble("l5")) + " L5)" : "")
            + " · vert. ±" + WidgetKit.f(gps.optDouble("vAcc"), 1) + " m · " + (gps.optBoolean("native") ? "quota s.l.m. di Android" : "geoide EGM96"), 8, WidgetKit.MUTED));
        WidgetKit.addTo(methods, WidgetKit.line(ctx, baroTxt, sp, WidgetKit.TEXT));
        if (wide && baro != null) {
            StringBuilder q = new StringBuilder("   " + WidgetKit.f(baro.optDouble("p"), 2) + " hPa");
            JSONArray qs = baro.optJSONArray("sources");
            for (int i = 0; qs != null && i < qs.length(); i++) {
                JSONObject o = qs.optJSONObject(i);
                q.append(" · ").append(shortLabel(o.optString("label"))).append(" ").append(WidgetKit.f(o.optDouble("qnh"), 1)).append(" ±").append(WidgetKit.f(o.optDouble("sigma"), 1));
            }
            if (baro.has("qnhGps")) q.append(" · dal GPS ").append(WidgetKit.f(baro.optDouble("qnhGps"), 1)).append(" ±").append(WidgetKit.f(baro.optDouble("qnhGpsSigma"), 1));
            WidgetKit.addTo(methods, WidgetKit.block(ctx, q.toString(), 8, WidgetKit.MUTED, s.rows >= 2 ? 2 : 1));
        }
        if (demTxt != null) WidgetKit.addTo(methods, WidgetKit.line(ctx, demTxt, sp, WidgetKit.TEXT));
        String posTxt = hasPos ? "📍 " + coords + " · ±" + WidgetKit.f(r.optDouble("posSigma"), 1) + " m" : "📍 " + coords;

        if (!wide) {   // ---------- 2x2, 3x2…
            WidgetKit.add(rv, main);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, methods);
            WidgetKit.add(rv, WidgetKit.line(ctx, posTxt, 8.5f, WidgetKit.SOFT));
            WidgetKit.add(rv, WidgetKit.line(ctx, stamp, 7, WidgetKit.DIM));
            return rv;
        }
        if (s.rows == 1) {   // ---------- 4x1
            RemoteViews top = WidgetKit.rowFill(ctx);
            WidgetKit.addTo(top, main);
            WidgetKit.addTo(top, WidgetKit.gap(ctx));
            RemoteViews right = WidgetKit.colFill(ctx);
            WidgetKit.addTo(right, methods);
            WidgetKit.addTo(right, WidgetKit.line(ctx, posTxt, 8, WidgetKit.SOFT));
            WidgetKit.addTo(top, right);
            WidgetKit.add(rv, top);
            WidgetKit.add(rv, durations(ctx, id, p));
            return rv;
        }
        // ---------- 4x2 e oltre
        WidgetKit.add(rv, main);
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        WidgetKit.add(rv, methods);
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        WidgetKit.add(rv, WidgetKit.line(ctx, posTxt, 9, WidgetKit.SOFT));
        if (hasPos) WidgetKit.add(rv, WidgetKit.line(ctx, "    " + AltitudeCalc.dms(lat, "N", "S") + "  " + AltitudeCalc.dms(lon, "E", "O"), 8.5f, WidgetKit.MUTED));
        WidgetKit.add(rv, WidgetKit.line(ctx, stamp, 7, WidgetKit.DIM));
        WidgetKit.add(rv, durations(ctx, id, p));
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
