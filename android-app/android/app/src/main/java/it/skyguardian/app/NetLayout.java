package it.skyguardian.app;

import android.app.PendingIntent;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.os.Build;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.RemoteViews;

/**
 * Disposizione del widget «Rete», da 2x1 a 4x4. Solo dati già pronti in {@link Data}: così si prova e si fotografa anche
 * fuori dal telefono. Ogni riga è misurata col font del telefono: la dimensione è la più grande che la fa stare intera.
 */
final class NetLayout {
    static final int[] COLORS = { 0xFFEF4444, 0xFFF97316, 0xFFFBBF24, 0xFF34D399, 0xFF10B981 };   // pessimo → ottimo, sempre con il nome accanto

    static final class Data {
        int level = -1;                                    // 0–4; −1 senza segnale o non letto
        String net = "—", operator = "", value = "—", quality = "", site = "", band = "", more = "";
        String message = "";                               // al posto dei dati: «Nessun segnale», «Tocca per leggere la rete»
        boolean active, paused;
        String time = "", counts = "", last = "", stamp = "";
        float[] series = new float[0];                     // dBm delle ultime letture, dalla più vecchia
        PendingIntent tap, open, start, read, pause, stop;
    }

    private NetLayout() { }

    /** Il primo testo che sta nella larghezza con almeno «min» dp; altrimenti l'ultimo, il più corto */
    private static CharSequence pick(float wDp, float min, CharSequence... options) {
        for (CharSequence o : options) if (WidgetKit.fitW(wDp, o) >= min) return o;
        return options[options.length - 1];
    }
    private static String nz(String s, String pre) { return s.isEmpty() ? "" : pre + s; }

    private static int color(Data d) { return d.level >= 0 ? COLORS[Math.min(4, d.level)] : WidgetKit.DIM; }

    static void render(Context c, RemoteViews rv, WidgetKit.Size s, Data d) {
        if (s.rows == 1) line(c, rv, s, d); else full(c, rv, s, d);
    }

