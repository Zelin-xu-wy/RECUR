/**
 * RECUR · Round 10 视觉素材生成器（纯本地，离线可重复再生）
 * ----------------------------------------------------------------------------
 * 职责（只碰素材 / 本脚本 / manifest；不改 src/**、不改 android-verify.mjs、不碰设备）：
 *  1. 确定性生成 public/art-r10/ 与 public/textures-r10/ 下的高分辨率 PNG：
 *       - 5 张学科主视觉 2560×1600（math/physics/machine/english/chinese）
 *       - 8 张路由氛围背景 2560×1600（today/bank/mistakes/practice/review/me/voice/records）
 *       - 5 张章节级点缀插画 1600×1200（orbit/stack/wave/nodes/lattice）
 *       - 12 张 2048×2048 高分辨纹理（纸纤维/拉丝钢/阳极氧化铝/磨砂玻璃/碳纤维/
 *         电路/蓝图网格/黑板/皮革/水彩晕染/全息箔/木纹，各唯一）
 *  2. 手写 PNG 编码器（RGBA 8bit，deflate level 0 存储块，浏览器可解码）；
 *     像素内容按种子确定性再生，同一脚本两次产出字节一致。
 *  3. 扫描 r10 产物计算字节 / SHA256，与 manifest 内 r9 条目交叉查重；
 *     重复哈希 / 空文件 / 清单外散落文件直接非零退出。
 *  4. 保留 manifest 内 r9 条目，追加 round10 段（id/路径/尺寸/字节/用途/主题色/
 *     建议接入位置/CSS 类名/路由映射）。
 *
 * 运行：
 *   node scripts/gen-artwork-r10.mjs            # 生成素材 + 重建清单 r10 段
 *   node scripts/gen-artwork-r10.mjs --check   # 只校验现有 r10 产物与清单（不写图）
 *
 * 设计约束（Apple HIG / 工程红线）：
 *  - 全部素材离线打包进 APK，不联网、不下载远端资源；
 *  - 配色沿用 r9 学科盘：action #0066cc / success #1f7a46 / warn #995200 /
 *    error #c7362f / 中性灰 #666；低饱和柔光，装饰层不压内容；
 *  - 每个文件在注册表内登记明确用途与建议接入位置，不塞重复垃圾图；
 *  - 纹理/插画为低对比装饰层，实际接线时由 CSS 控制透明度（参考 r9 --art-* 体系）。
 */
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PUBLIC = join(ROOT, 'public');
const ART_R10 = join(PUBLIC, 'art-r10');
const TEX_R10 = join(PUBLIC, 'textures-r10');
const MANIFEST = join(PUBLIC, 'artwork-manifest.json');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/* ------------------------------------------------------------------ PNG 编码 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** 编码 RGBA 像素缓冲（width*height*4 字节）为 PNG（颜色类型 6，8 位）；level 0 存储块保留体积 */
function encodePng(width, height, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: none
    pixels.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 0 }); // 存储块：近原始体积，解码等价于普通 deflate
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 自检：解析 PNG，膨胀 IDAT 校验像素长度，返回 { width, height, pixels } */
function decodePng(buf) {
  if (buf.length < 8 || buf[0] !== 137 || buf[1] !== 80) throw new Error('非法 PNG 签名');
  let off = 8;
  let width = 0;
  let height = 0;
  let idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6) throw new Error('非 8bit RGBA PNG');
    } else if (type === 'IDAT') {
      idat.push(Buffer.from(data));
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4 + 1;
  if (raw.length !== stride * height) throw new Error(`IDAT 像素长度不符: ${raw.length} != ${stride * height}`);
  return { width, height, pixels: raw };
}

/* -------------------------------------------------------------- 确定性噪声 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hashSeed = (seed, k) => (seed ^ Math.imul(k + 0x9e3779b9, 0x85ebca6b)) >>> 0;

/** 周期性噪声晶格（period 取模，可无缝平铺），返回 Float32Array(period*period) */
function makeNoiseTile(seed, period = 256) {
  const rng = mulberry32(seed);
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return g;
}

function sampleTile(tile, period, u, v) {
  const xf = u * period;
  const yf = v * period;
  const x0 = Math.floor(xf) % period;
  const y0 = Math.floor(yf) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const tx = xf - Math.floor(xf);
  const ty = yf - Math.floor(yf);
  const v00 = tile[y0 * period + x0];
  const v10 = tile[y0 * period + x1];
  const v01 = tile[y1 * period + x0];
  const v11 = tile[y1 * period + x1];
  const lx = v00 + (v10 - v00) * tx;
  const ly = v01 + (v11 - v01) * tx;
  return lx + (ly - lx) * ty;
}

const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
const mix = (a, b, t) => a + (b - a) * t;

function hsl2rgb(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
  };
  return [clamp255(f(0) * 255), clamp255(f(8) * 255), clamp255(f(4) * 255)];
}

/* ------------------------------------------------------------- 像素基础 */

function makeCanvas(w, h, base, alpha = 255) {
  const px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    px[i * 4] = base[0];
    px[i * 4 + 1] = base[1];
    px[i * 4 + 2] = base[2];
    px[i * 4 + 3] = alpha;
  }
  return px;
}

/** 径向柔边光斑叠加 */
function blob(px, w, h, cx, cy, radius, color, alpha) {
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(w - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(h - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy) / radius;
      if (d > 1) continue;
      const fall = (1 - d) * (1 - d);
      const a = clamp255(alpha * fall);
      const i = (y * w + x) * 4;
      const m = (c, k) => clamp255(px[i + c] * (1 - fall) + color[c] * fall);
      px[i] = m(0, 0);
      px[i + 1] = m(1, 1);
      px[i + 2] = m(2, 2);
      px[i + 3] = Math.max(px[i + 3], a);
    }
  }
}

