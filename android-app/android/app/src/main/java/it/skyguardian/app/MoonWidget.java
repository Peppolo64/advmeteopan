package it.skyguardian.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Widget Fase lunare. 1x1: immagine, fase, illuminazione, età, sorgere/tramonto. Più spazio: prossime fasi
 * (piena, nuova, quarti), distanza e diametro (superluna), posizione nel cielo, culmine; da 4 colonne i prossimi
 * 7 giorni. Testo e immagini si adattano allo spazio; le righe meno importanti si tolgono se non entrano.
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
        long full = SunCalc.nextPhase(t, 0.5), neu = SunCalc.nextPhase(t, 0), q1 = SunCalc.nextPhase(t, 0.25), q3 = SunCalc.nextPhase(t, 0.75);
        String riseSet = "↑ " + timeOr(mt[0], mt[2]) + "  ↓ " + timeOr(mt[1], mt[2]);
        String ageTxt = "età " + WidgetKit.f(age, 1) + " g";
        String phases = "🌕 " + WidgetKit.fmt("dd/MM", full, tz) + "  🌑 " + WidgetKit.fmt("dd/MM", neu, tz);
        String quarters = "🌓 " + WidgetKit.fmt("dd/MM", q1, tz) + "  🌗 " + WidgetKit.fmt("dd/MM", q3, tz);
        double dist = pos[2];
        String distTxt = "📏 " + String.format(Locale.ITALY, "%,d", Math.round(dist)) + " km · " + WidgetKit.f(SunCalc.moonDiameterArcmin(dist), 1) + "′"
            + (dist < 360000 ? " · superluna" : dist > 404000 ? " · lontana" : "");
        int az = SunCalc.azimuthDeg(pos[0]);
        long altDeg = Math.round(pos[1] * 180 / Math.PI);
        String sky = "📐 alle " + WidgetKit.hhmm(t) + ": alt " + altDeg + "° · az " + az + "° " + SunCalc.compass(az);
        String rsAz = null, culm = null;
        if (mt[0] != SunCalc.NONE) {
            double[] pr = SunCalc.moonPosition(mt[0], lat, lon);
            rsAz = "↗ sorge a " + SunCalc.azimuthDeg(pr[0]) + "° " + SunCalc.compass(SunCalc.azimuthDeg(pr[0]));
            if (mt[1] != SunCalc.NONE) {
                double[] ps = SunCalc.moonPosition(mt[1], lat, lon);
                rsAz += " · ↘ tramonta a " + SunCalc.azimuthDeg(ps[0]) + "° " + SunCalc.compass(SunCalc.azimuthDeg(ps[0]));
                long tSet = mt[1] < mt[0] ? mt[1] + 86400000L : mt[1];   // culmine a metà tra sorgere e tramonto, come nell'app
                long tr = mt[0] + (tSet - mt[0]) / 2;
                double[] pc = SunCalc.moonPosition(tr, lat, lon);
                culm = "⛰ culmine " + WidgetKit.hhmm(tr) + " · alt " + Math.round(pc[1] * 180 / Math.PI) + "°";
            }
        }
        String stamp = WidgetKit.stamp(p.updatedAt()) + (p.place().isEmpty() ? "" : " · " + p.place());
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        RemoteViews rv = root(ctx, id, p);

        if (s.cols == 1) {   // ---------- 1x1 (e 1xN)
            rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
            List<String> extra = new ArrayList<>();
            if (H > 150) { extra.add("🌕 " + WidgetKit.fmt("dd/MM", full, tz)); extra.add("🌑 " + WidgetKit.fmt("dd/MM", neu, tz)); extra.add(Math.round(dist / 1000) + " mila km"); }
            if (H > 220) { extra.add("alt " + altDeg + "° · az " + az + "°"); }
            float img = Math.max(24, Math.min(W * 0.7f, H * (extra.isEmpty() ? 0.38f : 0.3f)));
            float sp = WidgetKit.fit(H - img, 3.6f + extra.size(), W, Math.max(WidgetKit.chars(name), WidgetKit.chars(riseSet)), 7, 16);
            WidgetKit.add(rv, WidgetKit.image(ctx, moon(ctx, img, il[1], south), name));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(name, WidgetKit.WHITE).get(), sp, WidgetKit.WHITE));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, pct + " · " + WidgetKit.f(age, 1) + " g", sp * 0.95f, WidgetKit.SOFT));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, riseSet, sp * 0.95f, WidgetKit.SOFT));
            for (String e : extra) WidgetKit.add(rv, WidgetKit.lineC(ctx, e, sp * 0.9f, WidgetKit.MUTED));
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.stamp(p.updatedAt()), Math.max(6.5f, sp * 0.6f), WidgetKit.DIM));
            return rv;
        }

        boolean strip = s.cols >= 4;
        boolean stacked = strip && H > 150;
        // ---------- area «oggi»: immagine + righe di testo (le meno importanti si tolgono se non entrano)
        float todayH = stacked ? H * 0.55f : H;
        float todayW = strip && !stacked ? W * 0.48f : W;
        float img = Math.max(30, Math.min(todayH * (stacked ? 0.95f : 0.92f), todayW * 0.3f));
        float infoW = todayW - img - 8;
        CharSequence title = WidgetKit.txt().b(name, WidgetKit.WHITE).c(" · " + pct, WidgetKit.AMBER).get();
        String line2 = riseSet + " · " + ageTxt;
        if (infoW / (WidgetKit.chars(line2) * WidgetKit.CHAR_EM) < 9) line2 = "↑" + timeOr(mt[0], mt[2]) + " ↓" + timeOr(mt[1], mt[2]) + " · " + WidgetKit.f(age, 1) + " g";
        List<String> opt = new ArrayList<>();   // in ordine di importanza
        opt.add(phases);
        if (stacked || s.rows >= 2) opt.add(quarters);
        opt.add(distTxt);
        opt.add(sky);
        if (rsAz != null) opt.add(rsAz);
        if (culm != null) opt.add(culm);
        float sp = 0;
        int keep = opt.size();
        float want = H > 150 ? 10.5f : 9f;   // con molto spazio si preferisce il testo più grande a una riga in più
        for (; keep >= 0; keep--) {
            int ch = WidgetKit.chars(line2);
            for (int i = 0; i < keep; i++) ch = Math.max(ch, WidgetKit.chars(opt.get(i)));
            sp = WidgetKit.fit(todayH, 1.25f + 1 + keep + 0.65f, infoW, ch, 7, 18);
            if (sp >= want || keep == 0) break;
        }
        float spTitle = Math.max(sp, Math.min(sp * 1.3f, infoW / (WidgetKit.chars(title) * WidgetKit.CHAR_EM)));
        RemoteViews today = WidgetKit.row(ctx);
        WidgetKit.addTo(today, WidgetKit.image(ctx, moon(ctx, img, il[1], south), name));
        WidgetKit.addTo(today, WidgetKit.gap(ctx));
        RemoteViews info = WidgetKit.col(ctx);
        info.setInt(R.id.w_box, "setGravity", Gravity.START);
        WidgetKit.addTo(info, WidgetKit.line(ctx, title, spTitle, WidgetKit.WHITE));
        WidgetKit.addTo(info, WidgetKit.line(ctx, line2, sp, WidgetKit.SOFT));
        for (int i = 0; i < keep; i++) WidgetKit.addTo(info, WidgetKit.line(ctx, opt.get(i), sp * (i < 2 ? 1f : 0.95f), i < 2 ? WidgetKit.SOFT : WidgetKit.MUTED));
        WidgetKit.addTo(info, WidgetKit.line(ctx, stamp, Math.max(6.5f, sp * 0.65f), WidgetKit.DIM));
        WidgetKit.addTo(today, info);

        if (!strip) { WidgetKit.add(rv, WidgetKit.spacer(ctx)); WidgetKit.add(rv, today); WidgetKit.add(rv, WidgetKit.spacer(ctx)); return rv; }

        // ---------- prossimi 7 giorni
        float stripH = stacked ? H - todayH - 6 : H;
        float stripW = stacked ? W : W - todayW - 8;
        float cellW = stripW / 7;
        boolean names = stacked && stripH > 110;
        float dsp = WidgetKit.fit(stripH * 0.4f, names ? 4.2f : 2.2f, cellW, 7, 7, 13);
        float dImg = Math.max(14, Math.min(cellW - 6, stripH - dsp * 1.22f * (names ? 4.2f : 2.2f)));
        RemoteViews days = WidgetKit.row(ctx);
        long noon = SunCalc.localMidnight(t, tz) + 12 * 3600000L;
        for (int d = 1; d <= 7; d++) {
            long td = noon + d * 86400000L;
            double[] ill = SunCalc.moonIllumination(td);
            RemoteViews cell = WidgetKit.col(ctx);
            WidgetKit.addTo(cell, WidgetKit.lineC(ctx, WidgetKit.fmt(stacked && cellW > 38 ? "EEE d" : "EEE", td, tz), dsp, WidgetKit.MUTED));
            WidgetKit.addTo(cell, WidgetKit.image(ctx, moon(ctx, dImg, ill[1], south), SunCalc.phaseName(ill[1])));
            WidgetKit.addTo(cell, WidgetKit.lineC(ctx, Math.round(ill[0] * 100) + "%", dsp, WidgetKit.SOFT));
            if (names) WidgetKit.addTo(cell, WidgetKit.blockC(ctx, SunCalc.phaseName(ill[1]).replaceFirst(" ", "\n"), dsp * 0.85f, WidgetKit.DIM, 2));
            WidgetKit.addTo(days, cell);
        }
        if (stacked) {
            WidgetKit.add(rv, today);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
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

    private static Bitmap moon(Context ctx, float dp, double phase, boolean south) {
        return MoonArt.draw(Math.min(WidgetKit.px(ctx, dp), 360), phase, south);
    }
}
