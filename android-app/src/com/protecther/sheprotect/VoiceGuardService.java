package com.protecther.sheprotect;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;
import java.util.ArrayList;
import java.util.Locale;

/**
 * Consent-based Always Active Voice Guard foreground service.
 * Runs SpeechRecognizer independently of WebView lifecycle, evaluates configurable
 * Level 1 & Level 2 commands natively, triggers SosDispatcher + background GPS
 * tracking during active emergencies, and supports live Command Test Mode.
 */
public class VoiceGuardService extends Service {
    private static final String TAG = "ProtectHerVoiceSvc";
    public static final String ACTION_START = "com.protecther.sheprotect.ACTION_START_VOICE_GUARD";
    public static final String ACTION_STOP = "com.protecther.sheprotect.ACTION_STOP_VOICE_GUARD";
    public static final String ACTION_START_TEST = "com.protecther.sheprotect.ACTION_START_TEST_MODE";
    public static final String ACTION_STOP_TEST = "com.protecther.sheprotect.ACTION_STOP_TEST_MODE";
    public static final String ACTION_RESOLVE_SOS = "com.protecther.sheprotect.ACTION_RESOLVE_SOS";

    public static final String ACTION_SPEECH_RESULT = "com.protecther.sheprotect.SPEECH_RESULT";
    public static final String ACTION_SPEECH_ERROR = "com.protecther.sheprotect.SPEECH_ERROR";
    public static final String ACTION_SERVICE_STATE = "com.protecther.sheprotect.VOICE_GUARD_STATE";

    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_IS_FINAL = "isFinal";
    public static final String EXTRA_ERROR = "error";
    public static final String EXTRA_RUNNING = "running";
    public static final String EXTRA_TEST_MODE = "testMode";

    private static final String CHANNEL_ID = "protecther_voice_guard";
    private static final int NOTIFICATION_ID = 2048;
    private static final long BASE_BACKOFF_MS = 400L;
    private static final long MAX_BACKOFF_MS = 5000L;
    private static final long LEVEL1_DISAMBIGUATION_MS = 1000L;

    public static volatile boolean isRunning = false;
    public static volatile boolean isTestMode = false;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private CommandConfigStore configStore;
    private LocationHelper locationHelper;
    private SpeechRecognizer speechRecognizer;
    private boolean shouldListen = false;
    private long activeSessionToken = 0L;
    private long activeRestartToken = 0L;
    private long currentBackoffMs = BASE_BACKOFF_MS;
    private long lastLevel1HoldUtteranceToken = -1L;
    private String pendingLevel1Command = null;
    private Runnable pendingLevel1Runnable = null;
    private boolean smsReceiverRegistered = false;

    private final BroadcastReceiver nativeSmsCallbackReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            boolean delivered = SmsDispatcher.ACTION_SMS_DELIVERED.equals(intent.getAction());
            if (delivered || SmsDispatcher.ACTION_SMS_SENT.equals(intent.getAction())) {
                SosDispatcher.handleNativeSmsCallback(context, delivered, getResultCode());
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        configStore = new CommandConfigStore(getApplicationContext());
        locationHelper = new LocationHelper();
        createNotificationChannel();
        registerSmsCallbackReceiver();
    }

