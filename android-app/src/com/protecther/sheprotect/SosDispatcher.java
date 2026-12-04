package com.protecther.sheprotect;

import android.content.Context;
import android.content.Intent;
import android.util.Log;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public class SosDispatcher {
    private static final String TAG = "ProtectHerSos";
    public static final String ACTION_SOS_STATE_UPDATED = "com.protecther.sheprotect.SOS_STATE_UPDATED";

    private static final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static final Object LOCK = new Object();
    private static long lastLevel1At = 0L;
    private static long lastLevel2At = 0L;
    private static volatile boolean dispatchInFlight = false;

    public interface DispatchListener {
        void onSosDispatched(JSONObject activeAlert, String emailStatus, String smsStatus);
    }

    public static void triggerOrEscalateVoiceSos(Context context, int level, String recognizedCommand, DispatchListener listener) {
        final Context appCtx = context.getApplicationContext();
        final int targetLevel = (level == 2) ? 2 : 1;
        final long now = System.currentTimeMillis();

        synchronized (LOCK) {
            if (dispatchInFlight) {
                Log.d(TAG, "SOS dispatch already in flight, ignoring duplicate trigger.");
                return;
            }
            if (targetLevel == 1 && (now - lastLevel1At < 15_000L || now - lastLevel2At < 15_000L)) {
                Log.d(TAG, "Duplicate Level 1 trigger suppressed within 15s cooldown.");
                return;
            }
            if (targetLevel == 2 && now - lastLevel2At < 15_000L) {
                Log.d(TAG, "Duplicate Level 2 trigger suppressed within 15s cooldown.");
                return;
            }
            dispatchInFlight = true;
            if (targetLevel == 2) {
                lastLevel2At = now;
            } else {
                lastLevel1At = now;
            }
        }

        executor.execute(() -> {
            try {
                CommandConfigStore store = new CommandConfigStore(appCtx);
                LocationHelper.LocationSnapshot loc = LocationHelper.getBestLocationSync(appCtx, 2500L);
                String timestamp = new SimpleDateFormat("dd MMM yyyy, hh:mm:ss a", Locale.ENGLISH).format(new Date());

                JSONObject existingActive = store.getActiveSos();
                boolean isEscalation = targetLevel == 2 && existingActive != null && existingActive.optInt("emergency_level", 1) == 1;

                String emailStatus = "Backend Offline (Connect Server URL for Gmail)";
                String smsStatus = "";
                boolean backendSmsSent = false;
                JSONObject alertObj = null;
                String smsBody = SmsDispatcher.formatEmergencySms(store.getUserName(), targetLevel, isEscalation, loc, timestamp);

                String serverUrl = store.getServerUrl();
                String authToken = store.getAuthToken();
                boolean hasBackend = serverUrl != null && !serverUrl.isEmpty() && authToken != null && !authToken.isEmpty();

                if (hasBackend) {
                    try {
                        JSONObject payload = new JSONObject();
                        payload.put("trigger_type", "voice");
                        payload.put("voice_command", recognizedCommand);
                        payload.put("trigger_phrase", recognizedCommand);
                        payload.put("emergency_level", targetLevel);
                        payload.put("description", isEscalation
                            ? "Voice escalation (" + recognizedCommand + ")"
                            : "Hands-free voice emergency (" + recognizedCommand + ")");
                        if (loc.available) {
                            payload.put("latitude", loc.latitude);
                            payload.put("longitude", loc.longitude);
                        }

                        String endpoint = (isEscalation && existingActive.optLong("id", 0) > 0)
                            ? (serverUrl + "/api/sos/" + existingActive.optLong("id") + "/escalate")
                            : (serverUrl + "/api/sos");

                        JSONObject apiRes = postJson(endpoint, authToken, payload);
                        if (apiRes != null && apiRes.has("alert")) {
                            alertObj = apiRes.optJSONObject("alert");
                            JSONObject emailSum = apiRes.optJSONObject("emailSummary");
                            JSONObject smsSum = apiRes.optJSONObject("smsSummary");
                            if (emailSum != null) {
                                int sent = emailSum.optInt("sent", 0);
                                int attempted = emailSum.optInt("attempted", 0);
                                String provider = emailSum.optString("provider", "Gmail");
                                String state = emailSum.optString("state", "");
                                String rawStatus = emailSum.optString("status", "Email Failed");
                                if (sent > 0) {
                                    emailStatus = "Email Sent (" + sent + "/" + attempted + " via " + provider + ")";
                                } else if ("SMTP_CONFIG_ERROR".equals(state)) {
                                    emailStatus = rawStatus.startsWith("SMTP Configuration Error")
                                        ? rawStatus
                                        : ("SMTP Configuration Error: " + rawStatus);
                                } else {
                                    emailStatus = rawStatus.startsWith("Email Failed")
                                        ? rawStatus
                                        : ("Email Failed: " + rawStatus);
                                }
                            }
                            if (smsSum != null && smsSum.optInt("sent", 0) > 0) {
                                backendSmsSent = true;
                                smsStatus = "SMS Sent (" + smsSum.optInt("sent") + "/" + smsSum.optInt("attempted") + " via " + smsSum.optString("provider", "Gateway") + ")";
                            }
                            if (apiRes.has("smsText") && !apiRes.optString("smsText", "").isEmpty()) {
                                smsBody = apiRes.optString("smsText");
                            }
                        }
                    } catch (Exception netErr) {
                        Log.w(TAG, "Backend SOS call failed; preserving offline alert state");
                        emailStatus = "Backend Offline (Unreachable: " + netErr.getMessage() + ")";
                    }
                }

                // Fallback local/offline SOS record if backend was offline or not configured
                if (alertObj == null) {
                    alertObj = isEscalation ? existingActive : new JSONObject();
                    long alertId = isEscalation ? existingActive.optLong("id", -System.currentTimeMillis()) : -System.currentTimeMillis();
                    alertObj.put("id", alertId);
                    alertObj.put("user_id", store.getUserId());
                    alertObj.put("trigger_type", "voice");
                    alertObj.put("trigger_phrase", recognizedCommand);
                    alertObj.put("voice_command", recognizedCommand);
                    alertObj.put("emergency_level", targetLevel);
                    alertObj.put("emergency_type", targetLevel == 2 ? "High-Risk Emergency" : "Normal Emergency");
                    alertObj.put("status", "Active");
                    alertObj.put("created_at", isEscalation ? existingActive.optString("created_at", timestamp) : timestamp);
                    alertObj.put("alert_datetime", timestamp);
                    alertObj.put("syncedToBackend", false);
                    if (loc.available) {
                        alertObj.put("latitude", loc.latitude);
                        alertObj.put("longitude", loc.longitude);
                        alertObj.put("map_link", loc.mapLink);
                    }
                    alertObj.put("description", "Native Voice Guard (" + recognizedCommand + ")");
                } else {
                    alertObj.put("syncedToBackend", true);
                }

                // Native Android SIM SMS fallback/dispatch when backend SMS didn't send
                if (!backendSmsSent) {
                    List<String> phones = store.getContactPhones();
                    JSONObject smsRes = SmsDispatcher.sendEmergencySms(appCtx, phones, smsBody);
                    int queued = smsRes.optInt("smsQueued", 0);
                    if (queued > 0) {
                        smsStatus = "Queued (Awaiting Carrier Confirmation for " + queued + " recipient(s))";
                    } else {
                        smsStatus = smsRes.optString("failReason", "SMS Dispatch Failed");
                    }
                }

                alertObj.put("notification_status", "Email: " + emailStatus + " | SMS: " + smsStatus);
                store.setActiveSosJson(alertObj.toString());
                store.setNotificationStatuses(emailStatus, smsStatus);

                JSONObject syncEvent = new JSONObject();
                syncEvent.put("type", isEscalation ? "escalate" : "sos");
                syncEvent.put("alert", alertObj);
                syncEvent.put("emailStatus", emailStatus);
                syncEvent.put("smsStatus", smsStatus);
                syncEvent.put("smsText", smsBody);
                syncEvent.put("needsBackendRetry", !alertObj.optBoolean("syncedToBackend", false) && hasBackend);
                store.appendPendingSyncEvent(syncEvent);

                Intent stateIntent = new Intent(ACTION_SOS_STATE_UPDATED);
                stateIntent.setPackage(appCtx.getPackageName());
                stateIntent.putExtra("alertJson", alertObj.toString());
                stateIntent.putExtra("emailStatus", emailStatus);
                stateIntent.putExtra("smsStatus", smsStatus);
                appCtx.sendBroadcast(stateIntent);

                if (listener != null) {
                    listener.onSosDispatched(alertObj, emailStatus, smsStatus);
                }
            } catch (Exception e) {
                Log.e(TAG, "Native SOS dispatch failed", e);
            } finally {
                synchronized (LOCK) {
                    dispatchInFlight = false;
                }
            }
        });
    }

    public static void sendTrackingUpdate(Context context, LocationHelper.LocationSnapshot loc) {
        if (loc == null || !loc.available) return;
        final Context appCtx = context.getApplicationContext();
        executor.execute(() -> {
            try {
                CommandConfigStore store = new CommandConfigStore(appCtx);
                JSONObject active = store.getActiveSos();
                if (active == null) return;

                active.put("latitude", loc.latitude);
                active.put("longitude", loc.longitude);
                active.put("map_link", loc.mapLink);
                store.setActiveSosJson(active.toString());

                long alertId = active.optLong("id", 0);
                String serverUrl = store.getServerUrl();
                String authToken = store.getAuthToken();
                if (alertId > 0 && serverUrl != null && !serverUrl.isEmpty() && authToken != null && !authToken.isEmpty()) {
                    JSONObject body = new JSONObject();
                    body.put("latitude", loc.latitude);
                    body.put("longitude", loc.longitude);
                    postJson(serverUrl + "/api/sos/" + alertId + "/location", authToken, body);
                }
            } catch (Exception e) {
                Log.w(TAG, "Background location update failed", e);
            }
        });
    }

    private static JSONObject postJson(String endpoint, String authToken, JSONObject body) throws Exception {
        if (!CommandConfigStore.isAllowedServerUrl(endpoint)) {
            throw new SecurityException("Blocked insecure non-local HTTP endpoint");
        }
        URL url = URI.create(endpoint).toURL();
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(10000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setRequestProperty("Origin", "https://appassets.androidplatform.net");
        if (authToken != null && !authToken.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + authToken);
        }
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        BufferedReader br = new BufferedReader(new InputStreamReader(
            code >= 200 && code < 400 ? conn.getInputStream() : conn.getErrorStream(),
            StandardCharsets.UTF_8
        ));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line);
        br.close();
        if (code < 200 || code >= 300) {
            throw new Exception("HTTP " + code + ": " + sb.toString());
        }
        return new JSONObject(sb.toString());
    }

    public static void handleNativeSmsCallback(Context context, boolean isDelivered, int resultCode) {
        final Context appCtx = context.getApplicationContext();
        CommandConfigStore store = new CommandConfigStore(appCtx);
        String nextSmsStatus = SmsDispatcher.categorizeCallbackResult(isDelivered, resultCode);
        String emailStatus = store.getLastEmailStatus();
        store.setNotificationStatuses(null, nextSmsStatus);

        JSONObject active = store.getActiveSos();
        Intent stateIntent = new Intent(ACTION_SOS_STATE_UPDATED);
        stateIntent.setPackage(appCtx.getPackageName());
        stateIntent.putExtra("alertJson", active != null ? active.toString() : "");
        stateIntent.putExtra("emailStatus", emailStatus != null ? emailStatus : "");
        stateIntent.putExtra("smsStatus", nextSmsStatus);
        appCtx.sendBroadcast(stateIntent);
    }
}
