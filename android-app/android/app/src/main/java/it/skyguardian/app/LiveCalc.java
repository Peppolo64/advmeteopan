package it.skyguardian.app;

import java.util.ArrayList;
import java.util.List;

/**
 * Calcoli del riquadro «tempo reale» (livealt.js) in Java puro, per il widget Tempo reale: stima istantanea
 * dell'altitudine (GPS, barometro sul QNH, terreno, con i pesi; in volo solo GPS) e velocità verticale
 * (retta ai minimi quadrati sugli ultimi N secondi). Testato contro livealt.js (scripts/test-widgets.js).
 */
final class LiveCalc {
    private LiveCalc() { }

    /** Punto di una serie: istante (ms) e quota (m) */
    static final class P { final long t; final double h; P(long t, double h) { this.t = t; this.h = h; } }

    /** Pendenza (m/s) sugli ultimi windowMs; NaN con meno di 3 punti o meno di min(2 s, 40% della finestra) */
    static double[] slope(List<P> series, long now, long windowMs) {
        List<P> pts = new ArrayList<>();
        for (P p : series) if (p.t >= now - windowMs && p.t <= now + 1000 && AltitudeCalc.fin(p.h)) pts.add(p);
        if (pts.size() < 3) return new double[] { Double.NaN, 0 };
        long span = pts.get(pts.size() - 1).t - pts.get(0).t;
        if (span < Math.min(2000, windowMs * 0.4)) return new double[] { Double.NaN, span };
        long t0 = pts.get(0).t;
        double st = 0, sh = 0, stt = 0, sth = 0;
        for (P p : pts) { double t = (p.t - t0) / 1000.0; st += t; sh += p.h; stt += t * t; sth += t * p.h; }
        int n = pts.size();
        double den = n * stt - st * st;
        return new double[] { den > 0 ? (n * sth - st * sh) / den : Double.NaN, span };
    }

    static boolean flightNow(double speed, double agl) {
        return (AltitudeCalc.fin(speed) && speed > 200 / 3.6) || (AltitudeCalc.fin(agl) && agl > 300 && AltitudeCalc.fin(speed) && speed > 50 / 3.6);
    }

    static final class Result {
        AltitudeCalc.Gps gps; AltitudeCalc.Pressure pres; List<AltitudeCalc.Baro> baroList = new ArrayList<>(); AltitudeCalc.Estimate baro, dem;
        AltitudeCalc.Result fin; double qnhGps = Double.NaN, qnhGpsSigma = Double.NaN, cabin = Double.NaN; boolean flight;
        double w(String id) { Double v = fin != null ? fin.weights.get(id) : null; return v != null ? v : 0; }
    }

    /** Come instant() di livealt.js */
    static Result instant(List<AltitudeCalc.Fix> fixes, double[] hpa, List<AltitudeCalc.QnhSource> sources, double demH, double demSlope,
                          double geoidN, double geoidSig, boolean flight) {
        Result r = new Result();
        r.flight = flight;
        r.gps = fixes.isEmpty() ? null : AltitudeCalc.gpsAltitude(fixes, geoidN, geoidSig);
        r.pres = hpa.length > 0 ? AltitudeCalc.averagePressure(hpa) : null;
        if (r.pres != null && sources != null) for (AltitudeCalc.QnhSource s : sources) r.baroList.add(AltitudeCalc.baroEstimate(r.pres, s, 1.0));
        r.baro = AltitudeCalc.combineBaro(r.baroList);
        AltitudeCalc.Fix last = fixes.isEmpty() ? null : fixes.get(fixes.size() - 1);
        if (AltitudeCalc.fin(demH) && last != null)
            r.dem = new AltitudeCalc.Estimate("dem", demH, Math.hypot(5, (AltitudeCalc.fin(demSlope) ? demSlope : 0) * (AltitudeCalc.fin(last.hAcc) && last.hAcc != 0 ? last.hAcc : 10)));
        List<AltitudeCalc.Estimate> used = new ArrayList<>();
        if (r.gps != null) used.add(new AltitudeCalc.Estimate("gps", r.gps.h, r.gps.sigma));
        if (r.baro != null && !flight) used.add(new AltitudeCalc.Estimate("baro", r.baro.h, r.baro.sigma));
        if (r.dem != null && !flight) used.add(r.dem);
        r.fin = AltitudeCalc.combine(used);
        if (r.pres != null && r.gps != null && !flight) {
            r.qnhGps = AltitudeCalc.qnhFrom(r.pres.p, r.gps.h);
            r.qnhGpsSigma = Math.hypot(r.gps.sigma / AltitudeCalc.metersPerHpa(r.pres.p, 1013.25), 1.0);
        }
        if (r.pres != null) r.cabin = AltitudeCalc.isaAltitude(r.pres.p, 1013.25);
        return r;
    }

    // ---------------------------------------------------------------- accelerazione dal GPS
    static final long ACC_WIN_MS = 3000, ACC_VERT_WIN_MS = 5000;