/** 细颗粒层：按噪声 tile 给 RGB 加低振幅扰动 */
function grainLayer(px, w, h, seed, amp = 7) {
  const tile = makeNoiseTile(seed, 256);
  const tile2 = makeNoiseTile(hashSeed(seed, 2), 64);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = sampleTile(tile, 256, x / w, y / h) * 0.7 + sampleTile(tile2, 64, x / w, y / h) * 0.3;
      const i = (y * w + x) * 4;
      const d = (n - 0.5) * amp;
      px[i] = clamp255(px[i] + d);
      px[i + 1] = clamp255(px[i + 1] + d);
      px[i + 2] = clamp255(px[i + 2] + d);
    }
  }
}

/* ------------------------------------------------- 低分辨率线稿 mask（放大到全幅） */

function distSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function paintSeg(mask, mw, mh, x1, y1, x2, y2, width, strength) {
  width *= 1.7;
  const X1 = (x1 / 100) * mw;
  const Y1 = (y1 / 100) * mh;
  const X2 = (x2 / 100) * mw;
  const Y2 = (y2 / 100) * mh;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const d = distSeg(x, y, X1, Y1, X2, Y2);
      if (d <= width) {
        const s = strength * (1 - d / width);
        mask[y * mw + x] = Math.max(mask[y * mw + x], s);
      }
    }
  }
}

function paintCircle(mask, mw, mh, cx, cy, r, width, strength) {
  width *= 1.7;
  const px = (cx / 100) * mw;
  const py = (cy / 100) * mh;
  const R = (r / 100) * Math.min(mw, mh);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const d = Math.abs(Math.hypot(x - px, y - py) - R);
      if (d <= width) {
        const s = strength * (1 - d / width);
        mask[y * mw + x] = Math.max(mask[y * mw + x], s);
      }
    }
  }
}

function paintGear(mask, mw, mh, cx, cy, r, teeth, width, strength) {
  width *= 1.7;
  const px = (cx / 100) * mw;
  const py = (cy / 100) * mh;
  const R = (r / 100) * Math.min(mw, mh);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const dx = x - px;
      const dy = y - py;
      const d = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const tooth = Math.max(0, Math.cos(ang * teeth));
      const rr = R * (1 + 0.16 * tooth);
      const ring = Math.abs(d - rr);
      if (ring <= width) {
        const s = strength * (1 - ring / width);
        mask[y * mw + x] = Math.max(mask[y * mw + x], s);
      }
    }
  }
}

function paintDot(mask, mw, mh, cx, cy, r, strength) {
  const px = (cx / 100) * mw;
  const py = (cy / 100) * mh;
  const rr = (r / 100) * Math.min(mw, mh);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      if (Math.hypot(x - px, y - py) <= rr) {
        mask[y * mw + x] = Math.max(mask[y * mw + x], strength);
      }
    }
  }
}

