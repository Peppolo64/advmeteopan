package it.skyguardian.app;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/** Generato da weathericons.js (scripts/build-weather-icons.js): non modificare a mano. */
final class WeatherIcons {
    private WeatherIcons() { }

    /** Tipi con sole di giorno e luna di notte */
    static final Set<String> WITH_LUMINARY = new HashSet<>(Arrays.asList("clear", "mostly", "partly", "fog", "drizzle", "rain", "snow"));

    static String kindOf(int code) {
        switch (code) {
            case 0: return "clear";
            case 1: return "mostly";
            case 2: return "partly";
            case 3: return "overcast";
            case 45: return "fog";
            case 48: return "fog";
            case 51: return "drizzle";
            case 53: return "drizzle";
            case 55: return "drizzle";
            case 56: return "drizzle";
            case 57: return "drizzle";
            case 61: return "rain";
            case 63: return "rain";
            case 65: return "rain_heavy";
            case 66: return "rain_heavy";
            case 67: return "rain_heavy";
            case 71: return "snow";
            case 73: return "snow";
            case 75: return "snow_heavy";
            case 77: return "snow";
            case 80: return "rain";
            case 81: return "rain";
            case 82: return "rain_heavy";
            case 85: return "snow";
            case 86: return "snow_heavy";
            case 95: return "thunder";
            case 96: return "hail";
            case 99: return "hail";
            default: return "overcast";
        }
    }

    /** Nome della risorsa: wx_<tipo>_day / wx_<tipo>_night, o wx_<tipo> */
    static String name(int code, boolean night) {
        String k = kindOf(code);
        return "wx_" + k + (WITH_LUMINARY.contains(k) ? (night ? "_night" : "_day") : "");
    }

    /** Risorsa vettoriale dell'icona */
    static int res(int code, boolean night) {
        switch (name(code, night)) {
            case "wx_clear_day": return R.drawable.wx_clear_day;
            case "wx_clear_night": return R.drawable.wx_clear_night;
            case "wx_mostly_day": return R.drawable.wx_mostly_day;
            case "wx_mostly_night": return R.drawable.wx_mostly_night;
            case "wx_partly_day": return R.drawable.wx_partly_day;
            case "wx_partly_night": return R.drawable.wx_partly_night;
            case "wx_overcast": return R.drawable.wx_overcast;
            case "wx_fog_day": return R.drawable.wx_fog_day;
            case "wx_fog_night": return R.drawable.wx_fog_night;
            case "wx_drizzle_day": return R.drawable.wx_drizzle_day;
            case "wx_drizzle_night": return R.drawable.wx_drizzle_night;
            case "wx_rain_day": return R.drawable.wx_rain_day;
            case "wx_rain_night": return R.drawable.wx_rain_night;
            case "wx_rain_heavy": return R.drawable.wx_rain_heavy;
            case "wx_snow_day": return R.drawable.wx_snow_day;
            case "wx_snow_night": return R.drawable.wx_snow_night;
            case "wx_snow_heavy": return R.drawable.wx_snow_heavy;
            case "wx_thunder": return R.drawable.wx_thunder;
            case "wx_hail": return R.drawable.wx_hail;
            default: return R.drawable.wx_overcast;
        }
    }
}
