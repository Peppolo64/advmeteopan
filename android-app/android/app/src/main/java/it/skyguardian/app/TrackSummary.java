package it.skyguardian.app;

import java.util.ArrayList;
import java.util.List;

/**
 * Riepilogo veloce del percorso in corso per il widget GPX (Java puro). Filtri essenziali come nell'app:
 * attesa del primo fix preciso, scarto dei fix imprecisi e dei salti impossibili, niente distanza attraverso
 * pause e buchi. I valori definitivi restano quelli del pannello, che applica tutti i filtri.
 * Punto: [t, lat, lon, hAcc, speed, speedAcc, msl, ell, vAcc, pressione, sat usati, sat L5, direzione]
 */
final class TrackSummary {
    private TrackSummary() { }

    static final class Settings {
        double maxHAcc = 25, warmupAcc = 15, maxSpeedKmh = 40, minSpeedKmh = 1.5, intervalS = 1;
        String speedSrc = "auto";   // fonte della velocità mostrata (auto / doppler / position)
    }

    static final class Result {
        double distance, avgKmh, maxKmh, curKmh = Double.NaN, gain, loss, alt = Double.NaN, hAcc = Double.NaN;
        long elapsed, moving;
        int accepted, total, sats = -1;
        final List<double[]> latLon = new ArrayList<>();   // punti accettati, per la mappa
        final List<Integer> segmentStarts = new ArrayList<>();   // indici (in latLon) dove inizia un nuovo tratto
    }

    private static boolean fin(double x) { return !Double.isNaN(x) && !Double.isInfinite(x); }

    static long pausedTime(List<long[]> pauses, long now) {
        long s = 0;
        for (long[] p : pauses) s += Math.max(0, (p[1] > 0 ? p[1] : now) - p[0]);
        return s;
    }

    private static boolean pauseBetween(List<long[]> pauses, long a, long b) {
        for (long[] p : pauses) if (p[0] >= a && p[0] <= b) return true;
        return false;
    }

    static Result compute(List<double[]> pts, List<long[]> pauses, long startedAt, long now, Settings s) {
        Result r = new Result();
        r.total = pts.size();
        r.elapsed = Math.max(0, now - startedAt - pausedTime(pauses, now));
        long gapMs = Math.max(10000, (long) (3 * s.intervalS * 1000));
        double maxMps = s.maxSpeedKmh / 3.6, minMps = s.minSpeedKmh / 3.6;
        boolean warm = false;
        double[] prev = null;
        double ref = Double.NaN;
        List<double[]> recent = new ArrayList<>();   // punti accettati recenti, per la velocità dalla posizione
        for (double[] p : pts) {
            double acc = p[3];
            // ad alta velocità (aereo) un fix impreciso vale se l'errore è piccolo rispetto allo spostamento (come nell'app)
            boolean fast = fin(p[4]) && p[4] >= 15;
            double moved = prev != null ? Math.max(AltitudeCalc.distanceKm(prev[1], prev[2], p[1], p[2]) * 1000, fast ? p[4] * (p[0] - prev[0]) / 1000.0 : 0) : 0;
            boolean relaxed = fast && prev != null && p[0] - prev[0] <= gapMs && fin(acc) && acc <= Math.min(250, moved);
            if (!warm) { if (!fin(acc) || acc <= s.warmupAcc || (fast && acc <= 250)) warm = true; else continue; }
            if (fin(acc) && acc > s.maxHAcc && !relaxed) continue;
            boolean newSegment = prev == null;
            if (prev != null) {
                long dt = (long) (p[0] - prev[0]);
                if (dt <= 0) continue;
                double d = AltitudeCalc.distanceKm(prev[1], prev[2], p[1], p[2]) * 1000;
                if (dt > gapMs || pauseBetween(pauses, (long) prev[0], (long) p[0])) newSegment = true;
                else {
                    double implied = d / (dt / 1000.0);
                    boolean confirmed = fin(p[4]) && Math.abs(implied - p[4]) <= 0.25 * p[4] + 10;   // la velocità Doppler conferma
                    if (implied > maxMps * 1.5 && d > 2 * Math.max(5, fin(acc) ? acc : 5) && !confirmed) continue;   // salto impossibile
                    r.distance += d;
                    if (d / (dt / 1000.0) >= minMps) r.moving += dt;
                }
            }
            if (newSegment) r.segmentStarts.add(r.latLon.size());
            r.latLon.add(new double[] { p[1], p[2] });
            r.accepted++;
            if (newSegment) recent.clear();
            recent.add(p);
            while (recent.size() > 1 && recent.get(0)[0] < p[0] - 6000) recent.remove(0);
            double shown = LiveCalc.shownSpeed(s.speedSrc, recent)[0];
            if (fin(shown)) r.maxKmh = Math.max(r.maxKmh, shown * 3.6);
            double h = fin(p[6]) ? p[6] : p[7];
            if (fin(h)) {
                r.alt = h;
                if (!fin(ref)) ref = h;
                else if (h - ref >= 3) { r.gain += h - ref; ref = h; }
                else if (ref - h >= 3) { r.loss += ref - h; ref = h; }
            }
            prev = p;
        }
        if (!pts.isEmpty()) {
            double[] last = pts.get(pts.size() - 1);
            r.hAcc = last[3];
            if (fin(last[10])) r.sats = (int) last[10];
            if (now - last[0] < gapMs) {
                List<double[]> tail = new ArrayList<>();
                for (int i = Math.max(0, pts.size() - 8); i < pts.size(); i++) tail.add(pts.get(i));
                double cur = LiveCalc.shownSpeed(s.speedSrc, tail)[0];
                if (fin(cur)) r.curKmh = cur * 3.6;
            }
        }
        r.avgKmh = r.elapsed > 0 ? r.distance / (r.elapsed / 1000.0) * 3.6 : 0;
        return r;
    }
}
