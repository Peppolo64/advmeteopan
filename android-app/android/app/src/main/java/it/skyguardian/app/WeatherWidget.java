package it.skyguardian.app;

import android.content.Context;
import android.view.Gravity;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Widget Meteo di oggi (Open-Meteo) per la località scelta. 1x1: simbolo, descrizione, massima/minima e
 * percepite. 2x1: dettagli (pioggia, vento, UV). Da 4 colonne o 2 righe: previsione oraria per 48 ore,
 * a pagine (◀ ▶: i widget Android non scorrono in orizzontale). Scarica solo al tocco o all'ora prefissata;
 * senza rete mostra gli ultimi dati e, se automatico, riprova una sola volta dopo un'ora.
 */
public class WeatherWidget extends BaseWidget {
    private static final Map<Integer, String> lastError = new ConcurrentHashMap<>();
    private static final Map<Integer, Integer> pageCount = new ConcurrentHashMap<>();
    private float k = 1;
    private float z(float v) { return v * k; }

    @Override String panel() { return "sectionOpenMeteo"; }
    @Override int defaultW() { return 360; }
    @Override int defaultH() { return 200; }

    static String url(double lat, double lon) {
        return String.format(Locale.ROOT, "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f"
            + "&daily=weathercode,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,"
            + "precipitation_probability_max,windspeed_10m_max,windgusts_10m_max,wind_direction_10m_dominant,uv_index_max"
            + "&hourly=temperature_2m,apparent_temperature,weathercode,precipitation,precipitation_probability,windspeed_10m,winddirection_10m,relative_humidity_2m"
            + "&timezone=auto&forecast_days=3&timeformat=unixtime", lat, lon);
    }

    @Override
    void refresh(Context ctx, int id, WidgetPrefs p, boolean scheduledRun) {
        WidgetNet.BuildConfigInfo.init(ctx);
        try {
            String json = WidgetNet.get(url(p.lat(), p.lon()), 12000);
            new JSONObject(json).getJSONObject("daily");   // risposta valida
            p.setData(json, System.currentTimeMillis());
            p.putStr("dplace", p.place());
            p.setPage(0);
            p.setRetry(false);
            lastError.remove(id);
        } catch (Exception e) {
            lastError.put(id, "senza rete");
            if (scheduledRun && !p.retryPending()) { p.setRetry(true); WidgetScheduler.retryLater(ctx, WeatherWidget.class, id); }
        }
        draw(ctx, id);
    }

    @Override
    void onPage(Context ctx, int id, WidgetPrefs p, int delta) {
        Integer max = pageCount.get(id);
        p.setPage(Math.max(0, Math.min(max != null ? max - 1 : 5, p.page() + delta)));
        draw(ctx, id);
    }

