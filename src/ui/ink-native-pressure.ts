/**
 * 1.2.0-12 · 2026-12-27 云端批次：Android 壳层原生压感桥（JS 侧协议 v1）
 *
 * 缺口：Android WebView 的 PointerEvent.pressure 在部分机型 / 内核对笔只能给常量（0.5），
 * 内核的 ABS_PRESSURE（0..8191）拿不到 → 压感线宽不随力度变化。壳层可在 dispatchTouchEvent 里读
 * MotionEvent 的 pressure，通过 evaluateJavascript 注入到本模块（壳层 Java 补丁见
 * reports/android-shell-pen-bridge-patch.md，本地按清单改 MainActivity 即可，不改本文件）。
 *
 * 协议（v1）：
 *   壳层 → JS：window.__recurPenPush(payload)
 *     payload = { raw: number(≥0), max?: number(默认 8191), action?: 'down'|'move'|'up', t?: number(壳层毫秒，仅日志) }
 *     也接受 payload 为 JSON 字符串（evaluateJavascript 传带引号的字符串时）。
 *     raw/max 非法（NaN / max≤0 / raw<0）→ 丢弃并返回 false，不污染压力状态。
 *   JS → 壳层 / 真机断言：
 *     window.__RECUR_PEN_BRIDGE__ = { version: 1, ready: true, samples: number }（每收到一个有效样本刷新）
 *     window.__recurPenLast() → { raw, max, action, t, recvAt } | null
 *
 * 消费（HandwritingBoard）：只对 pointerType==='pen' 的 down / move 调 nativePen.read(now, 150)：
 *   ≤150ms 内收到过原生样本 → 用 raw/max 归一化到 0..1；否则回退 PointerEvent.pressure（旧行为）。
 *   touch / mouse 不消费原生样本，避免掌托 / 鼠标误配笔的压感。
 */
import { PRESSURE_MAX } from './ink-geom';

export type NativePenAction = 'down' | 'move' | 'up' | (string & {});

export interface NativePenSample {
  raw: number;
  max: number;
  action: NativePenAction;
  /** 壳层随样本带的毫秒（可缺省，仅日志用；新鲜度一律以 JS 接收时刻 recvAt 为准，避免两套时钟） */
  t: number;
  /** JS 收到样本的 Date.now() */
  recvAt: number;
}

export interface ParsedPenPayload {
  raw: number;
  max: number;
  action: NativePenAction;
  t: number;
}

/** 原生样本的新鲜窗口：落笔 / 移动的 pointer 事件距最近一次原生注入 ≤150ms 才采用 */
export const NATIVE_PEN_FRESH_MS = 150;
export const PEN_BRIDGE_GLOBAL = '__recurPenPush';
export const PEN_BRIDGE_INFO = '__RECUR_PEN_BRIDGE__';
export const PEN_BRIDGE_LAST = '__recurPenLast';
export const PEN_BRIDGE_VERSION = 1;

/** raw/max → 0..1；非法（负数 / NaN / max≤0）返回 null */
export function normalizeNativePen(raw: unknown, max?: unknown): number | null {
  const r = typeof raw === 'number' ? raw : Number(raw);
  const m = max == null ? PRESSURE_MAX : typeof max === 'number' ? max : Number(max);
  if (!Number.isFinite(r) || !Number.isFinite(m) || m <= 0 || r < 0) return null;
  return Math.min(1, Math.max(0, r / m));
}

/** 解析壳层 payload（对象或 JSON 字符串）→ 规范样本；非法返回 null */
export function parsePenPayload(input: unknown): ParsedPenPayload | null {
  let obj: unknown = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  const raw = Number(o.raw);
  if (!Number.isFinite(raw) || raw < 0) return null;
  const max = o.max == null ? PRESSURE_MAX : Number(o.max);
  if (!Number.isFinite(max) || max <= 0) return null;
  const action = typeof o.action === 'string' && o.action ? o.action : 'move';
  const tRaw = Number(o.t);
  const t = Number.isFinite(tRaw) ? tRaw : 0;
  return { raw, max, action, t };
}

/** 原生压感样本仓：保存最近一条 + 新鲜度判断（纯内存，不落盘） */
export class NativePenPressure {
  private last: NativePenSample | null = null;
  private count = 0;

  push(payload: unknown, now: number = Date.now()): NativePenSample | null {
    const p = parsePenPayload(payload);
    if (!p) return null;
    this.count += 1;
    this.last = { raw: p.raw, max: p.max, action: p.action, t: p.t, recvAt: now };
    return this.last;
  }

  /** 取 maxAgeMs 内的原生压感（0..1）；无样本 / 过旧 / 非法 → null（调用方回退 PointerEvent.pressure） */
  read(now: number = Date.now(), maxAgeMs: number = NATIVE_PEN_FRESH_MS): number | null {
    const s = this.last;
    if (!s) return null;
    if (!(now - s.recvAt <= maxAgeMs)) return null;
    return normalizeNativePen(s.raw, s.max);
  }

  lastSample(): NativePenSample | null {
    return this.last;
  }

  clear(): void {
    this.last = null;
  }

  get samples(): number {
    return this.count;
  }
}

/** 全局单例（HandwritingBoard 与桥共用） */
export const nativePen = new NativePenPressure();

type PenHost = Record<string, unknown>;

/**
 * 安装 window.__recurPenPush（幂等；可重复调用，后装覆盖先装）。
 * @param host 默认 window（单测可传假对象）
 * @param now 时钟注入（单测用）
 * @returns 卸载函数：恢复上一个 __recurPenPush（无则 delete）
 */
export function installNativePenBridge(host?: unknown, now: () => number = Date.now): () => void {
  const w = (host ?? (typeof window !== 'undefined' ? window : undefined)) as PenHost | undefined;
  if (!w) return () => undefined;
  const prev = w[PEN_BRIDGE_GLOBAL];
  const push = (payload: unknown): boolean => {
    const s = nativePen.push(payload, now());
    w[PEN_BRIDGE_INFO] = { version: PEN_BRIDGE_VERSION, ready: true, samples: nativePen.samples };
    return Boolean(s);
  };
  w[PEN_BRIDGE_GLOBAL] = push;
  w[PEN_BRIDGE_LAST] = () => nativePen.lastSample();
  w[PEN_BRIDGE_INFO] = { version: PEN_BRIDGE_VERSION, ready: true, samples: nativePen.samples };
  return () => {
    if (w[PEN_BRIDGE_GLOBAL] === push) {
      if (prev === undefined) delete w[PEN_BRIDGE_GLOBAL];
      else w[PEN_BRIDGE_GLOBAL] = prev;
    }
    if (w[PEN_BRIDGE_LAST] !== undefined) delete w[PEN_BRIDGE_LAST];
  };
}