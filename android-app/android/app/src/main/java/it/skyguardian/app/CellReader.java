package it.skyguardian.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.provider.Settings;
import android.telephony.CellIdentityGsm;
import android.telephony.CellIdentityLte;
import android.telephony.CellIdentityNr;
import android.telephony.CellIdentityWcdma;
import android.telephony.CellInfo;
import android.telephony.CellInfoGsm;
import android.telephony.CellInfoLte;
import android.telephony.CellInfoNr;
import android.telephony.CellInfoWcdma;
import android.telephony.CellSignalStrength;
import android.telephony.CellSignalStrengthGsm;
import android.telephony.CellSignalStrengthLte;
import android.telephony.CellSignalStrengthNr;
import android.telephony.CellSignalStrengthWcdma;
import android.telephony.PhoneStateListener;
import android.telephony.ServiceState;
import android.telephony.SignalStrength;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyDisplayInfo;
import android.telephony.TelephonyManager;

import androidx.annotation.RequiresApi;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Lettura delle celle dal modem. Un solo lettore per tutta l'app: pannello aperto, rilevamento in background, segnale
 * nei percorsi GPS e widget si dividono le stesse letture.
 * - Android 10+: si chiede al modem un aggiornamento (getAllCellInfo da solo darebbe dati in memoria, anche vecchi);
 *   il modem risponde al massimo ogni 2 s a schermo acceso e ogni 10 s a schermo spento, in carica o con il Wi-Fi.
 * - Basta il permesso di posizione precisa. Con quello facoltativo «Telefono» si leggono per intero anche le celle
 *   dell'altra SIM; senza, dell'altra SIM si vede solo la cella in uso, quando il telefono la comunica.
 */
final class CellReader {
    interface Sink { void onScan(Result r); }

    /** Una lettura: rilevazione senza posizione, istante della misura (orologio monotono) e notizie sulla rete */
    static final class Result {
        final CellCalc.Scan scan = new CellCalc.Scan();
        long at;                         // elapsedRealtime (ms) della misura della cella in uso
        boolean fresh;                   // risposta nuova del modem (falso: dati in memoria)
        boolean permission = true, locationOn = true;
        String operator = "", simOperator = "";
        boolean roaming, ca;             // ca: il telefono sta usando più bande insieme
        int dataState = -1, dataActivity = -1;

        /** Copia della rilevazione, a cui il rilevamento aggiunge la posizione */
        CellCalc.Scan copy() {
            CellCalc.Scan s = new CellCalc.Scan();
            s.t = scan.t; s.net = scan.net; s.svc = scan.svc; s.data = scan.data; s.cells = scan.cells;
            return s;
        }
    }

    private static final long TIMEOUT = 4000, IDLE_MS = 45000;
    private static CellReader instance;

    private final Context ctx;
    final Handler handler;
    private final TelephonyManager base;
    private final boolean samsung = "samsung".equalsIgnoreCase(Build.MANUFACTURER);
    private final List<Sink> waiting = new ArrayList<>();
    private boolean busy;
    private volatile Result last;

    static synchronized CellReader get(Context c) {
        if (instance == null) instance = new CellReader(c.getApplicationContext());
        return instance;
    }

    private CellReader(Context c) {
        ctx = c;
        HandlerThread t = new HandlerThread("skyguardian-celle");
        t.start();
        handler = new Handler(t.getLooper());
        base = (TelephonyManager) c.getSystemService(Context.TELEPHONY_SERVICE);
    }

