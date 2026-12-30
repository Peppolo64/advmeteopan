package it.skyguardian.app;

import android.content.Context;
import android.location.Address;
import android.location.Geocoder;

import org.json.JSONObject;

import java.util.List;
import java.util.Locale;

/** Nome del comune per due coordinate (con rete): Geocoder di sistema, altrimenti OpenStreetMap. Bloccante. */
final class PlaceName {
    private PlaceName() { }

    static String of(Context ctx, double la, double lo) {
        String name = null;
        try {
            if (Geocoder.isPresent()) {
                @SuppressWarnings("deprecation") List<Address> a = new Geocoder(ctx, Locale.ITALY).getFromLocation(la, lo, 1);
                if (a != null && !a.isEmpty()) name = a.get(0).getLocality() != null ? a.get(0).getLocality() : a.get(0).getSubAdminArea();
            }
        } catch (Exception ignored) { }
        if (name == null) {   // telefoni senza servizi Google: OpenStreetMap (Nominatim)
            try {
                WidgetNet.BuildConfigInfo.init(ctx);
                JSONObject r = new JSONObject(WidgetNet.get(String.format(Locale.ROOT,
                    "https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=it&lat=%.4f&lon=%.4f", la, lo), 5000));
                JSONObject ad = r.optJSONObject("address");
                if (ad != null) for (String k : new String[] { "city", "town", "village", "municipality", "county" }) if (!ad.optString(k, "").isEmpty()) { name = ad.optString(k); break; }
            } catch (Exception ignored) { }
        }
        return name;
    }
}
