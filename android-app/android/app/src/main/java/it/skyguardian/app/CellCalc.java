package it.skyguardian.app;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Reti mobili: calcoli senza Android (provati con javac da scripts/test-cells-native.js, a confronto con cells.js).
 * Qui c'è solo ciò che serve ad app chiusa (notifica, widget, decisioni del rilevamento): la pagina rifà tutto da sé
 * partendo dalle letture grezze.
 *
 * Forma di una cella nel file e negli eventi, campi separati da «:» (vuoto = assente), la stessa di cells.js:
 *   gen : stato : MCC : MNC : TAC/LAC : CID/ECI/NCI : PCI/PSC/BSIC : canale : banda : larghezza kHz : potenza dBm : qualità dB :
 *   disturbo dB : RSSI dBm : CQI : TA : CSI-RSRP : CSI-RSRQ : CSI-SINR : età ms : SIM
 * Rilevazione: N,t,lat,lon,acc,velocità,età posizione,rete,servizio,dati|cella|cella…
 */
final class CellCalc {
    private static final double NA = Double.NaN;
    static final String[] LEVEL = { "Pessimo", "Debole", "Discreto", "Buono", "Ottimo" };

    private CellCalc() { }

    static boolean fin(double v) { return !Double.isNaN(v) && !Double.isInfinite(v); }

    // ---------------------------------------------------------------- cella
    static final class Cell {
        int gen, st, sim;             // gen 2, 3, 4, 5 · st 1 in uso, 2 aggregata, 0 vicina · sim 0 dati, 1 altra
        String mcc = "", mnc = "";
        double tac = NA, cid = NA, pci = NA, arfcn = NA, band = NA, bw = NA, dbm = NA, q = NA, snr = NA, rssi = NA, cqi = NA, ta = NA, csiP = NA, csiQ = NA, csiS = NA, age = NA;

        Cell(int gen, int st) { this.gen = gen; this.st = st; }

        String encode() {
            StringBuilder b = new StringBuilder().append(gen).append(':').append(st).append(':').append(mcc).append(':').append(mnc);
            for (double v : new double[] { tac, cid, pci, arfcn, band, bw, dbm, q, snr, rssi, cqi, ta, csiP, csiQ, csiS, age }) b.append(':').append(num(v));
            return b.append(':').append(sim).toString();
        }

        static Cell decode(String s) {
            String[] p = s.split(":", -1);
            if (p.length < 21) return null;
            Cell c = new Cell((int) dbl(p[0]), (int) dbl(p[1]));
            c.mcc = p[2]; c.mnc = p[3];
            c.tac = dbl(p[4]); c.cid = dbl(p[5]); c.pci = dbl(p[6]); c.arfcn = dbl(p[7]); c.band = dbl(p[8]); c.bw = dbl(p[9]); c.dbm = dbl(p[10]); c.q = dbl(p[11]);
            c.snr = dbl(p[12]); c.rssi = dbl(p[13]); c.cqi = dbl(p[14]); c.ta = dbl(p[15]); c.csiP = dbl(p[16]); c.csiQ = dbl(p[17]); c.csiS = dbl(p[18]); c.age = dbl(p[19]);
            c.sim = fin(dbl(p[20])) ? (int) dbl(p[20]) : 0;
            return c;
        }
    }

    /** Numero senza decimali inutili; assente = stringa vuota */
    static String num(double v) {
        if (!fin(v)) return "";
        if (v == Math.rint(v) && Math.abs(v) < 1e17) return Long.toString((long) v);
        return String.format(Locale.ROOT, "%.1f", v);
    }
    static double dbl(String s) { if (s == null || s.isEmpty()) return NA; try { return Double.parseDouble(s); } catch (NumberFormatException e) { return NA; } }

    // ---------------------------------------------------------------- rilevazione
    static final class Scan {
        long t;
        double lat = NA, lon = NA, acc = NA, spd = NA, fixAge = NA;
        String net = "";               // tipo di rete comunicato dal telefono (LTE, LTE_CA, NR_NSA…)
        int svc = 0;                   // 0 in servizio, 1 nessun servizio, 2 solo emergenze, 3 radio spenta (modalità aereo)
        int data = -1;                 // 1 dati mobili attivi, 0 spenti, -1 non noto
        List<Cell> cells = new ArrayList<>();