/** 线稿配方：在低分辨率 mask 上作画，motif 类型由 spec.motif 决定 */
function paintMotif(mask, mw, mh, spec) {
  const m = spec.motif;
  const w = mw / 100;
  const h = mh / 100;
  if (m === 'math') {
    paintSeg(mask, mw, mh, 12, 64, 88, 64, 1.1 * w, 0.85);
    paintSeg(mask, mw, mh, 50, 18, 50, 86, 1.1 * w, 0.85);
    // 抛物线
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const t = (x / mw - 0.5) * 2;
        const curve = 64 - t * t * 34;
        const d = Math.abs(y / mh * 100 - curve);
        if (d < 3.2) mask[y * mw + x] = Math.max(mask[y * mw + x], 0.8 * (1 - d / 3.2));
      }
    }
    paintSeg(mask, mw, mh, 66, 62, 82, 62, 1.0 * w, 0.8);
    paintSeg(mask, mw, mh, 82, 62, 74, 34, 1.0 * w, 0.8);
    paintSeg(mask, mw, mh, 74, 34, 66, 62, 1.0 * w, 0.8);
    paintDot(mask, mw, mh, 50, 30, 1.6, 0.9);
    paintDot(mask, mw, mh, 28, 62, 1.3, 0.9);
    paintDot(mask, mw, mh, 72, 62, 1.3, 0.9);
    paintDot(mask, mw, mh, 74, 34, 1.3, 0.9);
  } else if (m === 'physics') {
    paintSeg(mask, mw, mh, 22, 74, 78, 40, 1.4 * w, 0.85); // 斜面
    paintSeg(mask, mw, mh, 22, 74, 78, 74, 1.1 * w, 0.7);
    paintDot(mask, mw, mh, 44, 58, 3.4, 0.9); // 小球
    // 光路折线
    paintSeg(mask, mw, mh, 18, 30, 40, 44, 1.0 * w, 0.75);
    paintSeg(mask, mw, mh, 40, 44, 70, 30, 1.0 * w, 0.75);
    // 正弦波
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const t = x / mw;
        const wave = 82 + Math.sin(t * Math.PI * 4) * 5;
        const d = Math.abs(y / mh * 100 - wave);
        if (d < 2.6) mask[y * mw + x] = Math.max(mask[y * mw + x], 0.75 * (1 - d / 2.6));
      }
    }
    paintDot(mask, mw, mh, 70, 30, 1.4, 0.9);
  } else if (m === 'machine') {
    paintGear(mask, mw, mh, 38, 50, 22, 9, 1.3 * w, 0.85);
    paintGear(mask, mw, mh, 66, 62, 14, 8, 1.2 * w, 0.8);
    paintSeg(mask, mw, mh, 48, 44, 58, 56, 1.2 * w, 0.8);
    paintCircle(mask, mw, mh, 38, 50, 7, 1.0 * w, 0.75);
    paintCircle(mask, mw, mh, 66, 62, 5, 1.0 * w, 0.75);
    paintSeg(mask, mw, mh, 20, 78, 58, 78, 1.0 * w, 0.6);
  } else if (m === 'english') {
    // 打开的书：两页折线
    paintSeg(mask, mw, mh, 50, 34, 22, 44, 1.2 * w, 0.8);
    paintSeg(mask, mw, mh, 50, 34, 78, 44, 1.2 * w, 0.8);
    paintSeg(mask, mw, mh, 22, 44, 22, 76, 1.1 * w, 0.7);
    paintSeg(mask, mw, mh, 78, 44, 78, 76, 1.1 * w, 0.7);
    paintSeg(mask, mw, mh, 22, 76, 50, 68, 1.1 * w, 0.7);
    paintSeg(mask, mw, mh, 78, 76, 50, 68, 1.1 * w, 0.7);
    // 对话气泡
    paintCircle(mask, mw, mh, 70, 26, 9, 1.0 * w, 0.75);
    paintSeg(mask, mw, mh, 64, 32, 58, 40, 1.0 * w, 0.7);
    paintDot(mask, mw, mh, 30, 28, 1.5, 0.9);
    paintDot(mask, mw, mh, 70, 26, 1.3, 0.9);
  } else if (m === 'chinese') {
    // 书卷 + 方格
    paintSeg(mask, mw, mh, 24, 34, 76, 34, 1.2 * w, 0.75);
    paintSeg(mask, mw, mh, 24, 72, 76, 72, 1.2 * w, 0.75);
    paintSeg(mask, mw, mh, 24, 34, 24, 72, 1.1 * w, 0.7);
    paintSeg(mask, mw, mh, 76, 34, 76, 72, 1.1 * w, 0.7);
    // 毛笔笔意斜线
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const t = x / mw;
        const brush = 56 - t * 18;
        const d = Math.abs(y / mh * 100 - brush);
        if (d < 4) mask[y * mw + x] = Math.max(mask[y * mw + x], 0.7 * (1 - d / 4));
      }
    }
    paintSeg(mask, mw, mh, 38, 48, 56, 62, 1.0 * w, 0.6);
    paintDot(mask, mw, mh, 66, 58, 1.4, 0.9);
  } else if (m === 'route') {
    // 路由骨架：大圆环 + 斜线段 + 节点，低强度
    paintCircle(mask, mw, mh, 70, 30, 18, 0.9 * w, 0.45);
    paintCircle(mask, mw, mh, 22, 70, 12, 0.9 * w, 0.4);
    paintSeg(mask, mw, mh, 18, 66, 66, 34, 0.9 * w, 0.4);
    paintSeg(mask, mw, mh, 30, 24, 78, 70, 0.8 * w, 0.3);
    paintDot(mask, mw, mh, 22, 70, 1.6, 0.6);
    paintDot(mask, mw, mh, 70, 30, 1.6, 0.6);
    paintDot(mask, mw, mh, 66, 34, 1.2, 0.6);
  } else if (m === 'orbit') {
    paintCircle(mask, mw, mh, 50, 50, 10, 1.1 * w, 0.8);
    paintCircle(mask, mw, mh, 50, 50, 24, 1.0 * w, 0.7);
    paintCircle(mask, mw, mh, 50, 50, 34, 0.9 * w, 0.55);
    paintDot(mask, mw, mh, 74, 34, 2.2, 0.9);
    paintDot(mask, mw, mh, 26, 66, 1.8, 0.85);
    paintDot(mask, mw, mh, 50, 50, 2.6, 0.9);
  } else if (m === 'stack') {
    for (let i = 0; i < 4; i++) {
      const off = i * 7;
      paintSeg(mask, mw, mh, 28 + off, 40 + off, 72 + off, 40 + off, 1.1 * w, 0.7 - i * 0.08);
      paintSeg(mask, mw, mh, 28 + off, 40 + off, 28 + off, 66 + off, 1.1 * w, 0.65 - i * 0.08);
      paintSeg(mask, mw, mh, 72 + off, 40 + off, 72 + off, 66 + off, 1.1 * w, 0.65 - i * 0.08);
    }
    paintDot(mask, mw, mh, 50, 52, 1.6, 0.9);
  } else if (m === 'wave') {
    for (let k = 0; k < 3; k++) {
      const phase = k * 0.9;
      for (let y = 0; y < mh; y++) {
        for (let x = 0; x < mw; x++) {
          const t = x / mw;
          const wave = 50 + k * 12 + Math.sin(t * Math.PI * 3 + phase) * 6;
          const d = Math.abs(y / mh * 100 - wave);
          if (d < 2.4) mask[y * mw + x] = Math.max(mask[y * mw + x], (0.7 - k * 0.12) * (1 - d / 2.4));
        }
      }
    }
  } else if (m === 'nodes') {
    const pts = [[28, 34], [62, 26], [74, 58], [40, 70], [26, 58]];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      paintSeg(mask, mw, mh, a[0], a[1], b[0], b[1], 1.0 * w, 0.65);
    }
    for (const p of pts) paintDot(mask, mw, mh, p[0], p[1], 2.0, 0.9);
    paintDot(mask, mw, mh, 50, 48, 1.6, 0.85);
  } else if (m === 'lattice') {
    for (let i = 0; i < 5; i++) {
      paintSeg(mask, mw, mh, 18 + i * 16, 26, 18 + i * 16, 74, 0.9 * w, 0.5);
      paintSeg(mask, mw, mh, 18, 30 + i * 11, 82, 30 + i * 11, 0.9 * w, 0.5);
    }
    paintDot(mask, mw, mh, 50, 50, 2.0, 0.9);
  }
}

