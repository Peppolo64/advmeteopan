package it.skyguardian.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import java.util.Calendar;

/**
 * Aggiornamento giornaliero dei widget all'ora scelta: una sveglia INESATTA per widget
 * (setAndAllowWhileIdle, nessun permesso «sveglie esatte»: Android può ritardarla di qualche minuto).
 * Nessuna sveglia per i widget «solo al tocco». Dopo un riavvio il sistema le cancella: le riprogramma
 * WidgetScheduler.BootReceiver, che non fa altro.
 */
final class WidgetScheduler {
    private WidgetScheduler() { }

    @SuppressWarnings("unchecked")
    static final Class<? extends BaseWidget>[] SCHEDULED = new Class[] { MoonWidget.class, SunWidget.class, WeatherWidget.class, SkyWidget.class };

    private static int flags() { return PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0); }

    private static PendingIntent pi(Context ctx, Class<?> cls, String action, int id) {
        Intent i = new Intent(ctx, cls).setAction(action).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .setData(Uri.parse("skyguardian-alarm://" + action + "/" + id));
        return PendingIntent.getBroadcast(ctx, 50000 + id, i, flags());
    }

    static long nextAt(int hour, int minute, long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, hour); c.set(Calendar.MINUTE, minute); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        if (c.getTimeInMillis() <= now + 30000) c.add(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }

    static void schedule(Context ctx, Class<?> cls, int id) {
        WidgetPrefs p = new WidgetPrefs(ctx, id);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = pi(ctx, cls, WidgetKit.ACTION_DAILY, id);
        if (!p.configured() || !WidgetPrefs.MODE_DAILY.equals(p.mode())) { am.cancel(pi); return; }
        set(am, nextAt(p.hour(), p.minute(), System.currentTimeMillis()), pi);
    }

    /** Un solo nuovo tentativo (meteo senza rete) dopo un'ora */
    static void retryLater(Context ctx, Class<?> cls, int id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent i = new Intent(ctx, cls).setAction(WidgetKit.ACTION_RETRY).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .setData(Uri.parse("skyguardian-alarm://retry/" + id));
        set(am, System.currentTimeMillis() + 3600000L, PendingIntent.getBroadcast(ctx, 60000 + id, i, flags()));
    }

    private static void set(AlarmManager am, long at, PendingIntent pi) {
        if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.set(AlarmManager.RTC_WAKEUP, at, pi);
    }

    static void cancel(Context ctx, Class<?> cls, int id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pi(ctx, cls, WidgetKit.ACTION_DAILY, id));
    }

    static void rescheduleAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        for (Class<? extends BaseWidget> cls : SCHEDULED) {
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, cls));
            if (ids != null) for (int id : ids) schedule(ctx, cls, id);
        }
    }

    /** Riavvio del telefono, aggiornamento dell'app, cambio di ora o fuso: riprogramma le sveglie (nient'altro). */
    public static class BootReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            String a = intent.getAction();
            if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)
                || Intent.ACTION_TIME_CHANGED.equals(a) || Intent.ACTION_TIMEZONE_CHANGED.equals(a)) {
                rescheduleAll(ctx.getApplicationContext());
            }
        }
    }
}