    /** Pendenza ai minimi quadrati di y(t) (unità/s) sui punti con t in [now−win, now]; NaN con meno di 3 punti */
    static double fitSlope(double[] t, double[] y, long now, long win) {
        double st = 0, sy = 0, stt = 0, sty = 0; int n = 0; double t0 = now - win;
        for (int i = 0; i < t.length; i++) {
            if (t[i] < now - win || t[i] > now + 1000 || !AltitudeCalc.fin(y[i])) continue;
            double x = (t[i] - t0) / 1000.0; st += x; sy += y[i]; stt += x * x; sty += x * y[i]; n++;
        }
        double den = n * stt - st * st;
        return n >= 3 && den > 1e-9 ? (n * sty - st * sy) / den : Double.NaN;
    }
    /** Accelerazione (2 × coefficiente quadratico) di y(t) sui punti della finestra; NaN con meno di 4 punti */
    static double fitCurvature(double[] t, double[] y, long now, long win) {
        double s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, b0 = 0, b1 = 0, b2 = 0; int n = 0; double t0 = now - win / 2.0;
        for (int i = 0; i < t.length; i++) {
            if (t[i] < now - win || t[i] > now + 1000 || !AltitudeCalc.fin(y[i])) continue;
            double x = (t[i] - t0) / 1000.0, x2 = x * x;
            s0 += 1; s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; b0 += y[i]; b1 += x * y[i]; b2 += x2 * y[i]; n++;
        }
        if (n < 4) return Double.NaN;
        // sistema normale 3×3 per y = a + b x + c x² (regola di Cramer)
        double[][] m = { { s0, s1, s2 }, { s1, s2, s3 }, { s2, s3, s4 } };
        double d = det(m);
        if (Math.abs(d) < 1e-9) return Double.NaN;
        double[][] mc = { { s0, s1, b0 }, { s1, s2, b1 }, { s2, s3, b2 } };
        return 2 * det(mc) / d;
    }
    private static double det(double[][] m) {
        return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    }
    /**
     * Accelerazione dal GPS (m/s²): [longitudinale (variazione della velocità Doppler, 3 s), laterale (velocità ×
     * variazione della rotta, 3 s; + virata a destra), verticale (curvatura della quota GPS, 5 s), totale].
     */
    static double[] accelGps(double[] t, double[] speed, double[] course, double[] h, long now) {
        double lon = fitSlope(t, speed, now, ACC_WIN_MS);
        // rotta srotolata (niente salti 359° → 0°)
        double[] c = new double[course.length];
        double prev = Double.NaN, off = 0;
        for (int i = 0; i < course.length; i++) {
            if (!AltitudeCalc.fin(course[i])) { c[i] = Double.NaN; continue; }
            if (AltitudeCalc.fin(prev)) { double d = course[i] - prev; if (d > 180) off -= 360; else if (d < -180) off += 360; }
            prev = course[i]; c[i] = (course[i] + off) * Math.PI / 180;
        }
        double rate = fitSlope(t, c, now, ACC_WIN_MS);
        double vSum = 0; int vn = 0;
        for (int i = 0; i < t.length; i++) if (t[i] >= now - ACC_WIN_MS && t[i] <= now + 1000 && AltitudeCalc.fin(speed[i])) { vSum += speed[i]; vn++; }
        double lat = vn > 0 && AltitudeCalc.fin(rate) ? (vSum / vn) * rate : Double.NaN;
        // sotto ~2 m/s la rotta GPS non è affidabile
        if (vn > 0 && vSum / vn < 2) lat = 0;
        double ver = fitCurvature(t, h, now, ACC_VERT_WIN_MS);
        double tot = Math.sqrt(sq(lon) + sq(lat) + sq(ver));
        return new double[] { lon, lat, ver, AltitudeCalc.fin(lon) ? tot : Double.NaN };
    }
    private static double sq(double x) { return AltitudeCalc.fin(x) ? x * x : 0; }

    /** Velocità dalla posizione: percorso fatto negli ultimi winMs diviso il tempo (punti [t, lat, lon, …]); NaN con un solo punto */
    static double posSpeed(java.util.List<double[]> pts, long winMs) {
        int i = pts.size() - 1;
        if (i < 1) return Double.NaN;
        double d = 0; int j = i;
        while (j > 0 && pts.get(j - 1)[0] >= pts.get(i)[0] - winMs && pts.get(j)[0] - pts.get(j - 1)[0] <= 5000) {
            d += AltitudeCalc.distanceKm(pts.get(j - 1)[1], pts.get(j - 1)[2], pts.get(j)[1], pts.get(j)[2]) * 1000; j--;
        }
        double dt = (pts.get(i)[0] - pts.get(j)[0]) / 1000.0;
        return j < i && dt > 0 ? d / dt : Double.NaN;
    }
    /** Velocità mostrata secondo la fonte: [m/s, ± m/s] */
    static double[] shownSpeed(String src, java.util.List<double[]> pts) {
        double[] last = pts.isEmpty() ? null : pts.get(pts.size() - 1);
        if (last == null) return new double[] { Double.NaN, Double.NaN };
        boolean dop = "doppler".equals(src) || (!"position".equals(src) && AltitudeCalc.fin(last[4]));
        if (dop) {
            double acc = AltitudeCalc.fin(last[5]) && last[5] > 0 ? last[5] : Math.max(0.3, (AltitudeCalc.fin(last[3]) ? last[3] : 20) / 12);
            return new double[] { last[4], acc };
        }
        double span = Math.min(5, Math.max(1, (last[0] - pts.get(0)[0]) / 1000.0));
        return new double[] { posSpeed(pts, 5000), Math.sqrt(2) * (AltitudeCalc.fin(last[3]) ? last[3] : 10) / span };
    }
}
