package it.skyguardian.app;

import android.content.Context;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Riceve dall'app le unità di misura e ridisegna i widget che le mostrano */
@CapacitorPlugin(name = "Units")
public class UnitsPlugin extends Plugin {
    @PluginMethod
    public void set(PluginCall call) {
        Context ctx = getContext();
        Units.save(ctx, call.getString("temp", "c"), call.getString("speed", "kmh"), call.getString("length", "m"));
        BaseWidget.drawAll(ctx, WeatherWidget.class);
        BaseWidget.drawAll(ctx, AltitudeWidget.class);
        GpxWidget.updateAll(ctx);
        LiveWidget.updateAll(ctx);
        call.resolve();
    }
}