        boolean hasPos() { return fin(lat) && fin(lon); }

        String line() {
            StringBuilder b = new StringBuilder("N,").append(t).append(',')
                .append(hasPos() ? String.format(Locale.ROOT, "%.7f,%.7f", lat, lon) : ",").append(',')
                .append(fin(acc) ? String.format(Locale.ROOT, "%.1f", acc) : "").append(',').append(fin(spd) ? String.format(Locale.ROOT, "%.1f", spd) : "").append(',')
                .append(num(Math.rint(fixAge))).append(',').append(net).append(',').append(svc).append(',').append(data >= 0 ? Integer.toString(data) : "");
            for (Cell c : cells) b.append('|').append(c.encode());
            return b.toString();
        }

        static Scan parse(String line) {
            String[] parts = line.split("\\|"), h = parts[0].split(",", -1);
            if (h.length < 10 || !h[0].equals("N")) return null;
            Scan s = new Scan();
            s.t = (long) dbl(h[1]); s.lat = dbl(h[2]); s.lon = dbl(h[3]); s.acc = dbl(h[4]); s.spd = dbl(h[5]); s.fixAge = dbl(h[6]);
            s.net = h[7]; s.svc = fin(dbl(h[8])) ? (int) dbl(h[8]) : 0; s.data = fin(dbl(h[9])) ? (int) dbl(h[9]) : -1;
            for (int i = 1; i < parts.length; i++) { Cell c = Cell.decode(parts[i]); if (c != null) s.cells.add(c); }
            return s;
        }
    }

    // ---------------------------------------------------------------- scelta e codici (come cells.js)
    /** Cella in uso per la SIM dei dati: quella registrata; con più candidate, quella con il codice noto e poi la più forte */
    static Cell serving(List<Cell> cells) {
        Cell best = null;
        for (int pass = 0; pass < 2 && best == null; pass++) for (Cell c : cells) {
            if (c.st != 1 || (pass == 0 && c.sim != 0)) continue;
            if (best == null || better(c, best)) best = c;
        }
        return best;
    }
    private static boolean better(Cell a, Cell b) {
        boolean ka = validCid(a), kb = validCid(b);
        if (ka != kb) return ka;
        return power(a) > power(b);
    }
    static boolean validCid(Cell c) { return fin(c.cid) && c.cid >= 1 && c.cid <= (c.gen == 2 ? 65534 : c.gen == 5 ? 68719476735d : 268435454); }
    private static double power(Cell c) { double v = dbm(c); return fin(v) ? v : -200; }

    /** Potenza plausibile in dBm (stesse regole di cells.js: segno e decimi corretti, valori impossibili scartati) */
    static double dbm(Cell c) {
        double v = c.dbm;
        if (!fin(v)) return NA;
        if (c.gen >= 4) {
            if (v >= 400) v /= 10;
            if (v > 0) v = -v;
            return c.gen == 4 ? in(v, -140, -40) : in(v, -156, -31);
        }
        return c.gen == 3 ? in(v, -121, -24) : in(v, -113, -40);
    }
    private static double in(double v, double lo, double hi) { return v >= lo && v <= hi ? v : NA; }