    // ---------------------------------------------------------------- una riga: dati a sinistra, due pulsanti alti a destra
    private static void line(Context c, RemoteViews rv, WidgetKit.Size s, Data d) {
        float dens = WidgetKit.density(c);
        rv.setViewPadding(R.id.w_content, Math.round(11 * dens), Math.round(5 * dens), Math.round((WidgetKit.needsSettingsIcon() ? 26 : 7) * dens), Math.round(5 * dens));
        rv.setViewVisibility(R.id.w_open, android.view.View.GONE);
        float H = s.hDp - 10, W = s.wDp - 11 - (WidgetKit.needsSettingsIcon() ? 26 : 7);
        boolean narrow = s.cols <= 2;
        float bw = narrow ? Math.min(74, W * 0.42f) : Math.min(108, Math.max(86, W * 0.28f)), bars = narrow || d.message.length() > 0 ? 0 : Math.min(42, H * 0.62f), T = W - bw - 8 - (bars > 0 ? bars + 8 : 0);

        CharSequence big, l2, l3, last = d.last.isEmpty() ? "" : pick(T, 11, "Ultimo rilevamento: " + d.last, "Ultimo: " + d.last, d.last.replaceAll(" · [0-9/]+ [0-9:]+$", ""), d.last.replaceAll(" · .*", ""));
        int dim = color(d);
        if (!d.message.isEmpty()) {
            big = WidgetKit.txt().b("📶 " + (narrow ? "Rete" : "Rete mobile"), WidgetKit.WHITE).get(); l2 = d.message; l3 = d.active ? state(d, T) : last;
        } else {
            big = narrow ? WidgetKit.txt().b(d.value, WidgetKit.WHITE).small(" dBm", WidgetKit.SOFT).get() : WidgetKit.txt().b(d.value, WidgetKit.WHITE).small(" dBm  ", WidgetKit.SOFT).b(d.net, WidgetKit.SKY).get();
            l2 = narrow ? pick(T, 11, WidgetKit.txt().c(d.net + " ", WidgetKit.SOFT).b(d.quality, dim).get(), WidgetKit.txt().b(d.quality, dim).get())
                : pick(T, 11.5f, WidgetKit.txt().b(d.quality, dim).c(nz(d.operator, " · ") + nz(d.band, " · "), WidgetKit.SOFT).get(), WidgetKit.txt().b(d.quality, dim).c(nz(d.band, " · "), WidgetKit.SOFT).get(), WidgetKit.txt().b(d.quality, dim).get());
            l3 = d.active ? state(d, T) : narrow ? pick(T, 11, d.site.replace("Antenna ", "📡 "), d.site.replace("Antenna ", "📡 ").replaceAll(" · .*", "")) : d.site;
        }
        // ogni riga con la sua misura: una lunga non rimpicciolisce l'altra
        boolean two = narrow && !d.message.isEmpty() && WidgetKit.fitW(T, l2) < 11;   // messaggio su due righe al posto del titolo
        float cap = Math.min(15, H * 0.21f), s2 = two ? Math.min(13, Math.max(9.5f, WidgetKit.fitW(T * 1.7f, l2))) : Math.max(9, Math.min(cap, WidgetKit.fitW(T, l2))), s3 = l3.length() == 0 ? 0 : Math.max(9, Math.min(cap, WidgetKit.fitW(T, l3)));
        float bigSp = Math.min(Math.min(30, WidgetKit.fitW(T, big)), (H - (s2 + s3) * 1.25f) / 1.2f);

        RemoteViews row = WidgetKit.rowFill(c);
        if (bars > 0) { WidgetKit.addTo(row, WidgetKit.image(c, barsImage(c, d.level, bars), "Segnale " + d.quality)); WidgetKit.addTo(row, WidgetKit.gap(c)); }
        RemoteViews info = WidgetKit.col(c);
        info.setInt(R.id.w_box, "setGravity", Gravity.START | Gravity.CENTER_VERTICAL);
        if (!two) WidgetKit.addTo(info, WidgetKit.line(c, big, bigSp, WidgetKit.WHITE));
        WidgetKit.addTo(info, two ? WidgetKit.block(c, l2, s2, WidgetKit.TEXT, 2) : WidgetKit.line(c, l2, s2, WidgetKit.SOFT));
        if (l3.length() > 0) WidgetKit.addTo(info, WidgetKit.line(c, l3, s3, WidgetKit.SOFT));
        WidgetKit.addTo(row, info);
        WidgetKit.addTo(row, WidgetKit.gap(c));
        RemoteViews btns = new RemoteViews(c.getPackageName(), R.layout.w_col_btnfill);
        if (Build.VERSION.SDK_INT >= 31) btns.setViewLayoutWidth(R.id.w_box, bw, TypedValue.COMPLEX_UNIT_DIP);
        float bs = Math.min(15, Math.min((H / 2 - 6) / 1.45f, WidgetKit.fitW(bw - 6, "⏸ Riprendi")));
        if (!d.active) {
            WidgetKit.addTo(btns, button(c, R.layout.w_btn_vfill, "▶ Avvia", R.drawable.widget_btn_green, d.start, bs));
            WidgetKit.addTo(btns, button(c, R.layout.w_btn_vfill, "↗ Apri", R.drawable.widget_btn_slate, d.open, bs));
        } else {
            WidgetKit.addTo(btns, d.paused ? button(c, R.layout.w_btn_vfill, "▶ Riprendi", R.drawable.widget_btn_green, d.pause, bs) : button(c, R.layout.w_btn_vfill, "⏸ Pausa", R.drawable.widget_btn_amber, d.pause, bs));
            WidgetKit.addTo(btns, button(c, R.layout.w_btn_vfill, "⏹ Ferma", R.drawable.widget_btn_red, d.stop, bs));
        }
        WidgetKit.addTo(row, btns);
        WidgetKit.add(rv, row);
    }

    /** «🔴 1:23:45 · 12 antenne · 34 km», accorciato se diventerebbe troppo piccolo */
    private static CharSequence state(Data d, float wDp) {
        int col = d.paused ? WidgetKit.AMBER : WidgetKit.RED; String ic = d.paused ? "⏸ " : "🔴 ", few = d.counts.replaceAll(" · .*", "");
        return pick(wDp, 11.5f, WidgetKit.txt().c(ic + (d.paused ? "In pausa " : ""), col).b(d.time, WidgetKit.WHITE).c(" · " + d.counts, WidgetKit.SOFT).get(),
            WidgetKit.txt().c(ic, col).b(d.time, WidgetKit.WHITE).c(" · " + d.counts, WidgetKit.SOFT).get(), WidgetKit.txt().c(ic, col).b(d.time, WidgetKit.WHITE).c(" · " + few, WidgetKit.SOFT).get(),
            WidgetKit.txt().c(ic, col).b(d.time, WidgetKit.WHITE).get());
    }