/** 把 mask 放大合成到全幅像素：主色 → 辅色沿 y 过渡 */
function compositeMask(px, w, h, mask, mw, mh, primary, secondary, alphaMax) {
  for (let y = 0; y < h; y++) {
    const v = (y / h) * mh;
    const y0 = Math.floor(v) % mh;
    const y1 = (y0 + 1) % mh;
    const ty = v - Math.floor(v);
    for (let x = 0; x < w; x++) {
      const u = (x / w) * mw;
      const x0 = Math.floor(u) % mw;
      const x1 = (x0 + 1) % mw;
      const tx = u - Math.floor(u);
      const n00 = mask[y0 * mw + x0];
      const n10 = mask[y0 * mw + x1];
      const n01 = mask[y1 * mw + x0];
      const n11 = mask[y1 * mw + x1];
      const lx = n00 + (n10 - n00) * tx;
      const ly = n01 + (n11 - n01) * tx;
      const s = lx + (ly - lx) * ty;
      if (s <= 0.01) continue;
      const i = (y * w + x) * 4;
      const t = y / h;
      const ink = [70, 74, 82];
      // 线稿墨色：品牌主辅色压 35% 深灰墨，保证浅底上可读
      const cr = mix(mix(primary[0], ink[0], 0.35), mix(secondary[0], ink[0], 0.35), t);
      const cg = mix(mix(primary[1], ink[1], 0.35), mix(secondary[1], ink[1], 0.35), t);
      const cb = mix(mix(primary[2], ink[2], 0.35), mix(secondary[2], ink[2], 0.35), t);
      const a = Math.min(1, s * alphaMax);
      px[i] = clamp255(px[i] * (1 - a) + cr * a);
      px[i + 1] = clamp255(px[i + 1] * (1 - a) + cg * a);
      px[i + 2] = clamp255(px[i + 2] * (1 - a) + cb * a);
    }
  }
}

/* ------------------------------------------------------------- 素材注册表 */

/**
 * kind 决定像素配方；motif 决定线稿；seed 保证再生一致。
 * purpose / cssClass / suggestedRoute 写进清单，供主控接线与审计核对。
 */
const HEROES = [
  { id: 'hero-math', file: 'hero-math.png', motif: 'math', w: 2560, h: 1600, seed: 0x10a10101,
    base: [244, 247, 252], primary: [0, 102, 204], secondary: [31, 122, 70],
    blobs: [{ x: 0.22, y: 0.28, r: 0.46, color: [0, 102, 204], alpha: 20 }, { x: 0.8, y: 0.72, r: 0.4, color: [31, 122, 70], alpha: 14 }],
    purpose: '数学学科主视觉：坐标系/抛物线/三角关键点，蓝绿低柔光',
    cssClass: 'art-r10-hero-math', suggestedRoute: 'subject:math' },
  { id: 'hero-physics', file: 'hero-physics.png', motif: 'physics', w: 2560, h: 1600, seed: 0x10a10102,
    base: [243, 247, 249], primary: [0, 102, 204], secondary: [60, 140, 170],
    blobs: [{ x: 0.28, y: 0.66, r: 0.44, color: [0, 102, 204], alpha: 18 }, { x: 0.78, y: 0.26, r: 0.38, color: [60, 140, 170], alpha: 15 }],
    purpose: '物理学科主视觉：斜面小球/光路/正弦波，冷蓝柔光',
    cssClass: 'art-r10-hero-physics', suggestedRoute: 'subject:physics' },
  { id: 'hero-machine', file: 'hero-machine.png', motif: 'machine', w: 2560, h: 1600, seed: 0x10a10103,
    base: [246, 245, 243], primary: [90, 100, 114], secondary: [153, 82, 0],
    blobs: [{ x: 0.3, y: 0.32, r: 0.44, color: [90, 100, 114], alpha: 16 }, { x: 0.76, y: 0.7, r: 0.38, color: [153, 82, 0], alpha: 12 }],
    purpose: '机械基础主视觉：齿轮/连杆/轴承剖面，钢灰与琥珀柔光',
    cssClass: 'art-r10-hero-machine', suggestedRoute: 'subject:machine' },
  { id: 'hero-english', file: 'hero-english.png', motif: 'english', w: 2560, h: 1600, seed: 0x10a10104,
    base: [244, 248, 245], primary: [31, 122, 70], secondary: [0, 102, 204],
    blobs: [{ x: 0.24, y: 0.3, r: 0.42, color: [31, 122, 70], alpha: 16 }, { x: 0.78, y: 0.68, r: 0.4, color: [0, 102, 204], alpha: 13 }],
    purpose: '英语学科主视觉：打开的书/对话气泡/节点，绿蓝柔光',
    cssClass: 'art-r10-hero-english', suggestedRoute: 'subject:english' },
  { id: 'hero-chinese', file: 'hero-chinese.png', motif: 'chinese', w: 2560, h: 1600, seed: 0x10a10105,
    base: [248, 245, 240], primary: [153, 82, 0], secondary: [102, 102, 102],
    blobs: [{ x: 0.26, y: 0.34, r: 0.42, color: [153, 82, 0], alpha: 14 }, { x: 0.76, y: 0.7, r: 0.38, color: [102, 102, 102], alpha: 12 }],
    purpose: '语文学科主视觉：书卷/方格/毛笔笔意，暖灰琥珀柔光',
    cssClass: 'art-r10-hero-chinese', suggestedRoute: 'subject:chinese' },
];

