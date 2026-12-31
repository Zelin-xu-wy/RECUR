/**
 * 触感（X 轴线性马达）桥接 v1（2026-12-30）
 *
 * 与 sound.ts 同帧触发：pointerdown 按下时声音与触感一起发出（Apple §13 多模态反馈：
 * 因果明确、声/触/视同帧、只在有意义的时刻反馈）。
 *
 * 壳层契约（window.RECURNative，@JavascriptInterface，与 study-focus 同一桥对象）：
 *   haptic(scene: string): string
 *     返回 JSON：{ ok: boolean, mode: 'native'|'denied'|'unsupported'|'dnd'|'silent'|'system-haptics-off'|'unknown'|'error', reason?: string }
 *   hapticStatus(): string
 *     返回 JSON：{ available: boolean, vibrator: boolean, perm: boolean,
 *                  dndMuted: boolean, ringerSilent: boolean, systemHapticsOff: boolean }
 *
 * 无原生壳层（普通浏览器 / 云端预览）时回落 navigator.vibrate；再不可用则静默跳过，不报错。
 * 触感开关与声音开关各自独立，持久化在 localStorage `recur-haptics-v1`，结构 { enabled }，默认 true。
 */
import type { SoundName } from './sound';

export const HAPTICS_STORAGE_KEY = 'recur-haptics-v1';
export const DEFAULT_HAPTICS_ENABLED = true;

export interface HapticsSettings {
  enabled: boolean;
}

export interface HapticSpec {
  kind: 'oneshot' | 'waveform';
  /** oneshot：单次时长 ms；waveform：节奏表（[等待, 震动, 等待, 震动 …]） */
  durationMs?: number;
  /** 振动强度 1..255（oneshot 单值；waveform 与 amplitudes 一一对应） */
  amplitude?: number;
  timings?: number[];
  amplitudes?: number[];
  /** navigator.vibrate 回落节奏（开/关交替 ms） */
  pattern: number[];
  /** 同一触感最短重播间隔 ms，避免连点叠成机械震动 */
  cooldownMs: number;
}

/** 场景 → 触感规格（与安卓壳层 MainActivity 的 HAPTICS 表一一对应，改两边需同步） */
export const HAPTIC_SPECS: Record<SoundName, HapticSpec> = {
  tap: {
    kind: 'oneshot', durationMs: 14, amplitude: 150, pattern: [14], cooldownMs: 55,
  },
  toggle: {
    kind: 'oneshot', durationMs: 18, amplitude: 170, pattern: [18], cooldownMs: 55,
  },
  segment: {
    kind: 'oneshot', durationMs: 12, amplitude: 135, pattern: [12], cooldownMs: 55,
  },
  nav: {
    kind: 'oneshot', durationMs: 16, amplitude: 120, pattern: [16], cooldownMs: 55,
  },
  submit: {
    kind: 'oneshot', durationMs: 28, amplitude: 210, pattern: [28], cooldownMs: 70,
  },
  correct: {
    kind: 'waveform',
    timings: [0, 18, 18, 18], amplitudes: [0, 180, 0, 220],
    pattern: [18, 18, 18], cooldownMs: 120,
  },
  wrong: {
    kind: 'waveform',
    timings: [0, 28, 36, 24], amplitudes: [0, 210, 0, 140],
    pattern: [28, 36, 24], cooldownMs: 120,
  },
  flip: {
    kind: 'oneshot', durationMs: 14, amplitude: 130, pattern: [14], cooldownMs: 55,
  },
  sheet: {
    kind: 'oneshot', durationMs: 18, amplitude: 150, pattern: [18], cooldownMs: 70,
  },
  complete: {
    kind: 'waveform',
    timings: [0, 16, 16, 16, 16, 16], amplitudes: [0, 160, 0, 190, 0, 230],
    pattern: [16, 16, 16, 16, 16], cooldownMs: 120,
  },
};

export type HapticMode =
  | 'native'
  | 'web'
  | 'disabled'
  | 'cooldown'
  | 'unsupported'
  | 'error';

export interface HapticResult {
  ok: boolean;
  mode: HapticMode;
  reason?: string;
}

interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface RecurHapticsNative {
  haptic?: (scene: string) => unknown;
  hapticStatus?: () => unknown;
}

let enabled: boolean = DEFAULT_HAPTICS_ENABLED;
let storageAdapter: StorageAdapter | null = null;
const lastFireAt = new Map<SoundName, number>();

function defaultAdapter(): StorageAdapter | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage as StorageAdapter;
    }
  } catch {
    /* 隐私模式 / SSR 存储不可用 → 回落内存态 */
  }
  return null;
}

/** 解析持久化结构；缺字段 / 损坏 / 非布尔 → 回默认 true。 */
export function parseStoredHaptics(raw: string | null | undefined): HapticsSettings {
  if (raw == null) return { enabled: DEFAULT_HAPTICS_ENABLED };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { enabled: DEFAULT_HAPTICS_ENABLED };
  }
  if (typeof parsed !== 'object' || parsed == null) return { enabled: DEFAULT_HAPTICS_ENABLED };
  const obj = parsed as Record<string, unknown>;
  const enabledFlag = typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_HAPTICS_ENABLED;
  return { enabled: enabledFlag };
}