    @SuppressWarnings("UnspecifiedRegisterReceiverFlag")
    private void registerSmsCallbackReceiver() {
        if (smsReceiverRegistered) return;
        IntentFilter filter = new IntentFilter();
        filter.addAction(SmsDispatcher.ACTION_SMS_SENT);
        filter.addAction(SmsDispatcher.ACTION_SMS_DELIVERED);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(nativeSmsCallbackReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(nativeSmsCallbackReceiver, filter);
        }
        smsReceiverRegistered = true;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;

        if (ACTION_STOP.equals(action)) {
            isTestMode = false;
            shouldListen = false;
            configStore.setVoiceGuardEnabled(false);
            cancelLevel1Hold();
            stopActiveTracking();
            stopListeningLoop();
            isRunning = false;
            broadcastState(false);
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START_TEST.equals(action)) {
            isTestMode = true;
            updateForegroundNotification(true);
            if (!isRunning) {
                startVoiceLoopIfPermitted();
            } else {
                broadcastState(true);
            }
            return START_STICKY;
        }

        if (ACTION_STOP_TEST.equals(action)) {
            isTestMode = false;
            updateForegroundNotification(false);
            if (!configStore.isVoiceGuardEnabled()) {
                shouldListen = false;
                cancelLevel1Hold();
                stopListeningLoop();
                isRunning = false;
                broadcastState(false);
                stopForegroundCompat();
                stopSelf();
                return START_NOT_STICKY;
            }
            broadcastState(isRunning);
            return START_STICKY;
        }

        if (ACTION_RESOLVE_SOS.equals(action)) {
            configStore.setActiveSosJson("");
            stopActiveTracking();
            Intent clearIntent = new Intent(SosDispatcher.ACTION_SOS_STATE_UPDATED);
            clearIntent.setPackage(getPackageName());
            clearIntent.putExtra("alertJson", "");
            clearIntent.putExtra("emailStatus", "");
            clearIntent.putExtra("smsStatus", "");
            sendBroadcast(clearIntent);
            return START_STICKY;
        }

        // ACTION_START or sticky restart
        if (!configStore.isConsentAccepted()) {
            Log.w(TAG, "Refusing VoiceGuardService start without explicit user consent.");
            isRunning = false;
            broadcastState(false);
            stopSelf();
            return START_NOT_STICKY;
        }

        configStore.setVoiceGuardEnabled(true);
        if (!startVoiceLoopIfPermitted()) {
            return START_NOT_STICKY;
        }

        // Resume active SOS background GPS tracking if service restarted while an SOS was open
        if (configStore.getActiveSos() != null) {
            startActiveTracking();
        }
        return START_STICKY;
    }

