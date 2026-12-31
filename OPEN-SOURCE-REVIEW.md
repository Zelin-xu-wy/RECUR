# RECUR 开源前替换与审阅（第一轮 · 决定已落地）

> 范围：只改本地暂存副本，不发布、不 push、不初始化公开仓库，不删除 `r24`–`r30` 包。
> 暂存目录：`D:\RECUR\deliverables\prototype-opensource`
> 原始 r30 工作副本：`D:\RECUR\deliverables\prototype`（未改动，保留 r30 可复现性）
> 更新日期：2026-12-31

---

## 0. 一句话结论（开源四问已按作者决定落地）

| 决定 | 落地结果 |
|---|---|
| 1. 主工程 **Apache-2.0** | 根 `LICENSE`（Apache-2.0 全文 11.6 KB）、`NOTICE`、`third_party/licenses/` 12 个许可文件；`package.json` / `package-lock.json` 的 `license` 均为 `Apache-2.0` |
| 2. **题库开源** | `public/content/banks/` 6 个 JSON（22.72 MB：chinese / english / english_history / machine / math / physics）随仓库开源，`.gitignore` 已放开 |
| 3. **允许的开源，闭源的补说明** | OFL 字体、Lucide、llama.cpp **CPU** 产物（MIT）+ NDK libc++ 随仓并附许可；Qualcomm Hexagon/HTP/Adreno `.so` 与 OmniEdu-Pro-4B 权重不随仓，新增 `docs/BUILD-AND-DOWNLOAD.md` |
| 4. **移除对外版 Device Owner** | 公开 `android-shell` 删除 `KioskManager.java`、`RecurDeviceAdminReceiver.java`、`device_admin_receiver.xml`、manifest DO receiver；`MainActivity` 改无副作用降级桩；自用原文件备份到仓库外私有目录 `prototype-private\android-shell-device-owner\` |

**验证**：`node scripts/audit-open-source.mjs` → **ALL PASS（22/22）**；`tsc --noEmit` 0 错误；`vitest run` 21 文件 / 249 用例全过；`vite build` 成功；公开 Android Java 壳用 `aapt2 + javac --release 17` 编译通过（23 个 class）；字体/图标替换后三页截图对比无破版。

---

## 1. 本次修改前后文件清单

### 1.1 许可证与第三方声明（本轮新增）

| 新增项 | 说明 |
|---|---|
| `LICENSE` | Apache License 2.0 全文；适用主工程代码、脚本、文档 |
| `NOTICE` | 项目版权行 + 第三方组件清单（React、KaTeX、Lucide、Inter、Noto Sans SC、llama.cpp、Android NDK、排除项） |
| `third_party/licenses/` | Inter/Noto OFL、Lucide ISC、React/KaTeX MIT、llama.cpp MIT + `licenses/`（jsonhpp/shaderc）、Android-NDK-NOTICE、Vite/Vitest/@vitejs/plugin-react 许可文本 |
| `package.json`、`package-lock.json` | `license: "Apache-2.0"`；新增 `build:android` 脚本；`@andrilla/react-sf` 已移除 |

### 1.2 字体：替换并删除苹果字体（第一轮已完成）

| 项 | 修改前（原 r30 工作副本） | 修改后（开源暂存版） |
|---|---|---|
| `public/fonts` | 27 个 `.ttf/.otf`，263,486,448 B（251.28 MB） | 11 个 `.woff2` + 2 个 `OFL-*.txt`，9.81 MB |
| 中文 | `PingFangSC-{Thin..Black}.ttf` × 9 | `noto-sans-sc-chinese-simplified-{100..900}-normal.woff2` × 9（Noto Sans SC） |
| 西文/数字 | `SF-Pro-{Text,Display}-{Thin..Black}.otf` × 18 | `inter-latin-wght-normal.woff2`、`inter-latin-ext-wght-normal.woff2`（Inter Variable 100–900） |
| 许可 | 苹果系统字体，不可随开源仓库分发 | `public/fonts/OFL-Inter.txt`、`public/fonts/OFL-NotoSansSC.txt`（SIL OFL 1.1 原文） |
| 元数据 | `public/content/fonts.json` 指向 SF/PingFang | 重建为 11 条 OFL 字体记录（含字节数/SHA256） |

**字体来源与许可**

- **Inter**：`@fontsource-variable/inter@5.3.2` → `inter-latin-wght-normal.woff2`（48,368 B）、`inter-latin-ext-wght-normal.woff2`（85,164 B）；**SIL OFL 1.1**，`Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)`。
- **Noto Sans SC**：`@fontsource/noto-sans-sc@5.3.2` → 9 个 `chinese-simplified-{100..900}-normal.woff2`；**SIL OFL 1.1**，`Google Inc.`；与思源黑体（Source Han Sans）同源设计。
- 同步修改：`src/styles/fonts.css`、`src/styles/tokens.css`、`index.html` preload、`src/styles/glass.css`、`src/ui/motion.tsx`、`src/ui/assetMode.ts`（`mode: 'open'`）、`public/content/fonts.json`、`manifest.json`、`BUILD_INFO.json`。

### 1.3 图标组件：SF Symbols → Lucide（第一轮已完成）

| 文件/依赖 | 处理 |
|---|---|
| `package.json` / `package-lock.json` | 删除 `@andrilla/react-sf` 及本地 tgz 路径；锁文件清理后 161 个包全部宽松许可 |
| `src/ui/icons.tsx` | 重写为 `lucide-react`（ISC），139 个导出名保持不变；`weight` 兼容参数保留但忽略，统一 `strokeWidth=1.8` |
| `src/types/andrilla-react-sf.d.ts`、`src/ui/preciseIcons.*`、`src/styles/precise-icons.css` | 删除（SF Symbols 双色 sprite 已无消费者） |
| `src/main.tsx` | 移除 `precise-icons.css` import |
| `public/symbols/` | 221 个 SF Symbols 派生 SVG（0.70 MB）不进入暂存版 |

### 1.4 Android 壳：公开版保留、移除 Device Owner、原生库按许可分流（本轮新增）

**公开版进入仓库的文件**

- `android-shell/AndroidManifest.xml`：versionCode 30 / 1.3.0；**删除** `RecurDeviceAdminReceiver`、`BIND_DEVICE_ADMIN`/`device_admin_receiver` meta-data，移除 `uses-native-library` 厂商库白名单。
- `android-shell/java/com/recur/app/`：`MainActivity.java`、`LocalModelBridge.java`、`AudioKeepService.java`、`ReminderReceiver.java`。
  - `MainActivity`：`kioskStatus()` / `enterStudyMode()` / `exitStudyMode()` 改为无副作用降级桩，固定返回 `{"ok":false,"deviceOwner":false,"lockTaskActive":false,"reason":"device_owner_disabled_in_public_build"}`；无 `KioskManager` / `DevicePolicyManager` 引用。
  - `LocalModelBridge`：公开版默认 CPU 后端（`LLAMA_DEVICE = "CPU"`、`GPU_LAYERS = 0`），不再传 `-dev HTP0`；启用 HTP 的改法与限制见构建文档。
- `android-shell/res/`：图标、主题、字符串；**不含** `xml/device_admin_receiver.xml`。
- `android-shell/jniLibs/arm64-v8a/`（8 个，约 165.9 MB）：

| 文件 | 字节数 | 来源/许可 |
|---|---:|---|
| `libllama.so` | 56,587,064 | llama.cpp CPU（MIT） |
| `libllama-common.so` | 92,131,536 | llama.cpp CPU（MIT） |
| `libllama-completion-impl.so` | 1,503,440 | llama.cpp CPU（MIT） |
| `libllama-cli.so` | 7,256 | `llama-completion` 可执行改名（MIT） |
| `libggml.so` | 1,805,640 | llama.cpp CPU（MIT） |
| `libggml-base.so` | 9,456,600 | llama.cpp CPU（MIT） |
| `libggml-cpu.so` | 5,963,504 | llama.cpp CPU（MIT） |
| `libc++_shared.so` | 9,236,352 | Android NDK（Apache-2.0 with LLVM exception） |

- `android-shell/README.md`：公开版结构、DO 移除说明、CPU 后端说明。
- `scripts/build-android.mjs`：脱敏版——`ANDROID_HOME`/`ANDROID_SERIAL`/`ADB`/`RECUR_KEYSTORE` 全部环境变量/参数化，不再硬编码设备序列号与 D 盘路径；首次构建自动生成本地 `debug.keystore`（已忽略）。
- `docs/BUILD-AND-DOWNLOAD.md`：构建步骤、可选 HTP/OpenCL 自建说明、模型权重下载/校验/推送步骤。

**不随仓库分发（已从暂存版排除）**

- Qualcomm Hexagon / HTP / Adreno 半闭源库：r30 的 `libggml-hexagon.so`、`libggml-htp-v79.so`、`libadreno-opencl-kernels.so`，以及依赖 Hexagon 闭包的 `libggml-opencl.so`、`libggml-rpc.so`；公开 CPU 构建不包含它们，`.gitignore` 亦兜底忽略 Hexagon/HTP/Adreno 库。
- 模型权重：`OmniEdu-Pro-4B-Q4_K_M.gguf`（2,708,804,896 B）与 `mmproj-OmniEdu-Pro-4B-F16.gguf`（672,423,776 B）；`*.gguf` 已忽略。
- 自用签名 `debug.keystore`、历史 APK `out/`、打包缓存 `build-current/`、QA 截图/日志、`.env` / API Key。
- 自用 Device Owner 源文件：仓库外私有目录 `prototype-private\android-shell-device-owner\`（`KioskManager.java`、`RecurDeviceAdminReceiver.java`、`device_admin_receiver.xml`、原 manifest、原 MainActivity kiosk 方法片段、恢复 README）。

### 1.5 题库与 .gitignore

- `public/content/banks/` **不再忽略**；6 个 JSON 全部随仓库保留：`chinese.json`、`english.json`、`english_history.json`、`machine.json`、`math.json`、`physics.json`（22.72 MB）。
- `.gitignore` 仍忽略：`node_modules/`、`dist/`、`*.apk`、`*.aab`、`*.keystore`、`.env*`、`android-shell/out/`、`android-shell/build*/`、`qa/`、`screenshots*/`、`audit/`、`public/content/voice-index.json`、`public/voice/`、`*.gguf`、Hexagon/HTP/Adreno `.so`。
- 语音索引/语音 WAV 仍为待确认项，未在本次决定内。

---

## 2. 教你自己审：五步自查法

> 在暂存目录执行：`cd D:\RECUR\deliverables\prototype-opensource`
> 一键版：`node scripts/audit-open-source.mjs`（输出 `audit/open-source-check.json`）。当前结果 **ALL PASS 22/22**。

### 第一步：查字体与许可证

```powershell
Get-ChildItem public\fonts | Select-Object Name, Length | Sort-Object Name
Get-ChildItem public\fonts -File | Where-Object { $_.Name -match 'PingFang|SF[-_ ]?Pro' }   # 应为空
Select-String -Path public\fonts\OFL-*.txt -Pattern 'SIL OPEN FONT LICENSE|Copyright|Version 1\.1'
Get-ChildItem src,index.html -Recurse -File | Select-String -Pattern 'PingFang|SF[-_ ]?Pro|@andrilla|react-sf|SF Symbols'   # 应为空
Get-Content LICENSE -TotalCount 3    # Apache License Version 2.0
Get-Content NOTICE -TotalCount 12    # 第三方声明
Get-ChildItem third_party\licenses | Select-Object Name, Length
```

**判断标准**：`public/fonts` 只有 11 个 `.woff2` + 2 个 `OFL-*.txt`；`src`/`index.html` 无苹果字体/图标引用；`LICENSE` 是 Apache-2.0，`NOTICE` 列明第三方，`third_party/licenses/` 中有对应原文。

### 第二步：扫 npm 依赖许可

```powershell
node -e "const j=require('./package-lock.json'),c={};for(const[k,v]of Object.entries(j.packages)){if(!k.startsWith('node_modules/'))continue;const l=v.license||'UNKNOWN';c[l]=(c[l]||0)+1}console.log(c)"
```

本次：共 **161 个包** — MIT 146 / ISC 7 / Apache-2.0 4 / OFL-1.1 2 / CC-BY-4.0 1（caniuse-lite 数据）/ BSD-3-Clause 1；无 GPL/AGPL/UNKNOWN。
直接依赖：`@fontsource-variable/inter`&`@fontsource/noto-sans-sc`（OFL-1.1）、`katex`（MIT）、`lucide-react`（ISC）、`react`/`react-dom`（MIT）；开发工具 `vite`/`vitest`/`@vitejs/plugin-react`（MIT）、`typescript`/`playwright-core`（Apache-2.0）、`@types/*`（MIT）。

**坑点提醒**：原来 `@andrilla/react-sf` 的 npm 字段写 MIT，但图形来自 Apple SF Symbols，底层 Apple License 不允许公开再分发——这正是为什么已替换成 Lucide（ISC）。

### 第三步：搜敏感信息、签名与私密配置

```powershell
Get-ChildItem src,scripts,public\content,android-shell,docs -Recurse -File -Include *.ts,*.tsx,*.mjs,*.js,*.json,*.java,*.xml,*.md |
  Select-String -Pattern 'sk-[A-Za-z0-9]{16,}|VITE_DEEPSEEK_API_KEY\s*=\s*["''][^"'']+|HA2N0RMN|3B15CU|D:\\workstreams|D:\\英语语音库|D:\\RECUR'
Get-ChildItem . -Recurse -Force -File -Include .env*,.env,*.keystore,*.jks,*.apk,*.aab,*.gguf |
  Where-Object { $_.FullName -notmatch '\\node_modules\\|\\dist\\|\\audit\\' }
```

- 本次结果：以上敏感扫描 **0 命中**；暂存版无 `.env`、无 `*.keystore`、无 APK、无 `.gguf`。
- **Device Owner 检查**：
  ```powershell
  Get-ChildItem android-shell\java -Recurse -Filter *.java | Select-Object Name
  Select-String -Path android-shell\AndroidManifest.xml -Pattern 'DeviceAdmin|BIND_DEVICE_ADMIN|device_admin'
  Select-String -Path android-shell\java\com\recur\app\MainActivity.java -Pattern 'KioskManager|DevicePolicyManager'
  ```
  预期：Java 只有 4 个文件；manifest 与 MainActivity 均 0 命中；仓库外私有备份 `prototype-private\android-shell-device-owner\` 只有自用。
- **原生库检查**：
  ```powershell
  Get-ChildItem android-shell\jniLibs\arm64-v8a | Select-Object Name, Length
  ```
  预期 8 个文件（7 个 llama.cpp CPU + `libc++_shared.so`）；无 `libggml-hexagon.so` / `libggml-htp-*.so` / `libadreno-opencl-kernels.so`。

### 第四步：重新构建 + 截图 + 编译验证

```powershell
npx tsc --noEmit          # 0 错误
npx vitest run            # 21 文件 / 249 用例全过
npx vite build            # ✓ built
Get-ChildItem dist\fonts  # 13 个文件（11 woff2 + 2 OFL），无 ttf/otf
node scripts/audit-open-source.mjs   # ALL PASS 22/22
```

- Web 截图：启动 `npx vite preview --port 4173 --strictPort` 后另开终端：
  ```powershell
  node scripts/open-source-shot.mjs http://localhost:4173/ audit/screenshots/after after
  ```
- Android Java 编译（不产出 APK，仅语法/资源校验）：
  ```powershell
  $env:ANDROID_HOME = 'C:\path\to\android-sdk'
  $aapt2 = "$env:ANDROID_HOME\build-tools\36.0.0\aapt2.exe"
  # aapt2 compile res → aapt2 link（生成 R.java）→ javac --release 17 -cp platforms\android-34\android.jar
  ```
  本次在暂存版实测：`aapt2 compile` exit 0、`aapt2 link` exit 0、`javac --release 17` exit 0，生成 **23 个 class**（仅 deprecation 提示）。
- 完整 APK 打包：设置 `ANDROID_HOME` 后运行 `node scripts/build-android.mjs --version-name 1.3.0 --version-code 30`；脚本不写死设备序列号/签名，`out/` 与 `build-current/` 已被忽略。

### 第五步：红线清单（发布前逐条勾）

- [x] `public/fonts` 无苹果字体，只有 OFL 字体 + OFL 原文
- [x] 运行时源码无 `PingFang` / `SF Pro` / `@andrilla` / `SF Symbols` 引用；`public/symbols` 未进仓
- [x] 根目录有 Apache-2.0 `LICENSE`、`NOTICE`、`third_party/licenses/`
- [x] 题库 6 JSON 在仓且未被 `.gitignore` 忽略
- [x] 公开 Android 版无 Device Owner 组件（KioskManager / Receiver / xml / manifest / MainActivity 引用全部移除）
- [x] `android-shell/jniLibs` 仅 llama.cpp CPU 产物 + NDK libc++；Hexagon/HTP/Adreno `.so` 未进仓
- [x] 模型权重未进仓，`docs/BUILD-AND-DOWNLOAD.md` 写清下载地址/大小/SHA256/放置路径
- [x] 无 API Key、`.env`、签名、APK、QA 截图/日志、设备序列号、个人路径
- [x] 语音库 WAV 与 `voice-index.json` 仍未进仓（待授权确认）
- [ ] 发布前再跑 `git status` 确认 `dist/`、`node_modules/`、`audit/`、`out/` 未提交（本目录尚未 `git init`）

---

## 3. 组件与资产审计清单（最终版）

> 机器可读：`audit/open-source-audit.json`；自查：`audit/open-source-check.json`。

### 3.1 可开源（已随仓）

| 项 | 规模 | 许可/说明 |
|---|---:|---|
| 项目代码/脚本/文档 | — | **Apache-2.0**（根 `LICENSE`、`NOTICE`） |
| `public/fonts` | 13 / 9.81 MB | Inter Variable + Noto Sans SC，SIL OFL 1.1 + OFL 原文 |
| 图标组件 `src/ui/icons.tsx` | 139 导出 | Lucide（ISC） |
| npm 锁文件 | 161 包 | MIT / ISC / Apache-2.0 / OFL-1.1 / BSD-3-Clause / CC-BY-4.0 |
| `public/content/banks` | 6 / 22.72 MB | 作者确认题库不涉及版权，随仓开源 |
| `public/sounds` | 11 / 0.11 MB | `scripts/gen-sounds.mjs` 本地合成 |
| `public/art` | 14 / 0.02 MB | 自绘 SVG |
| `public/art-r10` | 18 / 239.81 MB | 确定性生成；建议 Git LFS/构建时再生 |
| `public/textures` | 17 / 19.90 MB | 自生成纹理 |
| `public/textures-r10` | 12 / 192.05 MB | 确定性生成；建议 Git LFS/构建时再生 |
| `public/content/*.json`（除 voice-index） | 3 | `fonts.json`/`manifest.json`/`BUILD_INFO.json` 已脱敏 |
| `android-shell` Java/res/manifest | 4 Java + res | 公开版无 DO；Apache-2.0 |
| `android-shell/jniLibs` CPU 库 | 8 / 165.9 MB | llama.cpp MIT + NDK libc++（附许可） |
| `docs/BUILD-AND-DOWNLOAD.md`、`android-shell/README.md` | — | 构建、闭源库自建、权重下载说明 |

### 3.2 不随仓（需剔除 / 自行构建或下载）

| 项 | 处理 |
|---|---|
| `libggml-hexagon.so`、`libggml-htp-v79.so`、`libadreno-opencl-kernels.so` | **不随仓**；Qualcomm Hexagon/HTP/Adreno 闭源或许可不明确；`.gitignore` 兜底；自建说明见 `docs/BUILD-AND-DOWNLOAD.md` |
| r30 HTP/OpenCL 构建的 `libggml-opencl.so`、`libggml-rpc.so`、`libllama*.so` | **不随仓**（链接 Hexagon 闭包）；随仓的是独立编译的 CPU 版本 |
| 模型权重 `OmniEdu-Pro-4B-Q4_K_M.gguf`、`mmproj-OmniEdu-Pro-4B-F16.gguf` | **不随仓**；HF 来源 `lhpku20010120/Omni-Edu-Pro-4B-GGUF`，Apache-2.0（训练数据许可见文档），下载/校验/推送步骤见文档 |
| 语音库 WAV（约 2.7 GB）与 `public/content/voice-index.json` | 待授权确认，仍 `.gitignore` |
| `debug.keystore` / 自用签名、`android-shell/out/` r16–r30 APK、`build-current/` | 不随仓；本地 r24–r30 全部保留不删 |
| QA 截图/日志/审计证据（`qa/`、`screenshots*/`、`audit/`） | 不随公开仓库提交（`.gitignore`） |
| DeepSeek API Key / `.env` | 无硬编码；运行时 BYOK；不要公开带 Key 的旧 r30 APK |
| Device Owner 组件（KioskManager/Receiver/xml/manifest/MainActivity 原方法） | 公开版移除；自用保留在仓库外私有目录 `prototype-private\android-shell-device-owner\` |
| 个人路径/设备序列号 | 源码/脚本/配置已脱敏，自查 0 命中 |

---

## 4. 验证证据索引

- 自查结果：`audit/open-source-check.json`、`audit/open-source-check.txt`（22/22 ALL PASS）
- 审计清单：`audit/open-source-audit.json`
- 字体元数据：`public/content/fonts.json`（11 条含 SHA256）
- 截图：`audit/screenshots/before/before-{today,bank,me}.png`、`audit/screenshots/after/after-{today,bank,me}.png`，对应 `before-report.json` / `after-report.json`
  - after 实测：`interLoaded=true`、`notoLoaded=true`、`brokenImgs=0`、`scrollW=clientW=1536`、`consoleErrors=0`
- Android Java 编译：`aapt2 compile/link` 0、`javac --release 17` 0（23 class）
- 保留的 APK：`recur-1.3.0-20261230-r24.apk` … `recur-1.3.0-20261231-r30.apk`（7 个，均在原 `android-shell/out/`，未改动）
- 私有 DO 备份：`prototype-private\android-shell-device-owner\`（不在暂存版内）
