import { describe, expect, it } from 'vitest';
import { PRESSURE_MAX, POINT_DEDUP_EPS, SMOOTH_SUBSTEPS, pressureFactor, segWidth, smoothStroke, normalizePoint, sameInkPoint, type InkPt } from './ink-geom';

const P = (x: number, y: number, pr = 0.5): InkPt => [x, y, pr];

describe('ink-geom · 压感曲线与线宽', () => {
  it('压感曲线：p→0+ → 0.26×，p=0.5 → 1.305×，p=1 → 2.21×；p=0 / 非法输入回退 0.5', () => {
    const f05 = 0.26 + Math.pow(0.5, 0.9) * 1.95; // ≈ 1.304979
    expect(f05).toBeCloseTo(1.304979, 5);
    expect(pressureFactor(0.0001)).toBeCloseTo(0.26, 2);
    expect(pressureFactor(0.5)).toBeCloseTo(f05, 9);
    expect(pressureFactor(1)).toBeCloseTo(2.21, 2);
    // p=0 是「无压感」哨兵：与 NaN / 负数 / 越界 一样回退 0.5（沿用旧约定）
    expect(pressureFactor(0)).toBeCloseTo(f05, 9);
    expect(pressureFactor(NaN)).toBeCloseTo(f05, 9);
    expect(pressureFactor(-1)).toBeCloseTo(f05, 9);
    expect(pressureFactor(2)).toBeCloseTo(2.21, 2);
  });

  it('压力越大线宽越粗（(0,1] 单调递增）', () => {
    const base = 0.006 * 600;
    let prev = 0;
    for (let p = 0.01; p <= 1.0001; p += 0.05) {
      const w = segWidth(base, p, p);
      expect(w).toBeGreaterThanOrEqual(prev);
      prev = w;
    }
  });

  it('线宽下限 1.2px：极细笔也不低于 1.2px', () => {
    expect(segWidth(0.5, 0, 0)).toBe(1.2); // 0.5×1.305=0.652 → 被下限抬到 1.2
    expect(segWidth(0.5, 1, 1)).toBe(1.2);
    expect(segWidth(3.6, 0.5, 0.5)).toBeCloseTo(3.6 * 1.304979, 3);
    expect(segWidth(3.6, 0, 0)).toBeCloseTo(3.6 * 1.304979, 3); // 无压感哨兵→0.5 档
    expect(segWidth(3.6, 1, 1)).toBeCloseTo(3.6 * 2.21, 2);
  });

  it('PRESSURE_MAX 与内核 ABS_PRESSURE 上限一致（8191）', () => {
    expect(PRESSURE_MAX).toBe(8191);
    expect(SMOOTH_SUBSTEPS).toBeGreaterThanOrEqual(4);
  });
});

