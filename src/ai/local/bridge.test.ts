import { afterEach, describe, expect, it } from 'vitest';
import { hasLocalBridge, localModelStatus, localModelChat } from './bridge';

interface FakeWindow {
  RECURNative?: Record<string, unknown>;
}

function setBridge(native: Record<string, unknown> | undefined) {
  (globalThis as { window: FakeWindow }).window = { RECURNative: native };
}

afterEach(() => {
  delete (globalThis as { window?: FakeWindow }).window;
});

describe('端侧桥预留（无桥安全降级）', () => {
  it('无 RECURNative 桥时探测不到，返回 no_bridge', () => {
    expect(hasLocalBridge()).toBe(false);
  });

  it('无桥时 localModelStatus 安全失败，不抛异常', async () => {
    const out = await localModelStatus();
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('no_bridge');
  });

  it('桥存在且状态就位：回传解析后的状态', async () => {
    setBridge({
      localModelStatus: () => JSON.stringify({
        ok: true, installed: true, hasWeights: true, mmprojReady: false, state: 'ready',
      }),
    });
    const out = await localModelStatus();
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.value.state).toBe('ready');
  });

  it('桥返回 ok:false 信封时透传 reason', async () => {
    setBridge({
      localModelStatus: () => JSON.stringify({ ok: false, reason: 'sha256-mismatch' }),
    });
    const out = await localModelStatus();
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('sha256-mismatch');
  });

  it('方法抛错时回传 bridge-throw，不连累调用方', async () => {
    setBridge({
      localModelChat: () => { throw new Error('socket reset'); },
    });
    const out = await localModelChat({ messages: [], maxTokens: 256 }, 30_000);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toContain('bridge-throw');
  });

  it('桥存在但缺方法时回传 no-method', async () => {
    setBridge({ localModelStatus: () => '{"ok":true}' });
    const out = await localModelChat({ messages: [] }, 30_000);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toContain('no-method');
  });
});
