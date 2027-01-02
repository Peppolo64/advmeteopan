package it.skyguardian.app;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    /** Pannello da aprire (id del <details>), dall'icona ↗ dei widget */
    static final String EXTRA_PANEL = "it.skyguardian.app.PANEL";
    private String pendingPanel;
    private boolean pageLoaded;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OfflineWebCachePlugin.class);
        registerPlugin(AltimeterPlugin.class);
        registerPlugin(TrackerPlugin.class);
        registerPlugin(CellPlugin.class);
        registerPlugin(LogoPlugin.class);
        registerPlugin(UnitsPlugin.class);
        registerPlugin(NightPlugin.class);
        super.onCreate(savedInstanceState);
        pendingPanel = panelOf(getIntent());
        if (getBridge() != null) getBridge().addWebViewListener(new WebViewListener() {
            @Override public void onPageLoaded(WebView webView) { pageLoaded = true; openPendingPanel(); }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String p = panelOf(intent);
        if (p != null) { pendingPanel = p; if (pageLoaded) openPendingPanel(); }
    }

    private static String panelOf(Intent i) {
        String p = i != null ? i.getStringExtra(EXTRA_PANEL) : null;
        return p == null ? null : p.replaceAll("[^A-Za-z0-9]", "");
    }

    private void openPendingPanel() {
        final String id = pendingPanel;
        if (id == null || getBridge() == null) return;
        pendingPanel = null;
        // apre il pannello (attiva il suo caricamento), chiude gli altri e lo porta in vista
        final String js = "(function f(n){var d=document.getElementById('" + id + "');if(!d){if(n<40)setTimeout(function(){f(n+1)},250);return;}"
            + "document.querySelectorAll('details[id]').forEach(function(x){if(x!==d&&x.id!=='controlPanel'&&x.open&&!x.contains(d))x.open=false;});"
            + "var p=d.parentElement;while(p){if(p.tagName==='DETAILS'&&!p.open)p.open=true;p=p.parentElement;}"
            + "if(window.SkyUI)window.SkyUI.show('" + id + "');if(!d.open)d.open=true;setTimeout(function(){d.scrollIntoView({behavior:'smooth',block:'start'});},300);})(0);";
        final WebView wv = getBridge().getWebView();
        wv.post(() -> wv.evaluateJavascript(js, null));
    }
}