describe('ink-geom · U1-07 中点二次贝塞尔平滑', () => {
  it('空 / 单点 / 两点：退化输入原样处理，不产生 NaN', () => {
    expect(smoothStroke([])).toEqual([]);
    expect(smoothStroke([P(0.2, 0.3, 0.7)])).toEqual([P(0.2, 0.3, 0.7)]);
    const two = [P(0.1, 0.1, 0.4), P(0.2, 0.2, 0.6)];
    expect(smoothStroke(two, true)).toEqual(two);
    expect(smoothStroke(two, false)).toEqual([P(0.1, 0.1, 0.4)]);
    for (const pt of smoothStroke(threeSharp(), true)) for (const v of pt) expect(Number.isFinite(v)).toBe(true);
  });

  it('最终曲线：点数 = 1 + (n-2)·substeps；精确经过首点与末点', () => {
    const pts = [P(0.1, 0.5), P(0.2, 0.8), P(0.35, 0.2), P(0.5, 0.6), P(0.7, 0.4)];
    const out = smoothStroke(pts, true, 6);
    expect(out.length).toBe(1 + (pts.length - 2) * 6);
    expect(out[0]).toEqual(pts[0]);
    expect(out[out.length - 1]).toEqual(pts[pts.length - 1]);
  });

  it('二次贝塞尔几何：3 点折线（尖角）→ 中段被「切角」平滑，不再经过折点 p1', () => {
    const pts = [P(0, 0), P(0.5, 0), P(0.5, 0.5)]; // 直角折线：p1 是尖角
    const out = smoothStroke(pts, true, 8);
    // 起点 p0、终点 p2 不变
    expect(out[0]).toEqual(pts[0]);
    expect(out[out.length - 1]).toEqual(pts[2]);
    // 折点 p1=(0.5,0) 不再出现在曲线上（被切角），曲线中点 = 0.25·p0 + 0.5·p1 + 0.25·p2
    expect(out.some((q) => Math.abs(q[0] - 0.5) < 1e-9 && Math.abs(q[1]) < 1e-9)).toBe(false);
    const midSample = out[4]; // substeps=8 → t=0.5 是第 4 个采样
    expect(midSample[0]).toBeCloseTo(0.25 * 0 + 0.5 * 0.5 + 0.25 * 0.5, 6); // 0.375
    expect(midSample[1]).toBeCloseTo(0.25 * 0 + 0.5 * 0 + 0.25 * 0.5, 6); // 0.125
  });

  it('平滑切角：第 1 段曲线在 t=1 精确落在 p1/p2 的中点（无缝衔接下一段的起点）', () => {
    const pts = [P(0, 0), P(0.2, 0.4), P(0.5, 0.1), P(0.8, 0.5), P(1, 0.2)];
    const out = smoothStroke(pts, true, 4);
    const step = 4;
    // 第 1 段（控制点 p1）最后一点 = mid(p1, p2)；第 2 段从同一个 mid 出发（采样从 t=1/step 开始）
    expect(out[0 + step][0]).toBeCloseTo((0.2 + 0.5) / 2, 9);
    expect(out[0 + step][1]).toBeCloseTo((0.4 + 0.1) / 2, 9);
    const dx = out[1 + step][0] - out[step][0];
    const dy = out[1 + step][1] - out[step][1];
    expect(Math.hypot(dx, dy)).toBeLessThan(0.12); // 相邻采样紧贴，无断笔
    // 第 2 段第 1 个采样 t=0.25 的解析值 = 0.5625·s + 0.375·ctrl + 0.0625·e
    const sx = (0.2 + 0.5) / 2;
    const sy = (0.4 + 0.1) / 2;
    const ex = (0.5 + 0.8) / 2;
    const ey = (0.1 + 0.5) / 2;
    expect(out[1 + step][0]).toBeCloseTo(0.5625 * sx + 0.375 * 0.5 + 0.0625 * ex, 9);
    expect(out[1 + step][1]).toBeCloseTo(0.5625 * sy + 0.375 * 0.1 + 0.0625 * ey, 9);
  });

  it('压感按二次 Bernstein 插值：不越界（凸包性），重压控制点仍抬高中段压感', () => {
    const pts = [P(0, 0, 0.2), P(0.5, 0, 0.95), P(1, 0, 0.2)];
    const out = smoothStroke(pts, true, 12);
    for (const q of out) {
      expect(q[2]).toBeGreaterThanOrEqual(0.2 - 1e-9);
      expect(q[2]).toBeLessThanOrEqual(0.95 + 1e-9);
    }
    const peak = Math.max(...out.map((q) => q[2]));
    // t=0.5 峰值 = 0.25·0.2 + 0.5·0.95 + 0.25·0.2 = 0.575（远高于两端 0.2）
    expect(peak).toBeCloseTo(0.575, 2);
  });

  it('未闭合曲线保留端点压感；重复坐标不产生 NaN', () => {
    const pts = [P(0.3, 0.3, 0.1), P(0.3, 0.3, 0.1), P(0.4, 0.4, 0.9), P(0.4, 0.4, 0.9)];
    const out = smoothStroke(pts, true, 4);
    expect(out[0][2]).toBeCloseTo(0.1, 6);
    expect(out[out.length - 1][2]).toBeCloseTo(0.9, 6);
    for (const q of out) for (const v of q) expect(Number.isFinite(v)).toBe(true);
  });

  it('前缀稳定（增量绘制的前提）：k 个点的未闭合点列 == (k+1) 个点未闭合点列的前缀', () => {
    const pts = [P(0.05, 0.5), P(0.15, 0.2), P(0.3, 0.7), P(0.45, 0.3), P(0.6, 0.8), P(0.8, 0.4), P(0.95, 0.6)];
    for (let k = 1; k <= pts.length; k += 1) {
      const shortPts = pts.slice(0, k);
      const shortOut = smoothStroke(shortPts, false, 5);
      const longOut = smoothStroke(pts, false, 5);
      expect(shortOut.length).toBeLessThanOrEqual(longOut.length);
      for (let i = 0; i < shortOut.length; i += 1) expect(shortOut[i]).toEqual(longOut[i]);
    }
  });

  it('未闭合点列以最后稳定中点收尾（不提前冲到笔尖），收笔后终态补到末点', () => {
    const pts = [P(0, 0), P(0.3, 0.4), P(0.6, 0.1), P(0.9, 0.5)];
    const interim = smoothStroke(pts, false, 5);
    const finalPts = smoothStroke(pts, true, 5);
    expect(interim.length).toBe(finalPts.length);
    // 中途最后一点 = mid(p2, p3)，不是 p3
    expect(interim[interim.length - 1][0]).toBeCloseTo((0.6 + 0.9) / 2, 9);
    expect(interim[interim.length - 1][1]).toBeCloseTo((0.1 + 0.5) / 2, 9);
    expect(finalPts[finalPts.length - 1]).toEqual(pts[3]);
  });

  it('加密效果：n 个点的折线 → 1+(n-2)·substeps 个细段，提高圆滑度', () => {
    const pts = Array.from({ length: 10 }, (_, i) => P(i / 20, 0.5 + 0.2 * Math.sin(i), 0.5));
    const out = smoothStroke(pts, true, 6);
    expect(out.length).toBe(1 + (10 - 2) * 6);
    // 段数少于/等于原采样分段（不存在退化重复）→ 每个相邻点距离远小于原始采样间距
    const maxStep = Math.max(...out.slice(1).map((q, i) => Math.hypot(q[0] - out[i][0], q[1] - out[i][1])));
    expect(maxStep).toBeLessThan(0.12);
  });
});

