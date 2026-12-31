// 开源自查脚本：node scripts/audit-open-source.mjs
// 检查：Apache-2.0/LICENSE/NOTICE/第三方许可、OFL 字体、题库开源、Device Owner 移除、
//       Qualcomm 闭源库与模型权重不随仓、llama.cpp CPU 库随仓、敏感信息/密钥/签名、npm 许可、.gitignore。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const walk = (dir, exts = null) => {
  const out = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const p = path.join(abs, e.name);
    const rel = path.relative(ROOT, p).replace(/\\/g, '/');
    if (e.isDirectory()) out.push(...walk(rel, exts));
    else if (!exts || exts.length === 0 || exts.some((x) => e.name.endsWith(x))) out.push(rel);
  }
  return out;
};

const result = { generatedAt: new Date().toISOString(), root: ROOT, checks: {} };
let failed = 0;
const check = (name, pass, detail) => {
  result.checks[name] = { pass, detail };
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail ? '— ' + detail : ''}`);
};

// 1. 项目许可 / NOTICE / 第三方许可
const licTxt = read('LICENSE');
check('root LICENSE is Apache-2.0', /Apache License/i.test(licTxt) && /Version 2\.0/i.test(licTxt), `${licTxt.length} bytes`);
const noticeTxt = read('NOTICE');
check('NOTICE lists third-party components', /llama\.cpp/i.test(noticeTxt) && /SIL OFL 1\.1/i.test(noticeTxt) && /Lucide/i.test(noticeTxt) && /OmniEdu-Pro-4B/i.test(noticeTxt), `${noticeTxt.length} bytes`);
const licFiles = walk('third_party/licenses', []);
check('third-party license texts bundled', licFiles.length >= 8, `${licFiles.length} 个文件：${licFiles.slice(0, 12).join(', ')}${licFiles.length > 12 ? ' …' : ''}`);
check('package.json license is Apache-2.0', JSON.parse(read('package.json')).license === 'Apache-2.0', String(JSON.parse(read('package.json')).license));

// 2. 字体
const fonts = fs.readdirSync(path.join(ROOT, 'public/fonts')).sort();
const apple = fonts.filter((f) => /PingFang|SF[-_ ]?Pro/i.test(f));
const woff2 = fonts.filter((f) => f.endsWith('.woff2'));
const ofl = fonts.filter((f) => /^OFL-.*\.txt$/.test(f));
check('no Apple font files', apple.length === 0, `public/fonts 中 PingFang/SF Pro 命中 ${apple.length} 个`);
check('OFL font count', woff2.length === 11, `woff2 ${woff2.length} 个（Inter 2 + Noto Sans SC 9）`);
check('OFL license files', ofl.length === 2, ofl.join(', '));
const oflOk = ofl.every((f) => /SIL OPEN FONT LICENSE Version 1\.1/i.test(read(`public/fonts/${f}`)));
check('OFL license text present', oflOk, 'SIL OFL 1.1 原文随字体附带');

// 3. 禁止的私有字体/图标引用
const runtimeFiles = [...walk('src', ['.ts', '.tsx', '.css']), 'index.html', 'package.json'];
const forbidden = /PingFang|SF[-_ ]?Pro|@andrilla|react-sf|SF Symbols/;
const hits = [];
for (const f of runtimeFiles) {
  const m = read(f).match(forbidden);
  if (m) hits.push(`${f}: ${m[0]}`);
}
check('no proprietary font/icon refs in runtime source', hits.length === 0, hits.length ? hits.join('; ') : '0 命中');

// 4. 题库按作者决定开源：.gitignore 不再忽略，6 个 JSON 在仓
const gi = read('.gitignore');
const giLines = gi.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const banksIgnored = giLines.some((l) => l === 'public/content/banks/' || l === 'public/content/banks');
const banks = fs.existsSync(path.join(ROOT, 'public/content/banks'))
  ? fs.readdirSync(path.join(ROOT, 'public/content/banks')).filter((f) => f.endsWith('.json')).sort()
  : [];
check('banks not ignored & 6 JSON present', !banksIgnored && banks.length === 6, `ignored=${banksIgnored}, files=${banks.join(', ')}`);

// 5. 对外 Android 版移除 Device Owner 组件
const doFiles = [
  'android-shell/java/com/recur/app/KioskManager.java',
  'android-shell/java/com/recur/app/RecurDeviceAdminReceiver.java',
  'android-shell/res/xml/device_admin_receiver.xml',
];
const doPresent = doFiles.filter(exists);
check('Device Owner files removed', doPresent.length === 0, doPresent.length ? doPresent.join(', ') : '0 个 DO 文件');
const manifestTxt = read('android-shell/AndroidManifest.xml');
check('manifest has no Device Owner receiver/permission', !/RecurDeviceAdminReceiver|BIND_DEVICE_ADMIN|device_admin_receiver|android\.app\.device_admin/.test(manifestTxt), '无 DO receiver / BIND_DEVICE_ADMIN');
const mainTxt = read('android-shell/java/com/recur/app/MainActivity.java');
check('MainActivity has no KioskManager/DevicePolicy refs', !/KioskManager|DevicePolicyManager|RecurDeviceAdminReceiver/.test(mainTxt), '仅保留无副作用降级桩');
check('manifest has no vendor native-library whitelist', !/uses-native-library/.test(manifestTxt), '未声明 libcdsprpc/libOpenCL 等');

// 6. 原生库策略：允许的 llama.cpp CPU 库 + NDK 在仓；闭源/许可不明库不在仓
const jniDir = 'android-shell/jniLibs/arm64-v8a';
const jni = fs.existsSync(path.join(ROOT, jniDir)) ? fs.readdirSync(path.join(ROOT, jniDir)).sort() : [];
const mustHave = [
  'libllama.so', 'libllama-common.so', 'libllama-completion-impl.so', 'libllama-cli.so',
  'libggml.so', 'libggml-base.so', 'libggml-cpu.so', 'libc++_shared.so',
];
const missingLibs = mustHave.filter((x) => !jni.includes(x));
check('llama.cpp CPU libs + NDK libc++ present', missingLibs.length === 0, `缺失 ${missingLibs.length}：${missingLibs.join(', ') || '无'}；全部：${jni.join(', ')}`);
const forbiddenLibs = jni.filter((f) => /^libggml-hexagon\.so$|^libggml-htp-|^libadreno-opencl-kernels\.so$/.test(f));
check('Qualcomm Hexagon/HTP/Adreno libs absent', forbiddenLibs.length === 0, forbiddenLibs.length ? forbiddenLibs.join(', ') : '0 个闭源/许可不明库');
const weights = walk('.', ['.gguf', '.ggml', '.bin']).filter((f) => !f.startsWith('node_modules/'));
check('model weight files absent', weights.length === 0, weights.length ? weights.join(', ') : '0 个权重文件');

// 7. 构建/下载说明
const buildDoc = read('docs/BUILD-AND-DOWNLOAD.md');
check('build/download doc covers excluded libs & weights', /libggml-hexagon\.so/.test(buildDoc) && /libadreno-opencl-kernels\.so/.test(buildDoc) && /OmniEdu-Pro-4B-Q4_K_M\.gguf/.test(buildDoc) && /huggingface\.co/i.test(buildDoc) && /LLAMA_DEVICE/.test(buildDoc), 'docs/BUILD-AND-DOWNLOAD.md');

// 8. 敏感信息 / 设备序列号 / 私有路径
const scanFiles = [
  ...walk('src', ['.ts', '.tsx']),
  ...walk('scripts', ['.mjs', '.js']),
  ...walk('public/content', ['.json']),
  ...walk('android-shell', ['.java', '.xml', '.md']),
  ...walk('docs', ['.md']),
  'index.html', 'package.json', 'vite.config.ts', 'README.md',
];
const secretRe = /sk-[A-Za-z0-9]{16,}|VITE_DEEPSEEK_API_KEY\s*=\s*['"][^'"]+|HA2N0RMN|3B15CU|D:\\workstreams|D:\\英语语音库|D:\\RECUR/;
const secretHits = [];
for (const f of scanFiles) {
  if (f === 'scripts/audit-open-source.mjs') continue;
  const m = read(f).match(secretRe);
  if (m) secretHits.push(`${f}: ${m[0].slice(0, 40)}`);
}
check('no secrets / device serial / private paths', secretHits.length === 0, secretHits.length ? secretHits.join('; ') : '0 命中');

// 9. 签名 / env / APK 不入库
const allFiles = walk('.', []);
const risky = allFiles.filter((f) => /\.(keystore|jks|p12|pem|apk|aab)$/i.test(f) || /(^|[\\/])\.env(\.|$)/.test(f));
check('no signing files / APK / .env in staging', risky.length === 0, risky.length ? risky.join('; ') : '0 命中');

// 10. npm 许可
const lock = JSON.parse(read('package-lock.json'));
const counts = {};
const flagged = [];
for (const [k, v] of Object.entries(lock.packages || {})) {
  if (!k.startsWith('node_modules/')) continue;
  const lic = v.license || 'UNKNOWN';
  counts[lic] = (counts[lic] || 0) + 1;
  if (!lic || /GPL|UNKNOWN|UNLICENSED|SEE LICENSE/i.test(lic)) flagged.push(`${k.replace(/^node_modules\//, '')}@${v.version} (${lic})`);
}
result.npm = { total: Object.values(counts).reduce((a, b) => a + b, 0), counts, flagged };
check('npm licenses permissive', flagged.length === 0, `${result.npm.total} 个包，分布 ${JSON.stringify(counts)}；风险 ${flagged.length}`);

// 11. .gitignore 保护项
result.gitignoreProtects = {
  banksOpen: !banksIgnored,
  voiceIndex: giLines.includes('public/content/voice-index.json'),
  apk: giLines.includes('*.apk'),
  keystore: giLines.includes('*.keystore'),
  closedNative: giLines.some((l) => l.includes('libggml-hexagon.so')) && giLines.some((l) => l.includes('libadreno-opencl-kernels.so')),
  weights: giLines.includes('*.gguf'),
};
check('gitignore policy (banks open, voice/APK/keystore/closed libs/weights ignored)', Object.values(result.gitignoreProtects).every(Boolean), JSON.stringify(result.gitignoreProtects));

result.summary = { pass: failed === 0, failed, totalChecks: Object.keys(result.checks).length };
fs.mkdirSync(path.join(ROOT, 'audit'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'audit/open-source-check.json'), JSON.stringify(result, null, 2) + '\n');
console.log(`\nSUMMARY: ${failed === 0 ? 'ALL PASS' : failed + ' FAILED'} (${result.summary.totalChecks - failed}/${result.summary.totalChecks}); report -> audit/open-source-check.json`);
process.exit(failed === 0 ? 0 : 1);
