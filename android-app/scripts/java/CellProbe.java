package it.skyguardian.app;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** CellCalc e CellStore: «scans file» = calcoli su ogni riga; «rules dir» = regole del rilevamento e file su disco */
public class CellProbe {
    static String q(String s) { return s == null ? "null" : "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }
    static String n(double v) { return CellCalc.fin(v) ? Double.toString(v) : "null"; }

    public static void main(String[] a) throws Exception {
        if (a[0].equals("scans")) scans(a[1]); else rules(new File(a[1]));
    }

    static void scans(String file) throws Exception {
        StringBuilder o = new StringBuilder("[");
        for (String l : Files.readAllLines(Paths.get(file), StandardCharsets.UTF_8)) {
            CellCalc.Scan s = CellCalc.Scan.parse(l);
            CellCalc.Cell c = CellCalc.serving(s.cells);
            if (o.length() > 1) o.append(",\n");
            o.append("{\"line\":").append(q(s.line())).append(",\"label\":").append(q(CellCalc.netLabel(s.net, c))).append(",\"track\":").append(q(CellCalc.trackLine(s))).append(",\"text\":").append(q(CellCalc.signalText(s)))
                .append(",\"serving\":").append(c == null ? -1 : s.cells.indexOf(c)).append(",\"cells\":[");
            for (int i = 0; i < s.cells.size(); i++) {
                CellCalc.Cell x = s.cells.get(i); String site = CellCalc.siteKey(x); double v = CellCalc.dbm(x);
                o.append(i > 0 ? "," : "").append("{\"key\":").append(q(CellCalc.key(x))).append(",\"site\":").append(q(site)).append(",\"id\":").append(q(site.isEmpty() ? "" : CellCalc.siteId(site))).append(",\"sector\":").append(q(CellCalc.sector(x)))
                    .append(",\"dbm\":").append(n(v)).append(",\"lvl\":").append(CellCalc.level(x.gen, v)).append(",\"band\":").append(q(CellCalc.bandText(x))).append("}");
            }
            o.append("]}");
        }
        System.out.println(o.append("]").toString().replace("\n", ""));
    }

    static CellCalc.Cell cell(int gen, int st, double cid, double pci, double ch, double dbm) {
        CellCalc.Cell c = new CellCalc.Cell(gen, st); c.cid = cid; c.pci = pci; c.arfcn = ch; c.dbm = dbm;
        if (st == 1) { c.mcc = "222"; c.mnc = "01"; c.tac = 1234; }
        return c;
    }
    static CellCalc.Scan scan(long t, double lat, double lon, int svc, CellCalc.Cell... cells) {
        CellCalc.Scan s = new CellCalc.Scan(); s.t = t; s.lat = lat; s.lon = lon; s.acc = 5; s.svc = svc; s.net = svc == 0 ? "LTE" : "";
        for (CellCalc.Cell c : cells) s.cells.add(c);
        return s;
    }

    static void rules(File dir) throws Exception {
        StringBuilder o = new StringBuilder("{");
        // ---- posizione all'istante della lettura
        CellCalc.Fixes f = new CellCalc.Fixes();
        o.append("\"none\":").append(f.at(1000) == null);
        f.add(10000, 38, 14, 5, 10, 90); f.add(20000, 38, 14.001, 8, 10, 90);
        double[] m = f.at(15000), e = f.at(23000), far = f.at(50000), before = f.at(5000);
        o.append(",\"mid\":[").append(n(m[1])).append(",").append(n(m[4])).append("],\"ahead\":").append(n(CellCalc.distanceM(38, 14.001, e[0], e[1]))).append(",\"old\":[").append(n(far[1])).append(",").append(n(far[4])).append("],\"before\":").append(n(before[4]));
        // ---- cosa si salva
        CellCalc.Keeper k = new CellCalc.Keeper(); List<String> keep = new ArrayList<>();
        CellCalc.Cell a = cell(4, 1, 31604738, 269, 1350, -94), b = cell(4, 1, 31604739, 270, 1350, -99);
        keep.add("" + k.keep(scan(0, 38, 14, 0, a), 25));                 // la prima sempre
        keep.add("" + k.keep(scan(15000, 38, 14.0001, 0, a), 25));        // 9 m, stessa cella: no
        keep.add("" + k.keep(scan(30000, 38, 14.0004, 0, a), 25));        // 35 m: sì
        keep.add("" + k.keep(scan(45000, 38, 14.0004, 0, b), 25));        // altra cella: sì
        keep.add("" + k.keep(scan(60000, 38, 14.0004, 0, b), 25));        // niente di nuovo: no
        keep.add("" + k.keep(scan(105000, 38, 14.0004, 0, b), 25));       // passato un minuto: sì
        keep.add("" + k.keep(scan(110000, 38, 14.0004, 1), 25));          // segnale perso: sì
        o.append(",\"keep\":").append(keep);
        // ---- da fermo
        final long Z = 5000000;   // l'orologio del telefono non parte mai da zero
        CellCalc.Still st = new CellCalc.Still(); st.reset(Z); long still = -1, again = -1;
        for (long t = 0; t <= 1200000 && still < 0; t += 15000) if (st.update(Z + t, 38, 14 + (t % 30000 == 0 ? 0.0002 : 0), 10)) still = t;
        st.wake(Z + still + 60000);
        for (long t = still + 60000; t < still + 1200000 && again < 0; t += 15000) if (st.update(Z + t, 38, 14, 10)) again = t - still - 60000;
        st.wake(Z + 2000000); boolean moved = false;
        for (int i = 0; i < 100; i++) moved |= st.update(Z + 2000000 + i * 15000, 38, 14 + i * 0.002, 10);
        CellCalc.Still in = new CellCalc.Still(); in.reset(Z); long indoor = -1;
        for (long t = 0; t <= 1200000 && indoor < 0; t += 30000) if (in.update(Z + t, Double.NaN, Double.NaN, Double.NaN)) indoor = t;
        o.append(",\"still\":[").append(still).append(",").append(again).append(",").append(moved).append(",").append(indoor).append("]");
        // ---- segnale perso e tornato
        CellCalc.Watch w = new CellCalc.Watch(); List<String> ev = new ArrayList<>();
        long[] when = { 0, 15000, 30000, 45000, 60000, 75000, 90000, 105000, 120000, 135000, 150000, 165000, 180000 };
        int[] svc = { 0, 1, 0, 1, 1, 1, 1, 0, 0, 3, 3, 3, 0 };   // buco breve, perdita vera, modalità aereo
        for (int i = 0; i < when.length; i++) { String r = w.update(svc[i] == 0 ? scan(when[i], 38, 14, 0, a) : scan(when[i], 38, 14, svc[i])); if (r != null) ev.add("\"" + r + "@" + when[i] + "/" + (when[i] - w.lostAt()) + "\""); }
        o.append(",\"watch\":").append(ev);
        // ---- correzioni del modem
        List<CellCalc.Cell> l = new ArrayList<>();
        CellCalc.Cell s1 = cell(4, 1, 31604738, 269, 1350, -94), n1 = cell(4, 0, Double.NaN, 12, 1350, -101), n2 = cell(4, 2, Double.NaN, 13, 1350, -99), c1 = cell(4, 2, Double.NaN, 14, 2850, -97), c2 = cell(4, 2, Double.NaN, 15, 2850, -90), nr = cell(5, 0, Double.NaN, 801, 640000, -95);
        s1.ta = 4; n1.ta = 7; n1.rssi = -51; n1.snr = 0;
        l.add(s1); l.add(n1); l.add(n2); l.add(c1); l.add(c2); l.add(nr);
        CellCalc.fix(l, "NR_NSA", true);
        o.append(",\"fix\":[").append(n(s1.ta)).append(",").append(n(n1.ta)).append(",").append(n(n1.rssi)).append(",").append(n(n1.snr)).append(",").append(n2.st).append(",").append(c1.st).append(",").append(c2.st).append(",").append(nr.st).append("]");
        o.append(",\"names\":[").append(q(CellCalc.netName(13, 1))).append(",").append(q(CellCalc.netName(13, 3))).append(",").append(q(CellCalc.netName(20, 5))).append(",").append(q(CellCalc.netName(13, 0))).append(",").append(q(CellCalc.netName(99, 0))).append("]");
        // ---- file su disco
        CellStore.init(dir);
        final int[] told = { 0 };
        CellStore.setListener((c, size) -> told[0] = c);
        CellStore.add(scan(1, 38, 14, 0, a));                              // non in corso: ignorata
        CellStore.begin(true, "{\"everyS\":15}", false);
        o.append(",\"pendingWhileActive\":").append(CellStore.pending().size());
        for (int i = 0; i < 400; i++) CellStore.add(scan(1000 + i * 1000, 38 + i * 0.001, 14, 0, a, n1, c2));
        CellStore.pause(500000); CellStore.add(scan(501000, 38, 14, 0, a)); CellStore.resume(600000);
        CellStore.event("lost", 610000, 38.1, 14.2); CellStore.event("back", 640000, Double.NaN, Double.NaN);
        List<String> got = new ArrayList<>(); long off = 0; int reads = 0; CellStore.Chunk ch;
        do { ch = CellStore.read(CellStore.CURRENT, off, 5000); got.addAll(ch.lines); off = ch.next; reads++; } while (ch.more && reads < 1000);
        List<String> disk = Files.readAllLines(new File(dir, CellStore.CURRENT).toPath(), StandardCharsets.UTF_8);
        o.append(",\"stored\":").append(told[0]).append(",\"lines\":").append(got.size()).append(",\"same\":").append(got.equals(disk)).append(",\"reads\":").append(reads)
            .append(",\"stats\":[").append(CellStore.stats.scans).append(",").append(CellStore.stats.cells.size()).append(",").append(CellStore.stats.sites.size()).append(",").append(n(CellStore.stats.km)).append("]");
        Files.write(new File(dir, CellStore.CURRENT).toPath(), "N,tronca".getBytes(StandardCharsets.UTF_8), java.nio.file.StandardOpenOption.APPEND);   // app chiusa a metà scrittura
        ch = CellStore.read(CellStore.CURRENT, off, 5000);
        o.append(",\"partial\":[").append(ch.lines.size()).append(",").append(ch.more).append(",").append(ch.next == off).append("]");
        Files.write(new File(dir, CellStore.CURRENT).toPath(), "\n".getBytes(StandardCharsets.UTF_8), java.nio.file.StandardOpenOption.APPEND);
        o.append(",\"head\":").append(q(got.get(0))).append(",\"events\":[").append(q(got.get(got.size() - 2))).append(",").append(q(got.get(got.size() - 1))).append("]");
        o.append(",\"wipeActive\":").append(CellStore.wipe());
        CellStore.end("page");
        o.append(",\"pending1\":").append(CellStore.pending().size());
        CellStore.begin(false, "", false); CellStore.end("battery");     // il precedente, mai salvato, va messo da parte
        List<String> p = CellStore.pending();
        o.append(",\"pending2\":").append(p.size()).append(",\"oldest\":").append(CellStore.read(p.get(0), 0, 5000).lines.get(0).endsWith("{\"everyS\":15}"));
        for (String x : p) CellStore.discard(x);
        o.append(",\"pending3\":").append(CellStore.pending().size());
        CellStore.begin(false, "{}", true); CellStore.end("track");      // il corrente era già in archivio: si sovrascrive
        o.append(",\"pending4\":").append(CellStore.pending().size());
        o.append(",\"evil\":").append(CellStore.read("../segreto.txt", 0, 5000).lines.size() + CellStore.read("cells-pending-1.csv/../../x", 0, 5000).lines.size());
        o.append(",\"wipe\":").append(CellStore.wipe()).append(",\"left\":").append(dir.list().length);
        System.out.println(o.append("}"));
    }
}
