package it.skyguardian.app;

/** Voto 0–10 di un'ora notturna: stessa formula del pannello «Nuvole & stasera» (sg-clouds.js) */
final class SkyScore {
    private SkyScore() { }

    /** Coperture e umidità in %, visibilità in m (NaN = non nota), altezze in gradi. -1 se c'è ancora luce. */
    static int of(double low, double mid, double high, double rh, double vis, double rain, double sunAlt, double moonAlt, double moonIllum) {
        if (sunAlt > -12 || Double.isNaN(low + mid + high)) return -1;
        double s = 10 * (1 - low / 100) * (1 - mid / 100) * (1 - 0.6 * high / 100);
        if (moonAlt > 0) s -= 3.5 * moonIllum * Math.min(1, moonAlt / 30);
        if (rh > 85) s -= 1;
        if (vis < 10000) s -= 1.5;
        if (rain > 0.1) s = 0;
        if (sunAlt > -18) s -= 0.5;
        return (int) Math.max(0, Math.min(10, Math.round(s)));
    }

    static String verdict(int s) {
        return s >= 8 ? "Ottima" : s >= 6 ? "Buona" : s >= 4 ? "Così così" : s >= 2 ? "Scarsa" : "Non si vede";
    }
}
