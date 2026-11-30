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
}
