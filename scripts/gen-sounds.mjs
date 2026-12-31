// RECUR 1.2.0 · 包内点击交互音效本地合成器（④ 音效块 · Apple 质感重做版）
// 纯 Node 本地实现，零远端依赖：手写 PCM + WAV 头，16-bit mono 44.1kHz。
// 产物：public/sounds/<name>.wav + public/sounds/manifest.json
// 用法：node scripts/gen-sounds.mjs
//
// 设计口径（apple-design SKILL.md §13 多模态反馈 + §1 即时响应）：
//  - 短、干脆、轻、低干扰；只在有意义的时刻响；起音 1–2ms 快起，指数自然衰减，无长尾电子音。
//  - 材质词汇：木质轻触 / 膜片 tick / 纸页 swish / 低沉稳 thunk / 玻璃木琴 plink；
//    激励 = 短噪声瞬态 + 阻尼谐振体（基音 + 低强度非谐泛音），不靠纯正弦 beep。
//  - 峰值统一归一到 -4 dBFS；相邻音效音量归一、彼此可区分；并发由运行端限流 + 冷却。
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT_DIR = join(ROOT, 'public', 'sounds');

const SR = 44100; // 采样率
const TARGET_PEAK = 10 ** (-4 / 20); // -4 dBFS
const ATTACK_MS = 2;
const RELEASE_MS = 6;

const log = (...a) => console.log('[gen-sounds]', ...a);

// 可复现的确定性 PRNG（mulberry32），保证每次生成字节一致
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = Math.PI * 2;

// 一阶低通（噪声整形，去掉毛刺高频）
function makeLp(alpha) {
  let y = 0;
  return (x) => {
    y += alpha * (x - y);
    return y;
  };
}

// 一阶高通（去掉直流/低频闷响，保留敲击瞬态）
function makeHp(alpha) {
  let y = 0;
  let prevX = 0;
  return (x) => {
    y = alpha * (y + x - prevX);
    prevX = x;
    return y;
  };
}

// 阻尼谐振体：基音 + 低强度非谐泛音，指数自然衰减
function body(t, freqs, gains, tauSec) {
  let v = 0;
  for (let i = 0; i < freqs.length; i += 1) {
    v += Math.sin(TAU * freqs[i] * t) * gains[i];
  }
  return v * Math.exp(-t / tauSec);
}

// 短噪声激励（先高通后低通塑形）
function noiseBurst(rng, len, hpAlpha, lpAlpha) {
  const hp = makeHp(hpAlpha);
  const lp = makeLp(lpAlpha);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = lp(hp(rng() * 2 - 1));
  }
  return out;
}

// 通用：起音/尾部淡入淡出，防爆音
function applyFades(out) {
  const at = Math.max(1, Math.floor((SR * ATTACK_MS) / 1000));
  const rel = Math.max(1, Math.floor((SR * RELEASE_MS) / 1000));
  for (let i = 0; i < Math.min(at, out.length); i += 1) out[i] *= i / at;
  for (let i = 0; i < Math.min(rel, out.length); i += 1) {
    out[out.length - 1 - i] *= i / rel;
  }
}

// 峰值归一化到目标电平
function normalize(out) {
  let max = 0;
  for (const s of out) max = Math.max(max, Math.abs(s));
  if (max < 1e-7) return out;
  const g = TARGET_PEAK / max;
  for (let i = 0; i < out.length; i += 1) out[i] *= g;
  return out;
}

/* ---------------- 各音效合成（物理材质感） ---------------- */

// tap：木质桌面轻触 —— 短高频噪声瞬态 + 1500Hz 阻尼木体，38ms
function genTap() {
  const n = Math.floor(SR * 0.038);
  const out = new Float32Array(n);
  const rng = mulberry32(101);
  const burst = noiseBurst(rng, Math.floor(SR * 0.003), 0.55, 0.35);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    const tau = 0.013;
    const env = Math.exp(-t / tau);
    const resonance = body(t, [1500, 920], [1, 0.42], tau);
    const noise = i < burst.length ? burst[i] * 0.5 : 0;
    out[i] = resonance * 0.9 + noise;
  }
  return out;
}

