# 不随仓库分发的组件：如何自行复现

本仓库以 **Apache-2.0** 开源代码与可再分发资源。下面这些内容因为**体积大、许可不允许再分发、或涉及个人隐私/第三方授权**，不在公开仓库里；本文说明每一项“为什么不在仓库里”以及“怎么在你自己的机器上重建出来”。

> 一句话选择：
> - 只想跑起来看界面/题库 → 不用管本文，直接按 `README.md` 构建即可（模型走云端 API，语音库为可选功能）。
> - 想在平板上离线跑 4B 模型 → 看 §1（CPU，最省事）或 §2（HTP 加速，需高通 SDK）。
> - 想恢复完整“英语语音库” → 看 §3。
> - 想恢复作者自用的 Device Owner 锁机 → 看 §4。

| 项目 | 不随仓库的原因 | 复现难度 | 复现后能恢复的能力 |
|---|---|---|---|
| OmniEdu-Pro-4B 模型权重（2 个 `.gguf`） | 约 3.2GB，GitHub 不适合放超大文件；训练数据许可需使用者自行确认 | 低 | 离线端侧问答（CPU 默认，HTP 需 §2） |
| Qualcomm Hexagon/HTP/Adreno 原生库 | 闭源/许可不明，不能再分发 | 高 | 平板 NPU（HTP）加速，约 20 token/s 级别 |
| 英语语音库（WAV + `voice-index.json`） | 约 2.7GB；音色克隆参考音与部分内容授权未确认 | 中 | 词汇/音标/辨音/范文点读 |
| Device Owner 锁机组件 | 面向个人自用，公开版主动移除以免滥用系统管理权限 | 中 | 学习模式锁机（仅自用，不建议公开分发） |

---

## 1. 模型权重（OmniEdu-Pro-4B GGUF）

公开仓库不含权重，也不含任何 `.gguf`（`.gitignore` 已忽略）。App 的 `LocalModelBridge` 会在应用外置私有目录找以下两个文件：

`/sdcard/Android/data/com.recur.app/files/models/`

| 文件 | 字节数 | SHA256 |
|---|---:|---|
| `OmniEdu-Pro-4B-Q4_K_M.gguf` | 2,708,804,896 | `3ec9a4f9b316e15c4429bccfbc6119500821773231b249a4c8ef751d5976d802` |
| `mmproj-OmniEdu-Pro-4B-F16.gguf` | 672,423,776 | `63d817f2c6ad3d2f29692196ec50f069fe96e27658ed8a47335911d1037914a9` |

### 1.1 获取

上游模型页：<https://huggingface.co/lhpku20010120/Omni-Edu-Pro-4B-GGUF>（模型卡标注 Apache-2.0；**下载/再分发前请你自己确认模型卡与训练数据许可**，本仓库不对模型权重授予任何许可）。

```powershell
# 任选其一：浏览器打开上面页面下载，或命令行（需已安装 huggingface CLI / git-lfs）
huggingface-cli download lhpku20010120/Omni-Edu-Pro-4B-GGUF OmniEdu-Pro-4B-Q4_K_M.gguf mmproj-OmniEdu-Pro-4B-F16.gguf --local-dir .\models
```

### 1.2 校验

```powershell
Get-FileHash .\models\OmniEdu-Pro-4B-Q4_K_M.gguf -Algorithm SHA256
Get-FileHash .\models\mmproj-OmniEdu-Pro-4B-F16.gguf -Algorithm SHA256
# 对照上表两个 SHA256，必须完全一致
```

```bash
# Linux / macOS
sha256sum models/OmniEdu-Pro-4B-Q4_K_M.gguf models/mmproj-OmniEdu-Pro-4B-F16.gguf
```

### 1.3 推到平板并启用

```powershell
adb push .\models\OmniEdu-Pro-4B-Q4_K_M.gguf /sdcard/Android/data/com.recur.app/files/models/
adb push .\models\mmproj-OmniEdu-Pro-4B-F16.gguf /sdcard/Android/data/com.recur.app/files/models/
```

1. 打开 App → “我的” → “端侧模型” → 开启开关（默认关）。
2. 点“端侧自测”，出现“端侧模型 · 成功：……”即完成。
3. 公开版默认 **CPU 后端**（`LLAMA_DEVICE="CPU"`、`GPU_LAYERS=0`），短题通常约 10–15 秒出结果，明显慢于作者的 HTP 自用版，这是正常现象。想要 HTP 加速见下一节。

