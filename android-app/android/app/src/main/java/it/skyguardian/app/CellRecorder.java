package it.skyguardian.app;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.PowerManager;
import android.os.SystemClock;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/**
 * Rilevamento delle antenne: posizione dal GPS (TrackRecorder, come i percorsi) e celle dal modem (CellReader).
 * - a ogni posizione si leggono le celle; se non arrivano posizioni (al chiuso, in galleria) si legge lo stesso;
 * - ogni lettura è riportata al punto in cui il modem ha misurato, interpolando le posizioni;
 * - da fermo per 10 minuti: GPS spento e una lettura al minuto; il sensore di movimento fa ripartire tutto;
 * - si ferma da solo con la batteria bassa o dopo le ore scelte.
 * Lo usano CellService (anche ad app chiusa) e CellControl (solo con l'app aperta).
 */
final class CellRecorder {
    interface Out {
        void onScan(CellCalc.Scan s, CellReader.Result r, boolean stored);
        void onSignal(String kind, CellCalc.Scan s, long lostForMs);   // lost, back
        void onAutoStop(String reason);                                 // battery, hours
    }

    private final Context ctx;
    private final Out out;
    private final boolean holdCpu;
    private final CellReader reader;
    private final Handler h;
    private final CellCalc.Settings set;
    private final CellCalc.Fixes fixes = new CellCalc.Fixes();
    private final CellCalc.Keeper keeper = new CellCalc.Keeper();
    private final CellCalc.Still still = new CellCalc.Still();
    private final CellCalc.Watch watch = new CellCalc.Watch();
    private final Set<String> sitesWhileStill = new HashSet<>();
    private TrackRecorder gps;
    private PowerManager.WakeLock cpu;
    private final SensorManager sensors;
    private final Sensor motion;
    private volatile boolean running;
    private long lastRead, lastFix, lastLimits, lastProbe, lastGpsTry;

