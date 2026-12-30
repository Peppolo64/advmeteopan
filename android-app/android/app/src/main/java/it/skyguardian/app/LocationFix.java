package it.skyguardian.app;

import android.content.Context;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

/**
 * Un solo fix rapido e approssimativo (widget con posizione dinamica): se il telefono ha già una posizione di
 * meno di 2 minuti la usa subito; altrimenti chiede a fused, rete e GPS insieme e prende la prima che arriva;
 * allo scadere del tempo ripiega sull'ultima nota. Poi smette di ascoltare. Da chiamare sul thread principale.
 */
final class LocationFix {
    static final long FRESH_MS = 120000L, TIMEOUT_MS = 6000L;
    static final float FRESH_ACC_M = 2000f;

    interface Callback { void done(Location l); }

    private final LocationManager lm;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Callback cb;
    private boolean over;
    private final Runnable timeout = () -> finish(lastKnown());

    private final LocationListener listener = new LocationListener() {
        @Override public void onLocationChanged(Location l) { finish(l); }
        @Override public void onStatusChanged(String p, int s, Bundle e) { }
        @Override public void onProviderEnabled(String p) { }
        @Override public void onProviderDisabled(String p) { }
    };

    private LocationFix(Context ctx, Callback cb) {
        this.lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        this.cb = cb;
    }

    static LocationFix start(Context ctx, Callback cb) {
        LocationFix f = new LocationFix(ctx, cb);
        f.request();
        return f;
    }

    private void request() {
        Location last = lastKnown();
        if (last != null && System.currentTimeMillis() - last.getTime() < FRESH_MS && (!last.hasAccuracy() || last.getAccuracy() <= FRESH_ACC_M)) {
            finish(last);
            return;
        }
        int asked = 0;
        String[] providers = Build.VERSION.SDK_INT >= 31
            ? new String[] { "fused", LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER }
            : new String[] { LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER };
        for (String p : providers) {
            try {
                if (lm == null || !lm.getAllProviders().contains(p) || !lm.isProviderEnabled(p)) continue;
                lm.requestLocationUpdates(p, 0L, 0f, listener, Looper.getMainLooper());
                asked++;
            } catch (SecurityException | IllegalArgumentException ignored) { }   // GPS senza posizione precisa: restano gli altri
        }
        if (asked == 0) finish(last);
        else ui.postDelayed(timeout, TIMEOUT_MS);
    }

    private Location lastKnown() {
        Location best = null;
        if (lm == null) return null;
        for (String p : lm.getAllProviders()) {
            try {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            } catch (SecurityException | IllegalArgumentException ignored) { }
        }
        return best;
    }

    private void finish(Location l) {
        if (over) return;
        cancel();
        cb.done(l);
    }

    void cancel() {
        over = true;
        ui.removeCallbacks(timeout);
        try { if (lm != null) lm.removeUpdates(listener); } catch (Exception ignored) { }
    }
}
