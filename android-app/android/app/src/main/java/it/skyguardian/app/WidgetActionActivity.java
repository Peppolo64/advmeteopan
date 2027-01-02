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
 * Per i widget con posizione dinamica (LOCATE) resta invisibile il tempo di un fix rapido (al massimo 6 s).
 */
public class WidgetActionActivity extends Activity {
    static final String MEASURE = "it.skyguardian.app.widget.MEASURE";
    static final String GPX_START = "it.skyguardian.app.widget.GPX_START";
    static final String LIVE_START = "it.skyguardian.app.widget.LIVE_START";
    static final String CELL_START = "it.skyguardian.app.widget.CELL_START";
    static final String CELL_READ = "it.skyguardian.app.widget.CELL_READ";
    static final String LOCATE = "it.skyguardian.app.widget.LOCATE";
    static final String EXTRA_PROVIDER = "provider";
    private boolean done;
    private LocationFix fix;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        overridePendingTransition(0, 0);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (done) return;
        if (hasLocation()) { done = true; go(); return; }
        if (Build.VERSION.SDK_INT >= 23) requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 1);
        else close();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        done = true;
        if (hasLocation()) { go(); return; }
        if (locating()) {
            Toast.makeText(this, "Senza il permesso di posizione il widget usa l'ultima posizione salvata", Toast.LENGTH_LONG).show();
            refreshWidget();
        } else Toast.makeText(this, "Serve la posizione PRECISA: Impostazioni → App → SkyGuardian → Autorizzazioni → Posizione → «Usa posizione precisa»", Toast.LENGTH_LONG).show();
        close();
    }

    @Override
    protected void onDestroy() {
        if (fix != null) fix.cancel();
        super.onDestroy();
    }

    private boolean locating() { return LOCATE.equals(getIntent().getAction()); }

    private void go() {
        if (CELL_READ.equals(getIntent().getAction())) { readCells(); return; }
        if (!locating()) { run(); close(); return; }
        final int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
        fix = LocationFix.start(this, l -> {
            if (l != null) new WidgetPrefs(this, id).moveTo(l.getLatitude(), l.getLongitude());
            else Toast.makeText(this, "Posizione non disponibile (localizzazione spenta?): uso l'ultima salvata", Toast.LENGTH_LONG).show();
            refreshWidget();
            close();
        });
    }

    /** Widget «Rete»: una lettura delle celle con la finestra lampo visibile, poi si chiude (al massimo 4 s) */
    private void readCells() {
        if (!CellReader.available(this)) { NetWidget.updateAll(this); close(); return; }
        CellReader.get(this).read(0, r -> {
            NetWidget.saveReading(getApplicationContext(), r);
            NetWidget.updateAll(getApplicationContext());
            runOnUiThread(this::close);
        });
    }

    private void refreshWidget() {
        try {
            int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
            sendBroadcast(new Intent(this, Class.forName(getIntent().getStringExtra(EXTRA_PROVIDER)))
                .setAction(WidgetKit.ACTION_REFRESH).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        } catch (Exception ignored) { }
    }

    private boolean hasLocation() {
        // posizione dinamica: basta quella approssimativa
        if (locating() && Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) return true;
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
            } else if (CELL_START.equals(i.getAction())) {
                String why = CellControl.start(this, true, CellControl.lastSettings(this), false);
                if (!why.isEmpty()) Toast.makeText(this, why, Toast.LENGTH_LONG).show();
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
