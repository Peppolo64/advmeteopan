package it.skyguardian.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Mattoncini comuni dei widget: contenitore, testi, righe, immagini, pulsanti, dimensioni e intent. */
final class WidgetKit {
    static final int WHITE = 0xFFFFFFFF, TEXT = 0xFFE2E8F0, SOFT = 0xFFCBD5E1, MUTED = 0xFF94A3B8, DIM = 0xFF64748B,
        AMBER = 0xFFFBBF24, ORANGE = 0xFFFDBA74, BLUE = 0xFF67E8F9, SKY = 0xFF22D3EE, EMERALD = 0xFF6EE7B7, RED = 0xFFFCA5A5, YELLOW = 0xFFFDE047, INDIGO = 0xFFA5B4FC;

    static final String ACTION_REFRESH = "it.skyguardian.app.widget.REFRESH";
    static final String ACTION_DAILY = "it.skyguardian.app.widget.DAILY";
    static final String ACTION_RETRY = "it.skyguardian.app.widget.RETRY";
    static final String ACTION_PAGE = "it.skyguardian.app.widget.PAGE";
    static final String ACTION_DURATION = "it.skyguardian.app.widget.DURATION";
    static final String EXTRA_VALUE = "value";

    private WidgetKit() { }

    /** Dimensioni attuali del widget in celle (approssimate dalla griglia del launcher) e in dp */
    static final class Size {
        final int cols, rows, wDp, hDp;
        Size(int w, int h) {
            wDp = w; hDp = h;
            cols = w < 135 ? 1 : w < 230 ? 2 : w < 330 ? 3 : 4;
            rows = h < 150 ? 1 : h < 260 ? 2 : h < 370 ? 3 : 4;
        }
    }

    /** Spazio utile dentro i margini del contenitore (dp) */
    static float innerW(Size s) { return s.wDp - 26; }
    static float innerH(Size s) { return s.hDp - 20; }

    /**
     * Dimensione del testo (dp) che fa stare «lines» righe nell'altezza h e «chars» caratteri nella larghezza w,
     * senza andare a capo. Emoji contate come 2 caratteri. Limitata tra min e max.
     */
    static float fit(float h, float lines, float w, float chars, float min, float max) {
        float byH = lines > 0 ? h / (lines * 1.22f) : max;
        float byW = chars > 0 ? w / (chars * CHAR_EM) : max;   // misurato sullo schermo (S24): 0,35–0,39 em per carattere
        return Math.max(min, Math.min(max, Math.min(byH, byW)));
    }

    /** Larghezza media di un carattere (em): misurata su Samsung (0,35–0,39); più ampia per i font più larghi */
    static final float CHAR_EM = charEm();
    private static float charEm() {
        String m = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(java.util.Locale.ROOT);
        if (m.contains("xiaomi") || m.contains("redmi") || m.contains("poco") || m.contains("oppo") || m.contains("realme") || m.contains("oneplus") || m.contains("vivo") || m.contains("huawei") || m.contains("honor")) return 0.44f;
        return 0.41f;
    }

    /** Lunghezza «visiva» di un testo: le emoji e i simboli valgono circa due caratteri */
    static int chars(CharSequence s) {
        int n = 0;
        String t = s.toString();
        for (int i = 0; i < t.length(); ) {
            int cp = t.codePointAt(i);
            n += cp > 0x2000 && cp != 0x2032 && cp != 0x2013 && cp != 0x2192 && cp != 0x2191 && cp != 0x2193 ? 2 : 1;
            if (cp == 0xFE0F) n -= 2;   // selettore di variante: non occupa spazio
            i += Character.charCount(cp);
        }
        return n;
    }
    static int maxChars(CharSequence... l) { int m = 0; for (CharSequence x : l) if (x != null) m = Math.max(m, chars(x)); return m; }

