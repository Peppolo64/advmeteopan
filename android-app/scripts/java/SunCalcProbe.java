package it.skyguardian.app;

import java.util.Map;
import java.util.TimeZone;

/** Stampa (JSON) i risultati di SunCalc.java per i casi letti da riga di comando: ms lat lon tz ... */
public class SunCalcProbe {
    public static void main(String[] a) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i + 3 < a.length; i += 4) {
            long ms = Long.parseLong(a[i]);
            double lat = Double.parseDouble(a[i + 1]), lon = Double.parseDouble(a[i + 2]);
            TimeZone tz = TimeZone.getTimeZone(a[i + 3]);
            if (i > 0) sb.append(',');
            sb.append('{');
            Map<String, Long> t = SunCalc.times(ms, lat, lon);
            sb.append("\"times\":{");
            boolean first = true;
            for (Map.Entry<String, Long> e : t.entrySet()) {
                if (!first) sb.append(','); first = false;
                sb.append('"').append(e.getKey()).append("\":").append(e.getValue() == SunCalc.NONE ? "null" : String.valueOf(e.getValue()));
            }
            double[] sp = SunCalc.sunPosition(ms, lat, lon), mp = SunCalc.moonPosition(ms, lat, lon), il = SunCalc.moonIllumination(ms);
            long[] mt = SunCalc.moonTimes(ms, lat, lon, tz);
            sb.append("},\"sun\":[").append(sp[0]).append(',').append(sp[1]).append(']');
            sb.append(",\"moon\":[").append(mp[0]).append(',').append(mp[1]).append(',').append(mp[2]).append(',').append(mp[3]).append(']');
            sb.append(",\"illum\":[").append(il[0]).append(',').append(il[1]).append(',').append(il[2]).append(']');
            sb.append(",\"moonTimes\":[").append(mt[0] == SunCalc.NONE ? "null" : mt[0]).append(',').append(mt[1] == SunCalc.NONE ? "null" : mt[1]).append(',').append(mt[2]).append(']');
            sb.append(",\"nextNew\":").append(SunCalc.nextPhase(ms, 0)).append(",\"nextFull\":").append(SunCalc.nextPhase(ms, 0.5));
            sb.append(",\"age\":").append(SunCalc.moonAgeDays(ms));
            sb.append('}');
        }
        System.out.println(sb.append(']'));
    }
}