    private boolean startVoiceLoopIfPermitted() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            isRunning = false;
            broadcastError("RECORD_AUDIO permission missing");
            broadcastState(false);
            stopSelf();
            return false;
        }

        Notification notification = buildNotification(isTestMode);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                if (Build.VERSION.SDK_INT >= 30 && LocationHelper.hasLocationPermission(this)) {
                    fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
                }
                startForeground(NOTIFICATION_ID, notification, fgsType);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable err) {
            Log.e(TAG, "Unable to enter foreground service: " + err.getMessage());
            isRunning = false;
            broadcastError("Unable to start foreground microphone service: " + err.getMessage());
            broadcastState(false);
            stopSelf();
            return false;
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            isRunning = false;
            broadcastError("Speech recognition service unavailable on device");
            broadcastState(false);
            stopForegroundCompat();
            stopSelf();
            return false;
        }

        shouldListen = true;
        isRunning = true;
        currentBackoffMs = BASE_BACKOFF_MS;
        broadcastState(true);
        startRecognizerCycle();
        return true;
    }

    @Override
    public void onDestroy() {
        shouldListen = false;
        isRunning = false;
        isTestMode = false;
        cancelLevel1Hold();
        stopActiveTracking();
        stopListeningLoop();
        if (smsReceiverRegistered) {
            try {
                unregisterReceiver(nativeSmsCallbackReceiver);
            } catch (Exception ignored) {
            }
            smsReceiverRegistered = false;
        }
        broadcastState(false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void updateForegroundNotification(boolean testing) {
        try {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.notify(NOTIFICATION_ID, buildNotification(testing));
            }
        } catch (Throwable ignored) {}
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "ProtectHer Always Active Voice Guard",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps hands-free SOS voice command detection active");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(boolean testing) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
            this, 0, openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, VoiceGuardService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
            this, 1, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String title = testing
            ? "ProtectHer Voice Guard (Test Mode)"
            : "ProtectHer Voice Guard Active";
        String body = testing
            ? "Testing voice commands (SOS creation disabled)"
            : "Listening for \"" + configStore.getLevel1Command() + "\" & \"" + configStore.getLevel2Command() + "\"";

        int iconRes = getApplicationInfo().icon != 0
            ? getApplicationInfo().icon
            : android.R.drawable.ic_btn_speak_now;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Action stopAction = new Notification.Action.Builder(
                null, "Disable", stopPending
            ).build();
            return new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setSmallIcon(iconRes)
                .setOngoing(true)
                .setContentIntent(openPending)
                .addAction(stopAction)
                .build();
        }
        return buildLegacyNotification(title, body, iconRes, openPending, stopPending);
    }

    @SuppressWarnings("deprecation")
    private Notification buildLegacyNotification(
        String title,
        String body,
        int iconRes,
        PendingIntent openPending,
        PendingIntent stopPending
    ) {
        return new Notification.Builder(this)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(iconRes)
            .setOngoing(true)
            .setContentIntent(openPending)
            .addAction(0, "Disable", stopPending)
            .build();
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    private void startRecognizerCycle() {
        mainHandler.post(() -> {
            if (!shouldListen) return;
            final long token = ++activeSessionToken;
            destroyRecognizer();
            try {
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(getApplicationContext());
                speechRecognizer.setRecognitionListener(new GuardRecognitionListener(token));
                Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN");
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-IN");
                recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
                recIntent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false);
                recIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
                speechRecognizer.startListening(recIntent);
            } catch (Throwable err) {
                broadcastError("Speech start error: " + err.getMessage());
                scheduleRestartWithBackoff(token);
            }
        });
    }

    private void scheduleRestartWithBackoff(long sourceToken) {
        if (!shouldListen || sourceToken != activeSessionToken) return;
        final long restartTicket = ++activeRestartToken;
        long delay = currentBackoffMs;
        currentBackoffMs = Math.min(MAX_BACKOFF_MS, currentBackoffMs * 2L);
        mainHandler.postDelayed(() -> {
            if (shouldListen && restartTicket == activeRestartToken) {
                startRecognizerCycle();
            }
        }, delay);
    }

    private void scheduleImmediateRestart(long sourceToken) {
        if (!shouldListen || sourceToken != activeSessionToken) return;
        currentBackoffMs = BASE_BACKOFF_MS;
        final long restartTicket = ++activeRestartToken;
        mainHandler.postDelayed(() -> {
            if (shouldListen && restartTicket == activeRestartToken) {
                startRecognizerCycle();
            }
        }, BASE_BACKOFF_MS);
    }

    private void stopListeningLoop() {
        activeSessionToken++;
        activeRestartToken++;
        mainHandler.removeCallbacksAndMessages(null);
        destroyRecognizer();
    }

    private void destroyRecognizer() {
        if (speechRecognizer != null) {
            try {
                speechRecognizer.stopListening();
                speechRecognizer.cancel();
                speechRecognizer.destroy();
            } catch (Throwable ignored) {}
            speechRecognizer = null;
        }
    }

    private void handleRecognizedCandidates(ArrayList<String> matches, boolean isFinal, long utteranceToken) {
        if (matches == null || matches.isEmpty()) return;

        // Always deliver the top transcript to WebView (used for live feed & Test Mode UI)
        String topTranscript = matches.get(0);
        if (topTranscript != null && !topTranscript.trim().isEmpty()) {
            broadcastSpeech(topTranscript, isFinal);
        }

        // In Test Mode, NEVER trigger a real SOS
        if (isTestMode) {
            cancelLevel1Hold();
            return;
        }

        // Evaluate all n-best hypotheses; Level 2 strictly wins over Level 1
        VoiceCommandClassifier.MatchResult bestMatch = null;
        for (String candidate : matches) {
            VoiceCommandClassifier.MatchResult result = VoiceCommandClassifier.classify(candidate, configStore);
            if (!result.matched) continue;
            if (result.level == 2) {
                bestMatch = result;
                break;
            }
            if (bestMatch == null) {
                bestMatch = result;
            }
        }

        if (bestMatch == null) return;

        if (bestMatch.level == 2) {
            cancelLevel1Hold();
            triggerNativeSos(2, bestMatch.command);
            return;
        }

        // Level 1 match: wait 1000ms so trailing "POLICE" can upgrade cleanly to Level 2
        if (isFinal) {
            // Final utterance already completed without Level 2
            cancelLevel1Hold();
            triggerNativeSos(1, bestMatch.command);
            return;
        }

        if (lastLevel1HoldUtteranceToken == utteranceToken) {
            return;
        }
        lastLevel1HoldUtteranceToken = utteranceToken;
        pendingLevel1Command = bestMatch.command;
        cancelLevel1Hold();
        pendingLevel1Runnable = () -> {
            String cmd = pendingLevel1Command != null ? pendingLevel1Command : configStore.getLevel1Command();
            pendingLevel1Command = null;
            pendingLevel1Runnable = null;
            if (shouldListen && !isTestMode) {
                triggerNativeSos(1, cmd);
            }
        };
        mainHandler.postDelayed(pendingLevel1Runnable, LEVEL1_DISAMBIGUATION_MS);
    }

    private void cancelLevel1Hold() {
        if (pendingLevel1Runnable != null) {
            mainHandler.removeCallbacks(pendingLevel1Runnable);
            pendingLevel1Runnable = null;
        }
        pendingLevel1Command = null;
    }

    private void triggerNativeSos(int level, String recognizedCommand) {
        Log.i(TAG, "Native VoiceGuard triggering SOS Level " + level);
        SosDispatcher.triggerOrEscalateVoiceSos(
            getApplicationContext(),
            level,
            recognizedCommand,
            new SosDispatcher.DispatchListener() {
                @Override
                public void onSosDispatched(org.json.JSONObject activeAlert, String emailStatus, String smsStatus) {
                    startActiveTracking();
                    updateForegroundNotification(isTestMode);
                }
            }
        );
    }

    private void startActiveTracking() {
        mainHandler.post(() -> {
            if (!LocationHelper.hasLocationPermission(this)) return;
            locationHelper.startActiveTracking(getApplicationContext(), snapshot -> {
                if (configStore.getActiveSos() == null) {
                    stopActiveTracking();
                    return;
                }
                SosDispatcher.sendTrackingUpdate(getApplicationContext(), snapshot);
            });
        });
    }

    private void stopActiveTracking() {
        mainHandler.post(() -> {
            if (locationHelper != null) {
                locationHelper.stopActiveTracking();
            }
        });
    }

    private void broadcastSpeech(String text, boolean isFinal) {
        Intent i = new Intent(ACTION_SPEECH_RESULT);
        i.setPackage(getPackageName());
        i.putExtra(EXTRA_TEXT, text);
        i.putExtra(EXTRA_IS_FINAL, isFinal);
        sendBroadcast(i);
    }

    private void broadcastError(String err) {
        Intent i = new Intent(ACTION_SPEECH_ERROR);
        i.setPackage(getPackageName());
        i.putExtra(EXTRA_ERROR, err);
        sendBroadcast(i);
    }

    private void broadcastState(boolean running) {
        Intent i = new Intent(ACTION_SERVICE_STATE);
        i.setPackage(getPackageName());
        i.putExtra(EXTRA_RUNNING, running);
        i.putExtra(EXTRA_TEST_MODE, isTestMode);
        sendBroadcast(i);
    }

    private final class GuardRecognitionListener implements RecognitionListener {
        private final long sessionToken;

        GuardRecognitionListener(long sessionToken) {
            this.sessionToken = sessionToken;
        }

        @Override
        public void onReadyForSpeech(Bundle params) {
            if (sessionToken != activeSessionToken) return;
            currentBackoffMs = BASE_BACKOFF_MS;
        }

        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rmsdB) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}

        @Override
        public void onError(int error) {
            if (sessionToken != activeSessionToken) return;
            if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                shouldListen = false;
                isRunning = false;
                broadcastError("Microphone permission denied (INSUFFICIENT_PERMISSIONS)");
                broadcastState(false);
                stopSelf();
                return;
            }
            if (error != SpeechRecognizer.ERROR_NO_MATCH
                && error != SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                && error != 11) {
                broadcastError("SpeechRecognizer error code " + error);
            }
            scheduleRestartWithBackoff(sessionToken);
        }

        @Override
        public void onResults(Bundle results) {
            if (sessionToken != activeSessionToken) return;
            currentBackoffMs = BASE_BACKOFF_MS;
            if (results != null) {
                ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                handleRecognizedCandidates(matches, true, sessionToken);
            }
            scheduleImmediateRestart(sessionToken);
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            if (sessionToken != activeSessionToken) return;
            if (partialResults != null) {
                ArrayList<String> matches = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                handleRecognizedCandidates(matches, false, sessionToken);
            }
        }

        @Override public void onEvent(int eventType, Bundle params) {}
    }
}
