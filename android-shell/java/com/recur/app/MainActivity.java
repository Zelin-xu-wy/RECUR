package com.recur.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.os.VibrationEffect;
import android.os.VibrationAttributes;
import android.media.AudioManager;
import android.hardware.input.InputManager;
import android.view.InputDevice;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {

    private static final String TAG = "RECUR_WEB";
    private static final String BASE_URL = "https://app.local/index.html";

    // ---------- 学习专注勿扰（study focus DND） ----------
    private static final String PREF_STUDY = "recur_study_focus";
    private static final String KEY_PREV_FILTER = "prev_filter";
    private static final String KEY_ACTIVE = "active";

    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_CAMERA_PERM = 1002;
    private static final int REQ_MEDIA_PERM = 1003;
    private static final int REQ_NOTIF_PERM = 1004;

    // ---------- 触感（X 轴线性马达 qcom-hv-haptics，InputDevice id=5）场景规格 ----------
    // 2026-12-31 修复：系统 ringer=silent 曾导致 haptic() 直接返回 silent 完全不振（最近振动记录为空）；
    // 触感反馈不应被静音模式拦截。同时不再只依赖系统默认 Vibrator/predefined，改为按场景下发
    // oneShot/waveform（强度 1..255 + 毫秒级时长/节奏）到 InputDevice 线性马达通道，并带 USAGE_TOUCH；
    // 驱动不支持时再回退 prebaked 原语。与前端 src/ui/haptics.ts 的 HAPTIC_SPECS 同步。
    private static final class HapticSpec {
        /** 预定义原语 id（VibrationEffect.EFFECT_*）；-1 表示不用预定义 */
        final int predefinedId;
        /** oneShot 时长 ms / 强度 1..255 */
        final long durationMs;
        final int amplitude;
        /** waveform 节奏表与强度表（长度必须相等；null 表示用 oneShot） */
        final long[] timings;
        final int[] amplitudes;
        HapticSpec(int predef, long dur, int amp) {
            this(predef, dur, amp, null, null);
        }
        HapticSpec(int predef, long dur, int amp, long[] t, int[] a) {
            predefinedId = predef;
            durationMs = dur;
            amplitude = amp;
            timings = t;
            amplitudes = a;
        }
    }

    // EFFECT_CLICK=0 / DOUBLE_CLICK=1 / TICK=2 / HEAVY_CLICK=5 / THUD=6 / POP=7
    private static final Map<String, HapticSpec> HAPTICS = new HashMap<>();
    static {
        // 短促跟手：tap/toggle/segment/nav/flip/sheet 用 oneShot；correct/wrong/complete 用双/三脉冲波形
        HAPTICS.put("tap", new HapticSpec(0, 14, 150));
        HAPTICS.put("toggle", new HapticSpec(0, 18, 170));
        HAPTICS.put("segment", new HapticSpec(2, 12, 135));
        HAPTICS.put("nav", new HapticSpec(2, 16, 120));
        HAPTICS.put("submit", new HapticSpec(5, 28, 210));
        HAPTICS.put("correct", new HapticSpec(7, 36, 190,
                new long[]{0, 18, 18, 18}, new int[]{0, 180, 0, 220}));
        HAPTICS.put("wrong", new HapticSpec(6, 52, 180,
                new long[]{0, 28, 36, 24}, new int[]{0, 210, 0, 140}));
        HAPTICS.put("flip", new HapticSpec(2, 14, 130));
        HAPTICS.put("sheet", new HapticSpec(0, 18, 150));
        HAPTICS.put("complete", new HapticSpec(1, 48, 210,
                new long[]{0, 16, 16, 16, 16, 16}, new int[]{0, 160, 0, 190, 0, 230}));
    }

    private WebView webView;
    private File voiceDir;
    private boolean pageReady = false;
    private String pendingRoute = null;

    // ---------- file chooser state ----------
    private ValueCallback<Uri[]> fileChooserCallback;
    private WebChromeClient.FileChooserParams fileChooserParams;
    private Uri captureUri;

    // ---------- getUserMedia permission state ----------
    private PermissionRequest pendingPermissionRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView.setWebContentsDebuggingEnabled(true);

        // 全屏铺满挖孔区：Android 15 默认 shortEdges 会在横屏把挖孔整条涂黑（手机横屏左侧 ~40dp 黑边）。
        // 用 ALWAYS 让窗口画进挖孔，页面再用 --safe-left/--safe-right 把顶栏/正文/底部栏避让到摄像头外。
        try {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            if (Build.VERSION.SDK_INT >= 30) {
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            } else if (Build.VERSION.SDK_INT >= 28) {
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            }
            getWindow().setAttributes(lp);
        } catch (Throwable e) {
            Log.d(TAG, "cutout mode unavailable: " + e);
        }

        voiceDir = getExternalFilesDir("voice");
        if (voiceDir == null) {
            voiceDir = new File(getFilesDir(), "voice");
        }
        voiceDir.mkdirs();

        webView = new WebView(this);
        configureWebView(webView);
        setContentView(webView);
        applyLightSystemBars();

        // Edge-to-edge（Android 15+ 强制）：把 systemBars + 挖孔 insets 注入页面 CSS 变量 --safe-top/right/bottom/left（单位 dp→CSS px）
        // 页面按这些变量给顶栏/底栏/侧栏留白，避免状态栏与手势条压住内容。
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);
        getWindow().getDecorView().setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                int t, b, l, r;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets in = insets.getInsets(
                            WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    t = in.top;
                    b = in.bottom;
                    l = in.left;
                    r = in.right;
                } else {
                    t = insets.getSystemWindowInsetTop();
                    b = insets.getSystemWindowInsetBottom();
                    l = insets.getSystemWindowInsetLeft();
                    r = insets.getSystemWindowInsetRight();
                }
                updateSafeInsets(t, b, l, r);
                return insets;
            }
        });
        // 兜底：有的 ROM 首次不会主动派发 insets，直接用 WindowMetrics 同步一次
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                WindowInsets wi = getWindowManager().getCurrentWindowMetrics().getWindowInsets();
                android.graphics.Insets in = wi.getInsetsIgnoringVisibility(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                updateSafeInsets(in.top, in.bottom, in.left, in.right);
            } catch (Throwable e) {
                Log.d(TAG, "windowMetrics insets unavailable: " + e);
            }
        }

        // 进程上次被杀时若勿扰仍开着，先恢复并清标记，避免通知被卡在静音（loadUrl 之前）
        restoreStaleStudyFocus();
        ensureNotificationChannels();

        loadForIntent(getIntent());

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            OnBackInvokedCallback backCb = new OnBackInvokedCallback() {
                @Override
                public void onBackInvoked() {
                    handleBack();
                }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCb);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView wv) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        wv.setWebViewClient(new ShellClient());
        wv.setWebChromeClient(new ShellChromeClient());
        wv.addJavascriptInterface(new NativeBridge(), "RECURNative");
    }

    private NotificationManager nm() {
        return (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    }

    /** 确保语音续播 / 学习提醒两条通知渠道存在（minSdk 26，渠道为必需）。 */
    private void ensureNotificationChannels() {
        NotificationManager n = nm();
        if (n == null) return;
        if (n.getNotificationChannel(AudioKeepService.CHANNEL_ID) == null) {
            NotificationChannel audio = new NotificationChannel(
                    AudioKeepService.CHANNEL_ID, "语音播放", NotificationManager.IMPORTANCE_LOW);
            audio.setDescription("语音后台续播常驻通知");
            n.createNotificationChannel(audio);
        }
        if (n.getNotificationChannel(ReminderReceiver.CHANNEL_ID) == null) {
            NotificationChannel rem = new NotificationChannel(
                    ReminderReceiver.CHANNEL_ID, "学习提醒", NotificationManager.IMPORTANCE_DEFAULT);
            rem.setDescription("每日学习目标未达标提醒");
            n.createNotificationChannel(rem);
        }
    }

    /** onCreate loadUrl 之前调用：进程上次被杀时勿扰若仍开着，先恢复，避免通知被卡在静音 */
    private void restoreStaleStudyFocus() {
        SharedPreferences sp = getSharedPreferences(PREF_STUDY, MODE_PRIVATE);
        boolean active = sp.getBoolean(KEY_ACTIVE, false);
        if (!active) {
            Log.i(TAG, "StudyFocus restore stale active=false");
            return;
        }
        int prev = sp.getInt(KEY_PREV_FILTER, NotificationManager.INTERRUPTION_FILTER_ALL);
        int filterBefore = NotificationManager.INTERRUPTION_FILTER_UNKNOWN;
        boolean granted = false;
        int setFilter = NotificationManager.INTERRUPTION_FILTER_UNKNOWN;
        try {
            NotificationManager n = nm();
            if (n != null) {
                filterBefore = n.getCurrentInterruptionFilter();
                granted = n.isNotificationPolicyAccessGranted();
            }
            if (n != null && granted) {
                if (prev == NotificationManager.INTERRUPTION_FILTER_UNKNOWN) {
                    prev = NotificationManager.INTERRUPTION_FILTER_ALL;
                }
                n.setInterruptionFilter(prev);
                setFilter = prev;
            }
        } catch (Exception e) {
            Log.i(TAG, "StudyFocus restore stale active=true prev=" + prev + " error=" + e.getClass().getSimpleName());
        }
        sp.edit().putBoolean(KEY_ACTIVE, false).remove(KEY_PREV_FILTER).apply();
        Log.i(TAG, "StudyFocus restore stale active=true prev=" + prev + " filter=" + filterBefore
                + " granted=" + granted + " set=" + setFilter);
    }

    private String enterStudyFocusInternal() {
        NotificationManager n = nm();
        if (n == null) {
            Log.i(TAG, "StudyFocus enter unsupported: nm==null");
            return "unsupported";
        }
        if (!n.isNotificationPolicyAccessGranted()) {
            Log.i(TAG, "StudyFocus enter needs_permission");
            return "needs_permission";
        }
        try {
            SharedPreferences sp = getSharedPreferences(PREF_STUDY, MODE_PRIVATE);
            int before = n.getCurrentInterruptionFilter();
            if (!sp.getBoolean(KEY_ACTIVE, false)) {
                int prev = before;
                sp.edit().putInt(KEY_PREV_FILTER, prev).putBoolean(KEY_ACTIVE, true).apply();
                n.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_NONE);
                Log.i(TAG, "StudyFocus enter ok prev=" + prev + " filter=" + before + " set=NONE");
            } else {
                Log.i(TAG, "StudyFocus enter ok already-active filter=" + before);
            }
            return "ok";
        } catch (Exception e) {
            Log.i(TAG, "StudyFocus enter failed: " + e.getClass().getSimpleName());
            return "failed";
        }
    }

    private String exitStudyFocusInternal() {
        NotificationManager n = nm();
        SharedPreferences sp = getSharedPreferences(PREF_STUDY, MODE_PRIVATE);
        if (!sp.getBoolean(KEY_ACTIVE, false)) {
            Log.i(TAG, "StudyFocus exit ok not-active");
            return "ok";
        }
        int prev = sp.getInt(KEY_PREV_FILTER, NotificationManager.INTERRUPTION_FILTER_ALL);
        int filterBefore = NotificationManager.INTERRUPTION_FILTER_UNKNOWN;
        try {
            if (n != null && n.isNotificationPolicyAccessGranted()) {
                filterBefore = n.getCurrentInterruptionFilter();
                if (prev == NotificationManager.INTERRUPTION_FILTER_UNKNOWN) {
                    prev = NotificationManager.INTERRUPTION_FILTER_ALL;
                }
                n.setInterruptionFilter(prev);
            }
        } catch (Exception ignored) {
        }
        sp.edit().putBoolean(KEY_ACTIVE, false).remove(KEY_PREV_FILTER).apply();
        Log.i(TAG, "StudyFocus exit ok prev=" + prev + " filter=" + filterBefore + " set=" + prev);
        return "ok";
    }

    private float safeTop = 0, safeBottom = 0, safeLeft = 0, safeRight = 0;
    private boolean safeInjected = false;

    /** 浅色主题：状态栏/导航条图标用深色（否则白色时间电量在浅底上几乎看不见）。 */
    private void applyLightSystemBars() {
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController c = getWindow().getInsetsController();
                if (c == null) c = getWindow().getDecorView().getWindowInsetsController();
                if (c != null) {
                    int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    c.setSystemBarsAppearance(light, light);
                }
            } else {
                int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                getWindow().getDecorView().setSystemUiVisibility(flags);
            }
            Log.d(TAG, "light system bars applied");
        } catch (Throwable e) {
            Log.d(TAG, "light system bars failed: " + e);
        }
    }

    /** 收到系统栏 insets（px）→ 换算 dp → 注入页面 CSS 变量。 */
    private void updateSafeInsets(int topPx, int bottomPx, int leftPx, int rightPx) {
        float d = getResources().getDisplayMetrics().density;
        float t = Math.round(topPx / d), b = Math.round(bottomPx / d), l = Math.round(leftPx / d), r = Math.round(rightPx / d);
        if (t == safeTop && b == safeBottom && l == safeLeft && r == safeRight) return;
        safeTop = t;
        safeBottom = b;
        safeLeft = l;
        safeRight = r;
        Log.d(TAG, "safe insets dp t=" + (int) t + " b=" + (int) b + " l=" + (int) l + " r=" + (int) r);
        injectSafeInsets();
    }

    /** 把当前 safe insets 写入页面（页面重载后需重注入）。 */
    private void injectSafeInsets() {
        if (webView == null) return;
        // onApplyWindowInsets 可能在文档还没建立时触发（document.documentElement 为 null）→ 不能直接 .style，
        // 否则控制台报 Uncaught TypeError；这里加 null 守卫 + 最多重试 20×60ms。
        String vals = "var t='" + (int) safeTop + "px',b='" + (int) safeBottom + "px',l='" + (int) safeLeft + "px',r='" + (int) safeRight + "px';";
        String js = "(function(){var n=0;(function go(){var d=document.documentElement;"
                + "if(!d||!d.style){if(n++<20){setTimeout(go,60);}return;}"
                + vals
                + "var s=d.style;"
                + "s.setProperty('--safe-top',t);"
                + "s.setProperty('--safe-bottom',b);"
                + "s.setProperty('--safe-left',l);"
                + "s.setProperty('--safe-right',r);"
                + "d.setAttribute('data-shell-insets','1');"
                + "try{window.dispatchEvent(new Event('resize'));}catch(e){}"
                + "})();})();";
        webView.evaluateJavascript(js, null);
        safeInjected = true;
    }

    private void loadForIntent(Intent intent) {
        String route = null;
        if (intent != null) {
            route = intent.getStringExtra("route");
        }
        if (route != null) {
            route = route.trim();
        }
        if (route == null || route.length() == 0) {
            if (!pageReady) {
                webView.loadUrl(BASE_URL);
            }
            return;
        }
        String safe = route.replaceAll("[^A-Za-z-]", "");
        if (pageReady) {
            Log.d(TAG, "navigate " + safe);
            webView.evaluateJavascript(
                "try{window.postMessage({type:'recur:cmd',cmd:'navigate',to:'" + safe + "'},'*');}catch(e){}", null);
        } else {
            pendingRoute = safe;
            Log.d(TAG, "loadUrl " + BASE_URL + "#" + safe);
            webView.loadUrl(BASE_URL + "#" + safe);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        loadForIntent(intent);
    }

    private void handleBack() {
        if (webView == null) {
            finish();
            return;
        }
        // SPA 路由/弹层都走 History API；Android WebView 的 canGoBack() 对 pushState 条目不可靠，
        // 统一交给 Web 侧 __recurBack() 决策：弹层/非根页由前端退栈并播返回音效+短震，根页返回 "exit" 才退出壳层。
        webView.evaluateJavascript(
                "(function(){try{return (window.__recurBack && window.__recurBack()) || 'exit';}catch(e){return 'exit';}})()",
                value -> {
                    if (value != null && value.contains("handled")) return;
                    finish();
                });
    }

    @Override
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onDestroy() {
        // 退出 Activity 时务必恢复通知，避免壳层销毁后系统还在勿扰（try/catch 不抛）
        try {
            exitStudyFocusInternal();
        } catch (Exception ignored) {
        }
        // 壳层销毁时兜底停掉语音续播服务，避免常驻通知 / wakelock 残留
        try {
            stopService(new Intent(this, AudioKeepService.class));
        } catch (Throwable ignored) {
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    // ---------- WebView chrome client: console + file chooser + permission ----------

    private class ShellChromeClient extends WebChromeClient {
        @Override
        public boolean onConsoleMessage(ConsoleMessage cm) {
            Log.d(TAG, cm.message() + " [line " + cm.lineNumber() + ":" + cm.sourceId() + "]");
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            // 上一次回调若仍挂着，必须先喂 null，避免 input 永久挂起
            if (fileChooserCallback != null) {
                fileChooserCallback.onReceiveValue(null);
            }
            fileChooserCallback = callback;
            fileChooserParams = params;
            launchFileChooser();
            return true;
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            boolean needAudio = false;
            boolean needVideo = false;
            for (String res : request.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) needAudio = true;
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) needVideo = true;
            }
            ArrayList<String> needed = new ArrayList<String>();
            if (needVideo) needed.add(Manifest.permission.CAMERA);
            if (needAudio) needed.add(Manifest.permission.RECORD_AUDIO);

            boolean granted = true;
            for (String p : needed) {
                if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) granted = false;
            }
            if (granted) {
                request.grant(request.getResources());
            } else {
                pendingPermissionRequest = request;
                requestPermissions(needed.toArray(new String[0]), REQ_MEDIA_PERM);
            }
        }
    }

    /** 组装系统选择器：拍照（EXTRA_INITIAL_INTENTS）+ 相册/文件（GET_CONTENT）。 */
    private void launchFileChooser() {
        WebChromeClient.FileChooserParams params = fileChooserParams;
        if (params == null) return;

        String[] accept = params.getAcceptTypes();
        if (accept == null) accept = new String[0];
        boolean imageOnly = accept.length > 0;
        boolean hasImage = false;
        for (String a : accept) {
            if (a == null) continue;
            if (a.startsWith("image/")) hasImage = true;
            else imageOnly = false;
        }

        // 相册 / 文件选择
        Intent content = new Intent(Intent.ACTION_GET_CONTENT);
        content.addCategory(Intent.CATEGORY_OPENABLE);
        String mime = imageOnly ? "image/*" : "*/*";
        if (hasImage && !imageOnly) mime = "*/*";
        content.setType(mime);
        if (accept.length > 0) {
            content.putExtra(Intent.EXTRA_MIME_TYPES, accept);
        }
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            content.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }

        ArrayList<Intent> extraIntents = new ArrayList<Intent>();

        // 拍照入口：仅在 capture 启用或 accept 指向图片时加入
        boolean wantCamera = params.isCaptureEnabled() || hasImage;
        if (wantCamera) {
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                captureUri = createCaptureUri();
                if (captureUri != null) {
                    capture.putExtra(MediaStore.EXTRA_OUTPUT, captureUri);
                    extraIntents.add(capture);
                }
            } else {
                // 先申请相机权限；本轮选择器不带拍照入口，授权后重建选择器
                requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM);
            }
        }

        CharSequence title = params.getTitle();
        Intent chooser = Intent.createChooser(content, title != null ? title : "选择文件");
        if (!extraIntents.isEmpty()) {
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toArray(new Intent[0]));
        }
        try {
            startActivityForResult(chooser, REQ_FILE_CHOOSER);
        } catch (Exception e) {
            Log.e(TAG, "file chooser launch failed: " + e);
            finishFileChooser(null);
        }
    }

    /** Q+ 写 MediaStore.Images 拿 content://；<Q 用应用私有外部目录 file://。 */
    private Uri createCaptureUri() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Images.Media.DISPLAY_NAME, "recur_capture_" + System.currentTimeMillis() + ".jpg");
                v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/RECUR");
                return getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            }
            File dir = getExternalFilesDir("capture");
            if (dir == null) dir = getFilesDir();
            dir.mkdirs();
            File f = new File(dir, "capture_" + System.currentTimeMillis() + ".jpg");
            return Uri.fromFile(f);
        } catch (Throwable e) {
            Log.e(TAG, "capture uri failed: " + e);
            return null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_FILE_CHOOSER) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        Uri[] results = null;
        if (resultCode == RESULT_OK) {
            ArrayList<Uri> list = new ArrayList<Uri>();
            if (data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    for (int i = 0; i < n; i++) {
                        Uri u = data.getClipData().getItemAt(i).getUri();
                        if (u != null) list.add(u);
                    }
                } else if (data.getData() != null) {
                    list.add(data.getData());
                }
            }
            // 拍照走 EXTRA_OUTPUT：结果在我们插入的 captureUri 上
            if (list.isEmpty() && captureUri != null) {
                list.add(captureUri);
            }
            if (!list.isEmpty()) results = list.toArray(new Uri[0]);
        }
        finishFileChooser(results);
    }

    /** 无论成功失败都回调 input；null 表示取消。 */
    private void finishFileChooser(Uri[] results) {
        ValueCallback<Uri[]> cb = fileChooserCallback;
        fileChooserCallback = null;
        fileChooserParams = null;
        captureUri = null;
        if (cb != null) cb.onReceiveValue(results);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        switch (requestCode) {
            case REQ_CAMERA_PERM:
                // 权限回来了：重建选择器（授权则带拍照入口，未授权则仅相册）
                if (fileChooserCallback != null) launchFileChooser();
                break;
            case REQ_MEDIA_PERM:
                grantOrDenyPendingRequest();
                break;
            case REQ_NOTIF_PERM:
                // 通知权限结果：JS 下次调 scheduleReminder 时按返回值自行判断，这里不阻塞
                break;
            default:
                super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        }
    }

    private void grantOrDenyPendingRequest() {
        PermissionRequest req = pendingPermissionRequest;
        pendingPermissionRequest = null;
        if (req == null) return;
        boolean ok = true;
        for (String r : req.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)
                    && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                ok = false;
            }
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)
                    && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                ok = false;
            }
        }
        if (ok) req.grant(req.getResources());
        else req.deny();
    }

    // ---------- JS 桥 window.RECURNative ----------

    /**
     * 注意：@JavascriptInterface 方法跑在 WebView  binder 后台线程，
     * 碰主线程 API（剪贴板/Toast）要切回主线程。
     */
    private class NativeBridge {

        /** 1.3.0 端侧模型桥（路径 B 独立进程）；方法委托到 LocalModelBridge */
        private final LocalModelBridge localModel = new LocalModelBridge(MainActivity.this);

        @JavascriptInterface
        public String localModelStatus() {
            return localModel.localModelStatus();
        }

        @JavascriptInterface
        public String localModelLoad(String optsJson) {
            return localModel.localModelLoad(optsJson);
        }

        @JavascriptInterface
        public String localModelChat(String payloadJson, int timeoutMs) {
            return localModel.localModelChat(payloadJson, timeoutMs);
        }

        @JavascriptInterface
        public String localModelUnload() {
            return localModel.localModelUnload();
        }

        @JavascriptInterface
        public String localModelCancel() {
            return localModel.localModelCancel();
        }

        @JavascriptInterface
        public String getClipboard() {
            final String[] out = {""};
            final CountDownLatch latch = new CountDownLatch(1);
            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override
                public void run() {
                    try {
                        ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                        if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null) {
                            CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this);
                            if (t != null) out[0] = t.toString();
                        }
                    } catch (Throwable e) {
                        Log.d(TAG, "clipboard read failed: " + e);
                    } finally {
                        latch.countDown();
                    }
                }
            });
            try {
                latch.await(1500, TimeUnit.MILLISECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            return out[0];
        }

        @JavascriptInterface
        public String saveTextFile(String name, String content) {
            String safe = sanitizeFileName(name);
            try {
                String saved;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "ERR:insert-failed";
                    OutputStream os = getContentResolver().openOutputStream(uri);
                    if (os == null) return "ERR:open-output-failed";
                    writeStream(os, content);
                    saved = uri.toString();
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) return "ERR:no-public-dir";
                    dir.mkdirs();
                    File f = new File(dir, safe);
                    FileOutputStream fos = new FileOutputStream(f);
                    writeStream(fos, content);
                    saved = f.getAbsolutePath();
                }
                postToast("已保存: " + safe);
                return saved;
            } catch (Throwable e) {
                Log.e(TAG, "saveTextFile failed: " + e);
                return "ERR:" + e.getClass().getSimpleName();
            }
        }

        @JavascriptInterface
        public String httpPost(String url, String headersJson, String body) {
            return httpPostTimeout(url, headersJson, body, 15000);
        }

        /** 1.2.0：带超时的 POST（多模态 OCR 图片请求给 60s；普通请求仍走 httpPost 15s） */
        @JavascriptInterface
        public String httpPostTimeout(String url, String headersJson, String body, int timeoutMs) {
            int t = timeoutMs < 5000 ? 5000 : timeoutMs;
            HttpURLConnection conn = null;
            try {
                if (url == null || url.trim().length() == 0) return "ERR:empty-url";
                URL u = new URL(url.trim());
                conn = (HttpURLConnection) u.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(t);
                conn.setReadTimeout(t);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                conn.setRequestProperty("Accept", "application/json");

                if (headersJson != null && headersJson.trim().length() > 0) {
                    JSONObject headers = new JSONObject(headersJson);
                    Iterator<String> it = headers.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        conn.setRequestProperty(k, headers.optString(k, ""));
                    }
                }
                if (body != null) {
                    OutputStream os = conn.getOutputStream();
                    os.write(body.getBytes(StandardCharsets.UTF_8));
                    os.flush();
                    os.close();
                }
                int code = conn.getResponseCode();
                InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                String resp = readAll(is);
                if (code >= 200 && code < 300) return resp;
                // 错误信息只带状态码与消息，不回显敏感 header
                return "ERR:" + code + " " + conn.getResponseMessage();
            } catch (Throwable e) {
                Log.e(TAG, "httpPost failed: " + e);
                return "ERR:" + e.getClass().getSimpleName();
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        @JavascriptInterface
        public String getDeviceInfo() {
            JSONObject o = new JSONObject();
            try {
                o.put("brand", Build.BRAND);
                o.put("model", Build.MODEL);
                o.put("release", Build.VERSION.RELEASE);
                o.put("sdk", Build.VERSION.SDK_INT);
            } catch (Throwable ignored) {
            }
            return o.toString();
        }

        @JavascriptInterface
        public String enterStudyFocus() {
            return enterStudyFocusInternal();
        }

        @JavascriptInterface
        public String exitStudyFocus() {
            return exitStudyFocusInternal();
        }

        // ---------- Kiosk（公开版已移除 Device Owner 组件） ----------
        // 对外开源版不注册 DeviceAdminReceiver，也不附带 Device Owner/Lock Task 实现；
        // 自用 DO 配置保存在独立私有目录（不随仓库分发）。以下桥方法保留为无副作用降级桩，
        // 让 Web 侧 kiosk.ts 得到明确 reason，不抛错、不请求任何系统管理权限。

        private static final String KIOSK_DISABLED_JSON =
                "{\"ok\":false,\"deviceOwner\":false,\"lockTaskActive\":false,"
                + "\"reason\":\"device_owner_disabled_in_public_build\"}";

        @JavascriptInterface
        public String kioskStatus() {
            return KIOSK_DISABLED_JSON;
        }

        @JavascriptInterface
        public String enterStudyMode() {
            return KIOSK_DISABLED_JSON;
        }

        @JavascriptInterface
        public String exitStudyMode() {
            return KIOSK_DISABLED_JSON;
        }

        /** 打开系统「勿扰权限」授权页；无返回值。JS 桥方法跑在后台线程，startActivity 切回主线程 */
        @JavascriptInterface
        public void openNotificationPolicySettings() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        startActivity(new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS));
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        // ---------- 语音后台续播（D2） ----------

        /** 启动前台服务保持音频后台续播；返回 "ok" / "failed"。 */
        @JavascriptInterface
        public String startAudioKeep() {
            try {
                Intent svc = new Intent(MainActivity.this, AudioKeepService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
                Log.i(TAG, "AudioKeep started");
                return "ok";
            } catch (Throwable e) {
                Log.e(TAG, "startAudioKeep failed: " + e);
                return "failed";
            }
        }

        /** 停止语音续播服务；返回 "ok" / "failed"。 */
        @JavascriptInterface
        public String stopAudioKeep() {
            try {
                stopService(new Intent(MainActivity.this, AudioKeepService.class));
                Log.i(TAG, "AudioKeep stopped");
                return "ok";
            } catch (Throwable e) {
                Log.e(TAG, "stopAudioKeep failed: " + e);
                return "failed";
            }
        }

        // ---------- 学习提醒系统通知 ----------

        /**
         * 安排一条到点系统提醒。返回 "ok" / "needs_permission" / "failed"。
         * 非精确闹钟（setAndAllowWhileIdle），Doze 下仍会触发；不要求精确闹钟运行时授权。
         */
        @JavascriptInterface
        public String scheduleReminder(long atMillis, String title, String text, int id) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    return "needs_permission";
                }
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                if (am == null) return "failed";
                Intent ri = new Intent(MainActivity.this, ReminderReceiver.class);
                ri.putExtra(ReminderReceiver.EXTRA_TITLE, title);
                ri.putExtra(ReminderReceiver.EXTRA_TEXT, text);
                ri.putExtra(ReminderReceiver.EXTRA_ID, id);
                PendingIntent pi = PendingIntent.getBroadcast(MainActivity.this, id, ri,
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                                ? PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT);
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMillis, pi);
                Log.i(TAG, "Reminder scheduled id=" + id + " at=" + atMillis);
                return "ok";
            } catch (Throwable e) {
                Log.e(TAG, "scheduleReminder failed: " + e);
                return "failed";
            }
        }

        /** 取消指定 id 的提醒；返回 "ok" / "failed"。 */
        @JavascriptInterface
        public String cancelReminder(int id) {
            try {
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                Intent ri = new Intent(MainActivity.this, ReminderReceiver.class);
                PendingIntent pi = PendingIntent.getBroadcast(MainActivity.this, id, ri,
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                                ? PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT);
                if (am != null) am.cancel(pi);
                pi.cancel();
                Log.i(TAG, "Reminder canceled id=" + id);
                return "ok";
            } catch (Throwable e) {
                Log.e(TAG, "cancelReminder failed: " + e);
                return "failed";
            }
        }

        // ---------- 触感（X 轴线性马达） ----------

        /** 解析到的振动通道：优先 InputDevice 上的 VIBRATOR 类设备（如 qcom-hv-haptics），系统 Vibrator 兜底。 */
        private static final class ResolvedVibrator {
            final Vibrator vibrator;
            final String source;
            final String deviceName;
            final int deviceId;
            ResolvedVibrator(Vibrator v, String s, String n, int id) {
                vibrator = v;
                source = s;
                deviceName = n;
                deviceId = id;
            }
        }

        /**
         * 遍历 InputManager 设备表，找暴露 vibrator 的 InputDevice（名称含 haptics/vibrator 优先）；
         * 找不到再退回系统 VIBRATOR_SERVICE。返回 null 表示两条通道都不可用。
         */
        private ResolvedVibrator resolveHapticVibrator() {
            ResolvedVibrator fallback = null;
            try {
                InputManager im = (InputManager) getSystemService(Context.INPUT_SERVICE);
                if (im != null) {
                    int[] ids = im.getInputDeviceIds();
                    for (int id : ids) {
                        InputDevice dev = im.getInputDevice(id);
                        if (dev == null) continue;
                        String rawName = dev.getName();
                        String name = rawName == null ? "" : rawName.toLowerCase(Locale.ROOT);
                        Vibrator dv = null;
                        if (Build.VERSION.SDK_INT >= 33) {
                            try {
                                VibratorManager vm = dev.getVibratorManager();
                                if (vm != null) dv = vm.getDefaultVibrator();
                            } catch (Throwable ignored) {
                                /* 该设备无 VibratorManager */
                            }
                        }
                        if (dv == null) {
                            try { dv = dev.getVibrator(); } catch (Throwable ignored) {
                                /* 旧版 / 无输入马达 */
                            }
                        }
                        if (dv == null) continue;
                        boolean has = false;
                        try { has = dv.hasVibrator(); } catch (Throwable ignored) {
                        }
                        if (!has) continue;
                        ResolvedVibrator rv = new ResolvedVibrator(dv, "input-device", rawName, id);
                        boolean nameMatch = name.contains("haptics") || name.contains("vibrator");
                        if (nameMatch) return rv;
                        if (fallback == null) fallback = rv;
                    }
                }
            } catch (Throwable e) {
                Log.e(TAG, "resolve input vibrator failed: " + e);
            }
            if (fallback != null) return fallback;
            Vibrator sys = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (sys != null) {
                boolean has = false;
                try { has = sys.hasVibrator(); } catch (Throwable ignored) {
                }
                if (has) return new ResolvedVibrator(sys, "system", "system", -1);
            }
            return null;
        }

        /**
         * 触发一次场景触感。返回 JSON：{ok, mode, reason?, source, deviceName, deviceId}。
         * mode: native / denied / unsupported / dnd / silent / system-haptics-off / unknown / error。
         * 本机仅接受预定义 prebaked 原语；全部短振，不做长振、不循环。
         */
        @JavascriptInterface
        public String haptic(String scene) {
            ResolvedVibrator rv = resolveHapticVibrator();
            if (rv == null) return hapticJson(false, "unsupported", "no-vibrator", null);
            try {
                if (checkSelfPermission(Manifest.permission.VIBRATE) != PackageManager.PERMISSION_GRANTED) {
                    return hapticJson(false, "denied", "no-vibrate-permission", rv);
                }
                // 注意：触感反馈不受 ringer=静音 / 勿扰影响（本机长期静音模式，旧逻辑在这里直接 return silent 导致从未振动）
                try {
                    int hapticOn = Settings.System.getInt(
                            getContentResolver(), Settings.System.HAPTIC_FEEDBACK_ENABLED, 1);
                    if (hapticOn == 0) {
                        return hapticJson(false, "system-haptics-off", "system-haptic-setting-disabled", rv);
                    }
                } catch (Throwable ignored) {
                    /* 读不到系统触感设置时不拦截 */
                }
                HapticSpec spec = HAPTICS.get(scene == null ? "" : scene);
                if (spec == null) return hapticJson(false, "unknown", "unknown-scene", rv);
                // 按场景生成波形：强度(1..255)+毫秒级时长/节奏直达 X 轴线性马达；
                // 本机实测 InputDevice waveform 通道被驱动接受（mapper Vibrating=true），统一走 waveform，
                // 构造失败才回落 prebaked 原语（系统 prebaked 在 Legacy HAL 上曾 ignored_unsupported）。
                VibrationEffect effect = null;
                String applied = "predefined";
                Throwable primaryErr = null;
                try {
                    long[] timings = spec.timings != null ? spec.timings : new long[]{0, Math.max(1, spec.durationMs)};
                    int[] amps = spec.amplitudes != null ? spec.amplitudes : new int[]{0, Math.max(1, Math.min(255, spec.amplitude))};
                    if (timings.length != amps.length) {
                        timings = new long[]{0, Math.max(1, spec.durationMs)};
                        amps = new int[]{0, Math.max(1, Math.min(255, spec.amplitude))};
                    }
                    effect = VibrationEffect.createWaveform(timings, amps, -1);
                    applied = "waveform";
                } catch (Throwable e) {
                    primaryErr = e;
                }
                if (effect == null) {
                    effect = VibrationEffect.createPredefined(spec.predefinedId);
                    applied = "predefined";
                }
                if (Build.VERSION.SDK_INT >= 33) {
                    VibrationAttributes attrs = new VibrationAttributes.Builder()
                            .setUsage(VibrationAttributes.USAGE_TOUCH)
                            .build();
                    rv.vibrator.vibrate(effect, attrs);
                } else {
                    rv.vibrator.vibrate(effect);
                }
                boolean ampCtrl = false;
                try { ampCtrl = rv.vibrator.hasAmplitudeControl(); } catch (Throwable ignored) {
                }
                Log.i(TAG, "haptic ok scene=" + scene + " effect=" + applied + " dur=" + spec.durationMs
                        + " amp=" + spec.amplitude + " ampCtrl=" + ampCtrl
                        + " source=" + rv.source + " device=" + rv.deviceName + " id=" + rv.deviceId
                        + (primaryErr != null ? " primaryErr=" + primaryErr : ""));
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("mode", "native");
                out.put("source", rv.source);
                out.put("deviceName", rv.deviceName);
                out.put("deviceId", rv.deviceId);
                out.put("effect", applied);
                out.put("durationMs", spec.durationMs);
                out.put("amplitude", spec.amplitude);
                out.put("amplitudeControl", ampCtrl);
                return out.toString();
            } catch (Throwable e) {
                Log.e(TAG, "haptic failed: " + e);
                return hapticJson(false, "error", e.getClass().getSimpleName(), rv);
            }
        }

        /** 查询触感可用性（不触发振动）：马达/来源/设备名/权限/勿扰/静音/系统触感开关。 */
        @JavascriptInterface
        public String hapticStatus() {
            JSONObject o = new JSONObject();
            try {
                ResolvedVibrator rv = resolveHapticVibrator();
                boolean vibrator = rv != null;
                boolean perm = checkSelfPermission(Manifest.permission.VIBRATE) == PackageManager.PERMISSION_GRANTED;
                boolean dnd = false;
                NotificationManager n = nm();
                if (n != null) {
                    dnd = n.getCurrentInterruptionFilter() == NotificationManager.INTERRUPTION_FILTER_NONE;
                }
                boolean silent = false;
                AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (am != null) silent = am.getRingerMode() == AudioManager.RINGER_MODE_SILENT;
                boolean systemOff = false;
                try {
                    systemOff = Settings.System.getInt(
                            getContentResolver(), Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) == 0;
                } catch (Throwable ignored) {
                    /* 读不到按未关闭处理 */
                }
                // 触感可用性只取决于马达/权限/系统触感总开关；静音与勿扰不拦触摸触感
                o.put("available", vibrator && perm && !systemOff);
                o.put("vibrator", vibrator);
                o.put("source", rv != null ? rv.source : "none");
                o.put("deviceName", rv != null ? rv.deviceName : "");
                o.put("deviceId", rv != null ? rv.deviceId : -1);
                o.put("perm", perm);
                o.put("dndMuted", dnd);
                o.put("ringerSilent", silent);
                o.put("systemHapticsOff", systemOff);
                boolean ampCtrl = false;
                try { if (rv != null) ampCtrl = rv.vibrator.hasAmplitudeControl(); } catch (Throwable ignored) {
                }
                o.put("amplitudeControl", ampCtrl);
                o.put("engine", "linear-x-waveform");
            } catch (Throwable e) {
                try {
                    o.put("available", false);
                    o.put("reason", e.getClass().getSimpleName());
                } catch (Throwable ignored) {
                }
            }
            return o.toString();
        }

        private String hapticJson(boolean ok, String mode, String reason, ResolvedVibrator rv) {
            JSONObject o = new JSONObject();
            try {
                o.put("ok", ok);
                o.put("mode", mode);
                if (reason != null) o.put("reason", reason);
                if (rv != null) {
                    o.put("source", rv.source);
                    o.put("deviceName", rv.deviceName);
                    o.put("deviceId", rv.deviceId);
                }
            } catch (Throwable ignored) {
            }
            return o.toString();
        }

        /** 申请通知运行时权限（Android 13+）；无返回值，系统弹窗。 */
        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
                    }
                }
            });
        }
    }

    private String sanitizeFileName(String name) {
        String n = name == null ? "" : name.trim();
        if (n.length() == 0) n = "recur-backup.json";
        // 防路径穿越：去掉目录段与非法字符
        n = n.replaceAll("[/\\\\:]", "_");
        if (n.contains("..")) n = n.replace("..", "_");
        if (n.length() > 120) n = n.substring(0, 120);
        return n;
    }

    private void writeStream(OutputStream os, String content) throws IOException {
        try {
            os.write((content == null ? "" : content).getBytes(StandardCharsets.UTF_8));
        } finally {
            try { os.close(); } catch (IOException ignored) { }
        }
    }

    private String readAll(InputStream is) throws IOException {
        if (is == null) return "";
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
        try { is.close(); } catch (IOException ignored) { }
        return bos.toString(StandardCharsets.UTF_8.name());
    }

    private void postToast(final String msg) {
        new Handler(Looper.getMainLooper()).post(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
            }
        });
    }

    private class ShellClient extends WebViewClient {
        @Override
        public void onPageFinished(WebView view, String url) {
            pageReady = true;
            // 页面重载会丢失 inline CSS 变量：每次加载完成都重新注入当前 safe insets
            injectSafeInsets();
            if (pendingRoute != null) {
                String r = pendingRoute;
                pendingRoute = null;
                Log.d(TAG, "post-load navigate " + r);
                webView.evaluateJavascript(
                    "try{window.postMessage({type:'recur:cmd',cmd:'navigate',to:'" + r + "'},'*');}catch(e){}", null);
            }
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String path = uri.getPath();
            if (path == null) {
                path = "/";
            }
            try {
                if (path.startsWith("/voice/") || path.equals("/voice")) {
                    return serveVoice(path, request.getRequestHeaders());
                }
                return serveAsset(path, request.getRequestHeaders());
            } catch (Exception e) {
                Log.e(TAG, "intercept failed for " + path, e);
                return notFound();
            }
        }
    }

    // ---------- assets inside APK ----------

    private WebResourceResponse serveAsset(String rawPath, Map<String, String> headers) {
        String rel = normalizePath(rawPath);
        if (rel == null) {
            return notFound();
        }
        String assetPath = "www/" + rel;
        try {
            InputStream in = getAssets().open(assetPath, AssetManager.ACCESS_STREAMING);
            String mime = mimeOf(assetPath);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Accept-Ranges", "bytes");
            return new WebResourceResponse(mime, encodingOf(mime), 200, "OK", h, in);
        } catch (IOException e) {
            Log.d(TAG, "asset 404: " + assetPath);
            return notFound();
        }
    }

    // ---------- external voice files ----------

    private WebResourceResponse serveVoice(String rawPath, Map<String, String> headers) throws IOException {
        String tail = rawPath.startsWith("/voice/") ? rawPath.substring("/voice/".length()) : "";
        String rel = normalizePath(tail);
        if (rel == null) {
            return notFound();
        }
        File f = new File(voiceDir, rel);
        if (!f.isFile()) {
            Log.d(TAG, "voice 404: " + f.getAbsolutePath());
            return notFound();
        }
        String mime = mimeOf(f.getName());
        long total = f.length();
        String range = findHeader(headers, "Range");

        if (range != null && range.toLowerCase(Locale.ROOT).startsWith("bytes=")) {
            String[] parts = range.substring(6).split("-");
            long start;
            long end;
            if (parts[0].isEmpty()) {
                long suffix = Long.parseLong(parts[1]);
                start = Math.max(0, total - suffix);
                end = total - 1;
            } else {
                start = Long.parseLong(parts[0]);
                end = (parts.length > 1 && !parts[1].isEmpty()) ? Long.parseLong(parts[1]) : total - 1;
            }
            if (start > end || start >= total) {
                return notFound();
            }
            if (end >= total) {
                end = total - 1;
            }
            long chunk = end - start + 1;

            FileInputStream fin = new FileInputStream(f);
            fin.skip(start);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
            h.put("Content-Length", String.valueOf(chunk));
            h.put("Accept-Ranges", "bytes");
            return new WebResourceResponse(mime, encodingOf(mime), 206, "Partial Content", h,
                    new LimitedInputStream(fin, chunk));
        }

        FileInputStream fin = new FileInputStream(f);
        Map<String, String> h = new HashMap<String, String>();
        h.put("Content-Length", String.valueOf(total));
        h.put("Accept-Ranges", "bytes");
        return new WebResourceResponse(mime, encodingOf(mime), 200, "OK", h, fin);
    }

    // ---------- helpers ----------

    private String normalizePath(String raw) {
        String p = URLDecoder.decode(raw, StandardCharsets.UTF_8);
        if (p == null || p.isEmpty() || p.equals("/")) {
            return "index.html";
        }
        if (p.startsWith("/")) {
            p = p.substring(1);
        }
        int q = p.indexOf('?');
        if (q >= 0) p = p.substring(0, q);
        int h = p.indexOf('#');
        if (h >= 0) p = p.substring(0, h);

        String[] parts = p.split("/");
        Deque<String> stack = new ArrayDeque<String>();
        for (String seg : parts) {
            if (seg.isEmpty() || seg.equals(".")) continue;
            if (seg.equals("..")) {
                if (stack.isEmpty()) return null;
                stack.removeLast();
            } else {
                stack.addLast(seg);
            }
        }
        if (stack.isEmpty()) return "index.html";
        return String.join("/", stack);
    }

    private String findHeader(Map<String, String> headers, String name) {
        if (headers == null) return null;
        for (Map.Entry<String, String> e : headers.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase(name)) {
                return e.getValue();
            }
        }
        return null;
    }

    private String mimeOf(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "application/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".otf")) return "font/otf";
        if (n.endsWith(".ttf")) return "font/ttf";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".wav")) return "audio/wav";
        if (n.endsWith(".txt") || n.endsWith(".csv")) return "text/plain";
        return "application/octet-stream";
    }

    private String encodingOf(String mime) {
        if (mime.startsWith("text/") || mime.equals("application/json")
                || mime.equals("application/javascript") || mime.equals("image/svg+xml")) {
            return "UTF-8";
        }
        return null;
    }

    private WebResourceResponse notFound() {
        Map<String, String> h = new HashMap<String, String>();
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", h,
                new ByteArrayInputStream(new byte[0]));
    }

    static class LimitedInputStream extends FilterInputStream {
        private long remaining;

        LimitedInputStream(InputStream in, long limit) {
            super(in);
            this.remaining = limit;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = super.read();
            if (b != -1) remaining--;
            return b;
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int n = super.read(buf, off, (int) Math.min(len, remaining));
            if (n > 0) remaining -= n;
            return n;
        }
    }
}
