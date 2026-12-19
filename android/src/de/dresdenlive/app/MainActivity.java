package de.dresdenlive.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/**
 * Dresden Live als App: ein WebView mit der Web-App von GitHub Pages, die den
 * Fahrplan selbst auf dem Handy rechnet. Den Echtzeit-Feed von gtfs.de holt die
 * App nativ und reicht ihn mit CORS-Header durch (der Feed selbst sendet keinen).
 * Optional kann ein eigener Dresden-Live-Server eingetragen werden.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "dresdenlive";
    private static final String KEY_SERVER = "server";
    private static final String SETUP = "file:///android_asset/setup.html";
    private static final int REQ_LOCATION = 1;
    /** Web-App ohne eigenen Server (GitHub Pages) */
    static final String DEFAULT_BASE = "https://lifeoptimist.github.io/zeitraffer";
    private static final String RT_HOST = "realtime.gtfs.de";

    private WebView web;
    /** Eigener Server oder null (dann DEFAULT_BASE) */
    private String server;
    /** ETag des zuletzt weitergereichten Echtzeit-Feeds */
    private volatile String rtEtag;
    /** Fahrten des Fahrplans; der Feed wird nativ darauf gefiltert (null = ungefiltert) */
    private volatile java.util.Set<String> rtTrips;
    private GeolocationPermissions.Callback pendingGeo;
    private String pendingGeoOrigin;
    /** Nativer Standort: WebView erlaubt die Geolocation-API nur auf https-Seiten. */
    private boolean locationWanted;
    private boolean locationRunning;
    private LocationListener locationListener;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        applySystemBars();

        web = new WebView(this);
        web.setBackgroundColor(isNight() ? 0xFF121417 : 0xFFF3F3F0);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " DresdenLiveApp/2.1");

        web.addJavascriptInterface(new Bridge(), "DresdenLiveApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());

        server = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_SERVER, null);
        if (state != null) {
            web.restoreState(state);
        }
        if (state == null || web.getUrl() == null) loadServer();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
        stopLocationUpdates();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (locationWanted && hasLocation()) startLocationUpdates();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        String url = web.getUrl();
        if (url == null || url.startsWith(SETUP)) {
            super.onBackPressed();
            return;
        }
        // Erst die Web-Oberfläche fragen (offenes Sheet schließen usw.)
        web.evaluateJavascript(
                "(function(){try{return !!(window.dlHandleBack&&window.dlHandleBack());}catch(e){return false;}})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String handled) {
                        if (!"true".equals(handled)) finish();
                    }
                });
    }

    // ---------------------------------------------------------------- Laden

    private String base() {
        return server != null ? server : DEFAULT_BASE;
    }

    private void loadServer() {
        web.loadUrl(base() + "/");
    }

    private void showSetup(String error) {
        StringBuilder u = new StringBuilder(SETUP);
        u.append("?mode=").append(error != null ? "error" : "setup");
        if (server != null) u.append("&server=").append(enc(server));
        if (error != null) u.append("&msg=").append(enc(error));
        web.loadUrl(u.toString());
    }

    /** "192.168.1.5:8787" → "http://192.168.1.5:8787" (ohne Schrägstrich am Ende) */
    static String normalize(String input) {
        String s = input == null ? "" : input.trim();
        if (s.isEmpty()) return "";
        if (!s.matches("(?i)^https?://.*")) s = "http://" + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    private boolean isOwnUrl(String url) {
        if (url.startsWith("file:///android_asset/")) return true;
        String b = base();
        return url.equals(b) || url.startsWith(b + "/");
    }

    // ---------------------------------------------------------- Systemleisten

    private boolean isNight() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private void applySystemBars() {
        boolean night = isNight();
        int bg = night ? 0xFF121417 : 0xFFF3F3F0;
        Window w = getWindow();
        w.setStatusBarColor(bg);
        w.setNavigationBarColor(bg);
        int flags = 0;
        if (!night) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            // SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR (API 26)
            if (Build.VERSION.SDK_INT >= 26) flags |= 0x00000010;
        }
        w.getDecorView().setSystemUiVisibility(flags);
    }

    // ------------------------------------------------------------- Standort

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code != REQ_LOCATION) return;
        boolean granted = false;
        for (int r : results) granted |= r == PackageManager.PERMISSION_GRANTED;
        if (pendingGeo != null) {
            pendingGeo.invoke(pendingGeoOrigin, granted, false);
            pendingGeo = null;
            pendingGeoOrigin = null;
        }
        if (locationWanted) {
            if (granted) startLocationUpdates();
            else {
                locationWanted = false;
                sendLocationError("denied");
            }
        }
    }

    private void requestLocationPermission() {
        requestPermissions(new String[] {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
        }, REQ_LOCATION);
    }

    private void startLocationUpdates() {
        if (locationRunning) return;
        LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (lm == null) {
            sendLocationError("unavailable");
            return;
        }
        boolean gps = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        boolean net = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        if (!gps && !net) {
            sendLocationError("off");
            return;
        }
        if (locationListener == null) {
            locationListener = new LocationListener() {
                @Override
                public void onLocationChanged(Location l) {
                    sendLocation(l);
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(String provider) {}

                @Override
                public void onProviderDisabled(String provider) {}
            };
        }
        try {
            Location best = null;
            for (String p : new String[] {LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                if (!lm.isProviderEnabled(p)) continue;
                Location last = lm.getLastKnownLocation(p);
                if (last != null && (best == null || last.getTime() > best.getTime())) best = last;
                lm.requestLocationUpdates(p, 3000, 5, locationListener, Looper.getMainLooper());
            }
            locationRunning = true;
            if (best != null && System.currentTimeMillis() - best.getTime() < 5 * 60_000) sendLocation(best);
        } catch (SecurityException e) {
            sendLocationError("denied");
        }
    }

    private void stopLocationUpdates() {
        if (!locationRunning) return;
        LocationManager lm = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (lm != null && locationListener != null) lm.removeUpdates(locationListener);
        locationRunning = false;
    }

    private void sendLocation(Location l) {
        web.evaluateJavascript("window.dlNativeLocation && window.dlNativeLocation("
                + l.getLongitude() + "," + l.getLatitude() + "," + l.getAccuracy() + ")", null);
    }

    private void sendLocationError(String code) {
        web.evaluateJavascript("window.dlNativeLocationError && window.dlNativeLocationError('" + code + "')", null);
    }

    private boolean hasLocation() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private class Chrome extends WebChromeClient {
        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
            if (hasLocation()) {
                cb.invoke(origin, true, false);
                return;
            }
            pendingGeo = cb;
            pendingGeoOrigin = origin;
            requestLocationPermission();
        }
    }

    // ------------------------------------------------------------ Navigation

    private class Client extends WebViewClient {
        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (isOwnUrl(url)) return false;
            // Fremde Links (Quellenangaben usw.) im Browser öffnen
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (ActivityNotFoundException ignored) {
                // kein Browser installiert
            }
            return true;
        }

        @SuppressWarnings("deprecation")
        @Override
        public void onReceivedError(WebView view, int code, String description, String failingUrl) {
            // Nur Fehler der Hauptseite landen hier
            if (failingUrl != null && failingUrl.startsWith("file:")) return;
            showSetup(describe(code, description, server != null));
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!RT_HOST.equals(u.getHost()) || !"GET".equals(req.getMethod())) return null;
            return fetchRealtime(u);
        }
    }

    /**
     * Holt den GTFS-RT-Feed (läuft im WebView-Hintergrundthread). Unveränderte
     * Feeds (ETag) werden als 204 ohne Inhalt gemeldet, das spart Datenvolumen
     * und Rechenzeit. Mit ?full=1 kommt der Feed immer vollständig.
     */
    private WebResourceResponse fetchRealtime(Uri u) {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Cache-Control", "no-store");
        boolean full = "1".equals(u.getQueryParameter("full"));
        HttpURLConnection c = null;
        try {
            Uri clean = u.buildUpon().clearQuery().build();
            c = (HttpURLConnection) new URL(clean.toString()).openConnection();
            c.setConnectTimeout(10_000);
            c.setReadTimeout(30_000);
            c.setRequestProperty("User-Agent", "DresdenLiveApp/2.1 (privat, nicht-kommerziell)");
            String etag = rtEtag;
            if (!full && etag != null) c.setRequestProperty("If-None-Match", etag);
            int status = c.getResponseCode();
            if (status == 304) {
                c.disconnect();
                return new WebResourceResponse("application/octet-stream", null, 204, "No Content", h,
                        new ByteArrayInputStream(new byte[0]));
            }
            if (status != 200) {
                c.disconnect();
                return new WebResourceResponse("text/plain", "utf-8", status,
                        reason(c, status), h, new ByteArrayInputStream(new byte[0]));
            }
            rtEtag = c.getHeaderField("ETag");
            java.util.Set<String> keep = rtTrips;
            if (keep == null) {
                final HttpURLConnection conn = c;
                InputStream in = new java.io.FilterInputStream(c.getInputStream()) {
                    @Override
                    public void close() throws java.io.IOException {
                        super.close();
                        conn.disconnect();
                    }
                };
                return new WebResourceResponse("application/octet-stream", null, 200, "OK", h, in);
            }
            // Bundesweiter Feed (mehrere MB) → nur Dresdner Fahrten an die Web-App
            byte[] all = readAll(c.getInputStream());
            c.disconnect();
            byte[] small = FeedFilter.filter(all, keep);
            return new WebResourceResponse("application/octet-stream", null, 200, "OK", h,
                    new ByteArrayInputStream(small));
        } catch (Exception e) {
            if (c != null) c.disconnect();
            return new WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", h,
                    new ByteArrayInputStream(new byte[0]));
        }
    }

    private static byte[] readAll(InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream(1 << 20);
        byte[] b = new byte[65536];
        int n;
        try {
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
        } finally {
            in.close();
        }
        return out.toByteArray();
    }

    private static String reason(HttpURLConnection c, int status) {
        try {
            String m = c.getResponseMessage();
            if (m != null && !m.isEmpty()) return m;
        } catch (Exception ignored) {
            // egal
        }
        return "HTTP " + status;
    }

    private static String describe(int code, String description, boolean ownServer) {
        if (!ownServer) {
            return code == WebViewClient.ERROR_TIMEOUT
                    ? "Zeitüberschreitung. Ist das Handy online?"
                    : "Dresden Live ist nicht erreichbar. Ist das Handy online?";
        }
        switch (code) {
            case WebViewClient.ERROR_HOST_LOOKUP:
                return "Die Adresse ist unbekannt.";
            case WebViewClient.ERROR_CONNECT:
                return "Der Server antwortet nicht. Läuft er und ist das Gerät im selben Netz?";
            case WebViewClient.ERROR_TIMEOUT:
                return "Zeitüberschreitung beim Verbinden.";
            default:
                return description != null ? description : "Unbekannter Fehler";
        }
    }

    // --------------------------------------------------------- JS-Schnittstelle

    private class Bridge {
        @JavascriptInterface
        public String getServer() {
            return server != null ? server : "";
        }

        /** Prüft die Adresse im Hintergrund und ruft window.dlTestResult(json) auf. */
        @JavascriptInterface
        public void test(final String input) {
            final String url = normalize(input);
            new Thread(new Runnable() {
                @Override
                public void run() {
                    final String json = probe(url);
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            web.evaluateJavascript("window.dlTestResult && window.dlTestResult(" + json + ")", null);
                        }
                    });
                }
            }).start();
        }

        /** Die Web-App kann den Echtzeit-Feed über die App laden (siehe fetchRealtime). */
        /** Fahrt-IDs des Fahrplans (durch Zeilenumbruch getrennt) für den Feed-Filter */
        @JavascriptInterface
        public void setRealtimeTrips(String ids) {
            if (ids == null || ids.isEmpty()) {
                rtTrips = null;
                return;
            }
            java.util.HashSet<String> set = new java.util.HashSet<>(Arrays.asList(ids.split("\n")));
            rtTrips = set;
        }

        /** Kurzes haptisches Feedback (ms) */
        @JavascriptInterface
        public void vibrate(final int ms) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (web != null) {
                        web.performHapticFeedback(ms >= 30
                                ? android.view.HapticFeedbackConstants.LONG_PRESS
                                : android.view.HapticFeedbackConstants.VIRTUAL_KEY);
                    }
                }
            });
        }

        /** Versionsnummer der App (für den Update-Hinweis) */
        @JavascriptInterface
        public int appVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            } catch (Exception e) {
                return 0;
            }
        }

        /** Öffnet eine Adresse im Browser (z. B. Download einer neuen Version) */
        @JavascriptInterface
        public void openExternal(final String url) {
            if (url == null || !url.startsWith("https://")) return;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {
                        // kein Browser
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean hasRealtimeProxy() {
            return true;
        }

        /** Eigenen Server vergessen und die Standard-Web-App nutzen */
        @JavascriptInterface
        public void useDefault() {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_SERVER).apply();
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    server = null;
                    web.clearHistory();
                    loadServer();
                }
            });
        }

        @JavascriptInterface
        public void save(String input) {
            final String url = normalize(input);
            if (url.isEmpty()) return;
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_SERVER, url).apply();
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    server = url;
                    web.clearHistory();
                    loadServer();
                }
            });
        }

        /** Standort nativ liefern: window.dlNativeLocation(lon, lat, genauigkeit) */
        @JavascriptInterface
        public void startLocation() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    locationWanted = true;
                    if (hasLocation()) startLocationUpdates();
                    else requestLocationPermission();
                }
            });
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    loadServer();
                }
            });
        }

        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    showSetup(null);
                }
            });
        }
    }

    /** Ruft /api/status ab und beschreibt das Ergebnis als JSON für die Einrichtungsseite. */
    private static String probe(String base) {
        JSONObject out = new JSONObject();
        HttpURLConnection c = null;
        try {
            out.put("url", base);
            if (base.isEmpty()) {
                out.put("ok", false);
                out.put("message", "Bitte eine Adresse eingeben.");
                return out.toString();
            }
            c = (HttpURLConnection) new URL(base + "/api/status").openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(6000);
            c.setRequestProperty("Accept", "application/json");
            int status = c.getResponseCode();
            if (status != 200) {
                out.put("ok", false);
                out.put("message", "Der Server antwortet mit Fehler " + status + ". Ist das ein Dresden-Live-Server?");
                return out.toString();
            }
            StringBuilder body = new StringBuilder();
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            String line;
            while ((line = r.readLine()) != null && body.length() < 20000) body.append(line);
            r.close();
            JSONObject st = new JSONObject(body.toString());
            JSONObject schedule = st.optJSONObject("schedule");
            out.put("ok", true);
            out.put("schedule", schedule != null && schedule.optBoolean("ok"));
            out.put("version", schedule != null ? schedule.optString("version", "") : "");
        } catch (org.json.JSONException e) {
            try {
                out.put("ok", false);
                out.put("message", "Unter dieser Adresse läuft kein Dresden-Live-Server.");
            } catch (org.json.JSONException ignored) {
                // nicht möglich
            }
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("message", "Keine Verbindung: " + e.getClass().getSimpleName()
                        + (e.getMessage() != null ? " – " + e.getMessage() : ""));
            } catch (org.json.JSONException ignored) {
                // nicht möglich
            }
        } finally {
            if (c != null) c.disconnect();
        }
        return out.toString();
    }
}