    CellRecorder(Context c, CellCalc.Settings s, boolean background, Out o) {
        ctx = c.getApplicationContext(); set = s; out = o; holdCpu = background && s.keepAwake;
        reader = CellReader.get(ctx); h = reader.handler;
        sensors = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
        motion = sensors != null ? sensors.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION) : null;
    }

    static CellCalc.Settings settingsFrom(String json) {
        CellCalc.Settings s = new CellCalc.Settings();
        try {
            JSONObject o = new JSONObject(json);
            s.everyS = (int) Math.round(Math.max(10, Math.min(180, o.optDouble("everyS", s.everyS))));
            s.minM = (int) Math.round(Math.max(0, Math.min(1000, o.optDouble("minM", s.minM))));
            s.minBattery = (int) Math.round(Math.max(0, Math.min(90, o.optDouble("minBattery", s.minBattery))));
            s.maxHours = Math.max(0, Math.min(240, o.optDouble("maxHours", s.maxHours)));
            s.slowStill = o.optBoolean("slowStill", true);
            s.alert = o.optBoolean("alert", true);
            s.keepAwake = o.optBoolean("keepAwake", true);
        } catch (Exception ignored) { }
        return s;
    }

    boolean isRunning() { return running; }
    boolean isStill() { return still.isStill(); }
    boolean gpsOn() { return gps != null && gps.isRunning(); }

    /** @return falso se manca il permesso di posizione precisa. Con la posizione spenta parte lo stesso: le celle si leggono appena la si accende */
    boolean start() {
        if (running) return true;
        if (!TrackRecorder.hasFine(ctx)) return false;
        running = true;
        hold(true);
        h.post(() -> {   // da qui in poi tutto sul thread delle celle
            if (!running) return;
            lastRead = 0; lastFix = 0; lastLimits = 0;
            fixes.clear(); still.reset(SystemClock.elapsedRealtime()); watch.reset(); keeper.reset(); sitesWhileStill.clear();
            startGps();
            h.removeCallbacks(tick);
            tick.run();
        });
        return true;
    }

    void stop() {
        running = false;
        h.post(() -> {
            if (running) return;   // ripreso nel frattempo
            h.removeCallbacks(tick);
            cancelMotion();
            if (gps != null) { gps.shutdown(); gps = null; }
            hold(false);
        });
    }

    // ---------------------------------------------------------------- GPS
    private void startGps() {
        lastGpsTry = SystemClock.elapsedRealtime();
        if (gps == null) { gps = new TrackRecorder(ctx, p -> h.post(() -> onFix(p))); gps.tag = "antenne"; }
        TrackRecorder.Options o = new TrackRecorder.Options();
        o.intervalMs = Math.min(set.everyS, 30) * 1000L;   // oltre i 30 s il GPS resterebbe spento troppo a lungo per dare subito una posizione precisa
        o.sensors = false;
        gps.start(o);
    }

    private void onFix(double[] p) {
        if (!running) return;
        long now = SystemClock.elapsedRealtime();
        long at = now - Math.max(0, Math.min(60000, System.currentTimeMillis() - (long) p[0]));   // p[0]: ora del telefono all'istante della posizione
        fixes.add(at, p[1], p[2], p[3], p[4], p[12]);
        lastFix = now;
        if (set.slowStill && still.update(now, p[1], p[2], p[3])) { rest(); return; }
        if (!still.isStill() && now - lastRead >= set.everyS * 800L) read();
    }

    // ---------------------------------------------------------------- da fermo
    private final TriggerEventListener onMotion = new TriggerEventListener() {
        @Override public void onTrigger(TriggerEvent e) { h.post(() -> move("movimento")); }
    };
    private void rest() {
        if (gps != null) gps.stop();
        sitesWhileStill.clear();
        lastProbe = SystemClock.elapsedRealtime();
        TrackRecorder.log("antenne: fermo, GPS spento e una lettura al minuto");
        if (motion != null && sensors.requestTriggerSensor(onMotion, motion)) hold(false);   // il sensore sveglia il telefono da solo
    }
    private void move(String why) {
        if (!running || !still.isStill()) return;
        still.wake(SystemClock.elapsedRealtime());
        TrackRecorder.log("antenne: " + why + ", GPS riacceso");
        cancelMotion();
        hold(true);
        startGps();
        read();
    }
    private void cancelMotion() { if (motion != null) try { sensors.cancelTriggerSensor(onMotion, motion); } catch (Exception ignored) { } }

    // ---------------------------------------------------------------- ciclo
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (!running) return;
            long now = SystemClock.elapsedRealtime();
            if (now - lastLimits > 30000) { lastLimits = now; String why = limits(); if (why != null) { out.onAutoStop(why); return; } }
            if (!still.isStill()) {
                if (gps != null && !gps.isRunning() && now - lastGpsTry > 20000) startGps();   // posizione appena riaccesa nelle impostazioni, o GPS rifiutato all'avvio
                if (set.slowStill && now - lastFix > 20000 && still.update(now, Double.NaN, Double.NaN, Double.NaN)) rest();   // al chiuso senza posizioni
            } else if (motion == null && now - lastProbe > 300000) {   // senza sensore di movimento: un controllo ogni 5 minuti
                lastProbe = now; move("controllo");
            }
            long every = still.isStill() ? CellCalc.STILL_EVERY : set.everyS * 1000L;
            boolean waiting = !still.isStill() && lastFix > 0 && now - lastFix < every * 1.5;   // la prossima posizione farà partire la lettura
            if (now - lastRead >= (waiting ? every * 1.6 : every)) read();
            h.postDelayed(this, still.isStill() ? 15000 : 2000);
        }
    };

    private void read() {
        lastRead = SystemClock.elapsedRealtime();
        synchronized (this) { if (cpu != null && !cpu.isHeld()) cpu.acquire(10000); }   // da fermo: processore sveglio solo per questa lettura
        reader.read(0, this::onCells);
    }

    private void onCells(CellReader.Result r) {
        if (!running) return;
        CellCalc.Scan s = r.copy();
        double[] p = fixes.at(r.at);
        boolean rest = still.isStill();
        if (p != null && (rest || p[4] <= 120000)) {
            s.lat = p[0]; s.lon = p[1]; s.acc = p[2];
            s.spd = rest ? 0 : p[3]; s.fixAge = rest ? 0 : p[4];   // da fermo l'ultima posizione vale ancora
        }
        String ev = watch.update(s);
        if (ev != null) out.onSignal(ev, s, ev.equals("back") ? Math.max(0, s.t - watch.lostAt()) : 0);
        boolean keep = keeper.keep(s, set.minM);
        out.onScan(s, r, keep);
        if (rest && motion == null) {   // nessun sensore di movimento: un'antenna mai vista da fermi fa riaccendere il GPS
            CellCalc.Cell c = CellCalc.serving(s.cells);
            String site = c == null ? "" : CellCalc.siteKey(c);
            if (!site.isEmpty() && sitesWhileStill.add(site) && sitesWhileStill.size() > 2) move("antenna nuova");
        }
    }

    // ---------------------------------------------------------------- limiti
    private String limits() {
        if (set.maxHours > 0 && CellStore.elapsed(System.currentTimeMillis()) >= set.maxHours * 3600000) return "hours";
        if (set.minBattery > 0) {
            int[] b = battery(ctx);
            if (b[0] >= 0 && b[1] == 0 && b[0] <= set.minBattery) return "battery";
        }
        return null;
    }
    /** [carica %, 1 se in carica]; −1 se non nota */
    static int[] battery(Context c) {
        try {
            Intent i = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            return new int[] { level < 0 || scale <= 0 ? -1 : Math.round(level * 100f / scale), i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0 ? 1 : 0 };
        } catch (Exception e) { return new int[] { -1, 0 }; }
    }

    private synchronized void hold(boolean on) {
        if (!holdCpu) return;
        if (cpu == null) {
            cpu = ((PowerManager) ctx.getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SkyGuardian:antenne");
            cpu.setReferenceCounted(false);
        }
        if (on) cpu.acquire((long) ((set.maxHours > 0 ? set.maxHours : 48) * 3600000L) + 600000L);   // mai oltre la durata massima scelta
        else if (cpu.isHeld()) cpu.release();
    }
}
