package com.jellygame.stage7;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

final class GraphicsOptions {
    private static final int INK = 0xff23304d;
    private static final int ACCENT = 0xff087b8d;
    private static final int[] SCALES = {100, 80, 60};
    private static final int[] LIMITS = {30, 60, 120};

    private final Context context;
    private final SharedPreferences preferences;
    private final Runnable apply;
    private final Button openButton;
    private final FrameLayout overlay;
    private final FrameLayout panel;
    private final TextView title;
    private final Button closeButton;
    private final LinearLayout controls;
    private final Button[] quality = new Button[SCALES.length];
    private final Button[] frameRate = new Button[LIMITS.length];
    private final Button[] adjustment = new Button[2];
    private boolean automatic;
    private int scale;
    private int limit;
    private boolean supports120;
    private boolean available;
    private int panelSize;

    GraphicsOptions(JellyGameActivity activity, Runnable apply) {
        context = activity;
        this.apply = apply;
        preferences = activity.getSharedPreferences("graphics", Context.MODE_PRIVATE);
        int savedScale = preferences.getInt("scale", 80);
        scale = savedScale == 60 || savedScale == 100 ? savedScale : 80;
        int savedLimit = preferences.getInt("frame_limit", 60);
        limit = savedLimit == 30 || savedLimit == 120 ? savedLimit : 60;
        automatic = preferences.getBoolean("automatic_adjustment", false);

        openButton = button("그래픽");
        paint(openButton, true);
        openButton.setPadding(dp(14), 0, dp(14), 0);
        openButton.setOnClickListener(view -> show());
        openButton.setVisibility(View.GONE);
        activity.addContentView(openButton, buttonPosition(0, 0));

        overlay = new FrameLayout(context);
        overlay.setBackgroundColor(0x50000000);
        overlay.setClickable(true);
        overlay.setVisibility(View.GONE);
        activity.addContentView(overlay, new FrameLayout.LayoutParams(-1, -1));

        panel = new FrameLayout(context);
        // OptionBG in InGameSettingsPanel, Unity 2-5.png GUID 5598f0b76ff096d46a1e1f51cc423cea, sprite 1805692675.
        ImageView artwork = new ImageView(context);
        artwork.setScaleType(ImageView.ScaleType.FIT_XY);
        artwork.setImageResource(R.drawable.graphics_panel);
        panel.addView(artwork, new FrameLayout.LayoutParams(-1, -1));
        overlay.addView(panel, new FrameLayout.LayoutParams(0, 0, Gravity.CENTER));

        title = label("그래픽", Gravity.CENTER);
        panel.addView(title);
        closeButton = button("×");
        closeButton.setContentDescription("그래픽 옵션 닫기");
        closeButton.setOnClickListener(view -> close());
        closeButton.setPadding(0, 0, 0, 0);
        closeButton.setBackgroundColor(Color.TRANSPARENT);
        closeButton.setTextColor(INK);
        closeButton.setTextSize(24);
        panel.addView(closeButton);

        controls = new LinearLayout(context);
        controls.setOrientation(LinearLayout.VERTICAL);
        addChoices("그래픽 품질", new String[]{"상 100%", "중 80%", "하 60%"}, quality, index -> {
            scale = SCALES[index];
            save();
        });
        addChoices("최대 프레임", new String[]{"30 FPS", "60 FPS", "120 FPS"}, frameRate, index -> {
            limit = LIMITS[index];
            save();
        });
        addChoices("자동 성능 조절", new String[]{"끄기", "켜기"}, adjustment, index -> {
            automatic = index == 1;
            save();
        });
        panel.addView(controls);
        overlay.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            layoutPanel();
        });
    }

    private interface ChoiceListener { void select(int index); }

    private void addChoices(String name, String[] labels, Button[] buttons, ChoiceListener onSelect) {
        TextView heading = label(name, Gravity.CENTER_VERTICAL);
        heading.setTextSize(15);
        heading.setIncludeFontPadding(false);
        controls.addView(heading, new LinearLayout.LayoutParams(-1, 0, 0.6f));
        LinearLayout row = new LinearLayout(context);
        row.setOrientation(LinearLayout.HORIZONTAL);
        for (int index = 0; index < labels.length; ++index) {
            final int choice = index;
            buttons[index] = button(labels[index]);
            buttons[index].setOnClickListener(view -> onSelect.select(choice));
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, -1, 1);
            params.setMargins(dp(2), dp(3), dp(2), dp(3));
            row.addView(buttons[index], params);
        }
        controls.addView(row, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    int scalePercent() { return scale; }
    int frameLimit() { return limit == 120 && !supports120 ? 60 : limit; }
    boolean automatic() { return automatic; }

    void setSupports120(boolean supports120) {
        this.supports120 = supports120;
        syncChoices();
    }

    void setAvailable(boolean available) {
        this.available = available;
        openButton.setVisibility(available ? View.VISIBLE : View.GONE);
        if (!available) {
            close();
        }
    }

    void setInsets(int left, int top, int right, int bottom) {
        FrameLayout.LayoutParams current = (FrameLayout.LayoutParams) openButton.getLayoutParams();
        FrameLayout.LayoutParams position = buttonPosition(right, bottom);
        // Insets can be published during layout, so unchanged margins must not request another pass.
        if (current.height != position.height || current.rightMargin != position.rightMargin ||
                current.bottomMargin != position.bottomMargin) {
            openButton.setLayoutParams(position);
        }
        int side = Math.max(left, right);
        int vertical = Math.max(top, bottom);
        if (overlay.getPaddingLeft() != side || overlay.getPaddingTop() != vertical) {
            overlay.setPadding(side, vertical, side, vertical);
        }
        layoutPanel();
    }

    boolean close() {
        if (!isOpen()) {
            return false;
        }
        overlay.setVisibility(View.GONE);
        openButton.setVisibility(available ? View.VISIBLE : View.GONE);
        return true;
    }

    boolean isOpen() { return overlay.getVisibility() == View.VISIBLE; }

    private void show() {
        syncChoices();
        openButton.setVisibility(View.INVISIBLE);
        overlay.setVisibility(View.VISIBLE);
        layoutPanel();
    }

    private void save() {
        preferences.edit().putInt("scale", scale).putInt("frame_limit", limit)
            .putBoolean("automatic_adjustment", automatic).apply();
        syncChoices();
        apply.run();
    }

    private void syncChoices() {
        paint(adjustment[0], !automatic);
        paint(adjustment[1], automatic);
        for (int index = 0; index < quality.length; ++index) {
            paint(quality[index], scale == SCALES[index]);
        }
        for (int index = 0; index < frameRate.length; ++index) {
            frameRate[index].setEnabled(LIMITS[index] != 120 || supports120);
            paint(frameRate[index], frameLimit() == LIMITS[index]);
        }
    }

    private FrameLayout.LayoutParams buttonPosition(int right, int bottom) {
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(-2, dp(48), Gravity.BOTTOM | Gravity.END);
        params.rightMargin = right + dp(20);
        params.bottomMargin = bottom + dp(18);
        return params;
    }

    private void layoutPanel() {
        int w = overlay.getWidth() - overlay.getPaddingLeft() - overlay.getPaddingRight();
        int h = overlay.getHeight() - overlay.getPaddingTop() - overlay.getPaddingBottom();
        int size = Math.min(dp(360), Math.round(Math.min(w, h) * 0.94f));
        if (size <= 0 || panelSize == size) {
            return;
        }
        panelSize = size;
        panel.setLayoutParams(new FrameLayout.LayoutParams(size, size, Gravity.CENTER));
        title.setLayoutParams(box(.25f, 0, .5f, .20f));
        closeButton.setLayoutParams(box(.79f, .09f, .17f, .16f));
        controls.setLayoutParams(box(.12f, .25f, .76f, .64f));
    }

    private FrameLayout.LayoutParams box(float x, float y, float w, float h) {
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
            Math.round(panelSize * w), Math.round(panelSize * h), Gravity.TOP | Gravity.LEFT);
        params.leftMargin = Math.round(panelSize * x);
        params.topMargin = Math.round(panelSize * y);
        return params;
    }

    private TextView label(String text, int gravity) {
        TextView view = new TextView(context);
        view.setText(text);
        view.setTextColor(INK);
        view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        view.setGravity(gravity);
        view.setTextSize(18);
        return view;
    }

    private Button button(String text) {
        Button view = new Button(context);
        view.setText(text);
        view.setAllCaps(false);
        view.setTextSize(13);
        view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        view.setMinWidth(0);
        view.setMinHeight(0);
        view.setMinimumWidth(0);
        view.setMinimumHeight(0);
        view.setPadding(0, 0, 0, 0);
        return view;
    }

    private void paint(Button button, boolean selected) {
        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(12));
        background.setColor(selected ? ACCENT : 0xfff8f9ef);
        background.setStroke(dp(2), selected ? ACCENT : 0xff9cc8c8);
        button.setBackground(background);
        button.setTextColor(selected ? Color.WHITE : INK);
        button.setSelected(selected);
        button.setAlpha(button.isEnabled() ? 1 : .48f);
    }

    private int dp(float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }
}
