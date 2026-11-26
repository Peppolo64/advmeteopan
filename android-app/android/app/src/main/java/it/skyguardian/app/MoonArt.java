package it.skyguardian.app;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Shader;

/**
 * Disegno della Luna per i widget: disco scuro, parte illuminata dalla fase (terminatore ellittico),
 * qualche «mare» per riconoscerla. Nell'emisfero sud la parte illuminata è speculare.
 */
final class MoonArt {
    private MoonArt() { }

    private static final float[][] MARIA = {   // x, y, raggio (in frazioni del raggio)
        { -0.28f, -0.30f, 0.22f }, { 0.05f, -0.42f, 0.16f }, { 0.22f, -0.12f, 0.20f }, { -0.42f, 0.10f, 0.18f },
        { -0.10f, 0.22f, 0.14f }, { 0.30f, 0.30f, 0.12f }, { -0.05f, -0.08f, 0.10f },
    };

    /** @param phase 0 nuova, 0.25 primo quarto, 0.5 piena, 0.75 ultimo quarto */
    static Bitmap draw(int px, double phase, boolean southern) {
        Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        float r = px / 2f - Math.max(1, px / 40f), cx = px / 2f, cy = px / 2f;
        Paint dark = new Paint(Paint.ANTI_ALIAS_FLAG);
        dark.setColor(Color.rgb(40, 48, 66));
        c.drawCircle(cx, cy, r, dark);

        // parte illuminata: per ogni quota y tra il terminatore e il bordo
        Path lit = new Path();
        int steps = Math.max(24, px / 2);
        double k = Math.cos(2 * Math.PI * phase);
        boolean waxing = phase < 0.5;
        float[] xs = new float[steps + 1], ys = new float[steps + 1], xt = new float[steps + 1];
        for (int i = 0; i <= steps; i++) {
            double y = -r + 2.0 * r * i / steps;
            double limb = Math.sqrt(Math.max(0, r * r - y * y));
            double edge = waxing ? limb : -limb, term = waxing ? limb * k : -limb * k;
            if (southern) { edge = -edge; term = -term; }
            xs[i] = (float) (cx + edge); xt[i] = (float) (cx + term); ys[i] = (float) (cy + y);
        }
        lit.moveTo(xs[0], ys[0]);
        for (int i = 1; i <= steps; i++) lit.lineTo(xs[i], ys[i]);
        for (int i = steps; i >= 0; i--) lit.lineTo(xt[i], ys[i]);
        lit.close();
        Paint light = new Paint(Paint.ANTI_ALIAS_FLAG);
        light.setShader(new RadialGradient(cx - r * 0.25f, cy - r * 0.25f, r * 1.3f, Color.rgb(250, 248, 235), Color.rgb(196, 192, 176), Shader.TileMode.CLAMP));
        c.drawPath(lit, light);

        // mari, solo dentro la parte illuminata
        c.save();
        c.clipPath(lit);
        Paint sea = new Paint(Paint.ANTI_ALIAS_FLAG);
        sea.setColor(Color.argb(60, 90, 90, 100));
        for (float[] m : MARIA) c.drawCircle(cx + m[0] * r * (southern ? -1 : 1), cy + m[1] * r * (southern ? -1 : 1), m[2] * r, sea);
        c.restore();

        Paint rim = new Paint(Paint.ANTI_ALIAS_FLAG);
        rim.setStyle(Paint.Style.STROKE);
        rim.setStrokeWidth(Math.max(1, px / 60f));
        rim.setColor(Color.argb(90, 148, 163, 184));
        c.drawCircle(cx, cy, r, rim);
        return b;
    }
}