> 说明：不装权重时应用照常使用；端侧失败会回退云端（需自备 DeepSeek Key，BYOK，设置页填写，不进仓库）。

---

## 2. 高通 Hexagon / HTP / Adreno 闭源库（自建）

### 2.1 哪些文件不在仓库里

- `libggml-hexagon.so`、`libggml-htp-v79.so`（Hexagon/HTP 后端）
- `libadreno-opencl-kernels.so`（Adreno OpenCL kernel 二进制）
- 自用 r30 的 HTP 版 `libggml-opencl.so`、`libggml-rpc.so`、以及**链接了 Hexagon 后端的整套 `libllama*.so` / `libggml*.so`**

公开仓库里只有 **CPU 版**的 7 个 llama.cpp 库（MIT）+ Android NDK `libc++_shared.so`。**只把 `libggml-hexagon.so` 丢进 `jniLibs` 不够**——`libllama.so` 等也必须用带 Hexagon 后端的同一次构建产物整包替换，否则加载失败或静默退回 CPU。

> 法律提醒：Qualcomm Hexagon SDK / QAIRT / 驱动库受高通许可约束，本仓库**不授予**任何高通许可；自建只供你本地自用，**不要把含这些 `.so` 的 APK 传到公开 Release 或公开仓库**。

### 2.2 需要准备

- Linux x86_64 主机（WSL2 / Ubuntu 22.04+ 或 Docker）——Windows 原生不完整支持 Hexagon 工具链
- Android NDK r28+（与 llama.cpp 文档要求一致）
- Qualcomm Hexagon SDK（含 QAIRT / QNN，按高通官网注册后下载，接受其许可）
- 一台骁龙 8 Elite（SM8750，HTP v79）或兼容的 Android 设备用于验证
- 本项目使用的 llama.cpp commit：`a0e5399`（`https://github.com/ggml-org/llama.cpp`）

### 2.3 构建步骤（按官方文档操作）

1. 克隆 llama.cpp 并切到本项目记录的 commit：
   ```bash
   git clone https://github.com/ggml-org/llama.cpp.git
   cd llama.cpp && git checkout a0e5399
   ```
2. 准备 Snapdragon / Hexagon 构建环境（Qualcomm SDK 环境变量、Hexagon 工具链、Docker 镜像等），严格按官方文档：
   - Snapdragon/HTP：<https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/snapdragon/README.md>
   - OpenCL（可选）：<https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENCL.md>
   > SDK 版本不同，构建命令/环境变量会不同，以官方 README 和你的 SDK 自带说明为准。
3. 编译 `arm64-v8a` 的 llama.cpp（开启 Hexagon/HTP 后端），确认产出目录中至少包含：
   - `libllama.so`、`libllama-common.so`、`libllama-completion-impl.so`、`libllama-cli.so`
   - `libggml.so`、`libggml-base.so`、`libggml-cpu.so`、`libggml-hexagon.so`、`libggml-htp-v79.so`
   - （若同时启用 OpenCL）`libggml-opencl.so`、`libadreno-opencl-kernels.so`
4. 用 `llvm-readelf -d` 检查 `libggml-hexagon.so` 确实存在，且 `libllama.so` 依赖它（`NEEDED libggml-hexagon.so`），避免“塞了个没用的库”。
5. 回到本仓库，**先备份公开版 CPU 库**，然后把自建产物替换进 `android-shell/jniLibs/arm64-v8a/`（保留 `libc++_shared.so`）。这些文件已被 `.gitignore` 忽略，不会误提交。
6. 修改 `android-shell/java/com/recur/app/LocalModelBridge.java`：
   ```java
   private static final String LLAMA_DEVICE = "HTP0"; // 原来是 "CPU"
   private static final int GPU_LAYERS = 99;          // 原来是 0
   ```
7. 在 `android-shell/AndroidManifest.xml` 的 `<application>` 内加入厂商库白名单（按需，`required="false"`）：
   ```xml
   <uses-native-library android:name="libcdsprpc.so" android:required="false"/>
   <uses-native-library android:name="libOpenCL.so" android:required="false"/>
   ```
   （不同 SDK/驱动若还依赖其他厂商库，用 `adb logcat` 的 `linker` 报错补齐。）
8. 重新打包：
   ```powershell
   $env:ANDROID_HOME = 'C:\path\to\android-sdk'
   node scripts/build-android.mjs --version-name 1.3.0 --version-code 31
   ```
   > 只安装到自己设备测试，不要公开分发这个 APK。

