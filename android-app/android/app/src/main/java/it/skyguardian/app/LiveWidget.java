package it.skyguardian.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.util.Locale;

/**
 * Widget Tempo reale: la parte in tempo reale del pannello GPS Tracking (velocità, altitudine con GPS,
 * barometro e terreno, velocità verticale) con ▶/⏹. Misura e ridisegno sempre a 1 Hz (LiveService).
 * Scelte proprie di ogni widget, con chip toccabili: fonte (complessiva → barometro → GPS), intervallo
 * (5 s … 5 min), preset (Trekking ↔ Volo: il volo è attivo solo con Volo). Unità metriche, piedi in piccolo.
 * Stringendo il widget si perde prima il dettaglio (pressione/QNH, righe dei metodi), poi la velocità
 * verticale; per ultime restano velocità e altitudine.
 */
public class LiveWidget extends BaseWidget {
    static final String ACTION_STOP = "it.skyguardian.app.widget.LIVE_STOP";
    static final String ACTION_CYCLE = "it.skyguardian.app.widget.LIVE_CYCLE";
    static final long[] WINDOWS = { 5000, 10000, 30000, 60000, 300000 };
    static final String[] WIN_LABEL = { "5 s", "10 s", "30 s", "1 min", "5 min" };
    static final String[] SRC = { "combined", "baro", "gps" };
    private static final double M_TO_FT = 3.280839895, FT_MIN_PER_MS = 196.850394;

    @Override String panel() { return "sectionTracking"; }
    @Override boolean scheduled() { return false; }
    @Override int defaultW() { return 360; }
    @Override int defaultH() { return 420; }

    static String src(WidgetPrefs p) { return p.str("lsrc", "combined"); }
    static long win(WidgetPrefs p) { return p.lng("lwin", 300000); }
    static boolean flight(WidgetPrefs p) { return "plane".equals(p.str("lpreset", "trekking")); }

    /** Preset: Trekking (complessiva, 5 min, volo spento) o Volo (GPS, 10 s, volo sempre) */
    static void applyPreset(WidgetPrefs p, String preset) {
        p.putStr("lpreset", preset);
        if ("plane".equals(preset)) { p.putStr("lsrc", "gps"); p.putLng("lwin", 10000); }
        else { p.putStr("lsrc", "combined"); p.putLng("lwin", 300000); }
    }

