package it.skyguardian.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Calcoli del pannello «Posizione e Altitudine» (altimeter.js) portati in Java per il widget Altitudine:
 * stesse formule, stessi pesi. Java puro (testato con Node contro altimeter.js: scripts/test-widgets.js).
 */
final class AltitudeCalc {
    private AltitudeCalc() { }

    static final double ISA_H = 44330.77, ISA_EXP = 5.25588, ISA_K = 1 / ISA_EXP, SENSOR_SIGMA = 1.0;

    /** Un fix GNSS. Valori assenti: NaN */
    static final class Fix {
        long t; double lat, lon, hAcc = Double.NaN, msl = Double.NaN, alt = Double.NaN, vAcc = Double.NaN, satsUsed = Double.NaN, satsL5 = Double.NaN;
        static Fix of(long t, double lat, double lon, double hAcc, double msl, double alt, double vAcc, double used, double l5) {
            Fix f = new Fix(); f.t = t; f.lat = lat; f.lon = lon; f.hAcc = hAcc; f.msl = msl; f.alt = alt; f.vAcc = vAcc; f.satsUsed = used; f.satsL5 = l5; return f;
        }
    }

    static boolean fin(double x) { return !Double.isNaN(x) && !Double.isInfinite(x); }
    private static double or(double x, double d) { return fin(x) && x != 0 ? x : d; }   // come «x || d» in JS
    static double hypot(double... a) { double s = 0; for (double x : a) s += x * x; return Math.sqrt(s); }

    static double isaAltitude(double p, double qnh) { return ISA_H * (1 - Math.pow(p / qnh, ISA_K)); }
    static double qnhFrom(double p, double h) { return p / Math.pow(1 - h / ISA_H, ISA_EXP); }
    static double metersPerHpa(double p, double qnh) { return Math.abs(isaAltitude(p - 0.5, qnh) - isaAltitude(p + 0.5, qnh)); }

