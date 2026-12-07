package it.skyguardian.app;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;

/** Accelerometro acceso SOLO in volo (preset/profilo Volo): campioni a ~50 Hz in un AccelFilter. */
final class AccelSensor implements SensorEventListener {
    final AccelFilter filter = new AccelFilter();
    private final SensorManager sm;
    private final Sensor sensor;
    private boolean on;

    AccelSensor(Context ctx) {
        sm = (SensorManager) ctx.getApplicationContext().getSystemService(Context.SENSOR_SERVICE);
        sensor = sm != null ? sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) : null;
    }
    boolean available() { return sensor != null; }
    synchronized void start() { if (on || sensor == null) return; on = sm.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME); }
    synchronized void stop() { if (!on) return; sm.unregisterListener(this); on = false; filter.take(); }
    synchronized boolean isOn() { return on; }
    @Override public void onSensorChanged(SensorEvent e) { filter.add(e.values[0], e.values[1], e.values[2], e.timestamp); }
    @Override public void onAccuracyChanged(Sensor s, int a) { }
}
