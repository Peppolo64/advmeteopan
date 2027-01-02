package it.skyguardian.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;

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

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Pannello «Reti mobili».
 * - letture dal vivo: solo a pannello aperto e app in primo piano, niente è salvato;
 * - rilevamento delle antenne: con l'app aperta oppure, con «Esegui in background», in CellService con notifica;
 * - dati di telefono e SIM: senza altri permessi solo della SIM dei dati; con «Telefono» (facoltativo) di tutte.
 */
@CapacitorPlugin(
    name = "Cells",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "phone", strings = { Manifest.permission.READ_PHONE_STATE })
    }
)
public class CellPlugin extends Plugin {
    private static CellPlugin instance;
    private boolean liveWanted, inFront = true;
    private long liveEvery = 2000;
    private TrackRecorder liveGps;
    private boolean liveGpsWanted;

    @Override
    public void load() {
        instance = this;
        CellStore.init(getContext().getFilesDir());
        CellStore.setListener((n, size) -> { if (inFront) notifyListeners("stored", new JSObject().put("count", n).put("size", size)); });
    }

    static void notifyEvent(String event, String reason) {
        CellPlugin p = instance;
        if (p != null) p.notifyListeners(event, new JSObject().put("reason", reason));
    }

    // ---------------------------------------------------------------- letture dal vivo
    /** Lettura appena fatta (dal vivo o dal rilevamento): va alla pagina solo se l'app è in primo piano */
    static void reading(CellCalc.Scan s, CellReader.Result r) {
        CellPlugin p = instance;
        if (p == null || !p.inFront) return;
        p.notifyListeners("reading", p.readingJs(s, r));
    }
    private JSObject readingJs(CellCalc.Scan s, CellReader.Result r) {
        return new JSObject().put("line", s.line()).put("fresh", r.fresh).put("permission", r.permission).put("locationOn", r.locationOn)
            .put("operator", r.operator).put("simOperator", r.simOperator).put("roaming", r.roaming).put("ca", r.ca).put("dataState", r.dataState).put("dataActivity", r.dataActivity)
            .put("sdk", Build.VERSION.SDK_INT);
    }
    private boolean liveBusy;
    private final Runnable live = new Runnable() {
        @Override public void run() {
            if (!liveWanted || !inFront) return;
            CellReader.get(getContext()).handler.postDelayed(this, liveEvery);
            if (liveBusy) return;   // il modem non ha ancora risposto alla lettura precedente
            liveBusy = true;
            CellReader.get(getContext()).read(liveEvery / 2, r -> {
                liveBusy = false;
                if (!liveWanted || !inFront) return;
                CellCalc.Scan s = r.copy();
                double[] f = fix;
                if (f != null && SystemClock.elapsedRealtime() - f[4] < 30000) { s.lat = f[0]; s.lon = f[1]; s.acc = f[2]; s.spd = f[3]; s.fixAge = Math.max(0, r.at - f[4]); }
                reading(s, r);
            });
        }
    };
    private volatile double[] fix;   // [lat, lon, precisione, velocità, istante]

    @PluginMethod
    public void startLive(PluginCall call) {
        liveEvery = Math.max(1000, Math.min(10000, call.getInt("everyMs", 2000)));
        liveGpsWanted = Boolean.TRUE.equals(call.getBoolean("gps", false));
        if (!TrackRecorder.hasFine(getContext()) && Boolean.TRUE.equals(call.getBoolean("ask", false))) { requestPermissionForAlias("location", call, "livePermission"); return; }
        beginLive(call);
    }
    @PermissionCallback
    private void livePermission(PluginCall call) { beginLive(call); }
    private void beginLive(PluginCall call) {
        liveWanted = true;
        restartLive();
        call.resolve(new JSObject().put("locationPermission", TrackRecorder.hasFine(getContext())).put("coarse", TrackRecorder.hasCoarse(getContext())));
    }
    private void restartLive() {
        if (!CellReader.available(getContext())) return;
        CellReader.get(getContext()).handler.removeCallbacks(live);
        if (liveWanted && inFront) CellReader.get(getContext()).handler.post(live);
        liveGps();
    }
    /** GPS acceso solo sulla mappa a pannello aperto, e solo se non c'è già il rilevamento */
    private synchronized void liveGps() {
        boolean on = liveWanted && liveGpsWanted && inFront && TrackRecorder.hasFine(getContext());
        if (on) {
            if (liveGps == null) { liveGps = new TrackRecorder(getContext(), p -> { fix = new double[] { p[1], p[2], p[3], p[4], SystemClock.elapsedRealtime() }; notifyListeners("position", new JSObject().put("lat", p[1]).put("lon", p[2]).put("acc", num(p[3])).put("spd", num(p[4])).put("course", num(p[12]))); }); liveGps.tag = "reti mobili"; }
            TrackRecorder.Options o = new TrackRecorder.Options();
            o.intervalMs = 2000; o.sensors = false;
            liveGps.start(o);
        } else if (liveGps != null) liveGps.stop();
    }
    private static Object num(double v) { return CellCalc.fin(v) ? (Object) v : JSONObject.NULL; }

