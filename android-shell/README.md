# RECUR Android Shell（公开开源版）

WebView 壳：加载 `dist/` 打包出的 `assets/www`，并提供相机、存储、音频、触控反馈等原生桥接。
源码采用 Apache-2.0（见仓库根 `LICENSE` 与 `NOTICE`）。

## 与自用 r30 版的差异（对外公开版已移除 Device Owner）

- 已删除 `KioskManager.java`、`RecurDeviceAdminReceiver.java`、`res/xml/device_admin_receiver.xml`。
- `AndroidManifest.xml` 已移除 `RecurDeviceAdminReceiver` 与 `BIND_DEVICE_ADMIN` 权限声明，并移除了 Qualcomm 厂商库的 `uses-native-library` 声明。
- `MainActivity.java` 的 `kioskStatus()` / `enterStudyMode()` / `exitStudyMode()` 保留为无副作用降级桩，固定返回：
  `{"ok":false,"deviceOwner":false,"lockTaskActive":false,"reason":"device_owner_disabled_in_public_build"}`
  Web 侧 `src/state/kiosk.ts` 会按普通 no-op 处理，不影响正常学习/答题。
- 自用 Device Owner 版本保存在仓库之外的私有配置目录（不随仓库分发）；如需自用，请在本地私有副本按私有 README 恢复，不要提交回公开仓库。

## 目录

```
android-shell/
├── AndroidManifest.xml          # versionCode 30 / 1.3.0，无 DO 组件
├── java/com/recur/app/          # MainActivity, LocalModelBridge, AudioKeepService, ReminderReceiver
├── res/                         # 图标/主题/字符串（无 device_admin_receiver.xml）
└── jniLibs/arm64-v8a/           # 仅 llama.cpp CPU 产物 + libc++_shared.so（MIT / Apache-2.0）
```

## 原生库策略

- 随仓库：llama.cpp CPU 构建（MIT）+ Android NDK `libc++_shared.so`（Apache-2.0 with LLVM exception），许可见 `third_party/licenses/`。
- 不随仓库：Qualcomm Hexagon/HTP/Adreno `.so` 与 OmniEdu-Pro-4B 模型权重；构建/下载步骤见 `docs/BUILD-AND-DOWNLOAD.md`。
- 公开版 `LocalModelBridge` 默认 CPU 后端（`LLAMA_DEVICE="CPU"`、`GPU_LAYERS=0`），模型权重由用户自行下载并校验 SHA256 后放入 `/sdcard/Android/data/com.recur.app/files/models/`。

## 构建

```powershell
$env:ANDROID_HOME = 'C:\path\to\android-sdk'
npm run build
node scripts/build-android.mjs --version-name 1.3.0 --version-code 30
```

脚本用 `aapt2 + javac + d8 + zipalign + apksigner` 手工链打包，不依赖 Gradle；首次构建若未提供 `--keystore`/`RECUR_KEYSTORE` 会自动生成本地 `debug.keystore`（已 `.gitignore`）。签名文件、`out/`、`build-current/` 都不入库。

## 权限说明

保留：网络、相机、麦克风、读写图片/旧版存储、通知、前台媒体服务、震动、勿扰权限（用于用户主动开启的专注模式设置页）。
不再声明：Device Owner / `BIND_DEVICE_ADMIN`、Qualcomm HTP/Adreno 厂商库白名单。
