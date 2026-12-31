// Build the RECUR WebView shell APK by hand (aapt2 + javac + d8 + zipalign + apksigner).
// No Gradle, no npm install. Run: node scripts/build-android.mjs [--install] [--dist <dir>] [--out <apk>]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const proto = path.resolve(__dirname, '..');
const shell = path.join(proto, 'android-shell');

function getArg(flag, def) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const distDir = getArg('--dist', path.join(proto, 'dist'));
const explicitOut = getArg('--out', '');
const doInstall = process.argv.includes('--install');
const adb = getArg('--adb', process.env.ADB || 'adb');
const device = getArg('--device', process.env.ANDROID_SERIAL || '');
// 版本号：默认 1.3.0 / versionCode 30；可用 --version-name / --version-code 覆盖
const versionName = getArg('--version-name', '1.3.0');
const versionCode = getArg('--version-code', '30');

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
if (!sdk) {
  throw new Error('请先设置 ANDROID_HOME（或 ANDROID_SDK_ROOT）指向 Android SDK；需要 platforms/android-34 与 build-tools/36.0.0');
}
const bt = process.env.ANDROID_BUILD_TOOLS || path.join(sdk, 'build-tools', '36.0.0');
const androidJar = path.join(sdk, 'platforms', 'android-34', 'android.jar');
const aapt2 = path.join(bt, 'aapt2.exe');
const d8 = path.join(bt, 'd8.bat');
const zipalign = path.join(bt, 'zipalign.exe');
const apksigner = path.join(bt, 'apksigner.bat');
// 签名文件不入库：优先用 --keystore / RECUR_KEYSTORE，否则首次构建自动生成本地 debug.keystore（已在 .gitignore）
const keystore = getArg('--keystore', process.env.RECUR_KEYSTORE || path.join(shell, 'debug.keystore'));

// 打包中间产物放独立目录（已 .gitignore）
const build = path.join(shell, 'build-current');
const assetsRoot = path.join(build, 'assetsRoot');
const assetsStage = path.join(assetsRoot, 'assets');
const wwwStage = path.join(assetsStage, 'www');
const classesDir = path.join(build, 'classes');
const genDir = path.join(build, 'gen');
const dexDir = path.join(build, 'dex');
const jniDir = path.join(shell, 'jniLibs');
const outDir = path.join(shell, 'out');

function run(cmd, args, opts = {}) {
  console.log('\n$ ' + cmd + ' ' + args.join(' '));
  const r = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: !!opts.shell,
    encoding: 'utf8',
    cwd: opts.cwd,
    env: process.env,
  });
  if (r.status !== 0) {
    throw new Error(`Command failed (exit ${r.status}): ${cmd} ${args.join(' ')}`);
  }
  return r;
}

function walkFiles(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, ext, out);
    else if (e.name.endsWith(ext)) out.push(p);
  }
  return out;
}

// 1. clean + stage dist
console.log('=== stage dist -> assets/www ===');
// 清理旧 staging：工作区有沙箱 ACL（Everyone DENY DeleteChild）时 rmSync 会 EPERM，逐项容错继续，不中断打包
function tryClean(dir) {
  if (!fs.existsSync(dir)) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) { console.warn('[clean]', path.basename(dir), e.code || e.message); }
  for (const sub of [wwwStage, classesDir, genDir, dexDir]) {
    try { fs.rmSync(sub, { recursive: true, force: true }); } catch (e) { console.warn('[clean:partial]', path.relative(proto, sub), e.code || e.message); }
  }
}
tryClean(build);
fs.mkdirSync(wwwStage, { recursive: true });
fs.cpSync(distDir, wwwStage, { recursive: true });
const stagedCount = walkFiles(wwwStage, '').length;
console.log('staged files:', stagedCount);

// 2. debug keystore (idempotent)
if (!fs.existsSync(keystore)) {
  console.log('\n=== create debug keystore ===');
  run('keytool', [
    '-genkeypair', '-v',
    '-keystore', keystore,
    '-storepass', 'android',
    '-keypass', 'android',
    '-alias', 'androiddebugkey',
    '-dname', 'CN=RECUR',
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
  ]);
} else {
  console.log('\nkeystore exists, reuse: ' + keystore);
}

