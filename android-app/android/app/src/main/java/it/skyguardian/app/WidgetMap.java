package it.skyguardian.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;

import java.io.File;
import java.io.FileOutputStream;
import java.util.List;

/**
 * Mappa statica del percorso per il widget GPX: tile OpenStreetMap (salvate in cache, scaricate solo
 * se mancano) e traccia disegnata sopra. Da chiamare fuori dal thread principale.
 */
final class WidgetMap {
    private WidgetMap() { }

    private static final int TILE = 256;

    static double worldX(double lon, int z) { return (lon + 180) / 360 * TILE * (1 << z); }
    static double worldY(double lat, int z) {
        double s = Math.sin(Math.toRadians(Math.max(-85, Math.min(85, lat))));
        return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * (1 << z);
    }

    /** Zoom più alto che contiene tutti i punti (con margine) nell'area w×h (px della mappa a scala 1) */
    static int fitZoom(double minLat, double maxLat, double minLon, double maxLon, int w, int h) {
        for (int z = 17; z >= 3; z--) {
            double dx = worldX(maxLon, z) - worldX(minLon, z), dy = worldY(minLat, z) - worldY(maxLat, z);
            if (dx <= w * 0.8 && dy <= h * 0.8) return z;
        }
        return 3;
    }

    static Bitmap render(Context ctx, List<double[]> pts, List<Integer> segmentStarts, int wPx, int hPx, float density) {
        Bitmap bmp = Bitmap.createBitmap(wPx, hPx, Bitmap.Config.RGB_565);
        Canvas c = new Canvas(bmp);
        c.drawColor(Color.rgb(15, 23, 42));
        if (pts.isEmpty()) return bmp;
        double minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
        for (double[] p : pts) { minLat = Math.min(minLat, p[0]); maxLat = Math.max(maxLat, p[0]); minLon = Math.min(minLon, p[1]); maxLon = Math.max(maxLon, p[1]); }
        // le tile restano a 256 px «logici»: con lo schermo ad alta densità si scala l'immagine
        float scale = Math.max(1f, Math.min(2.5f, density));
        int w = Math.round(wPx / scale), h = Math.round(hPx / scale);
        int z = pts.size() < 2 ? 16 : Math.min(17, fitZoom(minLat, maxLat, minLon, maxLon, w, h));
        double cx = (worldX(minLon, z) + worldX(maxLon, z)) / 2, cy = (worldY(minLat, z) + worldY(maxLat, z)) / 2;
        double left = cx - w / 2.0, top = cy - h / 2.0;
        c.save();
        c.scale(scale, scale);
        int n = 1 << z;
        int tx0 = (int) Math.floor(left / TILE), tx1 = (int) Math.floor((left + w) / TILE);
        int ty0 = (int) Math.floor(top / TILE), ty1 = (int) Math.floor((top + h) / TILE);
        Paint tilePaint = new Paint(Paint.FILTER_BITMAP_FLAG);
        boolean any = false;
        for (int ty = ty0; ty <= ty1; ty++) {
            if (ty < 0 || ty >= n) continue;
            for (int tx = tx0; tx <= tx1; tx++) {
                Bitmap t = tile(ctx, z, ((tx % n) + n) % n, ty);
                if (t == null) continue;
                any = true;
                float x = (float) (tx * TILE - left), y = (float) (ty * TILE - top);
                c.drawBitmap(t, null, new Rect(Math.round(x), Math.round(y), Math.round(x) + TILE, Math.round(y) + TILE), tilePaint);
                t.recycle();
            }
        }
        // velo scuro per leggere la traccia (stile dell'app)
        Paint veil = new Paint();
        veil.setColor(Color.argb(any ? 70 : 0, 15, 23, 42));
        c.drawRect(0, 0, w, h, veil);

        Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeJoin(Paint.Join.ROUND);
        line.setStrokeCap(Paint.Cap.ROUND);
        Path path = new Path();
        for (int i = 0; i < pts.size(); i++) {
            float x = (float) (worldX(pts.get(i)[1], z) - left), y = (float) (worldY(pts.get(i)[0], z) - top);
            if (i == 0 || segmentStarts.contains(i)) path.moveTo(x, y); else path.lineTo(x, y);
        }
        line.setStrokeWidth(6); line.setColor(Color.argb(200, 15, 23, 42));
        c.drawPath(path, line);
        line.setStrokeWidth(3.5f); line.setColor(Color.rgb(59, 130, 246));
        c.drawPath(path, line);
        Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);
        double[] a = pts.get(0), b = pts.get(pts.size() - 1);
        dot.setColor(Color.rgb(16, 185, 129));
        c.drawCircle((float) (worldX(a[1], z) - left), (float) (worldY(a[0], z) - top), 5, dot);
        dot.setColor(Color.WHITE);
        c.drawCircle((float) (worldX(b[1], z) - left), (float) (worldY(b[0], z) - top), 6, dot);
        dot.setColor(Color.rgb(239, 68, 68));
        c.drawCircle((float) (worldX(b[1], z) - left), (float) (worldY(b[0], z) - top), 4, dot);
        c.restore();
        Paint credit = new Paint(Paint.ANTI_ALIAS_FLAG);
        credit.setColor(Color.argb(200, 203, 213, 225));
        credit.setTextSize(9 * density);
        c.drawText("© OpenStreetMap", 4 * density, hPx - 4 * density, credit);
        return bmp;
    }

    private static Bitmap tile(Context ctx, int z, int x, int y) {
        File f = new File(new File(ctx.getCacheDir(), "widget-tiles"), z + "_" + x + "_" + y + ".png");
        try {
            if (!f.exists() || System.currentTimeMillis() - f.lastModified() > 30L * 86400000L) {
                byte[] data = WidgetNet.getBytes("https://tile.openstreetmap.org/" + z + "/" + x + "/" + y + ".png", 6000);
                File dir = f.getParentFile();
                if (dir != null && !dir.exists() && !dir.mkdirs()) return BitmapFactory.decodeByteArray(data, 0, data.length);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(data); }
                prune(dir);
            }
            return BitmapFactory.decodeFile(f.getPath());
        } catch (Exception e) {
            return f.exists() ? BitmapFactory.decodeFile(f.getPath()) : null;
        }
    }

    /** Cache limitata: oltre 400 tile si eliminano le più vecchie */
    private static void prune(File dir) {
        File[] all = dir != null ? dir.listFiles() : null;
        if (all == null || all.length <= 400) return;
        java.util.Arrays.sort(all, (p, q) -> Long.compare(p.lastModified(), q.lastModified()));
        for (int i = 0; i < all.length - 300; i++) //noinspection ResultOfMethodCallIgnored
            all[i].delete();
    }
}