### 2.4 验证是否真的走了 HTP

- App 内“我的 → 端侧模型 → 端侧自测”，结果会显示后端类型（`htp` 或 `cpu`）与 `decode tok/s`。
- 同时看日志：`adb logcat | Select-String "ggml-hex|HTP0|hexagon|libggml-htp"`，应出现 HTP 加载行。
- 若只显示 `cpu`，说明 HTP 没起来（库没替换全、manifest 缺白名单、或设备 HTP 版本不匹配）。作者自用 r30 在骁龙 8 Elite 上实测约 20.48 tok/s、长稳压测 84/84 通过；你的设备/SDK 不同，数值会有差异。

---

## 3. 英语语音库（WAV + voice-index.json）

### 3.1 它是什么

作者自制的英语点读库，共 **5289 条索引、引用 1861 个 WAV**（44.1kHz / 双声道 / 16bit PCM），分 4 个分库：

| 分库目录 | 索引条数 | 用途 |
|---|---:|---|
| `01_48个音标` | 48 | 48 个国际音标 + 例词 |
| `02_考纲词汇` | 3674 | 天津单招考纲词汇（英文/词性/中文释义，按起止秒从合辑 WAV 切段播放） |
| `03_辨音题词汇` | 1507 | 辨音题词汇（按起止秒切段） |
| `04_书面表达` | 60 | 书面表达范文整篇朗读 + 范文文本（`范文英文/01.txt`…） |

**为什么不在仓库**：WAV 成品约 2.7GB；当时用到了特定音色克隆参考音（Moss），且部分语料来源没有可再分发的书面授权。因此 WAV 与 `public/content/voice-index.json` 都被 `.gitignore` 忽略。

### 3.2 复现原则

你**不能也不应该**去复刻作者那个特定音色；正确做法是用**你自己的声音**或**你有权使用的 TTS/配音**重录一套，目录、CSV 表头、JSON 结构完全按下面来，App 就能直接用。

- 音频规格：**44100 Hz、双声道、16-bit PCM WAV**（其他格式请先转码）。
- 文件名任意（建议中文可读），但 `index.csv` 里的“音频文件”必须与 WAV 同目录同名。
- 一个 WAV 可以装多条（如 18 个单词一条合辑），用“起始秒/结束秒”切段；整篇音频（音标/范文）不需要起止秒（留空即可）。
- 目录必须放在同一个 `voice-library/` 下，四个分库文件夹名**必须完全一致**（`01_48个音标`、`02_考纲词汇`、`03_辨音题词汇`、`04_书面表达`）。

### 3.3 四个分库的 `index.csv` 表头

CSV 用 UTF-8（带不带 BOM 都行），第一行必须是表头。

**`01_48个音标/index.csv`**

```csv
序号,音标,类别,例词,音频文件,单条时长秒,合辑起始秒,合辑结束秒,备注
1,/iː/,单元音-长元音,"see, tea",01_长元音iː.wav,7.81,0.35,8.16,例词逗号连读
```

> 音标是“一条一个 WAV”，`seconds` 取“单条时长秒”；合辑起止列可留空。

**`02_考纲词汇/index.csv`**

```csv
序号,英文,词性,中文释义,音频文件,起始秒,结束秒,备注
1,a,冠词,一（个，件）,考纲词汇_001-018.wav,5.510,7.070,
```

**`03_辨音题词汇/index.csv`**

```csv
序号,单词,音频文件,起始秒,结束秒,来源,题号
1,about,辨音词汇_001-014.wav,0.000,0.860,A|B,"A:8-4,22-3;B:Q135,Q241"
```

**`04_书面表达/index.csv`**

```csv
序号,主题,英文词数,时长秒,音频文件,分段说明
1,感恩老师,169,75.8,01_感恩老师.wav,"2 段（102 + 67 词），段间 0.4 秒静音"
```

范文文本放在 `04_书面表达/范文英文/01.txt`、`02.txt`…（文件名两位序号，对应 `序号` 列）；没有 txt 也能运行，只是 App 里不显示范文原文。

### 3.4 生成索引并接入

1. 准备你的语音库目录，例如：
   ```text
   voice-library/
     01_48个音标/  index.csv + *.wav
     02_考纲词汇/  index.csv + *.wav
     03_辨音题词汇/index.csv + *.wav
     04_书面表达/  index.csv + *.wav + 范文英文/*.txt
   ```
