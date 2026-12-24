package com.jellygame.stage7;

import android.annotation.SuppressLint;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.view.DisplayCutout;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.window.OnBackInvokedDispatcher;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.libsdl.app.SDLActivity;

public final class JellyGameActivity extends SDLActivity {
    private static final int GRAPHICS_OPTIONS_MESSAGE = 0x8001;
    private static final int EFFECTIVE_FRAME_RATE_MESSAGE = 0x8002;
    private AudioManager audioManager;
    private AudioFocusRequest audioRequest;
    private boolean foreground;
    private GraphicsOptions graphicsOptions;
    private Runnable removeThermalListener;
    private int effectiveFrameRate;
    private TextView profilerText;
    private boolean profilerVisible;
    private final Runnable refreshProfiler = new Runnable() {
        @Override
        public void run() {
            if (profilerVisible && foreground) {
                profilerText.setText(readProfilerSnapshot());
                profilerText.postDelayed(this, 250);
            }
        }
    };

    private static native void updateAudioFocus(boolean hasFocus);
    private static native void updateHudInsets(int width, int height, int left, int top, int right, int bottom);
    private static native void enqueueBack();
    private static native void updateGraphicsSettings(int scalePercent, int frameLimit, boolean automatic);
    private static native void updateThermalStatus(int status);
    private static native boolean isProfilerAvailable();
    private static native void setProfilerEnabled(boolean enabled);
    private static native String readProfilerSnapshot();

