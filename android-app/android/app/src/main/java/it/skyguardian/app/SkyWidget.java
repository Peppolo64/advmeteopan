package it.skyguardian.app;

import android.content.Context;
import android.view.Gravity;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Widget «Cielo stasera»: voto del cielo notturno, ore migliori, Luna e, se c'è spazio, voto ora per ora.
 * Nuvole da Open-Meteo per la località scelta; scarica solo al tocco o all'ora prefissata.
 */
public class SkyWidget extends BaseWidget {
    private static final Map<Integer, String> lastError = new ConcurrentHashMap<>();
    private static final long HOUR = 3600000L;

    @Override String panel() { return "sectionCloudSky"; }

    static String url(double lat, double lon) {
        return String.format(Locale.ROOT, "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f"
            + "&hourly=cloud_cover_low,cloud_cover_mid,cloud_cover_high,relative_humidity_2m,visibility,precipitation"
            + "&timezone=auto&past_days=1&forecast_days=3&timeformat=unixtime", lat, lon);
    }

    @Override
    void refresh(Context ctx, int id, WidgetPrefs p, boolean scheduledRun) {
        WidgetNet.BuildConfigInfo.init(ctx);
        try {
            String json = WidgetNet.get(url(p.lat(), p.lon()), 12000);
            new JSONObject(json).getJSONObject("hourly");   // risposta valida
            p.setData(json, System.currentTimeMillis());
            p.putStr("dplace", p.place());
            p.setRetry(false);
            lastError.remove(id);
        } catch (Exception e) {
            lastError.put(id, "senza rete");
            if (scheduledRun && !p.retryPending()) { p.setRetry(true); WidgetScheduler.retryLater(ctx, SkyWidget.class, id); }
        }
        draw(ctx, id);
    }

    private static double d(JSONArray a, int i) { return a == null || i >= a.length() || a.isNull(i) ? Double.NaN : a.optDouble(i, Double.NaN); }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        RemoteViews rv = root(ctx, id, p);
        String err = lastError.get(id);
        JSONObject j;
        try { j = p.data() != null ? new JSONObject(p.data()) : null; } catch (Exception e) { j = null; }
        if (j == null) {
            WidgetKit.add(rv, WidgetKit.blockC(ctx, err != null ? "⚠️ Previsioni non disponibili (" + err + ").\nTocca per riprovare." : "Tocca per sapere se stasera si vede il cielo", 11, WidgetKit.MUTED, 4));
            return rv;
        }
        TimeZone tz = TimeZone.getTimeZone(j.optString("timezone", "UTC"));
        JSONObject h = j.optJSONObject("hourly");
        JSONArray time = h.optJSONArray("time");
        double lat = p.lat(), lon = p.lon();
        long now = System.currentTimeMillis();
        // la notte in corso fino alle 6, poi la prossima
        long start = SunCalc.localMidnight(now - 6 * HOUR, tz) + 12 * HOUR;

        List<Long> times = new ArrayList<>();
        List<Integer> scores = new ArrayList<>();
        int top = -1;
        for (int i = 0; time != null && i < time.length(); i++) {
            long t = time.optLong(i) * 1000;
            if (t < start || t >= start + 24 * HOUR) continue;
            long mid = t + HOUR / 2;
            double deg = 180 / Math.PI;
            int score = SkyScore.of(d(h.optJSONArray("cloud_cover_low"), i), d(h.optJSONArray("cloud_cover_mid"), i), d(h.optJSONArray("cloud_cover_high"), i),
                d(h.optJSONArray("relative_humidity_2m"), i), d(h.optJSONArray("visibility"), i), d(h.optJSONArray("precipitation"), i),
                SunCalc.sunPosition(mid, lat, lon)[1] * deg, SunCalc.moonPosition(mid, lat, lon)[1] * deg, SunCalc.moonIllumination(mid)[0]);
            if (score < 0) continue;
            times.add(t);
            scores.add(score);
            top = Math.max(top, score);
        }
        // finestra più lunga con voto vicino al massimo
        int from = -1, len = 0;
        for (int i = 0, run = 0; i < scores.size(); i++) {
            run = scores.get(i) >= Math.max(1, top - 1) ? run + 1 : 0;
            if (run > len) { len = run; from = i - run + 1; }
        }
        String best = top < 2 || from < 0 ? "nessuna ora utile" : WidgetKit.fmt("HH:mm", times.get(from), tz) + " – " + WidgetKit.fmt("HH:mm", times.get(from + len - 1) + HOUR, tz);
        double[] il = SunCalc.moonIllumination(start + 10 * HOUR);
        String moon = "🌙 " + Math.round(il[0] * 100) + "%";
        String big = top < 0 ? "—" : top + "/10";
        String verdict = top < 0 ? "Nessun dato" : SkyScore.verdict(top);
        int color = top >= 6 ? WidgetKit.BLUE : top >= 4 ? WidgetKit.AMBER : WidgetKit.ORANGE;
        String stamp = WidgetKit.stamp(p.updatedAt()) + (err != null ? " · ⚠️ " + err : "") + (p.place().isEmpty() ? "" : " · " + (err != null ? p.str("dplace", p.place()) : p.place()));
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        float k = Math.max(0.85f, Math.min(1.7f, Math.min(H / (s.rows >= 2 ? 140f : 66f), W / (s.cols == 1 ? 58f : 150f))));

        rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
        if (s.cols > 1) WidgetKit.add(rv, WidgetKit.lineC(ctx, "🌌 Cielo stasera", 9 * k, WidgetKit.MUTED));
        WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(big, color).get(), (s.cols == 1 ? 16 : 20) * k, color));
        WidgetKit.add(rv, WidgetKit.lineC(ctx, verdict, 9.5f * k, WidgetKit.WHITE));
        if (s.cols == 1) WidgetKit.add(rv, WidgetKit.lineC(ctx, moon, 8 * k, WidgetKit.SOFT));
        else WidgetKit.add(rv, WidgetKit.lineC(ctx, best + "  ·  " + moon, 9 * k, WidgetKit.SOFT));

        if (s.rows >= 2 && s.cols > 1 && !scores.isEmpty()) {   // voto ora per ora
            int n = Math.max(3, Math.min(scores.size(), (s.wDp - 26) / 30));
            int first = Math.max(0, Math.min(from, scores.size() - n));
            RemoteViews strip = WidgetKit.row(ctx);
            for (int i = first; i < first + n && i < scores.size(); i++) {
                RemoteViews cell = WidgetKit.col(ctx);
                int v = scores.get(i);
                WidgetKit.addTo(cell, WidgetKit.lineC(ctx, WidgetKit.fmt("HH", times.get(i), tz), 8 * k, WidgetKit.MUTED));
                WidgetKit.addTo(cell, WidgetKit.lineC(ctx, String.valueOf(v), 11 * k, v >= 6 ? WidgetKit.BLUE : v >= 4 ? WidgetKit.AMBER : WidgetKit.ORANGE));
                WidgetKit.addTo(strip, cell);
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, strip);
        }
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        WidgetKit.add(rv, WidgetKit.lineC(ctx, stamp, 7 * k, WidgetKit.DIM));
        return rv;
    }
}