    @PluginMethod
    public void stopLive(PluginCall call) {
        liveWanted = false; liveGpsWanted = false;
        if (CellReader.available(getContext())) CellReader.get(getContext()).handler.removeCallbacks(live);
        liveGps();
        call.resolve();
    }

    /** Una lettura sola */
    @PluginMethod
    public void readOnce(PluginCall call) {
        if (!CellReader.available(getContext())) { call.reject("Questo dispositivo non ha la rete mobile"); return; }
        CellReader.get(getContext()).read(0, r -> call.resolve(readingJs(r.copy(), r)));
    }

    // ---------------------------------------------------------------- stato e impostazioni di sistema
    private JSObject power() {
        Context c = getContext();
        int[] b = CellRecorder.battery(c);
        JSObject r = new JSObject();
        r.put("ignoringBatteryOptimizations", PowerInfo.ignoringBatteryOptimizations(c));
        r.put("backgroundRestricted", PowerInfo.backgroundRestricted(c));
        r.put("powerSaveMode", ((PowerManager) c.getSystemService(Context.POWER_SERVICE)).isPowerSaveMode());
        r.put("saverLevel", PowerInfo.saverLevel(c));
        r.put("locationPowerSaveMode", PowerInfo.locationPowerSaveMode(c));
        r.put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("sdk", Build.VERSION.SDK_INT);
        r.put("notifications", Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED);
        r.put("battery", b[0]).put("charging", b[1] == 1);
        return r;
    }
    @PluginMethod
    public void powerStatus(PluginCall call) { call.resolve(power()); }

