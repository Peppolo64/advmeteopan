package it.skyguardian.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Stima istantanea e pendenza di LiveCalc per un caso fisso (confrontati con livealt.js) */
public class LiveProbe {
    public static void main(String[] a) {
        long T = 1800000000000L;
        List<AltitudeCalc.Fix> fx = new ArrayList<>();
        for (int i = 0; i < 3; i++) fx.add(AltitudeCalc.Fix.of(T + i * 1000, 38.1157, 13.3615, 4, 152 + i * 0.3, 197, 4, 20, Double.NaN));
        double[] hpa = { 995.21, 995.2, 995.19, 995.22 };
        List<AltitudeCalc.QnhSource> src = new ArrayList<>();
        src.add(new AltitudeCalc.QnhSource("metar", "METAR LICJ", 1013.4, 0.6, 21, 19, Double.NaN));
        src.add(new AltitudeCalc.QnhSource("model", "modello", 1013.6, 0.8, 0, Double.NaN, 18.5));
        LiveCalc.Result r = LiveCalc.instant(fx, hpa, src, 150.4, 0.05, 41, 1, false);
        LiveCalc.Result f = LiveCalc.instant(fx, hpa, src, 150.4, 0.05, 41, 1, true);
        List<LiveCalc.P> ser = new ArrayList<>();
        for (int i = 0; i <= 30; i++) ser.add(new LiveCalc.P(T + i * 333, 100 + (300 / 3600.0) * i * 0.333));
        double[] sl = LiveCalc.slope(ser, T + 10000, 5000);
        System.out.println(String.format(Locale.ROOT, "{\"h\":%s,\"sigma\":%s,\"wgps\":%s,\"wbaro\":%s,\"wdem\":%s,\"agreement\":\"%s\",\"qnhGps\":%s,\"flightN\":%d,\"flightH\":%s,\"slope\":%s}",
            r.fin.h, r.fin.sigma, r.w("gps"), r.w("baro"), r.w("dem"), r.fin.agreement, r.qnhGps, f.fin.n, f.fin.h, sl[0]));
    }
}