    /**
     * Dimensioni comunicate dal launcher: su Android 12+ l'elenco esatto (di solito verticale e orizzontale),
     * altrimenti larghezza minima × altezza massima (verticale) e larghezza massima × altezza minima (orizzontale).
     * Il primo elemento è quello verticale. Al massimo 4, senza doppioni.
     */
    static java.util.List<Size> sizes(AppWidgetManager m, int id, int defW, int defH) {
        java.util.List<Size> out = new java.util.ArrayList<>();
        Bundle o = m.getAppWidgetOptions(id);
        if (o != null && Build.VERSION.SDK_INT >= 31) {
            java.util.ArrayList<android.util.SizeF> l = o.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (l != null) for (android.util.SizeF f : l) {
                if (f.getWidth() <= 0 || f.getHeight() <= 0) continue;
                add(out, new Size(Math.round(f.getWidth()), Math.round(f.getHeight())));
            }
        }
        if (out.isEmpty() && o != null) {
            int minW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0), maxW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0);
            int minH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0), maxH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
            if (minW > 0 && maxH > 0) add(out, new Size(minW, maxH));
            if (maxW > 0 && minH > 0) add(out, new Size(maxW, minH));
        }
        if (out.isEmpty()) out.add(new Size(defW, defH));
        // prima la verticale (più stretta), come prima scelta quando il layout è uno solo
        java.util.Collections.sort(out, (a, b) -> Integer.compare(a.wDp, b.wDp));
        while (out.size() > 4) out.remove(out.size() - 1);
        return out;
    }
    private static void add(java.util.List<Size> l, Size s) {
        for (Size x : l) if (Math.abs(x.wDp - s.wDp) < 2 && Math.abs(x.hDp - s.hDp) < 2) return;
        l.add(s);
    }

    static Size size(AppWidgetManager m, int id, int defW, int defH) {
        Bundle o = m.getAppWidgetOptions(id);
        int w = o != null ? o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0;    // verticale: larghezza minima,
        int h = o != null ? o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0) : 0;   // altezza massima
        if (w <= 0) w = defW;
        if (h <= 0) h = defH;
        return new Size(w, h);
    }

    // ---------- contenitore
    static RemoteViews root(Context ctx, int alphaPct, PendingIntent onTap, PendingIntent onOpen) {
        RemoteViews rv = new RemoteViews(ctx.getPackageName(), R.layout.widget_root);
        rv.setInt(R.id.w_bg, "setImageAlpha", Math.max(0, Math.min(255, Math.round(alphaPct * 2.55f))));
        rv.removeAllViews(R.id.w_content);
        if (onTap != null) rv.setOnClickPendingIntent(R.id.w_root, onTap);
        if (onOpen != null) rv.setOnClickPendingIntent(R.id.w_open, onOpen);
        else rv.setViewVisibility(R.id.w_open, android.view.View.GONE);
        return rv;
    }

    /**
     * Icona ⚙ per riaprire le impostazioni del widget sui launcher che non offrono «Impostazioni widget»
     * tenendo premuto (es. Xiaomi/HyperOS, Android < 12). Samsung e Pixel/GrapheneOS su Android 12+ lo offrono già.
     */
    static RemoteViews withSettings(Context ctx, int id, RemoteViews rv) {
        if (needsSettingsIcon()) {
            rv.setViewVisibility(R.id.w_cfg, android.view.View.VISIBLE);
            rv.setOnClickPendingIntent(R.id.w_cfg, configure(ctx, id));
        }
        return rv;
    }
    static boolean needsSettingsIcon() {
        String m = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(java.util.Locale.ROOT);
        return Build.VERSION.SDK_INT < 31 || !(m.contains("samsung") || m.contains("google"));
    }
    static PendingIntent configure(Context ctx, int id) {
        Intent i = new Intent(ctx, WidgetConfigActivity.class).setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .setData(Uri.parse("skyguardian-config://" + id))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(ctx, 40000 + id, i, flags());
    }

    static void add(RemoteViews parent, int containerId, RemoteViews child) { parent.addView(containerId, child); }
    static void add(RemoteViews root, RemoteViews child) { root.addView(R.id.w_content, child); }

    // ---------- testi
    private static RemoteViews text(Context ctx, int layout, CharSequence s, float sp, int color, int gravity, int maxLines) {
        RemoteViews t = new RemoteViews(ctx.getPackageName(), layout);
        t.setTextViewText(R.id.w_t, s);
        t.setTextViewTextSize(R.id.w_t, TypedValue.COMPLEX_UNIT_DIP, sp);   // in dp: lo spazio è calcolato in dp
        t.setTextColor(R.id.w_t, color);
        t.setInt(R.id.w_t, "setGravity", gravity);
        t.setInt(R.id.w_t, "setMaxLines", maxLines);
        return t;
    }
    /** Testo a tutta larghezza */
    static RemoteViews line(Context ctx, CharSequence s, float sp, int color) { return text(ctx, R.layout.w_text, s, sp, color, Gravity.START | Gravity.CENTER_VERTICAL, 1); }
    static RemoteViews lineC(Context ctx, CharSequence s, float sp, int color) { return text(ctx, R.layout.w_text, s, sp, color, Gravity.CENTER, 1); }
    static RemoteViews block(Context ctx, CharSequence s, float sp, int color, int maxLines) { return text(ctx, R.layout.w_text, s, sp, color, Gravity.START | Gravity.TOP, maxLines); }
    static RemoteViews blockC(Context ctx, CharSequence s, float sp, int color, int maxLines) { return text(ctx, R.layout.w_text, s, sp, color, Gravity.CENTER, maxLines); }
    /** Testo che divide lo spazio con gli altri della riga */
    static RemoteViews cell(Context ctx, CharSequence s, float sp, int color, int gravity, int maxLines) { return text(ctx, R.layout.w_text_w, s, sp, color, gravity, maxLines); }
    /** Numero grande che si adatta allo spazio rimasto (Android 8+) */
    static RemoteViews big(Context ctx, CharSequence s, float sp, int color) {
        RemoteViews t = new RemoteViews(ctx.getPackageName(), R.layout.w_text_big);
        t.setTextViewText(R.id.w_t, s);
        t.setTextColor(R.id.w_t, color);
        if (Build.VERSION.SDK_INT < 26) t.setTextViewTextSize(R.id.w_t, TypedValue.COMPLEX_UNIT_DIP, sp);
        return t;
    }

    // ---------- contenitori
    static RemoteViews row(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_row); }
    static RemoteViews rowFill(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_row_fill); }
    /** Colonna che divide la riga con le altre (solo dentro una riga orizzontale) */
    static RemoteViews col(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_col_w); }
    /** Gruppo verticale a tutta larghezza (dentro contenitori verticali) */
    static RemoteViews vbox(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_vbox); }
    static RemoteViews colFill(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_col_fill); }
    static RemoteViews spacer(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_spacer); }
    static RemoteViews gap(Context ctx) { return new RemoteViews(ctx.getPackageName(), R.layout.w_gap); }
    static void addTo(RemoteViews box, RemoteViews child) { box.addView(R.id.w_box, child); }
    static RemoteViews rowOf(Context ctx, RemoteViews... children) {
        RemoteViews r = row(ctx);
        for (RemoteViews c : children) addTo(r, c);
        return r;
    }

    static RemoteViews image(Context ctx, Bitmap b, String desc) {
        RemoteViews i = new RemoteViews(ctx.getPackageName(), R.layout.w_img);
        i.setImageViewBitmap(R.id.w_i, b);
        if (desc != null) i.setContentDescription(R.id.w_i, desc);
        return i;
    }
    /** Icona meteo disegnata (vettoriale generato da weathericons.js), giorno o notte, di lato dp */
    static RemoteViews weatherIcon(Context ctx, int code, boolean night, float dp, String desc) {
        int res = WeatherIcons.res(code, night);
        int px = Math.max(8, Math.min(px(ctx, dp), 320));
        Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        if (res != 0) {
            android.graphics.drawable.Drawable d = ctx.getResources().getDrawable(res, null);
            d.setBounds(0, 0, px, px);
            d.draw(new android.graphics.Canvas(b));
        }
        return image(ctx, b, desc);
    }

    static RemoteViews imageFill(Context ctx, Bitmap b) {
        RemoteViews i = new RemoteViews(ctx.getPackageName(), R.layout.w_img_fill);
        i.setImageViewBitmap(R.id.w_i, b);
        return i;
    }

    static RemoteViews button(Context ctx, String label, int bgRes, PendingIntent pi) {
        RemoteViews b = new RemoteViews(ctx.getPackageName(), R.layout.w_btn);
        b.setTextViewText(R.id.w_t, label);
        b.setInt(R.id.w_t, "setBackgroundResource", bgRes);
        if (pi != null) b.setOnClickPendingIntent(R.id.w_t, pi);
        return b;
    }
    static RemoteViews smallButton(Context ctx, String label, int bgRes, PendingIntent pi) {
        RemoteViews b = new RemoteViews(ctx.getPackageName(), R.layout.w_btn_small);
        b.setTextViewText(R.id.w_t, label);
        b.setInt(R.id.w_t, "setBackgroundResource", bgRes);
        if (pi != null) b.setOnClickPendingIntent(R.id.w_t, pi);
        return b;
    }

    // ---------- testo formattato
    static final class Txt {
        final SpannableStringBuilder sb = new SpannableStringBuilder();
        Txt add(CharSequence s) { sb.append(s); return this; }
        Txt c(CharSequence s, int color) { int a = sb.length(); sb.append(s); sb.setSpan(new ForegroundColorSpan(color), a, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); return this; }
        Txt b(CharSequence s) { int a = sb.length(); sb.append(s); sb.setSpan(new StyleSpan(Typeface.BOLD), a, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); return this; }
        Txt b(CharSequence s, int color) { int a = sb.length(); b(s); sb.setSpan(new ForegroundColorSpan(color), a, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); return this; }
        Txt small(CharSequence s, int color) { int a = sb.length(); c(s, color); sb.setSpan(new RelativeSizeSpan(0.8f), a, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE); return this; }
        Txt nl() { sb.append('\n'); return this; }
        CharSequence get() { return sb; }
    }
    static Txt txt() { return new Txt(); }

    // ---------- misura vera del testo (font del sistema, grassetto e dimensioni relative compresi)
    private static final android.graphics.Paint MEASURE = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
    /** Larghezza del testo in em (multipli della dimensione del carattere) */
    static float em(CharSequence s, boolean bold) {
        synchronized (MEASURE) {
            if (!(s instanceof Spanned)) {
                MEASURE.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT); MEASURE.setTextSize(100);
                return MEASURE.measureText(s.toString()) / 100f;
            }
            Spanned sp = (Spanned) s; float w = 0;
            for (int i = 0; i < sp.length(); ) {
                int n = sp.nextSpanTransition(i, sp.length(), Object.class);
                boolean b = bold; float rel = 1;
                for (StyleSpan x : sp.getSpans(i, n, StyleSpan.class)) if ((x.getStyle() & Typeface.BOLD) != 0) b = true;
                for (RelativeSizeSpan x : sp.getSpans(i, n, RelativeSizeSpan.class)) rel *= x.getSizeChange();
                MEASURE.setTypeface(b ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT); MEASURE.setTextSize(100 * rel);
                w += MEASURE.measureText(sp, i, n);
                i = n;
            }
            return w / 100f;
        }
    }
    /** Dimensione (dp) massima perché tutti i testi stiano interi nella larghezza w (con un margine del 6%) */
    static float fitW(float w, CharSequence... lines) {
        float max = 0;
        for (CharSequence l : lines) if (l != null && l.length() > 0) max = Math.max(max, em(l, false));
        return max > 0 ? w * 0.94f / max : 99;
    }

    // ---------- formati
    static String hhmm(long ms) { return ms == SunCalc.NONE ? "--:--" : fmt("HH:mm", ms, null); }
    static String hhmm(long ms, TimeZone tz) { return ms == SunCalc.NONE ? "--:--" : fmt("HH:mm", ms, tz); }
    static String fmt(String pattern, long ms, TimeZone tz) {
        SimpleDateFormat f = new SimpleDateFormat(pattern, Locale.ITALY);
        if (tz != null) f.setTimeZone(tz);
        return f.format(new Date(ms));
    }
    /** «agg. 05:00» oppure «agg. 25/11 05:00» se non è di oggi */
    static String stamp(long ms) {
        if (ms <= 0) return "tocca per aggiornare";
        boolean today = SunCalc.localMidnight(ms, TimeZone.getDefault()) == SunCalc.localMidnight(System.currentTimeMillis(), TimeZone.getDefault());
        return "agg. " + (today ? hhmm(ms) : fmt("dd/MM HH:mm", ms, null));
    }
    static String dur(long ms) {
        long s = Math.max(0, ms / 1000);
        return String.format(Locale.ITALY, "%d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60);
    }
    static String f(double v, int dec) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return "—";
        return String.format(Locale.ITALY, "%." + dec + "f", v);
    }

    // ---------- intent
    private static int flags() { return PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0); }

    /** Broadcast al provider del widget (tocco, pagina, durata…); code distingue i pulsanti dello stesso widget */
    static PendingIntent broadcast(Context ctx, Class<?> provider, String action, int id, int code, int value) {
        Intent i = new Intent(ctx, provider).setAction(action)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra(EXTRA_VALUE, value)
            .setData(Uri.parse("skyguardian-widget://" + id + "/" + action + "/" + code));   // PendingIntent distinti
        return PendingIntent.getBroadcast(ctx, id * 16 + code, i, flags());
    }

    /** Apre l'app sul pannello indicato (id del <details> nella pagina) */
    static PendingIntent openApp(Context ctx, String panel, int id) {
        Intent i = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("skyguardian-panel://" + panel + "/" + id))
            .putExtra(MainActivity.EXTRA_PANEL, panel)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 9000 + id, i, flags());
    }

    /** Finestra lampo (WidgetActionActivity) per le azioni che richiedono il GPS */
    static PendingIntent action(Context ctx, String action, int id, int value) {
        Intent i = new Intent(ctx, WidgetActionActivity.class).setAction(action)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra(EXTRA_VALUE, value)
            .setData(Uri.parse("skyguardian-action://" + action + "/" + id + "/" + value))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        return PendingIntent.getActivity(ctx, 20000 + id * 8 + Math.min(7, value / 10), i, flags());
    }

    /** Tocco su un widget con posizione dinamica: finestra lampo che legge la posizione e poi aggiorna */
    static PendingIntent locate(Context ctx, Class<?> provider, int id) {
        Intent i = new Intent(ctx, WidgetActionActivity.class).setAction(WidgetActionActivity.LOCATE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra(WidgetActionActivity.EXTRA_PROVIDER, provider.getName())
            .setData(Uri.parse("skyguardian-action://locate/" + id))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
        return PendingIntent.getActivity(ctx, 70000 + id, i, flags());
    }

    static PendingIntent trackingService(Context ctx, String action, int code) {
        Intent i = new Intent(ctx, TrackingService.class).setAction(action);
        return PendingIntent.getService(ctx, 30 + code, i, flags());
    }

    static PendingIntent cellService(Context ctx, String action, int code) {
        return PendingIntent.getService(ctx, code, new Intent(ctx, CellService.class).setAction(action), flags());
    }

    static float density(Context ctx) { return ctx.getResources().getDisplayMetrics().density; }
    static int px(Context ctx, float dp) { return Math.round(dp * density(ctx)); }
}
