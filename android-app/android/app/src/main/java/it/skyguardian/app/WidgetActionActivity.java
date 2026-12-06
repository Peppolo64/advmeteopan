package it.skyguardian.app;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.widget.Toast;

/**
 * «Finestra lampo»: attività trasparente aperta dal tocco su un widget, solo per le azioni che usano il GPS
 * (misura dell'altitudine, avvio della registrazione GPX). Con l'app visibile per un istante Android concede
 * la posizione al servizio in primo piano senza il permesso «Consenti sempre». Avvia l'azione e si chiude.
 */
public class WidgetActionActivity extends Activity {
    static final String MEASURE = "it.skyguardian.app.widget.MEASURE";
    static final String GPX_START = "it.skyguardian.app.widget.GPX_START";
    static final String LIVE_START = "it.skyguardian.app.widget.LIVE_START";
    private boolean done;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        overridePendingTransition(0, 0);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (done) return;
        if (hasLocation()) { done = true; run(); close(); return; }
        if (Build.VERSION.SDK_INT >= 23) requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 1);
        else close();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        done = true;
        if (hasLocation()) run();
        else Toast.makeText(this, "Serve la posizione PRECISA: Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → «Usa posizione precisa»", Toast.LENGTH_LONG).show();
        close();
    }

    private boolean hasLocation() {
        // il GPS richiede la posizione PRECISA (con la sola approssimativa Android non lo accende)
        return Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void run() {
        Intent i = getIntent();
        int id = i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
        int value = i.getIntExtra(WidgetKit.EXTRA_VALUE, 0);
        try {
            if (MEASURE.equals(i.getAction())) {
                if (value > 0) new WidgetPrefs(this, id).setDuration(value);
                AltitudeService.start(this, id, value > 0 ? value : 10);
            } else if (LIVE_START.equals(i.getAction())) {
                LiveService.start(this);
            } else if (GPX_START.equals(i.getAction())) {
                if (!GpxWidget.startTracking(this)) Toast.makeText(this, "Impossibile avviare la registrazione: GPS spento?", Toast.LENGTH_LONG).show();
            }
        } catch (Exception e) {
            Toast.makeText(this, "SkyGuardian: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void close() {
        finish();
        overridePendingTransition(0, 0);
    }
}
