/**
 * 学习专注模式桥（Web 侧协议 v1）
 *
 * 目标：点「开始记录学习」时请求安卓壳层开启系统勿扰（屏蔽通知），点「退出学习」时恢复。
 * 壳层契约（window.RECURNative，@JavascriptInterface）：
 *   enterStudyFocus(): string
 *      - "ok"               已开启系统勿扰（NotificationManager.INTERRUPTION_FILTER_NONE）
 *      - "needs_permission" 缺少「勿扰权限」(ACCESS_NOTIFICATION_POLICY)，需用户授权
 *      - "unsupported"      壳层不支持
 *   exitStudyFocus(): string   恢复进入前的中断过滤器，返回 "ok"
 *   openNotificationPolicySettings(): void  打开系统「勿扰权限」授权页
 *
 * 无壳层（普通浏览器 / 云端预览）时：无法屏蔽系统通知，只保持屏幕常亮并标记为应用内专注，
 * 状态如实标 'web'，不谎称通知已屏蔽。
 */
import type { StudyFocusMode } from '../domain/studyTime';

export interface StudyFocusNative {
  enterStudyFocus?: () => unknown;
  exitStudyFocus?: () => unknown;
  openNotificationPolicySettings?: () => unknown;
}

export interface FocusBridgeParsed {
  ok: boolean;
  status: 'ok' | 'needs_permission' | 'unsupported' | 'error';
  message?: string;
}

interface WakeLockSentinelLike {
  released?: boolean;
  release?: () => Promise<void> | void;
  addEventListener?: (type: string, cb: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: { request?: (type: 'screen') => Promise<WakeLockSentinelLike> };
}

let wakeLock: WakeLockSentinelLike | null = null;

/** 解析壳层返回值：支持 "ok" / "needs_permission" / "unsupported" 字符串，或 {ok,status,message} 对象；undefined 视为 ok（无返回值但未抛错） */
export function parseFocusBridgeResult(raw: unknown): FocusBridgeParsed {
  if (raw === undefined) return { ok: true, status: 'ok' };
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const statusRaw = typeof o.status === 'string' ? o.status.toLowerCase() : '';
    const msg = typeof o.message === 'string' ? o.message : undefined;
    if (o.ok === true || statusRaw === 'ok') return { ok: true, status: 'ok', message: msg };
    if (statusRaw.includes('permission') || o.ok === 'needs_permission') return { ok: false, status: 'needs_permission', message: msg };
    if (statusRaw.includes('unsupported')) return { ok: false, status: 'unsupported', message: msg };
    return { ok: false, status: 'error', message: msg };
  }
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === 'ok' || s === 'true' || s === 'granted') return { ok: true, status: 'ok' };
    if (s.includes('permission') || s === 'denied') return { ok: false, status: 'needs_permission' };
    if (s.includes('unsupported') || s === 'not_supported') return { ok: false, status: 'unsupported' };
    return { ok: false, status: 'error', message: raw };
  }
  return { ok: false, status: 'error' };
}

export function getStudyFocusNative(): StudyFocusNative | null {
  if (typeof window === 'undefined') return null;
  try {
    const w = window as unknown as { RECURNative?: StudyFocusNative };
    const n = w.RECURNative;
    return n && typeof n === 'object' ? n : null;
  } catch {
    return null;
  }
}

async function acquireWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as unknown as NavigatorWithWakeLock;
    if (!nav.wakeLock?.request) return;
    if (wakeLock && !wakeLock.released) return;
    wakeLock = await nav.wakeLock.request('screen');
    wakeLock?.addEventListener?.('release', () => {
      wakeLock = null;
    });
  } catch {
    /* 屏幕常亮不可用时静默降级，不影响计时 */
  }
}

async function releaseWakeLock(): Promise<void> {
  const current = wakeLock;
  wakeLock = null;
  try {
    await current?.release?.();
  } catch {
    /* ignore */
  }
}

/** 进入专注：优先壳层系统勿扰；无壳层则只做网页内专注（屏幕常亮），并如实返回 mode */
export async function enterStudyFocus(
  native: StudyFocusNative | null = getStudyFocusNative(),
  now: number = Date.now(),
): Promise<{ mode: StudyFocusMode; message: string }> {
  void now;
  await acquireWakeLock();
  if (native && typeof native.enterStudyFocus === 'function') {
    try {
      const parsed = parseFocusBridgeResult(native.enterStudyFocus());
      if (parsed.status === 'ok') {
        return { mode: 'native', message: '系统勿扰已开启，通知已屏蔽（退出学习时自动恢复）' };
      }
      if (parsed.status === 'needs_permission') {
        return { mode: 'needs_permission', message: '还没拿到「勿扰权限」，系统通知暂时无法屏蔽；授权后点「重新检测」即可开启' };
      }
      if (parsed.status === 'unsupported') {
        return { mode: 'web', message: '当前安卓壳层未实现系统勿扰，无法屏蔽通知；仅保持屏幕常亮并标记专注中' };
      }
      return { mode: 'failed', message: parsed.message || '系统勿扰开启失败，通知未屏蔽' };
    } catch {
      return { mode: 'failed', message: '系统勿扰调用失败，通知未屏蔽' };
    }
  }
  return { mode: 'web', message: '当前为网页环境，无法屏蔽系统通知；已保持屏幕常亮并标记专注中' };
}

/** 退出专注：恢复壳层系统勿扰并释放屏幕常亮 */
export async function exitStudyFocus(native: StudyFocusNative | null = getStudyFocusNative()): Promise<void> {
  await releaseWakeLock();
  if (native && typeof native.exitStudyFocus === 'function') {
    try {
      native.exitStudyFocus();
    } catch {
      /* 恢复失败不阻塞退出计时 */
    }
  }
}

/** 打开系统勿扰权限设置页；无壳层返回 false */
export function openNotificationPolicySettings(native: StudyFocusNative | null = getStudyFocusNative()): boolean {
  if (native && typeof native.openNotificationPolicySettings === 'function') {
    try {
      native.openNotificationPolicySettings();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function studyFocusMessage(mode: StudyFocusMode): string {
  switch (mode) {
    case 'pending':
      return '正在请求系统勿扰…';
    case 'native':
      return '系统勿扰已开启，通知已屏蔽（退出学习时自动恢复）';
    case 'needs_permission':
      return '还没拿到「勿扰权限」，系统通知暂时无法屏蔽；授权后点「重新检测」即可开启';
    case 'web':
      return '当前为网页环境，无法屏蔽系统通知；已保持屏幕常亮并标记专注中';
    case 'failed':
      return '系统勿扰调用失败，通知未屏蔽';
    case 'off':
    default:
      return '未开启专注模式';
  }
}