    static String mnc2(String mnc) { return mnc.length() == 1 ? "0" + mnc : mnc; }
    /** Codice unico della cella ("" se il telefono non lo comunica) */
    static String key(Cell c) {
        if (!validCid(c) || c.mcc.isEmpty()) return "";
        if (c.gen == 2) return !fin(c.tac) || c.tac < 1 || c.tac > 65533 ? "" : "2." + c.mcc + "." + mnc2(c.mnc) + "." + (long) c.tac + "." + (long) c.cid;
        return c.gen + "." + c.mcc + "." + mnc2(c.mnc) + "." + (long) c.cid;
    }
    /** Codice dell'antenna (sito): eNB in 4G, gNB in 5G, numero senza l'ultima cifra in 2G e 3G */
    static String siteKey(Cell c) {
        if (key(c).isEmpty()) return "";
        long id = (long) c.cid; String p = c.gen + "." + c.mcc + "." + mnc2(c.mnc) + ".";
        if (c.gen >= 4) return p + id / (c.gen == 4 ? 256 : 4096);
        if (c.gen == 3) return p + id / 65536 + "." + (id % 65536) / 10;
        return p + (long) c.tac + "." + id / 10;
    }
    static String siteId(String siteKey) {
        String[] p = siteKey.split("\\.");
        StringBuilder b = new StringBuilder();
        for (int i = 3; i < p.length; i++) b.append(i > 3 ? "-" : "").append(p[i]);
        return b.toString();
    }
    /** Numero della cella dentro l'antenna ("" se non noto) */
    static String sector(Cell c) {
        if (!validCid(c)) return "";
        long id = (long) c.cid;
        return "cella " + (c.gen == 4 ? id % 256 : c.gen == 5 ? id % 4096 : id % 65536 % 10);
    }

    private static final int[][] LIMITS = { { -105, -97, -89, -75 }, { -105, -95, -85, -75 }, { -110, -100, -90, -80 }, { -110, -100, -90, -80 } };
    /** Livello del segnale da 0 (pessimo) a 4 (ottimo); -1 se non noto */
    static int level(int gen, double dbm) {
        if (!fin(dbm)) return -1;
        int n = 0;
        for (int x : LIMITS[Math.max(0, Math.min(3, gen - 2))]) if (dbm >= x) n++;
        return n;
    }

    // ---------------------------------------------------------------- rete
    private static final Map<String, String> NETS = new HashMap<>();
    static {
        String[] m = { "NR=5G", "NR_NSA=5G", "NR_ADVANCED=5G+", "NR_NSA_MMWAVE=5G+", "LTE=LTE", "LTE_CA=LTE+", "LTE_ADVANCED_PRO=LTE+", "HSPAP=H+", "HSPA=H", "HSDPA=H", "HSUPA=H",
            "UMTS=3G", "TD_SCDMA=3G", "EDGE=E", "GPRS=G", "GSM=2G" };
        for (String s : m) NETS.put(s.substring(0, s.indexOf('=')), s.substring(s.indexOf('=') + 1));
    }
    static String netLabel(String net, Cell serving) {
        String n = NETS.get(net);
        if (n != null) return n;
        if (serving == null) return "IWLAN".equals(net) ? "Wi-Fi" : "—";
        return serving.gen == 2 ? "2G" : serving.gen == 3 ? "3G" : serving.gen == 4 ? "LTE" : "5G";
    }
    /** Nome del tipo di rete: TelephonyManager.NETWORK_TYPE_* e, se noto, TelephonyDisplayInfo.OVERRIDE_* */
    static String netName(int type, int override) {
        if (override == 1 && type == 13) return "LTE_CA";
        if (override == 2 && type == 13) return "LTE_ADVANCED_PRO";
        if (override == 3) return "NR_NSA";
        if (override == 4) return "NR_NSA_MMWAVE";
        if (override == 5) return "NR_ADVANCED";
        switch (type) {
            case 1: return "GPRS"; case 2: return "EDGE"; case 3: return "UMTS"; case 8: return "HSDPA"; case 9: return "HSUPA"; case 10: return "HSPA"; case 13: return "LTE";
            case 15: return "HSPAP"; case 16: return "GSM"; case 17: return "TD_SCDMA"; case 18: return "IWLAN"; case 20: return "NR"; default: return "";
        }
    }

