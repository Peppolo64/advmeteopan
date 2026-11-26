package it.skyguardian.app;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Richieste HTTPS dei widget (solo quando aggiornati: tocco, ora prefissata o misura) */
final class WidgetNet {
    private WidgetNet() { }

    static byte[] getBytes(String url, int timeoutMs) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(timeoutMs);
        c.setRequestProperty("User-Agent", "SkyGuardian-Android/" + BuildConfigInfo.version());
        c.setRequestProperty("Accept-Encoding", "identity");
        try {
            int code = c.getResponseCode();
            if (code >= 400) throw new Exception("HTTP " + code);
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return out.toByteArray();
            }
        } finally {
            c.disconnect();
        }
    }

    static String get(String url, int timeoutMs) throws Exception { return new String(getBytes(url, timeoutMs), "UTF-8"); }

    /** Versione dell'app (per lo User-Agent), senza dipendere da BuildConfig */
    static final class BuildConfigInfo {
        private static String v;
        static String version() { return v != null ? v : "2"; }
        static void init(android.content.Context ctx) {
            if (v != null) return;
            try { v = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName; } catch (Exception e) { v = "2"; }
        }
    }
}
