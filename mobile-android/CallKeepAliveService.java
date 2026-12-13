package com.kerivada.makkale;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class CallKeepAliveService extends Service {
    public static final String CHANNEL_ID = "kerivada_voice_channel_v2";
    public static final int NOTIFICATION_ID = 101;
    public static final String ACTION_START = "com.kerivada.makkale.ACTION_START_CALL_SERVICE";
    public static final String ACTION_STOP = "com.kerivada.makkale.ACTION_STOP_CALL_SERVICE";
    public static final String ACTION_TOGGLE_MIC = "com.kerivada.makkale.ACTION_TOGGLE_MIC";
    public static final String ACTION_DISCONNECT = "com.kerivada.makkale.ACTION_DISCONNECT";
    public static final String BROADCAST_CALL_ACTION = "com.kerivada.makkale.CALL_ACTION";

    public static final String EXTRA_ROOM_NAME = "room_name";
    public static final String EXTRA_MIC_ON = "mic_on";
    public static final String EXTRA_DEAFENED = "deafened";
    public static final String EXTRA_ACTION = "call_action";

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;

    private String currentRoomName = "Watch Party";
    private boolean currentMicOn = false;
    private boolean currentDeafened = false;

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (ACTION_STOP.equals(action)) {
            stopServiceCleanly();
            return START_NOT_STICKY;
        }

        if (ACTION_TOGGLE_MIC.equals(action)) {
            Intent br = new Intent(BROADCAST_CALL_ACTION);
            br.setPackage(getPackageName());
            br.putExtra(EXTRA_ACTION, "toggle-mic");
            sendBroadcast(br);
            return START_STICKY;
        }

        if (ACTION_DISCONNECT.equals(action)) {
            Intent br = new Intent(BROADCAST_CALL_ACTION);
            br.setPackage(getPackageName());
            br.putExtra(EXTRA_ACTION, "disconnect");
            sendBroadcast(br);
            stopServiceCleanly();
            return START_NOT_STICKY;
        }

        if (intent != null) {
            if (intent.hasExtra(EXTRA_ROOM_NAME)) {
                String rn = intent.getStringExtra(EXTRA_ROOM_NAME);
                if (rn != null && !rn.trim().isEmpty()) {
                    currentRoomName = rn.trim();
                }
            }
            if (intent.hasExtra(EXTRA_MIC_ON)) {
                currentMicOn = intent.getBooleanExtra(EXTRA_MIC_ON, false);
            }
            if (intent.hasExtra(EXTRA_DEAFENED)) {
                currentDeafened = intent.getBooleanExtra(EXTRA_DEAFENED, false);
            }
        }

        acquireLocks();
        acquireAudioFocus();
        Notification notification = buildNotification();

        if (Build.VERSION.SDK_INT >= 34) {
            boolean hasMicPerm = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED;

            int fgType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            if (hasMicPerm) {
                fgType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            startForeground(NOTIFICATION_ID, notification, fgType);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        return START_STICKY;
    }

    private void stopServiceCleanly() {
        releaseAudioFocus();
        releaseLocks();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        releaseAudioFocus();
        releaseLocks();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireAudioFocus() {
        if (audioManager == null) return;
        try {
            audioManager.setMode(AudioManager.MODE_NORMAL);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setWillPauseWhenDucked(false)
                        .build();
                }
                audioManager.requestAudioFocus(focusRequest);
            } else {
                audioManager.requestAudioFocus(
                    null,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                );
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
            } else {
                audioManager.abandonAudioFocus(null);
            }
            audioManager.setMode(AudioManager.MODE_NORMAL);
        } catch (Exception ignored) {
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Voice Connected Call Bar",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Discord-style persistent call controls while minimized or screen off");
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Intent muteIntent = new Intent(this, CallKeepAliveService.class);
        muteIntent.setAction(ACTION_TOGGLE_MIC);
        PendingIntent mutePending = PendingIntent.getService(this, 1, muteIntent, piFlags);

        Intent disconnectIntent = new Intent(this, CallKeepAliveService.class);
        disconnectIntent.setAction(ACTION_DISCONNECT);
        PendingIntent disconnectPending = PendingIntent.getService(this, 2, disconnectIntent, piFlags);

        String statusText = currentDeafened
            ? "Deafened • Tap to return to call"
            : currentMicOn
                ? "Mic ON • Speaker Active"
                : "Mic Muted • Speaker Active";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Voice Connected • " + currentRoomName)
            .setContentText(statusText)
            .setSubText("kerivada makkale")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(contentIntent)
            .addAction(0, currentMicOn ? "Mute" : "Unmute", mutePending)
            .addAction(0, "Disconnect", disconnectPending);

        try {
            Bitmap large = BitmapFactory.decodeResource(getResources(), getApplicationInfo().icon);
            if (large != null) {
                builder.setLargeIcon(large);
            }
        } catch (Exception ignored) {
        }

        return builder.build();
    }

    private void acquireLocks() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KerivadaMakkale::VoiceWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire();
            }

            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    wifiLock = wm.createWifiLock(mode, "KerivadaMakkale::VoiceWifiLock");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) {
                wifiLock.acquire();
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Exception ignored) {
        }
    }
}
