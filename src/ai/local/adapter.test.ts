import { afterEach, describe, expect, it } from 'vitest';
import { localDiagnoseAdapter, stageOfBridgeReason } from './adapter';

interface FakeWindow {
  RECURNative?: Record<string, unknown>;
}

function setBridge(native: Record<string, unknown> | undefined) {
  (globalThis as { window: FakeWindow }).window = { RECURNative: native };
}

afterEach(() => {
  delete (globalThis as { window?: FakeWindow }).window;
});

describe('端侧适配器：失败原因归类', () => {
  it('桥不可用 / 缺方法 → no-bridge', () => {
    expect(stageOfBridgeReason('no_bridge')).toBe('no-bridge');
    expect(stageOfBridgeReason('no-method:localModelChat')).toBe('no-bridge');
  });
  it('权重缺失 / 校验失败 → absent', () => {
    expect(stageOfBridgeReason('absent:weights-not-ready')).toBe('absent');
    expect(stageOfBridgeReason('sha256-mismatch')).toBe('absent');
  });
  it('OOM / 崩溃 / 非法 JSON 各自归类', () => {
    expect(stageOfBridgeReason('oom:killed')).toBe('oom');
    expect(stageOfBridgeReason('bridge-throw:crash')).toBe('crash');
    expect(stageOfBridgeReason('invalid-json:missing-fields')).toBe('invalid-json');
  });
});

describe('端侧适配器：五字段诊断 JSON', () => {
  it('成功时映射为 DiagnoseOutput 形状并保留原始字段', async () => {
    setBridge({
      localModelChat: () =>
        JSON.stringify({
          ok: true,
          content:
            '前缀日志\n{"kp":"平键连接","block":"机械基础·连接","why":"键侧工作面判断反了","tip":"复习平键两侧面受力","confidence":"high"}\n尾部',
          confidence: 'high',
          elapsedMs: 1234,
        }),
    });
    const out = await localDiagnoseAdapter().run({ question: '平键工作面是哪两侧？' });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.data.gap).toBe('键侧工作面判断反了');
      expect(out.data.points).toEqual(['平键连接', '机械基础·连接']);
      expect(out.data.advice).toBe('复习平键两侧面受力');
      expect(out.data.raw.kp).toBe('平键连接');
      expect(out.confidence).toBe('high');
    }
  });

  it('桥返回非法 JSON → invalid-json，不抛出', async () => {
    setBridge({ localModelChat: () => JSON.stringify({ ok: true, content: 'not a json' }) });
    const out = await localDiagnoseAdapter().run({ question: 'x' });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.stage).toBe('invalid-json');
  });

  it('桥失败原样透传原因并归类', async () => {
    setBridge({ localModelChat: () => JSON.stringify({ ok: false, reason: 'absent:weights-not-ready' }) });
    const out = await localDiagnoseAdapter().run({ question: 'x' });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.stage).toBe('absent');
  });
});