    // [banda, primo canale, ultimo canale, nome] in discesa: le stesse di cells.js (il test le confronta)
    private static final int[][] LTE = {
        { 1, 0, 599, 2100 }, { 2, 600, 1199, 1900 }, { 3, 1200, 1949, 1800 }, { 4, 1950, 2399, 2100 }, { 5, 2400, 2649, 850 }, { 6, 2650, 2749, 850 }, { 7, 2750, 3449, 2600 }, { 8, 3450, 3799, 900 },
        { 9, 3800, 4149, 1800 }, { 10, 4150, 4749, 2100 }, { 11, 4750, 4949, 1500 }, { 12, 5010, 5179, 700 }, { 13, 5180, 5279, 700 }, { 14, 5280, 5379, 700 }, { 17, 5730, 5849, 700 }, { 18, 5850, 5999, 850 },
        { 19, 6000, 6149, 850 }, { 20, 6150, 6449, 800 }, { 21, 6450, 6599, 1500 }, { 22, 6600, 7399, 3500 }, { 23, 7500, 7699, 2000 }, { 24, 7700, 8039, 1600 }, { 25, 8040, 8689, 1900 }, { 26, 8690, 9039, 850 },
        { 27, 9040, 9209, 850 }, { 28, 9210, 9659, 700 }, { 29, 9660, 9769, 700 }, { 30, 9770, 9869, 2300 }, { 31, 9870, 9919, 450 }, { 32, 9920, 10359, 1500 }, { 38, 37750, 38249, 2600 }, { 39, 38250, 38649, 1900 },
        { 40, 38650, 39649, 2300 }, { 41, 39650, 41589, 2500 }, { 42, 41590, 43589, 3500 }, { 43, 43590, 45589, 3700 }, { 65, 65536, 66435, 2100 }, { 66, 66436, 67335, 2100 }, { 67, 67336, 67535, 700 },
        { 69, 67836, 68335, 2600 }, { 71, 68586, 68935, 600 }, { 75, 69466, 70315, 1500 }, { 76, 70316, 70365, 1500 } };
    private static final double[][] NR_EU = {
        { 1, 2110, 2170, 2100 }, { 3, 1805, 1880, 1800 }, { 7, 2620, 2690, 2600 }, { 8, 925, 960, 900 }, { 20, 791, 821, 800 }, { 28, 758, 803, 700 }, { 38, 2570, 2620, 2600 },
        { 40, 2300, 2400, 2300 }, { 75, 1432, 1517, 1500 }, { 76, 1427, 1432, 1500 }, { 78, 3300, 3800, 3500 }, { 77, 3300, 4200, 3700 }, { 79, 4400, 5000, 4700 },
        { 258, 24250, 27500, 26000 }, { 257, 26500, 29500, 28000 }, { 260, 37000, 40000, 39000 } }, NR_US = {
        { 71, 617, 652, 600 }, { 12, 729, 746, 700 }, { 5, 869, 894, 850 }, { 66, 2110, 2200, 2100 }, { 70, 1995, 2020, 2000 }, { 25, 1930, 1995, 1900 }, { 41, 2496, 2690, 2500 },
        { 48, 3550, 3700, 3600 }, { 77, 3300, 4200, 3700 }, { 79, 4400, 5000, 4700 }, { 261, 27500, 28350, 28000 }, { 260, 37000, 40000, 39000 }, { 257, 26500, 29500, 28000 },
        { 258, 24250, 27500, 26000 } };
    private static boolean isAmerica(String mcc) { double m = dbl(mcc); return m >= 302 && m <= 748 && !(m >= 400 && m < 700); }
    /** «B3 1800 MHz», «n78 3500 MHz», «900 MHz»; "" se non nota */
    static String bandText(Cell c) {
        if (c.gen == 4) {
            if (fin(c.arfcn)) for (int[] b : LTE) if (c.arfcn >= b[1] && c.arfcn <= b[2]) return "B" + b[0] + " " + b[3] + " MHz";
            if (fin(c.band)) for (int[] b : LTE) if (b[0] == (int) c.band) return "B" + b[0] + " " + b[3] + " MHz";
            return "";
        }
        if (c.gen == 5) {
            double n = c.arfcn, f = !fin(n) ? NA : n < 600000 ? n * 0.005 : n < 2016667 ? 3000 + 0.015 * (n - 600000) : 24250.08 + 0.06 * (n - 2016667);
            double[][] nr = isAmerica(c.mcc) ? NR_US : NR_EU;
            if (fin(c.band)) for (double[] b : nr) if (b[0] == c.band && (!fin(f) || (f >= b[1] && f <= b[2]))) return "n" + (int) b[0] + " " + (int) b[3] + " MHz";
            if (fin(f)) for (double[] b : nr) if (f >= b[1] && f <= b[2]) return "n" + (int) b[0] + " " + (int) b[3] + " MHz";
            return "";
        }
        if (c.gen == 3) return c.arfcn >= 10562 && c.arfcn <= 10838 ? "B1 2100 MHz" : c.arfcn >= 2937 && c.arfcn <= 3088 ? "B8 900 MHz" : "";
        if (c.gen == 2) return (c.arfcn >= 0 && c.arfcn <= 124) || (c.arfcn >= 955 && c.arfcn <= 1023) ? "900 MHz" : c.arfcn >= 512 && c.arfcn <= 885 ? (isAmerica(c.mcc) && c.arfcn <= 810 ? "1900 MHz" : "1800 MHz") : "";
        return "";
    }