const ROUTES = [
  { id: 'route-today', file: 'route-today.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20201,
    base: [247, 245, 239], primary: [0, 102, 204], secondary: [153, 82, 0],
    blobs: [{ x: 0.2, y: 0.24, r: 0.46, color: [0, 102, 204], alpha: 15 }, { x: 0.8, y: 0.74, r: 0.42, color: [153, 82, 0], alpha: 12 }],
    purpose: '今日路由氛围背景：晨光暖白 + 蓝琥珀光斑与轻线骨架',
    cssClass: 'art-r10-route-today', suggestedRoute: 'today' },
  { id: 'route-bank', file: 'route-bank.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20202,
    base: [245, 247, 250], primary: [0, 102, 204], secondary: [102, 110, 124],
    blobs: [{ x: 0.24, y: 0.68, r: 0.44, color: [0, 102, 204], alpha: 14 }, { x: 0.78, y: 0.28, r: 0.4, color: [102, 110, 124], alpha: 12 }],
    purpose: '题库路由氛围背景：珍珠中性 + 蓝色光斑与节点骨架',
    cssClass: 'art-r10-route-bank', suggestedRoute: 'bank' },
  { id: 'route-mistakes', file: 'route-mistakes.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20203,
    base: [249, 244, 243], primary: [199, 54, 47], secondary: [102, 102, 102],
    blobs: [{ x: 0.26, y: 0.3, r: 0.44, color: [199, 54, 47], alpha: 13 }, { x: 0.76, y: 0.72, r: 0.38, color: [102, 102, 102], alpha: 10 }],
    purpose: '错题路由氛围背景：低饱和赤陶 + 灰调光斑，不刺眼',
    cssClass: 'art-r10-route-mistakes', suggestedRoute: 'mistakes' },
  { id: 'route-practice', file: 'route-practice.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20204,
    base: [241, 246, 249], primary: [0, 102, 204], secondary: [60, 140, 170],
    blobs: [{ x: 0.22, y: 0.7, r: 0.44, color: [0, 102, 204], alpha: 15 }, { x: 0.8, y: 0.26, r: 0.4, color: [60, 140, 170], alpha: 13 }],
    purpose: '练习路由氛围背景：冷蓝专注场 + 青光斑与线骨架',
    cssClass: 'art-r10-route-practice', suggestedRoute: 'practice' },
  { id: 'route-review', file: 'route-review.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20205,
    base: [247, 246, 241], primary: [153, 82, 0], secondary: [31, 122, 70],
    blobs: [{ x: 0.28, y: 0.28, r: 0.42, color: [153, 82, 0], alpha: 13 }, { x: 0.76, y: 0.7, r: 0.4, color: [31, 122, 70], alpha: 12 }],
    purpose: '复习/掌握度路由氛围背景：琥珀与绿低饱和光斑，回顾感',
    cssClass: 'art-r10-route-review', suggestedRoute: 'review|mastery' },
  { id: 'route-me', file: 'route-me.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20206,
    base: [244, 244, 248], primary: [102, 110, 140], secondary: [102, 102, 102],
    blobs: [{ x: 0.26, y: 0.32, r: 0.44, color: [102, 110, 140], alpha: 14 }, { x: 0.76, y: 0.68, r: 0.38, color: [102, 102, 102], alpha: 10 }],
    purpose: '我的路由氛围背景：中性灰紫 + 克制光斑与节点',
    cssClass: 'art-r10-route-me', suggestedRoute: 'me' },
  { id: 'route-voice', file: 'route-voice.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20207,
    base: [243, 248, 246], primary: [31, 122, 70], secondary: [60, 140, 170],
    blobs: [{ x: 0.22, y: 0.68, r: 0.44, color: [31, 122, 70], alpha: 14 }, { x: 0.78, y: 0.3, r: 0.4, color: [60, 140, 170], alpha: 12 }],
    purpose: '语音库路由氛围背景：青绿声波感 + 柔和光斑',
    cssClass: 'art-r10-route-voice', suggestedRoute: 'voice' },
  { id: 'route-records', file: 'route-records.png', motif: 'route', w: 2560, h: 1600, seed: 0x10a20208,
    base: [246, 244, 239], primary: [153, 82, 0], secondary: [102, 110, 124],
    blobs: [{ x: 0.24, y: 0.28, r: 0.42, color: [153, 82, 0], alpha: 12 }, { x: 0.78, y: 0.72, r: 0.4, color: [102, 110, 124], alpha: 11 }],
    purpose: '学习记录路由氛围背景：米色纸感 + 时间线节点骨架',
    cssClass: 'art-r10-route-records', suggestedRoute: 'records|study' },
];

const ACCENTS = [
  { id: 'accent-orbit', file: 'accent-orbit.png', motif: 'orbit', w: 1600, h: 1200, seed: 0x10a30301,
    base: [245, 247, 251], primary: [0, 102, 204], secondary: [31, 122, 70],
    blobs: [{ x: 0.5, y: 0.5, r: 0.5, color: [0, 102, 204], alpha: 14 }],
    purpose: '章节点缀：同心轨道环 + 卫星节点，用于章节标题侧视觉',
    cssClass: 'art-r10-accent-orbit', suggestedRoute: 'chapter' },
  { id: 'accent-stack', file: 'accent-stack.png', motif: 'stack', w: 1600, h: 1200, seed: 0x10a30302,
    base: [246, 245, 242], primary: [90, 100, 114], secondary: [153, 82, 0],
    blobs: [{ x: 0.5, y: 0.5, r: 0.5, color: [90, 100, 114], alpha: 12 }],
    purpose: '章节点缀：层叠卡片堆叠，用于归类/知识点章节侧视觉',
    cssClass: 'art-r10-accent-stack', suggestedRoute: 'chapter' },
  { id: 'accent-wave', file: 'accent-wave.png', motif: 'wave', w: 1600, h: 1200, seed: 0x10a30303,
    base: [242, 247, 249], primary: [0, 102, 204], secondary: [60, 140, 170],
    blobs: [{ x: 0.5, y: 0.5, r: 0.5, color: [60, 140, 170], alpha: 12 }],
    purpose: '章节点缀：三层渐变波浪，用于语音/节奏类章节侧视觉',
    cssClass: 'art-r10-accent-wave', suggestedRoute: 'chapter' },
  { id: 'accent-nodes', file: 'accent-nodes.png', motif: 'nodes', w: 1600, h: 1200, seed: 0x10a30304,
    base: [245, 248, 245], primary: [31, 122, 70], secondary: [0, 102, 204],
    blobs: [{ x: 0.5, y: 0.5, r: 0.5, color: [31, 122, 70], alpha: 12 }],
    purpose: '章节点缀：节点连线网络，用于知识图谱/关系类章节侧视觉',
    cssClass: 'art-r10-accent-nodes', suggestedRoute: 'chapter' },
  { id: 'accent-lattice', file: 'accent-lattice.png', motif: 'lattice', w: 1600, h: 1200, seed: 0x10a30305,
    base: [247, 245, 241], primary: [153, 82, 0], secondary: [102, 110, 124],
    blobs: [{ x: 0.5, y: 0.5, r: 0.5, color: [153, 82, 0], alpha: 10 }],
    purpose: '章节点缀：纵横网格格架，用于清单/索引类章节侧视觉',
    cssClass: 'art-r10-accent-lattice', suggestedRoute: 'chapter' },
];

