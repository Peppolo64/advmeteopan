package it.skyguardian.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** args: startedAt now pausaDa pausaA impostazioniJson punto1 punto2 ... (campi separati da ;) */
public class TrackProbe {
    static double num(String json, String key, double def) {
        Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*([-0-9.eE]+)").matcher(json);
        return m.find() ? Double.parseDouble(m.group(1)) : def;
    }
    public static void main(String[] a) {
        long started = Long.parseLong(a[0]), now = Long.parseLong(a[1]);
        List<long[]> pauses = new ArrayList<>();
        pauses.add(new long[] { Long.parseLong(a[2]), Long.parseLong(a[3]) });
        TrackSummary.Settings s = new TrackSummary.Settings();
        s.maxHAcc = num(a[4], "maxHAcc", s.maxHAcc); s.maxSpeedKmh = num(a[4], "maxSpeedKmh", s.maxSpeedKmh); s.warmupAcc = num(a[4], "warmupAcc", s.warmupAcc);
        List<double[]> pts = new ArrayList<>();
        for (int i = 5; i < a.length; i++) {
            String[] f = a[i].split(";");
            double[] p = new double[f.length];
            for (int k = 0; k < f.length; k++) p[k] = f[k].equals("NaN") ? Double.NaN : Double.parseDouble(f[k]);
            pts.add(p);
        }
        TrackSummary.Result r = TrackSummary.compute(pts, pauses, started, now, s);
        System.out.println(String.format(Locale.ROOT, "{\"distance\":%s,\"elapsed\":%d,\"avgKmh\":%s,\"maxKmh\":%s,\"gain\":%s,\"accepted\":%d,\"segments\":%d}",
            r.distance, r.elapsed, r.avgKmh, r.maxKmh, r.gain, r.accepted, r.segmentStarts.size()));
    }
}
