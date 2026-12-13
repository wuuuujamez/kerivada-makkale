package com.kerivada.makkale;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSION_REQUEST_CODE = 4201;
    private volatile boolean callActive = false;
    private volatile boolean bridgeAttached = false;
    private volatile String currentRoomName = "Watch Party";
    private volatile boolean currentMicOn = false;
    private volatile boolean currentDeafened = false;

    private final BroadcastReceiver callActionReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null) return;
            String action = intent.getStringExtra(CallKeepAliveService.EXTRA_ACTION);
            if (action == null) return;
            if ("disconnect".equals(action)) {
                callActive = false;
            }
            dispatchToWebView(action);
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWebView();
        requestNeededPermissionsIfMissing(false);
        ContextCompat.registerReceiver(
            this,
            callActionReceiver,
            new IntentFilter(CallKeepAliveService.BROADCAST_CALL_ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    private void dispatchToWebView(String action) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final WebView wv = getBridge().getWebView();
        final String safeAction = "toggle-mic".equals(action) ? "toggle-mic" : "disconnect";
        wv.post(() -> {
            wv.onResume();
            wv.resumeTimers();
            wv.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('android-call-action',{detail:'" + safeAction + "'}))",
                null
            );
        });
    }

    @Override
    public void onStart() {
        super.onStart();
        configureWebView();
    }

    private void configureWebView() {
        try {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            WebView webView = getBridge().getWebView();
            if (!bridgeAttached) {
                WebSettings settings = webView.getSettings();
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                webView.addJavascriptInterface(new AndroidBackgroundBridge(), "AndroidBackground");
                bridgeAttached = true;
            }
        } catch (Exception ignored) {
        }
    }

    private void requestNeededPermissionsIfMissing(boolean includeCamera) {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (includeCamera && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), PERMISSION_REQUEST_CODE);
        }
    }

    private void updateForegroundService(boolean active) {
        Intent svcIntent = new Intent(this, CallKeepAliveService.class);
        if (active) {
            svcIntent.setAction(CallKeepAliveService.ACTION_START);
            svcIntent.putExtra(CallKeepAliveService.EXTRA_ROOM_NAME, currentRoomName);
            svcIntent.putExtra(CallKeepAliveService.EXTRA_MIC_ON, currentMicOn);
            svcIntent.putExtra(CallKeepAliveService.EXTRA_DEAFENED, currentDeafened);
            try {
                ContextCompat.startForegroundService(this, svcIntent);
            } catch (Exception ignored) {
            }
        } else {
            svcIntent.setAction(CallKeepAliveService.ACTION_STOP);
            try {
                startService(svcIntent);
            } catch (Exception ignored) {
            }
        }
    }

    private void keepWebViewAlive() {
        if (callActive && getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            wv.onResume();
            wv.resumeTimers();
            wv.postDelayed(() -> {
                if (callActive) {
                    wv.onResume();
                    wv.resumeTimers();
                }
            }, 200);
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        keepWebViewAlive();
    }

    @Override
    public void onStop() {
        super.onStop();
        keepWebViewAlive();
    }

    @Override
    public void onDestroy() {
        try {
            unregisterReceiver(callActionReceiver);
        } catch (Exception ignored) {
        }
        callActive = false;
        updateForegroundService(false);
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERMISSION_REQUEST_CODE && callActive) {
            // Restart service so FOREGROUND_SERVICE_TYPE_MICROPHONE binds once RECORD_AUDIO is granted
            updateForegroundService(true);
        }
    }

    private class AndroidBackgroundBridge {
        @JavascriptInterface
        public void setCallActive(final boolean active) {
            callActive = active;
            runOnUiThread(() -> updateForegroundService(active));
        }

        @JavascriptInterface
        public void setCallState(
            final boolean active,
            final String serverName,
            final boolean micOn,
            final boolean deafened
        ) {
            callActive = active;
            if (serverName != null && !serverName.trim().isEmpty()) {
                currentRoomName = serverName.trim();
            }
            currentMicOn = micOn;
            currentDeafened = deafened;
            runOnUiThread(() -> updateForegroundService(active));
        }

        @JavascriptInterface
        public void ensureAudioPermissions() {
            runOnUiThread(() -> requestNeededPermissionsIfMissing(true));
        }
    }
}