    // The listener type itself was introduced in API 29. Keep it out of the Activity's fields.
    private static final class ThermalApi29 {
        static Runnable register(JellyGameActivity activity) {
            PowerManager powerManager = activity.getSystemService(PowerManager.class);
            if (powerManager == null) {
                return null;
            }
            PowerManager.OnThermalStatusChangedListener listener = JellyGameActivity::updateThermalStatus;
            updateThermalStatus(powerManager.getCurrentThermalStatus());
            powerManager.addThermalStatusListener(activity.getMainExecutor(), listener);
            return () -> powerManager.removeThermalStatusListener(listener);
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (mBrokenLibraries) {
            return;
        }
        View decor = getWindow().getDecorView();
        decor.setOnApplyWindowInsetsListener((view, insets) -> {
            publishHudInsets(view, insets);
            return view.onApplyWindowInsets(insets);
        });
        decor.addOnLayoutChangeListener((view, left, top, right, bottom, previousLeft, previousTop,
                                         previousRight, previousBottom) -> publishHudInsets(view, view.getRootWindowInsets()));
        decor.requestApplyInsets();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 && isProfilerAvailable()) {
            addProfilerOverlay();
        }
        graphicsOptions = new GraphicsOptions(this, this::applyGraphicsSettings);
        removeThermalListener = ThermalApi29.register(this);
        applyGraphicsSettings();
        mSurface.getHolder().addCallback(new SurfaceHolder.Callback() {
            @Override
            public void surfaceCreated(SurfaceHolder holder) { applyGraphicsSettings(); }

            @Override
            public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
                applyGraphicsSettings();
            }

            @Override
            public void surfaceDestroyed(SurfaceHolder holder) {}
        });
    }

    @Override
    protected boolean onUnhandledMessage(int command, Object parameter) {
        if (command == GRAPHICS_OPTIONS_MESSAGE && graphicsOptions != null && parameter instanceof Integer) {
            graphicsOptions.setAvailable((Integer) parameter != 0);
            return true;
        }
        if (command == EFFECTIVE_FRAME_RATE_MESSAGE && parameter instanceof Integer) {
            effectiveFrameRate = (Integer) parameter;
            if (graphicsOptions != null) {
                requestFrameRate(Math.min(graphicsOptions.frameLimit(), effectiveFrameRate));
            }
            return true;
        }
        return super.onUnhandledMessage(command, parameter);
    }

    private void applyGraphicsSettings() {
        if (graphicsOptions == null) {
            return;
        }
        Display display = getWindowManager().getDefaultDisplay();
        boolean supports120 = false;
        for (Display.Mode mode : display.getSupportedModes()) {
            if (mode.getRefreshRate() >= 119f) {
                supports120 = true;
                break;
            }
        }
        graphicsOptions.setSupports120(supports120);
        int frameLimit = graphicsOptions.frameLimit();
        updateGraphicsSettings(graphicsOptions.scalePercent(), frameLimit, graphicsOptions.automatic());
        requestFrameRate(effectiveFrameRate > 0 ? Math.min(frameLimit, effectiveFrameRate) : frameLimit);
    }

    private void requestFrameRate(int frameLimit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Surface surface = getNativeSurface();
            if (surface != null && surface.isValid()) {
                surface.setFrameRate(frameLimit, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT);
            }
        } else {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            if (attributes.preferredRefreshRate != frameLimit) {
                attributes.preferredRefreshRate = frameLimit;
                getWindow().setAttributes(attributes);
            }
        }
    }

    private void addProfilerOverlay() {
        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER_HORIZONTAL);

        profilerText = new TextView(this);
        profilerText.setTextColor(Color.WHITE);
        profilerText.setTypeface(Typeface.MONOSPACE);
        profilerText.setTextSize(12);
        profilerText.setBackgroundColor(0xe0191c23);
        profilerText.setPadding(dp(12), dp(8), dp(12), dp(8));
        profilerText.setVisibility(View.GONE);
        overlay.addView(profilerText, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        Button toggle = new Button(this);
        toggle.setText("PERF");
        toggle.setContentDescription("Toggle performance profiler");
        toggle.setOnClickListener(view -> {
            profilerVisible = !profilerVisible;
            profilerText.setVisibility(profilerVisible ? View.VISIBLE : View.GONE);
            syncProfiler();
        });
        overlay.addView(toggle, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        params.bottomMargin = dp(18);
        addContentView(overlay, params);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void syncProfiler() {
        if (profilerText != null) {
            profilerText.removeCallbacks(refreshProfiler);
            setProfilerEnabled(profilerVisible && foreground);
            if (profilerVisible && foreground) {
                refreshProfiler.run();
            }
        }
    }

    private void publishHudInsets(View view, WindowInsets insets) {
        if (insets == null || view.getWidth() <= 0 || view.getHeight() <= 0) {
            return;
        }
        Rect bars;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Insets systemBars = insets.getInsets(WindowInsets.Type.systemBars());
            bars = new Rect(systemBars.left, systemBars.top, systemBars.right, systemBars.bottom);
        } else {
            int visibility = view.getSystemUiVisibility();
            boolean hideNavigation = (visibility & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) != 0;
            boolean hideStatus = (visibility & View.SYSTEM_UI_FLAG_FULLSCREEN) != 0 ||
                (getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_FULLSCREEN) != 0;
            bars = new Rect(hideNavigation ? 0 : insets.getSystemWindowInsetLeft(),
                hideStatus ? 0 : insets.getSystemWindowInsetTop(),
                hideNavigation ? 0 : insets.getSystemWindowInsetRight(),
                hideNavigation ? 0 : insets.getSystemWindowInsetBottom());
        }
        DisplayCutout cutout = insets.getDisplayCutout();
        int left = Math.max(bars.left, cutout == null ? 0 : cutout.getSafeInsetLeft());
        int top = Math.max(bars.top, cutout == null ? 0 : cutout.getSafeInsetTop());
        int right = Math.max(bars.right, cutout == null ? 0 : cutout.getSafeInsetRight());
        int bottom = Math.max(bars.bottom, cutout == null ? 0 : cutout.getSafeInsetBottom());
        updateHudInsets(view.getWidth(), view.getHeight(), left, top, right, bottom);
        if (graphicsOptions != null) {
            graphicsOptions.setInsets(left, top, right, bottom);
        }
    }

    // SDLActivity uses this fallback on API 29–32. On API 33+ onCreate registers
    // handleBack with the platform's OnBackInvokedDispatcher for back gestures.
    @SuppressLint("GestureBackNavigation")
    @Override
    public void onBackPressed() {
        handleBack();
    }

    // Gestures use the callbacks above. Consume the entire Back key sequence here
    // so SDL and Android cannot both deliver the same press to the game.
    @SuppressLint("GestureBackNavigation")
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (!mBrokenLibraries && event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) {
                handleBack();
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private void handleBack() {
        if (graphicsOptions == null || !graphicsOptions.close()) {
            enqueueBack();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        applyGraphicsSettings();
        syncProfiler();
        if (audioManager == null) {
            audioManager = getSystemService(AudioManager.class);
        }
        if (audioManager == null) {
            updateAudioFocus(true);
            return;
        }
        if (audioRequest == null) {
            AudioAttributes attributes = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_GAME)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            audioRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes)
                .setAcceptsDelayedFocusGain(true)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener(change -> updateAudioFocus(foreground && change == AudioManager.AUDIOFOCUS_GAIN))
                .build();
        }
        updateAudioFocus(audioManager.requestAudioFocus(audioRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
    }

    @Override
    protected void onPause() {
        foreground = false;
        if (graphicsOptions != null) {
            graphicsOptions.close();
        }
        syncProfiler();
        if (audioRequest != null) {
            audioManager.abandonAudioFocusRequest(audioRequest);
        }
        updateAudioFocus(false);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (removeThermalListener != null) {
            removeThermalListener.run();
        }
        super.onDestroy();
    }
}
