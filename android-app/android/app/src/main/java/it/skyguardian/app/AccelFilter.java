package it.skyguardian.app;

/**
 * Accelerometro in volo (Java puro, testato in scripts/test-widgets.js). Indipendente dall'orientamento del telefono:
 * - fattore di carico n = |a| / g (1,00 in volo livellato), media del periodo contro le vibrazioni;
 * - accelerazione dinamica = a − gravità stimata (filtro passa-basso lento, ~5 s, nel riferimento del telefono),
 *   con la componente verticale (lungo la gravità stimata, + verso l'alto) e quella orizzontale.
 * Il telefono storto non conta (si usano solo modulo e proiezioni sulla gravità stimata); i movimenti della mano
 * e le vibrazioni si attenuano con la media del periodo (1 s).
 */
final class AccelFilter {
    static final double G = 9.80665;
    private static final double TAU_S = 5.0;   // costante di tempo della gravità stimata

    private double gx = Double.NaN, gy, gz;    // gravità stimata (m/s², riferimento del telefono)
    private long lastNs;
    private double sumN, sdx, sdy, sdz;   // somme del periodo: modulo e VETTORE dinamico (il rumore si annulla nella media)
    private int n;

    /** Un campione dell'accelerometro (m/s², come TYPE_ACCELEROMETER) all'istante tNs (ns) */
    synchronized void add(double ax, double ay, double az, long tNs) {
        if (Double.isNaN(gx)) { gx = ax; gy = ay; gz = az; lastNs = tNs; }
        double dt = Math.max(0, Math.min(1, (tNs - lastNs) / 1e9));
        lastNs = tNs;
        double k = dt / (TAU_S + dt);
        gx += k * (ax - gx); gy += k * (ay - gy); gz += k * (az - gz);
        double mag = Math.sqrt(ax * ax + ay * ay + az * az);
        sumN += mag / G; sdx += ax - gx; sdy += ay - gy; sdz += az - gz; n++;
    }

    /**
     * Medie dal periodo precedente e azzeramento: [fattore di carico, dinamica |media(a−g)| (m/s²), verticale (m/s²),
     * orizzontale (m/s²), fattore di carico (ripetuto per min/max tra periodi), campioni]. NaN senza campioni.
     */
    synchronized double[] take() {
        if (n == 0) return new double[] { Double.NaN, Double.NaN, Double.NaN, Double.NaN, Double.NaN, Double.NaN, 0 };
        // dinamica: modulo del vettore MEDIO (non media dei moduli: il rumore del sensore e le vibrazioni
        // rapide si annullano invece di sommarsi), verticale lungo la gravità stimata (+ verso l'alto)
        double dx = sdx / n, dy = sdy / n, dz = sdz / n, gm = Math.sqrt(gx * gx + gy * gy + gz * gz);
        double dyn = Math.sqrt(dx * dx + dy * dy + dz * dz), vert = gm > 0 ? (dx * gx + dy * gy + dz * gz) / gm : 0;
        double hor = Math.sqrt(Math.max(0, dyn * dyn - vert * vert)), nf = sumN / n;
        double[] r = { nf, dyn, vert, hor, nf, nf, n };   // min/max = media del periodo (si confrontano le medie di 1 s)
        sumN = sdx = sdy = sdz = 0; n = 0;
        return r;
    }
}
