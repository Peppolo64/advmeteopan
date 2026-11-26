package it.skyguardian.app;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Legge un caso (righe F/P/M/O/D/N/T) e stampa in JSON le stime di AltitudeCalc */
public class AltitudeProbe {
    static double d(String s) { return s.equals("NaN") ? Double.NaN : Double.parseDouble(s); }
    public static void main(String[] a) throws Exception {
        List<AltitudeCalc.Fix> fixes = new ArrayList<>();
        List<Double> pr = new ArrayList<>();
        List<AltitudeCalc.Metar> metars = new ArrayList<>();
        double modelQnh = Double.NaN, modelTemp = Double.NaN, geoidN = Double.NaN; double[] dem = null; long now = 0;
        for (String line : Files.readAllLines(Paths.get(a[0]))) {
            String[] f = line.trim().split(" ");
            switch (f[0]) {
                case "F": fixes.add(AltitudeCalc.Fix.of(Long.parseLong(f[1]), d(f[2]), d(f[3]), d(f[4]), d(f[5]), d(f[6]), d(f[7]), d(f[8]), d(f[9]))); break;
                case "P": pr.add(d(f[1])); break;
                case "M": { AltitudeCalc.Metar m = new AltitudeCalc.Metar(); m.icao = f[1]; m.lat = d(f[2]); m.lon = d(f[3]); m.elev = d(f[4]); m.altim = d(f[5]); m.temp = d(f[6]); m.obsTime = d(f[7]); metars.add(m); break; }
                case "O": modelQnh = d(f[1]); modelTemp = d(f[2]); break;
                case "D": dem = new double[] { d(f[1]), d(f[2]), d(f[3]), d(f[4]), d(f[5]) }; break;
                case "N": geoidN = d(f[1]); break;
                case "T": now = Long.parseLong(f[1]); break;
                default: break;
            }
        }
        double[] hpa = new double[pr.size()]; for (int i = 0; i < hpa.length; i++) hpa[i] = pr.get(i);
        AltitudeCalc.Position pos = AltitudeCalc.averagePosition(fixes);
        AltitudeCalc.Gps gps = AltitudeCalc.gpsAltitude(fixes, geoidN, 1.0);
        AltitudeCalc.Pressure p = AltitudeCalc.averagePressure(hpa);
        AltitudeCalc.Metar m = AltitudeCalc.nearestMetar(metars, pos.lat, pos.lon, now).get(0);
        List<AltitudeCalc.Baro> baros = new ArrayList<>();
        baros.add(AltitudeCalc.baroEstimate(p, new AltitudeCalc.QnhSource("metar", m.icao, m.altim, AltitudeCalc.metarQnhSigma(m), m.elev, m.temp, Double.NaN), 1.0));
        baros.add(AltitudeCalc.baroEstimate(p, new AltitudeCalc.QnhSource("model", "Modello", modelQnh, 0.8, 0, Double.NaN, modelTemp), 1.0));
        AltitudeCalc.Estimate comb = AltitudeCalc.combineBaro(baros);
        double slope = AltitudeCalc.demSlope(dem[0], dem[1], dem[2], dem[3], dem[4], 60);
        List<AltitudeCalc.Estimate> all = new ArrayList<>();
        all.add(gps); all.add(comb); all.add(new AltitudeCalc.Estimate("dem", dem[0], AltitudeCalc.hypot(5, slope * pos.sigma)));
        AltitudeCalc.Result r = AltitudeCalc.combine(all);
        StringBuilder w = new StringBuilder();
        for (Map.Entry<String, Double> e : r.weights.entrySet()) w.append(w.length() > 0 ? "," : "").append('"').append(e.getKey()).append("\":").append(e.getValue());
        double k = AltitudeCalc.metersPerHpa(p.p, 1013.25);
        System.out.println(String.format(Locale.ROOT,
            "{\"lat\":%s,\"lon\":%s,\"posSigma\":%s,\"gps\":{\"h\":%s,\"sigma\":%s},\"baro\":[{\"h\":%s,\"sigma\":%s},{\"h\":%s,\"sigma\":%s}],\"baroComb\":{\"h\":%s},\"result\":{\"h\":%s,\"sigma\":%s,\"agreement\":\"%s\",\"weights\":{%s}},\"qnhGps\":%s,\"qnhGpsSigma\":%s}",
            pos.lat, pos.lon, pos.sigma, gps.h, gps.sigma, baros.get(0).h, baros.get(0).sigma, baros.get(1).h, baros.get(1).sigma, comb.h,
            r.h, r.sigma, r.agreement, w, AltitudeCalc.qnhFrom(p.p, gps.h), AltitudeCalc.hypot(gps.sigma / k, 1.0)));
    }
}
