package it.skyguardian.app;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.RequiresApi;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * GPS + barometro per il percorso. Intervallo e distanza minima come da impostazioni; con
 * «tracciamento GNSS completo» (Android 12+) il chip GNSS non fa pause per risparmiare energia.
 * Usato dal plugin (solo primo piano) oppure dal servizio TrackingService (anche ad app chiusa).
 */
final class TrackRecorder implements SensorEventListener {
    interface FixSink { void onFix(double[] p); }
    interface BeatSink { void onBeat(long[] b); }
    interface SignalSink { void onSignal(String line); }
    private static final long BEAT_MS = 5000;

    static final class Options {
        long intervalMs = 1000;
        float minDistanceM = 0;
        boolean fullGnss = false;
        boolean accel = false;   // in volo: accelerometro acceso, media tra un fix e l'altro nel punto
        boolean fused = true;    // anche il Fused Location Provider (se ci sono i Google Play Services)
        boolean signal = false;  // anche la cella in uso (copertura lungo il percorso)
        long signalMs = 10000;   // ogni quanto: 10 s, oppure l'intervallo delle antenne se si registrano insieme
        boolean sensors = true;  // barometro (il rilevamento delle antenne non ne ha bisogno)
    }

    // ---------------------------------------------------------------- Fused Location Provider (Google Play Services)
    private com.google.android.gms.location.FusedLocationProviderClient fusedClient;
    private com.google.android.gms.location.LocationCallback fusedCallback;
    private volatile long lastGpsFixAt = 0;

    private void startFused(Options o) {
        int ok = com.google.android.gms.common.GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context);
        if (ok != com.google.android.gms.common.ConnectionResult.SUCCESS) { log(tag + ": Fused non disponibile (Google Play Services: " + ok + "), solo GPS"); return; }
        fusedClient = com.google.android.gms.location.LocationServices.getFusedLocationProviderClient(context);
        com.google.android.gms.location.LocationRequest req = new com.google.android.gms.location.LocationRequest.Builder(
                com.google.android.gms.location.Priority.PRIORITY_HIGH_ACCURACY, Math.max(500L, o.intervalMs))
            .setMinUpdateIntervalMillis(Math.max(250L, o.intervalMs / 2)).setWaitForAccurateLocation(false).build();
        fusedCallback = new com.google.android.gms.location.LocationCallback() {
            @Override public void onLocationResult(com.google.android.gms.location.LocationResult r) {
                for (Location l : r.getLocations()) onFused(l);
            }
        };
        fusedClient.requestLocationUpdates(req, fusedCallback, Looper.getMainLooper())
            .addOnSuccessListener(v -> log(tag + ": Fused avviato"))
            .addOnFailureListener(e -> log(tag + ": Fused rifiutato: " + e));
        // l'ultima posizione nota (se recente) compare subito, come in Maps
        fusedClient.getLastLocation().addOnSuccessListener(l -> {
            if (l == null) return;
            long age = Build.VERSION.SDK_INT >= 17 ? (android.os.SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1000000L : 0;
            if (age < 30000) onFused(l);
        });
    }
    private void stopFused() {
        if (fusedClient != null && fusedCallback != null) { try { fusedClient.removeLocationUpdates(fusedCallback); } catch (Throwable ignored) { } }
        fusedClient = null; fusedCallback = null;
    }
    /** Il GPS resta la fonte principale: le posizioni Fused servono solo mentre il GPS non ne dà (avvio, al chiuso) */
    private void onFused(Location l) {
        if (!running || android.os.SystemClock.elapsedRealtime() - lastGpsFixAt < 2500) return;
        handle(l, 2);
    }
    private AccelSensor accelSensor;

