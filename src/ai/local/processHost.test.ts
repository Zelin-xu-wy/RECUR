import { describe, expect, it } from 'vitest';
import { backoffDelay, classifyExit, createHost, type LocalProcessRuntime } from './processHost';

class FakeRuntime implements LocalProcessRuntime {
  started = false;
  stopped = false;
  constructor(private readonly failStart = false, private readonly running = true) {}
  async start(): Promise<void> {
    this.started = true;
    if (this.failStart) throw new Error('denied');
  }
  async stop(): Promise<void> { this.stopped = true; }
  async ping(): Promise<boolean> { return this.running; }
  exitStatus() { return { code: this.running ? null : 1 }; }
}

const sleep = () => Promise.resolve();

describe('路径 B 进程宿主（状态机预留）', () => {
  it('启动成功 → running，端口落在基础端口', async () => {
    const rt = new FakeRuntime();
    const host = createHost(rt, { isPortFree: () => true, now: () => Date.now(), sleep });
    const out = await host.ensureStarted();
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.port).toBe(4321);
    expect(host.state()).toBe('running');
  });

  it('启动失败 → unavailable，不无限重拉', async () => {
    const rt = new FakeRuntime(true);
    const host = createHost(rt, { isPortFree: () => true, now: () => Date.now(), sleep });
    const first = await host.ensureStarted();
    expect(first.ok).toBe(false);
    expect(host.state()).toBe('unavailable');
    const second = await host.ensureStarted();
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe('unavailable');
  });

  it('stop 清空端口并停进程', async () => {
    const rt = new FakeRuntime();
    const host = createHost(rt, { isPortFree: () => true, now: () => Date.now(), sleep });
    await host.ensureStarted();
    await host.stop();
    expect(host.state()).toBe('stopped');
    expect(host.port()).toBeNull();
    expect(rt.stopped).toBe(true);
  });

  it('端口全占用 → no-free-port', async () => {
    const rt = new FakeRuntime();
    const host = createHost(rt, { isPortFree: () => false, now: () => Date.now(), sleep, maxPortTries: 4 });
    const out = await host.ensureStarted();
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('no-free-port');
  });
});

describe('崩溃 / OOM 判读与退避', () => {
  it('137 / SIGKILL → oom；其他非零 → crashed；仍在运行 → running', () => {
    expect(classifyExit({ code: 137 })).toBe('oom');
    expect(classifyExit({ code: 1, signal: 'SIGKILL' })).toBe('oom');
    expect(classifyExit({ code: 1 })).toBe('crashed');
    expect(classifyExit({ code: null })).toBe('running');
  });

  it('退避指数增长并封顶', () => {
    expect(backoffDelay(0, 1000, 8000)).toBe(1000);
    expect(backoffDelay(2, 1000, 8000)).toBe(4000);
    expect(backoffDelay(10, 1000, 8000)).toBe(8000);
  });
});