describe('ink-geom · 坐标归一化与采样去重（bug ③ 手写板）', () => {
  const rect = { left: 40, top: 30, width: 400, height: 300 };

  it('视口坐标按 rect 归一化到 0..1，含滚动 / 缩放偏移（clientX - left）', () => {
    expect(normalizePoint(40, 30, rect)).toEqual([0, 0]);
    expect(normalizePoint(440, 330, rect)).toEqual([1, 1]);
    expect(normalizePoint(240, 180, rect)).toEqual([0.5, 0.5]);
  });

  it('越界坐标夹取到 0..1，rect 宽高为 0 不除零', () => {
    expect(normalizePoint(10, 5, rect)).toEqual([0, 0]);
    expect(normalizePoint(500, 400, rect)).toEqual([1, 1]);
    const zero = { left: 0, top: 0, width: 0, height: 0 };
    expect(Number.isFinite(normalizePoint(12, 12, zero)[0])).toBe(true);
    expect(Number.isFinite(normalizePoint(12, 12, zero)[1])).toBe(true);
  });

  it('同点去重：距离 ≤ 阈值判重合，远端判不同；压感不参与位置判重', () => {
    const a: InkPt = [0.5, 0.5, 0.3];
    expect(sameInkPoint(a, [0.5, 0.5, 0.9])).toBe(true);
    expect(sameInkPoint(a, [0.5 + POINT_DEDUP_EPS / 2, 0.5, 0.5])).toBe(true);
    expect(sameInkPoint(a, [0.52, 0.5, 0.5])).toBe(false);
    expect(sameInkPoint(a, [0.5, 0.52, 0.5])).toBe(false);
  });
});

function threeSharp(): InkPt[] {
  return [P(0, 0), P(0.5, 0), P(0.5, 0.5)];
}