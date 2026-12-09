package it.skyguardian.app;

import android.app.PendingIntent;
import android.content.Context;
import android.os.Build;
import android.text.SpannableStringBuilder;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.RemoteViews;

import java.util.ArrayList;
import java.util.List;

/**
 * Widget Tempo reale 4x1: tre colonne di dati (velocità e altitudine | metodi e QNH | velocità verticale) e una colonna
 * di quattro comandi. Ogni testo è misurato col font del telefono: le dimensioni partono dal massimo consentito
 * dall'altezza e scendono tutte insieme quanto serve perché la riga più lunga di ogni colonna stia intera; lo spazio
 * che avanza va alle colonne. Il QNH si distribuisce su 1–3 righe, scegliendo quella che lo fa leggere più grande.
 * Solo dati già pronti in {@link Data}: così si prova (e si fotografa) anche fuori dal telefono.
 */
final class LiveCompact {
    static final float LH = 1.2f;                 // altezza di riga in em (includeFontPadding=false)
    static final float GAP = 6, BTN_GAP = 2;      // spazio tra colonne e tra pulsanti (dp): come w_gap (6×4 dp)

    static final class Data {
        CharSequence spd, al;                     // valori grandi della colonna 1
        String sp1 = "", sp2 = "", al2 = "";      // righe piccole della colonna 1
        boolean sp1Fit = true;                    // falso se sp1 è un messaggio lungo (attesa del GPS): si tronca
        CharSequence[] methods = new CharSequence[0];
        CharSequence[] tokens = new CharSequence[0];   // QNH (o accelerazione) a pezzi, da distribuire su più righe
        int maxExtraLines = 4;
        CharSequence vsL; String vs1 = "", vs2 = "", vs3 = "", vs4 = ""; int vsColor = WidgetKit.WHITE;
        PendingIntent open;                       // tocco sui dati: apre l'app (l'icona «apri» lascia il posto ai comandi)
        String[] cmd = new String[0]; int[] bgs = new int[0]; PendingIntent[] acts = new PendingIntent[0];
    }

    /** Risultato del calcolo (dp): esposto per i test */
    static final class Plan {
        float big, sub, big3, sub3, ms, qs, bs, w1, w2, w3, bw;
        List<CharSequence> extra = new ArrayList<>();
    }