function readSettings(): void {
  const adapter = storageAdapter ?? defaultAdapter();
  if (!adapter) return;
  enabled = parseStoredHaptics(adapter.getItem(HAPTICS_STORAGE_KEY)).enabled;
}

function persistSettings(): void {
  const adapter = storageAdapter ?? defaultAdapter();
  if (!adapter) return;
  try {
    adapter.setItem(HAPTICS_STORAGE_KEY, JSON.stringify({ enabled }));
  } catch {
    /* 写入失败不影响内存态 */
  }
}

export function getHapticsEnabled(): boolean {
  return enabled;
}

export function setHapticsEnabled(v: boolean): void {
  enabled = Boolean(v);
  persistSettings();
}

function getNative(): RecurHapticsNative | null {
  if (typeof window === 'undefined') return null;
  try {
    const w = window as unknown as { RECURNative?: RecurHapticsNative };
    const n = w.RECURNative;
    return n && typeof n === 'object' ? n : null;
  } catch {
    return null;
  }
}

function parseNativeResult(raw: unknown): HapticResult {
  if (raw == null) return { ok: true, mode: 'native' };
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        return parseNativeResult(JSON.parse(trimmed));
      } catch {
        /* 落到纯字符串判断 */
      }
    }
    const s = trimmed.toLowerCase();
    if (s === 'ok' || s === 'true' || s === 'vibrated') return { ok: true, mode: 'native' };
    if (s.includes('denied')) return { ok: false, mode: 'error', reason: 'denied' };
    if (s.includes('unsupported')) return { ok: false, mode: 'unsupported' };
    return { ok: false, mode: 'error', reason: raw };
  }
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const mode = typeof o.mode === 'string' ? o.mode : 'native';
    const reason = typeof o.reason === 'string' ? o.reason : undefined;
    const ok = o.ok === false ? false : true;
    return { ok, mode: ok ? 'native' : (mode as HapticMode), reason };
  }
  return { ok: false, mode: 'error', reason: 'unexpected-result' };
}

function vibrateFallback(pattern: number[]): boolean {
  try {
    const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
    if (typeof nav !== 'undefined' && typeof nav.vibrate === 'function') {
      return Boolean(nav.vibrate(pattern));
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * 触发一次场景触感。与声音同帧调用；触感开关关闭时直接 no-op。
 * 原生桥存在 → 走壳层马达；否则回落 navigator.vibrate；都不可用则静默跳过。
 */
export function triggerHaptic(name: SoundName, now: number = Date.now()): HapticResult {
  if (!enabled) return { ok: false, mode: 'disabled' };
  const spec = HAPTIC_SPECS[name];
  if (!spec) return { ok: false, mode: 'error', reason: 'unknown-scene' };

  const last = lastFireAt.get(name) ?? 0;
  if (now - last < spec.cooldownMs) return { ok: false, mode: 'cooldown' };
  lastFireAt.set(name, now);

  const native = getNative();
  if (native && typeof native.haptic === 'function') {
    try {
      return parseNativeResult(native.haptic(name));
    } catch {
      return { ok: false, mode: 'error', reason: 'native-throw' };
    }
  }
  const fellBack = vibrateFallback(spec.pattern);
  return fellBack ? { ok: true, mode: 'web' } : { ok: false, mode: 'unsupported' };
}

/** 查询触感可用性（壳层状态或浏览器回落）；不触发振动。 */
export function hapticsStatus(): {
  available: boolean;
  native: boolean;
  webFallback: boolean;
  detail?: string;
} {
  const native = getNative();
  let webFallback = false;
  try {
    const nav = navigator as Navigator & { vibrate?: unknown };
    webFallback = typeof nav !== 'undefined' && typeof nav.vibrate === 'function';
  } catch {
    webFallback = false;
  }
  if (native && typeof native.hapticStatus === 'function') {
    try {
      const raw = native.hapticStatus();
      if (typeof raw === 'string') {
        try {
          const o = JSON.parse(raw) as Record<string, unknown>;
          return {
            available: o.available === true,
            native: true,
            webFallback,
            detail: typeof o.reason === 'string' ? o.reason : undefined,
          };
        } catch {
          return { available: true, native: true, webFallback };
        }
      }
      if (raw && typeof raw === 'object') {
        const o = raw as Record<string, unknown>;
        return {
          available: o.available !== false,
          native: true,
          webFallback,
          detail: typeof o.reason === 'string' ? o.reason : undefined,
        };
      }
    } catch {
      /* 桥异常按不可用处理 */
    }
  }
  return { available: webFallback, native: false, webFallback };
}

/* ---------------- 测试 / 验收内部钩子 ---------------- */

export function __resetHapticsState(): void {
  enabled = DEFAULT_HAPTICS_ENABLED;
  storageAdapter = null;
  lastFireAt.clear();
}

export function __setHapticsStorageAdapter(adapter: StorageAdapter | null): void {
  storageAdapter = adapter;
}

export function __hydrateHapticsSettings(): void {
  readSettings();
}
