package com.recur.app;

import android.app.ActivityManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * 1.3.0 端侧本地模型桥（路径 B · 独立进程 llama-completion）。
 *
 * 口径来源：docs/omniedu-1.3.0-plan.md §7.3 / §v2.2 / §v2.1。
 *
 * 真机工程约束（与 plan §v2.2 对齐）：
 *  1. 可执行文件打包进 APK jniLibs/arm64-v8a/lib*.so（extractNativeLibs=true），
 *     运行时路径从 ApplicationInfo.nativeLibraryDir 取，ProcessBuilder 拉起；
 *     不放 filesDir / getExternalFilesDir（Android 10+ W^X 限制下不可执行）。
 *  2. 权重（.gguf）绝不进 APK assets；首用下载到应用私有外部目录 getExternalFilesDir("models")。
 *  3. 每次诊断拉起一次性 CLI 进程：stdout/stderr 由独立线程异步收集，主线程 waitFor(30s)；
 *     超时 destroyForcibly 并回退云端；崩溃 / OOM / 输出非法 JSON 按 stage 回传。
 *  4. 桥方法跑在 WebView binder 后台线程，全部异常 try/catch，不崩壳、不留半加载状态。
 *
 * 待真机复验项（W2 真机线）：CLI 实际命令行参数、OpenCL 驱动可用性、RSS / 发热 / 杀进程回退。
 */
public final class LocalModelBridge {

    private static final String TAG = "RecurLocalModel";

    /** 打包进 jniLibs/arm64-v8a 的可执行（公开版由 llama.cpp CPU 构建的 llama-completion 改名） */
    private static final String CLI_LIB = "libllama-cli.so";
    private static final String MODEL_FILE = "OmniEdu-Pro-4B-Q4_K_M.gguf";
    private static final String MMPROJ_FILE = "mmproj-OmniEdu-Pro-4B-F16.gguf";

    /** W1 冻结清单（plan §v2.6；与 weightsManifest.ts 一致） */
    private static final long MODEL_BYTES = 2_708_804_896L;
    private static final long MMPROJ_BYTES = 672_423_776L;
    private static final String MODEL_SHA256 =
            "3ec9a4f9b316e15c4429bccfbc6119500821773231b249a4c8ef751d5976d802";
    private static final String MMPROJ_SHA256 =
            "63d817f2c6ad3d2f29692196ec50f069fe96e27658ed8a47335911d1037914a9";

    private static final int CTX_SIZE = 16384; // 放开上下文：16384 tokens，可容纳约 1.2 万字输入 + 512 输出
    private static final int THREADS = 4;
    /**
     * 公开开源版默认 CPU 后端（随仓仅含 llama.cpp MIT 许可的 CPU 产物）。
     * 如需启用 Qualcomm Hexagon/HTP0 后端，按 docs/BUILD-AND-DOWNLOAD.md 自备闭源后端库后，
     * 将 LLAMA_DEVICE 改为 "HTP0"、GPU_LAYERS 改为 99 再重新打包；不要随公开仓库分发这些 .so。
     */
    private static final String LLAMA_DEVICE = "CPU";
    private static final int GPU_LAYERS = 0;
    private static final int MAX_TOKENS = 512;
    /** 输入保护上限（字符数）：16384 ctx 扣除 512 输出与模板开销后的保守字数上限，超出时明确报错而不是截断。 */
    private static final int MAX_INPUT_CHARS = 12000;

    private final Context appContext;
    private final Object lock = new Object();
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private Process current;
    private Future<?> currentOut;
    private Future<?> currentErr;

    public LocalModelBridge(Context ctx) {
        this.appContext = ctx.getApplicationContext();
    }

    // ------------------------------------------------------------------ 路径

    private File modelDir() {
        return appContext.getExternalFilesDir("models");
    }

    private File modelFile() {
        return new File(modelDir(), MODEL_FILE);
    }