2. 运行仓库自带的生成脚本（它会检查引用的 WAV 是否缺失，缺失会报错退出）：
   ```powershell
   node scripts/build-voice-index.mjs --voice-root D:\my-voice-library
   # 输出 public/content/voice-index.json，并打印 4 个分库条数与缺失数
   ```
   期望最后输出 `缺失 0 个`。如果只想先验收少量条目，也可以先录 10 条测试，脚本同样可用。
3. 本地网页调试：Vite 开发服务器把 `/voice/*` 只读映射到环境变量 `RECUR_VOICE_ROOT`（默认 `./voice-library`）：
   ```powershell
   $env:RECUR_VOICE_ROOT = 'D:\my-voice-library'
   npm run dev
   # 打开 http://localhost:5173/#voice
   ```
   检查：列表能显示、点播放有声音、切歌/拖动进度正常。
4. 打 Android APK 时，Web 资源会整体打进包；把语音库放进 `public/voice/`（对应 URL `voice/<分库目录>/<文件>`），并把 `voice-index.json` 放到 `public/content/`：
   ```powershell
   # 示例（复制后确认 public/voice/01_48个音标/index.csv 等存在）
   Copy-Item -Recurse D:\my-voice-library public\voice
   node scripts/build-voice-index.mjs --voice-root public\voice
   node scripts/build-android.mjs --version-name 1.3.0 --version-code 31
   ```
   > `public/voice/` 与 `public/content/voice-index.json` 都在 `.gitignore` 里，只留在你本地，不会被 `git add`，也不应提交到公开仓库。APK 体积会随语音库明显增大（作者的完整库约 2.7GB）。

### 3.5 最小验收清单

- `node scripts/build-voice-index.mjs ...` 退出码 0 且 `缺失 0 个`；
- `public/content/voice-index.json` 的 `stats.totalRows` 与你 CSV 行数合计一致；
- 浏览器 `#voice` 四个分库都能打开，任选 3 条试听；
- 打包后真机飞行模式下仍能点读（语音在包内，不需要联网）。

---

## 4. Device Owner / 学习模式锁机（仅作者自用，不在仓库）

公开版**故意移除**了 Device Owner（设备管理员）与 Lock Task 锁机组件：`AndroidManifest.xml` 不再注册 `RecurDeviceAdminReceiver`，`MainActivity` 的 `kioskStatus/enterStudyMode/exitStudyMode` 返回 `device_owner_disabled_in_public_build` 降级值。这是为了避免公开安装包索取系统级控制权限。

- 作者的私有备份不在公开仓库（也不在开源暂存目录），包含：`KioskManager.java`、`RecurDeviceAdminReceiver.java`、`res/xml/device_admin_receiver.xml`、原 manifest 片段、原 `MainActivity` kiosk 方法片段与恢复说明。
- 如果你要自己做一套同类的自用锁机：
  1. 新建 `DeviceAdminReceiver` 子类 + `res/xml/device_admin_receiver.xml`（声明 `device_admin` 权限）；
  2. 在 `AndroidManifest.xml` 注册 receiver（`BIND_DEVICE_ADMIN` 权限 + `android.app.action.DEVICE_ADMIN_ENABLED` intent-filter）；
  3. 用 `DevicePolicyManager.setDeviceOwner` / `adb shell dpm set-device-owner com.recur.app/.RecurDeviceAdminReceiver` 将 App 设为设备所有者（通常需先无账号/恢复出厂或 QR 配置）；
  4. 用 `DevicePolicyManager.setLockTaskPackages` + `Activity.startLockTask()` 实现学习模式锁定，退出需验证；
  5. 只安装到自己的设备，**不要把这个版本作为公开发布包**。
- 公开版无需这一节也能正常学习、刷题、离线模型；只是没有“锁死退出”的系统级能力。

---

## 5. 复现后的自检

```powershell
# 仓库合规自检（应 22/22 全过；不会因为你在本地添加了被忽略的语音/权重而失败）
node scripts/audit-open-source.mjs
# 代码/测试/构建
npm run typecheck
npm run test
npm run build
```

> 本地添加的模型、语音库、HTP 库都在 `.gitignore` 范围内；提交前用 `git status --short` 再确认一遍没有把 `*.gguf`、`*.wav`、`voice-index.json`、`libggml-hexagon.so`、`*.apk`、`*.keystore` 带进暂存区。