// toggle：膜片/开关 tick —— 短促闷击 + 820Hz 微降频膜片，55ms
function genToggle() {
  const n = Math.floor(SR * 0.055);
  const out = new Float32Array(n);
  const rng = mulberry32(102);
  const burst = noiseBurst(rng, Math.floor(SR * 0.0025), 0.4, 0.22);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    const f = 860 - 100 * Math.min(1, t / 0.03);
    const tau = 0.018;
    const env = Math.exp(-t / tau);
    const resonance = body(t, [f, f * 2.02], [1, 0.18], tau);
    const noise = i < burst.length ? burst[i] * 0.35 : 0;
    out[i] = resonance * 0.85 + noise;
  }
  return out;
}

// segment：分段控件轻嗒 —— 更钝更低的 1120Hz 短嗒，50ms
function genSegment() {
  const n = Math.floor(SR * 0.05);
  const out = new Float32Array(n);
  const rng = mulberry32(103);
  const burst = noiseBurst(rng, Math.floor(SR * 0.003), 0.3, 0.18);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    const tau = 0.015;
    const env = Math.exp(-t / tau);
    const resonance = body(t, [1120, 700], [1, 0.5], tau);
    const noise = i < burst.length ? burst[i] * 0.3 : 0;
    out[i] = resonance * 0.8 + noise;
  }
  return out;
}

// nav：轻快滑过 whoosh —— 塑形噪声 swell，无电子音，110ms
function genNav() {
  const n = Math.floor(SR * 0.11);
  const out = new Float32Array(n);
  const rng = mulberry32(104);
  const hp = makeHp(0.16);
  const lp = makeLp(0.32);
  for (let i = 0; i < n; i += 1) {
    const env = Math.sin((Math.PI * i) / n); // 起-落 swell
    const raw = hp(lp(rng() * 2 - 1));
    out[i] = raw * env * 0.5;
  }
  return out;
}

// submit：沉稳按压 thunk —— 低体共振 190/95Hz + 低频瞬态，150ms
function genSubmit() {
  const n = Math.floor(SR * 0.15);
  const out = new Float32Array(n);
  const rng = mulberry32(105);
  const burst = noiseBurst(rng, Math.floor(SR * 0.004), 0.2, 0.08);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    const tau = 0.055;
    const env = Math.exp(-t / tau);
    const resonance = body(t, [190, 95, 380], [1, 0.6, 0.16], tau);
    const noise = i < burst.length ? burst[i] * 0.4 : 0;
    out[i] = resonance * 0.9 + noise;
  }
  return out;
}

// 玻璃/木琴 plink：单音（阻尼短泛音，无长尾）
function plink(t0, f, tauSec, rng) {
  const partials = [f, f * 2.01, f * 3.02];
  const gains = [1, 0.26, 0.1];
  return (t) => body(t, partials, gains, tauSec);
}

// correct：上行两音 E5→G5，240ms
function genCorrect() {
  const n = Math.floor(SR * 0.24);
  const out = new Float32Array(n);
  const notes = [
    { at: 0, f: 659.25, tau: 0.07 },
    { at: 0.11, f: 783.99, tau: 0.07 },
  ];
  const rng = mulberry32(106);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    let v = 0;
    for (const note of notes) {
      if (t >= note.at) v += plink(note.at, note.f, note.tau, rng)(t - note.at) * 0.85;
    }
    out[i] = v;
  }
  return out;
}

// wrong：柔和下行提示 G4→E4，三角化质感，200ms
function genWrong() {
  const n = Math.floor(SR * 0.2);
  const out = new Float32Array(n);
  const notes = [
    { at: 0, f: 392.0, tau: 0.06 },
    { at: 0.09, f: 329.63, tau: 0.06 },
  ];
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    let v = 0;
    for (const note of notes) {
      if (t >= note.at) v += body(t - note.at, [note.f, note.f * 1.5], [1, 0.18], note.tau) * 0.7;
    }
    out[i] = v;
  }
  return out;
}

// flip：纸页/薄膜翻动 —— 高通噪声 swish，85ms
function genFlip() {
  const n = Math.floor(SR * 0.085);
  const out = new Float32Array(n);
  const rng = mulberry32(108);
  const hp = makeHp(0.45);
  const lp = makeLp(0.5);
  let prev = 0;
  for (let i = 0; i < n; i += 1) {
    const raw = hp(lp(rng() * 2 - 1));
    // 双小鼓包：先轻后扬，像纸页翻过
    const p1 = Math.exp(-Math.pow((i / n - 0.3) / 0.18, 2));
    const p2 = Math.exp(-Math.pow((i / n - 0.72) / 0.2, 2));
    const env = 0.6 * p1 + 0.4 * p2;
    out[i] = (raw - prev * 0.4) * env * 0.5;
    prev = raw;
  }
  return out;
}

