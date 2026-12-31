/**
 * 学习 / 专注模式 Kiosk（Device Owner + Lock Task）桥接（Web 侧协议 v1）。
 *
 * 壳层契约（window.RECURNative，@JavascriptInterface）：
 *   kioskStatus(): string
 *     JSON {deviceOwner, lockTaskActive, lockTaskModeState, whitelisted[], reason?}
 *   enterStudyMode(): string
 *     JSON {ok, deviceOwner, lockTaskActive, whitelisted[], dnd?, suspended?, reason?}
 *   exitStudyMode(): string
 *     JSON {ok, ...}
 *
 * 降级口径：
 * - 无桥（普通浏览器 / 云端预览）或桥方法缺失：返回 {ok:false, reason:"no_bridge"}。
 * - 设备不是 Device Owner：壳层返回 {ok:false, reason:"not_device_owner"}，这里如实透传。
 * - 任何桥调用异常：返回 {ok:false, reason:"bridge_error"}，绝不抛错、绝不阻塞 UI。
 *
 * 能力边界详见 docs/kiosk-lock-task.md：普通 App 无法做系统级屏蔽，
 * 只有 provisioning 为 Device Owner 后 Lock Task 等能力才真正生效。
 */

export interface KioskStatus {
  ok: boolean;
  deviceOwner: boolean;
  lockTaskActive: boolean;
  whitelisted: string[];
  lockTaskModeState?: number;
  reason?: string;
  message?: string;
}

interface KioskBridge {
  kioskStatus?: () => unknown;
  enterStudyMode?: () => unknown;
  exitStudyMode?: () => unknown;
}

function getKioskBridge(): KioskBridge | null {
  if (typeof window === 'undefined') return null;
  try {
    const w = window as unknown as { RECURNative?: KioskBridge };
    const n = w.RECURNative;
    return n && typeof n === 'object' ? n : null;
  } catch {
    return null;
  }
}

function notAvailable(reason: string): KioskStatus {
  return { ok: false, deviceOwner: false, lockTaskActive: false, whitelisted: [], reason };
}

function parseResult(raw: unknown, fallbackReason: string): KioskStatus {
  let o: Record<string, unknown> = {};
  if (typeof raw === 'string') {
    try {
      o = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { ...notAvailable(fallbackReason), reason: 'bad_json' };
    }
  } else if (raw && typeof raw === 'object') {
    o = raw as Record<string, unknown>;
  } else {
    return notAvailable(fallbackReason);
  }
  const whitelisted = Array.isArray(o.whitelisted) ? (o.whitelisted as string[]) : [];
  return {
    ok: o.ok === true,
    deviceOwner: o.deviceOwner === true,
    lockTaskActive: o.lockTaskActive === true,
    whitelisted,
    lockTaskModeState: typeof o.lockTaskModeState === 'number' ? o.lockTaskModeState : undefined,
    reason: typeof o.reason === 'string' ? o.reason : undefined,
    message: typeof o.message === 'string' ? o.message : undefined,
  };
}

/** 查询当前 kiosk 状态；无桥 / 异常时返回 reason，不抛错。 */
export function getKiosk(): KioskStatus {
  const bridge = getKioskBridge();
  if (!bridge || typeof bridge.kioskStatus !== 'function') return notAvailable('no_bridge');
  try {
    return parseResult(bridge.kioskStatus(), 'query_failed');
  } catch {
    return notAvailable('bridge_error');
  }
}

/** 进入学习模式 Kiosk；非 DO / 无桥时如实返回，不抛错、不阻塞 UI。 */
export async function enterStudyKiosk(): Promise<KioskStatus> {
  const bridge = getKioskBridge();
  if (!bridge || typeof bridge.enterStudyMode !== 'function') return notAvailable('no_bridge');
  try {
    return parseResult(bridge.enterStudyMode(), 'enter_failed');
  } catch {
    return notAvailable('bridge_error');
  }
}

/** 退出学习模式 Kiosk；恢复失败也只回传 reason，不阻塞退出流程。 */
export async function exitStudyKiosk(): Promise<KioskStatus> {
  const bridge = getKioskBridge();
  if (!bridge || typeof bridge.exitStudyMode !== 'function') return notAvailable('no_bridge');
  try {
    return parseResult(bridge.exitStudyMode(), 'exit_failed');
  } catch {
    return notAvailable('bridge_error');
  }
}