const TEXTURES = [
  { id: 'tex-paper-fiber', file: 'paper-fiber-r10.png', kind: 'paper', w: 2048, h: 2048, seed: 0x10a40401,
    purpose: '冷暖中性纸纤维：细纤维走向 + 稀疏纸斑，答题纸/卡片衬底',
    cssClass: 'art-r10-tex-paper' },
  { id: 'tex-brushed-steel', file: 'brushed-steel-r10.png', kind: 'brushed', w: 2048, h: 2048, seed: 0x10a40402,
    purpose: '拉丝钢：竖向细密拉丝 + 中性钢灰，金属感卡片衬底',
    cssClass: 'art-r10-tex-brushed-steel' },
  { id: 'tex-anodized-aluminum', file: 'anodized-aluminum-r10.png', kind: 'anodized', w: 2048, h: 2048, seed: 0x10a40403,
    purpose: '阳极氧化铝：竖纹缎面 + 冷调浅灰，设备/边框质感衬底',
    cssClass: 'art-r10-tex-anodized' },
  { id: 'tex-frost-glass', file: 'frost-glass-r10.png', kind: 'frost', w: 2048, h: 2048, seed: 0x10a40404,
    purpose: '磨砂玻璃：近白高细噪点 + 柔光斑，玻璃表面微质感（区别于 r9 frost）',
    cssClass: 'art-r10-tex-frost' },
  { id: 'tex-carbon-weave', file: 'carbon-weave-r10.png', kind: 'carbon', w: 2048, h: 2048, seed: 0x10a40405,
    purpose: '碳纤维编织：深色斜纹方格编织，深色科技卡片衬底',
    cssClass: 'art-r10-tex-carbon' },
  { id: 'tex-circuit', file: 'circuit-r10.png', kind: 'circuit', w: 2048, h: 2048, seed: 0x10a40406,
    purpose: '电路走线：深色底 + 正交走线与焊盘，电子/机械章节衬底',
    cssClass: 'art-r10-tex-circuit' },
  { id: 'tex-blueprint', file: 'blueprint-grid-r10.png', kind: 'blueprint', w: 2048, h: 2048, seed: 0x10a40407,
    purpose: '蓝图网格：深蓝底 + 浅色细网格与构造线，图纸类衬底',
    cssClass: 'art-r10-tex-blueprint' },
  { id: 'tex-blackboard', file: 'blackboard-r10.png', kind: 'blackboard', w: 2048, h: 2048, seed: 0x10a40408,
    purpose: '黑板：墨绿黑底 + 粉笔细噪与擦拭痕，板书/讲解衬底',
    cssClass: 'art-r10-tex-blackboard' },
  { id: 'tex-leather', file: 'leather-r10.png', kind: 'leather', w: 2048, h: 2048, seed: 0x10a40409,
    purpose: '皮革：暖棕灰颗粒皮纹 + 毛孔点，笔记本/收藏册衬底',
    cssClass: 'art-r10-tex-leather' },
  { id: 'tex-watercolor', file: 'watercolor-wash-r10.png', kind: 'watercolor', w: 2048, h: 2048, seed: 0x10a4040a,
    purpose: '水彩晕染：纸白底 + 蓝绿琥珀软边水渍，柔和封面/空态衬底',
    cssClass: 'art-r10-tex-watercolor' },
  { id: 'tex-holographic', file: 'holographic-foil-r10.png', kind: 'holographic', w: 2048, h: 2048, seed: 0x10a4040b,
    purpose: '全息箔：斜向 pastel 虹彩 + 细剪切线，品牌高光/奖章衬底',
    cssClass: 'art-r10-tex-holographic' },
  { id: 'tex-wood-grain', file: 'wood-grain-r10.png', kind: 'wood', w: 2048, h: 2048, seed: 0x10a4040c,
    purpose: '木纹：暖棕横向木纹带 + 纹理纤维，暖调书房/纸质衬底',
    cssClass: 'art-r10-tex-wood' },
];

/* ------------------------------------------------------------- 通用插画渲染 */

function renderIllustration(spec) {
  const { w, h, seed, base, primary, secondary, blobs, motif } = spec;
  const px = makeCanvas(w, h, base, 255);
  for (const b of blobs) blob(px, w, h, b.x * w, b.y * h, b.r * Math.min(w, h), b.color, b.alpha);
  const mw = Math.max(16, Math.ceil(w / 4));
  const mh = Math.max(16, Math.ceil(h / 4));
  const mask = new Float32Array(mw * mh);
  paintMotif(mask, mw, mh, { motif });
  compositeMask(px, w, h, mask, mw, mh, primary, secondary, 1.0);
  grainLayer(px, w, h, seed, 6);
  return px;
}

/* ------------------------------------------------------------- 纹理配方 */