    // ---------------------------------------------------------------- correzioni delle letture del modem
    /**
     * Valori che alcuni modem riempiono con numeri fissi al posto di «non disponibile», e celle aggregate segnate male:
     * - il tempo di risposta (TA) esiste solo verso la cella in uso;
     * - i Samsung danno RSSI −51 e disturbo 0 per le vicine quando non li conoscono;
     * - su uno stesso canale può esserci una sola cella aggregata e mai sul canale di quella in uso: le altre sono vicine
     *   (alcuni Pixel segnano tutte le vicine come aggregate);
     * - in 5G appoggiata al 4G, se nessuna cella 5G è segnata come aggregata, lo è la più forte.
     */
    static void fix(List<Cell> cells, String net, boolean samsung) {
        Cell main = serving(cells);
        Map<String, Cell> perChannel = new HashMap<>();
        for (Cell c : cells) {
            if (c.st != 1) c.ta = NA;
            if (c.st == 0 && samsung) { if (c.rssi == -51) c.rssi = NA; if (c.snr == 0) c.snr = NA; if (c.gen == 3 && c.q == 0) c.q = NA; }
            if (c.st != 2) continue;
            String ch = c.gen + ":" + num(c.arfcn);
            if (main != null && fin(c.arfcn) && c.gen == main.gen && c.arfcn == main.arfcn) { c.st = 0; continue; }
            Cell o = perChannel.get(ch);
            if (o == null) perChannel.put(ch, c);
            else if (power(c) > power(o)) { o.st = 0; perChannel.put(ch, c); } else c.st = 0;
        }
        if (net.startsWith("NR_") && main != null && main.gen == 4) {
            Cell nr = null; boolean marked = false;
            for (Cell c : cells) if (c.gen == 5 && c.sim == main.sim) { if (c.st == 2) marked = true; if (c.st == 0 && (nr == null || power(c) > power(nr))) nr = c; }
            if (!marked && nr != null) nr.st = 2;
        }
    }

    // ---------------------------------------------------------------- posizione al momento della lettura
    /** Ultime posizioni (orologio monotono, ms) per riportare ogni lettura al punto in cui il modem ha misurato */
    static final class Fixes {
        private final List<double[]> l = new ArrayList<>();   // [istante, lat, lon, precisione, velocità m/s, direzione °]
        static final long MAX_AHEAD = 6000;

        synchronized void add(long at, double lat, double lon, double acc, double spd, double course) {
            if (!fin(lat) || !fin(lon)) return;
            l.add(new double[] { at, lat, lon, acc, spd, course });
            while (l.size() > 40) l.remove(0);
        }
        synchronized void clear() { l.clear(); }
        synchronized double[] last() { return l.isEmpty() ? null : l.get(l.size() - 1); }