    static Plan plan(WidgetKit.Size s, Data d) {
        Plan p = new Plan();
        float W = s.wDp - 20 - rightPad(d), H1 = s.hDp - 8, HL = H1 / LH;   // HL: altezza in «righe da 1 dp»
        // comandi: quattro pulsanti alti quanto permette l'altezza, larghi quanto la scritta più lunga
        float bh = (H1 - 3 * BTN_GAP) / 4;
        p.bs = Math.max(6.5f, Math.min(12, (bh - 4) / 1.42f));   // le emoji rendono la riga più alta del testo
        float bem = 0; for (String c : d.cmd) bem = Math.max(bem, WidgetKit.em(c, true));
        p.bw = bem * p.bs * 1.04f + 16;   // testo, imbottitura 5+5 e margine
        float D = (W - p.bw - 3 * GAP) / 1.03f;   // 3% di margine sulla misura del testo

        // misure dei testi in em (una volta sola)
        float e1big = Math.max(WidgetKit.em(d.spd, true), WidgetKit.em(d.al, true));
        float e1sub = max(em(d.sp1Fit ? d.sp1 : ""), em(d.sp2), em(d.al2));
        int n1sub = (d.sp1.isEmpty() ? 0 : 1) + (d.sp2.isEmpty() ? 0 : 1) + (d.al2.isEmpty() ? 0 : 1);
        float e3big = WidgetKit.em(d.vsL, true);
        float e3sub = max(em(d.vs1), em(d.vs2), em(d.vs3), em(d.vs4));
        int n3sub = (d.vs1.isEmpty() ? 0 : 1) + (d.vs2.isEmpty() ? 0 : 1) + (d.vs3.isEmpty() ? 0 : 1) + (d.vs4.isEmpty() ? 0 : 1);
        float eM = 0; for (CharSequence m : d.methods) eM = Math.max(eM, WidgetKit.em(m, false));
        int nTok = d.tokens.length, nM = d.methods.length;
        int maxL = Math.min(d.maxExtraLines, Math.max(1, nTok));
        List<List<CharSequence>> packs = new ArrayList<>(); float[] eQs = new float[maxL + 1];
        for (int L = 1; L <= maxL; L++) {
            List<CharSequence> lines = pack(d.tokens, L); packs.add(lines);
            float e = 0; for (CharSequence l : lines) e = Math.max(e, WidgetKit.em(l, false));
            eQs[L] = e;
        }

        // Proporzioni: valori grandi 1,6, metodi 1,2, righe piccole e QNH 1. Per ogni larghezza delle colonne 1 e 3
        // (passo 2 dp; la 2 prende il resto) e ogni numero di righe del QNH si calcola la «t» più grande che entra
        // in ogni colonna; vince la combinazione con la t minima più grande (nessun testo sacrificato agli altri),
        // a pari merito quella con la somma più grande.
        final float RB = 1.6f, RM = 1.2f;
        float bestMin = -1, bestSum = -1;
        for (float w1 = 30; w1 <= D - 60; w1 += 2) {
            float t1 = colT(w1, HL, e1big, e1sub, 2, n1sub, RB);
            for (float w3 = 30; w3 <= D - w1 - 30; w3 += 2) {
                float t3 = colT(w3, HL, e3big, e3sub, 1, n3sub, RB);
                float w2 = D - w1 - w3;
                for (int L = 1; L <= maxL; L++) {
                    int lq = nTok == 0 ? 0 : L;
                    float t2 = Math.min(HL / (RM * nM + lq), Math.min(eM > 0 ? w2 / (RM * eM) : 99, lq > 0 ? w2 / eQs[L] : 99));
                    float mn = Math.min(t1, Math.min(t2, t3)), sum = t1 + t2 + t3;
                    if (mn > bestMin + 0.01f || (mn > bestMin - 0.01f && sum > bestSum)) {
                        bestMin = mn; bestSum = sum;
                        p.w1 = w1; p.w2 = w2; p.w3 = w3;
                        p.extra = lq > 0 ? packs.get(L - 1) : new ArrayList<>();
                        // dimensioni finali: ogni colonna usa la sua t, poi i valori grandi crescono nello spazio rimasto
                        p.sub = Math.max(6, Math.min(t1, 11)); p.big = grow(w1, HL, e1big, 2, n1sub * p.sub, RB * t1);
                        p.sub3 = Math.max(6, Math.min(t3, 11)); p.big3 = grow(w3, HL, e3big, 1, n3sub * p.sub3, RB * t3);
                        // metodi e QNH crescono insieme (metodi fino a 1,2 volte) finché c'è altezza
                        float qMax = Math.min(12, lq > 0 ? w2 / eQs[L] : 12), mMax = Math.min(14, eM > 0 ? w2 / eM : 14);
                        float lo = t2, hi = 14;
                        for (int it = 0; it < 20; it++) {
                            float a = (lo + hi) / 2;
                            if (nM * Math.min(mMax, RM * a) + lq * Math.min(qMax, a) <= HL) lo = a; else hi = a;
                        }
                        p.qs = Math.max(6, Math.min(qMax, lo)); p.ms = Math.max(p.qs, Math.min(Math.min(mMax, RM * lo), 1.35f * p.qs));   // metodi al massimo 1,35 volte il QNH
                    }
                }
            }
        }
        // lo spazio di margine torna alle colonne
        float extra = (W - p.bw - 3 * GAP - p.w1 - p.w2 - p.w3) / 3;
        p.w1 += extra; p.w2 += extra; p.w3 += extra;
        return p;
    }

    /** t più grande per una colonna larga w con nBig valori grandi (ratio·t) e nSub righe piccole (t) */
    static float colT(float w, float HL, float eBig, float eSub, int nBig, int nSub, float ratio) {
        return Math.min(HL / (ratio * nBig + nSub), Math.min(eBig > 0 ? w / (ratio * eBig) : 99, eSub > 0 ? w / eSub : 99));
    }
    /** Valore grande: da «min» fino a quanto permettono larghezza e altezza rimasta (massimo 26 dp) */
    static float grow(float w, float HL, float eBig, int nBig, float usedSub, float min) {
        return Math.max(min, Math.min(26, Math.min(eBig > 0 ? w / eBig : 99, (HL - usedSub) / nBig)));
    }

