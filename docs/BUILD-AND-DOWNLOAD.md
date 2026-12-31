# 构建与外部资源下载说明（公开开源版）

公开仓库只包含 **Apache-2.0 项目代码** 与 **许可允许随仓分发** 的第三方组件：
OFL 字体、Lucide 图标、llama.cpp CPU 产物（MIT）、Android NDK libc++（Apache-2.0 with LLVM exception）。
**Qualcomm Hexagon/HTP/Adreno 闭源或许可不明的 `.so` 与 OmniEdu-Pro-4B 模型权重不随仓库分发**，按本文自行构建/下载。逐项图文（含语音库重建与验证）见 [`docs/REPRODUCE-EXCLUDED.md`](./REPRODUCE-EXCLUDED.md)。

## 1. 环境要求

- Node.js 20+ / npm（Web 构建与测试）
- JDK 17（`javac` / `keytool`）
- Android SDK：`platforms/android-34`、`build-tools/36.0.0`（`aapt2`/`d8`/`zipalign`/`apksigner`）
- 设置环境变量 `ANDROID_HOME`（或 `ANDROID_SDK_ROOT`）指向 Android SDK；需要自定义 build-tools 时设 `ANDROID_BUILD_TOOLS`

```powershell
npm ci
npm run typecheck
npm run test
npm run build
# 生成 dist/（Web 资源），再打 APK：
$env:ANDROID_HOME = 'C:\path\to\android-sdk'
node scripts/build-android.mjs --version-name 1.3.0 --version-code 30
# 可选：指定签名（不指定时首次构建自动生成本地 android-shell/debug.keystore，已 .gitignore）
node scripts/build-android.mjs --keystore D:\keys\recur-release.jks
# 可选：安装到已连接设备（不写死序列号）
node scripts/build-android.mjs --install --device <adb序列号>
```

> 公开版 `AndroidManifest.xml` 不注册 `RecurDeviceAdminReceiver`，无 Device Owner / Lock Task 权限；
> `MainActivity` 的 `kioskStatus/enterStudyMode/exitStudyMode` 桥方法返回明确降级原因，不请求系统管理权限。

## 2. 随仓库提供的 Android 原生库（`android-shell/jniLibs/arm64-v8a/`）

全部来自 **llama.cpp CPU 构建**（MIT，上游 https://github.com/ggml-org/llama.cpp；项目源码树记录 commit `a0e5399`）：

| 文件 | 来源/说明 |
|---|---|
| `libllama.so`、`libllama-common.so`、`libllama-completion-impl.so` | llama.cpp 核心（MIT） |
| `libllama-cli.so` | `llama-completion` 可执行改名（MIT） |
| `libggml.so`、`libggml-base.so`、`libggml-cpu.so` | ggml CPU 后端（MIT） |
| `libc++_shared.so` | Android NDK 运行库（Apache-2.0 with LLVM exception） |

许可原文：`third_party/licenses/llama.cpp-MIT.txt`、`third_party/licenses/llama.cpp/`、`third_party/licenses/Android-NDK-NOTICE.txt`。

许可与仓库政策：
- 这些库为 **CPU 后端**；`LocalModelBridge.java` 中 `LLAMA_DEVICE = "CPU"`、`GPU_LAYERS = 0`。
- 不再包含 r30 的 Snapdragon/HTP 构建产物（其 `libllama*.so` 依赖 `libggml-hexagon.so` → 厂商 `libcdsprpc.so`）。

## 3. 不随仓库分发的闭源/许可不明原生库（需自建）

以下文件**不在仓库中**，公开版默认也不需要：

- `libggml-hexagon.so`、`libggml-htp-v79.so`（Qualcomm Hexagon/HTP 后端）
- `libadreno-opencl-kernels.so`（Adreno OpenCL 二进制 kernel）
- r30 Snapdragon/HTP 构建的其余产物（如 `libggml-opencl.so`、`libggml-rpc.so`）：因链接 Hexagon 闭包，公开 CPU 构建未包含

如需在本地自用启用 HTP/OpenCL：

1. 按 llama.cpp 官方文档准备 Snapdragon/Hexagon 工具链（Docker + Qualcomm SDK）或 OpenCL 构建：
   - https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/snapdragon/README.md
   - https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENCL.md
2. 确认你拥有 Qualcomm SDK/驱动/内核二进制相应的再分发与使用授权（本仓库不授予任何 Qualcomm 许可）。
3. 将自建的 `.so` 放入本地 `android-shell/jniLibs/arm64-v8a/`（不要提交到公开仓库）。
4. 按需修改 `LocalModelBridge.java`：`LLAMA_DEVICE = "HTP0"`（或对应设备名）、`GPU_LAYERS = 99`；若使用 OpenCL/HTP 还需在 `AndroidManifest.xml` 自行加回对应 `uses-native-library`（`libcdsprpc.so`、`libOpenCL.so` 等，`required="false"`）。
5. 重新执行 `node scripts/build-android.mjs`；**不要**把含闭源库的 APK 当作开源 Release 直接分发。

## 4. 模型权重下载（不随仓库分发）

公开版不包含模型权重。`LocalModelBridge.java` 寻找的权重位于应用外置私有目录：
`/sdcard/Android/data/com.recur.app/files/models/`

| 文件 | 字节数 | SHA256 |
|---|---:|---|
| `OmniEdu-Pro-4B-Q4_K_M.gguf` | 2,708,804,896 | `3ec9a4f9b316e15c4429bccfbc6119500821773231b249a4c8ef751d5976d802` |
| `mmproj-OmniEdu-Pro-4B-F16.gguf` | 672,423,776 | `63d817f2c6ad3d2f29692196ec50f069fe96e27658ed8a47335911d1037914a9` |

- 参考上游：`https://huggingface.co/lhpku20010120/Omni-Edu-Pro-4B-GGUF`（模型卡标注 Apache-2.0；公开分发前请自行确认模型卡与训练数据许可）。
- 下载后校验大小与 SHA256，再推到设备：
  ```powershell
  adb push OmniEdu-Pro-4B-Q4_K_M.gguf /sdcard/Android/data/com.recur.app/files/models/
  adb push mmproj-OmniEdu-Pro-4B-F16.gguf /sdcard/Android/data/com.recur.app/files/models/
  ```
- 公开版默认 CPU 推理，速度会明显低于 r30 的 HTP 路线；应用内“端侧模型”开关默认关闭，模型就位后由用户手动开启。
- 不联网、不上传权重；无模型时应用照常使用云端 API（用户自备 DeepSeek Key，BYOK）。

## 5. 语音库（不随仓库分发）

- 语音 WAV 库（约 2.7GB）与索引授权未确认，不随开源仓库分发；`public/content/voice-index.json` 已 `.gitignore`。用自备录音/授权 TTS 重新生成索引的方法见 `docs/REPRODUCE-EXCLUDED.md` 第 3 节与 `scripts/build-voice-index.mjs`。
- 开发/预览可用 `RECUR_VOICE_ROOT` 指向你自备的语音库根目录（`vite.config.ts` 只读映射 `/voice/*`）。
- 题库 JSON 已随仓库开源（`public/content/banks/` 6 个文件），不再忽略。

