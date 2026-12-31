/**
 * 手写板几何 / 压感纯函数（1.2.0-12 · 2026-12-27 云端批次抽取 + U1-07 笔迹平滑）
 *
 * 抽出来的目的：redraw / 增量绘制 / 单测共用同一套公式，避免组件里两处实现漂移。
 * 约定：点 = [x, y, pressure]，x/y 为归一化 0..1，pressure 为 0..1（WebView e.pressure 或原生桥归一化值）。
 */

export type InkPt = [number, number, number];

/** 压感原始级数：内核 NVTCapacitivePen ABS_PRESSURE max=8191（getevent -pl 实测；≈用户口径 8096 级） */
export const PRESSURE_MAX = 8191;

/** 每条轨迹段（两相邻采样点之间）二次贝塞尔采样的细分数：越大越圆滑，代价是重绘线段数线性增加 */
export const SMOOTH_SUBSTEPS = 6;

/** 相邻采样点去重阈值（归一化坐标欧氏距离）：小于该距离视为同一位置，不落第二段，避免重复点 / 重影圆点 */
export const POINT_DEDUP_EPS = 0.0012;

/** 两点是否重合（归一化坐标距离 ≤ eps） */
export function sameInkPoint(a: InkPt, b: InkPt, eps: number = POINT_DEDUP_EPS): boolean {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy <= eps * eps;
}

/**
 * 客户端视口坐标 → 归一化 0..1（含边界夹取）。
 * rect 用 getBoundingClientRect()，clientX/Y 同为视口坐标，已含页面滚动 / 缩放偏移；
 * DPR 不进归一化（位图与上下文 transform 各自按 dpr 处理）。
 */
export function normalizePoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): [number, number] {
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / w));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / h));
  return [x, y];
}

/**
 * 压感曲线：0.26 + pow(p, 0.9) × 1.95。
 * p→0+ → 0.26×（最细），p=0.25 → 0.82×，p=0.5 → 1.305×，p=0.6 → 1.49×，p=1 → 2.21×（重压很粗）。
 * 注意：p=0 / 负数 / NaN 视为「设备没给压感」→ 回退按 0.5 处理（沿用手写板 2.0 的既有约定）；
 * 线段线宽下限 1.2px 见 segWidth。
 */
export function pressureFactor(p: number): number {
  const pp = Number.isFinite(p) && p > 0 ? Math.min(1, Math.max(0, p)) : 0.5;
  return 0.26 + Math.pow(pp, 0.9) * 1.95;
}

export function segWidth(base: number, pa: number, pb: number): number {
  return Math.max(1.2, base * pressureFactor((pa + pb) / 2));
}

function mid(a: InkPt, b: InkPt): InkPt {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

/**
 * U1-07 笔迹平滑：中点二次贝塞尔（quadratic through midpoints）。
 *
 * - 点 0 / 1 / 2 个：原样返回（2 点时 final 返回 [p0,p1] 直线；非 final 只返回 [p0]，避免临时直线在后续曲线下留「毛刺」）。
 * - 点 n ≥ 3：以「相邻两点的中点」为曲线端点、以采样点 p[i] 为控制点，逐段二次贝塞尔：
 *     段 i（i = 1..n-2）：起点 = i==1 ? p0 : mid(p[i-1], p[i])，控制点 = p[i]，终点 = final && i==n-2 ? p[n-1] : mid(p[i], p[i+1])
 *   压感同样按二次 Bernstein 权重插值：pr(t) = (1-t)²·prs + 2(1-t)t·prc + t²·pre，
 *   所以「重按中段」的线宽峰值仍落在控制点附近（分段线宽 = segWidth(base, a.p, b.p)，与原公式一致）。
 * - 前缀稳定（增量绘制用）：final=false 时，n 个点得到的点列是 n+1 个点（final=false）点列的前缀——
 *   已画的曲线段后续不会变，只有「最后一小段」在收笔后的全量重绘（final=true）里补全到真正的末端 p[n-1]。
 *
 * 返回值是「加密后的折线点列」，绘制端按相邻点逐段 stroke（同一 path 改 lineWidth 不生效）。
 */
export function smoothStroke(pts: InkPt[], final = true, substeps: number = SMOOTH_SUBSTEPS): InkPt[] {
  const n = pts.length;
  if (n === 0) return [];
  if (n === 1) return [[pts[0][0], pts[0][1], pts[0][2]]];
  if (n === 2) return final ? [[pts[0][0], pts[0][1], pts[0][2]], [pts[1][0], pts[1][1], pts[1][2]]] : [[pts[0][0], pts[0][1], pts[0][2]]];
  const k = Math.max(1, Math.round(substeps));
  const out: InkPt[] = [[pts[0][0], pts[0][1], pts[0][2]]];
  for (let i = 1; i <= n - 2; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const s = i === 1 ? a : mid(a, b);
    const isLastCurve = i === n - 2;
    const e = final && isLastCurve ? c : mid(b, c);
    for (let j = 1; j <= k; j += 1) {
      const t = j / k;
      const u = 1 - t;
      const w0 = u * u;
      const w1 = 2 * u * t;
      const w2 = t * t;
      out.push([w0 * s[0] + w1 * b[0] + w2 * e[0], w0 * s[1] + w1 * b[1] + w2 * e[1], w0 * s[2] + w1 * b[2] + w2 * e[2]]);
    }
  }
  return out;
}