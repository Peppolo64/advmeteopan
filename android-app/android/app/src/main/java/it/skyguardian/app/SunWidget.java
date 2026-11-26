package it.skyguardian.app;

import android.content.Context;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.util.Map;

/**
 * Widget Alba e tramonto. 1x1: alba e tramonto con azimut, zenit (ora e altezza), ore di luce.
 * Da 2x1: crepuscoli astronomico, nautico e civile, ora blu e ora d'oro, come nel pannello Sole e Luna.
 */
public class SunWidget extends BaseWidget {
    @Override String panel() { return "sectionSoleLuna"; }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        long t = p.updatedAt() > 0 ? p.updatedAt() : System.currentTimeMillis();
        double lat = p.lat(), lon = p.lon();
        long noon = SunCalc.localMidnight(t, java.util.TimeZone.getDefault()) + 12 * 3600000L;   // come l'app: il giorno alle 12
        Map<String, Long> T = SunCalc.times(noon, lat, lon);
        long rise = T.get("sunrise"), set = T.get("sunset"), zen = T.get("solarNoon");
        String azR = rise != SunCalc.NONE ? SunCalc.azimuthDeg(SunCalc.sunPosition(rise, lat, lon)[0]) + "°" : "";
        String azS = set != SunCalc.NONE ? SunCalc.azimuthDeg(SunCalc.sunPosition(set, lat, lon)[0]) + "°" : "";
        double[] zp = SunCalc.sunPosition(zen, lat, lon);
        String zenAlt = Math.round(zp[1] * 180 / Math.PI) + "°";
        String light;
        if (rise != SunCalc.NONE && set != SunCalc.NONE) { long d = set - rise; light = (d / 3600000) + "h " + ((d % 3600000) / 60000) + "m"; }
        else light = zp[1] > 0 ? "24h (sole di mezzanotte)" : "0h (notte polare)";
        String stamp = WidgetKit.stamp(p.updatedAt()) + (p.place().isEmpty() ? "" : " · " + p.place());

