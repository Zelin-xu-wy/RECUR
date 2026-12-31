/**
 * 1.3.0 端侧模型 · 路径 B 独立进程生命周期（W2 状态机预留，未拉起真实子进程）
 *
 * Android 10+（API 29）可执行文件限制（plan §v2.2）：
 *   - 二进制必须打包进 APK `jniLibs/<abi>/lib*.so`（extractNativeLibs=true），
 *     运行时从 `ApplicationInfo.nativeLibraryDir` 取路径再 ProcessBuilder 拉起；
 *     禁止放 filesDir / getExternalFilesDir（W^X 限制下不可执行）。
 *   - 子进程只监听 127.0.0.1；cleartext 仅放行 localhost（networkSecurityConfig 收窄），
 *     优先走 NativeBridge 原生 HTTP 通道绕开 WebView cleartext 限制。
 *   - 端口冲突：启动前探测可用端口；进程 crash / 被低内存杀后 watchdog 退避重拉；
 *     退出 App 时显式 kill 子进程（W2 真机线复验）。
 *
 * 本文件只实现可单测的状态机与端口选择/退避逻辑；真实 ProcessBuilder 与健康检查
 * 留给 W2 真机线接入（runtime 接口在此预留）。
 */

export type HostState = 'stopped' | 'starting' | 'running' | 'crashed' | 'unavailable';

/** 真实运行时接口（真机线实现：拉起 llama-server 子进程 / 127.0.0.1 健康检查） */
export interface LocalProcessRuntime {
  /** 以指定端口启动；resolve 时表示进程已拉起且端口可连 */
  start(port: number): Promise<void>;
  stop(): Promise<void>;
  /** 探活：true=进程在且端口可连；false=已退出或不可达 */
  ping(): Promise<boolean>;
  /** 最近一次退出码 / 信号（null=仍在运行）；OOM/被杀由调用方判读 */
  exitStatus(): { code: number | null; signal?: string };
}

export interface HostDeps {
  /** 端口占用探测（真机侧读 netstat / 尝试绑定；测试注入桩） */
  isPortFree(port: number): boolean;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** 退避基数 ms，默认 1000；上限默认 8000 */
  backoffBaseMs?: number;
  backoffCapMs?: number;
  /** 起始端口（默认 4321）；向前探测的端口步数上限 */
  basePort?: number;
  maxPortTries?: number;
}

export interface HostHandle {
  state(): HostState;
  port(): number | null;
  ensureStarted(): Promise<{ ok: true; port: number } | { ok: false; reason: string }>;
  stop(): Promise<void>;
  /** 崩溃回调（watchdog 退避重拉前后都会回传当前状态） */
  onCrash(cb: (state: HostState, exit: { code: number | null; signal?: string }) => void): void;
}

const DEFAULT_BASE = 4321;
const DEFAULT_TRIES = 16;

/** 选一个空闲端口；全被占用则返回失败（不臆造端口号） */
export function pickFreePort(deps: HostDeps): number | null {
  const base = deps.basePort ?? DEFAULT_BASE;
  const tries = deps.maxPortTries ?? DEFAULT_TRIES;
  for (let i = 0; i < tries; i += 1) {
    const port = base + i;
    if (deps.isPortFree(port)) return port;
  }
  return null;
}

export function createHost(runtime: LocalProcessRuntime, deps: HostDeps): HostHandle {
  let state: HostState = 'stopped';
  let currentPort: number | null = null;
  let crashListeners: Array<(s: HostState, exit: { code: number | null; signal?: string }) => void> = [];

  return {
    state: () => state,
    port: () => currentPort,

    async ensureStarted() {
      if (state === 'running' || state === 'starting') {
        return currentPort !== null
          ? { ok: true, port: currentPort }
          : { ok: false, reason: 'state-bad' };
      }
      if (state === 'unavailable') return { ok: false, reason: 'unavailable' };

      const port = pickFreePort(deps);
      if (port === null) return { ok: false, reason: 'no-free-port' };

      state = 'starting';
      try {
        await runtime.start(port);
        currentPort = port;
        state = 'running';
        return { ok: true, port };
      } catch (err) {
        const msg = (err as { message?: string })?.message || 'start-failed';
        // 启动即失败：不无限重拉，置不可用由上层决定是否卸载回退云端
        state = 'unavailable';
        return { ok: false, reason: `start-failed:${msg.slice(0, 80)}` };
      }
    },

    async stop() {
      state = 'stopped';
      currentPort = null;
      await runtime.stop();
    },

    onCrash(cb) {
      crashListeners.push(cb);
    },
  };
}

/**
 * 崩溃 / 被杀判读（plan §6.2 内存水位 + §v2.7 kill criteria）。
 * 真机 exitStatus 给出信号后：OOM / 被杀 → unavailable；其他非零退出 → crashed 可退避重拉。
 */
export function classifyExit(exit: { code: number | null; signal?: string }): 'crashed' | 'oom' | 'running' {
  if (exit.code === null) return 'running';
  const sig = (exit.signal || '').toUpperCase();
  if (sig === 'KILL' || sig === 'SIGKILL' || exit.code === 137 || exit.code === 135) return 'oom';
  return 'crashed';
}

/** 退避时长（纯函数，便于单测：n 次失败 → base·2^n，封顶 cap） */
export function backoffDelay(attempt: number, baseMs: number, capMs: number): number {
  return Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
}