    static double median(double[] a) {
        if (a.length == 0) return Double.NaN;
        double[] s = a.clone(); Arrays.sort(s);
        int m = s.length >> 1;
        return s.length % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    static double mean(double[] a) { double s = 0; for (double x : a) s += x; return s / a.length; }
    static double std(double[] a) {
        if (a.length < 2) return 0;
        double m = mean(a), s = 0;
        for (double x : a) s += (x - m) * (x - m);
        return Math.sqrt(s / (a.length - 1));
    }
    static double distanceKm(double lat1, double lon1, double lat2, double lon2) {
        double r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
        double a = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.pow(Math.sin(dLon / 2), 2);
        return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
    }
    private static double effectiveSamples(double spanMs, double every) { return Math.max(1, spanMs / every); }

    static List<Fix> cleanFixes(List<Fix> fixes) {
        List<Fix> fresh = new ArrayList<>();
        for (Fix f : fixes) if (fin(f.lat) && fin(f.lon)) fresh.add(f);
        if (fresh.isEmpty()) return fresh;
        List<Double> accs = new ArrayList<>();
        for (Fix f : fresh) if (fin(f.hAcc)) accs.add(f.hAcc);
        double med = accs.isEmpty() ? 20 : median(toArray(accs));
        List<Fix> out = new ArrayList<>();
        for (Fix f : fresh) if (!fin(f.hAcc) || f.hAcc <= Math.max(3 * med, 8)) out.add(f);
        return out;
    }
    private static double[] toArray(List<Double> l) { double[] a = new double[l.size()]; for (int i = 0; i < a.length; i++) a[i] = l.get(i); return a; }

    static final class Position { double lat, lon, sigma, medAcc, spanS, scatter, bestAcc; int n; }
    static Position averagePosition(List<Fix> fixes) {
        List<Fix> fx = cleanFixes(fixes);
        if (fx.isEmpty()) return null;
        double sw = 0, la = 0, lo = 0;
        for (Fix f : fx) { double w = 1 / Math.pow(Math.max(1, or(f.hAcc, 20)), 2); sw += w; la += w * f.lat; lo += w * f.lon; }
        Position p = new Position();
        p.lat = la / sw; p.lon = lo / sw;
        double[] accs = new double[fx.size()], d = new double[fx.size()];
        p.bestAcc = Double.POSITIVE_INFINITY;
        for (int i = 0; i < fx.size(); i++) {
            Fix f = fx.get(i);
            accs[i] = or(f.hAcc, 20);
            d[i] = distanceKm(p.lat, p.lon, f.lat, f.lon) * 1000;
            p.bestAcc = Math.min(p.bestAcc, or(f.hAcc, 99));
        }
        p.medAcc = median(accs);
        double span = fx.size() > 1 ? fx.get(fx.size() - 1).t - fx.get(0).t : 0;
        p.sigma = p.medAcc * Math.max(0.5, 1 / Math.sqrt(effectiveSamples(span, 10000)));
        p.scatter = std(d);
        p.n = fx.size(); p.spanS = span / 1000;
        return p;
    }

    static class Estimate { String id; double h, sigma; Estimate(String id, double h, double s) { this.id = id; this.h = h; this.sigma = s; } }

    static final class Gps extends Estimate { double medV, scatter, geoidSigma, satsUsed, satsL5; int n; boolean nativeMsl; Gps() { super("gps", 0, 0); } }
    static Gps gpsAltitude(List<Fix> fixes, double geoidN, double geoidSig) {
        List<Fix> fx = new ArrayList<>();
        for (Fix f : cleanFixes(fixes)) if (fin(f.msl) || fin(f.alt)) fx.add(f);
        if (fx.isEmpty()) return null;
        boolean nativeMsl = true;
        for (Fix f : fx) if (!fin(f.msl)) { nativeMsl = false; break; }
        if (!nativeMsl && !fin(geoidN)) return null;
        int n = fx.size();
        double[] vals = new double[n], vAcc = new double[n], used = new double[n], l5 = new double[n];
        double sw = 0, sh = 0;
        for (int i = 0; i < n; i++) {
            Fix f = fx.get(i);
            vals[i] = nativeMsl ? f.msl : f.alt - geoidN;
            vAcc[i] = fin(f.vAcc) && f.vAcc > 0 ? f.vAcc : 1.5 * or(f.hAcc, 20);
            double w = 1 / (vAcc[i] * vAcc[i]); sw += w; sh += w * vals[i];
            used[i] = or(f.satsUsed, 0); l5[i] = or(f.satsL5, 0);
        }
        Gps g = new Gps();
        g.h = sh / sw; g.medV = median(vAcc); g.n = n; g.scatter = std(vals); g.nativeMsl = nativeMsl;
        double span = n > 1 ? fx.get(n - 1).t - fx.get(0).t : 0;
        g.geoidSigma = nativeMsl ? 0.5 : (fin(geoidSig) && geoidSig != 0 ? geoidSig : 1.0);
        g.sigma = hypot(g.medV * Math.max(0.6, 1 / Math.sqrt(effectiveSamples(span, 15000))), g.geoidSigma);
        g.satsUsed = median(used); g.satsL5 = median(l5);
        return g;
    }

    static final class Pressure { double p, std, sigmaMean; int n; }
    static Pressure averagePressure(double[] hPa) {
        if (hPa.length == 0) return null;
        Pressure p = new Pressure();
        p.p = mean(hPa); p.n = hPa.length; p.std = std(hPa); p.sigmaMean = p.std / Math.sqrt(Math.max(1, hPa.length / 5.0));
        return p;
    }

    /** Sorgente di QNH: METAR (con quota e temperatura della stazione) o modello (temperatura in quota) */
    static final class QnhSource {
        String id, label; double qnh, sigma, refElev, refTempC = Double.NaN, topTempC = Double.NaN;
        QnhSource(String id, String label, double qnh, double sigma, double refElev, double refTempC, double topTempC) {
            this.id = id; this.label = label; this.qnh = qnh; this.sigma = sigma; this.refElev = refElev; this.refTempC = refTempC; this.topTempC = topTempC;
        }
    }
    static final class Baro extends Estimate { double hIsa, factor, k, qnhPart, sensorPart; boolean corrected; QnhSource src; Baro() { super("baro", 0, 0); } }

    static Baro baroEstimate(Pressure pr, QnhSource src, double sensorSigma) {
        double refElev = fin(src.refElev) ? src.refElev : 0;
        double hIsa = isaAltitude(pr.p, src.qnh), d = hIsa - refElev;
        double tmIsa = 288.15 - 0.0065 * (refElev + hIsa) / 2, tmAct = Double.NaN;
        if (fin(src.refTempC)) tmAct = src.refTempC + 273.15 - 0.0065 * d / 2;
        else if (fin(src.topTempC)) tmAct = src.topTempC + 273.15 + 0.0065 * d / 2;
        boolean corrected = fin(tmAct) && tmAct != 0;
        double factor = corrected ? tmAct / tmIsa : 1;
        Baro b = new Baro();
        b.h = refElev + d * factor; b.hIsa = hIsa; b.factor = factor; b.corrected = corrected; b.src = src;
        b.k = metersPerHpa(pr.p, src.qnh);
        double tempSigma = Math.abs(d) * (corrected ? 0.015 : 0.04);
        b.qnhPart = hypot(b.k * src.sigma, tempSigma);
        b.sensorPart = hypot(b.k * sensorSigma, b.k * pr.sigmaMean);
        b.sigma = hypot(b.qnhPart, b.sensorPart);
        b.id = "baro-" + src.id;
        return b;
    }

    static Estimate combineBaro(List<Baro> list) {
        if (list.isEmpty()) return null;
        double sw = 0, sh = 0;
        for (Baro e : list) { double w = 1 / (e.qnhPart * e.qnhPart); sw += w; sh += w * e.h; }
        return new Estimate("baro", sh / sw, hypot(1 / Math.sqrt(sw), list.get(0).sensorPart));
    }

    static final class Result { double h, sigma, chi2, inflation; int dof, n; String agreement; Map<String, Double> weights = new LinkedHashMap<>(); }
    static Result combine(List<Estimate> estimates) {
        List<Estimate> est = new ArrayList<>();
        for (Estimate e : estimates) if (e != null && fin(e.h) && fin(e.sigma) && e.sigma > 0) est.add(e);
        if (est.isEmpty()) return null;
        double sw = 0, sh = 0;
        for (Estimate e : est) { double w = 1 / (e.sigma * e.sigma); sw += w; sh += w * e.h; }
        Result r = new Result();
        r.h = sh / sw;
        double chi2 = 0;
        for (Estimate e : est) chi2 += Math.pow((e.h - r.h) / e.sigma, 2);
        r.dof = est.size() - 1; r.chi2 = chi2; r.n = est.size();
        r.inflation = r.dof > 0 ? Math.max(1, Math.sqrt(chi2 / r.dof)) : 1;
        r.sigma = 1 / Math.sqrt(sw) * r.inflation;
        for (Estimate e : est) r.weights.put(e.id, (1 / (e.sigma * e.sigma)) / sw);
        r.agreement = r.dof == 0 ? "singola" : chi2 / r.dof < 1.5 ? "buono" : chi2 / r.dof < 4 ? "discreto" : "scarso";
        return r;
    }

    static double demSlope(double c, double n, double s, double e, double w, double stepM) {
        if (!(fin(c) && fin(n) && fin(s) && fin(e) && fin(w))) return Double.NaN;
        return Math.hypot((n - s) / (2 * stepM), (e - w) / (2 * stepM));
    }

    static final class Metar { String icao; double lat, lon, elev, altim, temp = Double.NaN, obsTime, distKm, ageH; }
    /** METAR con QNH recente (entro 3 ore), ordinati per distanza */
    static List<Metar> nearestMetar(List<Metar> list, double lat, double lon, long nowMs) {
        List<Metar> ok = new ArrayList<>();
        for (Metar m : list) {
            if (!(fin(m.altim) && fin(m.lat) && fin(m.lon) && fin(m.obsTime) && nowMs / 1000.0 - m.obsTime < 3 * 3600)) continue;
            m.distKm = distanceKm(lat, lon, m.lat, m.lon);
            m.ageH = Math.max(0, (nowMs / 1000.0 - m.obsTime) / 3600);
            ok.add(m);
        }
        ok.sort((a, b) -> Double.compare(a.distKm, b.distKm));
        return ok;
    }
    static double metarQnhSigma(Metar m) { return hypot(0.35, 0.5 * m.ageH, m.distKm / 100); }

    static int roundSigma(double s) { return s < 1 ? 1 : s < 10 ? (int) Math.ceil(s) : (int) (Math.ceil(s / 2) * 2); }

    /** Geoide EGM96: ondulazione N (m) per bilineare sulla griglia (in decimetri, come geoid.js) */
    static final class GeoidGrid {
        double lat0, lon0, step; int nlat, nlon; short[] dm;
        boolean contains(double lat, double lon) {
            return lat >= lat0 && lat <= lat0 + (nlat - 1) * step && lon >= lon0 && lon <= lon0 + (nlon - 1) * step;
        }
        double at(double lat, double lon) {
            double y = (lat - lat0) / step, x = (lon - lon0) / step;
            int i0 = (int) Math.max(0, Math.min(nlat - 2, Math.floor(y))), j0 = (int) Math.max(0, Math.min(nlon - 2, Math.floor(x)));
            double fy = Math.max(0, Math.min(1, y - i0)), fx = Math.max(0, Math.min(1, x - j0));
            return ((v(i0, j0) * (1 - fx) + v(i0, j0 + 1) * fx) * (1 - fy) + (v(i0 + 1, j0) * (1 - fx) + v(i0 + 1, j0 + 1) * fx) * fy);
        }
        private double v(int i, int j) { return dm[i * nlon + j] / 10.0; }
    }
    static double geoidUndulation(GeoidGrid regional, GeoidGrid global, double lat, double lon) {
        if (regional != null && regional.contains(lat, lon)) return regional.at(lat, lon);
        return global != null ? global.at(lat, lon) : Double.NaN;
    }
    static double geoidSigma(GeoidGrid regional, double lat, double lon) { return regional != null && regional.contains(lat, lon) ? 1.0 : 3.0; }

    static String dms(double v, String pos, String neg) {
        double a = Math.abs(v), mFull = (a - Math.floor(a)) * 60;
        int d = (int) Math.floor(a), m = (int) Math.floor(mFull);
        double s = (mFull - m) * 60;
        if (s >= 59.995) { s = 0; m += 1; if (m == 60) { m = 0; d += 1; } }
        return String.format(java.util.Locale.ROOT, "%d° %02d′ %05.2f″ %s", d, m, s, v >= 0 ? pos : neg);
    }
}