    // ---------- traduzione WMO (come il pannello Open-Meteo dell'app)
    static String[] wmo(int code) {
        switch (code) {
            case 0: return new String[] { "☀️", "Sereno" };
            case 1: return new String[] { "🌤️", "Poco nuvoloso" };
            case 2: return new String[] { "⛅", "Parzialmente nuvoloso" };
            case 3: return new String[] { "☁️", "Coperto" };
            case 45: return new String[] { "🌫️", "Nebbia" };
            case 48: return new String[] { "🌫️", "Nebbia con brina" };
            case 51: return new String[] { "🌧️", "Pioviggine leggera" };
            case 53: return new String[] { "🌧️", "Pioviggine moderata" };
            case 55: return new String[] { "🌧️", "Pioviggine forte" };
            case 56: case 57: return new String[] { "🌧️", "Pioviggine gelata" };
            case 61: return new String[] { "🌧️", "Pioggia leggera" };
            case 63: return new String[] { "🌧️", "Pioggia moderata" };
            case 65: return new String[] { "🌧️", "Pioggia forte" };
            case 66: case 67: return new String[] { "🌧️", "Pioggia gelata" };
            case 71: return new String[] { "🌨️", "Neve leggera" };
            case 73: return new String[] { "🌨️", "Neve moderata" };
            case 75: return new String[] { "🌨️", "Neve forte" };
            case 77: return new String[] { "🌨️", "Granelli di neve" };
            case 80: return new String[] { "🌦️", "Rovesci leggeri" };
            case 81: return new String[] { "🌧️", "Rovesci moderati" };
            case 82: return new String[] { "⛈️", "Rovesci forti" };
            case 85: return new String[] { "🌨️", "Rovesci di neve" };
            case 86: return new String[] { "❄️", "Rovesci di neve" };
            case 95: return new String[] { "⛈️", "Temporale" };
            case 96: return new String[] { "⛈️", "Temporale grandine" };
            case 99: return new String[] { "⛈️", "Temporale forte" };
            default: return new String[] { "❓", "Sconosciuto" };
        }
    }
    /** Freccia di pagina; a fine lista resta visibile ma spenta (il tocco non fa nulla) */
    private static RemoteViews arrow(Context ctx, String label, boolean enabled, android.app.PendingIntent pi) {
        RemoteViews b = WidgetKit.smallButton(ctx, label, R.drawable.widget_btn_slate, pi);
        if (!enabled) b.setTextColor(R.id.w_t, WidgetKit.DIM);
        return b;
    }
    static String dir(double deg) { return SunCalc.compass((int) Math.round(deg)); }
    static String uv(double u) { return u >= 11 ? "Estremo" : u >= 8 ? "Molto alto" : u >= 6 ? "Alto" : u >= 3 ? "Moderato" : "Basso"; }
    private static String t(double v) { return Double.isNaN(v) ? "—" : Math.round(Units.temp(v)) + "°"; }
    private static String windTxt(double kmh) { return Double.isNaN(kmh) ? "--" : String.valueOf(Math.round(Units.speed(kmh))); }
    private static double d(JSONArray a, int i) { return a == null || i < 0 || i >= a.length() || a.isNull(i) ? Double.NaN : a.optDouble(i, Double.NaN); }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        RemoteViews rv = root(ctx, id, p);
        String raw = p.data();
        String err = lastError.get(id);
        String stamp = WidgetKit.stamp(p.updatedAt()) + (err != null ? " · ⚠️ " + err : "") + (p.place().isEmpty() ? "" : " · " + (err != null && p.dynamic() ? p.str("dplace", p.place()) : p.place()));
        JSONObject j;
        try { j = raw != null ? new JSONObject(raw) : null; } catch (Exception e) { j = null; }
        if (j == null) {
            WidgetKit.add(rv, WidgetKit.blockC(ctx, err != null ? "⚠️ Meteo non disponibile (" + err + ").\nTocca per riprovare." : "Tocca per scaricare il meteo", 11, WidgetKit.MUTED, 4));
            return rv;
        }
        TimeZone tz = TimeZone.getTimeZone(j.optString("timezone", "UTC"));
        JSONObject dy = j.optJSONObject("daily"), hr = j.optJSONObject("hourly");
        long now = System.currentTimeMillis() / 1000;
        JSONArray days = dy.optJSONArray("time");
        int di = 0;
        for (int i = 0; days != null && i < days.length(); i++) if (days.optLong(i) <= now) di = i;
        int code = (int) d(dy.optJSONArray("weathercode"), di);
        String[] w = wmo(code);
        double tMax = d(dy.optJSONArray("temperature_2m_max"), di), tMin = d(dy.optJSONArray("temperature_2m_min"), di);
        double aMax = d(dy.optJSONArray("apparent_temperature_max"), di), aMin = d(dy.optJSONArray("apparent_temperature_min"), di);
        double rain = d(dy.optJSONArray("precipitation_sum"), di), prob = d(dy.optJSONArray("precipitation_probability_max"), di);
        double wind = d(dy.optJSONArray("windspeed_10m_max"), di), gust = d(dy.optJSONArray("windgusts_10m_max"), di), wdir = d(dy.optJSONArray("wind_direction_10m_dominant"), di);
        double uvi = d(dy.optJSONArray("uv_index_max"), di);
        String day = days != null ? WidgetKit.fmt("EEE d MMM", days.optLong(di) * 1000 + 12 * 3600000L, tz) : "";

        CharSequence temps = WidgetKit.txt().b(t(tMax), WidgetKit.ORANGE).c(" / ", WidgetKit.MUTED).b(t(tMin), WidgetKit.BLUE).get();
        String feels = "percepite " + t(aMax) + " / " + t(aMin);
        String rainTxt = "💧 " + (Double.isNaN(prob) ? "--" : Math.round(prob) + "%") + " · " + WidgetKit.f(rain, 1) + " mm";
        String windTxt = "💨 " + windTxt(wind) + " " + Units.speedU() + (Double.isNaN(gust) ? "" : " (raff. " + windTxt(gust) + ")") + (Double.isNaN(wdir) ? "" : " da " + dir(wdir));
        String uvTxt = "🔆 UV " + WidgetKit.f(uvi, 0) + " " + (Double.isNaN(uvi) ? "" : uv(uvi));

