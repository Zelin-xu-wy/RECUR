/**
 * 一键练习每组题数（动态档位）· 纯函数判断。
 * 独立成文件、不依赖 store / localStorage / React，保证可在 node 环境直接单测。
 *
 * 口径：档位完全由当前可选题量（容量）推导——
 * - 容量 ≤ 0：无选项（页面不渲染档位居，走空题库兜底）；
 * - 基准档 3 / 5 / 10，只保留 ≤ 容量 的；
 * - 容量本身不在基准档里时，追加「全部 N 题」兜底档；
 * - 容量恰好等于 3 / 5 / 10 时不重复追加「全部」。
 */

/** 基准档位：题量充足时给的三档；超出当前容量的档不显示。 */
export const QUICK_SIZE_CANDIDATES: readonly number[] = [3, 5, 10];

export interface QuickSizeOption {
  value: number;
  label: string;
  /** 是否为「全部」兜底档（= 可用容量本身） */
  all: boolean;
}

/** 题数下限夹取：至少 1 题、向下取整；非法 / 非有限数兜底为 1。 */
export function clampQuickSize(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.floor(n));
}

/** 按容量生成档位（容量会先做非负整数归一化）。 */
export function quickSizeOptions(capacity: number): QuickSizeOption[] {
  const cap = Math.max(0, Math.floor(Number.isFinite(capacity) ? capacity : 0));
  if (cap <= 0) return [];
  const base = QUICK_SIZE_CANDIDATES.filter((n) => n <= cap).map((n) => ({
    value: n,
    label: `${n} 题`,
    all: false,
  }));
  if (base.some((o) => o.value === cap)) return base;
  return [...base, { value: cap, label: `全部 ${cap} 题`, all: true }];
}

/**
 * 选中值不在合法档里时，落到不超过容量的最大合法档（无选项则返回 0）。
 * 与 r8 既有口径保持一致：兜底取合法档列表的最后一项。
 */
export function resolveQuickSize(stored: number, capacity: number): number {
  const opts = quickSizeOptions(capacity);
  if (opts.length === 0) return 0;
  if (Number.isFinite(stored) && opts.some((o) => o.value === stored)) return stored;
  return opts[opts.length - 1].value;
}

/** 容量默认档：无存储值时落最小可用档（起手题量小，可快速完成一组）；容量为 0 返回 0。 */
export function defaultQuickSize(capacity: number): number {
  const opts = quickSizeOptions(capacity);
  return opts.length === 0 ? 0 : opts[0].value;
}