    static void render(Context ctx, RemoteViews rv, WidgetKit.Size s, Data d) {
        float dens = ctx.getResources().getDisplayMetrics().density;
        rv.setViewPadding(R.id.w_content, Math.round(10 * dens), Math.round(4 * dens), Math.round(rightPad(d) * dens), Math.round(4 * dens));
        if (d.open != null) {   // niente icona «apri»: si apre l'app toccando i dati
            rv.setViewVisibility(R.id.w_open, android.view.View.GONE);
            rv.setOnClickPendingIntent(R.id.w_root, d.open);
            if (Build.VERSION.SDK_INT >= 31) rv.setViewLayoutMargin(R.id.w_cfg, RemoteViews.MARGIN_END, 0, TypedValue.COMPLEX_UNIT_DIP);   // ⚙ al posto di «apri»
        }
        Plan p = plan(s, d);
        boolean exact = Build.VERSION.SDK_INT >= 31;   // larghezze esatte; prima di Android 12 pesi fissi

        RemoteViews top = WidgetKit.rowFill(ctx);
        RemoteViews c1 = col(ctx, exact ? R.layout.w_col_w : R.layout.w_col_w, exact, p.w1);
        WidgetKit.addTo(c1, WidgetKit.lineC(ctx, d.spd, p.big, WidgetKit.WHITE));
        WidgetKit.addTo(c1, WidgetKit.lineC(ctx, d.sp1, p.sub, WidgetKit.MUTED));
        if (d.sp2.length() > 0) WidgetKit.addTo(c1, WidgetKit.lineC(ctx, d.sp2, p.sub, WidgetKit.MUTED));
        WidgetKit.addTo(c1, WidgetKit.lineC(ctx, d.al, p.big, WidgetKit.WHITE));
        WidgetKit.addTo(c1, WidgetKit.lineC(ctx, d.al2, p.sub, WidgetKit.MUTED));

        RemoteViews c2 = col(ctx, R.layout.w_col_w155, exact, p.w2);
        c2.setInt(R.id.w_box, "setGravity", Gravity.START | Gravity.CENTER_VERTICAL);
        for (CharSequence m : d.methods) WidgetKit.addTo(c2, WidgetKit.line(ctx, m, p.ms, WidgetKit.TEXT));
        for (CharSequence l : p.extra) WidgetKit.addTo(c2, WidgetKit.line(ctx, l, p.qs, WidgetKit.TEXT));

        RemoteViews c3 = col(ctx, R.layout.w_col_w095, exact, p.w3);
        WidgetKit.addTo(c3, WidgetKit.lineC(ctx, d.vsL, p.big3, d.vsColor));
        WidgetKit.addTo(c3, WidgetKit.lineC(ctx, d.vs1, p.sub3, WidgetKit.MUTED));
        WidgetKit.addTo(c3, WidgetKit.lineC(ctx, d.vs2, p.sub3, WidgetKit.DIM));
        WidgetKit.addTo(c3, WidgetKit.lineC(ctx, d.vs3, p.sub3, WidgetKit.DIM));
        if (!d.vs4.isEmpty()) WidgetKit.addTo(c3, WidgetKit.lineC(ctx, d.vs4, p.sub3, WidgetKit.DIM));

        RemoteViews c4 = new RemoteViews(ctx.getPackageName(), R.layout.w_col_btn);
        if (exact) c4.setViewLayoutWidth(R.id.w_box, p.bw, TypedValue.COMPLEX_UNIT_DIP);
        for (int k = 0; k < d.cmd.length; k++) {
            if (k > 0) WidgetKit.addTo(c4, new RemoteViews(ctx.getPackageName(), R.layout.w_vgap));
            RemoteViews b = new RemoteViews(ctx.getPackageName(), R.layout.w_chip_stack);
            b.setTextViewText(R.id.w_t, d.cmd[k]);
            b.setInt(R.id.w_t, "setBackgroundResource", d.bgs[k]);
            b.setTextViewTextSize(R.id.w_t, TypedValue.COMPLEX_UNIT_DIP, p.bs);
            if (d.acts[k] != null) b.setOnClickPendingIntent(R.id.w_t, d.acts[k]);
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
    }

    /** Margine destro: piccolo se l'icona «apri» è nascosta, salvo l'icona ⚙ (launcher senza «Impostazioni widget») */
    static float rightPad(Data d) { return d.open == null || WidgetKit.needsSettingsIcon() ? 24 : 8; }

    private static RemoteViews col(Context ctx, int weighted, boolean exact, float w) {
        RemoteViews c = new RemoteViews(ctx.getPackageName(), exact ? R.layout.w_col_exact : weighted);
        if (exact) c.setViewLayoutWidth(R.id.w_box, w, TypedValue.COMPLEX_UNIT_DIP);
        return c;
    }

    /** Pezzi divisi in L righe consecutive, con la riga più lunga più corta possibile */
    static List<CharSequence> pack(CharSequence[] t, int L) {
        int n = t.length;
        List<CharSequence> best = null; float bestW = Float.MAX_VALUE;
        if (n == 0) return new ArrayList<>();
        L = Math.min(L, n);
        // tutte le divisioni (n ≤ 6, L ≤ 3: pochi casi)
        for (int a = 1; a <= (L >= 2 ? n - (L - 1) : 1); a++) {
            for (int b = a + 1; b <= (L >= 3 ? n - 1 : a + 1); b++) {
                List<CharSequence> lines = new ArrayList<>();
                if (L == 1) lines.add(join(t, 0, n));
                else if (L == 2) { lines.add(join(t, 0, a)); lines.add(join(t, a, n)); }
                else { lines.add(join(t, 0, a)); lines.add(join(t, a, b)); lines.add(join(t, b, n)); }
                float w = 0; for (CharSequence l : lines) w = Math.max(w, WidgetKit.em(l, false));
                if (w < bestW) { bestW = w; best = lines; }
                if (L < 3) break;
            }
            if (L == 1) break;
        }
        return best;
    }
    private static CharSequence join(CharSequence[] t, int from, int to) {
        SpannableStringBuilder sb = new SpannableStringBuilder();
        for (int i = from; i < to; i++) {
            if (i > from) sb.append(WidgetKit.txt().c("  ", WidgetKit.DIM).get());
            sb.append(t[i]);
        }
        return sb;
    }
    private static float em(String s) { return s == null || s.isEmpty() ? 0 : WidgetKit.em(s, false); }
    private static float max(float... v) { float m = 0; for (float x : v) m = Math.max(m, x); return m; }
}
