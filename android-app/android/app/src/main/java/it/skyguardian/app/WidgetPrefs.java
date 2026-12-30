package it.skyguardian.app;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Configurazione e dati in cache di ogni widget (SharedPreferences, chiavi «w<id>.<campo>»).
 * Località, modalità di aggiornamento (solo al tocco / ogni giorno alle HH:MM), opacità, dati scaricati.
 */
final class WidgetPrefs {
    static final String MODE_TAP = "tap", MODE_DAILY = "daily";
    private static final String FILE = "skyguardian_widgets";

    final int id;
    private final SharedPreferences sp;

    WidgetPrefs(Context ctx, int id) {
        this.id = id;
        this.sp = prefs(ctx);
    }

    static SharedPreferences prefs(Context ctx) { return ctx.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE); }

    private String k(String f) { return "w" + id + "." + f; }

    boolean configured() { return sp.getBoolean(k("ok"), false); }
    String place() { return sp.getString(k("place"), ""); }
    double lat() { return Double.longBitsToDouble(sp.getLong(k("lat"), Double.doubleToLongBits(Double.NaN))); }
    double lon() { return Double.longBitsToDouble(sp.getLong(k("lon"), Double.doubleToLongBits(Double.NaN))); }
    boolean hasPlace() { return !Double.isNaN(lat()) && !Double.isNaN(lon()); }
    String mode() { return sp.getString(k("mode"), MODE_TAP); }
    int hour() { return sp.getInt(k("hour"), 5); }
    int minute() { return sp.getInt(k("minute"), 0); }
    int alpha() { return sp.getInt(k("alpha"), 85); }
    int duration() { return sp.getInt(k("dur"), 10); }
    long updatedAt() { return sp.getLong(k("upd"), 0); }
    String data() { return sp.getString(k("data"), null); }
    int page() { return sp.getInt(k("page"), 0); }
    boolean retryPending() { return sp.getBoolean(k("retry"), false); }

    void save(String place, double lat, double lon, String mode, int hour, int minute, int alpha, int dur) {
        sp.edit().putBoolean(k("ok"), true).putString(k("place"), place)
            .putLong(k("lat"), Double.doubleToLongBits(lat)).putLong(k("lon"), Double.doubleToLongBits(lon))
            .putString(k("mode"), mode).putInt(k("hour"), hour).putInt(k("minute"), minute).putInt(k("alpha"), alpha).putInt(k("dur"), dur)
            .apply();
    }
    // ---------- posizione dinamica: rilevata a ogni tocco sul widget
    static final String DYN_MARK = "📍 ";
    boolean dynamic() { return sp.getBoolean(k("dyn"), false); }
    void setDynamic(boolean d) { sp.edit().putBoolean(k("dyn"), d).apply(); }
    /** Nuova posizione; il nome resta quello di prima se ci si è mossi di meno di 500 m, altrimenti va cercato */
    void moveTo(double la, double lo) {
        boolean near = hasPlace() && AltitudeCalc.distanceKm(lat(), lon(), la, lo) < 0.5 && !place().isEmpty();
        sp.edit().putLong(k("lat"), Double.doubleToLongBits(la)).putLong(k("lon"), Double.doubleToLongBits(lo))
            .putString(k("place"), near ? place() : DYN_MARK + String.format(java.util.Locale.ROOT, "%.3f, %.3f", la, lo))
            .putBoolean(k("noname"), !near || sp.getBoolean(k("noname"), false)).apply();
    }
    boolean needsName() { return sp.getBoolean(k("noname"), false); }
    void setName(String name) { sp.edit().putString(k("place"), DYN_MARK + name).putBoolean(k("noname"), false).apply(); }

    void setUpdated(long t) { sp.edit().putLong(k("upd"), t).apply(); }
    void setData(String json, long t) { sp.edit().putString(k("data"), json).putLong(k("upd"), t).apply(); }
    void setPage(int p) { sp.edit().putInt(k("page"), p).apply(); }
    void setDuration(int s) { sp.edit().putInt(k("dur"), s).apply(); }
    void setRetry(boolean r) { sp.edit().putBoolean(k("retry"), r).apply(); }

    // ---------- valori generici (widget Tempo reale: fonte, intervallo, preset)
    String str(String f, String def) { return sp.getString(k(f), def); }
    void putStr(String f, String v) { sp.edit().putString(k(f), v).apply(); }
    long lng(String f, long def) { return sp.getLong(k(f), def); }
    void putLng(String f, long v) { sp.edit().putLong(k(f), v).apply(); }

    void clear() {
        SharedPreferences.Editor e = sp.edit();
        for (String key : sp.getAll().keySet()) if (key.startsWith("w" + id + ".")) e.remove(key);
        e.apply();
    }

    // ---------- valori condivisi
    /** Ultima località scelta in un widget: proposta come predefinita per i successivi */
    static void rememberPlace(Context ctx, String name, double lat, double lon) {
        prefs(ctx).edit().putString("last.place", name).putLong("last.lat", Double.doubleToLongBits(lat)).putLong("last.lon", Double.doubleToLongBits(lon)).apply();
    }
    static String lastPlace(Context ctx) { return prefs(ctx).getString("last.place", ""); }
    static double lastLat(Context ctx) { return Double.longBitsToDouble(prefs(ctx).getLong("last.lat", Double.doubleToLongBits(Double.NaN))); }
    static double lastLon(Context ctx) { return Double.longBitsToDouble(prefs(ctx).getLong("last.lon", Double.doubleToLongBits(Double.NaN))); }

    /** Fonte della velocità (auto / doppler / position), scelta nel pannello GPS Tracking */
    static String speedSource(Context ctx) { return prefs(ctx).getString("speed.src", "auto"); }

    /** Impostazioni dell'ultimo percorso avviato dall'app: il widget GPX le riusa */
    static void setLastTrackSettings(Context ctx, String json) { prefs(ctx).edit().putString("track.settings", json).apply(); }
    static String lastTrackSettings(Context ctx) { return prefs(ctx).getString("track.settings", null); }
    static void setLastTrackSummary(Context ctx, String text) { prefs(ctx).edit().putString("track.last", text).apply(); }
    static String lastTrackSummary(Context ctx) { return prefs(ctx).getString("track.last", null); }
}
