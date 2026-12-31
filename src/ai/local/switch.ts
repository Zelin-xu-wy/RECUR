/**
 * 1.3.0 端侧模型 · 端侧开关 + 三态路由（W2 离线工程线）
 *
 * 口径（plan §1.1 / §6 / §8.3 / §v2.3）：
 *   - 端侧开关默认关闭；本地优先仅在开关开启 + 权重就位 + 桥可用时尝试；
 *   - 端侧超时 / 崩溃 / OOM / 校验失败 / 输出非法 → 自动回退云端，再失败回退本地规则；
 *   - 回退留痕（来源 / 阶段 / 耗时），UI 三态标签如实显示；
 *   - 难题不依赖不存在的「判定器」：W2 路由只按开关与可用性分流，题型白名单 / 云端优先
 *     策略留待 W3 按 plan §v2.3 落地。
 *
 * 适配器全部注入，便于离线单测；本文件不直连 DeepSeek / 不起子进程。
 */

import type { AiModeV2, FallbackRecord, FallbackStage, StatusLabel } from './types';
import { LOCAL_TIMEOUT_MS, STATUS_LABEL_TEXT } from './types';

const GATE_STORE_KEY = 'recur.local-model.enabled';

/* ------------------------------------------------------------------ *
 * 开关持久化（默认关；storage 可注入，测试用内存桩）
 * ------------------------------------------------------------------ */

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 端侧是否启用（默认 false；开关未持久化即视为关） */
export function isLocalModelEnabled(storage?: StorageLike | null): boolean {
  const s = storage ?? defaultStorage();
  if (!s) return false;
  const v = s.getItem(GATE_STORE_KEY);
  return v === '1';
}

export function setLocalModelEnabled(enabled: boolean, storage?: StorageLike | null): void {
  const s = storage ?? defaultStorage();
  if (!s) return;
  if (enabled) s.setItem(GATE_STORE_KEY, '1');
  else s.removeItem(GATE_STORE_KEY);
}

/* ------------------------------------------------------------------ *
 * 适配器契约与路由结果
 * ------------------------------------------------------------------ */

export interface AdapterRequest {
  question: string;
  subject?: string;
  userNote?: string;
  imageDataUrl?: string;
}

export type AdapterResult<T> =
  | { ok: true; data: T; elapsedMs: number; confidence?: 'high' | 'low' }
  | { ok: false; stage: FallbackStage; reason: string; elapsedMs?: number };

export interface Adapter<T = unknown> {
  name: 'local-model' | 'deepseek' | 'local';
  run(req: AdapterRequest): Promise<AdapterResult<T>>;
}

export interface RouteOutcome<T> {
  mode: AiModeV2;
  label: StatusLabel;
  data: T | null;
  fallback: FallbackRecord[];
}

class StageTimeout extends Error {
  constructor(public stage: FallbackStage) {
    super('local-timeout');
  }
}

/** 超时掐断（plan §v2.1：文本 30s 含首 token）；超时按阶段抛 stage */
function withTimeout<T>(p: Promise<AdapterResult<T>>, ms: number, stage: FallbackStage): Promise<AdapterResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StageTimeout(stage)), ms);
  });
  return Promise.race([p, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export interface RouterDeps {
  /** 端侧开关是否开启；缺省读 localStorage */
  gateEnabled?: boolean;
  timeoutMs?: number;
  /** 时钟注入（测耗时留痕） */
  now?: () => number;
}

/**
 * 三态路由：local-model → deepseek → local。
 * 端侧仅在 gateEnabled 时尝试；任一失败都回退下一档，fallback 链留痕。
 */
export async function routeAi<T>(
  req: AdapterRequest,
  adapters: { local?: Adapter<T>; cloud: Adapter<T>; rule: Adapter<T> },
  deps: RouterDeps = {},
): Promise<RouteOutcome<T>> {
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = deps.timeoutMs ?? LOCAL_TIMEOUT_MS;
  const fallback: FallbackRecord[] = [];
  const gateEnabled = deps.gateEnabled ?? isLocalModelEnabled();
  let localAttempted = false;

  // 1) 端侧（开关开 + 注入了 local 适配器才尝试）
  if (gateEnabled && adapters.local) {
    localAttempted = true;
    const started = now();
    try {
      const r = await withTimeout(adapters.local.run(req), timeoutMs, 'decode');
      if (r.ok) {
        return {
          mode: 'local-model',
          label: 'on-device',
          data: r.data,
          fallback,
        };
      }
      fallback.push({ from: 'local-model', stage: r.stage, reason: r.reason, elapsedMs: r.elapsedMs });
    } catch (err) {
      const stage = err instanceof StageTimeout ? err.stage : 'crash';
      fallback.push({ from: 'local-model', stage, reason: (err as { message?: string }).message ?? 'local-failed', elapsedMs: now() - started });
    }
  } else if (!gateEnabled) {
    fallback.push({ from: 'local-model', stage: 'gate-off', reason: 'local-model gate disabled' });
  }

  // 2) 云端（端侧确实尝试失败后落到这里，标签为「端侧失败已回退云端」）
  const cloudStarted = now();
  try {
    const cloud = await adapters.cloud.run(req);
    if (cloud.ok) {
      const label: StatusLabel = localAttempted ? 'fallback-cloud' : 'cloud';
      return { mode: 'deepseek', label, data: cloud.data, fallback };
    }
    fallback.push({ from: 'local-model', stage: 'decode', reason: `cloud:${cloud.reason}`, elapsedMs: cloud.elapsedMs });
  } catch (err) {
    fallback.push({
      from: 'local-model',
      stage: 'crash',
      reason: `cloud-throw:${(err as { message?: string }).message ?? 'unknown'}`,
      elapsedMs: now() - cloudStarted,
    });
  }

  // 3) 本地规则保底（plan §8.3：不抛错、不阻塞 UI）
  if (fallback.length > 0) {
    console.debug('[routeAi] fallback chain', JSON.stringify(fallback));
  }
  const rule = await adapters.rule.run(req);
  return {
    mode: 'local',
    label: 'local',
    data: rule.ok ? rule.data : null,
    fallback,
  };
}

/** 标签文案（与 types.ts 口径一致，供 UI 直接取） */
export function statusLabelText(label: StatusLabel): string {
  return STATUS_LABEL_TEXT[label];
}
