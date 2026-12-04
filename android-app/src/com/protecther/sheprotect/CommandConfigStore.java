package com.protecther.sheprotect;

import android.content.Context;
import android.content.SharedPreferences;
import java.net.InetAddress;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Thread-safe persistent store for VoiceGuard configuration and session context.
 * Sensitive secrets (Bearer token, contact phones, active SOS state, offline sync queue,
 * user name, and server URL) are stored encrypted with Android Keystore AES-256-GCM.
 */
public class CommandConfigStore {
    private static final String PREFS_NAME = "protecther_native_config";

    public static final String DEFAULT_LEVEL1 = "HELP ME";
    public static final String DEFAULT_LEVEL2 = "HELP ME POLICE";

    private static final String KEY_LEVEL1 = "level1_command";
    private static final String KEY_LEVEL2 = "level2_command";
    private static final String KEY_CUSTOM_KEYWORDS = "custom_keywords";
    private static final String KEY_VOICE_GUARD_ENABLED = "voice_guard_enabled";
    private static final String KEY_CONSENT_ACCEPTED = "voice_guard_consent_accepted";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String KEY_AUTH_TOKEN = "auth_token";
    private static final String KEY_USER_ID = "user_id";
    private static final String KEY_USER_NAME = "user_name";
    private static final String KEY_CONTACTS_JSON = "contacts_json";
    private static final String KEY_ACTIVE_SOS_JSON = "active_sos_json";
    private static final String KEY_PENDING_EVENTS_JSON = "pending_events_json";
    private static final String KEY_LAST_EMAIL_STATUS = "last_email_status";
    private static final String KEY_LAST_SMS_STATUS = "last_sms_status";

    private final SharedPreferences prefs;

    public CommandConfigStore(Context context) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private void putEncrypted(SharedPreferences.Editor ed, String key, String plaintext) {
        if (plaintext == null || plaintext.isEmpty()) {
            ed.remove(key);
            return;
        }
        String cipher = SecureKeystoreVault.encrypt(plaintext);
        if (!cipher.isEmpty()) {
            ed.putString(key, cipher);
        }
    }

    private String getDecrypted(String key, String fallback) {
        String raw = prefs.getString(key, "");
        if (raw == null || raw.isEmpty()) return fallback;
        if (SecureKeystoreVault.isEncryptedPayload(raw)) {
            String plain = SecureKeystoreVault.decrypt(raw);
            return plain.isEmpty() ? fallback : plain;
        }
        // Migrate legacy plaintext value cleanly to Android Keystore-encrypted format
        String encrypted = SecureKeystoreVault.encrypt(raw);
        if (!encrypted.isEmpty()) {
            prefs.edit().putString(key, encrypted).apply();
        }
        return raw;
    }

    /**
     * Allows HTTPS anywhere, and allows HTTP strictly for loopback (127.0.0.1/localhost/::1)
     * or RFC1918 local network addresses used during USB/LAN testing.
     * Blocks sending Bearer tokens over plain HTTP to public internet hosts.
     */
    public static boolean isAllowedServerUrl(String urlStr) {
        if (urlStr == null) return false;
        String clean = urlStr.trim();
        if (clean.isEmpty()) return false;
        try {
            URI uri = URI.create(clean);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
            String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
            if (host.isEmpty()) return false;
            if ("https".equals(scheme)) return true;
            if (!"http".equals(scheme)) return false;
            if ("127.0.0.1".equals(host) || "localhost".equals(host) || "::1".equals(host) || "10.0.2.2".equals(host)) {
                return true;
            }
            if (host.startsWith("192.168.") || host.startsWith("10.")) {
                return true;
            }
            if (host.startsWith("172.")) {
                String[] parts = host.split("\\.");
                if (parts.length >= 2) {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                }
            }
            try {
                InetAddress addr = InetAddress.getByName(host);
                return addr.isLoopbackAddress() || addr.isSiteLocalAddress();
            } catch (Exception ignored) {
                return false;
            }
        } catch (Exception e) {
            return false;
        }
    }

    public synchronized String getLevel1Command() {
        String val = prefs.getString(KEY_LEVEL1, DEFAULT_LEVEL1);
        return (val != null && !val.trim().isEmpty()) ? val.trim() : DEFAULT_LEVEL1;
    }

    public synchronized String getLevel2Command() {
        String val = prefs.getString(KEY_LEVEL2, DEFAULT_LEVEL2);
        return (val != null && !val.trim().isEmpty()) ? val.trim() : DEFAULT_LEVEL2;
    }

    public synchronized String getCustomKeywords() {
        return prefs.getString(KEY_CUSTOM_KEYWORDS, "");
    }

    public synchronized void saveCommands(String level1, String level2, String customKeywords) {
        String safeL1 = (level1 != null && !level1.trim().isEmpty()) ? level1.trim().toUpperCase() : DEFAULT_LEVEL1;
        String safeL2 = (level2 != null && !level2.trim().isEmpty()) ? level2.trim().toUpperCase() : DEFAULT_LEVEL2;
        prefs.edit()
            .putString(KEY_LEVEL1, safeL1)
            .putString(KEY_LEVEL2, safeL2)
            .putString(KEY_CUSTOM_KEYWORDS, customKeywords != null ? customKeywords.trim() : "")
            .apply();
    }

