package it.skyguardian.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;

/**
 * Servizio in primo piano di tipo «location» per rilevare le antenne ad app chiusa («Esegui in background» in Reti mobili).
 * Notifica sempre visibile con Pausa/Riprendi e Ferma. Parte solo quando lo avvia l'utente (pannello, widget «Rete» o
 * GPS Tracking collegato) e si chiude con Ferma, con la batteria bassa o dopo le ore scelte.
 */
public class CellService extends Service {
    static final String ACTION_START = "it.skyguardian.app.CELLS_START", ACTION_STOP = "it.skyguardian.app.CELLS_STOP",
        ACTION_PAUSE = "it.skyguardian.app.CELLS_PAUSE", ACTION_RESUME = "it.skyguardian.app.CELLS_RESUME";
    private static final String CHANNEL = "skyguardian_cells", ALERTS = "skyguardian_cells_alert";
    private static final int NOTIFICATION_ID = 4110, SIGNAL_ID = 4111, STOPPED_ID = 4112;
    private static CellService current;

    private CellRecorder recorder;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private volatile CellCalc.Scan last;
    private int ticks, lastStartId;
    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            updateNotification();
            // widget «Rete»: ogni 10 s e solo a schermo acceso (a schermo spento non lo vede nessuno)
            if (++ticks % 2 == 0 && PowerInfo.screenOn(CellService.this)) NetWidget.updateAll(CellService.this);
            handler.postDelayed(this, 5000);
        }
    };

    static void command(Context ctx, String action) {
        Intent i = new Intent(ctx, CellService.class).setAction(action);
        if (ACTION_START.equals(action) && Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
    }
    /** Chiude il servizio. Se è stato appena richiesto e non è ancora partito si chiude da solo alla partenza: fermarlo prima farebbe chiudere l'app ad Android */
    static void stop(Context ctx) {
        final CellService s = current;
        if (s != null) s.handler.post(() -> {
            if (s.recorder != null) { s.recorder.stop(); s.recorder = null; }
            s.stopSelf(s.lastStartId);   // se nel frattempo è stato richiesto un nuovo avvio, il servizio resta
        });
    }
    static void pauseNow(Context c) {
        CellStore.pause(System.currentTimeMillis());
        CellService s = current;
        if (s != null) s.handler.post(() -> { if (s.recorder != null) s.recorder.stop(); s.updateNotification(); });
    }
    static void resumeNow(Context c) {
        CellStore.resume(System.currentTimeMillis());
        CellService s = current;
        if (s != null) s.handler.post(() -> { if (s.recorder != null) s.recorder.start(); s.updateNotification(); });
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        lastStartId = startId;
        if (!ACTION_START.equals(action) && !CellStore.isActive()) {   // pulsante di un widget rimasto indietro: il rilevamento non c'è più
            NetWidget.updateAll(this);
            if (current == null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(action)) { CellControl.stop(this, "notification"); return START_NOT_STICKY; }
        if (ACTION_PAUSE.equals(action)) { CellControl.pause(this, "notification"); return START_NOT_STICKY; }
        if (ACTION_RESUME.equals(action)) { CellControl.resume(this, "notification"); return START_NOT_STICKY; }

        createChannels(this);
        Notification n = build("Avvio del rilevamento…", false);
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIFICATION_ID, n);
        current = this;
        if (!CellStore.isActive()) { stopSelf(startId); return START_NOT_STICKY; }   // fermato prima che il servizio partisse
        if (recorder == null) recorder = new CellRecorder(this, CellRecorder.settingsFrom(CellStore.settings()), true, new CellControl.Out(this) {
            @Override public void onScan(CellCalc.Scan s, CellReader.Result r, boolean stored) { last = s; super.onScan(s, r, stored); }
        });
        if (!recorder.start()) { CellControl.stop(this, "permission"); return START_NOT_STICKY; }
        handler.removeCallbacks(refresh);
        handler.postDelayed(refresh, 2000);
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(refresh);
        if (recorder != null) recorder.stop();
        recorder = null;
        if (current == this) current = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    /** Il rilevamento va avanti ma è rallentato perché il telefono è fermo */
    static boolean still() { CellService s = current; return s != null && s.recorder != null && s.recorder.isStill(); }

    // ---------------------------------------------------------------- notifiche
    private static void createChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Rilevamento antenne", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Visibile solo mentre le antenne sono rilevate in background");
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(ALERTS) == null) {
            NotificationChannel ch = new NotificationChannel(ALERTS, "Avvisi del segnale", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("Segnale perso o tornato durante un rilevamento, e rilevamento fermato da solo");
            nm.createNotificationChannel(ch);
        }
    }
    private static int flags() { return PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0); }
    private static PendingIntent open(Context c) {
        Intent i = new Intent(c, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(Uri.parse("skyguardian-panel://sectionReti/notifica"))
            .putExtra(MainActivity.EXTRA_PANEL, "sectionReti").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 8110, i, flags());
    }
    private PendingIntent servicePi(String action, int code) { return PendingIntent.getService(this, code, new Intent(this, CellService.class).setAction(action), flags()); }

    private Notification build(String text, boolean paused) {
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(paused ? "SkyGuardian · antenne in pausa" : "SkyGuardian rileva le antenne")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(open(this))
            .addAction(0, paused ? "Riprendi" : "Pausa", servicePi(paused ? ACTION_RESUME : ACTION_PAUSE, 42))
            .addAction(0, "Ferma", servicePi(ACTION_STOP, 41))
            .build();
    }
    private void updateNotification() {
        if (!CellStore.isActive()) return;
        boolean paused = CellStore.isPaused();
        CellCalc.Stats st = CellStore.stats;
        String counts = count(st.sites.size(), "antenna", "antenne") + " · " + count(st.scans, "lettura", "letture") + " · " + WidgetKit.dur(CellStore.elapsed(System.currentTimeMillis()));
        String text = paused ? "GPS spento · " + counts : (last == null ? "In attesa della prima lettura" : CellCalc.signalText(last)) + " · " + counts;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(NOTIFICATION_ID, build(text, paused));
    }
    static String count(int n, String one, String many) { return n + " " + (n == 1 ? one : many); }

    private static void notice(Context c, int id, String title, String text) {
        try {
            createChannels(c);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(id, new NotificationCompat.Builder(c, ALERTS).setSmallIcon(c.getApplicationInfo().icon).setContentTitle(title).setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text)).setAutoCancel(true).setContentIntent(open(c)).build());
        } catch (Exception ignored) { }
    }
    static void signalNotice(Context c, boolean lost, CellCalc.Scan s, long lostForMs) {
        String at = WidgetKit.hhmm(s.t);
        if (lost) notice(c, SIGNAL_ID, "📵 Segnale perso", "Alle " + at + (s.hasPos() ? ": il punto è segnato sulla mappa delle antenne" : ""));
        else notice(c, SIGNAL_ID, "📶 Segnale tornato", "Alle " + at + (lostForMs > 0 ? ", dopo " + lasted(lostForMs) : "") + " · " + CellCalc.signalText(s));
    }
    static String lasted(long ms) {
        long s = ms / 1000;
        return s < 60 ? s + " secondi" : s < 600 ? s / 60 + " min" + (s % 60 > 0 ? " " + s % 60 + " s" : "") : s < 3600 ? Math.round(s / 60.0) + " minuti" : s / 3600 + " h " + (s / 60) % 60 + " min";
    }
    static void stopNotice(Context c, String reason, int scans, int sites) {
        String why = "battery".equals(reason) ? "Batteria bassa" : "Raggiunta la durata massima scelta";
        notice(c, STOPPED_ID, "📡 Rilevamento antenne fermato", why + " · " + count(scans, "lettura", "letture") + ", " + count(sites, "antenna", "antenne") + ". Si salvano da sole quando apri l'app.");
    }
}
