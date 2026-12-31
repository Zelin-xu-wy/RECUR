import { describe, expect, it } from 'vitest';
import {
  QUICK_SIZE_CANDIDATES,
  clampQuickSize,
  defaultQuickSize,
  quickSizeOptions,
  resolveQuickSize,
} from './quick-size';

describe('quickSizeOptions（档位由容量推导）', () => {
  it('容量 ≤ 0：空数组（0 / 负数 / NaN / 非有限数）', () => {
    expect(quickSizeOptions(0)).toEqual([]);
    expect(quickSizeOptions(-5)).toEqual([]);
    expect(quickSizeOptions(NaN)).toEqual([]);
    expect(quickSizeOptions(Infinity)).toEqual([]);
  });

  it('cap < 3：仅「全部 cap 题」兜底档（1 题 / 2 题）', () => {
    expect(quickSizeOptions(1)).toEqual([{ value: 1, label: '全部 1 题', all: true }]);
    expect(quickSizeOptions(2)).toEqual([{ value: 2, label: '全部 2 题', all: true }]);
  });

  it('cap = 4：3 题 + 全部 4 题', () => {
    const opts = quickSizeOptions(4);
    expect(opts.map((o) => o.value)).toEqual([3, 4]);
    expect(opts.map((o) => o.label)).toEqual(['3 题', '全部 4 题']);
    expect(opts.map((o) => o.all)).toEqual([false, true]);
  });

  it('cap 恰为基准档 3：只出 3 题，不重复追加「全部」', () => {
    expect(quickSizeOptions(3)).toEqual([{ value: 3, label: '3 题', all: false }]);
  });

  it('cap 恰为基准档 5：出 3 题 + 5 题，不重复追加「全部」', () => {
    expect(quickSizeOptions(5).map((o) => o.value)).toEqual([3, 5]);
  });

  it('cap 恰为基准档 10：出 3 / 5 / 10，不重复追加「全部」', () => {
    expect(quickSizeOptions(10).map((o) => o.value)).toEqual([3, 5, 10]);
  });

  it('cap = 12：3 / 5 / 10 + 全部 12 题', () => {
    const opts = quickSizeOptions(12);
    expect(opts.map((o) => o.value)).toEqual([3, 5, 10, 12]);
    expect(opts.map((o) => o.label)).toEqual(['3 题', '5 题', '10 题', '全部 12 题']);
  });

  it('cap = 816：3 / 5 / 10 + 全部 816 题（大题库不塌出小档）', () => {
    const opts = quickSizeOptions(816);
    expect(opts.map((o) => o.value)).toEqual([3, 5, 10, 816]);
    expect(opts.at(-1)?.label).toBe('全部 816 题');
    expect(opts.at(-1)?.all).toBe(true);
  });

  it('容量先做非负整数归一化：小数向下取整', () => {
    expect(quickSizeOptions(3.9).map((o) => o.value)).toEqual([3]);
    expect(quickSizeOptions(4.9).map((o) => o.value)).toEqual([3, 4]);
  });

  it('基准档固定为 3 / 5 / 10，且全部 ≤ 容量', () => {
    for (const cap of [1, 2, 4, 7, 10, 12, 30, 816]) {
      const opts = quickSizeOptions(cap);
      for (const o of opts) {
        expect(o.value).toBeLessThanOrEqual(cap);
        if (!o.all) expect(QUICK_SIZE_CANDIDATES).toContain(o.value);
      }
    }
  });
});

describe('resolveQuickSize（落档规则）', () => {
  it('存值在合法档内：原样返回', () => {
    expect(resolveQuickSize(5, 12)).toBe(5);
    expect(resolveQuickSize(10, 12)).toBe(10);
    expect(resolveQuickSize(4, 4)).toBe(4);
  });

  it('存值越界 / 不在合法档：落到不超过容量的最大合法档', () => {
    expect(resolveQuickSize(816, 12)).toBe(12);
    expect(resolveQuickSize(816, 4)).toBe(4);
    expect(resolveQuickSize(816, 2)).toBe(2);
    expect(resolveQuickSize(999, 10)).toBe(10);
  });

  it('容量为 0：返回 0（无合法档可落）', () => {
    expect(resolveQuickSize(5, 0)).toBe(0);
    expect(resolveQuickSize(816, -3)).toBe(0);
  });

  it('存值为 NaN / 非有限数：按兜底档处理', () => {
    expect(resolveQuickSize(NaN, 12)).toBe(12);
    expect(resolveQuickSize(Infinity, 4)).toBe(4);
  });

  it('选过全部大容量后，容量收缩：回落到收缩后合法档，不保留越界题数', () => {
    // 模拟：先在 816 容量下点了「全部 816」，之后题库收缩到 12
    expect(resolveQuickSize(816, 12)).toBe(12);
    expect(resolveQuickSize(816, 3)).toBe(3);
  });
});

describe('clampQuickSize（题数下限夹取）', () => {
  it('下限 ≥ 1：0 / 负数 / 空都夹到 1', () => {
    expect(clampQuickSize(0)).toBe(1);
    expect(clampQuickSize(-7)).toBe(1);
    expect(clampQuickSize(NaN)).toBe(1);
  });

  it('向下取整；合法值原样保留', () => {
    expect(clampQuickSize(2.9)).toBe(2);
    expect(clampQuickSize(5)).toBe(5);
    expect(clampQuickSize(10)).toBe(10);
  });
});

describe('defaultQuickSize（无存储值时的默认档）', () => {
  it('容量充足：落最小可用档', () => {
    expect(defaultQuickSize(12)).toBe(3);
    expect(defaultQuickSize(816)).toBe(3);
  });

  it('容量小于最小基准档：落全部兜底档', () => {
    expect(defaultQuickSize(2)).toBe(2);
    expect(defaultQuickSize(4)).toBe(3);
  });

  it('容量为 0：返回 0', () => {
    expect(defaultQuickSize(0)).toBe(0);
    expect(defaultQuickSize(-1)).toBe(0);
  });
});
