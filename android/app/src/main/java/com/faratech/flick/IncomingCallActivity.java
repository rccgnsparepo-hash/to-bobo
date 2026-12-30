package com.faratech.flick;

import android.animation.ObjectAnimator;
import android.animation.PropertyValuesHolder;
import android.animation.ValueAnimator;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/**
 * Lock-screen capable native Android incoming call UI (WhatsApp/Telegram-grade full-screen call screen).
 * Opens cleanly over the locked screen without waiting for the WebView to boot.
 * Features: caller profile photo (async fetch with initials fallback), pulsing concentric rings,
 * distinct Voice vs. Video styling, Silence ringer, Open Profile, Open Chat, Decline, and Answer
 * with double-tap protection.
 */
public class IncomingCallActivity extends AppCompatActivity {
    private String callId = "";
    private String callType = "audio";
    private String callerId = "";
    private String callerName = "Flick User";
    private String callerHandle = "";
    private String callerAvatar = "";
    private volatile boolean actionTaken = false;
    private BroadcastReceiver dismissReceiver;
    private ObjectAnimator ringAnim1;
    private ObjectAnimator ringAnim2;
    private TextView silenceBtnView;
    private TextView statusSubView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureLockScreenFlags();
        extractExtras(getIntent());

        if (callId.isEmpty() || FlickCallManager.isCallTerminated(this, callId)) {
            finish();
            return;
        }

        actionTaken = false;
        setContentView(buildUi());

        dismissReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String dismissedId = intent.getStringExtra("call_id");
                if (dismissedId == null || dismissedId.isEmpty() || dismissedId.equals(callId)) {
                    finish();
                }
            }
        };
        try {
            ContextCompat.registerReceiver(
                this,
                dismissReceiver,
                new IntentFilter(FlickCallManager.ACTION_DISMISS_CALL_UI),
                ContextCompat.RECEIVER_NOT_EXPORTED
            );
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        extractExtras(intent);
        if (callId.isEmpty() || FlickCallManager.isCallTerminated(this, callId)) {
            finish();
            return;
        }
        actionTaken = false;
        stopAnimations();
        setContentView(buildUi());
    }

    @Override
    protected void onDestroy() {
        stopAnimations();
        if (dismissReceiver != null) {
            try {
                unregisterReceiver(dismissReceiver);
            } catch (Throwable ignored) {}
            dismissReceiver = null;
        }
        super.onDestroy();
    }

    private void stopAnimations() {
        try {
            if (ringAnim1 != null) {
                ringAnim1.cancel();
                ringAnim1 = null;
            }
            if (ringAnim2 != null) {
                ringAnim2.cancel();
                ringAnim2 = null;
            }
        } catch (Throwable ignored) {}
    }

    private void configureLockScreenFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            );
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setStatusBarColor(Color.parseColor("#0A0A0A"));
        getWindow().setNavigationBarColor(Color.parseColor("#0A0A0A"));
    }

    private void extractExtras(Intent intent) {
        if (intent == null) return;
        callId = safe(intent.getStringExtra("call_id"));
        String t = safe(intent.getStringExtra("call_type"));
        callType = "video".equalsIgnoreCase(t) ? "video" : "audio";
        callerId = safe(intent.getStringExtra("caller_id"));
        String name = safe(intent.getStringExtra("caller_name"));
        callerName = name.isEmpty() ? "Flick User" : name;
        callerHandle = safe(intent.getStringExtra("caller_handle"));
        callerAvatar = safe(intent.getStringExtra("caller_avatar_url"));
    }

    private static String safe(String v) {
        return v == null ? "" : v.trim();
    }

    private View buildUi() {
        final boolean isVideo = "video".equals(callType);
        final String accentHex = isVideo ? "#38BDF8" : "#C5E863";
        final int accentColor = Color.parseColor(accentHex);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        GradientDrawable bgGrad = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            isVideo
                ? new int[] { Color.parseColor("#0B1622"), Color.parseColor("#09090B"), Color.parseColor("#060607") }
                : new int[] { Color.parseColor("#13190B"), Color.parseColor("#09090B"), Color.parseColor("#060607") }
        );
        root.setBackground(bgGrad);
        int pad = dp(26);
        root.setPadding(pad, dp(64), pad, dp(42));

        // Top call type pill
        TextView badge = new TextView(this);
        badge.setText(isVideo ? "FLICK VIDEO CALL" : "FLICK VOICE CALL");
        badge.setTextColor(accentColor);
        badge.setTextSize(11);
        badge.setTypeface(null, Typeface.BOLD);
        badge.setLetterSpacing(0.14f);
        badge.setPadding(dp(16), dp(7), dp(16), dp(7));
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setCornerRadius(dp(99));
        badgeBg.setColor(Color.parseColor(isVideo ? "#1F38BDF8" : "#1FC5E863"));
        badgeBg.setStroke(dp(1), Color.parseColor(isVideo ? "#5538BDF8" : "#55C5E863"));
        badge.setBackground(badgeBg);
        root.addView(badge);

        View spacerTop = new View(this);
        root.addView(spacerTop, new LinearLayout.LayoutParams(1, dp(38)));

        // Pulsing concentric rings + avatar photo with initials fallback
        FrameLayout avatarFrame = new FrameLayout(this);
        int frameSize = dp(196);
        FrameLayout.LayoutParams centerLp;

        View pulseOuter = new View(this);
        GradientDrawable outerBg = new GradientDrawable();
        outerBg.setShape(GradientDrawable.OVAL);
        outerBg.setStroke(dp(2), Color.parseColor(isVideo ? "#4438BDF8" : "#44C5E863"));
        pulseOuter.setBackground(outerBg);
        centerLp = new FrameLayout.LayoutParams(dp(146), dp(146), Gravity.CENTER);
        avatarFrame.addView(pulseOuter, centerLp);

        View pulseInner = new View(this);
        GradientDrawable innerBg = new GradientDrawable();
        innerBg.setShape(GradientDrawable.OVAL);
        innerBg.setColor(Color.parseColor(isVideo ? "#1A38BDF8" : "#1AC5E863"));
        pulseInner.setBackground(innerBg);
        centerLp = new FrameLayout.LayoutParams(dp(134), dp(134), Gravity.CENTER);
        avatarFrame.addView(pulseInner, centerLp);

        TextView initialsView = new TextView(this);
        String initial = callerName.isEmpty() ? "F" : callerName.substring(0, 1).toUpperCase();
        initialsView.setText(initial);
        initialsView.setTextColor(Color.parseColor("#0A0A0A"));
        initialsView.setTextSize(46);
        initialsView.setTypeface(null, Typeface.BOLD);
        initialsView.setGravity(Gravity.CENTER);
        GradientDrawable avatarBg = new GradientDrawable();
        avatarBg.setShape(GradientDrawable.OVAL);
        avatarBg.setColor(accentColor);
        initialsView.setBackground(avatarBg);
        avatarFrame.addView(initialsView, new FrameLayout.LayoutParams(dp(120), dp(120), Gravity.CENTER));

        ImageView avatarImg = new ImageView(this);
        avatarImg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        avatarImg.setVisibility(View.GONE);
        avatarFrame.addView(avatarImg, new FrameLayout.LayoutParams(dp(120), dp(120), Gravity.CENTER));

        root.addView(avatarFrame, new LinearLayout.LayoutParams(frameSize, frameSize));
        startPulseAnimations(pulseOuter, pulseInner);
        loadAvatarAsync(callerAvatar, avatarImg, initialsView);

        TextView nameView = new TextView(this);
        nameView.setText(callerName);
        nameView.setTextColor(Color.WHITE);
        nameView.setTextSize(28);
        nameView.setTypeface(null, Typeface.BOLD);
        nameView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        nameLp.topMargin = dp(18);
        root.addView(nameView, nameLp);

        if (!callerHandle.isEmpty()) {
            TextView handleView = new TextView(this);
            handleView.setText("@" + callerHandle.replaceFirst("^@", ""));
            handleView.setTextColor(Color.parseColor("#A1A1AA"));
            handleView.setTextSize(14);
            handleView.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams hLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            );
            hLp.topMargin = dp(4);
            root.addView(handleView, hLp);
        }

        statusSubView = new TextView(this);
        statusSubView.setText(isVideo ? "Incoming video call · Ringing…" : "Incoming voice call · Ringing…");
        statusSubView.setTextColor(accentColor);
        statusSubView.setTextSize(14);
        statusSubView.setTypeface(null, Typeface.BOLD);
        statusSubView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        subLp.topMargin = dp(10);
        root.addView(statusSubView, subLp);

        View flex = new View(this);
        root.addView(flex, new LinearLayout.LayoutParams(1, 0, 1f));

        // Secondary quick actions: Silence ringer, Open Chat, Open Profile
        LinearLayout quickRow = new LinearLayout(this);
        quickRow.setOrientation(LinearLayout.HORIZONTAL);
        quickRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams qRowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        qRowLp.bottomMargin = dp(26);

        silenceBtnView = makeChipButton("Silence", () -> {
            if (actionTaken) return;
            FlickCallManager.silenceRinger(this, callId);
            silenceBtnView.setText("Silenced");
            silenceBtnView.setAlpha(0.65f);
            if (statusSubView != null) {
                statusSubView.setText("Ringer silenced · Tap Answer to join");
            }
        });
        LinearLayout.LayoutParams qLp1 = new LinearLayout.LayoutParams(0, dp(44), 1f);
        qLp1.rightMargin = dp(8);
        quickRow.addView(silenceBtnView, qLp1);

        TextView chatBtn = makeChipButton("Message", () -> handleAuxiliaryAction("open_chat"));
        LinearLayout.LayoutParams qLp2 = new LinearLayout.LayoutParams(0, dp(44), 1f);
        qLp2.leftMargin = dp(4);
        qLp2.rightMargin = dp(4);
        quickRow.addView(chatBtn, qLp2);

        TextView profileBtn = makeChipButton("Profile", () -> handleAuxiliaryAction("open_profile"));
        LinearLayout.LayoutParams qLp3 = new LinearLayout.LayoutParams(0, dp(44), 1f);
        qLp3.leftMargin = dp(8);
        quickRow.addView(profileBtn, qLp3);

        root.addView(quickRow, qRowLp);

        // Primary Decline & Answer buttons
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams actionsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        actions.setLayoutParams(actionsLp);

        Button declineBtn = makePrimaryButton("Decline", "#F43F5E", Color.WHITE);
        declineBtn.setOnClickListener(v -> handleAction("decline", declineBtn));
        LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(0, dp(62), 1f);
        dLp.rightMargin = dp(10);
        actions.addView(declineBtn, dLp);

        Button answerBtn = makePrimaryButton(isVideo ? "Accept Video" : "Accept Call", "#10B981", Color.WHITE);
        answerBtn.setOnClickListener(v -> handleAction("answer", answerBtn));
        LinearLayout.LayoutParams aLp = new LinearLayout.LayoutParams(0, dp(62), 1f);
        aLp.leftMargin = dp(10);
        actions.addView(answerBtn, aLp);

        root.addView(actions);
        return root;
    }

    private void startPulseAnimations(View outer, View inner) {
        try {
            PropertyValuesHolder sx1 = PropertyValuesHolder.ofFloat(View.SCALE_X, 0.92f, 1.32f);
            PropertyValuesHolder sy1 = PropertyValuesHolder.ofFloat(View.SCALE_Y, 0.92f, 1.32f);
            PropertyValuesHolder a1 = PropertyValuesHolder.ofFloat(View.ALPHA, 0.85f, 0f);
            ringAnim1 = ObjectAnimator.ofPropertyValuesHolder(outer, sx1, sy1, a1);
            ringAnim1.setDuration(1700);
            ringAnim1.setRepeatCount(ValueAnimator.INFINITE);
            ringAnim1.start();

            PropertyValuesHolder sx2 = PropertyValuesHolder.ofFloat(View.SCALE_X, 0.95f, 1.18f);
            PropertyValuesHolder sy2 = PropertyValuesHolder.ofFloat(View.SCALE_Y, 0.95f, 1.18f);
            PropertyValuesHolder a2 = PropertyValuesHolder.ofFloat(View.ALPHA, 0.7f, 0.1f);
            ringAnim2 = ObjectAnimator.ofPropertyValuesHolder(inner, sx2, sy2, a2);
            ringAnim2.setDuration(1300);
            ringAnim2.setRepeatMode(ValueAnimator.REVERSE);
            ringAnim2.setRepeatCount(ValueAnimator.INFINITE);
            ringAnim2.start();
        } catch (Throwable ignored) {}
    }

    private void loadAvatarAsync(String urlStr, ImageView target, TextView fallback) {
        if (urlStr == null || urlStr.trim().isEmpty() || !urlStr.startsWith("http")) return;
        final String cleanUrl = urlStr.trim();
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(cleanUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(4000);
                conn.setDoInput(true);
                conn.connect();
                if (conn.getResponseCode() == 200) {
                    InputStream is = conn.getInputStream();
                    Bitmap raw = BitmapFactory.decodeStream(is);
                    is.close();
                    if (raw != null) {
                        Bitmap circled = makeCircularBitmap(raw);
                        raw.recycle();
                        mainHandler.post(() -> {
                            if (!isFinishing() && !isDestroyed()) {
                                target.setImageBitmap(circled);
                                target.setVisibility(View.VISIBLE);
                                fallback.setVisibility(View.GONE);
                            }
                        });
                    }
                }
            } catch (Throwable ignored) {
                // Keep initials fallback cleanly
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static Bitmap makeCircularBitmap(Bitmap src) {
        int size = Math.min(src.getWidth(), src.getHeight());
        if (size <= 0) return src;
        int x = (src.getWidth() - size) / 2;
        int y = (src.getHeight() - size) / 2;
        Bitmap squared = Bitmap.createBitmap(src, x, y, size, size);
        Bitmap output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(output);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(squared, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        float r = size / 2f;
        canvas.drawCircle(r, r, r, paint);
        if (squared != src) squared.recycle();
        return output;
    }

    private TextView makeChipButton(String label, Runnable onClick) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.parseColor("#E4E4E7"));
        tv.setTextSize(13);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(Color.parseColor("#1FFFFFFF"));
        bg.setStroke(dp(1), Color.parseColor("#2AFFFFFF"));
        tv.setBackground(bg);
        tv.setOnClickListener(v -> onClick.run());
        return tv;
    }

    private Button makePrimaryButton(String text, String bgHex, int textColor) {
        Button btn = new Button(this);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextSize(16);
        btn.setTypeface(null, Typeface.BOLD);
        btn.setTextColor(textColor);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(20));
        bg.setColor(Color.parseColor(bgHex));
        btn.setBackground(bg);
        return btn;
    }

    private void handleAuxiliaryAction(String action) {
        if (actionTaken) return;
        actionTaken = true;
        FlickCallManager.silenceRinger(this, callId);
        try {
            JSONObject obj = new JSONObject();
            obj.put("action", action);
            obj.put("callId", callId);
            obj.put("callType", callType);
            obj.put("callerId", callerId);
            obj.put("callerName", callerName);
            obj.put("callerHandle", callerHandle);
            obj.put("callerAvatar", callerAvatar);
            obj.put("createdAt", System.currentTimeMillis());
            FlickCallManager.savePendingCallAction(this, obj);
        } catch (Throwable ignored) {}

        unlockKeyguardIfNeeded();
        String path = "open_profile".equals(action)
            ? (callerHandle.isEmpty() ? "messages/" + callerId : "u/" + callerHandle.replaceFirst("^@+", ""))
            : "messages/" + callerId;
        Intent main = new Intent(this, MainActivity.class);
        main.setAction(Intent.ACTION_VIEW);
        main.setData(Uri.parse("flick://" + path));
        main.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        startActivity(main);
        finish();
    }

    private void handleAction(String action, Button pressedBtn) {
        if (actionTaken) return;
        actionTaken = true;
        if (pressedBtn != null) {
            pressedBtn.setEnabled(false);
            pressedBtn.setAlpha(0.75f);
            pressedBtn.setText("answer".equals(action) ? "Connecting…" : "Declining…");
        }
        FlickCallManager.dismissIncomingCall(this, callId, "decline".equals(action));
        try {
            JSONObject obj = new JSONObject();
            obj.put("action", action);
            obj.put("callId", callId);
            obj.put("callType", callType);
            obj.put("callerId", callerId);
            obj.put("callerName", callerName);
            obj.put("callerHandle", callerHandle);
            obj.put("callerAvatar", callerAvatar);
            obj.put("createdAt", System.currentTimeMillis());
            FlickCallManager.savePendingCallAction(this, obj);
        } catch (Throwable ignored) {}

        if ("answer".equals(action)) {
            unlockKeyguardIfNeeded();
            Intent main = new Intent(this, MainActivity.class);
            main.setAction(Intent.ACTION_VIEW);
            main.setData(Uri.parse("flick://messages/" + callerId));
            main.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            startActivity(main);
        }
        finish();
    }

    private void unlockKeyguardIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null && km.isKeyguardLocked()) {
                    km.requestDismissKeyguard(this, null);
                }
            } catch (Throwable ignored) {}
        }
    }

    private int dp(int val) {
        return Math.round(val * getResources().getDisplayMetrics().density);
    }
}
