package it.skyguardian.app;

import android.content.ComponentName;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;

/**
 * Icona sulla schermata Home: tra gli activity-alias generati da scripts/build-logos.js ne resta attivo uno.
 * MainActivity non cambia (i widget continuano ad aprirla direttamente).
 */
@CapacitorPlugin(name = "Logo")
public class LogoPlugin extends Plugin {
    private static final String ORIGINAL = "original";

    private String base() { return MainActivity.class.getPackage().getName(); }
    private ComponentName alias(String id) {
        return new ComponentName(getContext().getPackageName(), base() + (ORIGINAL.equals(id) ? ".LogoOriginal" : ".Logo_" + id));
    }

    @SuppressWarnings("deprecation")
    private List<String> ids() throws PackageManager.NameNotFoundException {
        PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(),
            PackageManager.GET_ACTIVITIES | PackageManager.GET_DISABLED_COMPONENTS);
        List<String> out = new ArrayList<>();
        if (info.activities != null) for (ActivityInfo a : info.activities) {
            if (a.name.equals(base() + ".LogoOriginal")) out.add(ORIGINAL);
            else if (a.name.startsWith(base() + ".Logo_")) out.add(a.name.substring((base() + ".Logo_").length()));
        }
        return out;
    }

    private boolean enabled(String id) {
        int s = getContext().getPackageManager().getComponentEnabledSetting(alias(id));
        return s == PackageManager.COMPONENT_ENABLED_STATE_ENABLED || (s == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && ORIGINAL.equals(id));
    }

    @PluginMethod
    public void get(PluginCall call) {
        try {
            String current = ORIGINAL;
            for (String id : ids()) if (enabled(id)) { current = id; break; }
            JSObject r = new JSObject();
            r.put("id", current);
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String id = call.getString("id", ORIGINAL);
        try {
            List<String> all = ids();
            if (!all.contains(id)) { call.reject("logo non presente in questa versione"); return; }
            PackageManager pm = getContext().getPackageManager();
            // prima si accende il nuovo, poi si spengono gli altri: non si resta mai senza icona
            pm.setComponentEnabledSetting(alias(id), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            for (String other : all) if (!other.equals(id) && enabled(other))
                pm.setComponentEnabledSetting(alias(other), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
}