    private JSObject statusJs() {
        Context c = getContext();
        JSObject r = power();
        r.put("available", CellReader.available(c));
        r.put("active", CellStore.isActive()).put("paused", CellStore.isPaused()).put("background", CellStore.isBackground()).put("linked", CellStore.isLinked());
        r.put("startedAt", CellStore.startedAt()).put("elapsed", CellStore.elapsed(System.currentTimeMillis())).put("settings", CellStore.settings()).put("size", CellStore.size());
        r.put("count", CellStore.stats.scans).put("still", CellService.still());
        r.put("link", CellControl.linkEnabled(c));
        r.put("locationPermission", TrackRecorder.hasFine(c)).put("coarse", TrackRecorder.hasCoarse(c)).put("phonePermission", CellReader.hasPhone(c));
        r.put("motionSensor", hasMotionSensor(c));
        JSArray a = new JSArray();
        for (String n : CellStore.pending()) a.put(n);
        r.put("pending", a);
        return r;
    }
    private static boolean hasMotionSensor(Context c) {
        android.hardware.SensorManager m = (android.hardware.SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
        return m != null && m.getDefaultSensor(android.hardware.Sensor.TYPE_SIGNIFICANT_MOTION) != null;
    }
    @PluginMethod
    public void status(PluginCall call) { call.resolve(statusJs()); }

    /** Impostazioni usate anche dal widget «Rete» e dall'avvio insieme a GPS Tracking */
    @PluginMethod
    public void saveSettings(PluginCall call) {
        JSObject s = call.getObject("settings", new JSObject());
        CellControl.saveSettings(getContext(), s.toString(), Boolean.TRUE.equals(call.getBoolean("link", false)));
        call.resolve();
    }

    private void open(PluginCall call, Intent... list) {
        for (Intent i : list) try { getContext().startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); call.resolve(); return; } catch (Exception ignored) { }
        call.reject("Impossibile aprire le impostazioni del telefono");
    }
    @PluginMethod
    public void openAppSettings(PluginCall call) { open(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()))); }
    @PluginMethod
    public void openBatterySaverSettings(PluginCall call) { open(call, new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS), new Intent(Intent.ACTION_POWER_USAGE_SUMMARY), new Intent(Settings.ACTION_SETTINGS)); }
    @PluginMethod
    public void openLocationSettings(PluginCall call) { open(call, new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), new Intent(Settings.ACTION_SETTINGS)); }
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26) open(call, new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()));
        else openAppSettings(call);
    }

    // ---------------------------------------------------------------- rilevamento
    private static String denied(Context c) {
        return TrackRecorder.hasCoarse(c) ? "Serve la posizione PRECISA (ora è approssimativa): Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → «Usa posizione precisa»" : "Permesso di posizione negato";
    }
    @PluginMethod
    public void start(PluginCall call) {
        if (!TrackRecorder.hasFine(getContext())) { requestPermissionForAlias("location", call, "startPermission"); return; }
        askNotificationsOrStart(call);
    }
    @PermissionCallback
    private void startPermission(PluginCall call) {
        if (!TrackRecorder.hasFine(getContext())) { call.reject(denied(getContext())); return; }
        askNotificationsOrStart(call);
    }
    private void askNotificationsOrStart(PluginCall call) {
        boolean bg = Boolean.TRUE.equals(call.getBoolean("background", false));
        if (bg && Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) { requestPermissionForAlias("notifications", call, "startNotifications"); return; }
        doStart(call, bg);
    }
    /** Senza il permesso la notifica è nascosta, ma il rilevamento funziona lo stesso */
    @PermissionCallback
    private void startNotifications(PluginCall call) { doStart(call, Boolean.TRUE.equals(call.getBoolean("background", false))); }
    private void doStart(PluginCall call, boolean background) {
        JSObject s = call.getObject("settings", new JSObject());
        CellControl.saveSettings(getContext(), s.toString(), CellControl.linkEnabled(getContext()));
        String why = CellControl.start(getContext(), background, s.toString(), false);
        if (!why.isEmpty()) { call.reject(why); return; }
        call.resolve(statusJs());
    }
    @PluginMethod
    public void pause(PluginCall call) { CellControl.pause(getContext(), "page"); call.resolve(statusJs()); }
    @PluginMethod
    public void resume(PluginCall call) { CellControl.resume(getContext(), "page"); call.resolve(statusJs()); }
    @PluginMethod
    public void stop(PluginCall call) { CellControl.stop(getContext(), "page"); call.resolve(statusJs()); }

    // ---------------------------------------------------------------- letture salvate: la pagina le legge a pezzi
    @PluginMethod
    public void readFile(PluginCall call) {
        CellStore.Chunk c = CellStore.read(call.getString("name", CellStore.CURRENT), call.getData().optLong("offset", 0), 250000);
        JSArray a = new JSArray();
        for (String l : c.lines) a.put(l);
        call.resolve(new JSObject().put("lines", a).put("next", c.next).put("size", c.size).put("more", c.more));
    }
    @PluginMethod
    public void discardFile(PluginCall call) { CellStore.discard(call.getString("name", "")); call.resolve(); }
    @PluginMethod
    public void wipe(PluginCall call) {
        boolean ok = CellStore.wipe();
        if (ok) WidgetPrefs.prefs(getContext()).edit().remove("cells.last").remove("cells.reading").apply();
        NetWidget.updateAll(getContext());
        call.resolve(new JSObject().put("ok", ok));
    }

    // ---------------------------------------------------------------- telefono e SIM
    @PluginMethod
    public void requestPhone(PluginCall call) {
        if (CellReader.hasPhone(getContext())) { call.resolve(new JSObject().put("granted", true)); return; }
        requestPermissionForAlias("phone", call, "phonePermission");
    }
    @PermissionCallback
    private void phonePermission(PluginCall call) {
        call.resolve(new JSObject().put("granted", CellReader.hasPhone(getContext())).put("blocked", getPermissionState("phone") == PermissionState.DENIED));
    }

    @PluginMethod
    public void phoneInfo(PluginCall call) {
        final Context c = getContext();
        new Thread(() -> { try { call.resolve(phone(c)); } catch (Throwable e) { call.reject("Dati del telefono non disponibili: " + e.getMessage()); } }, "skyguardian-telefono").start();
    }

    private static String clean(String s) { return s == null ? "" : s.trim(); }
    private static JSObject phone(Context c) {
        JSObject r = new JSObject();
        r.put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL).put("device", Build.DEVICE).put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT);
        r.put("patch", Build.VERSION.SDK_INT >= 23 ? Build.VERSION.SECURITY_PATCH : "");
        r.put("soc", Build.VERSION.SDK_INT >= 31 ? clean((Build.SOC_MANUFACTURER + " " + Build.SOC_MODEL).replace(Build.UNKNOWN, "")) : clean(Build.HARDWARE));
        r.put("radio", clean(Build.getRadioVersion()).split(",")[0]);
        r.put("phonePermission", CellReader.hasPhone(c));
        r.put("available", CellReader.available(c));
        r.put("network", network(c));
        JSArray sims = new JSArray();
        r.put("sims", sims);
        TelephonyManager base = (TelephonyManager) c.getSystemService(Context.TELEPHONY_SERVICE);
        if (base == null) return r;
        int slots = Build.VERSION.SDK_INT >= 30 ? base.getActiveModemCount() : Build.VERSION.SDK_INT >= 23 ? base.getPhoneCount() : 1;
        r.put("slots", slots);
        r.put("phoneType", base.getPhoneType() == TelephonyManager.PHONE_TYPE_GSM ? "GSM / UMTS / LTE / 5G" : base.getPhoneType() == TelephonyManager.PHONE_TYPE_CDMA ? "CDMA" : "—");
        if (Build.VERSION.SDK_INT < 24) { sims.put(sim(c, base, 0, null, true, true)); return r; }
        int data = SubscriptionManager.getDefaultDataSubscriptionId(), voice = SubscriptionManager.getDefaultVoiceSubscriptionId();
        List<SubscriptionInfo> l = null;
        if (CellReader.hasPhone(c)) try { l = ((SubscriptionManager) c.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE)).getActiveSubscriptionInfoList(); } catch (Throwable ignored) { }
        if (l != null && !l.isEmpty()) for (SubscriptionInfo i : l) sims.put(sim(c, base.createForSubscriptionId(i.getSubscriptionId()), i.getSimSlotIndex(), i, i.getSubscriptionId() == data, i.getSubscriptionId() == voice));
        else {   // senza permesso: la SIM dei dati e, se diversa, quella delle chiamate
            sims.put(sim(c, data != SubscriptionManager.INVALID_SUBSCRIPTION_ID ? base.createForSubscriptionId(data) : base, -1, null, true, voice == data));
            if (voice != data && voice != SubscriptionManager.INVALID_SUBSCRIPTION_ID) sims.put(sim(c, base.createForSubscriptionId(voice), -1, null, false, true));
        }
        if (Build.VERSION.SDK_INT >= 26) { JSArray st = new JSArray(); for (int k = 0; k < slots; k++) st.put(simState(base.getSimState(k))); r.put("slotStates", st); }
        return r;
    }
    private static String simState(int s) {
        switch (s) {
            case TelephonyManager.SIM_STATE_ABSENT: return "assente"; case TelephonyManager.SIM_STATE_PIN_REQUIRED: return "chiede il PIN"; case TelephonyManager.SIM_STATE_PUK_REQUIRED: return "chiede il PUK";
            case TelephonyManager.SIM_STATE_NETWORK_LOCKED: return "bloccata dall'operatore"; case TelephonyManager.SIM_STATE_READY: return "pronta"; case TelephonyManager.SIM_STATE_NOT_READY: return "non pronta";
            case TelephonyManager.SIM_STATE_PERM_DISABLED: return "disattivata"; case TelephonyManager.SIM_STATE_CARD_IO_ERROR: return "errore di lettura"; case TelephonyManager.SIM_STATE_CARD_RESTRICTED: return "con limitazioni"; default: return "—";
        }
    }
    private static String typeName(int t) { String n = CellCalc.netName(t, 0); return n.isEmpty() ? "" : n; }
    private static JSObject sim(Context c, TelephonyManager t, int slot, SubscriptionInfo i, boolean data, boolean voice) {
        JSObject o = new JSObject().put("slot", slot).put("data", data).put("voice", voice);
        try { o.put("state", simState(t.getSimState())).put("simOperator", clean(t.getSimOperatorName())).put("simCode", clean(t.getSimOperator())).put("simCountry", clean(t.getSimCountryIso())); } catch (Throwable ignored) { }
        try { o.put("operator", clean(t.getNetworkOperatorName())).put("code", clean(t.getNetworkOperator())).put("country", clean(t.getNetworkCountryIso())).put("roaming", t.isNetworkRoaming()); } catch (Throwable ignored) { }
        try { o.put("dataState", t.getDataState()).put("dataActivity", t.getDataActivity()); } catch (Throwable ignored) { }
        try { if (Build.VERSION.SDK_INT >= 26) o.put("dataEnabled", t.isDataEnabled()); } catch (Throwable ignored) { }
        try { if (Build.VERSION.SDK_INT >= 24) o.put("dataType", typeName(t.getDataNetworkType())); } catch (Throwable ignored) { }
        try { if (Build.VERSION.SDK_INT >= 24) o.put("voiceType", typeName(t.getVoiceNetworkType())); } catch (Throwable ignored) { }
        try { if (Build.VERSION.SDK_INT >= 29) o.put("carrier", clean(String.valueOf(t.getSimCarrierIdName() == null ? "" : t.getSimCarrierIdName()))); } catch (Throwable ignored) { }
        if (i != null) try {
            o.put("name", clean(String.valueOf(i.getDisplayName() == null ? "" : i.getDisplayName())));
            if (Build.VERSION.SDK_INT >= 28) o.put("esim", i.isEmbedded());
        } catch (Throwable ignored) { }
        return o;
    }
    /** Collegamento usato in questo momento: Wi-Fi o rete mobile (serve alla prova di velocità) */
    private static JSObject network(Context c) {
        JSObject o = new JSObject().put("type", "none");
        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (Build.VERSION.SDK_INT >= 23) {
                Network n = cm.getActiveNetwork();
                NetworkCapabilities k = n == null ? null : cm.getNetworkCapabilities(n);
                if (k == null) return o;
                o.put("type", k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "wifi" : k.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "cellular" : k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "ethernet" : "other");
                o.put("vpn", k.hasTransport(NetworkCapabilities.TRANSPORT_VPN));
                o.put("downKbps", k.getLinkDownstreamBandwidthKbps()).put("upKbps", k.getLinkUpstreamBandwidthKbps()).put("metered", cm.isActiveNetworkMetered());
            }
        } catch (Throwable ignored) { }
        return o;
    }
    @PluginMethod
    public void networkInfo(PluginCall call) { call.resolve(network(getContext())); }

    // ---------------------------------------------------------------- esportazione a pezzi (archivi anche di molti MB) e condivisione
    private File exportFile(String name) throws Exception {
        File dir = new File(getContext().getCacheDir(), "exports");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("cartella non creata");
        return new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
    }
    @PluginMethod
    public void exportChunk(PluginCall call) {
        try {
            File f = exportFile(call.getString("name", "reti-mobili.json"));
            try (FileOutputStream o = new FileOutputStream(f, !Boolean.TRUE.equals(call.getBoolean("first", false)))) { { String b = call.getString("base64"); o.write(b != null ? android.util.Base64.decode(b, android.util.Base64.DEFAULT) : call.getString("text", "").getBytes(StandardCharsets.UTF_8)); } }
            call.resolve(new JSObject().put("size", f.length()));
        } catch (Exception e) { call.reject("Esportazione non riuscita: " + e.getMessage()); }
    }
    @PluginMethod
    public void shareExport(PluginCall call) {
        try {
            File f = exportFile(call.getString("name", "reti-mobili.json"));
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND).setType(call.getString("type", "application/octet-stream")).putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_SUBJECT, f.getName()).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().startActivity(Intent.createChooser(send, "Esporta " + f.getName()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) { call.reject("Esportazione non riuscita: " + e.getMessage()); }
    }

    /** «Esporta per Gruppo Gite»: challenge = impronta SHA-256 del file (64 cifre esadecimali) → catena di certificati del chip */
    @PluginMethod
    public void attest(PluginCall call) {
        String h = call.getString("challenge", "");
        if (h == null || !h.matches("[0-9a-f]{64}")) { call.reject("Impronta del file non valida"); return; }
        byte[] c = new byte[32];
        for (int i = 0; i < 32; i++) c[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16);
        try {
            JSArray a = new JSArray();
            for (byte[] x : KeyAttest.chain(c)) a.put(android.util.Base64.encodeToString(x, android.util.Base64.NO_WRAP));
            call.resolve(new JSObject().put("chain", a));
        } catch (Exception e) { call.reject("Il telefono non riesce a firmare il file: " + e.getMessage()); }
    }

    // ---------------------------------------------------------------- ciclo di vita
    @Override
    protected void handleOnPause() {
        inFront = false;
        if (CellReader.available(getContext())) CellReader.get(getContext()).handler.removeCallbacks(live);
        if (liveGps != null) liveGps.stop();
        CellControl.appPaused();
        super.handleOnPause();
    }
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        inFront = true;
        if (liveWanted) restartLive();
        CellControl.appResumed();
    }
    @Override
    protected void handleOnDestroy() {
        liveWanted = false;
        if (CellReader.available(getContext())) CellReader.get(getContext()).handler.removeCallbacks(live);
        if (liveGps != null) { liveGps.shutdown(); liveGps = null; }
        CellControl.appClosed(getContext());
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }
}