    static void updateAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, LiveWidget.class));
        if (ids == null) return;
        LiveWidget w = new LiveWidget();
        for (int id : ids) w.draw(ctx, id);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
        if (ACTION_STOP.equals(a)) { LiveService.requestStop(); return; }
        if (ACTION_CYCLE.equals(a)) {
            WidgetPrefs p = new WidgetPrefs(ctx, id);
            int what = intent.getIntExtra(WidgetKit.EXTRA_VALUE, 0);
            if (what == 0) { int i = indexOf(SRC, src(p)); p.putStr("lsrc", SRC[(i + 1) % SRC.length]); }
            else if (what == 1) { int i = 0; for (int k = 0; k < WINDOWS.length; k++) if (WINDOWS[k] == win(p)) i = k; p.putLng("lwin", WINDOWS[(i + 1) % WINDOWS.length]); }
            else applyPreset(p, flight(p) ? "trekking" : "plane");
            draw(ctx.getApplicationContext(), id);
            return;
        }
        super.onReceive(ctx, intent);
    }
    private static int indexOf(String[] a, String v) { for (int i = 0; i < a.length; i++) if (a[i].equals(v)) return i; return 0; }

    @Override
    void refresh(Context ctx, int id, WidgetPrefs p, boolean scheduledRun) { draw(ctx, id); }

    // ---------- formati (metrico, piedi in piccolo)
    private static String num(double v) { return String.format(Locale.ITALY, "%,d", Math.round(v)); }
    private static String alt(double m) { return AltitudeCalc.fin(m) ? num(m) + " m" : "—"; }
    private static String ft(double m) { return AltitudeCalc.fin(m) ? num(m * M_TO_FT) + " ft" : ""; }
    private static String pm(double s) { return "± " + AltitudeCalc.roundSigma(s) + " m"; }
    private static String sign(long v) { return v > 0 ? "+" + String.format(Locale.ITALY, "%,d", v) : v < 0 ? "−" + String.format(Locale.ITALY, "%,d", -v) : "0"; }
    private static String srcName(String s) { return "baro".equals(s) ? "barometro" : "gps".equals(s) ? "GPS" : "quota complessiva"; }
    private static String fromSrc(String s) { return "baro".equals(s) ? "dal barometro" : "gps".equals(s) ? "dal GPS" : "dalla quota complessiva"; }
    private static String winLabel(long w) { for (int i = 0; i < WINDOWS.length; i++) if (WINDOWS[i] == w) return WIN_LABEL[i]; return (w / 1000) + " s"; }

    @Override
    RemoteViews render(Context ctx, int id, WidgetPrefs p, WidgetKit.Size s) {
        boolean on = LiveService.running();
        PendingIntent play = WidgetKit.action(ctx, WidgetActionActivity.LIVE_START, id, 0);
        PendingIntent stop = WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_STOP, id, 6, 0);
        RemoteViews rv = WidgetKit.withSettings(ctx, id, WidgetKit.root(ctx, p.alpha(), null, WidgetKit.openApp(ctx, panel(), id)));
        float W = WidgetKit.innerW(s), H = WidgetKit.innerH(s);
        LiveService.View v = on ? LiveService.view(ctx, src(p), win(p), flight(p)) : null;
        LiveService.State st = LiveService.state;
        LiveCalc.Result r = v != null ? v.r : null;
        boolean fresh = st != null && System.currentTimeMillis() - st.lastFix < 5000;
        // velocità secondo la fonte scelta nell'app (Doppler, posizione, automatica)
        String sSrc = WidgetPrefs.speedSource(ctx);
        double[] shown = fresh ? LiveService.shownSpeed(st, sSrc) : new double[] { Double.NaN, Double.NaN };
        double speed = shown[0];
        String speedTxt = AltitudeCalc.fin(speed) ? String.format(Locale.ITALY, "%.1f", speed * 3.6) : "—";
        String speedSub = !on ? "premi ▶ per misurare" : !fresh ? waiting(st != null ? st.diag : null, ctx)
            : "± " + String.format(Locale.ITALY, "%.1f", shown[1] * 3.6) + " km/h" + ("position".equals(sSrc) || ("auto".equals(sSrc) && !AltitudeCalc.fin(st.speed)) ? " · posizione" : " · Doppler")
              + (v != null && v.flight && AltitudeCalc.fin(speed) ? " · " + Math.round(speed * 1.943844) + " kn" : "");
        double h = r != null && r.fin != null ? r.fin.h : Double.NaN;
        double sg = r != null && r.fin != null ? r.fin.sigma : Double.NaN;
        double vs = v != null ? v.vs : Double.NaN;
        String vsMain = AltitudeCalc.fin(vs) ? sign(Math.round(vs * 3600)) : "—";
        String vsFt = AltitudeCalc.fin(vs) ? "(" + (vs >= 0 ? "+" : "−") + String.format(Locale.ITALY, "%.1f", Math.abs(vs * FT_MIN_PER_MS)) + " ft/min)" : "";
        int vsColor = !AltitudeCalc.fin(vs) ? WidgetKit.DIM : vs * 3600 > 10 ? WidgetKit.EMERALD : vs * 3600 < -10 ? WidgetKit.SKY : WidgetKit.WHITE;
        String arrow = !AltitudeCalc.fin(vs) ? "" : Math.abs(vs * 3600) < 10 ? "→ " : vs > 0 ? "↑ " : "↓ ";
        RemoteViews btn = on ? WidgetKit.button(ctx, "⏹ Stop", R.drawable.widget_btn_red, stop) : WidgetKit.button(ctx, "▶ Play", R.drawable.widget_btn_green, play);

        // ---------- 4x1: tutto il 4x2 in tre colonne (velocità e altitudine | metodi e QNH | velocità verticale) più una
        // colonna stretta di comandi. Ogni testo è misurato col font del telefono e rimpicciolito quanto serve per stare intero.
        if (s.rows == 1 && s.cols >= 4) {
            boolean fl = flight(p);
            float dens = ctx.getResources().getDisplayMetrics().density;
            rv.setViewPadding(R.id.w_content, Math.round(10 * dens), Math.round(6 * dens), Math.round(24 * dens), Math.round(6 * dens));   // a destra resta l'icona «apri»
            final float GAP = 6, H1 = s.hDp - 12;
            // colonna 4: comandi impilati (fonte, intervallo, preset, ▶/⏹)
            String[] cmd = { "baro".equals(src(p)) ? "Baro" : "gps".equals(src(p)) ? "GPS" : "Compl.", winLabel(win(p)), fl ? "✈️ Volo" : "🥾 Trek", on ? "⏹" : "▶" };
            float bs = Math.max(7, Math.min(11, ((H1 - 3 * 4) / 4 - 4) / 1.17f));
            float bw = 0; for (String c : cmd) bw = Math.max(bw, WidgetKit.em(c, true));
            float stripW = bw * bs + 10;
            float rest = s.wDp - 34 - 3 * GAP - stripW, wsum = 1f + 1.55f + 0.95f;
            float w1 = rest / wsum, w2 = rest * 1.55f / wsum, w3 = rest * 0.95f / wsum;

            // colonna 1: velocità e altitudine (stessa dimensione), tre righe piccole
            CharSequence spd = WidgetKit.txt().b(speedTxt, WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get();
            CharSequence al = WidgetKit.txt().b(alt(h), WidgetKit.WHITE).small(AltitudeCalc.fin(sg) ? " " + pm(sg) : "", WidgetKit.SOFT).get();
            String sp1 = !on ? "premi ▶" : !fresh ? waiting(st != null ? st.diag : null, ctx)
                : "± " + String.format(Locale.ITALY, "%.1f", shown[1] * 3.6) + " km/h " + ("position".equals(sSrc) || ("auto".equals(sSrc) && !AltitudeCalc.fin(st.speed)) ? "posizione" : "Doppler");
            String sp2 = fresh ? (AltitudeCalc.fin(st.hAcc) ? "±" + Math.round(st.hAcc) + " m" : "") + (st.sats >= 0 ? " · " + st.sats + " sat" : "")
                + (v != null && v.flight && AltitudeCalc.fin(speed) ? " · " + Math.round(speed * 1.943844) + " kn" : "") : "";
            String al2 = ft(h) + (r != null && r.fin != null ? " · " + r.fin.n + (r.fin.n == 1 ? " metodo" : " metodi") : "");
            float big = Math.max(8, Math.min(Math.min(22, WidgetKit.fitW(w1, spd, al)), H1 / (1.22f * 3.5f)));
            float sub = Math.max(6, Math.min(Math.min(WidgetKit.fitW(w1, fresh ? sp1 : "", sp2, al2), big * 0.62f), (H1 / 1.22f - 2 * big) / 3));
            RemoteViews top = WidgetKit.rowFill(ctx);
            RemoteViews c1 = WidgetKit.col(ctx);
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, spd, big, WidgetKit.WHITE));
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, sp1, sub, WidgetKit.MUTED));
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, sp2, sub, WidgetKit.MUTED));
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, al, big, WidgetKit.WHITE));
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, al2, sub, WidgetKit.MUTED));

            // colonna 2: GPS / barometro / terreno con i pesi, poi QNH su due righe (in Volo: accelerazione)
            boolean showW = r != null && r.fin != null;
            String bDet = v != null && v.flight ? "baro escluso in volo"
                : (r != null && r.pres != null ? "QNH in arrivo…" : st != null && !st.barometer ? "barometro assente" : on ? "baro in attesa…" : "barometro —");
            CharSequence m1 = methodText("🛰️", r != null ? r.gps : null, r != null ? r.w("gps") : 0, showW, on ? "GPS in attesa" : "GPS —");
            CharSequence m2 = methodText("🧭", v != null && v.flight ? null : r != null ? r.baro : null, r != null ? r.w("baro") : 0, showW, bDet);
            CharSequence m3 = methodText("🗻", v != null && v.flight ? null : r != null ? r.dem : null, r != null ? r.w("dem") : 0, showW, v != null && v.flight ? "terreno escluso" : on ? "terreno in arrivo…" : "terreno —");
            CharSequence[] extra;
            if (fl) extra = accelCompact(st);
            else {
                WidgetKit.Txt q1 = WidgetKit.txt().c("QNH ", WidgetKit.MUTED), q2 = WidgetKit.txt();
                boolean any1 = false, any2 = false;
                if (r != null && !r.flight) for (AltitudeCalc.Baro bb : r.baroList) {
                    if (bb.src.label.startsWith("METAR")) {   // «METAR LICJ · 23 km, 16 min fa» → ✈️ LICJ 1020,1 (23 km, 16 min)
                        String[] parts = bb.src.label.replace("METAR ", "").split(" · ", 2);
                        q1.c(any1 ? " · " : "", WidgetKit.DIM).c("✈️ " + parts[0] + " ", WidgetKit.SOFT).b(String.format(Locale.ITALY, "%.1f", bb.src.qnh), WidgetKit.TEXT)
                          .small(parts.length > 1 ? " (" + parts[1].replace(" fa", "") + ")" : "", WidgetKit.DIM);
                        any1 = true;
                    } else {
                        q2.c(any2 ? " · " : "", WidgetKit.DIM).c("🌐 ", WidgetKit.SOFT).b(String.format(Locale.ITALY, "%.1f", bb.src.qnh), WidgetKit.TEXT).small(" Open-Meteo", WidgetKit.DIM);
                        any2 = true;
                    }
                }
                if (r != null && AltitudeCalc.fin(r.qnhGps)) { q2.c(any2 ? " · " : "", WidgetKit.DIM).c("🛰️ ", WidgetKit.SOFT).b(String.format(Locale.ITALY, "%.1f", r.qnhGps), WidgetKit.TEXT).small(" GPS", WidgetKit.DIM); any2 = true; }
                if (r != null && r.pres != null) { q2.c(any2 ? " · " : "", WidgetKit.DIM).small(String.format(Locale.ITALY, "mis. %.1f hPa", r.pres.p), WidgetKit.DIM); any2 = true; }
                if (!any1) q1.c(r != null && r.flight ? "non usato in volo" : on ? "METAR in arrivo…" : "—", WidgetKit.DIM);
                extra = new CharSequence[] { q1.get(), any2 ? q2.get() : "" };
            }
            float ms = Math.max(6, Math.min(Math.min(12, WidgetKit.fitW(w2, m1, m2, m3)), H1 / (1.22f * 5)));
            float qs = Math.max(6, Math.min(ms, WidgetKit.fitW(w2, extra)));
            RemoteViews c2 = new RemoteViews(ctx.getPackageName(), R.layout.w_col_w155);
            c2.setInt(R.id.w_box, "setGravity", Gravity.START | Gravity.CENTER_VERTICAL);
            for (CharSequence m : new CharSequence[] { m1, m2, m3 }) WidgetKit.addTo(c2, WidgetKit.line(ctx, m, ms, WidgetKit.TEXT));
            for (CharSequence l : extra) if (l.length() > 0) WidgetKit.addTo(c2, WidgetKit.line(ctx, l, qs, WidgetKit.TEXT));

            // colonna 3: velocità verticale
            CharSequence vsL = WidgetKit.txt().b(arrow + vsMain, vsColor).small(" m/h", WidgetKit.SOFT).get();
            String vs1 = vsFt.replace("(", "").replace(")", "");
            String vsSrc = v != null ? v.vsSrc : src(p);
            String vs2 = "baro".equals(vsSrc) ? "dal barometro" : "gps".equals(vsSrc) ? "dal GPS" : "da quota compl.";
            String part = v != null && AltitudeCalc.fin(vs) && v.span < win(p) * 0.9 ? " (finora " + (v.span < 60000 ? v.span / 1000 + " s" : v.span / 60000 + " min") + ")" : "";
            String vs3 = "ultimi " + winLabel(win(p)) + part;
            float big3 = Math.max(8, Math.min(Math.min(22, WidgetKit.fitW(w3, vsL)), H1 / (1.22f * 2.6f)));
            float sub3 = Math.max(6, Math.min(Math.min(WidgetKit.fitW(w3, vs1, vs2, vs3), big3 * 0.66f), (H1 / 1.22f - big3) / 3));
            RemoteViews c3 = new RemoteViews(ctx.getPackageName(), R.layout.w_col_w095);
            WidgetKit.addTo(c3, WidgetKit.lineC(ctx, vsL, big3, vsColor));
            WidgetKit.addTo(c3, WidgetKit.lineC(ctx, vs1, sub3, WidgetKit.MUTED));
            WidgetKit.addTo(c3, WidgetKit.lineC(ctx, vs2, sub3, WidgetKit.DIM));
            WidgetKit.addTo(c3, WidgetKit.lineC(ctx, vs3, sub3, WidgetKit.DIM));

            RemoteViews c4 = new RemoteViews(ctx.getPackageName(), R.layout.w_col_wrap);
            int[] bgs = { R.drawable.widget_btn_slate, R.drawable.widget_btn_slate, R.drawable.widget_btn_slate, on ? R.drawable.widget_btn_red : R.drawable.widget_btn_green };
            PendingIntent[] acts = { WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 7, 0), WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 8, 1),
                WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 9, 2), on ? stop : play };
            for (int k = 0; k < 4; k++) {
                if (k > 0) WidgetKit.addTo(c4, WidgetKit.gap(ctx));
                RemoteViews b = new RemoteViews(ctx.getPackageName(), R.layout.w_chip_stack);
                b.setTextViewText(R.id.w_t, cmd[k]);
                b.setInt(R.id.w_t, "setBackgroundResource", bgs[k]);
                b.setTextViewTextSize(R.id.w_t, android.util.TypedValue.COMPLEX_UNIT_DIP, bs);
                b.setOnClickPendingIntent(R.id.w_t, acts[k]);
                WidgetKit.addTo(c4, b);
            }
            WidgetKit.addTo(top, c1);
            WidgetKit.addTo(top, WidgetKit.gap(ctx));
            WidgetKit.addTo(top, c2);
            WidgetKit.addTo(top, WidgetKit.gap(ctx));
            WidgetKit.addTo(top, c3);
            WidgetKit.addTo(top, WidgetKit.gap(ctx));
            WidgetKit.addTo(top, c4);
            WidgetKit.add(rv, top);
            return rv;
        }

        // ---------- 1x1 e 2x1/3x1 (una riga): velocità e altitudine, ▶/⏹
        if (s.rows == 1 || (s.cols == 1)) {
            if (s.cols == 1) {
                rv.setInt(R.id.w_content, "setGravity", Gravity.CENTER_HORIZONTAL);
                float sp = WidgetKit.fit(H - 30, 4, W, 9, 7, 16);
                WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(speedTxt, WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get(), sp * 1.2f, WidgetKit.WHITE));
                WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(alt(h), WidgetKit.WHITE).get(), sp * 1.2f, WidgetKit.WHITE));
                WidgetKit.add(rv, WidgetKit.lineC(ctx, ft(h), sp * 0.75f, WidgetKit.MUTED));
                WidgetKit.add(rv, WidgetKit.spacer(ctx));
                WidgetKit.add(rv, WidgetKit.rowOf(ctx, WidgetKit.smallButton(ctx, on ? "⏹" : "▶", on ? R.drawable.widget_btn_red : R.drawable.widget_btn_green, on ? stop : play)));
                return rv;
            }
            float colW = (W - 50) / 2;
            float sp = WidgetKit.fit(H, 3.2f, colW, 10, 8, 18);
            RemoteViews line = WidgetKit.rowFill(ctx);
            RemoteViews c1 = WidgetKit.col(ctx), c2 = WidgetKit.col(ctx);
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, "velocità", sp * 0.6f, WidgetKit.MUTED));
            WidgetKit.addTo(c1, WidgetKit.lineC(ctx, WidgetKit.txt().b(speedTxt, WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get(), sp * 1.3f, WidgetKit.WHITE));
            WidgetKit.addTo(c2, WidgetKit.lineC(ctx, "altitudine", sp * 0.6f, WidgetKit.MUTED));
            WidgetKit.addTo(c2, WidgetKit.lineC(ctx, WidgetKit.txt().b(alt(h), WidgetKit.WHITE).get(), sp * 1.3f, WidgetKit.WHITE));
            WidgetKit.addTo(c2, WidgetKit.lineC(ctx, AltitudeCalc.fin(sg) ? pm(sg) + " · " + ft(h) : ft(h), sp * 0.6f, WidgetKit.MUTED));
            WidgetKit.addTo(line, c1);
            WidgetKit.addTo(line, c2);
            WidgetKit.addTo(line, WidgetKit.smallButton(ctx, on ? "⏹" : "▶", on ? R.drawable.widget_btn_red : R.drawable.widget_btn_green, on ? stop : play));
            WidgetKit.add(rv, line);
            return rv;
        }

        // ---------- 4x2 e 4x3: due colonne (velocità e altitudine | metodi e QNH), poi velocità verticale e comandi
        if (s.cols >= 4) {
            boolean tall = s.rows >= 4;   // 4x4, 4x5: testo più grande e riquadro QNH completo
            boolean accRows = flight(p);   // preset Volo: due righe di accelerazione
            float topH = tall ? H * 0.5f : H - 34 - 6 - (accRows ? 26 : 0);
            float colW = (W - 10) / 2;
            float sp = WidgetKit.fit(topH, 2.2f * 2 + 1.6f * 2 + 2.2f, colW, 30, 7.5f, tall ? 15 : 13);
            float big = Math.min(sp * 2.3f, colW / (7 * (WidgetKit.CHAR_EM + 0.03f)));
            RemoteViews top = WidgetKit.row(ctx);
            RemoteViews left = WidgetKit.col(ctx);
            if (v != null && v.flight) WidgetKit.addTo(left, WidgetKit.lineC(ctx, "✈️ In volo", sp * 0.8f, WidgetKit.SKY));
            WidgetKit.addTo(left, WidgetKit.lineC(ctx, WidgetKit.txt().b(speedTxt, WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get(), big, WidgetKit.WHITE));
            WidgetKit.addTo(left, WidgetKit.lineC(ctx, speedSub + (fresh && AltitudeCalc.fin(st.hAcc) ? " · ±" + Math.round(st.hAcc) + " m" + (st.sats >= 0 ? " · " + st.sats + " sat" : "") : ""), sp * 0.75f, WidgetKit.MUTED));
            WidgetKit.addTo(left, WidgetKit.lineC(ctx, WidgetKit.txt().b(alt(h), WidgetKit.WHITE).small(AltitudeCalc.fin(sg) ? "  " + pm(sg) : "", WidgetKit.SOFT).get(), big * 0.9f, WidgetKit.WHITE));
            WidgetKit.addTo(left, WidgetKit.lineC(ctx, ft(h) + (r != null && r.fin != null ? " · " + r.fin.n + (r.fin.n == 1 ? " metodo" : " metodi") + (r.fin.n > 1 ? ", accordo " + r.fin.agreement : "") : ""), sp * 0.75f, WidgetKit.MUTED));
            WidgetKit.addTo(top, left);
            WidgetKit.addTo(top, WidgetKit.gap(ctx));
            RemoteViews right = WidgetKit.col(ctx);
            right.setInt(R.id.w_box, "setGravity", Gravity.START | Gravity.CENTER_VERTICAL);
            WidgetKit.addTo(right, methodLine(ctx, "🛰️ GPS", r != null ? r.gps : null, r != null ? r.w("gps") : 0, r != null && r.fin != null, on ? "in attesa del fix" : "—", sp));
            String bDet = v != null && v.flight ? (r != null && AltitudeCalc.fin(r.cabin) ? "escluso: cabina (" + alt(r.cabin) + ")" : "escluso in volo")
                : (r != null && r.pres != null ? "QNH in arrivo…" : st != null && !st.barometer ? "sensore assente" : on ? "in attesa…" : "—");
            WidgetKit.addTo(right, methodLine(ctx, "🧭 Baro", v != null && v.flight ? null : r != null ? r.baro : null, r != null ? r.w("baro") : 0, r != null && r.fin != null, bDet, sp));
            WidgetKit.addTo(right, methodLine(ctx, "🗻 Terreno", v != null && v.flight ? null : r != null ? r.dem : null, r != null ? r.w("dem") : 0, r != null && r.fin != null, v != null && v.flight ? "escluso in volo" : on ? "in arrivo…" : "—", sp));
            if (r != null) {
                StringBuilder q = new StringBuilder(r.pres != null ? String.format(Locale.ITALY, "%.2f hPa", r.pres.p) : "");
                if (!r.flight) for (AltitudeCalc.Baro b : r.baroList) q.append(" · ").append(b.src.label.replace("METAR ", "")).append(" ").append(String.format(Locale.ITALY, "%.1f", b.src.qnh));
                if (AltitudeCalc.fin(r.qnhGps)) q.append(" · GPS ").append(String.format(Locale.ITALY, "%.1f", r.qnhGps));
                if (q.length() > 0 && !tall) WidgetKit.addTo(right, WidgetKit.block(ctx, "QNH: " + q.toString().replaceAll(" · [0-9]+ km, [0-9]+ min fa", ""), sp * 0.72f, WidgetKit.DIM, 2));
            }
            WidgetKit.addTo(top, right);
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, top);
            if (tall && r != null) {   // QNH: come è stato calcolato, fonte per fonte
                RemoteViews qb = WidgetKit.vbox(ctx);
                qb.setInt(R.id.w_box, "setGravity", Gravity.START);
                float qs = sp * 0.85f;
                WidgetKit.addTo(qb, WidgetKit.line(ctx, WidgetKit.txt().b("QNH", WidgetKit.SOFT).c(r.pres != null ? String.format(Locale.ITALY, " · pressione misurata %.2f hPa", r.pres.p) : " · barometro assente", WidgetKit.MUTED).get(), qs, WidgetKit.SOFT));
                if (r.flight) WidgetKit.addTo(qb, WidgetKit.line(ctx, "in volo: QNH non usato (la cabina è pressurizzata)", qs, WidgetKit.DIM));
                else {
                    for (AltitudeCalc.Baro b : r.baroList) {
                        String name = b.src.label.startsWith("METAR") ? "✈️ " + b.src.label : "🌐 Modello Open-Meteo";
                        WidgetKit.addTo(qb, WidgetKit.line(ctx, WidgetKit.txt().add(name + "  ").b(String.format(Locale.ITALY, "%.1f", b.src.qnh), WidgetKit.WHITE)
                            .c(String.format(Locale.ITALY, " ±%.1f hPa", b.src.sigma), WidgetKit.SOFT).small("  → " + alt(b.h) + (b.corrected ? " (corr. temperatura)" : ""), WidgetKit.MUTED).get(), qs, WidgetKit.TEXT));
                    }
                    if (r.baroList.isEmpty()) WidgetKit.addTo(qb, WidgetKit.line(ctx, on ? "METAR e modello in arrivo (serve la rete)…" : "—", qs, WidgetKit.DIM));
                    if (AltitudeCalc.fin(r.qnhGps)) WidgetKit.addTo(qb, WidgetKit.line(ctx, WidgetKit.txt().add("🛰️ Dal GPS  ").b(String.format(Locale.ITALY, "%.1f", r.qnhGps), WidgetKit.WHITE)
                        .c(String.format(Locale.ITALY, " ±%.1f hPa", r.qnhGpsSigma), WidgetKit.SOFT).small("  (controllo: non entra nella media)", WidgetKit.MUTED).get(), qs, WidgetKit.TEXT));
                }
                WidgetKit.add(rv, WidgetKit.spacer(ctx));
                WidgetKit.add(rv, qb);
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            String part = v != null && AltitudeCalc.fin(vs) && v.span < win(p) * 0.9 ? " (finora " + (v.span < 60000 ? v.span / 1000 + " s" : v.span / 60000 + " min") + ")" : "";
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(arrow + vsMain, vsColor).c(" m/h ", WidgetKit.SOFT).small(vsFt + "  " + fromSrc(v != null ? v.vsSrc : src(p)) + ", " + winLabel(win(p)) + part, WidgetKit.MUTED).get(), Math.min(big * 0.75f, W / (48 * WidgetKit.CHAR_EM)), vsColor));
            if (accRows) {   // accelerazione: GPS (3 componenti + totale) e accelerometro (carico e dinamica)
                float as = Math.max(7, Math.min(tall ? sp : sp * 0.85f, W / (62 * WidgetKit.CHAR_EM)));
                for (CharSequence l : accelLines(st)) WidgetKit.add(rv, WidgetKit.lineC(ctx, l, as, WidgetKit.TEXT));
            }
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            RemoteViews c = WidgetKit.row(ctx);   // chip e ▶/⏹ sulla stessa riga
            WidgetKit.addTo(c, chip(ctx, "📈 " + ("combined".equals(src(p)) ? "complessiva" : srcName(src(p))), WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 7, 0), sp));
            WidgetKit.addTo(c, chip(ctx, "⏱ " + winLabel(win(p)), WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 8, 1), sp));
            WidgetKit.addTo(c, chip(ctx, flight(p) ? "✈️ Volo" : "🥾 Trekking", WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 9, 2), sp));
            WidgetKit.addTo(c, btn);
            WidgetKit.add(rv, c);
            return rv;
        }

        // ---------- da 2 righe in su
        boolean vsShown = s.cols >= 3 || s.rows >= 3;             // nel 2x2 restano velocità e altitudine
        boolean methods = s.rows >= 3 && s.cols >= 3;             // righe GPS / barometro / terreno
        boolean qnh = s.rows >= 4 && s.cols >= 3;                 // pressione e QNH
        boolean chips = s.cols >= 3;
        float lines = 2.6f + 2.6f + (vsShown ? 2.4f : 0) + (methods ? 3.2f : 0) + (qnh ? 1.4f : 0) + (chips ? 1.6f : 0) + 0.6f;
        float sp = WidgetKit.fit(H - 34, lines, W, 34, 7.5f, 13);
        float big = Math.min(sp * 2.6f, W / (6 * (WidgetKit.CHAR_EM + 0.03f)));

        if (v != null && v.flight) WidgetKit.add(rv, WidgetKit.lineC(ctx, "✈️ In volo (preset Volo): barometro e terreno esclusi", sp * 0.8f, WidgetKit.SKY));
        // velocità
        WidgetKit.add(rv, WidgetKit.lineC(ctx, "VELOCITÀ GPS", sp * 0.75f, WidgetKit.MUTED));
        WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(speedTxt, WidgetKit.WHITE).small(" km/h", WidgetKit.SOFT).get(), big, WidgetKit.WHITE));
        WidgetKit.add(rv, WidgetKit.lineC(ctx, speedSub + (fresh && s.rows >= 3 && AltitudeCalc.fin(st.hAcc) ? " · ±" + Math.round(st.hAcc) + " m" + (st.sats >= 0 ? " · " + st.sats + " sat" : "") : ""), sp * 0.8f, WidgetKit.MUTED));
        // altitudine
        WidgetKit.add(rv, WidgetKit.lineC(ctx, "ALTITUDINE", sp * 0.75f, WidgetKit.MUTED));
        WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(alt(h), WidgetKit.WHITE).small(AltitudeCalc.fin(sg) ? "  " + pm(sg) : "", WidgetKit.SOFT).get(), big * 0.85f, WidgetKit.WHITE));
        String altSub = ft(h) + (r != null && r.fin != null ? " · " + r.fin.n + (r.fin.n == 1 ? " metodo" : " metodi") + (r.fin.n > 1 ? ", accordo " + r.fin.agreement : "") : "");
        WidgetKit.add(rv, WidgetKit.lineC(ctx, altSub, sp * 0.8f, WidgetKit.MUTED));
        if (methods) {
            RemoteViews m = WidgetKit.vbox(ctx);
            m.setInt(R.id.w_box, "setGravity", Gravity.START);
            WidgetKit.addTo(m, methodLine(ctx, "🛰️ GPS", r != null ? r.gps : null, r != null ? r.w("gps") : 0, r != null && r.fin != null, on ? "in attesa del fix" : "—", sp));
            String bDet = v != null && v.flight ? (r != null && AltitudeCalc.fin(r.cabin) ? "escluso: cabina (" + alt(r.cabin) + ")" : "escluso in volo")
                : (r != null && r.pres != null ? "QNH in arrivo…" : st != null && !st.barometer ? "sensore assente" : on ? "in attesa…" : "—");
            WidgetKit.addTo(m, methodLine(ctx, "🧭 Barometro", v != null && v.flight ? null : r != null ? r.baro : null, r != null ? r.w("baro") : 0, r != null && r.fin != null, bDet, sp));
            String dDet = v != null && v.flight ? "escluso in volo" : on ? "in arrivo…" : "—";
            WidgetKit.addTo(m, methodLine(ctx, "🗻 Terreno", v != null && v.flight ? null : r != null ? r.dem : null, r != null ? r.w("dem") : 0, r != null && r.fin != null, dDet, sp));
            WidgetKit.add(rv, m);
        }
        if (qnh && r != null) {
            StringBuilder q = new StringBuilder(r.pres != null ? "Pressione " + String.format(Locale.ITALY, "%.2f", r.pres.p) + " hPa" : "");
            if (!r.flight) for (AltitudeCalc.Baro b : r.baroList) q.append(" · ").append(b.src.label).append(" ").append(String.format(Locale.ITALY, "%.1f ±%.1f", b.src.qnh, b.src.sigma));
            if (AltitudeCalc.fin(r.qnhGps)) q.append(" · dal GPS ").append(String.format(Locale.ITALY, "%.1f ±%.1f", r.qnhGps, r.qnhGpsSigma));
            WidgetKit.add(rv, WidgetKit.blockC(ctx, q.toString(), sp * 0.72f, WidgetKit.DIM, 2));
        }
        if (vsShown) {
            WidgetKit.add(rv, WidgetKit.spacer(ctx));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, "VELOCITÀ VERTICALE", sp * 0.75f, WidgetKit.MUTED));
            WidgetKit.add(rv, WidgetKit.lineC(ctx, WidgetKit.txt().b(arrow + vsMain, vsColor).c(" m/h ", WidgetKit.SOFT).small(vsFt, WidgetKit.MUTED).get(), big * 0.8f, vsColor));
            String part = v != null && AltitudeCalc.fin(vs) && v.span < win(p) * 0.9 ? " (finora " + (v.span < 60000 ? v.span / 1000 + " s" : v.span / 60000 + " min") + ")" : "";
            WidgetKit.add(rv, WidgetKit.lineC(ctx, fromSrc(v != null ? v.vsSrc : src(p)) + ", ultimi " + winLabel(win(p)) + part, sp * 0.72f, WidgetKit.DIM));
        } else WidgetKit.add(rv, WidgetKit.spacer(ctx));
        if (chips) {   // chip toccabili: fonte, intervallo, preset
            RemoteViews c = WidgetKit.row(ctx);
            WidgetKit.addTo(c, chip(ctx, "📈 " + srcName(src(p)), WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 7, 0), sp));
            WidgetKit.addTo(c, WidgetKit.gap(ctx));
            WidgetKit.addTo(c, chip(ctx, "⏱ " + winLabel(win(p)), WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 8, 1), sp));
            WidgetKit.addTo(c, WidgetKit.gap(ctx));
            WidgetKit.addTo(c, chip(ctx, flight(p) ? "✈️ Volo" : "🥾 Trekking", WidgetKit.broadcast(ctx, LiveWidget.class, ACTION_CYCLE, id, 9, 2), sp));
            WidgetKit.add(rv, c);
            WidgetKit.add(rv, WidgetKit.gap(ctx));
        }
        WidgetKit.add(rv, WidgetKit.rowOf(ctx, btn));
        return rv;
    }

    /** Almeno un widget sul preset Volo: il servizio accende l'accelerometro */
    static boolean anyFlight(Context ctx) {
        int[] ids = AppWidgetManager.getInstance(ctx).getAppWidgetIds(new ComponentName(ctx, LiveWidget.class));
        if (ids != null) for (int id : ids) if (flight(new WidgetPrefs(ctx, id))) return true;
        return false;
    }

    private static String gm(double ms2) { return AltitudeCalc.fin(ms2) ? String.format(Locale.ITALY, "%+.2f g", ms2 / AccelFilter.G) : "—"; }
    /** Righe di accelerazione: GPS (longitudinale, laterale, verticale, totale) e accelerometro (carico, dinamica) */
    static CharSequence[] accelLines(LiveService.State st) {
        double[] g = st != null ? LiveService.gpsAccel(st, System.currentTimeMillis()) : new double[] { Double.NaN, Double.NaN, Double.NaN, Double.NaN };
        // riga 1: GPS — totale in evidenza (ambra), componenti in piccolo
        WidgetKit.Txt a = WidgetKit.txt().c("🛰️ GPS  ", WidgetKit.MUTED)
            .b(AltitudeCalc.fin(g[3]) ? String.format(Locale.ITALY, "%.2f g", g[3] / AccelFilter.G) : "—", WidgetKit.AMBER)
            .c(AltitudeCalc.fin(g[3]) ? String.format(Locale.ITALY, "  %.2f m/s²", g[3]) : "", WidgetKit.SOFT)
            .small("   long " + gm(g[0]) + " · lat " + gm(g[1]) + " · vert " + gm(g[2]), WidgetKit.DIM);
        // riga 2: accelerometro — carico (colore secondo lo scarto da 1 g) e dinamica (azzurro)
        WidgetKit.Txt b = WidgetKit.txt().c("📱 Carico  ", WidgetKit.MUTED);
        double[] c = st != null ? st.acc : null;
        if (c == null || !AltitudeCalc.fin(c[0])) b.c(st != null && st.accelOn ? "in attesa…" : "spento", WidgetKit.DIM);
        else {
            double mn = Double.POSITIVE_INFINITY, mx = Double.NEGATIVE_INFINITY;
            synchronized (st) { for (double[] h : st.accHist) { mn = Math.min(mn, h[1]); mx = Math.max(mx, h[2]); } }
            double dev = Math.abs(c[0] - 1);
            int col = dev < 0.15 ? WidgetKit.EMERALD : dev < 0.5 ? WidgetKit.AMBER : WidgetKit.RED;
            b.b(String.format(Locale.ITALY, "%.2f g", c[0]), col)
             .small(String.format(Locale.ITALY, " (%.2f–%.2f)", mn, mx), WidgetKit.DIM)
             .c("   Dinamica  ", WidgetKit.MUTED).b(String.format(Locale.ITALY, "%.2f g", c[1] / AccelFilter.G), WidgetKit.SKY)
             .c(String.format(Locale.ITALY, "  %.2f m/s²", c[1]), WidgetKit.SOFT)
             .small(String.format(Locale.ITALY, "   ↕%+.2f ↔%.2f g", c[2] / AccelFilter.G, c[3] / AccelFilter.G), WidgetKit.DIM);
        }
        return new CharSequence[] { a.get(), b.get() };
    }

    /** Accelerazione in due righe corte (4x1): GPS totale con componenti, accelerometro carico e dinamica */
    static CharSequence[] accelCompact(LiveService.State st) {
        double[] g = st != null ? LiveService.gpsAccel(st, System.currentTimeMillis()) : new double[] { Double.NaN, Double.NaN, Double.NaN, Double.NaN };
        WidgetKit.Txt a = WidgetKit.txt().c("🛰️ ", WidgetKit.MUTED)
            .b(AltitudeCalc.fin(g[3]) ? String.format(Locale.ITALY, "%.2f g", g[3] / AccelFilter.G) : "—", WidgetKit.AMBER)
            .small(AltitudeCalc.fin(g[3]) ? " L" + gm(g[0]).replace(" g", "") + " T" + gm(g[1]).replace(" g", "") + " V" + gm(g[2]).replace(" g", "") : "", WidgetKit.DIM);
        WidgetKit.Txt b = WidgetKit.txt().c("📱 ", WidgetKit.MUTED);
        double[] c = st != null ? st.acc : null;
        if (c == null || !AltitudeCalc.fin(c[0])) b.c(st != null && st.accelOn ? "carico in attesa…" : "accelerometro spento", WidgetKit.DIM);
        else {
            double dev = Math.abs(c[0] - 1);
            b.b(String.format(Locale.ITALY, "%.2f g", c[0]), dev < 0.15 ? WidgetKit.EMERALD : dev < 0.5 ? WidgetKit.AMBER : WidgetKit.RED)
             .c(" din ", WidgetKit.MUTED).b(String.format(Locale.ITALY, "%.2f g", c[1] / AccelFilter.G), WidgetKit.SKY);
        }
        return new CharSequence[] { a.get(), b.get() };
    }

    /** Ultima riga del registro GPS, senza l'ora */
    private static String lastLog() {
        String[] l = TrackRecorder.logLines();
        if (l.length == 0) return "";
        String x = l[l.length - 1];
        return x.length() > 9 ? x.substring(9) : x;
    }

    /** Perché non ci sono posizioni (come nel pannello dell'app) */
    private static String waiting(long[] d, Context ctx) {
        String w = waitingBase(d, ctx), last = lastLog();
        return last.isEmpty() ? w : w + " · " + last;
    }
    private static String waitingBase(long[] d, Context ctx) {
        boolean saver = PowerInfo.locationPowerSaveMode(ctx) > 0;
        if (d == null) return "in attesa del GPS…";
        if (d[0] != 1) return "GPS spento nelle impostazioni";
        if (d[5] == 0 || d[3] < 0 || d[3] > 10000) return "il sistema non fa funzionare il GPS" + (saver ? " (risparmio energetico)" : "");
        if (d[2] < 4) return "segnale debole: " + Math.max(0, d[1]) + " sat visti, " + Math.max(0, d[2]) + " usati";
        return d[2] + " sat usati, nessuna posizione" + (saver ? " (risparmio energetico)" : "");
    }

    private static RemoteViews chip(Context ctx, String label, PendingIntent pi, float sp) {
        RemoteViews b = WidgetKit.button(ctx, label, R.drawable.widget_btn_slate, pi);
        b.setTextViewTextSize(R.id.w_t, android.util.TypedValue.COMPLEX_UNIT_DIP, Math.max(9, sp * 0.85f));
        return b;
    }

    private static CharSequence methodText(String label, AltitudeCalc.Estimate e, double w, boolean showW, String detail) {
        WidgetKit.Txt t = WidgetKit.txt().add(label + " ");
        if (e != null) { t.b(alt(e.h), WidgetKit.WHITE).c(" " + pm(e.sigma), WidgetKit.SOFT); if (showW) t.small(" peso " + Math.round(w * 100) + "%", WidgetKit.DIM); }
        else t.c(detail, WidgetKit.DIM);
        return t.get();
    }

    private static RemoteViews methodLine(Context ctx, String label, AltitudeCalc.Estimate e, double w, boolean showW, String detail, float sp) {
        WidgetKit.Txt t = WidgetKit.txt().add(label + "  ");
        if (e != null) { t.b(alt(e.h), WidgetKit.WHITE).c(" " + pm(e.sigma), WidgetKit.SOFT); if (showW) t.small("  peso " + Math.round(w * 100) + "%", WidgetKit.DIM); }
        else t.c(detail, WidgetKit.DIM);
        return WidgetKit.line(ctx, t.get(), sp, WidgetKit.TEXT);
    }
}
