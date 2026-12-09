package it.skyguardian.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Widget Tempo reale: misura continua (1 Hz) di velocità, altitudine e velocità verticale, da Play a Stop.
 * Servizio in primo piano di tipo «location» con notifica (Stop anche da lì). Stessi metodi del riquadro
 * dell'app (LiveCalc): QNH da METAR e modello (ogni 30 min o dopo 20 km), terreno (dopo 150 m).
 * A schermo spento continua a misurare, ma il widget non si ridisegna.
 */
public class LiveService extends Service implements SensorEventListener {
    static final String ACTION_STOP = "it.skyguardian.app.LIVE_STOP";
    private static final String CHANNEL = "skyguardian_live";
    private static final int NOTIFICATION_ID = 4109;
    static final long KEEP_MS = 330000;   // serie: fino a 5 min di media (+ margine)

    /** Stato condiviso con il widget (stesso processo) */
    static final class State {
        final List<double[]> fixes = new ArrayList<>();          // punti di TrackRecorder (ultimi 15 s)
        final List<double[]> press = new ArrayList<>();          // [t, hPa] (ultimi 15 s)
        final List<LiveCalc.P> baro = new ArrayList<>(), gps = new ArrayList<>(), comb = new ArrayList<>(), combFlight = new ArrayList<>();
        List<AltitudeCalc.QnhSource> sources; long sourcesAt; double srcLat = Double.NaN, srcLon = Double.NaN;
        double demH = Double.NaN, demSlope = Double.NaN, demLat = Double.NaN, demLon = Double.NaN; long demAt;
        long flightUntil; long startedAt; boolean barometer;
        double speed = Double.NaN, speedAcc = Double.NaN, hAcc = Double.NaN; int sats = -1, satsL5 = -1; long lastFix;
        long[] diag;
        boolean accelOn; double[] acc;                          // ultima media dell'accelerometro (AccelFilter.take)
        final List<double[]> accHist = new ArrayList<>();       // [t, min, max] per minimo e massimo degli ultimi 30 s   // TrackRecorder.diagnostics(): GPS acceso, satelliti visti/usati, età satelliti/fix, motore, scarto orologio
    }
    static volatile State state;
    private static volatile LiveService current;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService net = Executors.newSingleThreadExecutor();
    private TrackRecorder recorder;
    private AccelSensor accel;
    private SensorManager sensors;
    private double pSum; private int pN;

    static boolean running() { return state != null; }

