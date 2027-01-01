package it.skyguardian.app;

import android.Manifest;
import android.app.Activity;
import android.app.TimePickerDialog;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.util.Locale;

/**
 * Configurazione di un widget, alla creazione e da «Impostazioni widget» (tieni premuto il widget):
 * località fissa (ricerca Open-Meteo o posizione attuale presa una volta) o dinamica (letta a ogni tocco), aggiornamento solo al tocco oppure
 * ogni giorno alle HH:MM, opacità dello sfondo; per l'Altitudine la durata della misura al tocco.
 */
public class WidgetConfigActivity extends Activity {
    private static final int BG = Color.rgb(0, 0, 0), CARD = Color.rgb(12, 17, 27), TEXT = Color.rgb(226, 232, 240), MUTED = Color.rgb(148, 163, 184);
    private int id = AppWidgetManager.INVALID_APPWIDGET_ID;
    private String provider = "";
    private String place = "";
    private double lat = Double.NaN, lon = Double.NaN;
    private int hour = 5, minute = 0, alpha = 85, dur = 10;
    private boolean daily = false, dynamic = false;
    private LinearLayout fixedBox;
    private String livePreset = null;
    private TextView placeLabel, alphaLabel, status;
    private LinearLayout results;
    private Button timeBtn;
    private final Handler ui = new Handler(Looper.getMainLooper());

