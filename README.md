<p align="center">
  <img src="docs/assets/recur-hero.png" alt="RECUR · 备考应用（开源版）—— 同一套源码，换题库就能复现不同考试版本" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2dd4bf?style=flat-square" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square" alt="React 19">
  <img src="https://img.shields.io/badge/Vite-7-646cff?style=flat-square" alt="Vite 7">
  <img src="https://img.shields.io/badge/Android-WebView-3ddc84?style=flat-square" alt="Android WebView">
  <img src="https://img.shields.io/badge/offline-first-111827?style=flat-square" alt="offline-first">
</p>

# RECUR · 备考应用（开源版）

React 19 + Vite 7 单页学习应用 + Android WebView 壳（无 Gradle 手工打包链）。
本仓库以 **Apache-2.0** 许可证开源。不随仓库分发的模型权重、Qualcomm 闭源库、英语语音库与自用锁机组件的重建步骤，见 `docs/REPRODUCE-EXCLUDED.md`。

## 开源版与本地完整版差异声明

本仓库代码与 Release 安装包是**开源合规版**，不是作者本地自用的完整版。两者功能主体相同（题库、组卷、背诵、错题、学习记录等），但以下内容有意不同：

| 项目 | 本地自用完整版（不公开分发） | 开源版 / GitHub Release |
|---|---|---|
| 安装包 | `recur-1.3.0-20261231-r37.apk`，约 910 MB | `RECUR-1.3.0-android-r37.apk`，约 656 MB |
| 字体 | PingFang SC × 9 + SF Pro × 18（苹果字体，27 个文件） | Inter Variable × 2 + Noto Sans SC × 9（SIL OFL 1.1，共 11 个 `.woff2`） |
| 图标 | SF Symbols 派生图标（221 个 SVG） | Lucide（ISC，139 个导出图标） |
| Android 原生库 | 含 Qualcomm Hexagon / HTP v79 / Adreno OpenCL / RPC 库，端侧默认 `GPU_LAYERS=99` | 仅 llama.cpp CPU 产物 + NDK `libc++_shared.so`，默认 `LLAMA_DEVICE="CPU"`、`GPU_LAYERS=0` |
| 端侧模型权重 | 不随 APK；由作者自行推到平板 | 不随仓库/APK；按 `docs/BUILD-AND-DOWNLOAD.md` 自行下载校验，或改用云端 API（BYOK） |
| 英语语音库 | APK 内含 `voice-index.json`（音频由本机素材提供） | 不含 `voice-index.json` 与 WAV；按 `docs/REPRODUCE-EXCLUDED.md` 第 3 节用自备录音重建 |
| 学习模式锁机 | 保留 Device Owner / Kiosk 组件 | 已移除 `KioskManager`、`RecurDeviceAdminReceiver` 等，仅保留无副作用降级桩 |
| 签名 | 作者本地自用签名 | 开源构建的本地 debug 签名（`CN=RECUR`），与本地完整版不同，通常不能直接覆盖安装 |

> 视觉上开源版换成 Inter / Noto Sans SC / Lucide 后与本地版有细微差别，但页面布局、交互和题库逻辑一致。开源版不含任何苹果字体或 SF Symbols 资产。
> 更多许可与逐项清单见 `OPEN-SOURCE-REVIEW.md` 和 `docs/REPRODUCE-EXCLUDED.md`。

## 模板复用：高考版 / 单招版 / 对口升学版

RECUR 是内容驱动的备考应用模板，**不是只能做天津单招**。页面、错题本、到期复习、组卷、学习分析、AI 接口与 Android 打包链路都通用；不同考试版本主要是**换题库数据和考试元信息**：

- **单招版**（其他学校/省份）：替换 `public/content/banks/*.json` 和考试名称/考试日即可。
- **高考版 / 对口升学版**：同样复用整套源码，按需调整五科槽位（或扩成六科）并替换对应题库。

题库字段规范、换题库步骤、需要改的元信息位置和三个版本的落地示例，见 **`docs/ADAPT-OTHER-EXAMS.md`**。只要能把目标考试资料整理成约定 JSON，这套源码就能复现对应版本。

## 许可证与第三方组件

- **项目代码 / 脚本 / 文档：Apache License 2.0** — 见根 `LICENSE`。
- **第三方声明：** `NOTICE`；第三方许可原文在 `third_party/licenses/`。
- **字体：** Inter Variable（拉丁，100–900 可变字重）+ Noto Sans SC（中文，100–900 共 9 字重）— **SIL OFL 1.1**，`public/fonts/OFL-Inter.txt`、`public/fonts/OFL-NotoSansSC.txt`。
- **图标：** Lucide（`lucide-react`，ISC），`src/ui/icons.tsx` 统一封装；已移除 SF Symbols 派生组件与 `public/symbols`。
- **Android 原生库：** 随仓仅含 llama.cpp CPU 产物（MIT，8 个 `.so` 含 NDK `libc++_shared.so`）；**Qualcomm Hexagon/HTP/Adreno 闭源/许可不明 `.so` 与 OmniEdu-Pro-4B 模型权重不随仓**，构建/下载说明见 `docs/BUILD-AND-DOWNLOAD.md`，完整复现步骤见 `docs/REPRODUCE-EXCLUDED.md`。
- **对外 Android 版已移除 Device Owner 组件**（`KioskManager` / `RecurDeviceAdminReceiver` / `device_admin_receiver.xml` / manifest receiver）；自用 DO 配置保存在仓库外私有目录，不随开源仓库分发。
- **题库：** 作者确认不涉及版权，`public/content/banks/` 6 个 JSON 随仓库开源（已从 `.gitignore` 放开）。
- **语音库：** WAV 与 `voice-index.json` 授权未确认，默认不随仓（`.gitignore`）；如何用自备录音重建见 `docs/REPRODUCE-EXCLUDED.md` 第 3 节（配套脚本 `scripts/build-voice-index.mjs`）。

完整审计、逐项清单与“教你自己审”的五步命令见 **`OPEN-SOURCE-REVIEW.md`**。

## 本地构建 / 验证

```powershell
npm ci
npm run typecheck
npm run test
npm run build
npm run preview   # http://localhost:4173/
```

Android APK（需要 `ANDROID_HOME` 指向 Android SDK，JDK 17）：

```powershell
node scripts/build-android.mjs --version-name 1.3.0 --version-code 30
```

> 公开版原生后端默认 CPU（`LLAMA_DEVICE="CPU"`、`GPU_LAYERS=0`），模型需自行下载并校验 SHA256 后放入设备；HTP/OpenCL 自建见 `docs/BUILD-AND-DOWNLOAD.md`。`android-shell/out/`、`build-current/`、`*.keystore` 均已被 `.gitignore` 忽略。
> `public/art-r10/`、`public/textures-r10/` 约 432 MB，可由 `scripts/gen-artwork-r10.mjs` 确定性再生，建议 Git LFS 或构建时生成。

