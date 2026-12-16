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
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.util.List;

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
    public static final String EXTRA_FOREGROUND_START = "foreground_start";
    public static final String EXTRA_ACTION = "call_action";

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean audioFocusAcquired = false;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable routingCheckRunnable = this::syncAudioRouting;

    private MediaSession callMediaSession;
    private volatile boolean keepAliveRunning = false;
    private Thread audioKeepAliveThread;
    private volatile AudioTrack silentAudioTrack;

    private boolean foregroundStarted = false;
    private boolean micForegroundBound = false;

    private String currentRoomName = "Watch Party";
    private boolean currentMicOn = false;
    private boolean currentDeafened = false;

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            syncAudioRouting();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        createNotificationChannel();
        initMediaSession();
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

        boolean fromForegroundActivity = false;
        boolean prevMicOn = currentMicOn;

        if (intent != null) {
            fromForegroundActivity = intent.getBooleanExtra(EXTRA_FOREGROUND_START, false);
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
        acquireAudioFocusOnce();
        startSilentAudioKeepAlive();
        updateMediaSessionState();

        Notification notification = buildNotification();
        boolean hasMicPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED;

        boolean needsForegroundCall = !foregroundStarted || (fromForegroundActivity && hasMicPerm && !micForegroundBound);
        if (needsForegroundCall) {
            ensureForeground(notification, hasMicPerm);
        } else {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                try {
                    manager.notify(NOTIFICATION_ID, notification);
                } catch (Exception ignored) {
                }
            }
        }

        // Chromium's AudioManagerAndroid settles MODE_IN_COMMUNICATION 200-900ms after getUserMedia;
        // re-sync loudspeaker/headset routing so voice never gets stuck in the earpiece.
        syncAudioRouting();
        mainHandler.removeCallbacks(routingCheckRunnable);
        if (currentMicOn || prevMicOn != currentMicOn || !foregroundStarted) {
            mainHandler.postDelayed(routingCheckRunnable, 350);
            mainHandler.postDelayed(routingCheckRunnable, 1100);
        }

        return START_STICKY;
    }

    private void ensureForeground(Notification notification, boolean hasMicPerm) {
        if (Build.VERSION.SDK_INT >= 34) {
            int mediaOnly = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            int preferredType = hasMicPerm
                ? (mediaOnly | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                : mediaOnly;
            try {
                startForeground(NOTIFICATION_ID, notification, preferredType);
                foregroundStarted = true;
                micForegroundBound = hasMicPerm;
                return;
            } catch (Exception ignored) {
                // Starting MICROPHONE FGS from background can throw on Android 14+; fall back safely to MEDIA_PLAYBACK
            }
            try {
                startForeground(NOTIFICATION_ID, notification, mediaOnly);
                foregroundStarted = true;
            } catch (Exception ignored) {
            }
        } else {
            try {
                startForeground(NOTIFICATION_ID, notification);
                foregroundStarted = true;
                micForegroundBound = hasMicPerm;
            } catch (Exception ignored) {
            }
        }
    }

    private void stopServiceCleanly() {
        mainHandler.removeCallbacks(routingCheckRunnable);
        foregroundStarted = false;
        micForegroundBound = false;
        stopSilentAudioKeepAlive();
        releaseMediaSession();
        restoreNormalAudioRouting();
        releaseAudioFocus();
        releaseLocks();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(routingCheckRunnable);
        foregroundStarted = false;
        micForegroundBound = false;
        stopSilentAudioKeepAlive();
        releaseMediaSession();
        restoreNormalAudioRouting();
        releaseAudioFocus();
        releaseLocks();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireAudioFocusOnce() {
        if (audioManager == null || audioFocusAcquired) return;
        try {
            int result;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setWillPauseWhenDucked(false)
                        .setOnAudioFocusChangeListener(focusChangeListener)
                        .build();
                }
                result = audioManager.requestAudioFocus(focusRequest);
            } else {
                result = audioManager.requestAudioFocus(
                    focusChangeListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                );
            }
            audioFocusAcquired = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        } catch (Exception ignored) {
        }
    }

    private void releaseAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
            } else {
                audioManager.abandonAudioFocus(focusChangeListener);
            }
        } catch (Exception ignored) {
        }
        audioFocusAcquired = false;
    }

    private boolean isExternalHeadsetConnected() {
        if (audioManager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
        try {
            AudioDeviceInfo[] outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            for (AudioDeviceInfo dev : outputs) {
                int type = dev.getType();
                if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || type == AudioDeviceInfo.TYPE_USB_DEVICE
                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                    return true;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                    return true;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && type == AudioDeviceInfo.TYPE_HEARING_AID) {
                    return true;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private void syncAudioRouting() {
        if (audioManager == null) return;
        try {
            int mode = audioManager.getMode();
            // Do NOT force MODE_NORMAL while WebRTC mic capture holds MODE_IN_COMMUNICATION;
            // instead route output to the main loudspeaker unless a wired/Bluetooth headset is connected.
            if (mode == AudioManager.MODE_IN_COMMUNICATION || mode == AudioManager.MODE_IN_CALL) {
                if (isExternalHeadsetConnected()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        audioManager.clearCommunicationDevice();
                    }
                    audioManager.setSpeakerphoneOn(false);
                } else {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        List<AudioDeviceInfo> devices = audioManager.getAvailableCommunicationDevices();
                        for (AudioDeviceInfo dev : devices) {
                            if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                                audioManager.setCommunicationDevice(dev);
                                break;
                            }
                        }
                    }
                    if (!audioManager.isSpeakerphoneOn()) {
                        audioManager.setSpeakerphoneOn(true);
                    }
                }
            } else if (!currentMicOn) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    audioManager.clearCommunicationDevice();
                }
                if (audioManager.isSpeakerphoneOn()) {
                    audioManager.setSpeakerphoneOn(false);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void restoreNormalAudioRouting() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice();
            }
            audioManager.setSpeakerphoneOn(false);
            audioManager.setMode(AudioManager.MODE_NORMAL);
        } catch (Exception ignored) {
        }
    }

    private void initMediaSession() {
        try {
            callMediaSession = new MediaSession(this, "KerivadaMakkaleVoice");
            callMediaSession.setCallback(new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    broadcastMediaAction("toggle-mic");
                }

                @Override
                public void onPause() {
                    broadcastMediaAction("toggle-mic");
                }

                @Override
                public void onStop() {
                    broadcastMediaAction("disconnect");
                    stopServiceCleanly();
                }
            });
            callMediaSession.setActive(true);
            updateMediaSessionState();
        } catch (Exception ignored) {
        }
    }

    private void broadcastMediaAction(String action) {
        try {
            Intent br = new Intent(BROADCAST_CALL_ACTION);
            br.setPackage(getPackageName());
            br.putExtra(EXTRA_ACTION, action);
            sendBroadcast(br);
        } catch (Exception ignored) {
        }
    }

    private void updateMediaSessionState() {
        if (callMediaSession == null) return;
        try {
            String statusText = currentDeafened
                ? "Deafened"
                : currentMicOn
                    ? "Mic ON • Speaker Active"
                    : "Mic Muted • Speaker Active";

            MediaMetadata meta = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, "Voice Connected • " + currentRoomName)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, statusText)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "kerivada makkale")
                .build();
            callMediaSession.setMetadata(meta);

            PlaybackState state = new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_STOP)
                .setState(PlaybackState.STATE_PLAYING, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1.0f)
                .build();
            callMediaSession.setPlaybackState(state);
        } catch (Exception ignored) {
        }
    }

    private void releaseMediaSession() {
        if (callMediaSession == null) return;
        try {
            PlaybackState stopped = new PlaybackState.Builder()
                .setState(PlaybackState.STATE_STOPPED, 0, 0f)
                .build();
            callMediaSession.setPlaybackState(stopped);
            callMediaSession.setActive(false);
            callMediaSession.release();
        } catch (Exception ignored) {
        }
        callMediaSession = null;
    }

    // Native silent AudioTrack keeps Android AudioFlinger active for this UID when minimized or screen off,
    // preventing Samsung/Xiaomi OEM app freezers from suspending WebView audio playback or WebRTC threads.
    private synchronized void startSilentAudioKeepAlive() {
        if (keepAliveRunning) return;
        keepAliveRunning = true;
        audioKeepAliveThread = new Thread(() -> {
            AudioTrack track = null;
            try {
                int sampleRate = 8000;
                int minBuf = AudioTrack.getMinBufferSize(
                    sampleRate,
                    AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                int bufSize = Math.max(minBuf > 0 ? minBuf : 3200, 3200);
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                AudioFormat format = new AudioFormat.Builder()
                    .setSampleRate(sampleRate)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    track = new AudioTrack.Builder()
                        .setAudioAttributes(attrs)
                        .setAudioFormat(format)
                        .setBufferSizeInBytes(bufSize)
                        .setTransferMode(AudioTrack.MODE_STREAM)
                        .build();
                } else {
                    track = new AudioTrack(
                        AudioManager.STREAM_MUSIC,
                        sampleRate,
                        AudioFormat.CHANNEL_OUT_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufSize,
                        AudioTrack.MODE_STREAM
                    );
                }
                silentAudioTrack = track;
                if (track.getState() != AudioTrack.STATE_INITIALIZED) {
                    return;
                }
                track.play();
                byte[] silence = new byte[3200]; // 200ms of digital zero PCM at 8kHz 16-bit mono
                while (keepAliveRunning && !Thread.currentThread().isInterrupted()) {
                    int written = track.write(silence, 0, silence.length);
                    if (written < 0) {
                        break;
                    }
                }
            } catch (Exception ignored) {
            } finally {
                silentAudioTrack = null;
                if (track != null) {
                    try {
                        track.pause();
                        track.flush();
                        track.stop();
                    } catch (Exception ignored) {
                    }
                    try {
                        track.release();
                    } catch (Exception ignored) {
                    }
                }
            }
        }, "KerivadaAudioKeepAlive");
        audioKeepAliveThread.setDaemon(true);
        audioKeepAliveThread.start();
    }

    private synchronized void stopSilentAudioKeepAlive() {
        keepAliveRunning = false;
        AudioTrack track = silentAudioTrack;
        if (track != null) {
            try {
                track.pause();
                track.stop();
            } catch (Exception ignored) {
            }
        }
        if (audioKeepAliveThread != null) {
            audioKeepAliveThread.interrupt();
            audioKeepAliveThread = null;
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
