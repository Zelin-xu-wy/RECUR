/**
 * 1.3.0 端侧模型 · Web→原生桥预留层（路径 B）
 *
 * 路径 B：壳层拉起独立 `llama-server` 子进程（127.0.0.1），WebView 经原生桥调用。
 * Android 10+ 约束（plan §v2.2）在 W2 仅做接口预留与文档落位：
 *   - 可执行文件必须位于 APK jniLibs/<abi>/lib*.so（nativeLibraryDir），不得放 filesDir；
 *   - 子进程只监听 127.0.0.1，cleartext 仅对 localhost 放行（或走原生 HTTP 通道绕开 WebView 限制）；
 *   - 桥方法跑在 binder 后台线程，异常逐层 try/catch，不崩壳、不留半加载状态。
 *
 * 本文件不引用任何模型权重；真机子进程生命周期与 native 方法实现在 W2 真机线接入。
 */

import type { LocalChatRequest, LocalChatResult, LocalModelStatus } from './types';

/** 原生桥预留方法（与 plan §7.3 表对齐；1.2.0 壳层当前尚未暴露，探测不到即安全降级） */
interface RecurNativeLocal {
  localModelStatus?: () => string | Promise<string>;
  localModelLoad?: (optsJson: string) => string | Promise<string>;
  localModelChat?: (payloadJson: string, timeoutMs: number) => string | Promise<string>;
  localModelUnload?: () => string | Promise<string>;
  localModelCancel?: () => string | Promise<string>;
}

export type BridgeOutcome<T> = { ok: true; value: T } | { ok: false; reason: string };

function getLocalBridge(): RecurNativeLocal | null {
  try {
    const w = window as unknown as { RECURNative?: RecurNativeLocal; RECURNativeLocal?: RecurNativeLocal };
    const n = w.RECURNative ?? w.RECURNativeLocal;
    if (!n || typeof n !== 'object') return null;
    const hasAny =
      typeof n.localModelStatus === 'function' ||
      typeof n.localModelLoad === 'function' ||
      typeof n.localModelChat === 'function';
    return hasAny ? n : null;
  } catch {
    return null;
  }
}

/** 原生桥是否可用（无桥 / 无任一预留方法 → false，UI 不进端侧分支） */
export function hasLocalBridge(): boolean {
  return getLocalBridge() !== null;
}

/** 安全解析桥返回的 JSON 字符串；非法 JSON 视为桥异常 */
function parseBridgeJson<T>(raw: unknown, method: string): T | { ok: false; reason: string } {
  if (typeof raw !== 'string') return { ok: false, reason: `bridge:bad-response:${method}` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { ok: false, reason: `bridge:bad-response:${method}` };
  }
  return parsed as T;
}

async function invoke<T>(method: keyof RecurNativeLocal, args: unknown[]): Promise<BridgeOutcome<T>> {
  const bridge = getLocalBridge();
  if (!bridge) return { ok: false, reason: 'no_bridge' };
  const fn = bridge[method] as ((...a: unknown[]) => unknown) | undefined;
  if (typeof fn !== 'function') return { ok: false, reason: `no-method:${String(method)}` };
  try {
    // 必须保留 receiver：Java 桥代理方法是未绑定方法，摘下后 this 丢失会被 WebView 判为非实例对象
    const raw = await Promise.resolve(fn.call(bridge, ...args));
    const parsed = parseBridgeJson<T>(raw, String(method));
    if (parsed && typeof parsed === 'object' && 'ok' in parsed && parsed.ok === false) {
      const reason = (parsed as { reason?: string }).reason || `bridge:${String(method)}`;
      return { ok: false, reason };
    }
    return { ok: true, value: parsed as T };
  } catch (err) {
    const msg = (err as { message?: string })?.message || 'bridge-throw';
    return { ok: false, reason: `bridge-throw:${String(method)}:${msg.slice(0, 80)}` };
  }
}

/** 状态探测：权重就位 / mmproj / 内存水位（plan §7.3） */
export function localModelStatus(): Promise<BridgeOutcome<LocalModelStatus>> {
  return invoke<LocalModelStatus>('localModelStatus', []);
}

/** 加载主模型；默认纯文本（vision=false，plan §4.1） */
export function localModelLoad(opts: { vision?: boolean } = {}): Promise<BridgeOutcome<{ ok: boolean; state: string; reason?: string }>> {
  return invoke('localModelLoad', [JSON.stringify({ vision: Boolean(opts.vision) })]);
}

/** 端侧对话；超时由桥侧按 LOCAL_TIMEOUT_MS 掐断，Web 侧只留结果与耗时 */
export function localModelChat(req: LocalChatRequest, timeoutMs: number): Promise<BridgeOutcome<LocalChatResult>> {
  return invoke<LocalChatResult>('localModelChat', [JSON.stringify(req), timeoutMs]);
}

/** 卸载 / 停进程回收内存（plan §7.3） */
export function localModelUnload(): Promise<BridgeOutcome<{ ok: boolean; releasedMb?: number; reason?: string }>> {
  return invoke('localModelUnload', []);
}

/** 中断当前生成（取消 / 超时用，plan §7.3） */
export function localModelCancel(): Promise<BridgeOutcome<{ ok: boolean }>> {
  return invoke('localModelCancel', []);
}