    private final Context context;
    private final FixSink sink;
    private final LocationManager locationManager;
    private final SensorManager sensorManager;
    private final Sensor pressureSensor;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private LocationListener listener;
    private Object gnssStatusCallback, gnssMeasurementsCallback, altitudeConverter;
    private volatile float lastPressure = Float.NaN;
    private volatile int satsUsed = -1, satsL5 = -1, satsVisible = -1;
    // Vitalità del GNSS (elapsedRealtime): ultimo aggiornamento dei satelliti, ultimo fix, motore acceso/fermato
    private volatile long lastGnssAt = 0, lastFixAt = 0;
    private volatile int gnssRunning = -1;
    private BeatSink beatSink;
    private final Handler beatHandler = new Handler(Looper.getMainLooper());
    private final Runnable beatTask = new Runnable() {
        @Override public void run() {
            if (!running || beatSink == null) return;
            boolean gpsOn = false;
            try { gpsOn = locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) { }
            long now = android.os.SystemClock.elapsedRealtime();
            beatSink.onBeat(new long[] {
                System.currentTimeMillis(), now, android.os.SystemClock.uptimeMillis(),
                satsVisible, satsUsed, gpsOn ? 1 : 0, PowerInfo.screenOn(context) ? 1 : 0,
                PowerInfo.ignoringBatteryOptimizations(context) ? 1 : 0, PowerInfo.saverLevel(context),
                lastGnssAt > 0 ? now - lastGnssAt : -1,          // età dell'ultimo aggiornamento dei satelliti (ms)
                lastFixAt > 0 ? now - lastFixAt : -1,            // età dell'ultimo fix GPS ricevuto (ms)
                gnssRunning,                                     // 1 motore GNSS avviato, 0 fermato, -1 non noto
                PowerInfo.locationPowerSaveMode(context) });     // limiti del GPS imposti dal risparmio energetico
            if (signalSink != null && signalOn && (signalAt == 0 || now - signalAt >= signalMs - BEAT_MS / 2)) try {
                signalAt = now;
                CellReader.get(context).read(4000, r -> { if (running && signalSink != null) signalSink.onSignal(CellCalc.trackLine(r.scan)); });
            } catch (Throwable e) { log(tag + ": segnale non letto: " + e); }
            beatHandler.postDelayed(this, BEAT_MS);
        }
    };

    /** Battiti indipendenti dal GPS: servono a distinguere «app sospesa» da «GPS senza segnale». */
    void setBeatSink(BeatSink s) { beatSink = s; }
    private SignalSink signalSink;
    private boolean signalOn;
    private long signalAt, signalMs = 10000;
    /** Segnale della rete mobile lungo il percorso (se scelto nelle impostazioni) */
    void setSignalSink(SignalSink s) { signalSink = s; }
    private volatile boolean running = false;
    private volatile boolean fullGnssActive = false;