    public synchronized String getCommandConfigJson() {
        try {
            JSONObject obj = new JSONObject();
            obj.put("level1Command", getLevel1Command());
            obj.put("level2Command", getLevel2Command());
            obj.put("customKeywords", getCustomKeywords());
            obj.put("voiceGuardEnabled", isVoiceGuardEnabled());
            obj.put("consentAccepted", isConsentAccepted());
            return obj.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    public synchronized void setVoiceGuardEnabled(boolean enabled) {
        prefs.edit().putBoolean(KEY_VOICE_GUARD_ENABLED, enabled).apply();
    }

    public synchronized boolean isVoiceGuardEnabled() {
        return prefs.getBoolean(KEY_VOICE_GUARD_ENABLED, false);
    }

    public synchronized void setConsentAccepted(boolean accepted) {
        prefs.edit().putBoolean(KEY_CONSENT_ACCEPTED, accepted).apply();
    }

    public synchronized boolean isConsentAccepted() {
        return prefs.getBoolean(KEY_CONSENT_ACCEPTED, false);
    }

    public synchronized void saveSessionContext(String serverUrl, String authToken, int userId, String userName, String contactsJson) {
        SharedPreferences.Editor ed = prefs.edit();
        if (serverUrl != null) {
            String trimmedUrl = serverUrl.trim().replaceAll("/+$", "");
            if (trimmedUrl.isEmpty() || isAllowedServerUrl(trimmedUrl)) {
                putEncrypted(ed, KEY_SERVER_URL, trimmedUrl);
            }
        }
        if (authToken != null) putEncrypted(ed, KEY_AUTH_TOKEN, authToken.trim());
        if (userId > 0) ed.putInt(KEY_USER_ID, userId);
        if (userName != null && !userName.trim().isEmpty()) putEncrypted(ed, KEY_USER_NAME, userName.trim());
        if (contactsJson != null && !contactsJson.trim().isEmpty()) putEncrypted(ed, KEY_CONTACTS_JSON, contactsJson);
        ed.apply();
    }

    public synchronized void clearSessionContext() {
        prefs.edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_USER_ID)
            .remove(KEY_USER_NAME)
            .remove(KEY_CONTACTS_JSON)
            .remove(KEY_ACTIVE_SOS_JSON)
            .remove(KEY_PENDING_EVENTS_JSON)
            .apply();
    }

    public synchronized String getServerUrl() {
        String url = getDecrypted(KEY_SERVER_URL, "");
        return isAllowedServerUrl(url) ? url : "";
    }

    public synchronized String getAuthToken() {
        return getDecrypted(KEY_AUTH_TOKEN, "");
    }

    public synchronized int getUserId() {
        return prefs.getInt(KEY_USER_ID, 0);
    }

    public synchronized String getUserName() {
        String name = getDecrypted(KEY_USER_NAME, "SHE PROTECT User");
        return (name != null && !name.trim().isEmpty()) ? name : "SHE PROTECT User";
    }

    public synchronized List<String> getContactPhones() {
        List<String> phones = new ArrayList<>();
        try {
            String raw = getDecrypted(KEY_CONTACTS_JSON, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject c = arr.optJSONObject(i);
                if (c != null) {
                    String p = c.optString("phone", "").trim();
                    if (!p.isEmpty()) phones.add(p);
                }
            }
        } catch (Exception ignored) {
        }
        return phones;
    }

    public synchronized void setActiveSosJson(String json) {
        SharedPreferences.Editor ed = prefs.edit();
        if (json == null || json.trim().isEmpty()) {
            ed.remove(KEY_ACTIVE_SOS_JSON);
        } else {
            putEncrypted(ed, KEY_ACTIVE_SOS_JSON, json);
        }
        ed.apply();
    }

    public synchronized JSONObject getActiveSos() {
        String raw = getDecrypted(KEY_ACTIVE_SOS_JSON, "");
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            JSONObject obj = new JSONObject(raw);
            if ("Active".equalsIgnoreCase(obj.optString("status", ""))) {
                return obj;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    public synchronized void setNotificationStatuses(String emailStatus, String smsStatus) {
        SharedPreferences.Editor ed = prefs.edit();
        if (emailStatus != null) ed.putString(KEY_LAST_EMAIL_STATUS, emailStatus);
        if (smsStatus != null) ed.putString(KEY_LAST_SMS_STATUS, smsStatus);
        ed.apply();
    }

    public synchronized String getLastEmailStatus() {
        return prefs.getString(KEY_LAST_EMAIL_STATUS, "");
    }

    public synchronized String getLastSmsStatus() {
        return prefs.getString(KEY_LAST_SMS_STATUS, "");
    }

    public synchronized void appendPendingSyncEvent(JSONObject eventObj) {
        try {
            String raw = getDecrypted(KEY_PENDING_EVENTS_JSON, "[]");
            JSONArray arr = new JSONArray(raw);
            arr.put(eventObj);
            // Keep bounded to last 25 events
            if (arr.length() > 25) {
                JSONArray trimmed = new JSONArray();
                for (int i = arr.length() - 25; i < arr.length(); i++) {
                    trimmed.put(arr.get(i));
                }
                arr = trimmed;
            }
            SharedPreferences.Editor ed = prefs.edit();
            putEncrypted(ed, KEY_PENDING_EVENTS_JSON, arr.toString());
            ed.apply();
        } catch (Exception ignored) {
        }
    }

    public synchronized String getPendingSyncJson() {
        try {
            JSONObject state = new JSONObject();
            JSONObject active = getActiveSos();
            state.put("activeSos", active != null ? active : JSONObject.NULL);
            state.put("events", new JSONArray(getDecrypted(KEY_PENDING_EVENTS_JSON, "[]")));
            state.put("emailStatus", getLastEmailStatus());
            state.put("smsStatus", getLastSmsStatus());
            return state.toString();
        } catch (Exception e) {
            return "{\"events\":[]}";
        }
    }

    public synchronized void clearPendingSyncEvents() {
        prefs.edit().remove(KEY_PENDING_EVENTS_JSON).apply();
    }
}