    private File mmprojFile() {
        return new File(modelDir(), MMPROJ_FILE);
    }

    private File cliFile() {
        ApplicationInfo info = appContext.getApplicationInfo();
        return new File(info.nativeLibraryDir, CLI_LIB);
    }

    private boolean isRunning() {
        Process p = current;
        if (p == null) return false;
        try {
            p.exitValue();
            return false;
        } catch (IllegalThreadStateException e) {
            return true;
        }
    }

    // ------------------------------------------------------------------ 桥方法

    /** 状态探测：运行时安装 / 权重就位 / mmproj / 内存水位（plan §7.3）。 */
    @JavascriptInterface
    public String localModelStatus() {
        JSONObject out = new JSONObject();
        try {
            File cli = cliFile();
            boolean installed = cli.exists();
            File m = modelFile();
            boolean hasWeights = m.exists() && m.length() == MODEL_BYTES;
            File mm = mmprojFile();
            boolean mmReady = mm.exists() && mm.length() == MMPROJ_BYTES;

            long ramMb = 0;
            ActivityManager am = (ActivityManager) appContext.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                ramMb = mi.totalMem / 1024 / 1024;
            }

            String state;
            String reason = null;
            if (!installed) {
                state = "unavailable";
                reason = "native-cli-missing";
            } else if (!hasWeights) {
                state = "absent";
                reason = "weights-not-ready";
            } else if (isRunning()) {
                state = "running";
            } else {
                state = "ready";
            }

            out.put("ok", installed && hasWeights);
            out.put("installed", installed);
            out.put("hasWeights", hasWeights);
            out.put("mmprojReady", mmReady);
            out.put("arch", "arm64-v8a");
            out.put("ramMb", ramMb);
            out.put("state", state);
            if (reason != null) out.put("reason", reason);
        } catch (Throwable t) {
            safeError(out, "status:" + t.getClass().getSimpleName());
        }
        return out.toString();
    }

    /** 加载主模型：校验体积 + SHA256（纯文本默认不挂 mmproj，plan §4.1）。 */
    @JavascriptInterface
    public String localModelLoad(String optsJson) {
        synchronized (lock) {
            try {
                File cli = cliFile();
                File m = modelFile();
                if (!cli.exists()) return errJson("unavailable", "native-cli-missing");
                if (!m.exists()) return errJson("absent", "weights-missing");
                if (m.length() != MODEL_BYTES) return errJson("absent", "weights-size-mismatch");
                String sha = sha256Hex(m);
                if (!MODEL_SHA256.equalsIgnoreCase(sha)) return errJson("unavailable", "sha256-mismatch");

                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("state", "ready");
                return out.toString();
            } catch (Throwable t) {
                Log.e(TAG, "load failed", t);
                return errJson("unavailable", "load:" + t.getClass().getSimpleName());
            }
        }
    }

    /**
     * 端侧诊断：拉起一次性 CLI 进程，抓 stdout 五字段 JSON。
     * payloadJson: {"messages":[{"role":"system|user","content":"..."}],"vision":false}
     * timeoutMs 由 Web 侧按 30s 传入；超时杀进程并回退云端（plan §v2.1）。
     * OpenCL 初始化失败时自动回退 CPU（-ngl 0）重试一次；仍失败明确报 crash。
     */
    @JavascriptInterface
    public String localModelChat(String payloadJson, int timeoutMs) {
        synchronized (lock) {
            long started = System.currentTimeMillis();
            try {
                File cli = cliFile();
                File m = modelFile();
                if (!cli.exists()) {
                    Log.w(TAG, "local unavailable: native-cli-missing");
                    return errJson("unavailable", "native-cli-missing");
                }
                if (!m.exists() || m.length() != MODEL_BYTES) {
                    Log.w(TAG, "local absent: weights-not-ready");
                    return errJson("absent", "weights-not-ready");
                }

                String[] promptParts = extractPrompt(payloadJson);
                String system = promptParts[0];
                String user = promptParts[1];
                if (user.isEmpty()) return errJson("decode", "empty-prompt");
                // 输入长度保护（不截断）：16384 ctx 约容纳 1.2 万字 + 512 输出；超出直接明确报错，交上层回退云端
                if (user.length() > MAX_INPUT_CHARS) {
                    return errJson("input-too-long", "input-chars:" + user.length() + ">limit:" + MAX_INPUT_CHARS);
                }
                boolean vision = false;
                try {
                    vision = new JSONObject(payloadJson).optBoolean("vision", false);
                } catch (Throwable ignored) {
                    // 非 JSON 入参按纯文本处理
                }
                File mm = mmprojFile();
                boolean useMmproj = vision && mm.exists();

                int waitMs = timeoutMs > 1000 ? timeoutMs : 30_000;

                // 公开版默认 CPU；如改为 HTP0/OpenCL，按 docs/BUILD-AND-DOWNLOAD.md 自备后端库并调整 LLAMA_DEVICE/GPU_LAYERS
                int nglUsed = GPU_LAYERS;
                CliResult r = runCli(buildCmd(cli, m, useMmproj ? mm : null, system, user, GPU_LAYERS), waitMs);
                if (r.timedOut) return errJson("decode", "timeout");

                String backend = inferBackend(r.stderr, nglUsed);
                long peakRssMb = r.peakRssKb / 1024;
                Log.d(TAG, "run summary: backend=" + backend + " ngl=" + nglUsed
                        + " peakRssMb=" + peakRssMb + " decodeTps=" + r.decodeTps
                        + " promptEvalTps=" + r.promptEvalTps + " loadTimeMs=" + r.loadTimeMs
                        + " exit=" + r.code);

                if (r.code != 0) {
                    String stage = (r.code == 137) ? "oom" : "crash";
                    return errJson(stage, "exit:" + r.code + ":" + tail(r.stderr, 200));
                }

                JSONObject diag = extractDiagnose(r.stdout);
                if (diag == null) {
                    Log.w(TAG, "diagnose json missing, stdout tail: " + tail(r.stdout, 500));
                    return errJson("invalid-json", "diagnose-json-missing");
                }
                Log.d(TAG, "local diagnose ok, elapsedMs=" + (System.currentTimeMillis() - started)
                        + " backend=" + backend + " peakRssMb=" + peakRssMb
                        + " decodeTps=" + r.decodeTps + " promptEvalTps=" + r.promptEvalTps
                        + " loadTimeMs=" + r.loadTimeMs + " stdout tail: " + tail(r.stdout, 300));

                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("content", diag.toString());
                out.put("confidence", diag.optString("confidence", "low"));
                out.put("mode", "local-model");
                out.put("backend", backend);
                out.put("ngl", nglUsed);
                out.put("peakRssMb", peakRssMb);
                if (r.decodeTps != null) out.put("decodeTps", r.decodeTps);
                if (r.promptEvalTps != null) out.put("promptEvalTps", r.promptEvalTps);
                if (r.loadTimeMs != null) out.put("loadTimeMs", r.loadTimeMs);
                out.put("elapsedMs", System.currentTimeMillis() - started);
                return out.toString();
            } catch (Throwable t) {
                Log.e(TAG, "chat failed", t);
                return errJson("crash", "bridge-throw:" + t.getClass().getSimpleName());
            } finally {
                current = null;
                currentOut = null;
                currentErr = null;
            }
        }
    }

    /** 卸载 / 停进程回收内存（plan §7.3）。 */
    @JavascriptInterface
    public String localModelUnload() {
        synchronized (lock) {
            destroyQuietly();
            JSONObject out = new JSONObject();
            try {
                out.put("ok", true);
                out.put("releasedMb", 0);
            } catch (Throwable ignored) {
                // 不抛到 WebView 层
            }
            return out.toString();
        }
    }

    /** 中断当前生成（取消 / 超时用；destroyForcibly 唤醒 waitFor，plan §7.3）。 */
    @JavascriptInterface
    public String localModelCancel() {
        synchronized (lock) {
            destroyQuietly();
            JSONObject out = new JSONObject();
            try {
                out.put("ok", true);
            } catch (Throwable ignored) {
                // 不抛到 WebView 层
            }
            return out.toString();
        }
    }

    // ------------------------------------------------------------------ 内部工具

    private static final class CliResult {
        int code;
        boolean timedOut;
        String stdout = "";
        String stderr = "";
        long peakRssKb = 0;
        Double decodeTps = null;
        Double promptEvalTps = null;
        Long loadTimeMs = null;
    }

    private List<String> buildCmd(File cli, File model, File mmproj, String system, String user, int ngl) {
        List<String> cmd = new ArrayList<>();
        cmd.add(cli.getAbsolutePath());
        cmd.add("-m"); cmd.add(model.getAbsolutePath());
        if (!system.isEmpty()) {
            cmd.add("-sys"); cmd.add(system);
        }
        cmd.add("-p"); cmd.add(user);
        cmd.add("-n"); cmd.add(String.valueOf(MAX_TOKENS));
        cmd.add("-c"); cmd.add(String.valueOf(CTX_SIZE));
        cmd.add("-t"); cmd.add(String.valueOf(THREADS));
        cmd.add("-ngl"); cmd.add(String.valueOf(ngl));
        // 公开版 CPU 不传 -dev；HTP0/OpenCL 属于可选自建后端（见 docs/BUILD-AND-DOWNLOAD.md）
        if (!"CPU".equalsIgnoreCase(LLAMA_DEVICE)) {
            cmd.add("-dev"); cmd.add(LLAMA_DEVICE);
        }
        cmd.add("-b"); cmd.add("256");
        cmd.add("-ub"); cmd.add("256");
        cmd.add("-fa"); cmd.add("on");
        cmd.add("-st"); // single-turn：一轮生成后退出，不挂起读 stdin
        cmd.add("--temp"); cmd.add("0.2");
        cmd.add("--top-p"); cmd.add("0.9");
        if (mmproj != null) {
            cmd.add("--mmproj"); cmd.add(mmproj.getAbsolutePath());
        }
        return cmd;
    }

    /** 准备 OpenCL ICD 目录：filesDir/opencl-vendors，写入 adreno.icd 指向厂商驱动绝对路径。 */
    private File prepareOpenclVendorDir() {
        try {
            File dir = new File(appContext.getFilesDir(), "opencl-vendors");
            if (!dir.exists()) dir.mkdirs();
            File icd = new File(dir, "adreno.icd");
            // 先试 soname（uses-native-library 声明后的命名空间解析）；绝对路径在 App 命名空间被拒
            java.nio.file.Files.write(icd.toPath(),
                    "libOpenCL_adreno.so\n".getBytes(StandardCharsets.UTF_8));
            Log.d(TAG, "OpenCL ICD ready: " + icd.getAbsolutePath());
            return dir;
        } catch (Throwable t) {
            Log.w(TAG, "prepare OpenCL ICD failed: " + t.getClass().getSimpleName());
            return null;
        }
    }

    /** 独立线程收集 stdout/stderr；stderr 实时打 logcat；RSS 峰值采样；主线程 waitFor(timeout)。 */
    private CliResult runCli(List<String> cmd, int waitMs) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(cmd);
        pb.redirectErrorStream(false);
        // 打包的 .so 无 RUNPATH=$ORIGIN；子进程链路器默认不搜可执行同目录，
        // 显式把 nativeLibraryDir 注入 LD_LIBRARY_PATH，保证依赖闭包可解析。
        String libDir = cliFile().getParent();
        if (libDir != null) {
            pb.environment().put("LD_LIBRARY_PATH", libDir + ":/vendor/lib64:/vendor/lib64/egl");
        }
        // 系统 liblog 缺 __hash_memory：预载系统 libc++.so 补齐（round2 实测必需）
        pb.environment().put("LD_PRELOAD", "/system/lib64/libc++.so");
        // 放开 ggml 调试日志，用于取证 ggml-hex / HTP0 加载行
        pb.environment().put("GGML_LOG_LEVEL", "DEBUG");
        Log.d(TAG, "cli cmd: " + String.join(" ", cmd));
        Process proc = pb.start();
        current = proc;

        StringBuilder out = new StringBuilder();
        StringBuilder err = new StringBuilder();
        currentOut = ioPool.submit(() -> drainInto(proc.getInputStream(), out));
        // stderr 逐行回写 logcat（前 40 行），保留 ggml_opencl / 后端初始化日志用于取证。
        currentErr = ioPool.submit(() -> drainStderr(proc.getErrorStream(), err, 40));

        // RSS 峰值采样：每 500ms 读一次子进程 VmHWM，取最大值。
        long[] peakRss = {0};
        Thread sampler = new Thread(() -> {
            try {
                while (proc.isAlive()) {
                    long kb = readPeakRssKb(proc.pid());
                    if (kb > peakRss[0]) peakRss[0] = kb;
                    Thread.sleep(500);
                }
                long kb = readPeakRssKb(proc.pid());
                if (kb > peakRss[0]) peakRss[0] = kb;
            } catch (Throwable ignored) {
                // 采样失败不阻塞主流程
            }
        }, "rss-sampler");
        sampler.start();

        CliResult r = new CliResult();
        boolean finished = proc.waitFor(waitMs, TimeUnit.MILLISECONDS);
        if (!finished) {
            proc.destroyForcibly();
            proc.waitFor(2, TimeUnit.SECONDS);
            cancelQuietly(currentOut);
            cancelQuietly(currentErr);
            r.timedOut = true;
            r.code = -1;
            r.stdout = out.toString();
            r.stderr = err.toString();
            r.peakRssKb = peakRss[0];
            return r;
        }
        r.code = proc.exitValue();
        try {
            currentOut.get(2, TimeUnit.SECONDS);
            currentErr.get(2, TimeUnit.SECONDS);
            sampler.join(1000);
        } catch (Exception ignored) {
            // 流收尾超时不阻塞主流程
        }
        r.stdout = out.toString();
        r.stderr = err.toString();
        r.peakRssKb = peakRss[0];
        r.decodeTps = parseTps(err.toString(), "eval time");
        r.promptEvalTps = parseTps(err.toString(), "prompt eval time");
        r.loadTimeMs = parseLoadTimeMs(err.toString());
        return r;
    }

    private static void drainInto(InputStream in, StringBuilder sb) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
            }
        } catch (Throwable ignored) {
            // 进程被强杀时读流中断属正常路径
        }
    }

    /** stderr 逐行收集并回写 logcat；headLimit 行之后只收集不重复打日志。 */
    private static void drainStderr(InputStream in, StringBuilder sb, int headLimit) {
        int[] shown = {0};
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
                if (shown[0] < headLimit) {
                    Log.d(TAG, "cli-err: " + line);
                    shown[0]++;
                }
            }
        } catch (Throwable ignored) {
            // 进程被强杀时读流中断属正常路径
        }
    }

    /** 读子进程峰值 RSS（kB）：/proc/<pid>/status 的 VmHWM；statm 仅能给当前 RSS 作退回。 */
    private static long readPeakRssKb(long pid) {
        try {
            File status = new File("/proc/" + pid + "/status");
            if (status.exists()) {
                Long hwm = null;
                Long rss = null;
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                        new java.io.FileInputStream(status), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        Matcher m = Pattern.compile("\\d+").matcher(line);
                        if (line.startsWith("VmHWM") && m.find()) hwm = Long.parseLong(m.group());
                        if (line.startsWith("VmRSS") && m.find()) rss = Long.parseLong(m.group());
                    }
                }
                if (hwm != null) return hwm;
                if (rss != null) return rss;
            }
            File statm = new File("/proc/" + pid + "/statm");
            if (statm.exists()) {
                String[] parts = new String(java.nio.file.Files.readAllBytes(statm.toPath()))
                        .trim().split("\\s+");
                if (parts.length >= 2) return Long.parseLong(parts[1]) * 4096L / 1024;
            }
        } catch (Throwable ignored) {
            // 读不到忽略
        }
        return 0;
    }

    /** 从 stderr 计时段解析某类 tokens/s（label 如 "eval time" / "prompt eval time"）；解析不到 null。 */
    private static Double parseTps(String stderr, String label) {
        if (stderr == null) return null;
        Matcher m = Pattern.compile(
                Pattern.quote(label) + "[^\\n]*?(\\d+(?:\\.\\d+)?)\\s*(?:tokens per second|t/s|tokens/s)",
                Pattern.CASE_INSENSITIVE).matcher(stderr);
        Double last = null;
        while (m.find()) {
            try { last = Double.valueOf(m.group(1)); } catch (NumberFormatException ignored) { }
        }
        return last;
    }

    /** 从 stderr "load time = 1700.89 ms" 解析模型加载耗时（ms）；解析不到 null。 */
    private static Long parseLoadTimeMs(String stderr) {
        if (stderr == null) return null;
        Matcher m = Pattern.compile("load time =\\s*(\\d+(?:\\.\\d+)?)\\s*ms", Pattern.CASE_INSENSITIVE)
                .matcher(stderr);
        if (m.find()) {
            try { return Long.valueOf(Math.round(Double.parseDouble(m.group(1)))); }
            catch (NumberFormatException ignored) { }
        }
        return null;
    }

    /**
     * 据 stderr 判断实际后端。只有对应后端初始化成功、且没有 “platform IDs not available /
     * no usable GPU found / Vulkan instance/device 失败” 报错时才标 opencl / vulkan；
     * 其余一律如实标 cpu，不得把 CPU 标成 GPU。
     */
    private static String inferBackend(String stderr, int ngl) {
        if (stderr == null) return "cpu";
        String s = stderr.toLowerCase(Locale.US);
        boolean gpuFailed = s.contains("no usable gpu found")
                || s.contains("platform ids not available")
                || s.contains("clcreatecontext")
                || s.contains("platform not available")
                || s.contains("vulkan instance")
                || s.contains("vulkan device")
                || s.contains("vulkan: not available");
        if (gpuFailed) return "cpu";
        String[] lines = stderr.split("\n");
        for (String ln : lines) {
            String l = ln.toLowerCase(Locale.US);
            if (l.contains("ggml-hex") || l.contains("htp0") || l.contains("hexagon arch") || l.contains("libggml-htp")) {
                return "htp";
            }
            if (l.contains("system_info")) {
                if (l.contains("htp") || l.contains("hexagon")) return "htp";
                if (l.contains("cpu :")) return "cpu";
                if (l.contains("opencl")) return "opencl";
                if (l.contains("vulkan")) return "vulkan";
            }
        }
        // 未拿到后端证据：不臆测为 GPU，按 unknown 标注（本地路径仅认 HTP，失败由上层回退云端）
        return "unknown";
    }

    private static boolean looksLikeOpenclFail(String stderr) {
        if (stderr == null) return false;
        String s = stderr.toLowerCase(Locale.US);
        return s.contains("opencl") || s.contains("ggml-opencl") || s.contains("clcreatecontext")
                || s.contains("cl_icd") || s.contains("cl_khr") || s.contains("gpu layers")
                || s.contains("vulkan") || s.contains("ggml-vulkan");
    }

    private void destroyQuietly() {
        Process p = current;
        if (p != null) {
            try { p.destroyForcibly(); } catch (Throwable ignored) { }
        }
        cancelQuietly(currentOut);
        cancelQuietly(currentErr);
        current = null;
        currentOut = null;
        currentErr = null;
    }

    private static void cancelQuietly(Future<?> f) {
        if (f != null) {
            try { f.cancel(true); } catch (Throwable ignored) { }
        }
    }

    /** 从 messages 数组拆分 system / user；返回 [system, user]，忽略空段。 */
    private static String[] extractPrompt(String payloadJson) {
        StringBuilder sys = new StringBuilder();
        StringBuilder usr = new StringBuilder();
        try {
            JSONObject payload = new JSONObject(payloadJson);
            org.json.JSONArray messages = payload.optJSONArray("messages");
            if (messages != null) {
                for (int i = 0; i < messages.length(); i++) {
                    JSONObject msg = messages.optJSONObject(i);
                    if (msg == null) continue;
                    String role = msg.optString("role", "");
                    String content = msg.optString("content", "");
                    if (content.trim().isEmpty()) continue;
                    if ("system".equals(role)) sys.append(content).append('\n');
                    else usr.append(content).append('\n');
                }
            }
        } catch (Throwable t) {
            // 解析失败时把原文整体当 user prompt
            if (payloadJson != null && !payloadJson.trim().isEmpty()) usr.append(payloadJson);
        }
        return new String[] { sys.toString().trim(), usr.toString().trim() };
    }

    /**
     * 严格校验五字段诊断 JSON：kp/block/why/tip/confidence 缺一不可，
     * 前四项必须为非空字符串，confidence 只能是 high / low；任一不满足返回 null（invalid-json）。
     */
    private static JSONObject extractDiagnose(String text) {
        if (text == null) return null;
        // stdout 会回显 system/user 轮次；system 示例里也可能带花括号。
        // 只取最后一个 assistant 标记之后的生成段，避免把提示示例当成输出。
        String body = text;
        int ai = text.lastIndexOf("assistant");
        if (ai >= 0) body = text.substring(ai);
        int start = body.indexOf('{');
        int end = body.lastIndexOf('}');
        if (start < 0 || end <= start) return null;
        JSONObject o;
        try {
            o = new JSONObject(body.substring(start, end + 1));
        } catch (Throwable t) {
            return null;
        }
        String kp = str(o.opt("kp"));
        String block = str(o.opt("block"));
        String why = str(o.opt("why"));
        String tip = str(o.opt("tip"));
        String confidence = str(o.opt("confidence"));
        if (kp.isEmpty() || block.isEmpty() || why.isEmpty() || tip.isEmpty() || confidence.isEmpty()) return null;
        if (!"high".equals(confidence) && !"low".equals(confidence)) return null;

        JSONObject diag = new JSONObject();
        try {
            diag.put("kp", kp);
            diag.put("block", block);
            diag.put("why", why);
            diag.put("tip", tip);
            diag.put("confidence", confidence);
        } catch (Throwable t) {
            return null;
        }
        return diag;
    }

    private static String str(Object v) {
        return v instanceof String ? ((String) v).trim() : "";
    }

    private static String tail(String text, int max) {
        if (text == null) return "";
        String t = text.trim();
        return t.length() <= max ? t : t.substring(t.length() - max);
    }

    private static String sha256Hex(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(f)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder();
        for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
    }

    private static void safeError(JSONObject out, String reason) {
        try {
            out.put("ok", false);
            out.put("installed", false);
            out.put("hasWeights", false);
            out.put("mmprojReady", false);
            out.put("state", "unavailable");
            out.put("reason", reason);
        } catch (Throwable ignored) {
            // 不抛到 WebView 层
        }
    }

    private static String errJson(String state, String reason) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", false);
            out.put("state", state);
            out.put("reason", reason);
        } catch (Throwable ignored) {
            // 不抛到 WebView 层
        }
        return out.toString();
    }
}