        RemoteViews rv = root(ctx, id, p);
        if (s.cols == 1) {   // ---------- 1x1
            float sp = s.rows >= 2 ? 11 : 9.5f;
            WidgetKit.add(rv, WidgetKit.line(ctx, "☀️ Sole", sp, WidgetKit.AMBER));
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.txt().add("🌅 ").b(WidgetKit.hhmm(rise), WidgetKit.WHITE).small(" " + azR, WidgetKit.MUTED).get(), sp, WidgetKit.TEXT));
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.txt().add("🌇 ").b(WidgetKit.hhmm(set), WidgetKit.WHITE).small(" " + azS, WidgetKit.MUTED).get(), sp, WidgetKit.TEXT));
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.txt().add("🔆 ").add(WidgetKit.hhmm(zen)).small(" " + zenAlt, WidgetKit.MUTED).get(), sp - 0.5f, WidgetKit.SOFT));
            WidgetKit.add(rv, WidgetKit.line(ctx, "⏱️ " + light, sp - 0.5f, WidgetKit.SOFT));
            if (s.rows >= 2) {
                WidgetKit.add(rv, WidgetKit.line(ctx, "🏙️ " + WidgetKit.hhmm(T.get("dawn")) + "–" + WidgetKit.hhmm(T.get("dusk")), sp - 1, WidgetKit.MUTED));
                WidgetKit.add(rv, WidgetKit.line(ctx, "📸 " + WidgetKit.hhmm(T.get("goldenHour")), sp - 1, WidgetKit.ORANGE));
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.stamp(p.updatedAt()), 7, WidgetKit.DIM));
            return rv;
        }

        boolean full = s.rows >= 2;          // etichette come nell'app
        boolean wide = s.cols >= 4;          // 4x1: tre colonne
        float sp = full ? 10.5f : (wide ? 8.5f : 8);
        RemoteViews cols = WidgetKit.row(ctx);
        RemoteViews dawn = WidgetKit.col(ctx), dusk = WidgetKit.col(ctx);
        dawn.setInt(R.id.w_box, "setGravity", Gravity.START);
        dusk.setInt(R.id.w_box, "setGravity", Gravity.START);
        if (full) {
            WidgetKit.addTo(dawn, WidgetKit.line(ctx, "🌅 Alba", sp + 1, WidgetKit.AMBER));
            WidgetKit.addTo(dusk, WidgetKit.line(ctx, "🌇 Tramonto", sp + 1, WidgetKit.ORANGE));
        }
        // alba: astro, nautica, civile, ora blu, reale, ora d'oro
        addTw(ctx, dawn, full, sp, "🔭", "Astro (-18°)", WidgetKit.hhmm(T.get("nightEnd")), WidgetKit.INDIGO);
        addTw(ctx, dawn, full, sp, "⚓", "Nautica (-12°)", WidgetKit.hhmm(T.get("nauticalDawn")), WidgetKit.BLUE);
        addTw(ctx, dawn, full, sp, "🏙️", "Civile (-6°)", WidgetKit.hhmm(T.get("dawn")), WidgetKit.SKY);
        addTw(ctx, dawn, full, sp, "💙", "Blue Hour", range(T.get("dawn"), T.get("blueHourMorning")), WidgetKit.BLUE);
        WidgetKit.addTo(dawn, WidgetKit.line(ctx, WidgetKit.txt().add("☀️ ").add(full ? "Reale " : "").b(WidgetKit.hhmm(rise), WidgetKit.WHITE).small(" " + azR + " " + compass(azR), WidgetKit.MUTED).get(), sp, WidgetKit.AMBER));
        addTw(ctx, dawn, full, sp, "📸", "Golden Hour", range(T.get("blueHourMorning"), T.get("goldenHourEnd")), WidgetKit.ORANGE);
        // tramonto: ora d'oro, reale, ora blu, civile, nautica, astro
        addTw(ctx, dusk, full, sp, "📸", "Golden Hour", range(T.get("goldenHour"), T.get("blueHourEvening")), WidgetKit.ORANGE);
        WidgetKit.addTo(dusk, WidgetKit.line(ctx, WidgetKit.txt().add("☀️ ").add(full ? "Reale " : "").b(WidgetKit.hhmm(set), WidgetKit.WHITE).small(" " + azS + " " + compass(azS), WidgetKit.MUTED).get(), sp, WidgetKit.ORANGE));
        addTw(ctx, dusk, full, sp, "💙", "Blue Hour", range(T.get("blueHourEvening"), T.get("dusk")), WidgetKit.BLUE);
        addTw(ctx, dusk, full, sp, "🏙️", "Civile (-6°)", WidgetKit.hhmm(T.get("dusk")), WidgetKit.SKY);
        addTw(ctx, dusk, full, sp, "⚓", "Nautica (-12°)", WidgetKit.hhmm(T.get("nauticalDusk")), WidgetKit.BLUE);
        addTw(ctx, dusk, full, sp, "🔭", "Astro (-18°)", WidgetKit.hhmm(T.get("night")), WidgetKit.INDIGO);
        WidgetKit.addTo(cols, dawn);
        WidgetKit.addTo(cols, WidgetKit.gap(ctx));
        WidgetKit.addTo(cols, dusk);
        String zenTxt = "🔆 Zenit " + WidgetKit.hhmm(zen) + " · elev " + zenAlt + " · az " + SunCalc.azimuthDeg(zp[0]) + "°";
        if (wide && !full) {
            RemoteViews sum = WidgetKit.col(ctx);
            WidgetKit.addTo(sum, WidgetKit.line(ctx, WidgetKit.txt().b("☀️ " + WidgetKit.hhmm(rise) + " – " + WidgetKit.hhmm(set), WidgetKit.WHITE).get(), 11, WidgetKit.WHITE));
            WidgetKit.addTo(sum, WidgetKit.line(ctx, "⏱️ Luce " + light, sp, WidgetKit.SOFT));
            WidgetKit.addTo(sum, WidgetKit.line(ctx, "🔆 " + WidgetKit.hhmm(zen) + " · elev " + zenAlt, sp, WidgetKit.SOFT));
            WidgetKit.addTo(sum, WidgetKit.line(ctx, "🌑 Notte " + WidgetKit.hhmm(T.get("night")) + "–" + WidgetKit.hhmm(T.get("nightEnd")), sp, WidgetKit.MUTED));
            WidgetKit.addTo(sum, WidgetKit.line(ctx, stamp, 7, WidgetKit.DIM));
            WidgetKit.addTo(cols, WidgetKit.gap(ctx));
            WidgetKit.addTo(cols, sum);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, cols);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            return rv;
        }
        WidgetKit.add(rv, cols);
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        if (full) {
            WidgetKit.add(rv, WidgetKit.line(ctx, zenTxt + " · ⏱️ Luce " + light, sp, WidgetKit.SOFT));
            WidgetKit.add(rv, WidgetKit.line(ctx, stamp, 7.5f, WidgetKit.DIM));
        } else {
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.txt().add("🔆 " + WidgetKit.hhmm(zen) + " " + zenAlt + " · ⏱️ " + light).small(" · " + WidgetKit.stamp(p.updatedAt()), WidgetKit.DIM).get(), sp, WidgetKit.SOFT));
        }
        return rv;
    }

    private static String compass(String deg) {
        if (deg.isEmpty()) return "";
        return SunCalc.compass(Integer.parseInt(deg.replace("°", "")));
    }

    private static void addTw(Context ctx, RemoteViews col, boolean full, float sp, String icon, String label, String value, int color) {
        CharSequence s = full ? WidgetKit.txt().c(icon + " " + label + " ", color).b(value, WidgetKit.TEXT).get()
                              : WidgetKit.txt().add(icon + " ").c(value, color).get();
        WidgetKit.addTo(col, WidgetKit.line(ctx, s, sp, WidgetKit.TEXT));
    }

    private static String range(long a, long b) {
        if (a == SunCalc.NONE || b == SunCalc.NONE) return "--:--";
        return WidgetKit.hhmm(a) + "-" + WidgetKit.hhmm(b);
    }
}