        /**
         * Posizione all'istante t: tra due posizioni si interpola; dopo l'ultima si prosegue con velocità e direzione
         * (al massimo 6 s). [lat, lon, precisione, velocità, età residua ms] oppure null
         */
        synchronized double[] at(long t) {
            if (l.isEmpty()) return null;
            double[] a = null, b = null;
            for (double[] f : l) { if (f[0] <= t) a = f; else { b = f; break; } }
            if (a == null) return new double[] { b[1], b[2], b[3], b[4], b[0] - t };
            if (b != null && b[0] - a[0] < 200000 && b[0] > a[0]) {
                double k = (t - a[0]) / (b[0] - a[0]);
                double near = Math.min(t - a[0], b[0] - t);
                return new double[] { a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, max(a[3], b[3]), fin(b[4]) ? b[4] : a[4], near > 30000 ? near / 3 : 0 };
            }
            double dt = t - a[0];
            if (dt > 0 && dt <= MAX_AHEAD && fin(a[4]) && a[4] > 1 && fin(a[5])) {
                double d = a[4] * dt / 1000, r = Math.toRadians(a[5]);
                return new double[] { a[1] + d * Math.cos(r) / 111320, a[2] + d * Math.sin(r) / (111320 * Math.cos(Math.toRadians(a[1]))), fin(a[3]) ? a[3] + d * 0.15 : NA, a[4], dt / 3 };
            }
            return new double[] { a[1], a[2], a[3], a[4], dt };
        }
        private static double max(double a, double b) { return !fin(a) ? b : !fin(b) ? a : Math.max(a, b); }
    }