    // ---------------------------------------------------------------- da due righe in su
    private static void full(Context c, RemoteViews rv, WidgetKit.Size s, Data d) {
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        boolean narrow = s.cols <= 2, msg = !d.message.isEmpty();
        float foot = 13, btn = 47, room = H - btn - foot;      // spazio per i dati sopra i pulsanti
        int extraRows = s.rows >= 3 ? 1 : 0;
        float data = extraRows > 0 ? Math.min(room * 0.62f, 150) : room;

        CharSequence title = WidgetKit.txt().b("📶 " + (d.operator.isEmpty() ? "Rete mobile" : d.operator), WidgetKit.WHITE).add("  ").b(msg ? "" : d.net, WidgetKit.SKY).get();
        CharSequence l3 = msg ? "" : narrow ? d.site.replace("Antenna ", "📡 ") : pick(W, 12, d.site + nz(d.more, " · "), d.site);
        CharSequence l4 = d.active ? state(d, W) : d.last.isEmpty() ? "" : pick(W, 11.5f, "Ultimo rilevamento: " + d.last, "Ultimo: " + d.last, "Ultimo: " + d.last.replaceAll(" · [0-9/]+ [0-9:]+$", ""), d.last.replaceAll(" · [0-9/]+ [0-9:]+$", ""));
        int lines = 1 + (l3.length() > 0 ? 1 : 0) + (l4.length() > 0 ? 1 : 0);
        float bars = msg ? 0 : Math.min(narrow ? 34 : 50, data * 0.36f), cap = Math.min(15.5f, data * 0.58f / (lines * 1.28f));
        float st = Math.min(cap, WidgetKit.fitW(W, title)), s3 = l3.length() == 0 ? 0 : Math.max(9.5f, Math.min(cap, WidgetKit.fitW(W, l3))), s4 = l4.length() == 0 ? 0 : Math.max(9.5f, Math.min(cap, WidgetKit.fitW(W, l4)));
        float rest = data - (st + s3 + s4) * 1.26f;
        WidgetKit.add(rv, WidgetKit.line(c, title, st, WidgetKit.WHITE));

        if (msg) {
            WidgetKit.add(rv, WidgetKit.spacer(c));
            WidgetKit.add(rv, WidgetKit.blockC(c, d.message, Math.min(17, Math.max(10, Math.min(rest / 2.6f, WidgetKit.fitW(W * 1.8f, d.message)))), WidgetKit.SOFT, 2));
            WidgetKit.add(rv, WidgetKit.spacer(c));
        } else {
            CharSequence value = WidgetKit.txt().b(d.value, WidgetKit.WHITE).small(" dBm", WidgetKit.SOFT).get();
            float T = W - bars - 10;
            CharSequence just = WidgetKit.txt().b(d.quality, color(d)).get(), q = narrow ? just : pick(T * 0.5f, 11.5f, WidgetKit.txt().b(d.quality, color(d)).c(nz(d.band, " · "), WidgetKit.SOFT).get(),
                WidgetKit.txt().b(d.quality, color(d)).c(nz(d.band.replaceAll(" .*", ""), " · "), WidgetKit.SOFT).get(), just);
            float vs = Math.min(Math.min(38, WidgetKit.fitW(narrow ? T : T * 0.5f, value)), rest / (narrow ? 2.1f : 1.25f)), qs = Math.min(17, Math.min(WidgetKit.fitW(narrow ? T : T * 0.5f, q), narrow ? vs * 0.62f : vs * 0.8f));
            RemoteViews row = WidgetKit.rowFill(c);
            WidgetKit.addTo(row, WidgetKit.image(c, barsImage(c, d.level, bars), "Segnale " + d.quality));
            WidgetKit.addTo(row, WidgetKit.gap(c));
            if (narrow) {
                RemoteViews col = WidgetKit.col(c);
                col.setInt(R.id.w_box, "setGravity", Gravity.START);
                WidgetKit.addTo(col, WidgetKit.line(c, value, vs, WidgetKit.WHITE));
                WidgetKit.addTo(col, WidgetKit.line(c, q, Math.max(8.5f, qs), WidgetKit.SOFT));
                WidgetKit.addTo(row, col);
            } else {
                WidgetKit.addTo(row, WidgetKit.cell(c, value, vs, WidgetKit.WHITE, Gravity.START | Gravity.CENTER_VERTICAL, 1));
                WidgetKit.addTo(row, WidgetKit.cell(c, q, qs, WidgetKit.SOFT, Gravity.END | Gravity.CENTER_VERTICAL, 1));
            }
            WidgetKit.add(rv, row);
            if (l3.length() > 0) WidgetKit.add(rv, WidgetKit.line(c, l3, s3, WidgetKit.SOFT));
        }
        if (l4.length() > 0) WidgetKit.add(rv, WidgetKit.line(c, l4, s4, WidgetKit.SOFT));
        if (extraRows > 0 && d.series.length > 1) {
            float h = Math.max(24, H - btn - foot - data - 6);
            WidgetKit.add(rv, WidgetKit.gap(c));
            WidgetKit.add(rv, WidgetKit.image(c, chart(c, d.series, W, h), "Andamento del segnale"));
        }

        RemoteViews row = new RemoteViews(c.getPackageName(), R.layout.w_row_btn);
        float bs = Math.min(16, WidgetKit.fitW(W / 2 - 14, "▶ Riprendi"));
        if (!d.active) {
            WidgetKit.addTo(row, button(c, R.layout.w_btn_hfill, narrow ? "▶ Avvia" : "▶ Rileva antenne", R.drawable.widget_btn_green, d.start, narrow ? bs : Math.min(15, WidgetKit.fitW(W / 2 - 14, "▶ Rileva antenne"))));
            WidgetKit.addTo(row, button(c, R.layout.w_btn_hfill, "🔄 Leggi", R.drawable.widget_btn_slate, d.read, bs));
        } else {
            WidgetKit.addTo(row, d.paused ? button(c, R.layout.w_btn_hfill, "▶ Riprendi", R.drawable.widget_btn_green, d.pause, bs) : button(c, R.layout.w_btn_hfill, "⏸ Pausa", R.drawable.widget_btn_amber, d.pause, bs));
            WidgetKit.addTo(row, button(c, R.layout.w_btn_hfill, "⏹ Ferma", R.drawable.widget_btn_red, d.stop, bs));
        }
        WidgetKit.add(rv, row);
        CharSequence stamp = pick(W - 26, 9.5f, d.stamp, d.stamp.replaceAll(" · .*", ""));
        WidgetKit.add(rv, WidgetKit.line(c, stamp, Math.min(11, WidgetKit.fitW(W - 26, stamp)), WidgetKit.MUTED));
    }

