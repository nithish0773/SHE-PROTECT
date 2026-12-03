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
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.provider.Telephony;
import android.speech.SpeechRecognizer;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;
import android.util.Log;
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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String TAG = "ProtectHer";
    private static final int PERM_REQUEST_CODE = 1001;
    private static final int FILE_CHOOSER_CODE = 1002;
    private static final int MIC_PERM_REQUEST_CODE = 1003;
    private static final String VIRTUAL_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + VIRTUAL_HOST + "/index.html";
    private static final String ACTION_SMS_SENT = "com.protecther.sheprotect.SMS_SENT";
    private static final String ACTION_SMS_DELIVERED = "com.protecther.sheprotect.SMS_DELIVERED";

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingWebPermissionRequest;
    private volatile Location cachedFreshLocation;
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
                dispatchJsBoolEvent("onNativeVoiceStateChanged", running);
            }
        }
    };

    private String decodeSmsError(int code) {
        switch (code) {
            case SmsManager.RESULT_ERROR_GENERIC_FAILURE:
                return "Carrier rejected or generic SMS failure (check SIM balance/network)";
            case SmsManager.RESULT_ERROR_RADIO_OFF:
                return "Mobile radio off / Airplane mode enabled";
            case SmsManager.RESULT_ERROR_NULL_PDU:
                return "Invalid SMS PDU format";
            case SmsManager.RESULT_ERROR_NO_SERVICE:
                return "No cellular network service";
            case SmsManager.RESULT_ERROR_LIMIT_EXCEEDED:
                return "Android SMS rate limit exceeded";
            case SmsManager.RESULT_ERROR_FDN_CHECK_FAILURE:
                return "SIM Fixed Dialing Number (FDN) restriction";
            case SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED:
            case SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED:
                return "Short code SMS blocked by carrier";
            case 10:
                return "SMS rejected by cellular network (code 10)";
            case 19:
                return "Invalid SIM SMSC center address (code 19)";
            case 20:
                return "SMS operation not allowed on current SIM/plan (code 20)";
            case 29:
                return "SMS blocked during emergency call state (code 29)";
            case 32:
                return "No active SIM / default SMS app or subscription configured (code 32)";
            default:
                return "Carrier SMS error (code " + code + ")";
        }
    }

    private final BroadcastReceiver smsSentReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String phone = intent.getStringExtra("phone");
            int partIndex = intent.getIntExtra("partIndex", 0);
            int totalParts = intent.getIntExtra("totalParts", 1);
            int code = getResultCode();
            boolean ok = code == Activity.RESULT_OK;
            String reason = ok ? "Sent to carrier" : decodeSmsError(code);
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
            try {
                JSONObject obj = new JSONObject();
                obj.put("stage", "delivered");
                obj.put("phone", phone != null ? phone : "");
                obj.put("partIndex", partIndex);
                obj.put("totalParts", totalParts);
                obj.put("ok", ok);
                obj.put("reason", ok ? "Delivery confirmed by carrier" : "Carrier did not confirm delivery");
                dispatchJsJsonEvent("onNativeSmsStatus", obj.toString());
            } catch (Exception ignored) {
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
        settings.setAllowFileAccess(true);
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

        IntentFilter smsFilter = new IntentFilter(ACTION_SMS_SENT);
        IntentFilter smsDelivFilter = new IntentFilter(ACTION_SMS_DELIVERED);

        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(voiceReceiver, voiceFilter, Context.RECEIVER_NOT_EXPORTED);
            registerReceiver(smsSentReceiver, smsFilter, Context.RECEIVER_NOT_EXPORTED);
            registerReceiver(smsDeliveredReceiver, smsDelivFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(voiceReceiver, voiceFilter);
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
                obj.put("backgroundSupported", true);
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                Log.i(TAG, "VoiceBridge diagnostics: " + obj.toString());
                return obj.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public boolean requestMicPermission() {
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

    private String getSimStateLabel(int simState) {
        switch (simState) {
            case TelephonyManager.SIM_STATE_ABSENT:
                return "SIM absent";
            case TelephonyManager.SIM_STATE_PIN_REQUIRED:
                return "SIM PIN locked";
            case TelephonyManager.SIM_STATE_PUK_REQUIRED:
                return "SIM PUK locked";
            case TelephonyManager.SIM_STATE_NETWORK_LOCKED:
                return "SIM network locked";
            case TelephonyManager.SIM_STATE_READY:
                return "Ready";
            case TelephonyManager.SIM_STATE_NOT_READY:
                return "SIM not ready";
            case TelephonyManager.SIM_STATE_PERM_DISABLED:
                return "SIM disabled";
            case TelephonyManager.SIM_STATE_CARD_IO_ERROR:
                return "SIM card IO error";
            default:
                return "Unavailable";
        }
    }

    private String normalizePhoneForAndroidSms(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (Character.isDigit(c)) {
                sb.append(c);
            } else if (c == '+' && sb.length() == 0) {
                sb.append(c);
            }
        }
        String clean = sb.toString();
        String digitsOnly = clean.replace("+", "");
        if (digitsOnly.length() < 7) return "";
        if ("112".equals(digitsOnly) || "100".equals(digitsOnly) || "1091".equals(digitsOnly) || "181".equals(digitsOnly) || "1930".equals(digitsOnly)) {
            return "";
        }
        return clean;
    }

    private final class DispatchBridge {
        @JavascriptInterface
        public boolean hasSmsPermission() {
            return hasPermission(Manifest.permission.SEND_SMS);
        }

        @JavascriptInterface
        public String getSmsDiagnosticsJson() {
            try {
                TelephonyManager tm = (TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
                int simState = tm != null ? tm.getSimState() : TelephonyManager.SIM_STATE_UNKNOWN;
                boolean simReady = simState == TelephonyManager.SIM_STATE_READY;
                int subId = Build.VERSION.SDK_INT >= 24 ? SubscriptionManager.getDefaultSmsSubscriptionId() : -1;
                String defaultSmsApp = Telephony.Sms.getDefaultSmsPackage(MainActivity.this);
                String operator = tm != null && tm.getNetworkOperatorName() != null ? tm.getNetworkOperatorName() : "";
                JSONObject obj = new JSONObject();
                obj.put("hasSmsPermission", hasPermission(Manifest.permission.SEND_SMS));
                obj.put("simReady", simReady);
                obj.put("simState", getSimStateLabel(simState));
                obj.put("defaultSmsSubId", subId);
                obj.put("defaultSmsApp", defaultSmsApp != null ? defaultSmsApp : "");
                obj.put("operatorName", operator);
                return obj.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String sendAutoSos(final String jsonPayload) {
            JSONObject status = new JSONObject();
            int smsQueued = 0;
            boolean smsPermissionGranted = hasPermission(Manifest.permission.SEND_SMS);

            try {
                TelephonyManager tm = (TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
                int simState = tm != null ? tm.getSimState() : TelephonyManager.SIM_STATE_UNKNOWN;
                boolean simReady = simState == TelephonyManager.SIM_STATE_READY;
                int subId = Build.VERSION.SDK_INT >= 24 ? SubscriptionManager.getDefaultSmsSubscriptionId() : -1;
                String defaultSmsApp = Telephony.Sms.getDefaultSmsPackage(MainActivity.this);

                status.put("smsPermissionGranted", smsPermissionGranted);
                status.put("simReady", simReady);
                status.put("simState", getSimStateLabel(simState));
                status.put("defaultSmsSubId", subId);

                if (!smsPermissionGranted) {
                    runOnUiThread(() -> requestSafetyPermissions());
                    status.put("smsQueued", 0);
                    status.put("failReason", "Android SEND_SMS permission not granted");
                    return status.toString();
                }

                if (!simReady) {
                    status.put("smsQueued", 0);
                    status.put("failReason", "No active SIM card on device (" + getSimStateLabel(simState) + ")");
                    return status.toString();
                }

                if (defaultSmsApp == null || defaultSmsApp.trim().isEmpty()) {
                    status.put("smsQueued", 0);
                    status.put("failReason", "No default SMS app configured on device (code 32)");
                    return status.toString();
                }

                JSONObject payload = new JSONObject(jsonPayload);
                JSONArray phones = payload.optJSONArray("phones");
                String body = payload.optString("body", "");

                Set<String> uniquePhones = new LinkedHashSet<>();
                if (phones != null) {
                    for (int i = 0; i < phones.length(); i++) {
                        String norm = normalizePhoneForAndroidSms(phones.optString(i, ""));
                        if (!norm.isEmpty()) {
                            uniquePhones.add(norm);
                        }
                    }
                }

                if (uniquePhones.isEmpty()) {
                    status.put("smsQueued", 0);
                    status.put("failReason", "No valid emergency contact phone numbers");
                    return status.toString();
                }

                if (!body.isEmpty()) {
                    SmsManager smsManager = null;
                    if (Build.VERSION.SDK_INT >= 31) {
                        SmsManager base = getSystemService(SmsManager.class);
                        if (base != null && subId != SubscriptionManager.INVALID_SUBSCRIPTION_ID) {
                            smsManager = base.createForSubscriptionId(subId);
                        } else {
                            smsManager = base;
                        }
                    } else if (subId != SubscriptionManager.INVALID_SUBSCRIPTION_ID) {
                        smsManager = SmsManager.getSmsManagerForSubscriptionId(subId);
                    } else {
                        smsManager = SmsManager.getDefault();
                    }

                    if (smsManager != null) {
                        ArrayList<String> parts = smsManager.divideMessage(body);
                        int requestCounter = (int) (System.currentTimeMillis() & 0x7FFF);
                        for (String phone : uniquePhones) {
                            ArrayList<PendingIntent> sentIntents = new ArrayList<>();
                            ArrayList<PendingIntent> deliveryIntents = new ArrayList<>();
                            for (int p = 0; p < parts.size(); p++) {
                                int piFlags = Build.VERSION.SDK_INT >= 31
                                    ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE)
                                    : PendingIntent.FLAG_UPDATE_CURRENT;

                                Intent sentIntent = new Intent(ACTION_SMS_SENT);
                                sentIntent.setPackage(getPackageName());
                                sentIntent.putExtra("phone", phone);
                                sentIntent.putExtra("partIndex", p);
                                sentIntent.putExtra("totalParts", parts.size());
                                sentIntents.add(PendingIntent.getBroadcast(
                                    MainActivity.this,
                                    requestCounter++,
                                    sentIntent,
                                    piFlags
                                ));

                                Intent delivIntent = new Intent(ACTION_SMS_DELIVERED);
                                delivIntent.setPackage(getPackageName());
                                delivIntent.putExtra("phone", phone);
                                delivIntent.putExtra("partIndex", p);
                                delivIntent.putExtra("totalParts", parts.size());
                                deliveryIntents.add(PendingIntent.getBroadcast(
                                    MainActivity.this,
                                    requestCounter++,
                                    delivIntent,
                                    piFlags
                                ));
                            }
                            smsManager.sendMultipartTextMessage(phone, null, parts, sentIntents, deliveryIntents);
                            smsQueued++;
                        }
                    } else {
                        status.put("failReason", "Android SmsManager unavailable");
                    }
                }

                status.put("smsQueued", smsQueued);
            } catch (Exception e) {
                Log.e(TAG, "Auto SOS SMS dispatch failed", e);
                try {
                    status.put("smsQueued", smsQueued);
                    status.put("failReason", e.getMessage() != null ? e.getMessage() : "Android SMS dispatch exception");
                } catch (Exception ignored) {
                }
            }
            return status.toString();
        }
    }

    private final class LocationBridge {
        @JavascriptInterface
        public boolean hasLocationPermission() {
            boolean fine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean coarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            return fine || coarse;
        }

        @JavascriptInterface
        public void requestFreshLocation() {
            if (!hasLocationPermission()) return;
            runOnUiThread(() -> {
                try {
                    LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                    if (lm == null) return;
                    LocationListener listener = new LocationListener() {
                        @Override
                        public void onLocationChanged(Location location) {
                            if (location != null) {
                                cachedFreshLocation = location;
                            }
                            try {
                                lm.removeUpdates(this);
                            } catch (Exception ignored) {
                            }
                        }

                        @Override
                        public void onStatusChanged(String provider, int status, Bundle extras) {}

                        @Override
                        public void onProviderEnabled(String provider) {}

                        @Override
                        public void onProviderDisabled(String provider) {}
                    };
                    if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        lm.requestSingleUpdate(LocationManager.GPS_PROVIDER, listener, Looper.getMainLooper());
                    }
                    if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        lm.requestSingleUpdate(LocationManager.NETWORK_PROVIDER, listener, Looper.getMainLooper());
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Fresh location request failed", e);
                }
            });
        }

        @JavascriptInterface
        public String getLastLocationJson() {
            try {
                if (!hasLocationPermission()) return "";

                LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm == null) return "";

                Location best = cachedFreshLocation;
                for (String provider : lm.getProviders(true)) {
                    Location loc = lm.getLastKnownLocation(provider);
                    if (loc != null) {
                        if (best == null || loc.getTime() > best.getTime() + 30000L ||
                            (Math.abs(loc.getTime() - best.getTime()) <= 30000L && loc.getAccuracy() < best.getAccuracy())) {
                            best = loc;
                        }
                    }
                }
                if (best != null) {
                    return "{\"lat\":" + best.getLatitude() + ",\"lng\":" + best.getLongitude() + "}";
                }
            } catch (Exception e) {
                Log.w(TAG, "LocationBridge lookup failed", e);
            }
            return "";
        }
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
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(() -> {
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
            callback.invoke(origin, true, false);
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
    protected void onDestroy() {
        if (receiversRegistered) {
            try {
                unregisterReceiver(voiceReceiver);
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
        if (isFinishing() && VoiceGuardService.isRunning) {
            Intent stopIntent = new Intent(this, VoiceGuardService.class);
            stopIntent.setAction(VoiceGuardService.ACTION_STOP);
            try {
                startService(stopIntent);
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