// 3. compile resources
console.log('\n=== aapt2 compile ===');
fs.mkdirSync(build, { recursive: true });
run(aapt2, ['compile', '--dir', path.join(shell, 'res'), '-o', path.join(build, 'res.zip')]);

// 4. link: resources + assets + manifest -> base.apk
console.log('\n=== aapt2 link ===');
const baseApk = path.join(build, 'base.apk');
run(aapt2, [
  'link',
  '-o', baseApk,
  '-I', androidJar,
  '--manifest', path.join(shell, 'AndroidManifest.xml'),
  '-R', path.join(build, 'res.zip'),
  '--auto-add-overlay',
  '--java', genDir,
  '--min-sdk-version', '26',
  '--target-sdk-version', '34',
  '--version-code', versionCode,
  '--version-name', versionName,
]);

// 5. javac
console.log('\n=== javac ===');
fs.mkdirSync(classesDir, { recursive: true });
const javaSources = [
  ...walkFiles(genDir, '.java'),
  ...walkFiles(path.join(shell, 'java'), '.java'),
];
console.log('java sources:', javaSources.length);
run('javac', [
  '--release', '17',
  '-encoding', 'UTF-8',
  '-cp', androidJar,
  '-d', classesDir,
  ...javaSources,
]);

// 6. d8
console.log('\n=== d8 ===');
fs.mkdirSync(dexDir, { recursive: true });
const classFiles = walkFiles(classesDir, '.class');
console.log('class files:', classFiles.length);
run(d8, ['--release', '--lib', androidJar, '--output', dexDir, ...classFiles], { shell: true });

// 7. add classes.dex + assets/www into base.apk (jar writes forward-slash zip entries)
console.log('\n=== inject classes.dex + assets/www ===');
const dexApk = path.join(build, 'base-dex.apk');
fs.copyFileSync(baseApk, dexApk);
run('jar', ['uf', dexApk, '-C', dexDir, 'classes.dex'], { cwd: build });
// r10：素材为 RGA8 PNG（deflate level 0 存储块），jar 默认 deflate 会把 730MB 压到 238MB；
// 改用 --no-compress 让 APK 保留素材原体积（≥500MB 硬性要求），zipalign -f 4 负责对齐。
run('jar', ['--update', '--file', dexApk, '--no-compress', '-C', assetsRoot, 'assets'], { cwd: build });

// 7b. jniLibs → APK lib/arm64-v8a/（路径 B 可执行；plan §v2.2，extractNativeLibs=true）
if (fs.existsSync(jniDir)) {
  const libStage = path.join(build, 'lib');
  const abiSrc = path.join(jniDir, 'arm64-v8a');
  if (fs.existsSync(abiSrc)) {
    fs.cpSync(abiSrc, path.join(libStage, 'arm64-v8a'), { recursive: true });
    run('jar', ['--update', '--file', dexApk, '--no-compress', '-C', build, 'lib'], { cwd: build });
  }
}

// 8. zipalign
console.log('\n=== zipalign ===');
const alignedApk = path.join(build, 'aligned.apk');
run(zipalign, ['-f', '4', dexApk, alignedApk]);

// 9. sign
console.log('\n=== apksigner sign ===');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const finalApk = explicitOut || path.join(outDir, `recur-${stamp}.apk`);
run(apksigner, [
  'sign',
  '--ks', keystore,
  '--ks-pass', 'pass:android',
  '--key-pass', 'pass:android',
  '--out', finalApk,
  alignedApk,
], { shell: true });

// 10. verify
console.log('\n=== apksigner verify ===');
run(apksigner, ['verify', '--print-certs', finalApk], { shell: true });

const size = fs.statSync(finalApk).size;
console.log('\n=== BUILD OK ===');
console.log('APK:', finalApk);
console.log('Size:', (size / 1024 / 1024).toFixed(2), 'MB (' + size + ' bytes)');

if (doInstall) {
  console.log('\n=== adb install ===');
  run(adb, [...(device ? ['-s', device] : []), 'install', '-r', finalApk]);
}

console.log('\nDONE');