        // testo proporzionato allo spazio: dimensioni pensate per un'area di riferimento, scalate (0,85–1,7)
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        float refW = s.cols == 1 ? 58 : s.rows >= 2 ? 280 : s.cols >= 4 ? 330 : 150, refH = s.cols == 1 ? (s.rows >= 2 ? 120 : 70) : s.rows >= 3 ? 190 : s.rows >= 2 ? 140 : 66;
        k = Math.max(0.85f, Math.min(1.7f, Math.min(H / refH, W / refW)));
        if (s.cols == 1) {   // ---------- 1x1
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
            WidgetKit.add(rv, WidgetKit.weatherIcon(ctx, code, false, z(s.rows >= 2 ? 42 : 30), w[1]));
            WidgetKit.add(rv, WidgetKit.blockC(ctx, w[1], z(8.5f), WidgetKit.SOFT, 2));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, temps, z(13), WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "perc. " + t(aMax) + "/" + t(aMin), z(8), WidgetKit.MUTED));
            if (s.rows >= 2) {
                WidgetKit.add(rv, WidgetKit.lineC(ctx, rainTxt, z(8.5f), WidgetKit.BLUE));
                WidgetKit.add(rv, WidgetKit.lineC(ctx, "💨 " + windTxt(wind) + " " + Units.speedU(), z(8.5f), WidgetKit.SOFT));
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.stamp(p.updatedAt()) + (err != null ? " ⚠️" : ""), z(7), WidgetKit.DIM));
            return rv;
        }

        boolean hourly = s.cols >= 4 || s.rows >= 2;
        boolean tall = s.rows >= 2;
        // ---------- riepilogo del giorno
        RemoteViews sum = WidgetKit.row(ctx);
        RemoteViews c1 = WidgetKit.col(ctx);
        WidgetKit.addTo(c1, WidgetKit.weatherIcon(ctx, code, false, z(tall ? 40 : 30), w[1]));
        WidgetKit.addTo(c1, WidgetKit.blockC(ctx, w[1], z(tall ? 10 : 8.5f), WidgetKit.SOFT, 2));
        WidgetKit.addTo(sum, c1);
        RemoteViews c2 = WidgetKit.col(ctx);
        c2.setInt(R.id.w_box, "setGravity", Gravity.START);
        float sp = tall ? 10 : 8.5f;
        WidgetKit.addTo(c2, WidgetKit.line(ctx, temps, z(tall ? 16 : 13), WidgetKit.WHITE));
        WidgetKit.addTo(c2, WidgetKit.line(ctx, feels, z(sp), WidgetKit.MUTED));
        boolean details = !(s.cols >= 4 && !tall);   // 4x1: lo spazio va alla previsione oraria
        WidgetKit.addTo(c2, WidgetKit.line(ctx, rainTxt, z(sp), WidgetKit.BLUE));
        if (details) {
            WidgetKit.addTo(c2, WidgetKit.line(ctx, windTxt, z(sp), WidgetKit.SOFT));
            WidgetKit.addTo(c2, WidgetKit.line(ctx, uvTxt, z(sp), WidgetKit.YELLOW));
        }
        WidgetKit.addTo(sum, c2);

        if (!hourly) {   // 2x1, 3x1
            WidgetKit.add(rv, sum);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, stamp, z(7), WidgetKit.DIM));
            return rv;
        }

        // ---------- previsione oraria a pagine
        JSONArray ht = hr != null ? hr.optJSONArray("time") : null;
        int h0 = 0;
        if (ht != null) { for (int i = 0; i < ht.length(); i++) if (ht.optLong(i) <= now) h0 = i; }
        int avail = ht == null ? 0 : Math.min(48, ht.length() - h0);
        int stripDp = tall ? s.wDp - 26 : s.wDp / 2 - 13;
        int cellDp = Math.round((tall ? (s.rows >= 3 ? 50 : 44) : 36) * k);
        int n = Math.max(2, Math.min(8, (stripDp - 56) / cellDp));
        int pages = Math.max(1, (avail + n - 1) / n);
        int page = Math.min(p.page(), pages - 1);
        pageCount.put(id, pages);
        RemoteViews strip = WidgetKit.row(ctx);
        WidgetKit.addTo(strip, arrow(ctx, "◀", page > 0, WidgetKit.broadcast(ctx, WeatherWidget.class, WidgetKit.ACTION_PAGE, id, 1, -1)));
        for (int k = 0; k < n; k++) {
            int i = h0 + page * n + k;
            RemoteViews cell = WidgetKit.col(ctx);
            if (ht == null || i >= h0 + avail) { WidgetKit.addTo(strip, cell); continue; }
            long ts = ht.optLong(i) * 1000;
            int hcode = (int) d(hr.optJSONArray("weathercode"), i);
            String[] hw = wmo(hcode);
            boolean night = SunCalc.sunPosition(ts, p.lat(), p.lon())[1] < -0.833 * Math.PI / 180;   // dopo il tramonto: la luna
            boolean midnight = WidgetKit.fmt("HH", ts, tz).equals("00");
            WidgetKit.addTo(cell, WidgetKit.lineC(ctx, midnight ? WidgetKit.fmt("EEE", ts, tz) : WidgetKit.fmt("HH:mm", ts, tz), z(tall ? 9 : 8), midnight ? WidgetKit.AMBER : WidgetKit.MUTED));
            WidgetKit.addTo(cell, WidgetKit.weatherIcon(ctx, hcode, night, z(tall ? 24 : 18), hw[1]));
            if (s.rows >= 3) WidgetKit.addTo(cell, WidgetKit.blockC(ctx, hw[1], z(7.5f), WidgetKit.SOFT, 2));
            WidgetKit.addTo(cell, WidgetKit.lineC(ctx, WidgetKit.txt().b(t(d(hr.optJSONArray("temperature_2m"), i)), WidgetKit.WHITE).get(), z(tall ? 11 : 9.5f), WidgetKit.WHITE));
            if (tall) {
                if (s.rows >= 3) WidgetKit.addTo(cell, WidgetKit.lineC(ctx, "perc " + t(d(hr.optJSONArray("apparent_temperature"), i)), z(7.5f), WidgetKit.MUTED));
                WidgetKit.addTo(cell, WidgetKit.lineC(ctx, "💧" + WidgetKit.f(d(hr.optJSONArray("precipitation"), i), 1), z(7.5f), WidgetKit.BLUE));
                double ws = d(hr.optJSONArray("windspeed_10m"), i), wd = d(hr.optJSONArray("winddirection_10m"), i);
                WidgetKit.addTo(cell, WidgetKit.lineC(ctx, "💨" + (Double.isNaN(ws) ? "--" : Math.round(ws)) + (s.rows >= 3 && !Double.isNaN(wd) ? " " + dir(wd) : ""), z(7.5f), WidgetKit.SOFT));
                if (s.rows >= 3) WidgetKit.addTo(cell, WidgetKit.lineC(ctx, "💦" + WidgetKit.f(d(hr.optJSONArray("relative_humidity_2m"), i), 0) + "%", z(7.5f), WidgetKit.MUTED));
            }
            WidgetKit.addTo(strip, cell);
        }
        WidgetKit.addTo(strip, arrow(ctx, "▶", page < pages - 1, WidgetKit.broadcast(ctx, WeatherWidget.class, WidgetKit.ACTION_PAGE, id, 2, 1)));

        if (tall) {
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.txt().b("Oggi, " + day, WidgetKit.WHITE).get(), z(9.5f), WidgetKit.WHITE));
            WidgetKit.add(rv, sum);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, "Prossime 48 ore · pagina " + (page + 1) + "/" + pages, z(8), WidgetKit.MUTED));
            WidgetKit.add(rv, strip);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, stamp, z(7), WidgetKit.DIM));
        } else {   // 4x1: riepilogo a sinistra, ore a destra
            RemoteViews both = WidgetKit.rowFill(ctx);
            RemoteViews left = WidgetKit.colFill(ctx);
            WidgetKit.addTo(left, sum);
            WidgetKit.addTo(left, WidgetKit.line(ctx, stamp, z(7), WidgetKit.DIM));
            WidgetKit.addTo(both, left);
            RemoteViews right = WidgetKit.colFill(ctx);
            WidgetKit.addTo(right, strip);
            WidgetKit.addTo(both, right);
            WidgetKit.add(rv, both);
        }
        return rv;
    }
}
