package it.skyguardian.app;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.RemoteViews;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.io.FileOutputStream;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "w411dp-h900dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class ShotTest {
    static final String OUT = System.getProperty("shots", "/tmp/shots");

    static LiveCompact.Data trekking(Context ctx, PendingIntent pi) {
        LiveCompact.Data d = new LiveCompact.Data();
        d.spd = WidgetKit.txt().b("0,0", WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get();
        d.al = WidgetKit.txt().b("34 m", WidgetKit.WHITE).small(" ± 3 m", WidgetKit.SOFT).get();
        d.sp1 = "± 1,0 km/h Doppler"; d.sp2 = "±5 m · 22 sat"; d.al2 = "111 ft · 3 metodi";
        d.methods = new CharSequence[] { m("🛰️", "32 m", "± 4 m", 64), m("🧭", "42 m", "± 10 m", 9), m("🗻", "35 m", "± 6 m", 28) };
        d.tokens = new CharSequence[] {
            WidgetKit.txt().c("QNH ", WidgetKit.MUTED).c("✈️ LICJ ", WidgetKit.SOFT).b("1020,0", WidgetKit.TEXT).get(),
            WidgetKit.txt().small("(23 km, 31 min)", WidgetKit.DIM).get(),
            WidgetKit.txt().c("🌐 ", WidgetKit.SOFT).b("1020,4", WidgetKit.TEXT).small(" Open-Meteo", WidgetKit.DIM).get(),
            WidgetKit.txt().c("🛰️ ", WidgetKit.SOFT).b("1018,9", WidgetKit.TEXT).small(" dal GPS", WidgetKit.DIM).get(),
            WidgetKit.txt().c("misurata ", WidgetKit.DIM).c("1015,0 hPa", WidgetKit.SOFT).get() };
        d.vsL = WidgetKit.txt().b("↓ −1.021", WidgetKit.SKY).get(); d.vsColor = WidgetKit.SKY;
        d.vs1 = "m/h · −55,8 ft/min"; d.vs2 = "da quota compl."; d.vs3 = "ultimi 5 min"; d.vs4 = "(finora 14 s)";
        cmds(d, "📈 Tutti", "⏱ 5min", "🥾 Trek", true, pi);
        return d;
    }
    static LiveCompact.Data volo(Context ctx, PendingIntent pi) {
        LiveCompact.Data d = trekking(ctx, pi);
        d.spd = WidgetKit.txt().b("812,4", WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get();
        d.al = WidgetKit.txt().b("10.973 m", WidgetKit.WHITE).small(" ± 6 m", WidgetKit.SOFT).get();
        d.sp2 = "±8 m · 16 sat · 439 kn"; d.al2 = "36.001 ft · 1 metodo";
        d.methods = new CharSequence[] { m("🛰️", "10.973 m", "± 6 m", 100),
            WidgetKit.txt().add("🧭 ").c("baro escluso in volo", WidgetKit.DIM).get(), WidgetKit.txt().add("🗻 ").c("terreno escluso", WidgetKit.DIM).get() };
        d.tokens = new CharSequence[] {
            WidgetKit.txt().c("🛰️ ", WidgetKit.MUTED).b("0,02 g", WidgetKit.AMBER).small(" L+0,00 T+0,00 V+0,02", WidgetKit.DIM).get(),
            WidgetKit.txt().c("📱 ", WidgetKit.MUTED).b("1,01 g", WidgetKit.EMERALD).c(" din ", WidgetKit.MUTED).b("0,05 g", WidgetKit.SKY).get() };
        d.maxExtraLines = 2;
        d.vsL = WidgetKit.txt().b("↑ +2.282", WidgetKit.EMERALD).get(); d.vsColor = WidgetKit.EMERALD;
        d.vs1 = "m/h · +124,8 ft/min"; d.vs2 = "dal GPS"; d.vs3 = "ultimi 10 s"; d.vs4 = "(finora 7 s)";
        cmds(d, "📈 GPS", "⏱ 10s", "✈️ Volo", true, pi);
        return d;
    }
    static LiveCompact.Data spento(Context ctx, PendingIntent pi) {
        LiveCompact.Data d = trekking(ctx, pi);
        d.spd = WidgetKit.txt().b("—", WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get();
        d.al = WidgetKit.txt().b("—", WidgetKit.WHITE).get();
        d.sp1 = "premi ▶"; d.sp1Fit = false; d.sp2 = ""; d.al2 = "";
        d.methods = new CharSequence[] { WidgetKit.txt().add("🛰️ ").c("GPS —", WidgetKit.DIM).get(), WidgetKit.txt().add("🧭 ").c("barometro —", WidgetKit.DIM).get(), WidgetKit.txt().add("🗻 ").c("terreno —", WidgetKit.DIM).get() };
        d.tokens = new CharSequence[] { WidgetKit.txt().c("QNH —", WidgetKit.DIM).get() };
        d.vsL = WidgetKit.txt().b("—", WidgetKit.DIM).get(); d.vsColor = WidgetKit.DIM;
        d.vs1 = "m/h"; d.vs2 = "da quota compl."; d.vs3 = "ultimi 5 min"; d.vs4 = "";
        cmds(d, "📈 Tutti", "⏱ 5min", "🥾 Trek", false, pi);
        return d;
    }
    static CharSequence m(String ic, String h, String s, int w) {
        return WidgetKit.txt().add(ic + " ").b(h, WidgetKit.WHITE).c(" " + s, WidgetKit.SOFT).small(" peso " + w + "%", WidgetKit.DIM).get();
    }
    static void cmds(LiveCompact.Data d, String a, String b, String c, boolean on, PendingIntent pi) {
        d.cmd = new String[] { a, b, c, on ? "⏹ Stop" : "▶ Play" };
        d.bgs = new int[] { R.drawable.widget_btn_slate, R.drawable.widget_btn_slate, R.drawable.widget_btn_slate, on ? R.drawable.widget_btn_red : R.drawable.widget_btn_green };
        d.acts = new PendingIntent[] { pi, pi, pi, pi };
        d.open = pi;
    }

    static View save(Context ctx, RemoteViews rv, String name, int wDp, int hDp) throws Exception {
        float dens = ctx.getResources().getDisplayMetrics().density;
        FrameLayout parent = new FrameLayout(ctx);
        View v = rv.apply(ctx, parent);
        int W = Math.round(wDp * dens), H = Math.round(hDp * dens);
        v.measure(View.MeasureSpec.makeMeasureSpec(W, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(H, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, W, H);
        int pad = Math.round(12 * dens);
        Bitmap bm = Bitmap.createBitmap(W + 2 * pad, H + 2 * pad, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bm);
        c.drawColor(Color.rgb(32, 52, 82));   // sfondo come lo sfondo del telefono
        c.translate(pad, pad);
        v.draw(c);
        new java.io.File(OUT).mkdirs();
        try (FileOutputStream o = new FileOutputStream(OUT + "/" + name + ".png")) { bm.compress(Bitmap.CompressFormat.PNG, 100, o); }
        return v;
    }

    void shot(String name, int wDp, int hDp, LiveCompact.Data d) throws Exception {
        Context ctx = RuntimeEnvironment.getApplication();
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(), PendingIntent.FLAG_IMMUTABLE);
        RemoteViews rv = WidgetKit.root(ctx, 90, null, pi);
        LiveCompact.render(ctx, rv, new WidgetKit.Size(wDp, hDp), d);
        save(ctx, rv, name, wDp, hDp);
        LiveCompact.Plan p = LiveCompact.plan(new WidgetKit.Size(wDp, hDp), d);
        System.out.printf("%s %dx%d: big %.1f/%.1f sub %.1f sub3 %.1f metodi %.1f qnh %.1f (%d righe) pulsanti %.1f/%.0fdp col %.0f/%.0f/%.0f%n",
            name, wDp, hDp, p.big, p.big3, p.sub, p.sub3, p.ms, p.qs, p.extra.size(), p.bs, p.bw, p.w1, p.w2, p.w3);
    }

    // ---------------------------------------------------------------- widget Rete mobile (dati inventati)
    static NetLayout.Data rete(PendingIntent pi, boolean active, boolean paused) {
        NetLayout.Data d = new NetLayout.Data();
        d.level = 2; d.net = "LTE+"; d.operator = "Operatore"; d.value = "−94"; d.quality = "Discreto"; d.site = "Antenna 123456 · cella 2"; d.band = "B3 1800 MHz"; d.more = "4 vicine";
        d.active = active; d.paused = paused; d.time = active ? "1:23:45" : ""; d.counts = "12 antenne · 34 km"; d.last = "12 antenne · 34 km · 01/01 10:20";
        d.stamp = active ? (paused ? "in pausa" : "agg. 10:42:15") + " · 318 letture" : "agg. 10:42 · tocca per aggiornare";
        d.series = new float[80];
        for (int i = 0; i < 80; i++) d.series[i] = i > 40 && i < 46 ? Float.NaN : (float) (-95 - 14 * Math.sin(i / 9.0) + 4 * Math.sin(i * 1.7));
        d.tap = d.open = d.start = d.read = d.pause = d.stop = pi;
        return d;
    }
    static NetLayout.Data messaggio(PendingIntent pi, String m, boolean active) { NetLayout.Data d = rete(pi, active, false); d.message = m; d.level = -1; return d; }
    void net(String name, int wDp, int hDp, NetLayout.Data d, PendingIntent pi) throws Exception {
        Context ctx = RuntimeEnvironment.getApplication();
        RemoteViews rv = WidgetKit.withSettings(ctx, 1, WidgetKit.root(ctx, 90, null, pi));
        NetLayout.render(ctx, rv, new WidgetKit.Size(wDp, hDp), d);
        View v = save(ctx, rv, "rete_" + name + "_" + wDp + "x" + hDp, wDp, hDp);
        check(name + " " + wDp + "x" + hDp, v, v, ctx.getResources().getDisplayMetrics().density);
    }
    /** Testi interi e leggibili, pulsanti comodi, niente fuori dal widget */
    static void check(String name, View root, View v, float dens) {
        if (v.getVisibility() != View.VISIBLE) return;
        if (v instanceof android.widget.TextView && ((android.widget.TextView) v).getText().length() > 0) {
            android.widget.TextView t = (android.widget.TextView) v;
            String s = t.getText().toString();
            int[] at = new int[2]; View p = v; while (p != root) { at[0] += p.getLeft(); at[1] += p.getTop(); p = (View) p.getParent(); }
            boolean cut = t.getLayout() != null && (t.getLayout().getEllipsisCount(t.getLayout().getLineCount() - 1) > 0 || t.getLayout().getHeight() > t.getHeight() - t.getPaddingTop() - t.getPaddingBottom() + 2 || t.getLayout().getLineWidth(0) > t.getWidth() - t.getPaddingLeft() - t.getPaddingRight() + 1);
            boolean outside = at[0] < 0 || at[1] < 0 || at[0] + v.getWidth() > root.getWidth() + 1 || at[1] + v.getHeight() > root.getHeight() + 1;
            boolean button = v.isClickable() && v.getBackground() != null;
            System.out.printf("rete %s: «%s» %.1fdp %s%.0fx%.0f%s%s%n", name, s, t.getTextSize() / dens, button ? "PULSANTE " : "", v.getWidth() / dens, v.getHeight() / dens, cut ? " TAGLIATO" : "", outside ? " FUORI" : "");
        }
        if (v instanceof android.view.ViewGroup) for (int i = 0; i < ((android.view.ViewGroup) v).getChildCount(); i++) check(name, root, ((android.view.ViewGroup) v).getChildAt(i), dens);
    }
    @Test public void rete() throws Exception {
        org.robolectric.shadows.ShadowBuild.setManufacturer("samsung");
        Context ctx = RuntimeEnvironment.getApplication();
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(), PendingIntent.FLAG_IMMUTABLE);
        int[][] sizes = { { 356, 80 }, { 320, 70 }, { 170, 80 }, { 356, 170 }, { 320, 150 }, { 170, 170 }, { 356, 260 }, { 356, 350 }, { 260, 170 } };
        for (int[] s : sizes) {
            net("ferma", s[0], s[1], rete(pi, false, false), pi);
            net("attiva", s[0], s[1], rete(pi, true, false), pi);
            net("pausa", s[0], s[1], rete(pi, true, true), pi);
            net("tocca", s[0], s[1], messaggio(pi, "Tocca per leggere la rete", false), pi);
            net("vuota", s[0], s[1], messaggio(pi, "Nessun segnale", true), pi);
        }
    }

    @Test public void shots() throws Exception {
        org.robolectric.shadows.ShadowBuild.setManufacturer("samsung");
        Context ctx = RuntimeEnvironment.getApplication();
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, new Intent(), PendingIntent.FLAG_IMMUTABLE);
        int[][] sizes = { { 356, 80 }, { 356, 70 }, { 356, 100 }, { 400, 90 }, { 320, 80 } };
        for (int[] s : sizes) {
            shot("trekking_" + s[0] + "x" + s[1], s[0], s[1], trekking(ctx, pi));
            shot("volo_" + s[0] + "x" + s[1], s[0], s[1], volo(ctx, pi));
        }
        shot("spento_356x80", 356, 80, spento(ctx, pi));
    }
}
