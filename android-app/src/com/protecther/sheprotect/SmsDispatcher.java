package com.protecther.sheprotect;

import android.Manifest;
import android.app.PendingIntent;
import android.app.role.RoleManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.provider.Telephony;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;
import android.util.Log;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;

public class SmsDispatcher {
    private static final String TAG = "ProtectHerSms";
    public static final String ACTION_SMS_SENT = "com.protecther.sheprotect.SMS_SENT";
    public static final String ACTION_SMS_DELIVERED = "com.protecther.sheprotect.SMS_DELIVERED";

    public static String getSimStateLabel(int simState) {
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

    public static String decodeSmsError(int code) {
        switch (code) {
            case SmsManager.RESULT_ERROR_GENERIC_FAILURE:
                return "SMS Dispatch Failed: Carrier rejected or generic SMS failure (check SIM balance/plan)";
            case SmsManager.RESULT_ERROR_RADIO_OFF:
                return "Outgoing SMS Service Unavailable: Mobile radio off / Airplane mode enabled";
            case SmsManager.RESULT_ERROR_NULL_PDU:
                return "SMS Dispatch Failed: Invalid SMS PDU format";
            case SmsManager.RESULT_ERROR_NO_SERVICE:
                return "Outgoing SMS Service Unavailable: No cellular network service";
            case SmsManager.RESULT_ERROR_LIMIT_EXCEEDED:
                return "SMS Dispatch Failed: Android SMS rate limit exceeded";
            case SmsManager.RESULT_ERROR_FDN_CHECK_FAILURE:
                return "SMS Dispatch Failed: SIM Fixed Dialing Number (FDN) restriction";
            case SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED:
            case SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED:
                return "SMS Dispatch Failed: Short code SMS blocked by carrier";
            case 10:
                return "SMS Dispatch Failed: Rejected by cellular network (code 10)";
            case 19:
                return "Outgoing SMS Service Unavailable: Invalid SIM SMSC address (code 19)";
            case 20:
                return "Outgoing SMS Service Unavailable: SMS not allowed on current SIM/plan (code 20)";
            case 29:
                return "Outgoing SMS Service Unavailable: Blocked during emergency call state (code 29)";
            case 32:
                return "Outgoing SMS Service Unavailable: No active SIM / default SMS app or subscription configured (code 32)";
            default:
                return "SMS Dispatch Failed: Carrier error (code " + code + ")";
        }
    }

    public static String categorizeCallbackResult(boolean isDeliveryStage, int resultCode) {
        if (resultCode == android.app.Activity.RESULT_OK) {
            return isDeliveryStage ? "SMS Sent (Delivery Confirmed)" : "SMS Sent (Confirmed by Carrier)";
        }
        return decodeSmsError(resultCode);
    }

    public static String normalizePhone(String raw) {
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
        if ("112".equals(digitsOnly) || "100".equals(digitsOnly) || "1091".equals(digitsOnly) ||
            "181".equals(digitsOnly) || "1930".equals(digitsOnly)) {
            return "";
        }
        return clean;
    }

    public static String formatEmergencySms(String userName, int level, boolean isEscalation, LocationHelper.LocationSnapshot loc, String timestamp) {
        String locLink = (loc != null && loc.available) ? loc.mapLink : "Location unavailable";
        String coords = (loc != null && loc.available) ? (loc.latitude + ", " + loc.longitude) : "Location unavailable";
        return "SHE PROTECT EMERGENCY ALERT\n"
            + "Emergency Level: LEVEL " + (level == 2 ? 2 : 1) + (isEscalation ? " (ESCALATION)" : "") + "\n"
            + "User: " + (userName != null ? userName : "SHE PROTECT User") + "\n"
            + "Location: " + locLink + "\n"
            + "GPS: " + coords + "\n"
            + "Time: " + timestamp + "\n"
            + "Please contact the user and provide assistance.";
    }

    private static int resolveActiveSimState(TelephonyManager tm) {
        if (tm == null) return TelephonyManager.SIM_STATE_UNKNOWN;
        int primary = tm.getSimState();
        if (primary == TelephonyManager.SIM_STATE_READY) return primary;
        if (Build.VERSION.SDK_INT >= 26) {
            for (int slot = 0; slot < 2; slot++) {
                try {
                    int slotState = tm.getSimState(slot);
                    if (slotState == TelephonyManager.SIM_STATE_READY) {
                        return slotState;
                    }
                } catch (Throwable ignored) {
                }
            }
        }
        return primary;
    }

    private static boolean hasSmsAppOrRole(Context context) {
        try {
            String legacyPkg = Telephony.Sms.getDefaultSmsPackage(context);
            if (legacyPkg != null && !legacyPkg.trim().isEmpty()) return true;
        } catch (Throwable ignored) {
        }
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                RoleManager rm = context.getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_SMS)) {
                    return true;
                }
            } catch (Throwable ignored) {
            }
        }
        try {
            Intent smsIntent = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:12345"));
            return smsIntent.resolveActivity(context.getPackageManager()) != null;
        } catch (Throwable ignored) {
            return true;
        }
    }

    public static JSONObject getDiagnostics(Context context) {
        JSONObject obj = new JSONObject();
        try {
            boolean hasPerm = context.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
            boolean hasTelephony = context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY);
            boolean airplaneMode = Settings.Global.getInt(context.getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) != 0;
            TelephonyManager tm = (TelephonyManager) context.getSystemService(Context.TELEPHONY_SERVICE);
            int simState = resolveActiveSimState(tm);
            boolean simReady = simState == TelephonyManager.SIM_STATE_READY;
            int subId = Build.VERSION.SDK_INT >= 24 ? SubscriptionManager.getDefaultSmsSubscriptionId() : -1;
            String defaultSmsApp = null;
            try {
                defaultSmsApp = Telephony.Sms.getDefaultSmsPackage(context);
            } catch (Throwable ignored) {
            }
            boolean hasSmsHandler = hasSmsAppOrRole(context);
            String operator = tm != null && tm.getNetworkOperatorName() != null ? tm.getNetworkOperatorName() : "";

            String smsCategory = "READY";
            String statusText = "Ready (Android Device SIM)";
            if (!hasPerm) {
                smsCategory = "PERMISSION_DENIED";
                statusText = "SMS Dispatch Failed: SEND_SMS permission required";
            } else if (!hasTelephony) {
                smsCategory = "OUTGOING_SMS_UNAVAILABLE";
                statusText = "Outgoing SMS Service Unavailable (No cellular telephony hardware)";
            } else if (airplaneMode) {
                smsCategory = "OUTGOING_SMS_UNAVAILABLE";
                statusText = "Outgoing SMS Service Unavailable (Airplane mode enabled)";
            } else if (!simReady) {
                smsCategory = "SIM_NOT_READY";
                statusText = "SIM Not Ready (" + getSimStateLabel(simState) + ")";
            } else if (!hasSmsHandler) {
                smsCategory = "OUTGOING_SMS_UNAVAILABLE";
                statusText = "Outgoing SMS Service Unavailable (No default SMS app available)";
            } else if (!operator.trim().isEmpty()) {
                statusText = "Ready (Android SIM — " + operator + ")";
            }

            obj.put("hasSmsPermission", hasPerm);
            obj.put("hasTelephony", hasTelephony);
            obj.put("airplaneMode", airplaneMode);
            obj.put("simReady", simReady);
            obj.put("simState", getSimStateLabel(simState));
            obj.put("defaultSmsSubId", subId);
            obj.put("defaultSmsApp", defaultSmsApp != null ? defaultSmsApp : (hasSmsHandler ? "SMS Role Active" : ""));
            obj.put("operatorName", operator);
            obj.put("smsCategory", smsCategory);
            obj.put("statusText", statusText);
        } catch (Exception ignored) {
        }
        return obj;
    }

    public static JSONObject sendEmergencySms(Context context, List<String> rawPhones, String body) {
        JSONObject result = new JSONObject();
        int smsQueued = 0;
        try {
            boolean hasPerm = context.checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
            boolean hasTelephony = context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY);
            boolean airplaneMode = Settings.Global.getInt(context.getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) != 0;
            TelephonyManager tm = (TelephonyManager) context.getSystemService(Context.TELEPHONY_SERVICE);
            int simState = resolveActiveSimState(tm);
            boolean simReady = simState == TelephonyManager.SIM_STATE_READY;
            int subId = Build.VERSION.SDK_INT >= 24 ? SubscriptionManager.getDefaultSmsSubscriptionId() : -1;

            result.put("smsPermissionGranted", hasPerm);
            result.put("hasTelephony", hasTelephony);
            result.put("airplaneMode", airplaneMode);
            result.put("simReady", simReady);
            result.put("simState", getSimStateLabel(simState));
            result.put("defaultSmsSubId", subId);

            if (!hasPerm) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "PERMISSION_DENIED");
                result.put("failReason", "SMS Dispatch Failed: Android SEND_SMS permission not granted");
                return result;
            }
            if (!hasTelephony) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "OUTGOING_SMS_UNAVAILABLE");
                result.put("failReason", "Outgoing SMS Service Unavailable (Device lacks cellular SMS capability)");
                return result;
            }
            if (airplaneMode) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "OUTGOING_SMS_UNAVAILABLE");
                result.put("failReason", "Outgoing SMS Service Unavailable (Airplane mode enabled)");
                return result;
            }
            if (!simReady) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "SIM_NOT_READY");
                result.put("failReason", "SIM Not Ready (" + getSimStateLabel(simState) + ")");
                return result;
            }

            Set<String> uniquePhones = new LinkedHashSet<>();
            if (rawPhones != null) {
                for (String raw : rawPhones) {
                    String norm = normalizePhone(raw);
                    if (!norm.isEmpty()) uniquePhones.add(norm);
                }
            }
            if (uniquePhones.isEmpty()) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "NO_CONTACTS");
                result.put("failReason", "SMS Dispatch Failed: No valid emergency contact phone numbers");
                return result;
            }
            if (body == null || body.trim().isEmpty()) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "SMS_DISPATCH_FAILED");
                result.put("failReason", "SMS Dispatch Failed: Empty SMS message");
                return result;
            }

            SmsManager smsManager = resolveSmsManager(context, subId);

            if (smsManager == null) {
                result.put("smsQueued", 0);
                result.put("smsCategory", "OUTGOING_SMS_UNAVAILABLE");
                result.put("failReason", "Outgoing SMS Service Unavailable (Android SmsManager unavailable)");
                return result;
            }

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
                    sentIntent.setPackage(context.getPackageName());
                    sentIntent.putExtra("phone", phone);
                    sentIntent.putExtra("partIndex", p);
                    sentIntent.putExtra("totalParts", parts.size());
                    sentIntents.add(PendingIntent.getBroadcast(context, requestCounter++, sentIntent, piFlags));

                    Intent delivIntent = new Intent(ACTION_SMS_DELIVERED);
                    delivIntent.setPackage(context.getPackageName());
                    delivIntent.putExtra("phone", phone);
                    delivIntent.putExtra("partIndex", p);
                    delivIntent.putExtra("totalParts", parts.size());
                    deliveryIntents.add(PendingIntent.getBroadcast(context, requestCounter++, delivIntent, piFlags));
                }
                smsManager.sendMultipartTextMessage(phone, null, parts, sentIntents, deliveryIntents);
                smsQueued++;
            }
            result.put("smsQueued", smsQueued);
            result.put("smsCategory", smsQueued > 0 ? "QUEUED" : "SMS_DISPATCH_FAILED");
        } catch (Exception e) {
            Log.e(TAG, "Native SMS dispatch error", e);
            try {
                result.put("smsQueued", smsQueued);
                result.put("smsCategory", "SMS_DISPATCH_FAILED");
                result.put("failReason", "SMS Dispatch Failed: " + (e.getMessage() != null ? e.getMessage() : "Android SMS dispatch exception"));
            } catch (Exception ignored) {
            }
        }
        return result;
    }

    @SuppressWarnings("deprecation")
    private static SmsManager resolveSmsManager(Context context, int subId) {
        if (Build.VERSION.SDK_INT >= 31) {
            SmsManager base = context.getSystemService(SmsManager.class);
            return (base != null && subId != SubscriptionManager.INVALID_SUBSCRIPTION_ID)
                ? base.createForSubscriptionId(subId)
                : base;
        }
        if (subId != SubscriptionManager.INVALID_SUBSCRIPTION_ID) {
            return SmsManager.getSmsManagerForSubscriptionId(subId);
        }
        return SmsManager.getDefault();
    }
}
