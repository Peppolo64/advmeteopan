package it.skyguardian.app;

import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TimeZone;

/**
 * Porting in Java di SunCalc 1.9 (Vladimir Agafonkin, licenza BSD), la stessa libreria usata dal
 * pannello Sole e Luna dell'app: i widget mostrano gli stessi orari. Tempi in ms (epoch), angoli in radianti;
 * gli orari assenti (sole che non sorge/tramonta) sono Long.MIN_VALUE.
 * In più: prossime fasi principali, età e diametro apparente della Luna.
 */
final class SunCalc {
    static final long NONE = Long.MIN_VALUE;
    private static final double PI = Math.PI, RAD = PI / 180, DAY_MS = 86400000.0, J1970 = 2440588, J2000 = 2451545;
    private static final double E = RAD * 23.4397;   // obliquità dell'eclittica
    static final double SYNODIC_DAYS = 29.530588853;

    private SunCalc() { }

    private static double toJulian(double ms) { return ms / DAY_MS - 0.5 + J1970; }
    private static double fromJulian(double j) { return (j + 0.5 - J1970) * DAY_MS; }
    private static double toDays(double ms) { return toJulian(ms) - J2000; }

    private static double rightAscension(double l, double b) { return Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l)); }
    private static double declination(double l, double b) { return Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l)); }
    private static double azimuth(double h, double phi, double dec) { return Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)); }
    private static double altitude(double h, double phi, double dec) { return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h)); }
    private static double siderealTime(double d, double lw) { return RAD * (280.16 + 360.9856235 * d) - lw; }
    private static double astroRefraction(double h) {
        if (h < 0) h = 0;
        return 0.0002967 / Math.tan(h + 0.00312536 / (h + 0.08901179));
    }
    private static double solarMeanAnomaly(double d) { return RAD * (357.5291 + 0.98560028 * d); }
    private static double eclipticLongitude(double m) {
        double c = RAD * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m));
        return m + c + RAD * 102.9372 + PI;
    }

    /** [declinazione, ascensione retta] */
    private static double[] sunCoords(double d) {
        double l = eclipticLongitude(solarMeanAnomaly(d));
        return new double[] { declination(l, 0), rightAscension(l, 0) };
    }

    /** Posizione del Sole: [azimut (da sud, verso ovest), altezza] in radianti */
    static double[] sunPosition(long ms, double lat, double lng) {
        double lw = RAD * -lng, phi = RAD * lat, d = toDays(ms);
        double[] c = sunCoords(d);
        double h = siderealTime(d, lw) - c[1];
        return new double[] { azimuth(h, phi, c[0]), altitude(h, phi, c[0]) };
    }

    // ---------- orari del Sole
    private static final double J0 = 0.0009;
    private static double julianCycle(double d, double lw) { return Math.round(d - J0 - lw / (2 * PI)); }
    private static double approxTransit(double ht, double lw, double n) { return J0 + (ht + lw) / (2 * PI) + n; }
    private static double solarTransitJ(double ds, double m, double l) { return J2000 + ds + 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * l); }
    private static double hourAngle(double h, double phi, double d) { return Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(d)) / (Math.cos(phi) * Math.cos(d))); }

    /** Altezze (gradi) come nell'app: SunCalc standard + ora blu a -4° */
    static final Object[][] TIMES = {
        { -0.833, "sunrise", "sunset" }, { -0.3, "sunriseEnd", "sunsetStart" }, { -6.0, "dawn", "dusk" },
        { -12.0, "nauticalDawn", "nauticalDusk" }, { -18.0, "nightEnd", "night" }, { 6.0, "goldenHourEnd", "goldenHour" },
        { -4.0, "blueHourMorning", "blueHourEvening" },
    };

    /** Orari del giorno che contiene ms (come SunCalc.getTimes): chiavi come in JS, valori in ms o NONE */
    static Map<String, Long> times(long ms, double lat, double lng) {
        double lw = RAD * -lng, phi = RAD * lat, d = toDays(ms);
        double n = julianCycle(d, lw), ds = approxTransit(0, lw, n);
        double m = solarMeanAnomaly(ds), l = eclipticLongitude(m), dec = declination(l, 0);
        double jNoon = solarTransitJ(ds, m, l);
        Map<String, Long> r = new LinkedHashMap<>();
        r.put("solarNoon", Math.round(fromJulian(jNoon)));
        r.put("nadir", Math.round(fromJulian(jNoon - 0.5)));
        for (Object[] t : TIMES) {
            double h0 = (Double) t[0] * RAD;
            double w = hourAngle(h0, phi, dec);
            double jSet = solarTransitJ(approxTransit(w, lw, n), m, l);
            double jRise = jNoon - (jSet - jNoon);
            r.put((String) t[1], Double.isNaN(jRise) ? NONE : Math.round(fromJulian(jRise)));
            r.put((String) t[2], Double.isNaN(jSet) ? NONE : Math.round(fromJulian(jSet)));
        }
        return r;
    }

    // ---------- Luna
    /** [ascensione retta, declinazione, distanza km] */
    private static double[] moonCoords(double d) {
        double l = RAD * (218.316 + 13.176396 * d), m = RAD * (134.963 + 13.064993 * d), f = RAD * (93.272 + 13.229350 * d);
        double lon = l + RAD * 6.289 * Math.sin(m), b = RAD * 5.128 * Math.sin(f);
        return new double[] { rightAscension(lon, b), declination(lon, b), 385001 - 20905 * Math.cos(m) };
    }

    /** Posizione della Luna: [azimut, altezza (con rifrazione), distanza km, angolo parallattico] */
    static double[] moonPosition(long ms, double lat, double lng) {
        double lw = RAD * -lng, phi = RAD * lat, d = toDays(ms);
        double[] c = moonCoords(d);
        double h = siderealTime(d, lw) - c[0];
        double alt = altitude(h, phi, c[1]);
        double pa = Math.atan2(Math.sin(h), Math.tan(phi) * Math.cos(c[1]) - Math.sin(c[1]) * Math.cos(h));
        alt = alt + astroRefraction(alt);
        return new double[] { azimuth(h, phi, c[1]), alt, c[2], pa };
    }

    /** Illuminazione: [frazione illuminata 0..1, fase 0..1 (0 nuova, 0.5 piena), angolo] */
    static double[] moonIllumination(long ms) {
        double d = toDays(ms);
        double[] s = sunCoords(d);   // dec, ra
        double[] m = moonCoords(d);  // ra, dec, dist
        double sdist = 149598000;
        double phi = Math.acos(Math.sin(s[0]) * Math.sin(m[1]) + Math.cos(s[0]) * Math.cos(m[1]) * Math.cos(s[1] - m[0]));
        double inc = Math.atan2(sdist * Math.sin(phi), m[2] - sdist * Math.cos(phi));
        double angle = Math.atan2(Math.cos(s[0]) * Math.sin(s[1] - m[0]),
            Math.sin(s[0]) * Math.cos(m[1]) - Math.cos(s[0]) * Math.sin(m[1]) * Math.cos(s[1] - m[0]));
        return new double[] { (1 + Math.cos(inc)) / 2, 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / PI, angle };
    }

    /** Mezzanotte locale del giorno che contiene ms */
    static long localMidnight(long ms, TimeZone tz) {
        Calendar c = Calendar.getInstance(tz);
        c.setTimeInMillis(ms);
        c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    /** Sorgere e tramonto della Luna nel giorno locale di ms: [sorge, tramonta, 1 sempre su / -1 sempre giù / 0] */
    static long[] moonTimes(long ms, double lat, double lng, TimeZone tz) {
        long t = localMidnight(ms, tz);
        double hc = 0.133 * RAD;
        double h0 = moonPosition(t, lat, lng)[1] - hc, h1, h2, rise = 0, set = 0, ye = 0;
        for (int i = 1; i <= 24; i += 2) {
            h1 = moonPosition(t + (long) (i * 3600000L), lat, lng)[1] - hc;
            h2 = moonPosition(t + (long) ((i + 1) * 3600000L), lat, lng)[1] - hc;
            double a = (h0 + h2) / 2 - h1, b = (h2 - h0) / 2, xe = -b / (2 * a);
            ye = (a * xe + b) * xe + h1;
            double d = b * b - 4 * a * h1, x1 = 0, x2 = 0;
            int roots = 0;
            if (d >= 0) {
                double dx = Math.sqrt(d) / (Math.abs(a) * 2);
                x1 = xe - dx; x2 = xe + dx;
                if (Math.abs(x1) <= 1) roots++;
                if (Math.abs(x2) <= 1) roots++;
                if (x1 < -1) x1 = x2;
            }
            if (roots == 1) {
                if (h0 < 0) rise = i + x1; else set = i + x1;
            } else if (roots == 2) {
                rise = i + (ye < 0 ? x2 : x1);
                set = i + (ye < 0 ? x1 : x2);
            }
            if (rise != 0 && set != 0) break;
            h0 = h2;
        }
        long r = rise != 0 ? t + Math.round(rise * 3600000.0) : NONE;
        long s = set != 0 ? t + Math.round(set * 3600000.0) : NONE;
        long always = (rise == 0 && set == 0) ? (ye > 0 ? 1 : -1) : 0;
        return new long[] { r, s, always };
    }

    // ---------- fasi
    /** Nome della fase come nel pannello Sole e Luna dell'app */
    static String phaseName(double phase) {
        if (phase < 0.03 || phase > 0.97) return "Luna Nuova";
        if (phase < 0.25) return "Falce crescente";
        if (phase < 0.28) return "Primo Quarto";
        if (phase < 0.50) return "Gibbosa crescente";
        if (phase < 0.53) return "Luna Piena";
        if (phase < 0.75) return "Gibbosa calante";
        if (phase < 0.78) return "Ultimo Quarto";
        return "Falce calante";
    }

    /** Distanza (in fase) dal bersaglio, in [-0.5, 0.5) */
    private static double phaseDelta(long ms, double target) {
        double x = moonIllumination(ms)[1] - target;
        x -= Math.floor(x + 0.5);
        return x;
    }

    /** Prossimo istante (dopo ms) in cui la fase vale target (0 nuova, 0.25 primo quarto, 0.5 piena, 0.75 ultimo quarto) */
    static long nextPhase(long ms, double target) {
        long step = 6 * 3600000L, a = ms;
        double da = phaseDelta(a, target);
        for (int i = 0; i < 4 * 32; i++) {
            long b = a + step;
            double db = phaseDelta(b, target);
            if (da < 0 && db >= 0) {   // attraversamento: bisezione
                long lo = a, hi = b;
                for (int k = 0; k < 30 && hi - lo > 30000; k++) {
                    long mid = (lo + hi) / 2;
                    if (phaseDelta(mid, target) < 0) lo = mid; else hi = mid;
                }
                return (lo + hi) / 2;
            }
            a = b; da = db;
        }
        return NONE;
    }

    /** Età della Luna (giorni dall'ultima Luna nuova) */
    static double moonAgeDays(long ms) {
        long next = nextPhase(ms, 0);
        if (next == NONE) return moonIllumination(ms)[1] * SYNODIC_DAYS;
        long prev = nextPhase(next - (long) (32 * DAY_MS), 0);
        if (prev == NONE || prev > ms) return moonIllumination(ms)[1] * SYNODIC_DAYS;
        return (ms - prev) / DAY_MS;
    }

    /** Diametro apparente della Luna (primi d'arco) alla distanza data (km) */
    static double moonDiameterArcmin(double distKm) { return 2 * Math.atan(1737.4 / distKm) * 180 / PI * 60; }

    /** Azimut in gradi da nord (0..359) come nell'app */
    static int azimuthDeg(double azRad) { return (int) (Math.round(azRad * 180 / PI + 180) % 360); }

    static String compass(int deg) {
        String[] d = { "N", "NE", "E", "SE", "S", "SO", "O", "NO", "N" };
        return d[(int) Math.round(((deg % 360) + 360) % 360 / 45.0)];
    }
}