    private static RemoteViews button(Context c, int layout, String label, int bg, PendingIntent pi, float sp) {
        RemoteViews b = new RemoteViews(c.getPackageName(), layout);
        b.setTextViewText(R.id.w_t, label);
        b.setTextViewTextSize(R.id.w_t, TypedValue.COMPLEX_UNIT_DIP, Math.max(9, sp));
        b.setInt(R.id.w_t, "setBackgroundResource", bg);
        if (pi != null) b.setOnClickPendingIntent(R.id.w_t, pi);
        return b;
    }

    // ---------------------------------------------------------------- disegni
    /** Cinque tacche; senza segnale tutte spente e una X */
    static Bitmap barsImage(Context c, int level, float sizeDp) {
        float k = WidgetKit.density(c); int n = Math.max(8, Math.round(sizeDp * k));
        Bitmap b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888);
        Canvas g = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        float w = n * 0.15f, gap = (n - 5 * w) / 4;
        for (int i = 0; i < 5; i++) {
            p.setColor(level >= 0 && i <= level ? COLORS[Math.min(4, level)] : 0xFF475569);
            float h = n * (0.28f + 0.18f * i);
            g.drawRoundRect(new RectF(i * (w + gap), n - h, i * (w + gap) + w, n), w * 0.35f, w * 0.35f, p);
        }
        if (level < 0) { p.setColor(0xFFF87171); p.setStrokeWidth(n * 0.08f); p.setStrokeCap(Paint.Cap.ROUND); float a = n * 0.1f, e = n * 0.42f; g.drawLine(a, a, e, e, p); g.drawLine(e, a, a, e, p); }
        return b;
    }

    /** Andamento della potenza nelle ultime letture, con le righe −80, −100 e −120 dBm */
    static Bitmap chart(Context c, float[] v, float wDp, float hDp) {
        float k = WidgetKit.density(c); int w = Math.min(1100, Math.round(wDp * k)), h = Math.min(500, Math.round(hDp * k));
        Bitmap b = Bitmap.createBitmap(Math.max(8, w), Math.max(8, h), Bitmap.Config.ARGB_8888);
        Canvas g = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        float lo = -130, hi = -60, txt = 10 * k, left = 30 * k;
        p.setTextSize(txt);
        for (int y = -80; y >= -120; y -= 20) {
            float py = h * (hi - y) / (hi - lo);
            p.setColor(0x33FFFFFF); p.setStrokeWidth(k * 0.7f); g.drawLine(left, py, w, py, p);
            p.setColor(WidgetKit.MUTED); g.drawText("−" + -y, 0, Math.min(h - 2, py + txt * 0.35f), p);
        }
        Path line = new Path(); boolean on = false; float lx = 0, ly = 0;
        for (int i = 0; i < v.length; i++) {
            if (Float.isNaN(v[i])) { on = false; continue; }
            float x = left + (w - left - 4 * k) * (v.length == 1 ? 1 : i / (float) (v.length - 1)), y = h * (hi - Math.max(lo, Math.min(hi, v[i]))) / (hi - lo);
            if (on) line.lineTo(x, y); else line.moveTo(x, y);
            on = true; lx = x; ly = y;
        }
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(2 * k); p.setStrokeJoin(Paint.Join.ROUND); p.setStrokeCap(Paint.Cap.ROUND); p.setColor(WidgetKit.SKY);
        g.drawPath(line, p);
        if (on) { p.setStyle(Paint.Style.FILL); g.drawCircle(lx, ly, 3.5f * k, p); }
        return b;
    }
}