function renderTexture(spec) {
  const { w, h, seed, kind } = spec;
  const px = Buffer.alloc(w * h * 4);
  const n1 = makeNoiseTile(seed, 256);
  const n2 = makeNoiseTile(hashSeed(seed, 3), 64);
  const n3 = makeNoiseTile(hashSeed(seed, 7), 128);
  const rng = mulberry32(hashSeed(seed, 11));
  // 预生成光斑/水渍位置
  const washes = [];
  const washPalette = [[120, 170, 210], [150, 190, 160], [220, 190, 140]];
  for (let k = 0; k < 6; k++) washes.push({ x: rng(), y: rng(), r: 0.18 + rng() * 0.22, col: washPalette[k % 3] });

  // 电路走线：在 32×32 网格上预生成正交走线与末端焊盘（确定性）
  const GW = 32, GH = 32;
  const cTrace = new Uint8Array(GW * GH);
  if (kind === 'circuit') {
    const cr = mulberry32(hashSeed(seed, 21));
    for (let t = 0; t < 22; t++) {
      let gx = Math.floor(cr() * GW);
      let gy = Math.floor(cr() * GH);
      let horiz = cr() > 0.5;
      const steps = 3 + Math.floor(cr() * 4);
      for (let s = 0; s < steps; s++) {
        if (cTrace[gy * GW + gx] !== 2) cTrace[gy * GW + gx] = 1;
        if (horiz) gx += cr() > 0.5 ? 1 : -1;
        else gy += cr() > 0.5 ? 1 : -1;
        gx = (gx + GW) % GW; gy = (gy + GH) % GH;
        if (cr() > 0.7) horiz = !horiz;
      }
      cTrace[gy * GW + gx] = 2; // 末端焊盘
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      let r = 128, g = 128, b = 128;
      const f1 = sampleTile(n1, 256, u, v);
      const f2 = sampleTile(n2, 64, u, v);
      const f3 = sampleTile(n3, 128, u, v);

      if (kind === 'paper') {
        const fiber = f1 * 0.6 + f3 * 0.4;
        r = 243 + fiber * 9;
        g = 241 + fiber * 8;
        b = 237 + fiber * 7;
        if (f2 > 0.93) { r -= 14; g -= 13; b -= 11; }
      } else if (kind === 'brushed') {
        // 横向拉丝：亮度沿 y 缓慢成带、沿 x 近乎恒定，叠加细横向丝纹
        const band = sampleTile(n3, 128, u * 0.12, v);
        const fine = sampleTile(n2, 64, u * 0.1, v * 3) - 0.5;
        const vv = band * 26 + fine * 12;
        r = 166 + vv; g = 170 + vv; b = 176 + vv;
      } else if (kind === 'anodized') {
        const streak = sampleTile(n2, 64, u * 6, v);
        const sheen = 0.5 + 0.5 * Math.sin(u * Math.PI * 2);
        r = 190 + streak * 16 + sheen * 8;
        g = 196 + streak * 16 + sheen * 8;
        b = 203 + streak * 16 + sheen * 8;
      } else if (kind === 'frost') {
        const frost = f1 * 0.5 + f2 * 0.5;
        r = 249 + frost * 6;
        g = 250 + frost * 6;
        b = 251 + frost * 6;
      } else if (kind === 'carbon') {
        const cell = 28;
        const pa = ((Math.floor((x + y) / cell) % 2) + 2) % 2;
        const pb = ((Math.floor((x - y) / cell) % 2) + 2) % 2;
        const under = pa === pb;
        const fiber = Math.abs(((x + y) % cell) - cell / 2) / cell;
        const base = 34 + f1 * 8;
        const sheen = (under ? 1 : 0) * 12 + fiber * 6;
        r = base + sheen;
        g = base + sheen + 2;
        b = base + sheen + 5;
      } else if (kind === 'circuit') {
        r = 24 + f1 * 5; g = 28 + f1 * 5; b = 36 + f1 * 7;
        const gx = Math.min(GW - 1, Math.floor(u * GW));
        const gy = Math.min(GH - 1, Math.floor(v * GH));
        const cell = cTrace[gy * GW + gx];
        if (cell === 1) { r = 38 + f2 * 8; g = 92; b = 120; }
        else if (cell === 2) { r = 120; g = 150; b = 172; }
      } else if (kind === 'blueprint') {
        r = 26 + f1 * 5; g = 60 + f1 * 6; b = 104 + f1 * 8;
        const gx = x % 64;
        const gy = y % 64;
        if (gx < 2 || gy < 2) { r = 150; g = 190; b = 220; }
        if (gx < 1 || gy < 1) { r = 190; g = 215; b = 235; }
      } else if (kind === 'blackboard') {
        const chalk = f1 * 0.6 + f2 * 0.4;
        r = 32 + chalk * 14;
        g = 40 + chalk * 16;
        b = 36 + chalk * 12;
        if (f3 > 0.86) { r += 18; g += 18; b += 16; } // 擦拭痕
      } else if (kind === 'leather') {
        const pebble = f1 * 0.5 + f3 * 0.5;
        r = 92 + pebble * 26;
        g = 74 + pebble * 22;
        b = 62 + pebble * 18;
        if (f2 > 0.95) { r -= 12; g -= 10; b -= 8; } // 毛孔
      } else if (kind === 'watercolor') {
        r = 248; g = 247; b = 243;
        for (const wsh of washes) {
          const dx = (u - wsh.x) / wsh.r;
          const dy = (v - wsh.y) / wsh.r;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < 1) {
            const fall = (1 - d) * (1 - d) * (0.35 + f3 * 0.3);
            const col = wsh.col;
            r = mix(r, col[0], fall); g = mix(g, col[1], fall); b = mix(b, col[2], fall);
          }
        }
        r += (f1 - 0.5) * 8; g += (f1 - 0.5) * 8; b += (f1 - 0.5) * 8;
      } else if (kind === 'holographic') {
        const hue = ((u * 0.6 + v * 0.4) % 1) * 360;
        const [hr, hg, hb] = hsl2rgb(hue / 360, 0.32, 0.82);
        const shear = Math.abs(((x + y * 2) % 18) - 9) / 9;
        r = mix(hr, 235, shear * 0.25); g = mix(hg, 235, shear * 0.25); b = mix(hb, 238, shear * 0.25);
        r += (f2 - 0.5) * 6; g += (f2 - 0.5) * 6; b += (f2 - 0.5) * 6;
      } else if (kind === 'wood') {
        // 横向木纹：近平行年轮带（小扭曲）+ 沿 x 拉长的长纤维与长丝纹
        const warp = sampleTile(n3, 128, u * 0.3, v) * 1.6;
        const wy = v * 9 + warp;
        const ring = Math.sin(wy * Math.PI * 2) * 0.5 + 0.5;
        const fiber = sampleTile(n2, 64, u * 0.12, v * 2.2);
        const streak = sampleTile(n1, 256, u * 0.08, v * 1.5);
        const shade = (ring - 0.5) * 22 + (fiber - 0.5) * 10 + (streak - 0.5) * 8;
        r = 148 + shade; g = 110 + shade * 0.75; b = 74 + shade * 0.5;
      }

      const i = (y * w + x) * 4;
      px[i] = clamp255(r);
      px[i + 1] = clamp255(g);
      px[i + 2] = clamp255(b);
      px[i + 3] = 255;
    }
  }
  return px;
}

