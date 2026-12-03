package com.protecther.sheprotect;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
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

public class VoiceGuardService extends Service {
    private static final String TAG = "ProtectHerVoiceSvc";
    private static final String CHANNEL_ID = "protecther_voice_guard_channel";
    private static final int NOTIFICATION_ID = 4101;

    public static final String ACTION_START = "com.protecther.sheprotect.ACTION_START_VOICE_GUARD";
    public static final String ACTION_STOP = "com.protecther.sheprotect.ACTION_STOP_VOICE_GUARD";
    public static final String ACTION_SPEECH_RESULT = "com.protecther.sheprotect.SPEECH_RESULT";
    public static final String ACTION_SPEECH_ERROR = "com.protecther.sheprotect.SPEECH_ERROR";
    public static final String ACTION_SERVICE_STATE = "com.protecther.sheprotect.VOICE_GUARD_STATE";

    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_IS_FINAL = "is_final";
    public static final String EXTRA_ERROR = "error";
    public static final String EXTRA_RUNNING = "running";

    public static volatile boolean isRunning = false;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer speechRecognizer;
    private boolean networkNoticeSent = false;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            stopVoiceGuard();
            return START_NOT_STICKY;
        }

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            emitError("microphone_permission_required");
            stopVoiceGuard();
            return START_NOT_STICKY;
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            emitError("speech_recognition_unavailable");
            stopVoiceGuard();
            return START_NOT_STICKY;
        }

        Notification notification = buildPersistentNotification();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to enter foreground microphone service", e);
            emitError("foreground_service_denied");
            stopVoiceGuard();
            return START_NOT_STICKY;
        }

        if (!isRunning) {
            isRunning = true;
            networkNoticeSent = false;
            Log.i(TAG, "VoiceGuardService started in foreground listening mode.");
            emitState(true);
            startRecognizerSession();
        }
        return START_STICKY;
    }

    private void stopVoiceGuard() {
        isRunning = false;
        mainHandler.removeCallbacksAndMessages(null);
        destroyRecognizer();
        emitState(false);
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    private void destroyRecognizer() {
        if (speechRecognizer != null) {
            try {
                speechRecognizer.stopListening();
                speechRecognizer.cancel();
                speechRecognizer.destroy();
            } catch (Exception ignored) {
            }
            speechRecognizer = null;
        }
    }

    private void startRecognizerSession() {
        if (!isRunning)
            return;
        destroyRecognizer();

        try {
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    networkNoticeSent = false;
                }

                @Override
                public void onBeginningOfSpeech() {
                }

                @Override
                public void onRmsChanged(float rmsdB) {
                }

                @Override
                public void onBufferReceived(byte[] buffer) {
                }

                @Override
                public void onEndOfSpeech() {
                }

                @Override
                public void onError(int error) {
                    if (!isRunning)
                        return;
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        emitError("speech_error_9_insufficient_permissions");
                        stopVoiceGuard();
                        return;
                    }
                    if (error == SpeechRecognizer.ERROR_AUDIO) {
                        emitError("speech_error_3_audio_recording_error");
                        mainHandler.postDelayed(() -> startRecognizerSession(), 1500);
                        return;
                    }
                    if (error == SpeechRecognizer.ERROR_NETWORK ||
                            error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ||
                            error == SpeechRecognizer.ERROR_SERVER) {
                        if (!networkNoticeSent) {
                            networkNoticeSent = true;
                            emitError("network_recognition_unavailable");
                        }
                        mainHandler.postDelayed(() -> startRecognizerSession(), 2500);
                        return;
                    }
                    mainHandler.postDelayed(() -> startRecognizerSession(), 400);
                }

                @Override
                public void onResults(Bundle results) {
                    emitMatches(results, true);
                    if (isRunning) {
                        mainHandler.postDelayed(() -> startRecognizerSession(), 250);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    emitMatches(partialResults, false);
                }

                @Override
                public void onEvent(int eventType, Bundle params) {
                }
            });

            Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault());
            recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            recIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            speechRecognizer.startListening(recIntent);
        } catch (Exception e) {
            Log.e(TAG, "SpeechRecognizer start failed", e);
            emitError("speech_recognizer_start_failed");
            if (isRunning) {
                mainHandler.postDelayed(() -> startRecognizerSession(), 1500);
            }
        }
    }

    private void emitMatches(Bundle bundle, boolean isFinal) {
        if (bundle == null)
            return;
        ArrayList<String> matches = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches != null && !matches.isEmpty()) {
            Intent broadcast = new Intent(ACTION_SPEECH_RESULT);
            broadcast.setPackage(getPackageName());
            broadcast.putExtra(EXTRA_TEXT, matches.get(0));
            broadcast.putExtra(EXTRA_IS_FINAL, isFinal);
            sendBroadcast(broadcast);
        }
    }

    private void emitError(String code) {
        Intent broadcast = new Intent(ACTION_SPEECH_ERROR);
        broadcast.setPackage(getPackageName());
        broadcast.putExtra(EXTRA_ERROR, code);
        sendBroadcast(broadcast);
    }

    private void emitState(boolean running) {
        Intent broadcast = new Intent(ACTION_SERVICE_STATE);
        broadcast.setPackage(getPackageName());
        broadcast.putExtra(EXTRA_RUNNING, running);
        sendBroadcast(broadcast);
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        "SHE PROTECT Voice Guard",
                        NotificationManager.IMPORTANCE_LOW);
                channel.setDescription(
                        "Persistent notification while hands-free Voice Guard standby listening is active.");
                nm.createNotificationChannel(channel);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private Notification buildPersistentNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = Build.VERSION.SDK_INT >= 23
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Intent stopIntent = new Intent(this, VoiceGuardService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 1, stopIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        builder
                .setContentTitle("SHE PROTECT — Voice Guard Listening")
                .setContentText("Standby for \"HELP ME\" / \"HELP ME POLICE\" (SOS Inactive)")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .setContentIntent(contentIntent)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disable", stopPending);

        return builder.build();
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        mainHandler.removeCallbacksAndMessages(null);
        destroyRecognizer();
        emitState(false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
