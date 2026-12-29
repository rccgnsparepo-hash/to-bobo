package com.faratech.flick;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import org.json.JSONObject;

/**
 * Lock-screen capable native Android incoming call UI (WhatsApp-grade full-screen call screen).
 * Opens cleanly over the locked screen without waiting for the WebView to boot.
 */
public class IncomingCallActivity extends AppCompatActivity {
    private String callId = "";
    private String callType = "audio";
    private String callerId = "";
    private String callerName = "Flick User";
    private String callerHandle = "";
    private String callerAvatar = "";
    private BroadcastReceiver dismissReceiver;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureLockScreenFlags();
        extractExtras(getIntent());

        if (callId.isEmpty() || FlickCallManager.isCallTerminated(this, callId)) {
            finish();
            return;
        }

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
        setContentView(buildUi());
    }

    @Override
    protected void onDestroy() {
        if (dismissReceiver != null) {
            try {
                unregisterReceiver(dismissReceiver);
            } catch (Throwable ignored) {}
            dismissReceiver = null;
        }
        super.onDestroy();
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
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(Color.parseColor("#0A0A0A"));
        int pad = dp(28);
        root.setPadding(pad, dp(72), pad, dp(56));

        TextView badge = new TextView(this);
        badge.setText("video".equals(callType) ? "FLICK VIDEO CALL" : "FLICK VOICE CALL");
        badge.setTextColor(Color.parseColor("#C5E863"));
        badge.setTextSize(12);
        badge.setTypeface(null, Typeface.BOLD);
        badge.setLetterSpacing(0.12f);
        root.addView(badge);

        View spacerTop = new View(this);
        LinearLayout.LayoutParams topLp = new LinearLayout.LayoutParams(1, dp(40));
        root.addView(spacerTop, topLp);

        // Initials avatar circle
        TextView avatar = new TextView(this);
        String initial = callerName.isEmpty() ? "F" : callerName.substring(0, 1).toUpperCase();
        avatar.setText(initial);
        avatar.setTextColor(Color.parseColor("#0A0A0A"));
        avatar.setTextSize(42);
        avatar.setTypeface(null, Typeface.BOLD);
        avatar.setGravity(Gravity.CENTER);
        GradientDrawable avatarBg = new GradientDrawable();
        avatarBg.setShape(GradientDrawable.OVAL);
        avatarBg.setColor(Color.parseColor("#C5E863"));
        avatar.setBackground(avatarBg);
        root.addView(avatar, new LinearLayout.LayoutParams(dp(116), dp(116)));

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
        nameLp.topMargin = dp(24);
        root.addView(nameView, nameLp);

        TextView subView = new TextView(this);
        subView.setText(callerHandle.isEmpty() ? "Incoming call…" : "@" + callerHandle.replaceFirst("^@", "") + " · Calling…");
        subView.setTextColor(Color.parseColor("#A1A1AA"));
        subView.setTextSize(15);
        subView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        subLp.topMargin = dp(8);
        root.addView(subView, subLp);

        View flex = new View(this);
        root.addView(flex, new LinearLayout.LayoutParams(1, 0, 1f));

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams actionsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        actions.setLayoutParams(actionsLp);

        Button declineBtn = makeRoundButton("Decline", "#F43F5E", Color.WHITE);
        declineBtn.setOnClickListener(v -> handleAction("decline"));
        LinearLayout.LayoutParams dLp = new LinearLayout.LayoutParams(0, dp(60), 1f);
        dLp.rightMargin = dp(12);
        actions.addView(declineBtn, dLp);

        Button answerBtn = makeRoundButton("Answer", "#10B981", Color.WHITE);
        answerBtn.setOnClickListener(v -> handleAction("answer"));
        LinearLayout.LayoutParams aLp = new LinearLayout.LayoutParams(0, dp(60), 1f);
        aLp.leftMargin = dp(12);
        actions.addView(answerBtn, aLp);

        root.addView(actions);
        return root;
    }

    private Button makeRoundButton(String text, String bgHex, int textColor) {
        Button btn = new Button(this);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextSize(16);
        btn.setTypeface(null, Typeface.BOLD);
        btn.setTextColor(textColor);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(18));
        bg.setColor(Color.parseColor(bgHex));
        btn.setBackground(bg);
        return btn;
    }

    private void handleAction(String action) {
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
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                    if (km != null && km.isKeyguardLocked()) {
                        km.requestDismissKeyguard(this, null);
                    }
                } catch (Throwable ignored) {}
            }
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

    private int dp(int val) {
        return Math.round(val * getResources().getDisplayMetrics().density);
    }
}