    static void start(Context ctx) {
        Intent i = new Intent(ctx, LiveService.class);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
    }
    static void requestStop() { LiveService s = current; if (s != null) s.handler.post(s::shutdownAndStop); }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        createChannel();
        Notification n = notification();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIFICATION_ID, n);
        if (intent != null && ACTION_STOP.equals(intent.getAction())) { shutdownAndStop(); return START_NOT_STICKY; }
        if (state != null) return START_NOT_STICKY;
        State s = new State();
        s.startedAt = System.currentTimeMillis();
        state = s; current = this;
        WidgetNet.BuildConfigInfo.init(this);
        recorder = new TrackRecorder(this, p -> { synchronized (s) { s.fixes.add(p); } });
        recorder.tag = "widget Tempo reale";
        TrackRecorder.Options o = new TrackRecorder.Options();
        o.intervalMs = 1000;
        try { recorder.start(o); } catch (Throwable e) { /* resta nella diagnostica del widget */ }
        sensors = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        Sensor b = sensors != null ? sensors.getDefaultSensor(Sensor.TYPE_PRESSURE) : null;
        s.barometer = b != null;
        if (b != null) sensors.registerListener(this, b, SensorManager.SENSOR_DELAY_NORMAL);
        handler.post(tick);
        LiveWidget.updateAll(this);
        return START_NOT_STICKY;
    }

    @Override public void onSensorChanged(SensorEvent e) { synchronized (this) { pSum += e.values[0]; pN++; } }
    @Override public void onAccuracyChanged(Sensor s, int a) { }

    /** Ogni secondo: nuovi dati nelle serie, fonti di rete se servono, ridisegno a schermo acceso */
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            State s = state;
            if (s == null) return;
            long now = System.currentTimeMillis();
            if (recorder != null) s.diag = recorder.diagnostics();
            // accelerometro acceso solo se almeno un widget Tempo reale è sul preset Volo
            boolean wantAcc = LiveWidget.anyFlight(LiveService.this);
            if (wantAcc && accel == null) accel = new AccelSensor(LiveService.this);
            if (accel != null) { if (wantAcc) accel.start(); else accel.stop(); }
            synchronized (s) {
                s.accelOn = accel != null && accel.isOn();
                if (s.accelOn) {
                    double[] a = accel.filter.take();
                    if (a[6] > 0) { s.acc = a; s.accHist.add(new double[] { now, a[4], a[5] }); }
                } else { s.acc = null; s.accHist.clear(); }
                while (!s.accHist.isEmpty() && s.accHist.get(0)[0] < now - 30000) s.accHist.remove(0);
            }
            double avg = Double.NaN;
            synchronized (LiveService.this) { if (pN > 0) avg = pSum / pN; pSum = 0; pN = 0; }
            synchronized (s) {
                if (AltitudeCalc.fin(avg)) { s.press.add(new double[] { now, avg }); push(s.baro, new LiveCalc.P(now, AltitudeCalc.isaAltitude(avg, 1013.25))); }
                while (!s.press.isEmpty() && s.press.get(0)[0] < now - 15000) s.press.remove(0);
                while (!s.fixes.isEmpty() && s.fixes.get(0)[0] < now - 15000) s.fixes.remove(0);
                double[] f = s.fixes.isEmpty() ? null : s.fixes.get(s.fixes.size() - 1);
                if (f != null && f[0] > s.lastFix) {
                    s.lastFix = (long) f[0];
                    s.speed = f[4]; s.speedAcc = f[5]; s.hAcc = f[3]; s.sats = AltitudeCalc.fin(f[10]) ? (int) f[10] : -1; s.satsL5 = AltitudeCalc.fin(f[11]) ? (int) f[11] : -1;
                    double h = gpsH(f);
                    if (AltitudeCalc.fin(h)) push(s.gps, new LiveCalc.P((long) f[0], h));
                    double agl = AltitudeCalc.fin(s.demH) && AltitudeCalc.fin(h) ? h - s.demH : Double.NaN;
                    if (LiveCalc.flightNow(s.speed, agl)) s.flightUntil = now + 60000;
                    refreshNet(s, f[1], f[2]);
                }
                // quota complessiva per la velocità verticale: con e senza volo (dipende dal preset del widget)
                LiveCalc.Result r = compute(s, now, false), rf = compute(s, now, true);
                if (r != null && r.fin != null) push(s.comb, new LiveCalc.P(now, r.fin.h));
                if (rf != null && rf.fin != null) push(s.combFlight, new LiveCalc.P(now, rf.fin.h));
            }
            if (PowerInfo.screenOn(LiveService.this)) LiveWidget.updateAll(LiveService.this);
            handler.postDelayed(this, 1000);
        }
    };

    private static void push(List<LiveCalc.P> l, LiveCalc.P p) {
        l.add(p);
        while (!l.isEmpty() && l.get(0).t < p.t - KEEP_MS) l.remove(0);
    }

    private double gpsH(double[] f) {
        if (AltitudeCalc.fin(f[6])) return f[6];
        AltitudeCalc.GeoidGrid[] g = AltitudeService.geoid(this);
        if (g == null || !AltitudeCalc.fin(f[7])) return Double.NaN;
        return f[7] - AltitudeCalc.geoidUndulation(g[0], g[1], f[1], f[2]);
    }

    /** Stima istantanea (ultimi 3 s di fix, ultimi 1,5 s di pressione) */
    LiveCalc.Result compute(State s, long now, boolean flight) {
        List<AltitudeCalc.Fix> fx = new ArrayList<>();
        double lat = Double.NaN, lon = Double.NaN;
        for (double[] p : s.fixes) if (p[0] >= now - 3000) {
            fx.add(AltitudeCalc.Fix.of((long) p[0], p[1], p[2], p[3], p[6], p[7], p[8], p[10], p[11]));
            lat = p[1]; lon = p[2];
        }
        List<Double> pr = new ArrayList<>();
        for (double[] p : s.press) if (p[0] >= now - 1500) pr.add(p[1]);
        double[] hpa = new double[pr.size()];
        for (int i = 0; i < hpa.length; i++) hpa[i] = pr.get(i);
        double gN = Double.NaN, gS = 3;
        if (AltitudeCalc.fin(lat)) {
            AltitudeCalc.GeoidGrid[] g = AltitudeService.geoid(this);
            if (g != null) { gN = AltitudeCalc.geoidUndulation(g[0], g[1], lat, lon); gS = AltitudeCalc.geoidSigma(g[0], lat, lon); }
        }
        boolean demNear = AltitudeCalc.fin(s.demLat) && AltitudeCalc.fin(lat) && AltitudeCalc.distanceKm(s.demLat, s.demLon, lat, lon) * 1000 < 200;
        return LiveCalc.instant(fx, hpa, s.sources, demNear ? s.demH : Double.NaN, s.demSlope, gN, gS, flight);
    }

    /** Stima e velocità verticale per le scelte di un widget */
    static final class View {
        LiveCalc.Result r; double vs = Double.NaN; long span; String vsSrc; boolean flight; double agl = Double.NaN;
    }
    static double[] shownSpeed(State s, String src) {
        synchronized (s) { return LiveCalc.shownSpeed(src, new ArrayList<>(s.fixes)); }
    }

    /** Accelerazione dal GPS sugli ultimi fix (m/s²): longitudinale, laterale, verticale, totale */
    static double[] gpsAccel(State s, long now) {
        synchronized (s) {
            int n = s.fixes.size();
            double[] t = new double[n], v = new double[n], c = new double[n], h = new double[n];
            for (int i = 0; i < n; i++) { double[] f = s.fixes.get(i); t[i] = f[0]; v[i] = f[4]; c[i] = f[12]; h[i] = AltitudeCalc.fin(f[6]) ? f[6] : f[7]; }
            return LiveCalc.accelGps(t, v, c, h, now);
        }
    }

    static View view(Context ctx, String src, long winMs, boolean flightPreset) {
        State s = state; LiveService svc = current;
        if (s == null || svc == null) return null;
        View v = new View();
        long now = System.currentTimeMillis();
        synchronized (s) {
            v.flight = flightPreset;   // nel widget il volo è attivo solo con il preset Volo
            v.r = svc.compute(s, now, v.flight);
            String use = src;
            if ("baro".equals(use) && (s.baro.isEmpty() || v.flight)) use = "gps";
            List<LiveCalc.P> ser = "baro".equals(use) ? s.baro : "gps".equals(use) ? s.gps : (v.flight ? s.combFlight : s.comb);
            double[] sl = LiveCalc.slope(new ArrayList<>(ser), now, winMs);
            v.vs = sl[0]; v.span = (long) sl[1]; v.vsSrc = use;
            if (v.r.gps != null && AltitudeCalc.fin(s.demH)) v.agl = v.r.gps.h - s.demH;
        }
        return v;
    }

    // ---------- rete: QNH (METAR + modello) e terreno
    private boolean netBusy;
    private void refreshNet(State s, double lat, double lon) {
        if (netBusy) return;
        long now = System.currentTimeMillis();
        boolean flight = now < s.flightUntil;
        double moved = AltitudeCalc.fin(s.srcLat) ? AltitudeCalc.distanceKm(s.srcLat, s.srcLon, lat, lon) : 1e9;
        boolean needQnh = (s.sources == null && now - s.sourcesAt > 60000) || (s.sources != null && (now - s.sourcesAt > 30 * 60000 || moved > 20));
        boolean needDem = (!AltitudeCalc.fin(s.demLat) || AltitudeCalc.distanceKm(s.demLat, s.demLon, lat, lon) * 1000 >= 150) && now - s.demAt > (flight ? 60000 : 10000);
        if (!needQnh && !needDem) return;
        netBusy = true;
        if (needQnh) s.sourcesAt = now;
        if (needDem) s.demAt = now;
        net.execute(() -> {
            try {
                if (needQnh) {
                    List<AltitudeCalc.QnhSource> out = new ArrayList<>();
                    try {
                        List<AltitudeCalc.Metar> ms = AltitudeCalc.nearestMetar(AltitudeService.metars(lat, lon), lat, lon, System.currentTimeMillis());
                        if (!ms.isEmpty()) { AltitudeCalc.Metar m = ms.get(0); out.add(new AltitudeCalc.QnhSource("metar", "METAR " + m.icao + String.format(Locale.ITALY, " · %.0f km, %.0f min fa", m.distKm, m.ageH * 60), m.altim, AltitudeCalc.metarQnhSigma(m), m.elev, m.temp, Double.NaN)); }
                    } catch (Exception ignored) { }
                    try {
                        JSONObject c = new JSONObject(WidgetNet.get(String.format(Locale.ROOT,
                            "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&current=pressure_msl,temperature_2m&timeformat=unixtime", lat, lon), 8000)).getJSONObject("current");
                        double q = c.optDouble("pressure_msl", Double.NaN);
                        if (AltitudeCalc.fin(q)) out.add(new AltitudeCalc.QnhSource("model", "modello", q, 0.8, 0, Double.NaN, c.optDouble("temperature_2m", Double.NaN)));
                    } catch (Exception ignored) { }
                    if (!out.isEmpty()) synchronized (s) { s.sources = out; s.srcLat = lat; s.srcLon = lon; }
                }
                if (needDem) {
                    double step = 60, dLat = step / 111320, dLon = step / (111320 * Math.cos(lat * Math.PI / 180));
                    double[] la = { lat, lat + dLat, lat - dLat, lat, lat }, lo = { lon, lon, lon, lon + dLon, lon - dLon };
                    StringBuilder a = new StringBuilder(), b = new StringBuilder();
                    for (int i = 0; i < 5; i++) { a.append(i > 0 ? "," : "").append(String.format(Locale.ROOT, "%.6f", la[i])); b.append(i > 0 ? "," : "").append(String.format(Locale.ROOT, "%.6f", lo[i])); }
                    try {
                        JSONArray e = new JSONObject(WidgetNet.get("https://api.open-meteo.com/v1/elevation?latitude=" + a + "&longitude=" + b, 8000)).getJSONArray("elevation");
                        synchronized (s) {
                            s.demH = e.optDouble(0, Double.NaN);
                            s.demSlope = AltitudeCalc.demSlope(e.optDouble(0), e.optDouble(1), e.optDouble(2), e.optDouble(3), e.optDouble(4), step);
                            s.demLat = lat; s.demLon = lon;
                        }
                    } catch (Exception ignored) { }
                }
            } finally { handler.post(() -> netBusy = false); }
        });
    }

    private void shutdownAndStop() {
        handler.removeCallbacks(tick);
        if (accel != null) accel.stop();
        if (recorder != null) recorder.shutdown();
        if (sensors != null) sensors.unregisterListener(this);
        state = null; current = null;
        LiveWidget.updateAll(this);
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(tick);
        if (accel != null) accel.stop();
        if (recorder != null) recorder.shutdown();
        if (sensors != null) sensors.unregisterListener(this);
        if (current == this) { state = null; current = null; LiveWidget.updateAll(this); }
        net.shutdownNow();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Tempo reale (widget)", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Visibile solo mentre il widget Tempo reale misura (da Play a Stop)");
            nm.createNotificationChannel(ch);
        }
    }

    @SuppressWarnings("deprecation")
    private Notification notification() {
        int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent stop = PendingIntent.getService(this, 71, new Intent(this, LiveService.class).setAction(ACTION_STOP), fl);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return b.setSmallIcon(getApplicationInfo().icon).setContentTitle("SkyGuardian · tempo reale")
            .setContentText("Velocità, altitudine e velocità verticale (GPS e barometro attivi)")
            .setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null, "Stop", stop).build()).build();
    }
}