    private boolean needsPlace() { return provider.endsWith("MoonWidget") || provider.endsWith("SunWidget") || provider.endsWith("WeatherWidget") || provider.endsWith("SkyWidget"); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Units.load(this);
        setResult(RESULT_CANCELED);
        WidgetNet.BuildConfigInfo.init(this);
        Bundle extras = getIntent().getExtras();
        if (extras != null) id = extras.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return; }
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this).getAppWidgetInfo(id);
        if (info != null && info.provider != null) provider = info.provider.getClassName();

        WidgetPrefs p = new WidgetPrefs(this, id);
        if (p.configured()) {
            dynamic = p.dynamic(); place = p.place().replace(WidgetPrefs.DYN_MARK, ""); lat = p.lat(); lon = p.lon(); daily = WidgetPrefs.MODE_DAILY.equals(p.mode());
            hour = p.hour(); minute = p.minute(); alpha = p.alpha(); dur = p.duration();
        } else if (!Double.isNaN(WidgetPrefs.lastLat(this))) {
            place = WidgetPrefs.lastPlace(this); lat = WidgetPrefs.lastLat(this); lon = WidgetPrefs.lastLon(this);
        }
        build();
    }

    private void build() {
        getWindow().setStatusBarColor(BG);
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG);
        sv.setFitsSystemWindows(true);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(18);
        root.setPadding(pad, pad, pad, pad);
        sv.addView(root);

        root.addView(text(title(), 21, Color.WHITE, true));
        root.addView(text(description(), 13, MUTED, false));

        if (needsPlace()) {
            LinearLayout c = card(root, "📍 Località");
            RadioGroup pos = new RadioGroup(this);
            RadioButton fixed = radio("📌 Fissa: la località scelta qui"), dyn = radio("🧭 Dinamica: dove sei quando tocchi il widget");
            pos.addView(fixed); pos.addView(dyn);
            (dynamic ? dyn : fixed).setChecked(true);
            c.addView(pos);
            placeLabel = text(placeText(), 15, TEXT, true);
            c.addView(placeLabel);
            fixedBox = new LinearLayout(this);
            fixedBox.setOrientation(LinearLayout.VERTICAL);
            c.addView(fixedBox);
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            final EditText q = new EditText(this);
            q.setHint("Cerca una località…");
            q.setTextColor(TEXT); q.setHintTextColor(MUTED);
            q.setSingleLine(true);
            q.setInputType(InputType.TYPE_CLASS_TEXT);
            q.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
            q.setOnEditorActionListener((v, a, e) -> { search(q.getText().toString()); return true; });
            row.addView(q, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            Button go = button("Cerca", Color.rgb(8, 145, 178));
            go.setOnClickListener(v -> search(q.getText().toString()));
            row.addView(go);
            fixedBox.addView(row);
            results = new LinearLayout(this);
            results.setOrientation(LinearLayout.VERTICAL);
            fixedBox.addView(results);
            Button here = button("📍 Usa la posizione attuale (una volta)", Color.rgb(26, 36, 54));
            here.setOnClickListener(v -> currentPosition());
            fixedBox.addView(here);
            fixedBox.addView(text("La posizione è letta solo ora: il widget non usa il GPS.", 12, MUTED, false));
            final TextView dynNote = text("Ogni tocco legge la posizione approssimativa (di solito in un attimo, al massimo 6 s) e aggiorna il widget. "
                + "Nessuna lettura in background: l'aggiornamento giornaliero usa l'ultima posizione letta."
                + (oem().equals("xiaomi") ? " Su Xiaomi consenti «Mostra finestre pop-up durante l'esecuzione in background»." : ""), 12, MUTED, false);
            c.addView(dynNote);
            fixedBox.setVisibility(dynamic ? View.GONE : View.VISIBLE);
            dynNote.setVisibility(dynamic ? View.VISIBLE : View.GONE);
            pos.setOnCheckedChangeListener((gr, cid) -> {
                dynamic = cid == dyn.getId();
                fixedBox.setVisibility(dynamic ? View.GONE : View.VISIBLE);
                dynNote.setVisibility(dynamic ? View.VISIBLE : View.GONE);
                if (dynamic) currentPosition();   // posizione di partenza (chiede il permesso se serve)
            });

            LinearLayout u = card(root, "🔄 Aggiornamento");
            RadioGroup g = new RadioGroup(this);
            RadioButton tap = radio("Solo al tocco"), day = radio("Ogni giorno all'ora scelta");
            g.addView(tap); g.addView(day);
            (daily ? day : tap).setChecked(true);
            u.addView(g);
            timeBtn = button("", Color.rgb(26, 36, 54));
            updateTimeLabel();
            timeBtn.setOnClickListener(v -> new TimePickerDialog(this, (tp, h, m) -> { hour = h; minute = m; updateTimeLabel(); }, hour, minute, true).show());
            timeBtn.setEnabled(daily);
            g.setOnCheckedChangeListener((gr, cid) -> { daily = cid == day.getId(); timeBtn.setEnabled(daily); });
            u.addView(timeBtn);
            u.addView(text(provider.endsWith("WeatherWidget")
                ? "All'ora scelta scarica il meteo (Android può ritardare di qualche minuto). Senza rete riprova una sola volta dopo un'ora. Fuori da questi momenti l'app non si avvia."
                : "All'ora scelta ricalcola i dati del giorno (Android può ritardare di qualche minuto). Fuori da questi momenti l'app non si avvia.", 12, MUTED, false));
        }

        if (provider.endsWith("AltitudeWidget")) {
            LinearLayout c = card(root, "⏱️ Misura al tocco");
            c.addView(text("Il widget si aggiorna solo quando lo tocchi. Nelle dimensioni piccole la misura dura 10 s; da 4 colonne scegli 10, 30 o 60 s con i pulsanti (qui la durata del tocco).", 12, MUTED, false));
            RadioGroup g = new RadioGroup(this);
            g.setOrientation(RadioGroup.HORIZONTAL);
            for (int d : new int[] { 10, 30, 60 }) {
                RadioButton r = radio(d + " s");
                r.setId(View.generateViewId());
                g.addView(r);
                if (d == dur) r.setChecked(true);
                r.setOnCheckedChangeListener((btn, on) -> { if (on) dur = d; });
            }
            c.addView(g);
        }
        if (provider.endsWith("LiveWidget")) {
            LinearLayout c = card(root, "📈 Tempo reale");
            c.addView(text("▶ avvia la misura continua (1 volta al secondo) di velocità, altitudine e velocità verticale, con notifica; ⏹ la ferma. "
                + "Sul widget i chip cambiano fonte, intervallo e preset.", 12, MUTED, false));
            RadioGroup g = new RadioGroup(this);
            RadioButton tr = radio("🥾 Trekking: quota complessiva, media 5 min"), pl = radio("✈️ Volo: GPS, media 10 s, barometro e terreno esclusi");
            g.addView(tr); g.addView(pl);
            boolean plane = LiveWidget.flight(new WidgetPrefs(this, id));
            (plane ? pl : tr).setChecked(true);
            livePreset = plane ? "plane" : "trekking";
            g.setOnCheckedChangeListener((gr, cid) -> livePreset = cid == pl.getId() ? "plane" : "trekking");
            c.addView(g);
        }
        if (provider.endsWith("GpxWidget")) {
            LinearLayout c = card(root, "🛰️ Registrazione");
            c.addView(text("Avvia usa le ultime impostazioni scelte nel pannello GPS Tracking dell'app, sempre in background con notifica. "
                + "Il widget si aggiorna ogni 10 s solo durante la registrazione e a schermo acceso. A registrazione ferma l'app resta chiusa.", 12, MUTED, false));
        }

        if (provider.endsWith("NetWidget")) {
            LinearLayout c = card(root, "📡 Rete e antenne");
            c.addView(text("Il tocco legge una volta tipo di rete, segnale e antenna in uso. Avvia rileva le antenne in background con notifica, con le ultime impostazioni "
                + "scelte nel pannello Reti mobili: durante il rilevamento il widget si aggiorna ogni 10 s a schermo acceso. Da fermo l'app resta chiusa.", 12, MUTED, false));
        }

        oemCard(root);

        LinearLayout a = card(root, "🎨 Aspetto");
        alphaLabel = text("", 14, TEXT, false);
        a.addView(alphaLabel);
        SeekBar sb = new SeekBar(this);
        sb.setMax(100);
        sb.setProgress(alpha);
        sb.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s, int v, boolean u) { alpha = v; updateAlphaLabel(); }
            @Override public void onStartTrackingTouch(SeekBar s) { }
            @Override public void onStopTrackingTouch(SeekBar s) { }
        });
        a.addView(sb);
        updateAlphaLabel();

        status = text("", 13, Color.rgb(252, 165, 165), false);
        root.addView(status);
        Button save = button("✅ Salva", Color.rgb(5, 150, 105));
        save.setOnClickListener(v -> save());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52));
        lp.topMargin = dp(12);
        root.addView(save, lp);
        setContentView(sv);
    }

    // ---------- restrizioni dei produttori (Xiaomi, Huawei, Oppo, Vivo, OnePlus…)
    private static String oem() {
        String m = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(Locale.ROOT);
        if (m.contains("xiaomi") || m.contains("redmi") || m.contains("poco")) return "xiaomi";
        if (m.contains("huawei") || m.contains("honor")) return "huawei";
        if (m.contains("oppo") || m.contains("realme")) return "oppo";
        if (m.contains("vivo") || m.contains("iqoo")) return "vivo";
        if (m.contains("oneplus")) return "oneplus";
        return "";
    }

    /**
     * Su alcuni telefoni l'app, se non è aperta, non può essere avviata da una sveglia o dal riavvio («Avvio
     * automatico») né aprire la finestra lampo dal widget (Xiaomi: «Mostra finestre pop-up in background»).
     * Samsung, Pixel e GrapheneOS non hanno questi blocchi: la scheda non compare.
     */
    private void oemCard(LinearLayout root) {
        String o = oem();
        if (o.isEmpty()) return;
        boolean gps = provider.endsWith("AltitudeWidget") || provider.endsWith("GpxWidget") || provider.endsWith("LiveWidget") || provider.endsWith("NetWidget");
        LinearLayout c = card(root, "📱 Impostazioni del telefono");
        StringBuilder t = new StringBuilder();
        if (!gps) t.append("Per l'aggiornamento giornaliero questo telefono richiede l'«Avvio automatico» di SkyGuardian: senza, la sveglia non avvia l'app se è chiusa (il tocco funziona comunque). ");
        if (gps && o.equals("xiaomi")) t.append("Se il tocco sul widget non avvia la misura o la registrazione, consenti «Mostra finestre pop-up durante l'esecuzione in background» (Altre autorizzazioni). ");
        if (gps) t.append("Per la registrazione lunga imposta anche la batteria di SkyGuardian su «Nessuna restrizione».");
        c.addView(text(t.toString().trim(), 12, MUTED, false));
        if (!gps) {
            Button b = button("Apri «Avvio automatico»", Color.rgb(26, 36, 54));
            b.setOnClickListener(v -> openAutostart(o));
            c.addView(b);
        }
        if (gps && o.equals("xiaomi")) {
            Button b = button("Apri le autorizzazioni di SkyGuardian", Color.rgb(26, 36, 54));
            b.setOnClickListener(v -> {
                if (!tryStart(new Intent("miui.intent.action.APP_PERM_EDITOR").putExtra("extra_pkgname", getPackageName()))) openAppDetails();
            });
            c.addView(b);
        }
    }

    private void openAutostart(String o) {
        String[][] targets = {
            { "xiaomi", "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity" },
            { "huawei", "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
            { "huawei", "com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity" },
            { "oppo", "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity" },
            { "oppo", "com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity" },
            { "oppo", "com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity" },
            { "vivo", "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity" },
            { "vivo", "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager" },
            { "oneplus", "com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity" },
        };
        for (String[] x : targets) {
            if (!x[0].equals(o)) continue;
            if (tryStart(new Intent().setComponent(new android.content.ComponentName(x[1], x[2])))) return;
        }
        openAppDetails();
        Toast.makeText(this, "Cerca «Avvio automatico» nelle impostazioni dell'app", Toast.LENGTH_LONG).show();
    }

    private boolean tryStart(Intent i) {
        try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { return false; }
    }

    private void openAppDetails() {
        tryStart(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getPackageName())));
    }

    private String title() {
        if (provider.endsWith("SkyWidget")) return "🌌 Widget Cielo stasera";
        if (provider.endsWith("MoonWidget")) return "🌙 Widget Fase lunare";
        if (provider.endsWith("SunWidget")) return "🌅 Widget Alba e tramonto";
        if (provider.endsWith("WeatherWidget")) return "🌤️ Widget Meteo di oggi";
        if (provider.endsWith("AltitudeWidget")) return "⛰️ Widget Altitudine";
        if (provider.endsWith("GpxWidget")) return "🛰️ Widget Registrazione GPX";
        if (provider.endsWith("LiveWidget")) return "📈 Widget Tempo reale";
        if (provider.endsWith("NetWidget")) return "📶 Widget Rete mobile";
        return "Widget SkyGuardian";
    }
    private String description() {
        return "Allarga o restringi il widget per vedere più o meno informazioni. Tocca il widget per aggiornarlo, l'icona ↗ apre l'app.";
    }
    private String placeText() {
        return Double.isNaN(lat) ? "Nessuna località scelta" : (place.isEmpty() ? "" : place + " · ") + String.format(Locale.ROOT, "%.4f, %.4f", lat, lon);
    }
    private void updateTimeLabel() { if (timeBtn != null) timeBtn.setText(String.format(Locale.ITALY, "🕔 Ogni giorno alle %02d:%02d (tocca per cambiare)", hour, minute)); }
    private void updateAlphaLabel() { alphaLabel.setText("Opacità dello sfondo: " + alpha + "%"); }

    private void setPlace(String name, double la, double lo) {
        place = name; lat = la; lon = lo;
        if (placeLabel != null) placeLabel.setText(placeText());
        if (results != null) results.removeAllViews();
        status.setText("");
    }

    // ---------- ricerca località (Open-Meteo geocoding)
    private void search(String q) {
        q = q.trim();
        if (q.length() < 2) return;
        final String query = q;
        results.removeAllViews();
        results.addView(text("Ricerca…", 13, MUTED, false));
        new Thread(() -> {
            try {
                String url = "https://geocoding-api.open-meteo.com/v1/search?count=8&language=it&format=json&name=" + URLEncoder.encode(query, "UTF-8");
                JSONArray a = new JSONObject(WidgetNet.get(url, 10000)).optJSONArray("results");
                ui.post(() -> showResults(a));
            } catch (Exception e) {
                ui.post(() -> { results.removeAllViews(); results.addView(text("Ricerca non riuscita: serve la rete.", 13, MUTED, false)); });
            }
        }).start();
    }

    private void showResults(JSONArray a) {
        results.removeAllViews();
        if (a == null || a.length() == 0) { results.addView(text("Nessun risultato.", 13, MUTED, false)); return; }
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null) continue;
            final String name = o.optString("name");
            String extra = (o.optString("admin1", "").isEmpty() ? "" : ", " + o.optString("admin1")) + (o.optString("country", "").isEmpty() ? "" : " (" + o.optString("country") + ")");
            final double la = o.optDouble("latitude"), lo = o.optDouble("longitude");
            TextView t = text("• " + name + extra + (o.has("elevation") ? " · " + Units.alt(o.optDouble("elevation")) : ""), 15, TEXT, false);
            t.setPadding(dp(4), dp(10), dp(4), dp(10));
            t.setOnClickListener(v -> setPlace(name, la, lo));
            results.addView(t);
        }
    }

    // ---------- posizione attuale (una volta)
    private void currentPosition() {
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, 7);
            return;
        }
        status.setTextColor(MUTED);
        status.setText("Lettura della posizione…");
        final LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        final boolean[] got = { false };
        final LocationListener[] holder = new LocationListener[1];
        final Runnable timeout = () -> {
            if (got[0]) return;
            got[0] = true;
            if (holder[0] != null) try { lm.removeUpdates(holder[0]); } catch (Exception ignored) { }
            Location last = lastKnown(lm);
            if (last != null) located(last); else { status.setTextColor(Color.rgb(252, 165, 165)); status.setText("Posizione non disponibile: cerca la località per nome."); }
        };
        try {
            String prov = lm.getAllProviders().contains(LocationManager.NETWORK_PROVIDER) && lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
                ? LocationManager.NETWORK_PROVIDER : LocationManager.GPS_PROVIDER;
            holder[0] = new LocationListener() {
                @Override public void onLocationChanged(Location l) {
                    if (got[0]) return;
                    got[0] = true;
                    try { lm.removeUpdates(this); } catch (Exception ignored) { }
                    located(l);
                }
                @Override public void onStatusChanged(String p, int s, Bundle e) { }
                @Override public void onProviderEnabled(String p) { }
                @Override public void onProviderDisabled(String p) { }
            };
            lm.requestLocationUpdates(prov, 0, 0, holder[0], Looper.getMainLooper());
        } catch (Exception e) { /* si usa l'ultima posizione nota */ }
        ui.postDelayed(timeout, 30000);   // senza servizi Google (GrapheneOS…) c'è solo il GPS: serve più tempo
    }

    private Location lastKnown(LocationManager lm) {
        Location best = null;
        try {
            for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER }) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
        } catch (SecurityException | IllegalArgumentException ignored) { }
        return best;
    }

    private void located(final Location l) {
        final double la = l.getLatitude(), lo = l.getLongitude();
        setPlace("Posizione attuale", la, lo);
        new Thread(() -> {
            final String n = PlaceName.of(this, la, lo);
            if (n != null) ui.post(() -> setPlace(n, la, lo));
        }).start();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == 7 && res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) currentPosition();
        else if (code == 7) { status.setText("Permesso di posizione negato: cerca la località per nome."); }
    }

    // ---------- salvataggio
    private void save() {
        if (needsPlace() && Double.isNaN(lat)) { status.setTextColor(Color.rgb(252, 165, 165)); status.setText("Scegli prima una località."); return; }
        WidgetPrefs p = new WidgetPrefs(this, id);
        p.save(dynamic && needsPlace() ? WidgetPrefs.DYN_MARK + place : place, lat, lon, daily ? WidgetPrefs.MODE_DAILY : WidgetPrefs.MODE_TAP, hour, minute, alpha, dur);
        p.setDynamic(dynamic && needsPlace());
        if (needsPlace()) WidgetPrefs.rememberPlace(this, place, lat, lon);
        if (livePreset != null && !livePreset.equals(new WidgetPrefs(this, id).str("lpresetSaved", ""))) {
            LiveWidget.applyPreset(p, livePreset);
            p.putStr("lpresetSaved", livePreset);
        }
        try {
            Class<?> cls = Class.forName(provider);
            WidgetScheduler.schedule(this, cls, id);
            // primo aggiornamento (il meteo scarica i dati): stesso percorso del tocco
            Intent i = new Intent(this, cls).setAction(WidgetKit.ACTION_REFRESH).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            if (provider.endsWith("AltitudeWidget") || provider.endsWith("GpxWidget") || provider.endsWith("LiveWidget") || provider.endsWith("NetWidget")) {
                BaseWidget w = BaseWidget.forClassName(provider);
                if (w != null) w.draw(this, id);
            } else sendBroadcast(i);
        } catch (Exception e) {
            Toast.makeText(this, "Widget: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        finish();
    }

    // ---------- interfaccia
    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(4), 0, dp(4));
        return t;
    }
    private Button button(String s, int color) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextColor(Color.WHITE);
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(10));
        b.setBackground(g);
        b.setPadding(dp(14), dp(8), dp(14), dp(8));
        return b;
    }
    private RadioButton radio(String s) {
        RadioButton r = new RadioButton(this);
        r.setText(s);
        r.setTextColor(TEXT);
        r.setTextSize(15);
        r.setId(View.generateViewId());
        return r;
    }
    private LinearLayout card(LinearLayout root, String title) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable g = new GradientDrawable();
        g.setColor(CARD);
        g.setCornerRadius(dp(14));
        c.setBackground(g);
        c.setPadding(dp(14), dp(10), dp(14), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(14);
        c.addView(text(title, 16, Color.WHITE, true));
        c.setGravity(Gravity.START);
        root.addView(c, lp);
        return c;
    }
}
