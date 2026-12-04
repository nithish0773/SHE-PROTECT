package com.protecther.sheprotect;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.SpeechRecognizer;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String TAG = "ProtectHer";
    private static final int PERM_REQUEST_CODE = 1001;
    private static final int FILE_CHOOSER_CODE = 1002;
    private static final int MIC_PERM_REQUEST_CODE = 1003;
    private static final String VIRTUAL_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + VIRTUAL_HOST + "/index.html";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingWebPermissionRequest;
    private CommandConfigStore configStore;
    private boolean receiversRegistered = false;

    private final BroadcastReceiver voiceReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || webView == null) return;
            String action = intent.getAction();
            if (VoiceGuardService.ACTION_SPEECH_RESULT.equals(action)) {
                String text = intent.getStringExtra(VoiceGuardService.EXTRA_TEXT);
                boolean isFinal = intent.getBooleanExtra(VoiceGuardService.EXTRA_IS_FINAL, false);
                if (text != null && !text.trim().isEmpty()) {
                    dispatchSpeechEvent(text, isFinal);
                }
            } else if (VoiceGuardService.ACTION_SPEECH_ERROR.equals(action)) {
                String err = intent.getStringExtra(VoiceGuardService.EXTRA_ERROR);
                if (err != null) {
                    dispatchJsEvent("onNativeSpeechError", err);
                }
            } else if (VoiceGuardService.ACTION_SERVICE_STATE.equals(action)) {
                boolean running = intent.getBooleanExtra(VoiceGuardService.EXTRA_RUNNING, false);
                boolean testing = intent.getBooleanExtra(VoiceGuardService.EXTRA_TEST_MODE, false);
                dispatchJsBoolEvent("onNativeVoiceStateChanged", running);
                dispatchJsBoolEvent("onNativeVoiceTestStateChanged", testing);
            }
        }
    };

    private final BroadcastReceiver sosReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || webView == null) return;
            if (SosDispatcher.ACTION_SOS_STATE_UPDATED.equals(intent.getAction())) {
                String alertJson = intent.getStringExtra("alertJson");
                String emailStatus = intent.getStringExtra("emailStatus");
                String smsStatus = intent.getStringExtra("smsStatus");
                try {
                    JSONObject payload = new JSONObject();
                    payload.put("active", alertJson != null && !alertJson.isEmpty());
                    payload.put("emailStatus", emailStatus != null ? emailStatus : "");
                    payload.put("smsStatus", smsStatus != null ? smsStatus : "");
                    if (alertJson != null && !alertJson.isEmpty()) {
                        payload.put("sos", new JSONObject(alertJson));
                    }
                    dispatchJsJsonEvent("onNativeSosStateUpdated", payload.toString());
                } catch (Exception ignored) {
                }
            }
        }
    };

    private final BroadcastReceiver smsSentReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String phone = intent.getStringExtra("phone");
            int partIndex = intent.getIntExtra("partIndex", 0);
            int totalParts = intent.getIntExtra("totalParts", 1);
            int code = getResultCode();
            boolean ok = code == Activity.RESULT_OK;
            String reason = SmsDispatcher.categorizeCallbackResult(false, code);
            try {
                JSONObject obj = new JSONObject();
                obj.put("stage", "sent");
                obj.put("phone", phone != null ? phone : "");
                obj.put("partIndex", partIndex);
                obj.put("totalParts", totalParts);
                obj.put("ok", ok);
                obj.put("reason", reason);
                dispatchJsJsonEvent("onNativeSmsStatus", obj.toString());
            } catch (Exception ignored) {
            }
        }
    };

    private final BroadcastReceiver smsDeliveredReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String phone = intent.getStringExtra("phone");
            int partIndex = intent.getIntExtra("partIndex", 0);
            int totalParts = intent.getIntExtra("totalParts", 1);
            int code = getResultCode();
            boolean ok = code == Activity.RESULT_OK;
            String reason = SmsDispatcher.categorizeCallbackResult(true, code);
            try {
                JSONObject obj = new JSONObject();
                obj.put("stage", "delivered");
                obj.put("phone", phone != null ? phone : "");
                obj.put("partIndex", partIndex);
                obj.put("totalParts", totalParts);
                obj.put("ok", ok);
                obj.put("reason", ok ? reason : "Carrier did not confirm delivery");
                dispatchJsJsonEvent("onNativeSmsStatus", obj.toString());
            } catch (Exception ignored) {
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        configStore = new CommandConfigStore(getApplicationContext());
        registerBridgeReceivers();
        requestSafetyPermissions();

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // App assets are served on https://appassets.androidplatform.net, while local dev/ADB backends
        // use http://127.0.0.1:3000 or private LAN http://. Public non-local HTTP is blocked in JS & SosDispatcher.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.clearCache(true);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new VoiceBridge(), "ProtectHerVoice");
        webView.addJavascriptInterface(new LocationBridge(), "ProtectHerLocation");
        webView.addJavascriptInterface(new DispatchBridge(), "ProtectHerDispatch");
        webView.setWebViewClient(new ProtectHerWebViewClient());
        webView.setWebChromeClient(new ProtectHerWebChromeClient());
        webView.loadUrl(START_URL);
    }

    @SuppressWarnings("UnspecifiedRegisterReceiverFlag")
    private void registerBridgeReceivers() {
        if (receiversRegistered) return;
        IntentFilter voiceFilter = new IntentFilter();
        voiceFilter.addAction(VoiceGuardService.ACTION_SPEECH_RESULT);
        voiceFilter.addAction(VoiceGuardService.ACTION_SPEECH_ERROR);
        voiceFilter.addAction(VoiceGuardService.ACTION_SERVICE_STATE);

        IntentFilter sosFilter = new IntentFilter(SosDispatcher.ACTION_SOS_STATE_UPDATED);
        IntentFilter smsFilter = new IntentFilter(SmsDispatcher.ACTION_SMS_SENT);
        IntentFilter smsDelivFilter = new IntentFilter(SmsDispatcher.ACTION_SMS_DELIVERED);

        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(voiceReceiver, voiceFilter, Context.RECEIVER_NOT_EXPORTED);
            registerReceiver(sosReceiver, sosFilter, Context.RECEIVER_NOT_EXPORTED);
            registerReceiver(smsSentReceiver, smsFilter, Context.RECEIVER_NOT_EXPORTED);
            registerReceiver(smsDeliveredReceiver, smsDelivFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(voiceReceiver, voiceFilter);
            registerReceiver(sosReceiver, sosFilter);
            registerReceiver(smsSentReceiver, smsFilter);
            registerReceiver(smsDeliveredReceiver, smsDelivFilter);
        }
        receiversRegistered = true;
    }

    private boolean hasPermission(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private String buildPermissionsJson() {
        try {
            JSONObject obj = new JSONObject();
            obj.put("recordAudio", hasPermission(Manifest.permission.RECORD_AUDIO));
            obj.put("location", hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) || hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION));
            obj.put("sms", hasPermission(Manifest.permission.SEND_SMS));
            obj.put("postNotifications", Build.VERSION.SDK_INT < 33 || hasPermission(Manifest.permission.POST_NOTIFICATIONS));
            return obj.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    private final class VoiceBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
        }

        @JavascriptInterface
        public boolean isListening() {
            return VoiceGuardService.isRunning;
        }

        @JavascriptInterface
        public boolean isBackgroundSupported() {
            return true;
        }

        @JavascriptInterface
        public boolean hasMicPermission() {
            return hasPermission(Manifest.permission.RECORD_AUDIO);
        }

        @JavascriptInterface
        public String getDiagnosticsJson() {
            try {
                boolean hasMic = hasPermission(Manifest.permission.RECORD_AUDIO);
                boolean recAvail = SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
                JSONObject obj = new JSONObject();
                obj.put("hasMicPermission", hasMic);
                obj.put("recognitionAvailable", recAvail);
                obj.put("isListening", VoiceGuardService.isRunning);
                obj.put("isTestMode", VoiceGuardService.isTestMode);
                obj.put("consentAccepted", configStore.isConsentAccepted());
                obj.put("backgroundSupported", true);
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                Log.i(TAG, "VoiceBridge diagnostics: " + obj.toString());
                return obj.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public boolean isTestMode() {
            return VoiceGuardService.isTestMode;
        }

        @JavascriptInterface
        public boolean hasConsentAccepted() {
            return configStore.isConsentAccepted();
        }

        @JavascriptInterface
        public void setConsentAccepted(boolean accepted) {
            if (!isTrustedBridgeCaller()) return;
            configStore.setConsentAccepted(accepted);
        }

        @JavascriptInterface
        public String getCommandConfigJson() {
            if (!isTrustedBridgeCaller()) return "{}";
            return configStore.getCommandConfigJson();
        }

        @JavascriptInterface
        public boolean setCommandConfigJson(String json) {
            if (!isTrustedBridgeCaller()) return false;
            try {
                JSONObject obj = new JSONObject(json != null ? json : "{}");
                String l1 = obj.optString("level1Command", "HELP ME");
                String l2 = obj.optString("level2Command", "HELP ME POLICE");
                String custom = obj.optString("customKeywords", "");
                configStore.saveCommands(l1, l2, custom);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean setSessionContextJson(String json) {
            if (!isTrustedBridgeCaller()) return false;
            try {
                JSONObject obj = new JSONObject(json != null ? json : "{}");
                String serverUrl = obj.optString("serverUrl", "");
                if (!serverUrl.isEmpty() && !CommandConfigStore.isAllowedServerUrl(serverUrl)) {
                    serverUrl = "";
                }
                String authToken = obj.optString("authToken", "");
                int userId = obj.optInt("userId", 0);
                String userName = obj.optString("userName", "");
                JSONArray contacts = obj.optJSONArray("contacts");
                String contactsJson = contacts != null ? contacts.toString() : "[]";
                if (userId <= 0) {
                    configStore.clearSessionContext();
                } else {
                    configStore.saveSessionContext(serverUrl, authToken, userId, userName, contactsJson);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void syncActiveSosJson(String json) {
            if (!isTrustedBridgeCaller()) return;
            configStore.setActiveSosJson(json != null ? json : "");
            if (json == null || json.trim().isEmpty()) {
                if (VoiceGuardService.isRunning) {
                    runOnUiThread(() -> {
                        Intent svc = new Intent(MainActivity.this, VoiceGuardService.class);
                        svc.setAction(VoiceGuardService.ACTION_RESOLVE_SOS);
                        startService(svc);
                    });
                }
            }
        }

        @JavascriptInterface
        public String getActiveSosJson() {
            if (!isTrustedBridgeCaller()) return "";
            JSONObject obj = configStore.getActiveSos();
            return obj != null ? obj.toString() : "";
        }

        @JavascriptInterface
        public String getPendingSyncJson() {
            if (!isTrustedBridgeCaller()) return "{\"events\":[]}";
            return configStore.getPendingSyncJson();
        }

        @JavascriptInterface
        public void clearPendingSync() {
            if (!isTrustedBridgeCaller()) return;
            configStore.clearPendingSyncEvents();
        }

        @JavascriptInterface
        public void startTestMode() {
            if (!isTrustedBridgeCaller()) return;
            runOnUiThread(() -> {
                if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
                    requestMicPermission();
                    dispatchJsEvent("onNativeSpeechError", "microphone_permission_required");
                    return;
                }
                if (!SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                    dispatchJsEvent("onNativeSpeechError", "speech_recognition_unavailable");
                    return;
                }
                Intent svc = new Intent(MainActivity.this, VoiceGuardService.class);
                svc.setAction(VoiceGuardService.ACTION_START_TEST);
                if (Build.VERSION.SDK_INT >= 26) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            });
        }

        @JavascriptInterface
        public void stopTestMode() {
            runOnUiThread(() -> {
                Intent svc = new Intent(MainActivity.this, VoiceGuardService.class);
                svc.setAction(VoiceGuardService.ACTION_STOP_TEST);
                startService(svc);
            });
        }

        @JavascriptInterface
        public boolean requestMicPermission() {
            if (!isTrustedBridgeCaller()) return false;
            if (hasPermission(Manifest.permission.RECORD_AUDIO)) {
                dispatchJsJsonEvent("onNativePermissionsUpdated", buildPermissionsJson());
                return true;
            }
            runOnUiThread(() -> {
                List<String> req = new ArrayList<>();
                req.add(Manifest.permission.RECORD_AUDIO);
                if (Build.VERSION.SDK_INT >= 33 && !hasPermission(Manifest.permission.POST_NOTIFICATIONS)) {
                    req.add(Manifest.permission.POST_NOTIFICATIONS);
                }
                requestPermissions(req.toArray(new String[0]), MIC_PERM_REQUEST_CODE);
            });
            return false;
        }

        @JavascriptInterface
        public void startListening() {
            if (!isTrustedBridgeCaller()) return;
            runOnUiThread(() -> {
                if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
                    requestMicPermission();
                    dispatchJsEvent("onNativeSpeechError", "microphone_permission_required");
                    return;
                }
                if (!SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                    dispatchJsEvent("onNativeSpeechError", "speech_recognition_unavailable");
                    return;
                }
                if (!configStore.isConsentAccepted()) {
                    configStore.setConsentAccepted(true);
                }
                if (Build.VERSION.SDK_INT >= 33 && !hasPermission(Manifest.permission.POST_NOTIFICATIONS)) {
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, PERM_REQUEST_CODE);
                }
                Intent svc = new Intent(MainActivity.this, VoiceGuardService.class);
                svc.setAction(VoiceGuardService.ACTION_START);
                if (Build.VERSION.SDK_INT >= 26) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            });
        }

        @JavascriptInterface
        public void stopListening() {
            runOnUiThread(() -> {
                Intent svc = new Intent(MainActivity.this, VoiceGuardService.class);
                svc.setAction(VoiceGuardService.ACTION_STOP);
                startService(svc);
            });
        }
    }

    private void dispatchSpeechEvent(String text, boolean isFinal) {
        String safeArg = text.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ").replace("\r", " ");
        webView.post(() -> {
            webView.resumeTimers();
            webView.evaluateJavascript(
                "window.onNativeSpeechResult && window.onNativeSpeechResult('" + safeArg + "', " + isFinal + ");",
                null
            );
        });
    }

    private void dispatchJsEvent(String fnName, String arg) {
        String safeArg = arg.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ").replace("\r", " ");
        webView.post(() -> {
            webView.resumeTimers();
            webView.evaluateJavascript("window." + fnName + " && window." + fnName + "('" + safeArg + "');", null);
        });
    }

    private void dispatchJsBoolEvent(String fnName, boolean val) {
        webView.post(() -> {
            webView.resumeTimers();
            webView.evaluateJavascript("window." + fnName + " && window." + fnName + "(" + val + ");", null);
        });
    }

    private void dispatchJsJsonEvent(String fnName, String jsonStr) {
        webView.post(() -> {
            webView.resumeTimers();
            webView.evaluateJavascript("window." + fnName + " && window." + fnName + "(" + jsonStr + ");", null);
        });
    }

    private final class DispatchBridge {
        @JavascriptInterface
        public boolean hasSmsPermission() {
            return hasPermission(Manifest.permission.SEND_SMS);
        }

        @JavascriptInterface
        public String getSmsDiagnosticsJson() {
            return SmsDispatcher.getDiagnostics(MainActivity.this).toString();
        }

        @JavascriptInterface
        public String sendAutoSos(final String jsonPayload) {
            if (!isTrustedBridgeCaller()) {
                return "{\"smsQueued\":0,\"failReason\":\"Untrusted WebView origin\"}";
            }
            if (!hasPermission(Manifest.permission.SEND_SMS)) {
                runOnUiThread(() -> requestSafetyPermissions());
            }
            try {
                JSONObject payload = new JSONObject(jsonPayload != null ? jsonPayload : "{}");
                JSONArray phones = payload.optJSONArray("phones");
                String body = payload.optString("body", "");
                List<String> phoneList = new ArrayList<>();
                if (phones != null) {
                    for (int i = 0; i < phones.length(); i++) {
                        String p = phones.optString(i, "");
                        if (!p.trim().isEmpty()) phoneList.add(p);
                    }
                }
                return SmsDispatcher.sendEmergencySms(MainActivity.this, phoneList, body).toString();
            } catch (Exception e) {
                Log.e(TAG, "Auto SOS SMS dispatch failed", e);
                JSONObject err = new JSONObject();
                try {
                    err.put("smsQueued", 0);
                    err.put("failReason", e.getMessage() != null ? e.getMessage() : "Android SMS dispatch exception");
                } catch (Exception ignored) {
                }
                return err.toString();
            }
        }
    }

    private final class LocationBridge {
        @JavascriptInterface
        public boolean hasLocationPermission() {
            return LocationHelper.hasLocationPermission(MainActivity.this);
        }

        @JavascriptInterface
        public String getGpsDiagnosticsJson() {
            if (!isTrustedBridgeCaller()) return "{}";
            return LocationHelper.getDiagnosticsJson(MainActivity.this);
        }

        @JavascriptInterface
        public void openLocationSettings() {
            if (!isTrustedBridgeCaller()) return;
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void requestFreshLocation() {
            if (!isTrustedBridgeCaller() || !hasLocationPermission()) return;
            runOnUiThread(() -> {
                try {
                    android.location.LocationManager lm = (android.location.LocationManager) getSystemService(Context.LOCATION_SERVICE);
                    if (lm == null) return;
                    android.location.LocationListener listener = new android.location.LocationListener() {
                        @Override
                        public void onLocationChanged(android.location.Location location) {
                            if (location != null) {
                                LocationHelper.recordFreshLocation(location);
                            }
                            try {
                                lm.removeUpdates(this);
                            } catch (Exception ignored) {
                            }
                        }

                        @Override @SuppressWarnings("deprecation") public void onStatusChanged(String provider, int status, Bundle extras) {}
                        @Override public void onProviderEnabled(String provider) {}
                        @Override public void onProviderDisabled(String provider) {}
                    };
                    if (Build.VERSION.SDK_INT >= 31 && lm.isProviderEnabled("fused")) {
                        lm.requestSingleUpdate("fused", listener, android.os.Looper.getMainLooper());
                    }
                    if (lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER)) {
                        lm.requestSingleUpdate(android.location.LocationManager.NETWORK_PROVIDER, listener, android.os.Looper.getMainLooper());
                    }
                    if (lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER)) {
                        lm.requestSingleUpdate(android.location.LocationManager.GPS_PROVIDER, listener, android.os.Looper.getMainLooper());
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Fresh location request failed", e);
                }
            });
        }

        @JavascriptInterface
        public String getLastLocationJson() {
            try {
                if (!isTrustedBridgeCaller()) return "";
                LocationHelper.LocationSnapshot snap = LocationHelper.getLastValidLocation(MainActivity.this);
                JSONObject obj = new JSONObject();
                obj.put("available", snap.available);
                obj.put("source", snap.source);
                obj.put("reason", snap.reason);
                if (snap.available) {
                    obj.put("lat", snap.latitude);
                    obj.put("lng", snap.longitude);
                    obj.put("timestampMs", snap.timestampMs);
                    obj.put("ageMs", snap.ageMs);
                    obj.put("accuracyM", snap.accuracyM);
                }
                return obj.toString();
            } catch (Exception e) {
                Log.w(TAG, "LocationBridge lookup failed", e);
            }
            return "";
        }
    }

    private boolean isTrustedOriginUrl(String url) {
        if (url == null) return false;
        try {
            Uri uri = Uri.parse(url);
            return "https".equalsIgnoreCase(uri.getScheme()) && VIRTUAL_HOST.equalsIgnoreCase(uri.getHost());
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isTrustedBridgeCaller() {
        if (webView == null) return false;
        final AtomicBoolean trusted = new AtomicBoolean(false);
        final CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                trusted.set(webView != null && isTrustedOriginUrl(webView.getUrl()));
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(150, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        return trusted.get();
    }

    private final class ProtectHerWebViewClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && VIRTUAL_HOST.equalsIgnoreCase(uri.getHost())) {
                String path = uri.getPath();
                if (path == null || path.equals("/") || path.isEmpty()) {
                    path = "/index.html";
                }
                if ("/favicon.ico".equalsIgnoreCase(path)) {
                    return new WebResourceResponse("image/x-icon", "UTF-8", 204, "No Content", null, new ByteArrayInputStream(new byte[0]));
                }
                String assetPath = "www" + path;
                try {
                    InputStream stream = getAssets().open(assetPath);
                    return new WebResourceResponse(getMimeType(path), "UTF-8", stream);
                } catch (IOException err) {
                    Log.e(TAG, "Asset open failed for " + assetPath, err);
                    byte[] notFound = ("Asset not found: " + assetPath).getBytes(StandardCharsets.UTF_8);
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, new ByteArrayInputStream(notFound));
                }
            }
            return super.shouldInterceptRequest(view, request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
            if ("tel".equals(scheme)) {
                startActivity(new Intent(Intent.ACTION_DIAL, uri));
                return true;
            }
            if ("sms".equals(scheme) || "smsto".equals(scheme)) {
                String raw = uri.toString();
                String number = uri.getSchemeSpecificPart();
                int qIdx = number != null ? number.indexOf('?') : -1;
                if (qIdx >= 0) {
                    number = number.substring(0, qIdx);
                }
                String body = "";
                int bodyIdx = raw.indexOf("body=");
                if (bodyIdx >= 0) {
                    body = Uri.decode(raw.substring(bodyIdx + 5));
                }
                Intent smsIntent = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + (number != null ? number : "")));
                if (!body.isEmpty()) {
                    smsIntent.putExtra("sms_body", body);
                }
                startActivity(smsIntent);
                return true;
            }
            if ("mailto".equals(scheme)) {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                return true;
            }
            String host = uri.getHost() != null ? uri.getHost() : "";
            if (("http".equals(scheme) || "https".equals(scheme)) && !VIRTUAL_HOST.equalsIgnoreCase(host)) {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                return true;
            }
            return false;
        }
    }

    private final class ProtectHerWebChromeClient extends WebChromeClient {
        @Override
        public boolean onConsoleMessage(ConsoleMessage cm) {
            if (cm != null && cm.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                Log.w(TAG, "WebView Console Error [" + cm.lineNumber() + "]: " + cm.message());
            }
            return super.onConsoleMessage(cm);
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(() -> {
                Uri originUri = request.getOrigin();
                if (originUri == null || !VIRTUAL_HOST.equalsIgnoreCase(originUri.getHost()) || !"https".equalsIgnoreCase(originUri.getScheme())) {
                    request.deny();
                    return;
                }
                String[] resources = request.getResources();
                boolean wantsAudio = false;
                if (resources != null) {
                    for (String r : resources) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                            wantsAudio = true;
                            break;
                        }
                    }
                }
                if (wantsAudio && !hasPermission(Manifest.permission.RECORD_AUDIO)) {
                    if (pendingWebPermissionRequest != null) {
                        try {
                            pendingWebPermissionRequest.deny();
                        } catch (Exception ignored) {
                        }
                    }
                    pendingWebPermissionRequest = request;
                    requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC_PERM_REQUEST_CODE);
                    return;
                }
                request.grant(resources);
            });
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            boolean trusted = isTrustedOriginUrl(origin);
            callback.invoke(origin, trusted, false);
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                .setMessage(message)
                .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                .setOnCancelListener(d -> result.cancel())
                .show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                .setMessage(message)
                .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                .setOnCancelListener(d -> result.cancel())
                .show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, final JsPromptResult result) {
            final EditText input = new EditText(MainActivity.this);
            input.setText(defaultValue != null ? defaultValue : "");
            new AlertDialog.Builder(MainActivity.this)
                .setMessage(message)
                .setView(input)
                .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm(input.getText().toString()))
                .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                .setOnCancelListener(d -> result.cancel())
                .show();
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
            }
            filePathCallback = callback;
            try {
                startActivityForResult(params.createIntent(), FILE_CHOOSER_CODE);
            } catch (Exception e) {
                filePathCallback = null;
                return false;
            }
            return true;
        }
    }

    private String getMimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }

    private void requestSafetyPermissions() {
        List<String> list = new ArrayList<>();
        list.add(Manifest.permission.ACCESS_FINE_LOCATION);
        list.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        list.add(Manifest.permission.RECORD_AUDIO);
        list.add(Manifest.permission.SEND_SMS);
        if (Build.VERSION.SDK_INT >= 33) {
            list.add(Manifest.permission.POST_NOTIFICATIONS);
        }

        List<String> needed = new ArrayList<>();
        for (String p : list) {
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                needed.add(p);
            }
        }
        if (!needed.isEmpty()) {
            requestPermissions(needed.toArray(new String[0]), PERM_REQUEST_CODE);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == MIC_PERM_REQUEST_CODE && pendingWebPermissionRequest != null) {
            PermissionRequest pending = pendingWebPermissionRequest;
            pendingWebPermissionRequest = null;
            if (hasPermission(Manifest.permission.RECORD_AUDIO)) {
                pending.grant(pending.getResources());
            } else {
                pending.deny();
            }
        }
        if ((requestCode == PERM_REQUEST_CODE || requestCode == MIC_PERM_REQUEST_CODE) && webView != null) {
            dispatchJsJsonEvent("onNativePermissionsUpdated", buildPermissionsJson());
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_CODE && filePathCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        } else {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            dispatchJsJsonEvent("onNativePermissionsUpdated", buildPermissionsJson());
            dispatchJsBoolEvent("onNativeVoiceStateChanged", VoiceGuardService.isRunning);
            dispatchJsBoolEvent("onNativeVoiceTestStateChanged", VoiceGuardService.isTestMode);
            JSONObject active = configStore != null ? configStore.getActiveSos() : null;
            try {
                JSONObject payload = new JSONObject();
                payload.put("active", active != null);
                payload.put("escalated", active != null && active.optBoolean("escalated", false));
                if (active != null) {
                    payload.put("sos", active);
                }
                dispatchJsJsonEvent("onNativeSosStateUpdated", payload.toString());
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onDestroy() {
        if (receiversRegistered) {
            try {
                unregisterReceiver(voiceReceiver);
            } catch (Exception ignored) {
            }
            try {
                unregisterReceiver(sosReceiver);
            } catch (Exception ignored) {
            }
            try {
                unregisterReceiver(smsSentReceiver);
            } catch (Exception ignored) {
            }
            try {
                unregisterReceiver(smsDeliveredReceiver);
            } catch (Exception ignored) {
            }
            receiversRegistered = false;
        }
        // Intentionally do NOT stop VoiceGuardService here so Always Active Voice Guard
        // continues running until explicitly disabled by the user or notification Disable button.
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