/* ------------------------------------------------------------- 清单 / 校验 */

function walkDir(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) walkDir(abs, out);
    else out.push(abs);
  }
  return out;
}

const R10_REGISTRY = [
  ...HEROES.map((s) => ({ ...s, dir: ART_R10, group: 'hero' })),
  ...ROUTES.map((s) => ({ ...s, dir: ART_R10, group: 'route' })),
  ...ACCENTS.map((s) => ({ ...s, dir: ART_R10, group: 'accent' })),
  ...TEXTURES.map((s) => ({ ...s, dir: TEX_R10, group: 'texture' })),
];

function buildEntries(generate) {
  const entries = [];
  const seenHash = new Map();
  for (const spec of R10_REGISTRY) {
    const abs = join(spec.dir, spec.file);
    if (generate) {
      mkdirSync(spec.dir, { recursive: true });
      const px = spec.group === 'texture' ? renderTexture(spec) : renderIllustration(spec);
      const png = encodePng(spec.w, spec.h, px);
      writeFileSync(abs, png);
    }
    if (!existsSync(abs)) throw new Error(`r10 素材缺失（先运行生成）: ${spec.file}`);
    const buf = readFileSync(abs);
    if (buf.length === 0) throw new Error(`占位空文件: ${spec.file}`);
    const hash = sha256(buf);
    if (seenHash.has(hash)) throw new Error(`r10 内部重复哈希 ${hash}：${spec.file} 与 ${seenHash.get(hash)}`);
    seenHash.set(hash, spec.file);
    // 解码校验：PNG 必须可被浏览器等价流程解析
    const dec = decodePng(buf);
    if (dec.width !== spec.w || dec.height !== spec.h) throw new Error(`尺寸不符: ${spec.file}`);
    entries.push({
      id: spec.id,
      path: relative(PUBLIC, abs).replace(/\\/g, '/'),
      width: spec.w,
      height: spec.h,
      bytes: buf.length,
      sha256: hash,
      group: spec.group,
      purpose: spec.purpose,
      palette: { primary: spec.primary || null, secondary: spec.secondary || null, base: spec.base || null },
      cssClass: spec.cssClass,
      suggestedRoute: spec.suggestedRoute || null,
      usage: spec.group === 'texture'
        ? 'CSS background 纹理砖，低透明度 repeat；接线时挂到 --art-tex-* 变量或卡片背景层'
        : spec.group === 'route'
          ? '路由级氛围背景，object-fit: cover 压在内容层之下；建议按 route 映射切换'
          : spec.group === 'hero'
            ? '学科主视觉插画，object-fit: contain，用于学科头部/选择卡片'
            : '章节级点缀插画，object-fit: contain，章节标题/卡片侧视觉',
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  mkdirSync(ART_R10, { recursive: true });
  mkdirSync(TEX_R10, { recursive: true });

  const entries = buildEntries(!checkOnly);

  // 读现有 manifest，保留 r9 条目，追加 round10 段
  let existing = { note: '', assets: [], round10: null };
  if (existsSync(MANIFEST)) {
    try { existing = JSON.parse(readFileSync(MANIFEST, 'utf8')); } catch { existing = { assets: [] }; }
  }
  const r9Assets = existing.assets || [];

  // 交叉查重：r9 哈希 vs r10 哈希
  const r9Hashes = new Set(r9Assets.map((a) => a.sha256));
  for (const e of entries) {
    if (r9Hashes.has(e.sha256)) throw new Error(`r10 与 r9 重复哈希: ${e.path}`);
  }

  const r10Bytes = entries.reduce((n, a) => n + a.bytes, 0);
  const r9Bytes = r9Assets.reduce((n, a) => n + (a.bytes || 0), 0);

  const routeMap = {};
  for (const e of entries) {
    if (e.suggestedRoute && e.group === 'route') routeMap[e.suggestedRoute] = e.path;
  }

  const manifest = {
    note: 'RECUR 视觉素材清单（r9 保留 + r10 追加）；r10 由 scripts/gen-artwork-r10.mjs 生成，SHA256 全量唯一，离线打包不联网。',
    totalBytes: r9Bytes + r10Bytes,
    count: r9Assets.length + entries.length,
    assets: r9Assets,
    round10: {
      generator: 'scripts/gen-artwork-r10.mjs',
      regenerateCommand: 'node scripts/gen-artwork-r10.mjs',
      checkCommand: 'node scripts/gen-artwork-r10.mjs --check',
      totalBytes: r10Bytes,
      count: entries.length,
      routeMap,
      assets: entries,
    },
  };

  if (!checkOnly) writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

  // 散落文件检查：r10 目录内不得出现清单外文件
  const listed = new Set(entries.map((a) => a.path));
  const onDisk = [...walkDir(ART_R10), ...walkDir(TEX_R10)].map((abs) => relative(PUBLIC, abs).replace(/\\/g, '/'));
  for (const rel of onDisk) if (!listed.has(rel)) throw new Error(`清单外散落文件: ${rel}`);

  const min = entries.reduce((a, b) => (a.bytes < b.bytes ? a : b));
  const max = entries.reduce((a, b) => (a.bytes > b.bytes ? a : b));
  console.log(`✓ r10 素材 ${entries.length} 个，合计 ${r10Bytes} 字节（${(r10Bytes / 1024 / 1024).toFixed(2)} MB / ${(r10Bytes / 1048576).toFixed(2)} MiB）`);
  console.log(`  最大: ${max.file || max.path} ${max.bytes} B；最小: ${min.file || min.path} ${min.bytes} B`);
  console.log(`  manifest 总素材 ${manifest.count} 个，合计 ${manifest.totalBytes} 字节（${(manifest.totalBytes / 1048576).toFixed(2)} MiB）`);
  if (r10Bytes < 380 * 1024 * 1024) {
    console.warn(`⚠ r10 素材总量低于 380MB：${(r10Bytes / 1048576).toFixed(2)} MiB`);
  }
}

main();
