package it.skyguardian.app;

import java.util.Locale;

/** AccelFilter con il telefono storto e vibrazioni; accelGps su una virata in accelerazione e salita */
public class AccelProbe {
    public static void main(String[] a) {
        // telefono inclinato di 35° e 20°: gravità ruotata nel riferimento del telefono
        double ax = Math.sin(Math.toRadians(35)), ay = Math.sin(Math.toRadians(20)) * Math.cos(Math.toRadians(35)), az = Math.cos(Math.toRadians(20)) * Math.cos(Math.toRadians(35));
        AccelFilter f = new AccelFilter();
        long t = 0;
        for (int i = 0; i < 1000; i++) {   // 20 s a 50 Hz in volo livellato con vibrazioni ±0,3 m/s²
            double vib = 0.3 * Math.sin(i * 1.7);
            f.add(ax * AccelFilter.G + vib, ay * AccelFilter.G - vib, az * AccelFilter.G + vib * 0.5, t); t += 20000000L;
        }
        f.take();
        for (int i = 0; i < 50; i++) { double vib = 0.3 * Math.sin(i * 1.7); f.add(ax * AccelFilter.G + vib, ay * AccelFilter.G - vib, az * AccelFilter.G + vib * 0.5, t); t += 20000000L; }
        double[] level = f.take();
        // richiamata: +0,5 g lungo la verticale (stessa inclinazione)
        for (int i = 0; i < 50; i++) { f.add(ax * AccelFilter.G * 1.5, ay * AccelFilter.G * 1.5, az * AccelFilter.G * 1.5, t); t += 20000000L; }
        double[] pull = f.take();
        long T = 1800000000000L;
        int n = 7;
        double[] tt = new double[n], v = new double[n], c = new double[n], h = new double[n];
        for (int i = 0; i < n; i++) { double s = i; tt[i] = T + i * 1000; v[i] = 100 + 2 * s; c[i] = (350 + 3 * s) % 360; h[i] = 1000 + 0.5 * 1.0 * s * s; }
        double[] g = LiveCalc.accelGps(tt, v, c, h, (long) tt[n - 1]);
        System.out.println(String.format(Locale.ROOT, "{\"levelN\":%s,\"levelDyn\":%s,\"pullN\":%s,\"pullVert\":%s,\"lon\":%s,\"lat\":%s,\"ver\":%s,\"tot\":%s}",
            level[0], level[1], pull[0], pull[2], g[0], g[1], g[2], g[3]));
    }
}