    static boolean available(Context c) { return c.getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY) && c.getSystemService(Context.TELEPHONY_SERVICE) != null; }
    static boolean hasPhone(Context c) { return Build.VERSION.SDK_INT < 23 || c.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED; }
    /** Ultima lettura (può essere vecchia), oppure null */
    Result last() { return last; }

    /** Legge le celle e risponde sul thread delle celle. Se l'ultima lettura ha meno di maxAgeMs si riusa quella */
    void read(final long maxAgeMs, final Sink sink) {
        handler.post(() -> {
            Result r = last;
            if (r != null && maxAgeMs > 0 && SystemClock.elapsedRealtime() - r.at < maxAgeMs) { sink.onScan(r); return; }
            waiting.add(sink);
            if (!busy) begin();
        });
    }

    // ---------------------------------------------------------------- SIM dei dati e altre SIM
    private TelephonyManager dataManager() {
        if (Build.VERSION.SDK_INT >= 24) {
            int id = SubscriptionManager.getDefaultDataSubscriptionId();
            if (id != SubscriptionManager.INVALID_SUBSCRIPTION_ID) { TelephonyManager t = base.createForSubscriptionId(id); if (t != null) return t; }
        }
        return base;
    }
    /** Altre SIM attive (solo con il permesso «Telefono») */
    private List<TelephonyManager> otherManagers() {
        List<TelephonyManager> out = new ArrayList<>();
        if (Build.VERSION.SDK_INT < 24 || !hasPhone(ctx)) return out;
        try {
            SubscriptionManager sm = (SubscriptionManager) ctx.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
            List<SubscriptionInfo> l = sm.getActiveSubscriptionInfoList();
            int data = SubscriptionManager.getDefaultDataSubscriptionId();
            if (l != null) for (SubscriptionInfo i : l) if (i.getSubscriptionId() != data) { TelephonyManager t = base.createForSubscriptionId(i.getSubscriptionId()); if (t != null) out.add(t); }
        } catch (Throwable ignored) { }
        return out;
    }

    // ---------------------------------------------------------------- richiesta al modem
    private int generation, pending;
    private boolean fresh;
    private final List<CellInfo> main = new ArrayList<>();
    private final List<CellInfo> others = new ArrayList<>();

    private void begin() {
        busy = true;
        final int gen = ++generation;
        main.clear(); others.clear(); fresh = false; pending = 0;
        handler.removeCallbacks(idle);
        handler.postDelayed(idle, IDLE_MS);
        try { listen(); } catch (Throwable ignored) { }
        if (base == null || !TrackRecorder.hasFine(ctx)) { finish(gen); return; }
        if (Build.VERSION.SDK_INT < 29) { finish(gen); return; }
        List<TelephonyManager> other = otherManagers();
        pending = 1 + other.size();
        request(dataManager(), true, gen);
        for (TelephonyManager t : other) request(t, false, gen);
        handler.postDelayed(() -> finish(gen), TIMEOUT);
    }

    @RequiresApi(29)
    private void request(TelephonyManager tm, final boolean data, final int gen) {
        try { Api29.request(tm, r -> handler.post(r), (list) -> answer(list, data, gen)); } catch (Throwable e) { answer(null, data, gen); }
    }
    private interface Answer { void on(List<CellInfo> l); }
    @RequiresApi(29)
    private static final class Api29 {
        static void request(TelephonyManager tm, java.util.concurrent.Executor ex, final Answer a) {
            tm.requestCellInfoUpdate(ex, new TelephonyManager.CellInfoCallback() {
                @Override public void onCellInfo(List<CellInfo> l) { a.on(l); }
                @Override public void onError(int code, Throwable detail) { a.on(null); }
            });
        }
    }
    private void answer(List<CellInfo> l, boolean data, int gen) {
        if (gen != generation || !busy) return;
        if (l != null) { (data ? main : others).addAll(l); if (data && !l.isEmpty()) fresh = true; }
        if (--pending <= 0) finish(gen);
    }

    private void finish(int gen) {
        if (gen != generation || !busy) return;
        busy = false;
        Result r;
        try { r = build(); } catch (Throwable e) { r = new Result(); r.scan.t = System.currentTimeMillis(); r.at = SystemClock.elapsedRealtime(); TrackRecorder.log("celle: lettura non riuscita: " + e); }
        last = r;
        List<Sink> l = new ArrayList<>(waiting);
        waiting.clear();
        for (Sink s : l) try { s.onScan(r); } catch (Throwable e) { TrackRecorder.log("celle: " + e); }
    }

    // ---------------------------------------------------------------- dalla risposta alla rilevazione
    private Result build() {
        Result r = new Result();
        long now = SystemClock.elapsedRealtime();
        r.at = now; r.scan.t = System.currentTimeMillis();
        r.permission = TrackRecorder.hasFine(ctx); r.locationOn = locationOn();
        r.fresh = fresh;
        if (base == null) { r.scan.svc = 1; return r; }
        TelephonyManager tm = dataManager();
        String plmn = "";
        try { plmn = str(tm.getNetworkOperator()); r.operator = str(tm.getNetworkOperatorName()); r.simOperator = str(tm.getSimOperatorName()); r.roaming = tm.isNetworkRoaming(); } catch (Throwable ignored) { }
        try { r.dataState = tm.getDataState(); r.dataActivity = tm.getDataActivity(); } catch (Throwable ignored) { }
        try { if (Build.VERSION.SDK_INT >= 26) r.scan.data = tm.isDataEnabled() ? 1 : 0; } catch (Throwable ignored) { }
        r.scan.net = netName(tm);
        r.ca = usingCa || r.scan.net.equals("LTE_CA");

        List<CellCalc.Cell> cells = r.scan.cells;
        List<CellInfo> cached = null;
        if (r.permission) { try { cached = base.getAllCellInfo(); } catch (Throwable ignored) { } }
        for (CellInfo ci : main) add(cells, ci, now, 0);
        for (CellInfo ci : others) add(cells, ci, now, 1);
        if (main.isEmpty() && cached != null) {   // il modem non ha risposto (o Android 9 e precedenti): dati in memoria
            for (CellInfo ci : cached) {
                CellCalc.Cell c = convert(ci, now);
                if (c == null) continue;
                if (c.st == 1 && !c.mcc.isEmpty() && !plmn.isEmpty() && !(c.mcc + c.mnc).equals(plmn) && hasOther(cached, plmn)) c.sim = 1;
                cells.add(c);
            }
        } else if (others.isEmpty() && cached != null && plmn.length() >= 5) {   // altra SIM senza permesso «Telefono»: solo la sua cella in uso
            for (CellInfo ci : cached) {
                if (!ci.isRegistered()) continue;
                CellCalc.Cell c = convert(ci, now);
                if (c != null && !c.mcc.isEmpty() && !(c.mcc + c.mnc).equals(plmn) && !known(cells, c)) { c.sim = 1; cells.add(c); }
            }
        }
        try { if (Build.VERSION.SDK_INT >= 29) mergeStrength(tm, cells, r.scan.net, now); } catch (Throwable ignored) { }
        CellCalc.fix(cells, r.scan.net, samsung);

        // istante della misura: quello della cella in uso; le età delle altre diventano relative a questo
        CellCalc.Cell s = CellCalc.serving(cells);
        double age = s != null && CellCalc.fin(s.age) && s.age >= 0 && s.age < 120000 ? s.age : 0;
        r.at = now - (long) age; r.scan.t -= (long) age;
        for (CellCalc.Cell c : cells) c.age = CellCalc.fin(c.age) ? Math.max(0, Math.rint(c.age - age)) : 0;
        int st = airplane() ? 3 : serviceState;
        r.scan.svc = s != null && s.sim == 0 ? 0 : st > 0 ? st : r.permission && r.locationOn && Build.VERSION.SDK_INT >= 29 && !fresh && cells.isEmpty() && str(plmn).isEmpty() ? 1 : 0;
        return r;
    }
    private static boolean hasOther(List<CellInfo> l, String plmn) {   // c'è anche una cella in uso dell'operatore dei dati?
        for (CellInfo ci : l) { if (!ci.isRegistered()) continue; CellCalc.Cell c = convert(ci, 0); if (c != null && (c.mcc + c.mnc).equals(plmn)) return true; }
        return false;
    }
    private static boolean known(List<CellCalc.Cell> l, CellCalc.Cell c) {
        for (CellCalc.Cell x : l) if (x.gen == c.gen && x.cid == c.cid && x.mcc.equals(c.mcc) && x.mnc.equals(c.mnc)) return true;
        return false;
    }
    private static void add(List<CellCalc.Cell> l, CellInfo ci, long now, int sim) { CellCalc.Cell c = convert(ci, now); if (c != null) { c.sim = sim; l.add(c); } }

    private static String str(String s) { return s == null ? "" : s; }
    private static double v(int x) { return x == Integer.MAX_VALUE || x == Integer.MIN_VALUE ? Double.NaN : x; }
    private static double v(long x) { return x == Long.MAX_VALUE || x == Integer.MAX_VALUE ? Double.NaN : x; }
    private static String code(int x, int len) { return x < 0 || x > 999 ? "" : String.format(Locale.ROOT, "%0" + len + "d", x); }
    private static double band(int[] b) { return b != null && b.length > 0 && b[0] > 0 ? b[0] : Double.NaN; }

    /** CellInfo di Android → cella; null per le tecnologie non gestite (CDMA, TD-SCDMA) */
    static CellCalc.Cell convert(CellInfo ci, long nowMs) {
        int st = ci.isRegistered() ? 1 : 0;
        if (Build.VERSION.SDK_INT >= 28) {
            int c = ci.getCellConnectionStatus();
            if (c == CellInfo.CONNECTION_PRIMARY_SERVING) st = 1; else if (c == CellInfo.CONNECTION_SECONDARY_SERVING) st = 2;
        }
        CellCalc.Cell o;
        if (ci instanceof CellInfoLte) {
            CellIdentityLte i = ((CellInfoLte) ci).getCellIdentity(); CellSignalStrengthLte s = ((CellInfoLte) ci).getCellSignalStrength();
            o = new CellCalc.Cell(4, st);
            if (Build.VERSION.SDK_INT >= 28) { o.mcc = str(i.getMccString()); o.mnc = str(i.getMncString()); o.bw = v(i.getBandwidth()); } else plmn(o, i.getMcc(), i.getMnc());
            o.tac = v(i.getTac()); o.cid = v(i.getCi()); o.pci = v(i.getPci());
            if (Build.VERSION.SDK_INT >= 24) o.arfcn = v(i.getEarfcn());
            if (Build.VERSION.SDK_INT >= 30) o.band = band(i.getBands());
            lte(o, s);
        } else if (ci instanceof CellInfoWcdma) {
            CellIdentityWcdma i = ((CellInfoWcdma) ci).getCellIdentity(); CellSignalStrengthWcdma s = ((CellInfoWcdma) ci).getCellSignalStrength();
            o = new CellCalc.Cell(3, st);
            if (Build.VERSION.SDK_INT >= 28) { o.mcc = str(i.getMccString()); o.mnc = str(i.getMncString()); } else plmn(o, i.getMcc(), i.getMnc());
            o.tac = v(i.getLac()); o.cid = v(i.getCid()); o.pci = v(i.getPsc());
            if (Build.VERSION.SDK_INT >= 24) o.arfcn = v(i.getUarfcn());
            o.dbm = v(s.getDbm());
            if (Build.VERSION.SDK_INT >= 30) o.q = v(s.getEcNo());
        } else if (ci instanceof CellInfoGsm) {
            CellIdentityGsm i = ((CellInfoGsm) ci).getCellIdentity(); CellSignalStrengthGsm s = ((CellInfoGsm) ci).getCellSignalStrength();
            o = new CellCalc.Cell(2, st);
            if (Build.VERSION.SDK_INT >= 28) { o.mcc = str(i.getMccString()); o.mnc = str(i.getMncString()); } else plmn(o, i.getMcc(), i.getMnc());
            o.tac = v(i.getLac()); o.cid = v(i.getCid());
            if (Build.VERSION.SDK_INT >= 24) { o.arfcn = v(i.getArfcn()); o.pci = v(i.getBsic()); }
            o.dbm = v(s.getDbm());
            if (Build.VERSION.SDK_INT >= 26) o.ta = v(s.getTimingAdvance());
        } else if (Build.VERSION.SDK_INT >= 29 && ci instanceof CellInfoNr) {
            o = new CellCalc.Cell(5, st);
            Nr.fill(o, (CellInfoNr) ci);
        } else return null;
        if (!o.mcc.matches("\\d{3}")) { o.mcc = ""; o.mnc = ""; }
        double age = Double.NaN;
        if (nowMs > 0) age = nowMs - (Build.VERSION.SDK_INT >= 30 ? ci.getTimestampMillis() : ci.getTimeStamp() / 1000000L);
        o.age = CellCalc.fin(age) && age >= -2000 && age < 3600000 ? Math.max(0, age) : Double.NaN;   // alcuni modem danno orari senza senso
        return o;
    }
    private static void plmn(CellCalc.Cell o, int mcc, int mnc) { o.mcc = code(mcc, 3); o.mnc = o.mcc.isEmpty() ? "" : code(mnc, 2); }
    private static void lte(CellCalc.Cell o, CellSignalStrengthLte s) {
        o.dbm = v(Build.VERSION.SDK_INT >= 26 ? s.getRsrp() : s.getDbm());
        if (Build.VERSION.SDK_INT >= 26) { o.q = v(s.getRsrq()); o.snr = v(s.getRssnr()); o.cqi = v(s.getCqi()); }
        if (Build.VERSION.SDK_INT >= 29) o.rssi = v(s.getRssi());
        o.ta = v(s.getTimingAdvance());
    }
    @RequiresApi(29)
    private static final class Nr {
        static void fill(CellCalc.Cell o, CellInfoNr ci) {
            CellIdentityNr i = (CellIdentityNr) ci.getCellIdentity();
            o.mcc = str(i.getMccString()); o.mnc = str(i.getMncString());
            o.tac = v(i.getTac()); o.cid = v(i.getNci()); o.pci = v(i.getPci()); o.arfcn = v(i.getNrarfcn());
            if (Build.VERSION.SDK_INT >= 30) o.band = band(i.getBands());
            strength(o, (CellSignalStrengthNr) ci.getCellSignalStrength());
        }
        static void strength(CellCalc.Cell o, CellSignalStrengthNr s) {
            o.dbm = v(s.getSsRsrp()); o.q = v(s.getSsRsrq()); o.snr = v(s.getSsSinr());
            o.csiP = v(s.getCsiRsrp()); o.csiQ = v(s.getCsiRsrq()); o.csiS = v(s.getCsiSinr());
            if (!CellCalc.fin(o.dbm)) { o.dbm = o.csiP; o.q = o.csiQ; o.snr = o.csiS; }
        }
    }

    /**
     * La potenza del segnale comunicata a parte (SignalStrength) è spesso più recente di quella delle celle; in 5G
     * appoggiata al 4G è l'unico posto in cui molti telefoni mettono i valori del 5G.
     */
    @RequiresApi(29)
    private static void mergeStrength(TelephonyManager tm, List<CellCalc.Cell> cells, String net, long now) {
        SignalStrength ss = tm.getSignalStrength();
        if (ss == null) return;
        CellCalc.Cell main = CellCalc.serving(cells);
        double age = Build.VERSION.SDK_INT >= 30 ? now - ss.getTimestampMillis() : Double.NaN;
        boolean newer = main != null && main.sim == 0 && CellCalc.fin(age) && age >= 0 && CellCalc.fin(main.age) && age + 300 < main.age;
        for (CellSignalStrength x : ss.getCellSignalStrengths()) {
            if (x instanceof CellSignalStrengthLte && main != null && main.gen == 4) {
                CellCalc.Cell t = new CellCalc.Cell(4, 1);
                lte(t, (CellSignalStrengthLte) x);
                if (!CellCalc.fin(CellCalc.dbm(t))) continue;
                if (newer) { main.dbm = t.dbm; if (CellCalc.fin(t.q)) main.q = t.q; if (CellCalc.fin(t.snr)) main.snr = t.snr; if (CellCalc.fin(t.rssi)) main.rssi = t.rssi; if (CellCalc.fin(t.cqi)) main.cqi = t.cqi; main.age = age; }
                else { if (!CellCalc.fin(main.snr)) main.snr = t.snr; if (!CellCalc.fin(main.rssi)) main.rssi = t.rssi; if (!CellCalc.fin(main.cqi)) main.cqi = t.cqi; }
            } else if (x instanceof CellSignalStrengthNr) {
                CellCalc.Cell t = new CellCalc.Cell(5, 2);
                Nr.strength(t, (CellSignalStrengthNr) x);
                if (!CellCalc.fin(CellCalc.dbm(t))) continue;
                if (main != null && main.gen == 5) { if (newer) { main.dbm = t.dbm; main.q = t.q; main.snr = t.snr; main.age = age; } continue; }
                boolean has = false;
                for (CellCalc.Cell c : cells) if (c.gen == 5 && c.sim == 0) has = true;
                if (!has && net.startsWith("NR_")) { t.age = age; cells.add(t); }
            }
        }
    }

    // ---------------------------------------------------------------- tipo di rete e stato del servizio
    private int listeningTo = Integer.MIN_VALUE, serviceState = 0, displayType = 0, displayOverride = 0;
    private boolean usingCa;
    private Object callback;
    private TelephonyManager callbackManager;

    private String netName(TelephonyManager tm) {
        if (displayType != 0 || displayOverride != 0) { String n = CellCalc.netName(displayType, displayOverride); if (!n.isEmpty()) return n; }
        // senza il permesso «Telefono» può essere negato (Android 10-12): si deduce dalla cella in uso
        try { return CellCalc.netName(Build.VERSION.SDK_INT >= 24 ? tm.getDataNetworkType() : tm.getNetworkType(), 0); } catch (Throwable e) { return ""; }
    }
    private boolean airplane() { return Settings.Global.getInt(ctx.getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) == 1; }
    private boolean locationOn() {
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            return Build.VERSION.SDK_INT >= 28 ? lm.isLocationEnabled() : lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Throwable e) { return true; }
    }

    /** Ascolta servizio e tipo di rete della SIM dei dati finché si legge; 45 s dopo l'ultima lettura smette da solo */
    private void listen() {
        if (base == null) return;
        int id = Build.VERSION.SDK_INT >= 24 ? SubscriptionManager.getDefaultDataSubscriptionId() : 0;
        if (callback != null && id == listeningTo) return;
        unlisten();
        listeningTo = id;
        callbackManager = dataManager();
        if (Build.VERSION.SDK_INT >= 31) callback = Api31.listen(this, callbackManager);
        else {
            PhoneStateListener l = Build.VERSION.SDK_INT >= 30 ? new Api30(this) : new ServiceListener(this);
            int what = PhoneStateListener.LISTEN_SERVICE_STATE;
            if (Build.VERSION.SDK_INT >= 30 && hasPhone(ctx)) what |= PhoneStateListener.LISTEN_DISPLAY_INFO_CHANGED;
            callbackManager.listen(l, what);
            callback = l;
        }
    }
    private void unlisten() {
        if (callback != null) try {
            if (Build.VERSION.SDK_INT >= 31) Api31.unlisten(callbackManager, callback); else callbackManager.listen((PhoneStateListener) callback, PhoneStateListener.LISTEN_NONE);
        } catch (Throwable ignored) { }
        callback = null; serviceState = 0; displayType = 0; displayOverride = 0; usingCa = false;
    }
    private final Runnable idle = new Runnable() { @Override public void run() { if (busy) handler.postDelayed(this, IDLE_MS); else unlisten(); } };

    private void onService(ServiceState s) {
        if (s == null) return;
        serviceState = s.getState();
        // più canali insieme = aggregazione (isUsingCarrierAggregation non è pubblico)
        try { if (Build.VERSION.SDK_INT >= 28) { int[] w = s.getCellBandwidths(); usingCa = w != null && w.length > 1; } } catch (Throwable ignored) { }
    }
    private static class ServiceListener extends PhoneStateListener {
        final CellReader r;
        ServiceListener(CellReader r) { this.r = r; }
        @Override public void onServiceStateChanged(ServiceState s) { r.onService(s); }
    }
    @RequiresApi(30)
    private static final class Api30 extends ServiceListener {
        Api30(CellReader r) { super(r); }
        @Override public void onDisplayInfoChanged(TelephonyDisplayInfo d) { r.displayType = d.getNetworkType(); r.displayOverride = d.getOverrideNetworkType(); }
    }
    @RequiresApi(31)
    private static final class Api31 extends TelephonyCallback implements TelephonyCallback.ServiceStateListener, TelephonyCallback.DisplayInfoListener {
        private final CellReader r;
        private Api31(CellReader r) { this.r = r; }
        @Override public void onServiceStateChanged(ServiceState s) { r.onService(s); }
        @Override public void onDisplayInfoChanged(TelephonyDisplayInfo d) { r.displayType = d.getNetworkType(); r.displayOverride = d.getOverrideNetworkType(); }
        static Object listen(CellReader r, TelephonyManager tm) { Api31 c = new Api31(r); tm.registerTelephonyCallback(x -> r.handler.post(x), c); return c; }
        static void unlisten(TelephonyManager tm, Object c) { tm.unregisterTelephonyCallback((TelephonyCallback) c); }
    }
}
