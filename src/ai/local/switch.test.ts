import { describe, expect, it } from 'vitest';
import { isLocalModelEnabled, routeAi, setLocalModelEnabled, type Adapter } from './switch';

type D = { v: number };

function okAdapter(name: 'deepseek' | 'local' | 'local-model', data: D): Adapter<D> {
  return { name, async run() { return { ok: true, data, elapsedMs: 3 }; } };
}
function failAdapter(name: 'deepseek' | 'local' | 'local-model', stage: 'invalid-json' | 'decode' | 'absent'): Adapter<D> {
  return { name, async run() { return { ok: false, stage, reason: 'unit', elapsedMs: 2 }; } };
}
function throwAdapter(name: 'deepseek' | 'local' | 'local-model'): Adapter<D> {
  return { name, async run() { throw new Error('boom'); } };
}

const REQ = { question: '平键连接的工作面是哪两侧？' };

describe('端侧开关（默认关）', () => {
  it('未持久化时默认关闭；写入后读回 true', () => {
    const map = new Map<string, string>();
    const mem = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    };
    expect(isLocalModelEnabled(mem)).toBe(false);
    setLocalModelEnabled(true, mem);
    expect(isLocalModelEnabled(mem)).toBe(true);
  });
});

describe('三态路由 local-model → deepseek → local', () => {
  it('开关关：直接云端，标签 cloud，留痕 gate-off', async () => {
    const out = await routeAi<D>(REQ, {
      cloud: okAdapter('deepseek', { v: 1 }),
      rule: okAdapter('local', { v: 0 }),
    }, { gateEnabled: false });
    expect(out.mode).toBe('deepseek');
    expect(out.label).toBe('cloud');
    expect(out.fallback[0].stage).toBe('gate-off');
  });

  it('开关开且端侧成功：标签 on-device，模式 local-model', async () => {
    const out = await routeAi<D>(REQ, {
      local: okAdapter('local-model', { v: 9 }),
      cloud: okAdapter('deepseek', { v: 1 }),
      rule: okAdapter('local', { v: 0 }),
    }, { gateEnabled: true });
    expect(out.mode).toBe('local-model');
    expect(out.label).toBe('on-device');
    expect(out.data?.v).toBe(9);
  });

  it('端侧输出非法 → 自动回退云端，标签「端侧失败已回退云端」', async () => {
    const out = await routeAi<D>(REQ, {
      local: failAdapter('local-model', 'invalid-json'),
      cloud: okAdapter('deepseek', { v: 1 }),
      rule: okAdapter('local', { v: 0 }),
    }, { gateEnabled: true });
    expect(out.mode).toBe('deepseek');
    expect(out.label).toBe('fallback-cloud');
    expect(out.fallback[0].stage).toBe('invalid-json');
  });

  it('端侧崩溃 → 回退云端并留痕 crash', async () => {
    const out = await routeAi<D>(REQ, {
      local: throwAdapter('local-model'),
      cloud: okAdapter('deepseek', { v: 1 }),
      rule: okAdapter('local', { v: 0 }),
    }, { gateEnabled: true });
    expect(out.label).toBe('fallback-cloud');
    expect(out.fallback[0].stage).toBe('crash');
  });

  it('云端也失败 → 本地规则保底，标签 local', async () => {
    const out = await routeAi<D>(REQ, {
      local: failAdapter('local-model', 'absent'),
      cloud: failAdapter('deepseek', 'decode'),
      rule: okAdapter('local', { v: 0 }),
    }, { gateEnabled: true });
    expect(out.mode).toBe('local');
    expect(out.label).toBe('local');
    expect(out.data?.v).toBe(0);
  });
});
