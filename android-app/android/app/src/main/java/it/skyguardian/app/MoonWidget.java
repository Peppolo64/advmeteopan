package it.skyguardian.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.util.TimeZone;

/**
 * Widget Fase lunare. 1x1: immagine, fase, illuminazione, età, sorgere/tramonto. Più largo o più alto:
 * prossime Luna piena/nuova, distanza e diametro (superluna), posizione nel cielo; da 4 colonne i prossimi 7 giorni.
 * Calcoli SunCalc come nel pannello Sole e Luna, all'ora dell'ultimo aggiornamento.
 */
public class MoonWidget extends BaseWidget {
    @Override String panel() { return "lunarCalendarPanel"; }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        long t = p.updatedAt() > 0 ? p.updatedAt() : System.currentTimeMillis();
        double lat = p.lat(), lon = p.lon();
        TimeZone tz = TimeZone.getDefault();
        boolean south = lat < 0;
        double[] il = SunCalc.moonIllumination(t);
        double[] pos = SunCalc.moonPosition(t, lat, lon);
        long[] mt = SunCalc.moonTimes(t, lat, lon, tz);
        String name = SunCalc.phaseName(il[1]);
        String pct = Math.round(il[0] * 100) + "%";
        double age = SunCalc.moonAgeDays(t);
        long full = SunCalc.nextPhase(t, 0.5), neu = SunCalc.nextPhase(t, 0);
        String riseSet = "↑ " + timeOr(mt[0], mt[2]) + "  ↓ " + timeOr(mt[1], mt[2]);
        String ageTxt = "età " + WidgetKit.f(age, 1) + " g";
        String phases = "🌕 " + WidgetKit.fmt("dd/MM", full, tz) + "  🌑 " + WidgetKit.fmt("dd/MM", neu, tz);
        double dist = pos[2];
        String distTxt = "📏 " + String.format(java.util.Locale.ITALY, "%,d", Math.round(dist)) + " km · " + WidgetKit.f(SunCalc.moonDiameterArcmin(dist), 1) + "′"
            + (dist < 360000 ? " · superluna" : dist > 404000 ? " · lontana" : "");
        int az = SunCalc.azimuthDeg(pos[0]);
        long altDeg = Math.round(pos[1] * 180 / Math.PI);
        String sky = "📐 alle " + WidgetKit.hhmm(t) + ": alt " + altDeg + "° · az " + az + "° " + SunCalc.compass(az) + (altDeg < 0 ? " (sotto l'orizzonte)" : "");

        RemoteViews rv = root(ctx, id, p);
        String stamp = WidgetKit.stamp(p.updatedAt()) + (p.place().isEmpty() ? "" : " · " + p.place());