    static double distanceM(double la1, double lo1, double la2, double lo2) {
        double a = Math.toRadians(la2 - la1), o = Math.toRadians(lo2 - lo1);
        double h = Math.pow(Math.sin(a / 2), 2) + Math.cos(Math.toRadians(la1)) * Math.cos(Math.toRadians(la2)) * Math.pow(Math.sin(o / 2), 2);
        return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    // ---------------------------------------------------------------- impostazioni del rilevamento
    static final class Settings {
        int everyS = 15;             // ogni quanto leggere le celle (10–180 s)
        int minM = 25;               // si salva una lettura se ci si è spostati almeno di tanto
        int minBattery = 15;         // si ferma da solo sotto questa carica (0 = mai)
        double maxHours = 12;        // si ferma da solo dopo tante ore (0 = mai)
        boolean slowStill = true;    // da fermo: GPS spento e una lettura al minuto
        boolean alert = true;        // notifica quando il segnale si perde e quando torna
        boolean keepAwake = true;    // processore sveglio a schermo spento
    }

    static final long STILL_AFTER = 600000, STILL_AGAIN = 180000, STILL_EVERY = 60000, STORE_AT_LEAST = 60000;
    static final double STILL_M = 60;

    /** Quando salvare una lettura: spostamento, cambio di cella o di rete, oppure un minuto trascorso */
    static final class Keeper {
        private long lastT = 0; private double lat = NA, lon = NA; private String last = null;
        void reset() { lastT = 0; lat = lon = NA; last = null; }
        boolean keep(Scan s, double minM) {
            Cell c = serving(s.cells);
            String id = (c == null ? "-" : key(c) + "/" + num(c.pci) + "/" + num(c.arfcn)) + "/" + s.net + "/" + s.svc;
            boolean moved = s.hasPos() && (!fin(lat) || distanceM(lat, lon, s.lat, s.lon) >= minM);
            boolean yes = last == null || !id.equals(last) || moved || s.t - lastT >= STORE_AT_LEAST - 1500;
            if (yes) { last = id; lastT = s.t; if (s.hasPos()) { lat = s.lat; lon = s.lon; } }
            return yes;
        }
    }

    /** Fermo da 10 minuti (entro 60 m)? Dopo un risveglio senza spostamento bastano 3 minuti */
    static final class Still {
        private double lat = NA, lon = NA; private long since = 0, need = STILL_AFTER; private boolean still = false;
        boolean isStill() { return still; }
        void reset(long now) { lat = lon = NA; since = now; need = STILL_AFTER; still = false; }
        /** Nuova posizione (NaN = nessuna: al chiuso senza GPS vale come «non mi sono spostato»). Restituisce vero se è appena diventato fermo */
        boolean update(long now, double la, double lo, double acc) {
            if (since == 0) since = now;
            if (fin(la) && fin(lo) && (!fin(acc) || acc <= 100)) {
                if (!fin(lat)) { lat = la; lon = lo; }
                else if (distanceM(lat, lon, la, lo) > Math.max(STILL_M, fin(acc) ? acc * 1.5 : 0)) { lat = la; lon = lo; since = now; need = STILL_AFTER; still = false; return false; }
            }
            if (!still && now - since >= need) { still = true; return true; }
            return false;
        }
        /** Il telefono si è mosso (sensore): si torna a leggere spesso; se non ci si sposta davvero, di nuovo fermo dopo 3 minuti */
        void wake(long now) { still = false; since = now; need = STILL_AGAIN; }
    }

    /** Segnale perso e tornato: si conferma con almeno due letture e 20 secondi, per non avvisare a ogni cambio di cella */
    static final class Watch {
        static final long CONFIRM_MS = 20000;
        private long lostAt = 0; private int n = 0; private boolean lost = false;
        double lat = NA, lon = NA;
        boolean isLost() { return lost; }
        long lostAt() { return lostAt; }
        void reset() { lostAt = 0; n = 0; lost = false; }
        /** «lost» (appena confermato), «back» (tornato dopo un avviso) oppure null. In modalità aereo non si avvisa */
        String update(Scan s) {
            boolean none = s.svc == 1 || s.svc == 2 || (serving(s.cells) == null && s.svc != 0 && s.svc != 3);
            if (s.svc == 3) { reset(); return null; }
            if (!none) { boolean was = lost; if (!was) lostAt = 0; lost = false; n = 0; return was ? "back" : null; }
            if (lost) return null;
            if (lostAt == 0) { lostAt = s.t; if (s.hasPos()) { lat = s.lat; lon = s.lon; } }
            n++;
            if (n >= 2 && s.t - lostAt >= CONFIRM_MS) { lost = true; return "lost"; }
            return null;
        }
    }

    /** Conteggi della registrazione per notifica e widget */
    static final class Stats {
        int scans = 0; double km = 0; long lastT = 0; String last = null;   // ultima rilevazione salvata
        final Set<String> cells = Collections.synchronizedSet(new HashSet<String>()), sites = Collections.synchronizedSet(new HashSet<String>());
        private double lat = NA, lon = NA;
        synchronized void add(Scan s) {
            scans++; lastT = s.t;
            for (Cell c : s.cells) { String k = key(c); if (!k.isEmpty()) { cells.add(k); sites.add(siteKey(c)); } }
            if (!s.hasPos() || (fin(s.acc) && s.acc > 60)) return;
            if (fin(lat)) { double d = distanceM(lat, lon, s.lat, s.lon); if (d < 20) return; km += d / 1000; }
            lat = s.lat; lon = s.lon;
        }
        synchronized void clear() { scans = 0; km = 0; lastT = 0; last = null; cells.clear(); sites.clear(); lat = lon = NA; }
    }

    /** «LTE+ · −94 dBm · Discreto» per notifica e widget */
    static String signalText(Scan s) {
        if (s == null) return "—";
        if (s.svc == 3) return "Modalità aereo";
        Cell c = serving(s.cells);
        if (c == null || s.svc == 1) return s.svc == 2 ? "Solo chiamate di emergenza" : "Nessun segnale";
        double v = dbm(c);
        return netLabel(s.net, c) + (fin(v) ? " · " + dbmText(v) + " dBm · " + LEVEL[Math.max(0, level(c.gen, v))] : "");
    }
    static String dbmText(double v) { return (v < 0 ? "−" : "") + Math.round(Math.abs(v)); }

    /** Riga «C» dei percorsi GPS: [t, gen, dBm, qualità, disturbo, MCC, MNC, codice, PCI, canale, rete] (cells.js: trackSignal) */
    static String trackLine(Scan s) {
        Cell c = serving(s.cells);
        StringBuilder b = new StringBuilder("C,").append(s.t).append(',');
        if (c == null || s.svc == 1 || s.svc == 3) return b.append("0,,,,,,,,,").append(s.net).toString();
        return b.append(c.gen).append(',').append(num(dbm(c))).append(',').append(num(c.q)).append(',').append(num(c.snr)).append(',').append(c.mcc).append(',').append(mnc2(c.mnc)).append(',')
            .append(validCid(c) ? num(c.cid) : "").append(',').append(num(c.pci)).append(',').append(num(c.arfcn)).append(',').append(s.net).toString();
    }
}
