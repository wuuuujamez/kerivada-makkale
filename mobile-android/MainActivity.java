package com.kerivada.makkale;

import android.Manifest;
import android.content.Intent;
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

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWebView();
        requestNeededPermissionsIfMissing(false);
    }

    private void configureWebView() {
        try {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            WebView webView = getBridge().getWebView();
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            webView.addJavascriptInterface(new AndroidBackgroundBridge(), "AndroidBackground");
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

    @Override
    public void onPause() {
        super.onPause();
        if (callActive && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().onResume();
                getBridge().getWebView().resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if (callActive && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().onResume();
                getBridge().getWebView().resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onDestroy() {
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
        public void ensureAudioPermissions() {
            runOnUiThread(() -> requestNeededPermissionsIfMissing(true));
        }
    }
}