        if (s.cols == 1) {   // ---------- 1x1 (e 1xN)
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
            int img = (int) Math.max(26, Math.min(s.wDp * 0.5, s.rows == 1 ? s.hDp * 0.36 : 64));
            WidgetKit.add(rv, WidgetKit.image(ctx, moon(ctx, img, il[1], south), name));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, name, 10, WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, pct + " · " + WidgetKit.f(age, 1) + " g", 9, WidgetKit.SOFT));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, riseSet, 8.5f, WidgetKit.SOFT));
            if (s.rows >= 2) {
                WidgetKit.add(rv, WidgetKit.lineC(ctx, phases, 8.5f, WidgetKit.MUTED));
                WidgetKit.add(rv, WidgetKit.blockC(ctx, distTxt.replace(" · ", "\n"), 8.5f, WidgetKit.MUTED, 3));
                WidgetKit.add(rv, WidgetKit.blockC(ctx, "alt " + altDeg + "° · az " + az + "°", 8.5f, WidgetKit.MUTED, 2));
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.stamp(p.updatedAt()), 7, WidgetKit.DIM));
            return rv;
        }

        boolean strip = s.cols >= 4;
        boolean stacked = strip && s.rows >= 2;
        // ---------- oggi
        RemoteViews today = WidgetKit.row(ctx);
        int img = (int) Math.max(34, Math.min(stacked ? 76 : 60, s.rows == 1 ? s.hDp - 26 : s.hDp * 0.32));
        WidgetKit.addTo(today, WidgetKit.image(ctx, moon(ctx, img, il[1], south), name));
        WidgetKit.addTo(today, WidgetKit.gap(ctx));
        RemoteViews info = WidgetKit.col(ctx);
        float base = s.rows >= 2 ? 11 : 9.5f;
        WidgetKit.addTo(info, WidgetKit.line(ctx, WidgetKit.txt().b(name, WidgetKit.WHITE).c(" · " + pct, WidgetKit.AMBER).get(), base + 2.5f, WidgetKit.WHITE));
        WidgetKit.addTo(info, WidgetKit.line(ctx, riseSet + " · " + ageTxt, base, WidgetKit.SOFT));
        if (!strip || stacked || s.rows >= 2) WidgetKit.addTo(info, WidgetKit.line(ctx, phases, base, WidgetKit.SOFT));
        if (s.rows >= 2 || (!strip && s.cols >= 2)) WidgetKit.addTo(info, WidgetKit.line(ctx, distTxt, base - 0.5f, WidgetKit.MUTED));
        if (s.rows >= 2 || s.cols == 3) WidgetKit.addTo(info, WidgetKit.line(ctx, sky, base - 0.5f, WidgetKit.MUTED));
        if (s.rows >= 2 && mt[0] != SunCalc.NONE) {
            double[] pr = SunCalc.moonPosition(mt[0], lat, lon);
            String rs = "sorge a " + SunCalc.azimuthDeg(pr[0]) + "° " + SunCalc.compass(SunCalc.azimuthDeg(pr[0]));
            if (mt[1] != SunCalc.NONE) { double[] ps = SunCalc.moonPosition(mt[1], lat, lon); rs += " · tramonta a " + SunCalc.azimuthDeg(ps[0]) + "° " + SunCalc.compass(SunCalc.azimuthDeg(ps[0])); }
            WidgetKit.addTo(info, WidgetKit.line(ctx, rs, base - 0.5f, WidgetKit.MUTED));
        }
        WidgetKit.addTo(info, WidgetKit.line(ctx, stamp, 7.5f, WidgetKit.DIM));
        WidgetKit.addTo(today, info);

        if (!strip) { WidgetKit.add(rv, WidgetKit.spacer(ctx)); WidgetKit.add(rv, today); WidgetKit.add(rv, WidgetKit.spacer(ctx)); return rv; }

        // ---------- prossimi 7 giorni
        RemoteViews days = WidgetKit.row(ctx);
        long noon = SunCalc.localMidnight(t, tz) + 12 * 3600000L;
        int dImg = (int) Math.max(16, Math.min(stacked ? 40 : 24, (s.wDp * (stacked ? 1.0 : 0.55)) / 7 - 8));
        for (int d = 1; d <= 7; d++) {
            long td = noon + d * 86400000L;
            double ph = SunCalc.moonIllumination(td)[1];
            RemoteViews cell = WidgetKit.col(ctx);
            WidgetKit.addTo(cell, WidgetKit.lineC(ctx, WidgetKit.fmt(stacked ? "EEE d" : "EEE", td, tz), stacked ? 9 : 7.5f, WidgetKit.MUTED));
            WidgetKit.addTo(cell, WidgetKit.image(ctx, moon(ctx, dImg, ph, south), SunCalc.phaseName(ph)));
            WidgetKit.addTo(cell, WidgetKit.lineC(ctx, Math.round(SunCalc.moonIllumination(td)[0] * 100) + "%", stacked ? 9 : 7.5f, WidgetKit.SOFT));
            if (stacked && s.rows >= 3) WidgetKit.addTo(cell, WidgetKit.blockC(ctx, SunCalc.phaseName(ph).replace(' ', '\n'), 7.5f, WidgetKit.DIM, 2));
            WidgetKit.addTo(days, cell);
        }
        if (stacked) {
            WidgetKit.add(rv, today);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, "Prossimi 7 giorni", 9, WidgetKit.MUTED));
            WidgetKit.add(rv, days);
        } else {
            RemoteViews both = WidgetKit.rowFill(ctx);
            RemoteViews left = WidgetKit.colFill(ctx);
            WidgetKit.addTo(left, today);
            WidgetKit.addTo(both, left);
            RemoteViews right = WidgetKit.colFill(ctx);
            WidgetKit.addTo(right, days);
            WidgetKit.addTo(both, right);
            WidgetKit.add(rv, both);
        }
        return rv;
    }

    private static String timeOr(long ms, long always) {
        if (ms != SunCalc.NONE) return WidgetKit.hhmm(ms);
        return always > 0 ? "sempre su" : always < 0 ? "non sorge" : "--:--";
    }

    private static Bitmap moon(Context ctx, int dp, double phase, boolean south) {
        return MoonArt.draw(Math.min(WidgetKit.px(ctx, dp), 360), phase, south);
    }
}