    TrackRecorder(Context context, FixSink sink) {
        this.context = context.getApplicationContext();
        this.sink = sink;
        locationManager = (LocationManager) this.context.getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) this.context.getSystemService(Context.SENSOR_SERVICE);
        pressureSensor = sensorManager != null ? sensorManager.getDefaultSensor(Sensor.TYPE_PRESSURE) : null;
    }

    boolean isRunning() { return running; }
    boolean isFullGnssActive() { return fullGnssActive; }

    // ---------------------------------------------------------------- registro GPS (diagnostica nel pannello)
    private static final java.util.ArrayDeque<String> LOG = new java.util.ArrayDeque<>();
    /** Una riga nel registro (ultime 40), con l'ora */
    static void log(String msg) {
        String line = new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.ITALY).format(new java.util.Date()) + " " + msg;
        synchronized (LOG) { LOG.addLast(line); while (LOG.size() > 40) LOG.removeFirst(); }
    }
    static String[] logLines() { synchronized (LOG) { return LOG.toArray(new String[0]); } }
    /** Nome nel registro: anteprima, percorso, widget, altitudine… */
    String tag = "GPS";
    private boolean firstFixLogged;

    /** Motivo dell'ultimo avvio fallito: "" (nessuno), "disabled" (posizione spenta), "coarse" (solo posizione approssimativa), "permission", altro */
    volatile String lastError = "";

    static boolean hasFine(Context c) {
        return Build.VERSION.SDK_INT < 23 || c.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }
    static boolean hasCoarse(Context c) {
        return Build.VERSION.SDK_INT < 23 || c.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** @return false se il GPS è spento o manca il permesso (il motivo in lastError) */
    boolean start(Options o) {
        if (running) { log(tag + ": già attivo"); return true; }
        log(tag + ": avvio (intervallo " + o.intervalMs + " ms)");
        if (locationManager == null) { lastError = "no_manager"; log(tag + ": LocationManager assente"); return false; }
        if (!hasFine(context)) { lastError = hasCoarse(context) ? "coarse" : "permission"; log(tag + ": permesso " + lastError); return false; }   // il GPS richiede la posizione precisa
        if (!locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) { lastError = "disabled"; log(tag + ": posizione disattivata"); return false; }
        listener = new LocationListener() {
            @Override public void onLocationChanged(Location location) { lastGpsFixAt = android.os.SystemClock.elapsedRealtime(); handle(location, 1); }
            @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
            @Override public void onProviderEnabled(String provider) { }
            @Override public void onProviderDisabled(String provider) { }
        };
        try {
            locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, Math.max(250L, o.intervalMs), Math.max(0f, o.minDistanceM), listener, Looper.getMainLooper());
        } catch (Throwable e) {
            listener = null;
            lastError = e instanceof SecurityException ? "permission: " + e.getMessage() : "requestLocationUpdates: " + e;
            log(tag + ": GPS rifiutato: " + lastError);
            return false;
        }
        lastError = "";
        firstFixLogged = false;
        log(tag + ": GPS richiesto ad Android");
        // in parallelo il Fused Location Provider di Google (come Maps): posizione subito, anche al chiuso
        try { if (o.fused) startFused(o); } catch (Throwable e) { log(tag + ": Fused non avviato: " + e); }
        // le parti accessorie non devono mai impedire al GPS di funzionare: un errore qui resta solo nella diagnostica
        try { if (Build.VERSION.SDK_INT >= 24) registerGnssStatus(); } catch (Throwable e) { lastError = "stato satelliti: " + e; }
        try { if (o.fullGnss && Build.VERSION.SDK_INT >= 31) registerFullTracking(); } catch (Throwable e) { lastError = "GNSS completo: " + e; }
        try { if (o.sensors && pressureSensor != null) sensorManager.registerListener(this, pressureSensor, SensorManager.SENSOR_DELAY_NORMAL); } catch (Throwable e) { lastError = "barometro: " + e; }
        try {
            if (o.accel) { if (accelSensor == null) accelSensor = new AccelSensor(context); accelSensor.start(); }
            else if (accelSensor != null) accelSensor.stop();
        } catch (Throwable e) { lastError = "accelerometro: " + e; }
        running = true;
        signalOn = o.signal && CellReader.available(context);
        signalMs = o.signalMs; signalAt = 0;
        beatHandler.removeCallbacks(beatTask);
        if (beatSink != null) beatHandler.post(beatTask);
        return true;
    }

    void stop() {
        if (running) log(tag + ": fermato");
        running = false;
        stopFused();
        beatHandler.removeCallbacks(beatTask);
        if (listener != null) {
            try { locationManager.removeUpdates(listener); } catch (Exception ignored) { }
            listener = null;
        }
        if (Build.VERSION.SDK_INT >= 24 && gnssStatusCallback != null) {
            try { locationManager.unregisterGnssStatusCallback((GnssStatus.Callback) gnssStatusCallback); } catch (Exception ignored) { }
            gnssStatusCallback = null;
        }
        if (Build.VERSION.SDK_INT >= 24 && gnssMeasurementsCallback != null) {
            try { locationManager.unregisterGnssMeasurementsCallback((android.location.GnssMeasurementsEvent.Callback) gnssMeasurementsCallback); } catch (Exception ignored) { }
            gnssMeasurementsCallback = null;
        }
        fullGnssActive = false;
        if (sensorManager != null) sensorManager.unregisterListener(this);
        if (accelSensor != null) accelSensor.stop();
    }

    void shutdown() {
        stop();
        executor.shutdownNow();
    }

    @RequiresApi(24)
    private void registerGnssStatus() {
        GnssStatus.Callback cb = new GnssStatus.Callback() {
            @Override
            public void onSatelliteStatusChanged(GnssStatus status) {
                int used = 0, l5 = 0;
                for (int i = 0; i < status.getSatelliteCount(); i++) {
                    if (!status.usedInFix(i)) continue;
                    used++;
                    if (Build.VERSION.SDK_INT >= 26 && status.hasCarrierFrequencyHz(i)) {
                        float f = status.getCarrierFrequencyHz(i);
                        if (f > 1.15e9f && f < 1.20e9f) l5++;
                    }
                }
                satsUsed = used; satsL5 = l5; satsVisible = status.getSatelliteCount();
                lastGnssAt = android.os.SystemClock.elapsedRealtime();
            }
            @Override public void onStarted() { gnssRunning = 1; log(tag + ": motore GNSS avviato"); }
            @Override public void onStopped() { gnssRunning = 0; satsUsed = 0; log(tag + ": motore GNSS fermato"); }
        };
        try {
            locationManager.registerGnssStatusCallback(cb, new Handler(Looper.getMainLooper()));
            gnssStatusCallback = cb;
        } catch (SecurityException ignored) { }
    }

    // Misure GNSS con "full tracking": il chip resta sempre acceso (niente duty cycling)
    @RequiresApi(31)
    private void registerFullTracking() {
        try {
            android.location.GnssMeasurementsEvent.Callback cb = new android.location.GnssMeasurementsEvent.Callback() { };
            android.location.GnssMeasurementRequest req = new android.location.GnssMeasurementRequest.Builder().setFullTracking(true).build();
            fullGnssActive = locationManager.registerGnssMeasurementsCallback(req, executor, cb);
            if (fullGnssActive) gnssMeasurementsCallback = cb;
        } catch (Exception e) {
            fullGnssActive = false;
        }
    }

    /** Diagnostica per «in attesa del GPS»: satelliti visti/usati, età di satelliti e fix, scarto orologio */
    private volatile long clockOffsetMs = 0;
    long[] diagnostics() {
        long now = android.os.SystemClock.elapsedRealtime();
        boolean gpsOn = false;
        try { gpsOn = locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER); } catch (Exception ignored) { }
        return new long[] { gpsOn ? 1 : 0, satsVisible, satsUsed, lastGnssAt > 0 ? now - lastGnssAt : -1, lastFixAt > 0 ? now - lastFixAt : -1, gnssRunning, clockOffsetMs };
    }

    private void handle(Location location, final int src) {
        if (!running) return;
        if (!firstFixLogged) { firstFixLogged = true; log(tag + ": prima posizione da " + (src == 1 ? "GPS" : "Fused (" + location.getProvider() + ")") + (location.hasAccuracy() ? ", ±" + Math.round(location.getAccuracy()) + " m" : "")); }
        lastFixAt = android.os.SystemClock.elapsedRealtime();
        final Location loc = new Location(location);
        // Ora del punto sull'orologio del telefono: età del fix (orologio monotono) sottratta all'ora attuale.
        // L'ora GPS (getTime) può differire dall'orologio del telefono di secondi o minuti: in quel caso ogni fix
        // sembrava «vecchio» e l'app restava in attesa del segnale. Lo scarto resta nella diagnostica.
        long ageMs = Build.VERSION.SDK_INT >= 17 ? Math.max(0, (android.os.SystemClock.elapsedRealtimeNanos() - loc.getElapsedRealtimeNanos()) / 1000000L) : 0;
        if (ageMs > 60000) ageMs = 0;
        final long deviceTime = System.currentTimeMillis() - ageMs;
        clockOffsetMs = loc.getTime() - deviceTime;
        final float pressure = lastPressure;
        final double[] acc = accelSensor != null && accelSensor.isOn() ? accelSensor.filter.take() : null;
        final int used = satsUsed, l5 = satsL5;
        executor.execute(() -> {
            double[] p = new double[TrackStore.FIELDS];
            p[0] = deviceTime;
            p[1] = loc.getLatitude();
            p[2] = loc.getLongitude();
            p[3] = loc.hasAccuracy() ? loc.getAccuracy() : Double.NaN;
            p[4] = loc.hasSpeed() ? loc.getSpeed() : Double.NaN;
            p[5] = (Build.VERSION.SDK_INT >= 26 && loc.hasSpeedAccuracy()) ? loc.getSpeedAccuracyMetersPerSecond() : Double.NaN;
            p[6] = Double.NaN;
            if (Build.VERSION.SDK_INT >= 34 && loc.hasAltitude()) p[6] = msl(loc);
            p[7] = loc.hasAltitude() ? loc.getAltitude() : Double.NaN;
            p[8] = (Build.VERSION.SDK_INT >= 26 && loc.hasVerticalAccuracy()) ? loc.getVerticalAccuracyMeters() : Double.NaN;
            p[9] = pressure;
            p[10] = used >= 0 ? used : Double.NaN;
            p[11] = l5 >= 0 ? l5 : Double.NaN;
            p[12] = loc.hasBearing() ? loc.getBearing() : Double.NaN;
            p[13] = acc != null ? acc[0] : Double.NaN;
            p[14] = acc != null ? acc[1] : Double.NaN;
            p[15] = src;   // 1 GPS, 2 Fused (rete/Wi-Fi o misto)
            if (running) sink.onFix(p);
        });
    }

    @RequiresApi(34)
    private double msl(Location loc) {
        try {
            if (altitudeConverter == null) altitudeConverter = new android.location.altitude.AltitudeConverter();
            ((android.location.altitude.AltitudeConverter) altitudeConverter).addMslAltitudeToLocation(context, loc);
            return loc.hasMslAltitude() ? loc.getMslAltitudeMeters() : Double.NaN;
        } catch (Exception e) {
            return Double.NaN;
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event.sensor.getType() == Sensor.TYPE_PRESSURE) lastPressure = event.values[0];
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) { }
}
