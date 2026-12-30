package it.skyguardian.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.Locale;

/**
 * Unità di misura scelte nell'app (sg-units.js), per widget e notifiche. Dati e calcoli restano metrici:
 * qui si converte solo il testo. load() va chiamato prima di disegnare.
 */
final class Units {
    private static final String PREFS = "sg_units";
    static final double M_TO_FT = 3.280839895;

    private static volatile String temp = "c", speed = "kmh", length = "m";

    static void load(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        set(p.getString("temp", "c"), p.getString("speed", "kmh"), p.getString("length", "m"));
    }
    static void save(Context ctx, String t, String s, String l) {
        set(t, s, l);
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("temp", temp).putString("speed", speed).putString("length", length).apply();
    }
    static void set(String t, String s, String l) {
        temp = "f".equals(t) ? "f" : "c";
        speed = "ms".equals(s) || "kn".equals(s) ? s : "kmh";
        length = "ft".equals(l) ? "ft" : "m";
    }

    static boolean feet() { return "ft".equals(length); }

    /** Temperatura da °C */
    static double temp(double c) { return "f".equals(temp) ? c * 9 / 5 + 32 : c; }

    /** Velocità da km/h */
    static double speed(double kmh) { return "ms".equals(speed) ? kmh / 3.6 : "kn".equals(speed) ? kmh / 1.852 : kmh; }
    static String speedU() { return "ms".equals(speed) ? "m/s" : "kn".equals(speed) ? "kn" : "km/h"; }
    static boolean knots() { return "kn".equals(speed); }

    /** Quota o dislivello da metri */
    static double len(double m) { return feet() ? m * M_TO_FT : m; }
    static String lenU() { return feet() ? "ft" : "m"; }
    private static String num(double v) { return String.format(Locale.ITALY, "%,d", Math.round(v)); }
    static String alt(double m) { return num(len(m)) + " " + lenU(); }
    /** La stessa quota nell'altra unità (in piccolo nel widget dal vivo) */
    static String altOther(double m) { return feet() ? num(m) + " m" : num(m * M_TO_FT) + " ft"; }

    // velocità verticale da m/s: m/h oppure ft/min
    private static double vs(double ms, boolean ft) { return ft ? ms * M_TO_FT * 60 : ms * 3600; }
    static String vsU() { return feet() ? "ft/min" : "m/h"; }
    static String vsValue(double ms) {
        long v = Math.round(vs(ms, feet()));
        return v > 0 ? "+" + num(v) : v < 0 ? "−" + num(-v) : "0";
    }
    /** «(+12,3 ft/min)»: l'altra unità */
    static String vsOther(double ms) {
        double v = vs(ms, !feet());
        return "(" + (v >= 0 ? "+" : "−") + String.format(Locale.ITALY, feet() ? "%.0f" : "%.1f", Math.abs(v)) + (feet() ? " m/h)" : " ft/min)");
    }
}
