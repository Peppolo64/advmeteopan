package it.skyguardian.app;

import android.content.Context;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.util.Map;

/**
 * Widget Alba e tramonto. 1x1: alba e tramonto con azimut, zenit (ora e altezza), ore di luce.
 * Da 2x1: crepuscoli astronomico, nautico e civile, ora blu e ora d'oro, come nel pannello Sole e Luna.
 * Testo ed etichette si adattano allo spazio: nomi completi («Astro (-18°)»), brevi («Astro») o solo icone.
 */
public class SunWidget extends BaseWidget {
    @Override String panel() { return "sectionSoleLuna"; }

    /** Una riga di crepuscolo: icona, etichetta completa, breve, valore, colore */
    private static final class Tw {
        final String icon, full, brief, value; final int color; final boolean bold; final String tail;
        Tw(String icon, String full, String brief, String value, int color, boolean bold, String tail) {
            this.icon = icon; this.full = full; this.brief = brief; this.value = value; this.color = color; this.bold = bold; this.tail = tail;
        }
        String plain(int level) { return icon + " " + (level == 0 ? full + " " : level == 1 ? brief + " " : "") + value + (tail.isEmpty() ? "" : " " + tail); }
        CharSequence styled(int level) {
            WidgetKit.Txt t = WidgetKit.txt().add(icon + " ");
            if (level < 2) t.c((level == 0 ? full : brief) + " ", color);
            if (bold) t.b(value, WidgetKit.WHITE); else if (level < 2) t.b(value, WidgetKit.TEXT); else t.c(value, color);
            if (!tail.isEmpty()) t.small(" " + tail, WidgetKit.MUTED);
            return t.get();
        }
    }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        long t = p.updatedAt() > 0 ? p.updatedAt() : System.currentTimeMillis();
        double lat = p.lat(), lon = p.lon();
        long noon = SunCalc.localMidnight(t, java.util.TimeZone.getDefault()) + 12 * 3600000L;   // come l'app: il giorno alle 12
        Map<String, Long> T = SunCalc.times(noon, lat, lon);
        long rise = T.get("sunrise"), set = T.get("sunset"), zen = T.get("solarNoon");
        String azR = rise != SunCalc.NONE ? az(SunCalc.sunPosition(rise, lat, lon)[0]) : "";
        String azS = set != SunCalc.NONE ? az(SunCalc.sunPosition(set, lat, lon)[0]) : "";
        double[] zp = SunCalc.sunPosition(zen, lat, lon);
        String zenAlt = Math.round(zp[1] * 180 / Math.PI) + "°";
        String light;
        if (rise != SunCalc.NONE && set != SunCalc.NONE) { long d = set - rise; light = (d / 3600000) + "h " + ((d % 3600000) / 60000) + "m"; }
        else light = zp[1] > 0 ? "24h (sole di mezzanotte)" : "0h (notte polare)";
        String stamp = WidgetKit.stamp(p.updatedAt()) + (p.place().isEmpty() ? "" : " · " + p.place());
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);

        RemoteViews rv = root(ctx, id, p);
        if (s.cols == 1) {   // ---------- 1x1
            boolean more = H > 150;
            CharSequence[] rows = {
                WidgetKit.txt().add("🌅 ").b(WidgetKit.hhmm(rise), WidgetKit.WHITE).small(" " + azR, WidgetKit.MUTED).get(),
                WidgetKit.txt().add("🌇 ").b(WidgetKit.hhmm(set), WidgetKit.WHITE).small(" " + azS, WidgetKit.MUTED).get(),
                WidgetKit.txt().add("🔆 ").add(WidgetKit.hhmm(zen)).small(" " + zenAlt, WidgetKit.MUTED).get(),
                "⏱️ " + light,
            };
            float sp = WidgetKit.fit(H, rows.length + 1 + (more ? 2 : 0) + 0.6f, W, 13, 8, 22);
            WidgetKit.add(rv, WidgetKit.line(ctx, "☀️ Sole", sp * 0.9f, WidgetKit.AMBER));
            for (CharSequence r : rows) WidgetKit.add(rv, WidgetKit.line(ctx, r, sp, WidgetKit.TEXT));
            if (more) {
                WidgetKit.add(rv, WidgetKit.line(ctx, "🏙️ " + WidgetKit.hhmm(T.get("dawn")) + "–" + WidgetKit.hhmm(T.get("dusk")), sp * 0.9f, WidgetKit.SKY));
                WidgetKit.add(rv, WidgetKit.line(ctx, "📸 " + WidgetKit.hhmm(T.get("goldenHour")), sp * 0.9f, WidgetKit.ORANGE));
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.line(ctx, WidgetKit.stamp(p.updatedAt()), Math.max(7, sp * 0.6f), WidgetKit.DIM));
            return rv;
        }

        Tw[] dawn = {
            new Tw("🔭", "Astro (-18°)", "Astro", WidgetKit.hhmm(T.get("nightEnd")), WidgetKit.INDIGO, false, ""),
            new Tw("⚓", "Nautica (-12°)", "Nautica", WidgetKit.hhmm(T.get("nauticalDawn")), WidgetKit.BLUE, false, ""),
            new Tw("🏙️", "Civile (-6°)", "Civile", WidgetKit.hhmm(T.get("dawn")), WidgetKit.SKY, false, ""),
            new Tw("💙", "Blue Hour", "Blu", range(T.get("dawn"), T.get("blueHourMorning")), WidgetKit.BLUE, false, ""),
            new Tw("☀️", "Reale", "Alba", WidgetKit.hhmm(rise), WidgetKit.AMBER, true, azR + " " + compass(azR)),
            new Tw("📸", "Golden Hour", "Oro", range(T.get("blueHourMorning"), T.get("goldenHourEnd")), WidgetKit.ORANGE, false, ""),
        };
        Tw[] dusk = {
            new Tw("📸", "Golden Hour", "Oro", range(T.get("goldenHour"), T.get("blueHourEvening")), WidgetKit.ORANGE, false, ""),
            new Tw("☀️", "Reale", "Tram.", WidgetKit.hhmm(set), WidgetKit.ORANGE, true, azS + " " + compass(azS)),
            new Tw("💙", "Blue Hour", "Blu", range(T.get("blueHourEvening"), T.get("dusk")), WidgetKit.BLUE, false, ""),
            new Tw("🏙️", "Civile (-6°)", "Civile", WidgetKit.hhmm(T.get("dusk")), WidgetKit.SKY, false, ""),
            new Tw("⚓", "Nautica (-12°)", "Nautica", WidgetKit.hhmm(T.get("nauticalDusk")), WidgetKit.BLUE, false, ""),
            new Tw("🔭", "Astro (-18°)", "Astro", WidgetKit.hhmm(T.get("night")), WidgetKit.INDIGO, false, ""),
        };

        // tre colonne (alba · tramonto · riepilogo) se il widget è largo e basso, altrimenti due più una riga in fondo
        boolean three = W > 2.6f * H;
        int ncol = three ? 3 : 2;
        float colW = (W - 8 * (ncol - 1)) / ncol;
        String zenLine = "🔆 Zenit " + WidgetKit.hhmm(zen) + " · elev " + zenAlt + " · az " + az(zp[0]) + " · ⏱️ Luce " + light;
        String[] summary = { "☀️ " + WidgetKit.hhmm(rise) + " – " + WidgetKit.hhmm(set), "⏱️ Luce " + light, "🔆 Zenit " + WidgetKit.hhmm(zen) + " · " + zenAlt,
            "🌑 Notte " + WidgetKit.hhmm(T.get("night")) + "–" + WidgetKit.hhmm(T.get("nightEnd")) };

        // etichette complete → brevi → solo icone: si sceglie la più ricca che non rimpicciolisce il testo
        float[] f = new float[3];
        boolean[] hd = new boolean[3];
        for (int lv = 0; lv <= 2; lv++) {
            int ch = 0;
            for (Tw x : dawn) ch = Math.max(ch, WidgetKit.chars(x.plain(lv)));
            for (Tw x : dusk) ch = Math.max(ch, WidgetKit.chars(x.plain(lv)));
            if (three) ch = Math.max(ch, WidgetKit.maxChars(summary));
            hd[lv] = lv < 2 && H / ((7 + (three ? 0 : 1.7f)) * 1.22f) >= 9.5f;
            f[lv] = WidgetKit.fit(H, 6 + (hd[lv] ? 1.1f : 0) + (three ? 0.2f : 1.7f), colW, ch, 7, 17);
        }
        int level = f[0] >= 0.92f * f[2] ? 0 : f[1] >= 0.92f * f[2] ? 1 : 2;
        float sp = f[level];
        boolean header = hd[level];
        if (!three) return table(ctx, rv, dawn, dusk, W, H, zenLine, stamp);
        RemoteViews cols = WidgetKit.row(ctx);
        RemoteViews a = WidgetKit.col(ctx), b = WidgetKit.col(ctx);
        a.setInt(R.id.w_box, "setGravity", Gravity.START);
        b.setInt(R.id.w_box, "setGravity", Gravity.START);
        if (header) {
            WidgetKit.addTo(a, WidgetKit.line(ctx, "🌅 Alba", sp * 1.05f, WidgetKit.AMBER));
            WidgetKit.addTo(b, WidgetKit.line(ctx, "🌇 Tramonto", sp * 1.05f, WidgetKit.ORANGE));
        }
        for (Tw x : dawn) WidgetKit.addTo(a, WidgetKit.line(ctx, x.styled(level), sp, WidgetKit.TEXT));
        for (Tw x : dusk) WidgetKit.addTo(b, WidgetKit.line(ctx, x.styled(level), sp, WidgetKit.TEXT));
        WidgetKit.addTo(cols, a);
        WidgetKit.addTo(cols, WidgetKit.gap(ctx));
        WidgetKit.addTo(cols, b);
        {
            RemoteViews c = WidgetKit.col(ctx);
            c.setInt(R.id.w_box, "setGravity", Gravity.START);
            WidgetKit.addTo(c, WidgetKit.line(ctx, WidgetKit.txt().b(summary[0], WidgetKit.WHITE).get(), sp * 1.12f, WidgetKit.WHITE));
            for (int i = 1; i < summary.length; i++) WidgetKit.addTo(c, WidgetKit.line(ctx, summary[i], sp, i == 3 ? WidgetKit.MUTED : WidgetKit.SOFT));
            WidgetKit.addTo(c, WidgetKit.line(ctx, stamp, Math.max(7, sp * 0.65f), WidgetKit.DIM));
            WidgetKit.addTo(cols, WidgetKit.gap(ctx));
            WidgetKit.addTo(cols, c);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, cols);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            return rv;
        }
    }

    /**
     * Tabella: una riga per livello (astronomico … ora d'oro) con l'orario del mattino e della sera affiancati.
     * Usa tutta la larghezza: testo più grande e nomi completi anche nel 2x1.
     */
    private RemoteViews table(Context ctx, RemoteViews rv, Tw[] dawn, Tw[] dusk, float W, float H, String zenLine, String stamp) {
        float cw = (W - 8) / 3;
        int lab0 = 0, lab1 = 0, val = 0;
        for (int i = 0; i < 6; i++) {
            lab0 = Math.max(lab0, WidgetKit.chars(dawn[i].icon + " " + dawn[i].full));
            lab1 = Math.max(lab1, WidgetKit.chars(dawn[i].icon + " " + dawn[i].brief));
            val = Math.max(val, Math.max(WidgetKit.chars(dawn[i].value + (dawn[i].tail.isEmpty() ? "" : " " + dawn[i].tail)), WidgetKit.chars(dusk[5 - i].value + (dusk[5 - i].tail.isEmpty() ? "" : " " + dusk[5 - i].tail))));
        }
        boolean head = H / (8.7f * 1.22f) >= 9;   // intestazione Alba/Tramonto solo se c'è altezza
        float lines = 6 + (head ? 1 : 0) + (head ? 1.7f : 1);
        float fFull = WidgetKit.fit(H, lines, cw, Math.max(lab0, val), 7, 19), fBrief = WidgetKit.fit(H, lines, cw, Math.max(lab1, val), 7, 19);
        boolean full = fFull >= 0.92f * fBrief;
        float sp = full ? fFull : fBrief;
        RemoteViews tab = WidgetKit.row(ctx);
        RemoteViews cl = WidgetKit.col(ctx), ca = WidgetKit.col(ctx), cb = WidgetKit.col(ctx);
        cl.setInt(R.id.w_box, "setGravity", Gravity.START);
        if (head) {
            WidgetKit.addTo(cl, WidgetKit.line(ctx, " ", sp, WidgetKit.MUTED));
            WidgetKit.addTo(ca, WidgetKit.lineC(ctx, "🌅 Alba", sp, WidgetKit.AMBER));
            WidgetKit.addTo(cb, WidgetKit.lineC(ctx, "🌇 Tramonto", sp, WidgetKit.ORANGE));
        }
        // dusk è in ordine inverso (ora d'oro → astronomico): la riga i della tabella usa dusk[5 - i]
        for (int i = 0; i < 6; i++) {
            Tw d = dawn[i], e = dusk[5 - i];
            String label = full ? d.full : (i == 4 ? "Sole" : d.brief);
            WidgetKit.addTo(cl, WidgetKit.line(ctx, WidgetKit.txt().add(d.icon + " ").c(label, d.color).get(), sp, WidgetKit.TEXT));
            WidgetKit.addTo(ca, WidgetKit.lineC(ctx, cellText(d), sp, WidgetKit.TEXT));
            WidgetKit.addTo(cb, WidgetKit.lineC(ctx, cellText(e), sp, WidgetKit.TEXT));
        }
        WidgetKit.addTo(tab, cl);
        WidgetKit.addTo(tab, WidgetKit.gap(ctx));
        WidgetKit.addTo(tab, ca);
        WidgetKit.addTo(tab, WidgetKit.gap(ctx));
        WidgetKit.addTo(tab, cb);
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        WidgetKit.add(rv, tab);
        WidgetKit.add(rv, WidgetKit.spacer(ctx));
        if (!head) zenLine += " · " + stamp;
        float spZ = Math.min(sp, W / (WidgetKit.chars(zenLine) * WidgetKit.CHAR_EM));
        WidgetKit.add(rv, WidgetKit.line(ctx, zenLine, Math.max(7, spZ), WidgetKit.SOFT));
        if (head) WidgetKit.add(rv, WidgetKit.line(ctx, stamp, Math.max(7, sp * 0.62f), WidgetKit.DIM));
        return rv;
    }

    private static CharSequence cellText(Tw x) {
        WidgetKit.Txt t = WidgetKit.txt();
        if (x.bold) t.b(x.value, WidgetKit.WHITE); else t.c(x.value, WidgetKit.TEXT);
        if (!x.tail.isEmpty()) t.small(" " + x.tail, WidgetKit.MUTED);
        return t.get();
    }

    private static String az(double azRad) { return SunCalc.azimuthDeg(azRad) + "°"; }

    private static String compass(String deg) {
        if (deg.isEmpty()) return "";
        return SunCalc.compass(Integer.parseInt(deg.replace("°", "")));
    }

    private static String range(long a, long b) {
        if (a == SunCalc.NONE || b == SunCalc.NONE) return "--:--";
        return WidgetKit.hhmm(a) + "-" + WidgetKit.hhmm(b);
    }
}
