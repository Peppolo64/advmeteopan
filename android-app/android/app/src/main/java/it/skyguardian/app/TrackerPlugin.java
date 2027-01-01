package it.skyguardian.app;

import android.Manifest;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Pannello «GPS Tracking».
 * - anteprima della velocità: GPS solo a pannello aperto e app in primo piano;
 * - percorso senza background: GPS solo con l'app in primo piano (i periodi ad app chiusa restano vuoti);
 * - percorso con «Esegui in background»: servizio TrackingService con notifica, Pausa e Ferma.
 * Pausa: GPS spento finché non si riprende.
 */
@CapacitorPlugin(
    name = "Tracker",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class TrackerPlugin extends Plugin {
    private static TrackerPlugin instance;
    private TrackRecorder foregroundRecorder;   // percorso senza background
    private TrackRecorder previewRecorder;      // velocità istantanea a pannello aperto (non registrata)
    private TrackRecorder.Options foregroundOptions;

    @Override
    public void load() {
        instance = this;
        TrackStore.init(getContext().getFilesDir());
        TrackStore.setListener(p -> notifyListeners("point", pointJs(p)));
    }

    static void notifyEvent(String event, String reason) {
        TrackerPlugin p = instance;
        if (p != null) p.notifyListeners(event, new JSObject().put("reason", reason));
    }

    /**
     * Permesso per il GPS: si controlla direttamente con Android (posizione precisa). Lo stato «alias» di Capacitor
     * poteva risultare non concesso pur con il permesso dato: la richiesta che ne seguiva non mostrava nessuna
     * finestra (il permesso c'è già) e la chiamata restava in sospeso per sempre, con il GPS mai avviato.
     */
    private boolean hasLocation() { return TrackRecorder.hasFine(getContext()); }

    // ---------- stato, batteria e impostazioni di sistema ----------
    private JSObject power() {
        Context ctx = getContext();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        JSObject r = new JSObject();
        r.put("ignoringBatteryOptimizations", PowerInfo.ignoringBatteryOptimizations(ctx));
        r.put("backgroundRestricted", PowerInfo.backgroundRestricted(ctx));   // Samsung: «Consenti attività in background» spento
        r.put("powerSaveMode", pm.isPowerSaveMode());
        r.put("saverLevel", PowerInfo.saverLevel(ctx));                          // 0 spento, 1 standard, 2 massimo (se riconosciuto)
        r.put("saverMaxKey", PowerInfo.maxKey(ctx));
        r.put("locationPowerSaveMode", PowerInfo.locationPowerSaveMode(ctx));
        r.put("manufacturer", Build.MANUFACTURER);
        r.put("model", Build.MODEL);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("fullGnssSupported", Build.VERSION.SDK_INT >= 31);
        r.put("notifications", Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED);
        return r;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = power();
        r.put("active", TrackStore.isActive());
        r.put("paused", TrackStore.isPaused());
        r.put("background", TrackStore.isBackground());
        r.put("startedAt", TrackStore.startedAt());
        r.put("count", TrackStore.size());
        r.put("settings", TrackStore.settings());
        r.put("locationPermission", hasLocation());
        call.resolve(r);
    }

    @PluginMethod
    public void powerStatus(PluginCall call) { call.resolve(power()); }

    // Batteria dell'app: apre la scheda dell'app, dove si sceglie Senza restrizioni / Ottimizzata / Con restrizioni
    // (nessun riquadro automatico: la scelta resta all'utente e si può tornare a «Ottimizzata» quando si vuole)
    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        openAppSettings(call);
    }

    // Schermata del risparmio energetico (su Samsung: Batteria → Risparmio energetico)
    @PluginMethod
    public void openBatterySaverSettings(PluginCall call) {
        String[] actions = { Settings.ACTION_BATTERY_SAVER_SETTINGS, Intent.ACTION_POWER_USAGE_SUMMARY, Settings.ACTION_SETTINGS };
        for (String action : actions) {
            try {
                Intent i = new Intent(action);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
                return;
            } catch (Exception ignored) { }
        }
        call.reject("Impossibile aprire le impostazioni del risparmio energetico");
    }

    // Schermata dell'app nelle impostazioni (Batteria → Senza restrizioni, Consenti attività in background)
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Impossibile aprire le impostazioni: " + e.getMessage());
        }
    }

    // ---------- Anteprima (solo primo piano) ----------
    @PluginMethod
    public void startPreview(PluginCall call) {
        TrackRecorder.log("pagina: richiesta anteprima (" + call.getInt("hz", 1) + " Hz), posizione precisa " + (hasLocation() ? "sì" : "no"));
        if (!hasLocation()) { requestPermissionForAlias("location", call, "previewPermission"); return; }
        doStartPreview(call);
    }

    @PermissionCallback
    private void previewPermission(PluginCall call) {
        if (hasLocation()) doStartPreview(call); else call.reject(TrackRecorder.hasCoarse(getContext()) ? "Serve la posizione PRECISA (ora è approssimativa): Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → «Usa posizione precisa»" : "Permesso di posizione negato");
    }

    private volatile String previewError = "";
    private void doStartPreview(PluginCall call) {
        try { doStartPreviewInner(call); }
        catch (Throwable e) {   // mai un'anteprima muta: l'errore va alla diagnostica e alla pagina
            previewError = e.toString();
            previewWanted = true;
            retryHandler.removeCallbacks(previewRetry);
            retryHandler.postDelayed(previewRetry, 3000);
            call.resolve(new JSObject().put("gps", false).put("error", previewError));
        }
    }
    private void doStartPreviewInner(PluginCall call) {
        if (previewRecorder == null) { previewRecorder = new TrackRecorder(getContext(), p -> notifyListeners("fix", pointJs(p))); previewRecorder.tag = "anteprima"; }
        // frequenza scelta nel riquadro (1/2/3 Hz): il GPS la usa se il telefono la supporta (spesso massimo 1 Hz)
        int hz = Math.max(1, Math.min(3, call.getInt("hz", 1)));
        previewRecorder.stop();
        TrackRecorder.Options o = new TrackRecorder.Options();
        o.intervalMs = 1000 / hz;
        boolean ok = previewRecorder.start(o);
        // se non parte (posizione spenta, permesso…) si riprova ogni 3 s finché il pannello è aperto
        previewWanted = true;
        previewOptions = o;
        retryHandler.removeCallbacks(previewRetry);
        if (!ok) retryHandler.postDelayed(previewRetry, 3000);
        call.resolve(new JSObject().put("gps", ok));
    }

    /** Fonte della velocità scelta nell'app (auto / doppler / position): la usano anche i widget */
    @PluginMethod
    public void setSpeedSource(PluginCall call) {
        WidgetPrefs.prefs(getContext()).edit().putString("speed.src", call.getString("src", "auto")).apply();
        call.resolve();
    }

    /** Diagnostica del GPS (anteprima o percorso in primo piano) e limiti del risparmio energetico */
    @PluginMethod
    public void gpsDiagnostics(PluginCall call) {
        // il pannello è aperto (lo dice la pagina) ma l'anteprima non è attiva: la si avvia da qui
        if (Boolean.TRUE.equals(call.getBoolean("ensure", false)) && !previewWanted && hasLocation()) {
            TrackRecorder.log("diagnostica: anteprima non richiesta dalla pagina, avvio diretto");
            previewWanted = true;
            if (previewRecorder == null) { previewRecorder = new TrackRecorder(getContext(), p -> notifyListeners("fix", pointJs(p))); previewRecorder.tag = "anteprima"; }
            previewOptions = new TrackRecorder.Options();
            previewOptions.intervalMs = 1000 / Math.max(1, Math.min(3, call.getInt("hz", 1)));
            retryHandler.removeCallbacks(previewRetry);
            retryHandler.post(previewRetry);
        }
        TrackRecorder r = previewRecorder != null && previewRecorder.isRunning() ? previewRecorder : foregroundRecorder;
        JSObject o = new JSObject();
        if (r == null) r = previewRecorder;
        if (r != null) {
            long[] d = r.diagnostics();
            o.put("gpsOn", d[0] == 1).put("satsVisible", d[1]).put("satsUsed", d[2]).put("gnssAgeMs", d[3]).put("fixAgeMs", d[4]).put("gnssRunning", d[5]).put("clockOffsetMs", d[6]);
        }
        o.put("running", r != null && r.isRunning());
        JSArray lg = new JSArray();
        for (String l : TrackRecorder.logLines()) lg.put(l);
        o.put("log", lg);
        o.put("fine", TrackRecorder.hasFine(getContext())).put("coarse", TrackRecorder.hasCoarse(getContext()));
        o.put("previewWanted", previewWanted);
        o.put("previewExists", previewRecorder != null);
        String err = previewError.isEmpty() ? (previewRecorder != null ? previewRecorder.lastError : "") : previewError;
        o.put("lastError", err);
        try { o.put("providerEnabled", ((android.location.LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE)).isProviderEnabled(android.location.LocationManager.GPS_PROVIDER)); } catch (Exception ignored) { }
        o.put("powerSaveMode", ((PowerManager) getContext().getSystemService(Context.POWER_SERVICE)).isPowerSaveMode());
        o.put("saverLevel", PowerInfo.saverLevel(getContext()));
        o.put("locationPowerSaveMode", PowerInfo.locationPowerSaveMode(getContext()));
        o.put("location", hasLocation());
        try { o.put("capacitorLocation", String.valueOf(getPermissionState("location"))); } catch (Exception ignored) { }
        call.resolve(o);
    }

    private volatile boolean previewWanted;
    private TrackRecorder.Options previewOptions;
    private final android.os.Handler retryHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable previewRetry = new Runnable() {
        @Override public void run() {
            if (!previewWanted) return;
            try {
                if (previewRecorder == null) { previewRecorder = new TrackRecorder(getContext(), p -> notifyListeners("fix", pointJs(p))); previewRecorder.tag = "anteprima"; }
                if (previewRecorder.isRunning()) return;
                if (previewOptions == null) previewOptions = new TrackRecorder.Options();
                if (previewRecorder.start(previewOptions)) { previewError = ""; return; }
            } catch (Throwable e) { previewError = e.toString(); }
            retryHandler.postDelayed(this, 3000);
        }
    };

    @PluginMethod
    public void stopPreview(PluginCall call) {
        TrackRecorder.log("pagina: anteprima spenta");
        previewWanted = false;
        retryHandler.removeCallbacks(previewRetry);
        if (previewRecorder != null) previewRecorder.stop();
        call.resolve();
    }

    // ---------- Barometro per l'altitudine istantanea (solo a pannello aperto) ----------
    private android.hardware.SensorManager baroManager;
    private android.hardware.SensorEventListener baroListener;
    private final android.os.Handler baroHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable baroTick;
    private double baroSum = 0;
    private int baroN = 0;

    /** Media delle letture del barometro emessa 1/2/3 volte al secondo (evento «baro»: t, hPa, n) */
    @PluginMethod
    public void startBaro(PluginCall call) {
        stopBaroSensor();
        int hz = Math.max(1, Math.min(3, call.getInt("hz", 1)));
        baroManager = (android.hardware.SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        android.hardware.Sensor s = baroManager != null ? baroManager.getDefaultSensor(android.hardware.Sensor.TYPE_PRESSURE) : null;
        if (s == null) { call.resolve(new JSObject().put("barometer", false)); return; }
        baroListener = new android.hardware.SensorEventListener() {
            @Override public void onSensorChanged(android.hardware.SensorEvent e) { synchronized (TrackerPlugin.this) { baroSum += e.values[0]; baroN++; } }
            @Override public void onAccuracyChanged(android.hardware.Sensor x, int a) { }
        };
        baroManager.registerListener(baroListener, s, android.hardware.SensorManager.SENSOR_DELAY_UI);
        final long period = 1000 / hz;
        baroTick = new Runnable() {
            @Override public void run() {
                double sum; int n;
                synchronized (TrackerPlugin.this) { sum = baroSum; n = baroN; baroSum = 0; baroN = 0; }
                if (n > 0) notifyListeners("baro", new JSObject().put("t", System.currentTimeMillis()).put("hPa", sum / n).put("n", n));
                baroHandler.postDelayed(this, period);
            }
        };
        baroHandler.postDelayed(baroTick, period);
        call.resolve(new JSObject().put("barometer", true));
    }

    // ---------- Accelerometro (solo in volo, a pannello aperto): evento «accel» 1/2/3 volte al secondo ----------
    private AccelSensor accel;
    private Runnable accelTick;
    @PluginMethod
    public void startAccel(PluginCall call) {
        stopAccelSensor();
        if (accel == null) accel = new AccelSensor(getContext());
        if (!accel.available()) { call.resolve(new JSObject().put("accelerometer", false)); return; }
        accel.start();
        final long period = 1000 / Math.max(1, Math.min(3, call.getInt("hz", 1)));
        accelTick = new Runnable() {
            @Override public void run() {
                double[] a = accel.filter.take();
                if (a[6] > 0) notifyListeners("accel", new JSObject().put("t", System.currentTimeMillis()).put("n", a[0]).put("dyn", a[1]).put("vert", a[2]).put("hor", a[3]).put("min", a[4]).put("max", a[5]));
                baroHandler.postDelayed(this, period);
            }
        };
        baroHandler.postDelayed(accelTick, period);
        call.resolve(new JSObject().put("accelerometer", true));
    }
    @PluginMethod
    public void stopAccel(PluginCall call) { stopAccelSensor(); call.resolve(); }
    private void stopAccelSensor() {
        if (accelTick != null) baroHandler.removeCallbacks(accelTick);
        accelTick = null;
        if (accel != null) accel.stop();
    }

    @PluginMethod
    public void stopBaro(PluginCall call) {
        stopBaroSensor();
        call.resolve();
    }

    private void stopBaroSensor() {
        if (baroTick != null) baroHandler.removeCallbacks(baroTick);
        baroTick = null;
        if (baroManager != null && baroListener != null) baroManager.unregisterListener(baroListener);
        baroListener = null;
        synchronized (this) { baroSum = 0; baroN = 0; }
    }

    // ---------- Percorso ----------
    @PluginMethod
    public void start(PluginCall call) {
        boolean bg = Boolean.TRUE.equals(call.getBoolean("background", false));
        if (!hasLocation()) { requestPermissionForAlias("location", call, "startPermission"); return; }
        if (bg && Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "startPermission");   // senza permesso la notifica è nascosta ma il servizio funziona
            return;
        }
        doStart(call, bg);
    }

    @PermissionCallback
    private void startPermission(PluginCall call) {
        if (!hasLocation()) { call.reject(TrackRecorder.hasCoarse(getContext()) ? "Serve la posizione PRECISA (ora è approssimativa): Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → «Usa posizione precisa»" : "Permesso di posizione negato"); return; }
        boolean bg = Boolean.TRUE.equals(call.getBoolean("background", false));
        if (bg && Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "startPermission");
            return;
        }
        doStart(call, bg);
    }

    private void doStart(PluginCall call, boolean background) {
        stopEverything();
        JSObject settings = call.getObject("settings", new JSObject());
        String json = settings != null ? settings.toString() : "{}";
        WidgetPrefs.setLastTrackSettings(getContext(), json);   // il widget GPX riusa queste impostazioni
        // pannello di avvio unico: antenne sì o no, e con quale profilo
        JSObject cellSettings = call.getObject("cells");
        String cells = cellSettings != null ? cellSettings.toString() : CellControl.lastSettings(getContext());
        json = CellControl.withTrack(getContext(), json, call.getBoolean("withCells"), cells);
        TrackStore.begin(background, json);
        boolean ok;
        if (background) {
            try {
                TrackingService.command(getContext(), TrackingService.ACTION_START);
                ok = true;
            } catch (Exception e) {
                TrackStore.end();
                call.reject("Impossibile avviare il percorso in background: " + e.getMessage());
                return;
            }
        } else {
            foregroundOptions = TrackingService.optionsFrom(json);
            foregroundRecorder = new TrackRecorder(getContext(), TrackStore::add);
            foregroundRecorder.tag = "percorso";
            foregroundRecorder.setBeatSink(TrackStore::beat);
            foregroundRecorder.setSignalSink(TrackStore::signal);
            ok = foregroundRecorder.start(foregroundOptions);
        }
        if (!ok) {
            TrackStore.end();
            call.reject("GPS spento: attivalo nelle impostazioni di Android");
            return;
        }
        String cellsError = CellControl.trackStarted(getContext(), background, cells);   // antenne insieme al percorso, se scelto
        GpxWidget.updateAll(getContext());
        JSObject r = power();
        r.put("startedAt", TrackStore.startedAt());
        r.put("background", background);
        r.put("settings", TrackStore.settings());
        r.put("cellsError", cellsError);
        call.resolve(r);
    }

    @PluginMethod
    public void pause(PluginCall call) {
        if (TrackStore.isBackground()) TrackingService.command(getContext(), TrackingService.ACTION_PAUSE);
        else {
            TrackStore.pause(System.currentTimeMillis());
            if (foregroundRecorder != null) foregroundRecorder.stop();
            CellControl.trackPaused(getContext());
        }
        GpxWidget.updateAll(getContext());
        call.resolve(new JSObject().put("paused", true));
    }

    @PluginMethod
    public void resume(PluginCall call) {
        if (TrackStore.isBackground()) TrackingService.command(getContext(), TrackingService.ACTION_RESUME);
        else {
            TrackStore.resume(System.currentTimeMillis());
            if (foregroundRecorder != null) foregroundRecorder.start(foregroundOptions);
            CellControl.trackResumed(getContext());
        }
        GpxWidget.updateAll(getContext());
        call.resolve(new JSObject().put("paused", false));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        int n = TrackStore.size();
        stopEverything();
        GpxWidget.updateAll(getContext());
        call.resolve(new JSObject().put("count", n));
    }

    private void stopEverything() {
        GpxWidget.rememberLast(getContext());
        TrackStore.end();
        CellControl.trackStopped(getContext());
        TrackingService.stop(getContext());
        if (foregroundRecorder != null) { foregroundRecorder.shutdown(); foregroundRecorder = null; }
    }

    @PluginMethod
    public void getPoints(PluginCall call) {
        int from = call.getInt("from", 0);
        List<double[]> list = TrackStore.from(from);
        JSArray arr = new JSArray();
        for (double[] p : list) arr.put(pointArray(p));
        int beatsFrom = call.getInt("beatsFrom", 0);
        JSArray beats = new JSArray();
        for (long[] b : TrackStore.beatsFrom(beatsFrom)) {
            JSONArray row = new JSONArray();
            for (long v : b) row.put(v);
            beats.put(row);
        }
        JSArray pauses = new JSArray();
        for (long[] p : TrackStore.pauses()) pauses.put(new JSONArray().put(p[0]).put(p[1]));
        JSObject r = new JSObject();
        r.put("from", from);
        r.put("points", arr);
        r.put("pauses", pauses);
        r.put("beats", beats);
        r.put("beatsFrom", beatsFrom);
        int signalsFrom = call.getInt("signalsFrom", 0);
        JSArray signals = new JSArray();
        for (String s : TrackStore.signalsFrom(signalsFrom)) signals.put(s);
        r.put("signals", signals);
        r.put("signalsFrom", signalsFrom);
        r.put("total", TrackStore.size());
        r.put("active", TrackStore.isActive());
        r.put("paused", TrackStore.isPaused());
        call.resolve(r);
    }

    // Percorso rimasto a metà perché il sistema ha chiuso l'app: righe del file di registrazione
    @PluginMethod
    public void recover(PluginCall call) {
        List<String> lines = TrackStore.recover();
        JSObject r = new JSObject();
        r.put("found", lines != null);
        if (lines != null) {
            JSArray a = new JSArray();
            for (String s : lines) a.put(s);
            r.put("lines", a);
        }
        call.resolve(r);
    }

    /** La pagina ha salvato nell'archivio il percorso appena concluso */
    @PluginMethod
    public void markArchived(PluginCall call) {
        TrackStore.archived();
        call.resolve();
    }

    @PluginMethod
    public void discardRecovered(PluginCall call) {
        TrackStore.discardRecovered();
        call.resolve();
    }

    // ---------- Esportazione GPX (condivisione: Files, Drive, Strava…) ----------
    @PluginMethod
    public void exportGpx(PluginCall call) {
        String name = call.getString("name", "percorso.gpx").replaceAll("[^A-Za-z0-9._-]", "_");
        String gpx = call.getString("gpx", "");
        try {
            File dir = new File(getContext().getCacheDir(), "exports");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("cartella non creata");
            File f = new File(dir, name);
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(gpx.getBytes(StandardCharsets.UTF_8)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType("application/gpx+xml")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_SUBJECT, name)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Esporta il percorso GPX");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve(new JSObject().put("file", f.getName()));
        } catch (Exception e) {
            call.reject("Esportazione non riuscita: " + e.getMessage());
        }
    }

    // ---------- Immagine della Mappa Stellare (condivisione) ----------
    @PluginMethod
    public void shareImage(PluginCall call) {
        String name = call.getString("name", "cielo.png").replaceAll("[^A-Za-z0-9._-]", "_");
        try {
            File dir = new File(getContext().getCacheDir(), "exports");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("cartella non creata");
            File f = new File(dir, name);
            try (FileOutputStream out = new FileOutputStream(f)) { out.write(android.util.Base64.decode(call.getString("data", ""), android.util.Base64.DEFAULT)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Condividi il cielo");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Immagine non condivisa: " + e.getMessage());
        }
    }

    // ---------- Ciclo di vita ----------
    @Override
    protected void handleOnPause() {
        TrackRecorder.log("app in pausa: anteprima sospesa");
        if (previewRecorder != null) previewRecorder.stop();
        // senza background il percorso si ferma con l'app: il buco apparirà come velocità zero
        if (foregroundRecorder != null) foregroundRecorder.stop();
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (previewWanted) { TrackRecorder.log("app ripresa: anteprima riavviata"); retryHandler.removeCallbacks(previewRetry); retryHandler.post(previewRetry); }
        if (foregroundRecorder != null && TrackStore.isActive() && !TrackStore.isBackground() && !TrackStore.isPaused()) foregroundRecorder.start(foregroundOptions);
    }

    @Override
    protected void handleOnDestroy() {
        stopAccelSensor();
        previewWanted = false;
        retryHandler.removeCallbacks(previewRetry);
        stopBaroSensor();
        if (previewRecorder != null) previewRecorder.shutdown();
        if (foregroundRecorder != null) { foregroundRecorder.shutdown(); foregroundRecorder = null; TrackStore.end(); }
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    private static Object num(double v) { return Double.isNaN(v) || Double.isInfinite(v) ? JSONObject.NULL : v; }

    private static JSONArray pointArray(double[] p) {
        JSONArray a = new JSONArray();
        for (double v : p) a.put(num(v));
        return a;
    }

    private static JSObject pointJs(double[] p) {
        JSObject o = new JSObject();
        o.put("p", pointArray(p));
        return o;
    }
}
