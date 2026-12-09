package it.skyguardian.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Misura dell'altitudine per il widget, avviata SOLO dal tocco (finestra lampo): servizio in primo piano
 * di tipo «location» con notifica, per 10/30/60 s, poi si chiude da solo. Stessi metodi del pannello
 * Posizione e Altitudine: GPS (quota s.l.m. di Android 14+ o geoide EGM96), barometro tarato sul METAR
 * più vicino e sul modello Open-Meteo, quota del terreno (DEM); media pesata con l'inverso delle varianze.
 */
public class AltitudeService extends Service implements SensorEventListener {
    static final String EXTRA_ID = "id", EXTRA_DURATION = "duration";
    private static final String CHANNEL = "skyguardian_measure";
    private static final int NOTIFICATION_ID = 4108;

    /** Stato della misura in corso, letto dal widget */
    static final class Live { volatile boolean computing; int widgetId; long t0; int durationS; int fixes; double lastAcc = Double.NaN; double pressure = Double.NaN; }
    static volatile Live live;
    private static volatile AltitudeService current;

    /** ⏹ dal widget: la misura finisce subito (stesso processo: il servizio è in esecuzione) */
    static void requestStop() {
        AltitudeService s = current;
        if (s != null) s.handler.post(s::finish);
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final List<double[]> fixes = new ArrayList<>();
    private final List<Double> pressures = new ArrayList<>();
    private TrackRecorder recorder;
    private SensorManager sensors;
    private PowerManager.WakeLock wakeLock;
    private boolean finishing;

    static void start(Context ctx, int widgetId, int seconds) {
        Intent i = new Intent(ctx, AltitudeService.class).putExtra(EXTRA_ID, widgetId).putExtra(EXTRA_DURATION, seconds);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        createChannel();
        Notification n = notification("Misura dell'altitudine in corso…");
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIFICATION_ID, n);
        if (live != null || intent == null) return START_NOT_STICKY;   // una misura alla volta
        Live l = new Live();
        l.widgetId = intent.getIntExtra(EXTRA_ID, 0);
        l.durationS = Math.max(5, Math.min(120, intent.getIntExtra(EXTRA_DURATION, 10)));
        l.t0 = System.currentTimeMillis();
        live = l;
        current = this;
        WidgetNet.BuildConfigInfo.init(this);

        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SkyGuardian:altitudine");
        wakeLock.acquire((l.durationS + 40) * 1000L);   // durata della misura + calcolo, poi rilasciato comunque

        recorder = new TrackRecorder(this, p -> {
            synchronized (fixes) { fixes.add(p); }
            Live x = live;
            if (x != null) { x.fixes++; x.lastAcc = p[3]; }
        });
        recorder.tag = "widget Altitudine";
        TrackRecorder.Options o = new TrackRecorder.Options();
        o.intervalMs = 1000;
        recorder.start(o);   // GPS spento: si misura solo col barometro
        sensors = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        Sensor baro = sensors != null ? sensors.getDefaultSensor(Sensor.TYPE_PRESSURE) : null;
        if (baro != null) sensors.registerListener(this, baro, SensorManager.SENSOR_DELAY_NORMAL);
        handler.post(tick);
        return START_NOT_STICKY;
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            Live l = live;
            if (l == null || finishing) return;
            long el = (System.currentTimeMillis() - l.t0) / 1000;
            AltitudeWidget.drawOne(AltitudeService.this, l.widgetId);
            if (el >= l.durationS) { finish(); return; }
            handler.postDelayed(this, 2000);
        }
    };

    @Override
    public void onSensorChanged(SensorEvent e) {
        if (e.sensor.getType() != Sensor.TYPE_PRESSURE) return;
        synchronized (pressures) { pressures.add((double) e.values[0]); }
        Live l = live;
        if (l != null) l.pressure = e.values[0];
    }
    @Override public void onAccuracyChanged(Sensor s, int a) { }

    private void finish() {
        if (finishing || live == null) return;
        finishing = true;
        handler.removeCallbacks(tick);
        live.computing = true;
        AltitudeWidget.drawOne(this, live.widgetId);
        if (recorder != null) recorder.shutdown();
        if (sensors != null) sensors.unregisterListener(this);
        final Live l = live;
        executor.execute(() -> {
            String json;
            try { json = compute(l).toString(); }
            catch (Exception e) { json = "{\"ok\":false,\"msg\":" + JSONObject.quote("Errore nel calcolo: " + e.getMessage()) + ",\"t\":" + System.currentTimeMillis() + "}"; }
            new WidgetPrefs(this, l.widgetId).setData(json, System.currentTimeMillis());
            live = null;
            handler.post(() -> {
                AltitudeWidget.drawOne(this, l.widgetId);
                if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
                if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
                stopSelf();
            });
        });
    }

    @Override
    public void onDestroy() {
        current = null;
        handler.removeCallbacks(tick);
        if (recorder != null) recorder.shutdown();
        if (sensors != null) sensors.unregisterListener(this);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        executor.shutdown();
        if (!finishing) live = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    // ---------------------------------------------------------------- calcolo (come altimeter.js)
    private JSONObject compute(Live l) throws Exception {
        long now = System.currentTimeMillis();
        List<AltitudeCalc.Fix> fx = new ArrayList<>();
        synchronized (fixes) {
            for (double[] p : fixes) fx.add(AltitudeCalc.Fix.of((long) p[0], p[1], p[2], p[3], p[6], p[7], p[8], p[10], p[11]));
        }
        double[] hpa;
        synchronized (pressures) { hpa = new double[pressures.size()]; for (int i = 0; i < hpa.length; i++) hpa[i] = pressures.get(i); }

        AltitudeCalc.Position pos = AltitudeCalc.averagePosition(fx);
        double lat = Double.NaN, lon = Double.NaN;
        if (pos != null) { lat = pos.lat; lon = pos.lon; }
        else {   // senza fix: ultima posizione nota (solo per scaricare il QNH della zona)
            Location last = lastKnown();
            if (last != null) { lat = last.getLatitude(); lon = last.getLongitude(); }
        }
        boolean needGeoid = false;
        for (AltitudeCalc.Fix f : fx) if (!AltitudeCalc.fin(f.msl)) { needGeoid = true; break; }
        double geoidN = Double.NaN, geoidSig = 3.0;
        if (needGeoid && AltitudeCalc.fin(lat)) {
            AltitudeCalc.GeoidGrid[] g = geoid(this);
            if (g != null) { geoidN = AltitudeCalc.geoidUndulation(g[0], g[1], lat, lon); geoidSig = AltitudeCalc.geoidSigma(g[0], lat, lon); }
        }
        AltitudeCalc.Gps gps = AltitudeCalc.gpsAltitude(fx, geoidN, geoidSig);
        AltitudeCalc.Pressure pres = AltitudeCalc.averagePressure(hpa);

        // fonti online di QNH e quota del terreno
        List<AltitudeCalc.QnhSource> sources = new ArrayList<>();
        JSONObject out = new JSONObject();
        boolean online = false;
        double demH = Double.NaN, demSlope = Double.NaN;
        if (AltitudeCalc.fin(lat)) {
            try {
                List<AltitudeCalc.Metar> ms = AltitudeCalc.nearestMetar(metars(lat, lon), lat, lon, now);
                if (!ms.isEmpty()) {
                    AltitudeCalc.Metar m = ms.get(0);
                    sources.add(new AltitudeCalc.QnhSource("metar", "METAR " + m.icao + " (" + Math.round(m.distKm) + " km)", m.altim, AltitudeCalc.metarQnhSigma(m), m.elev, m.temp, Double.NaN));
                    online = true;
                }
            } catch (Exception ignored) { }
            try {
                JSONObject c = new JSONObject(WidgetNet.get(String.format(Locale.ROOT,
                    "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f&current=pressure_msl,surface_pressure,temperature_2m&timeformat=unixtime", lat, lon), 8000)).getJSONObject("current");
                double q = c.optDouble("pressure_msl", Double.NaN);
                if (AltitudeCalc.fin(q)) { sources.add(new AltitudeCalc.QnhSource("model", "Modello Open-Meteo", q, 0.8, 0, Double.NaN, c.optDouble("temperature_2m", Double.NaN))); online = true; }
            } catch (Exception ignored) { }
            if (pos != null) {
                try {
                    double step = 60, dLat = step / 111320, dLon = step / (111320 * Math.cos(lat * Math.PI / 180));
                    double[] la = { lat, lat + dLat, lat - dLat, lat, lat }, lo = { lon, lon, lon, lon + dLon, lon - dLon };
                    StringBuilder a = new StringBuilder(), b = new StringBuilder();
                    for (int i = 0; i < 5; i++) { a.append(i > 0 ? "," : "").append(String.format(Locale.ROOT, "%.6f", la[i])); b.append(i > 0 ? "," : "").append(String.format(Locale.ROOT, "%.6f", lo[i])); }
                    JSONArray e = new JSONObject(WidgetNet.get("https://api.open-meteo.com/v1/elevation?latitude=" + a + "&longitude=" + b, 8000)).getJSONArray("elevation");
                    demH = e.optDouble(0, Double.NaN);
                    demSlope = AltitudeCalc.demSlope(e.optDouble(0), e.optDouble(1), e.optDouble(2), e.optDouble(3), e.optDouble(4), step);
                    online = true;
                } catch (Exception ignored) { }
            }
        }

        List<AltitudeCalc.Estimate> used = new ArrayList<>();
        if (gps != null) used.add(gps);
        List<AltitudeCalc.Baro> baros = new ArrayList<>();
        if (pres != null) for (AltitudeCalc.QnhSource s : sources) baros.add(AltitudeCalc.baroEstimate(pres, s, AltitudeCalc.SENSOR_SIGMA));
        AltitudeCalc.Estimate baro = AltitudeCalc.combineBaro(baros);
        if (baro != null) used.add(baro);
        AltitudeCalc.Estimate dem = null;
        if (AltitudeCalc.fin(demH) && pos != null) {
            dem = new AltitudeCalc.Estimate("dem", demH, AltitudeCalc.hypot(5, (AltitudeCalc.fin(demSlope) ? demSlope : 0) * pos.sigma));
            used.add(dem);
        }
        AltitudeCalc.Result r = AltitudeCalc.combine(used);

        out.put("t", now).put("dur", l.durationS).put("online", online).put("ok", r != null);
        if (r != null) {
            out.put("h", r.h).put("sigma", r.sigma).put("agreement", r.agreement).put("n", r.n).put("inflation", r.inflation);
        } else {
            out.put("msg", fx.isEmpty() && pres == null ? "Nessun fix GPS e nessun barometro: riprova all'aperto con il GPS attivo."
                : fx.isEmpty() ? "Nessun fix GPS e nessun QNH disponibile (serve la rete): riprova all'aperto."
                : "Nessuna quota calcolabile: riprova con una durata più lunga.");
        }
        if (pos != null) out.put("lat", pos.lat).put("lon", pos.lon).put("posSigma", pos.sigma).put("nFix", pos.n);
        else if (AltitudeCalc.fin(lat)) out.put("approxLat", lat).put("approxLon", lon);
        if (gps != null) out.put("gps", new JSONObject().put("h", gps.h).put("sigma", gps.sigma).put("w", w(r, "gps"))
            .put("sats", gps.satsUsed).put("l5", gps.satsL5).put("vAcc", gps.medV).put("native", gps.nativeMsl).put("n", gps.n));
        if (pres != null) {
            JSONObject b = new JSONObject().put("p", pres.p).put("n", pres.n);
            if (baro != null) b.put("h", baro.h).put("sigma", baro.sigma).put("w", w(r, "baro"));
            JSONArray qs = new JSONArray();
            for (AltitudeCalc.Baro e : baros) qs.put(new JSONObject().put("label", e.src.label).put("qnh", e.src.qnh).put("sigma", e.src.sigma).put("h", e.h).put("corr", e.corrected));
            b.put("sources", qs);
            if (gps != null) {
                double k = AltitudeCalc.metersPerHpa(pres.p, 1013.25);
                b.put("qnhGps", AltitudeCalc.qnhFrom(pres.p, gps.h)).put("qnhGpsSigma", AltitudeCalc.hypot(gps.sigma / k, AltitudeCalc.SENSOR_SIGMA));
            }
            out.put("baro", b);
        }
        if (dem != null) out.put("dem", new JSONObject().put("h", dem.h).put("sigma", dem.sigma).put("w", w(r, "dem")).put("slope", demSlope));
        return out;
    }

    private static double w(AltitudeCalc.Result r, String id) {
        Double v = r != null ? r.weights.get(id) : null;
        return v != null ? v : 0;
    }

    private Location lastKnown() {
        try {
            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            Location best = null;
            for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER }) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
            return best;
        } catch (SecurityException | IllegalArgumentException e) { return null; }
    }

    static List<AltitudeCalc.Metar> metars(double lat, double lon) throws Exception {
        double r = 1.5;
        String url = String.format(Locale.ROOT, "https://aviationweather.gov/api/data/metar?bbox=%.2f,%.2f,%.2f,%.2f&format=json", lat - r, lon - r * 1.3, lat + r, lon + r * 1.3);
        String body = WidgetNet.get(url, 8000).trim();
        List<AltitudeCalc.Metar> list = new ArrayList<>();
        if (!body.startsWith("[")) return list;
        JSONArray a = new JSONArray(body);
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null) continue;
            AltitudeCalc.Metar m = new AltitudeCalc.Metar();
            m.icao = o.optString("icaoId", "?");
            m.lat = o.optDouble("lat", Double.NaN); m.lon = o.optDouble("lon", Double.NaN);
            m.elev = o.optDouble("elev", 0); m.altim = o.optDouble("altim", Double.NaN);
            m.temp = o.isNull("temp") ? Double.NaN : o.optDouble("temp", Double.NaN);
            m.obsTime = o.optDouble("obsTime", Double.NaN);
            list.add(m);
        }
        return list;
    }

    // ---------------------------------------------------------------- geoide (assets/public/geoid.js)
    private static AltitudeCalc.GeoidGrid[] geoidCache;
    static synchronized AltitudeCalc.GeoidGrid[] geoid(Context ctx) {
        if (geoidCache != null) return geoidCache;
        try (InputStream in = ctx.getAssets().open("public/geoid.js"); ByteArrayOutputStream bo = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            String s = bo.toString("UTF-8");
            JSONObject j = new JSONObject(s.substring(s.indexOf('{'), s.lastIndexOf('}') + 1));
            geoidCache = new AltitudeCalc.GeoidGrid[] { grid(j.optJSONObject("regional")), grid(j.optJSONObject("global")) };
        } catch (Exception e) { geoidCache = null; }
        return geoidCache;
    }
    private static AltitudeCalc.GeoidGrid grid(JSONObject o) {
        if (o == null) return null;
        AltitudeCalc.GeoidGrid g = new AltitudeCalc.GeoidGrid();
        g.lat0 = o.optDouble("lat0"); g.lon0 = o.optDouble("lon0"); g.step = o.optDouble("step"); g.nlat = o.optInt("nlat"); g.nlon = o.optInt("nlon");
        byte[] b = Base64.decode(o.optString("dm"), Base64.DEFAULT);
        ByteBuffer bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        g.dm = new short[b.length / 2];
        bb.asShortBuffer().get(g.dm);
        return g;
    }

    // ---------------------------------------------------------------- notifica
    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Misura dell'altitudine", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Visibile solo durante una misura avviata dal widget Altitudine");
            nm.createNotificationChannel(ch);
        }
    }

    @SuppressWarnings("deprecation")
    private Notification notification(String text) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return b.setSmallIcon(getApplicationInfo().icon).setContentTitle("SkyGuardian · altitudine").setContentText(text)
            .setOngoing(true).setOnlyAlertOnce(true).build();
    }
}
