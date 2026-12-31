import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_HAPTICS_ENABLED,
  HAPTIC_SPECS,
  HAPTICS_STORAGE_KEY,
  __hydrateHapticsSettings,
  __resetHapticsState,
  __setHapticsStorageAdapter,
  getHapticsEnabled,
  hapticsStatus,
  parseStoredHaptics,
  setHapticsEnabled,
  triggerHaptic,
} from './haptics';

function makeMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => map.set(k, v),
    map,
  };
}

type FakeBridge = { haptic?: (scene: string) => unknown; hapticStatus?: () => unknown };
type FakeWindow = { RECURNative?: FakeBridge };

beforeEach(() => {
  __resetHapticsState();
  __setHapticsStorageAdapter(null);
});

afterEach(() => {
  delete (globalThis as { window?: FakeWindow }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
});

describe('触感默认值与解析', () => {
  it('01 默认开启', () => {
    expect(getHapticsEnabled()).toBe(true);
    expect(DEFAULT_HAPTICS_ENABLED).toBe(true);
  });

  it('02 parseStoredHaptics：null/损坏/非对象 → 默认 true；缺字段 true；显式 false 保留；非布尔回 true', () => {
    expect(parseStoredHaptics(null)).toEqual({ enabled: true });
    expect(parseStoredHaptics('{broken')).toEqual({ enabled: true });
    expect(parseStoredHaptics('123')).toEqual({ enabled: true });
    expect(parseStoredHaptics('{}')).toEqual({ enabled: true });
    expect(parseStoredHaptics('{"enabled":false}')).toEqual({ enabled: false });
    expect(parseStoredHaptics('{"enabled":"yes"}')).toEqual({ enabled: true });
  });

  it('03 十个场景规格齐全，振幅 1..255、节奏非空', () => {
    expect(Object.keys(HAPTIC_SPECS).sort()).toEqual([
      'complete', 'correct', 'flip', 'nav', 'segment',
      'sheet', 'submit', 'tap', 'toggle', 'wrong',
    ]);
    for (const spec of Object.values(HAPTIC_SPECS)) {
      expect(spec.pattern.length).toBeGreaterThan(0);
      if (spec.amplitude != null) expect(spec.amplitude).toBeGreaterThanOrEqual(1);
      if (spec.amplitude != null) expect(spec.amplitude).toBeLessThanOrEqual(255);
    }
  });
});

describe('持久化', () => {
  it('04 写入 {enabled} 到 recur-haptics-v1；重置后水合读回', () => {
    const mock = makeMockStorage();
    __setHapticsStorageAdapter(mock);
    setHapticsEnabled(false);
    expect(mock.map.get(HAPTICS_STORAGE_KEY)).toContain('"enabled":false');

    __resetHapticsState();
    __setHapticsStorageAdapter(mock);
    __hydrateHapticsSettings();
    expect(getHapticsEnabled()).toBe(false);
  });

  it('05 存储损坏时水合回默认 true', () => {
    const mock = makeMockStorage();
    mock.map.set(HAPTICS_STORAGE_KEY, '{{{broken');
    __setHapticsStorageAdapter(mock);
    __hydrateHapticsSettings();
    expect(getHapticsEnabled()).toBe(true);
  });
});

describe('触发行为', () => {
  it('06 关闭时 triggerHaptic 为 disabled，不调桥、不回落', () => {
    let bridgeCalled = 0;
    (globalThis as { window: FakeWindow }).window = {
      RECURNative: { haptic: () => { bridgeCalled += 1; return 'ok'; } },
    };
    setHapticsEnabled(false);
    const r = triggerHaptic('tap', 1000);
    expect(r.mode).toBe('disabled');
    expect(bridgeCalled).toBe(0);
  });

  it('07 原生桥存在时走 native，场景名透传', () => {
    const calls: string[] = [];
    (globalThis as { window: FakeWindow }).window = {
      RECURNative: {
        haptic: (scene: string) => { calls.push(scene); return JSON.stringify({ ok: true, mode: 'native' }); },
      },
    };
    const r = triggerHaptic('correct', 2000);
    expect(r.ok).toBe(true);
    expect(r.mode).toBe('native');
    expect(calls).toEqual(['correct']);
  });

  it('08 无原生桥时回落 navigator.vibrate；无 vibrate 则 unsupported', () => {
    const patterns: number[][] = [];
    (globalThis as { navigator: { vibrate: (p: number | number[]) => boolean } }).navigator = {
      vibrate: (p: number | number[]) => { patterns.push(Array.isArray(p) ? p : [p]); return true; },
    };
    const r = triggerHaptic('submit', 3000);
    expect(r.mode).toBe('web');
    expect(patterns[0]).toEqual(HAPTIC_SPECS.submit.pattern);

    __resetHapticsState();
    delete (globalThis as { navigator?: unknown }).navigator;
    const r2 = triggerHaptic('tap', 3000);
    expect(r2.mode).toBe('unsupported');
  });

  it('09 冷却窗口内重复触发返回 cooldown，不重复调桥', () => {
    let bridgeCalled = 0;
    (globalThis as { window: FakeWindow }).window = {
      RECURNative: { haptic: () => { bridgeCalled += 1; return 'ok'; } },
    };
    triggerHaptic('tap', 4000);
    const r = triggerHaptic('tap', 4000 + 20);
    expect(r.mode).toBe('cooldown');
    expect(bridgeCalled).toBe(1);
  });

  it('10 未知场景返回 error，不抛错', () => {
    const r = triggerHaptic('nope' as never, 5000);
    expect(r.ok).toBe(false);
    expect(r.mode).toBe('error');
  });

  it('11 hapticsStatus：有原生桥报 native；只有浏览器回落报 web', () => {
    (globalThis as { window: FakeWindow }).window = {
      RECURNative: { hapticStatus: () => JSON.stringify({ available: true, vibrator: true, perm: true }) },
    };
    expect(hapticsStatus().native).toBe(true);

    __resetHapticsState();
    delete (globalThis as { window?: FakeWindow }).window;
    (globalThis as unknown as { navigator: { vibrate: () => boolean } }).navigator = { vibrate: () => true };
    const s = hapticsStatus();
    expect(s.native).toBe(false);
    expect(s.webFallback).toBe(true);
  });
});