// sheet：弹层 pop —— 低通 puff + 300Hz 快速 swell，110ms
function genSheet() {
  const n = Math.floor(SR * 0.11);
  const out = new Float32Array(n);
  const rng = mulberry32(109);
  const lp = makeLp(0.12);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    const f = 300 + 120 * Math.min(1, t / 0.03);
    const tau = 0.045;
    const env = Math.exp(-t / tau);
    const puff = i < SR * 0.03 ? lp(rng() * 2 - 1) * 0.35 : 0;
    out[i] = body(t, [f, f * 2], [1, 0.16], tau) * 0.75 + puff * env;
  }
  return out;
}

// complete：三音琶音 E5→G5→B5，360ms
function genComplete() {
  const n = Math.floor(SR * 0.36);
  const out = new Float32Array(n);
  const notes = [
    { at: 0, f: 659.25, tau: 0.09 },
    { at: 0.105, f: 783.99, tau: 0.09 },
    { at: 0.21, f: 987.77, tau: 0.09 },
  ];
  const rng = mulberry32(110);
  for (let i = 0; i < n; i += 1) {
    const t = i / SR;
    let v = 0;
    for (const note of notes) {
      if (t >= note.at) v += plink(note.at, note.f, note.tau, rng)(t - note.at) * 0.8;
    }
    out[i] = v;
  }
  return out;
}

const SOUNDS = [
  { name: 'tap', gen: genTap },
  { name: 'toggle', gen: genToggle },
  { name: 'segment', gen: genSegment },
  { name: 'nav', gen: genNav },
  { name: 'submit', gen: genSubmit },
  { name: 'correct', gen: genCorrect },
  { name: 'wrong', gen: genWrong },
  { name: 'flip', gen: genFlip },
  { name: 'sheet', gen: genSheet },
  { name: 'complete', gen: genComplete },
];

/* ---------------- WAV 编码 ---------------- */

function encodeWav(out) {
  const dataLen = out.length * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE((SR * 2) / 8, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataLen, 40);
  let off = 44;
  for (let i = 0; i < out.length; i += 1) {
    const s = Math.max(-1, Math.min(1, out[i]));
    buf.writeInt16LE(Math.round(s * 32767), off);
    off += 2;
  }
  return buf;
}

function peakDbfs(out) {
  let max = 0;
  for (const s of out) max = Math.max(max, Math.abs(s));
  if (max < 1e-7) return -Infinity;
  return 20 * Math.log10(max);
}

// 有效值（RMS），用于报告响度归一一致性
function rmsDbfs(out) {
  let sum = 0;
  for (const s of out) sum += s * s;
  const rms = Math.sqrt(sum / Math.max(1, out.length));
  if (rms < 1e-7) return -Infinity;
  return 20 * Math.log10(rms);
}

/* ---------------- 主流程 ---------------- */

mkdirSync(OUT_DIR, { recursive: true });

const manifest = {
  sampleRate: SR,
  bitDepth: 16,
  channels: 1,
  encoding: 'pcm',
  generatedAt: new Date().toISOString(),
  note: 'RECUR 包内点击交互音效（Apple 质感重做）；本地离线打包；实体材质采样/合成，2ms 快起音、指数自然衰减、无长尾电子音；峰值 -4 dBFS，尾部 6ms 渐出。',
  sounds: [],
};

const seenHashes = new Set();

for (const { name, gen } of SOUNDS) {
  const out = gen();
  applyFades(out);
  normalize(out);
  const wav = encodeWav(out);
  const sha = createHash('sha256').update(wav).digest('hex');
  if (seenHashes.has(sha)) throw new Error(`音效重复：${name} SHA256 与已有素材相同`);
  seenHashes.add(sha);

  const file = `${name}.wav`;
  writeFileSync(join(OUT_DIR, file), wav);
  const durationMs = Math.round((out.length / SR) * 1000);
  manifest.sounds.push({
    name,
    file,
    durationMs,
    bytes: wav.length,
    sha256: sha,
    peakDbfs: Number(peakDbfs(out).toFixed(2)),
    rmsDbfs: Number(rmsDbfs(out).toFixed(2)),
  });
  log(`${name}.wav ${durationMs}ms ${wav.length}B peak=${manifest.sounds.at(-1).peakDbfs}dBFS rms=${manifest.sounds.at(-1).rmsDbfs}dBFS sha=${sha.slice(0, 12)}…`);
}

writeFileSync(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
log(`manifest.json 写入，共 ${manifest.sounds.length} 个音效`);
