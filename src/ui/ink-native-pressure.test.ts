import { describe, expect, it, beforeEach } from 'vitest';
import {
  NATIVE_PEN_FRESH_MS,
  NativePenPressure,
  PEN_BRIDGE_GLOBAL,
  PEN_BRIDGE_INFO,
  PEN_BRIDGE_LAST,
  PEN_BRIDGE_VERSION,
  installNativePenBridge,
  nativePen,
  normalizeNativePen,
  parsePenPayload,
} from './ink-native-pressure';

const T0 = 1_000_000;

describe('ink-native-pressure · raw/max 归一化', () => {
  it('raw/max → 0..1；超界钳制；负数 / NaN / max≤0 → null', () => {
    expect(normalizeNativePen(0, 8191)).toBe(0);
    expect(normalizeNativePen(8191, 8191)).toBe(1);
    expect(normalizeNativePen(4095.5, 8191)).toBeCloseTo(0.5, 4);
    expect(normalizeNativePen(9000, 8191)).toBe(1);
    expect(normalizeNativePen(50, 100)).toBeCloseTo(0.5, 6);
    // 缺省 max = PRESSURE_MAX
    expect(normalizeNativePen(819.1)).toBeCloseTo(0.1, 3);
    expect(normalizeNativePen(-1, 8191)).toBeNull();
    expect(normalizeNativePen(NaN, 8191)).toBeNull();
    expect(normalizeNativePen(100, 0)).toBeNull();
    expect(normalizeNativePen(100, -5)).toBeNull();
  });

  it('payload 解析：对象 / JSON 字符串都接受；缺省 max=8191、action=move；坏数据 → null', () => {
    expect(parsePenPayload({ raw: 4095, action: 'down', t: 12 })).toEqual({ raw: 4095, max: 8191, action: 'down', t: 12 });
    expect(parsePenPayload('{"raw":819,"max":8191,"action":"up"}')).toEqual({ raw: 819, max: 8191, action: 'up', t: 0 });
    expect(parsePenPayload({ raw: 100 })).toEqual({ raw: 100, max: 8191, action: 'move', t: 0 });
    expect(parsePenPayload('not-json')).toBeNull();
    expect(parsePenPayload(null)).toBeNull();
    expect(parsePenPayload(123)).toBeNull();
    expect(parsePenPayload({ raw: -5 })).toBeNull();
    expect(parsePenPayload({ raw: 10, max: 0 })).toBeNull();
    expect(parsePenPayload({ action: 'move' })).toBeNull();
  });
});

describe('ink-native-pressure · 样本仓与新鲜度', () => {
  it('没有样本 → read() 为 null（回退 PointerEvent.pressure）', () => {
    const pen = new NativePenPressure();
    expect(pen.read(T0)).toBeNull();
    expect(pen.samples).toBe(0);
  });

  it('push 后 ≤150ms 内可读，过期（>150ms）即 null', () => {
    const pen = new NativePenPressure();
    const s = pen.push({ raw: 4095.5, max: 8191, action: 'move' }, T0);
    expect(s).not.toBeNull();
    expect(pen.samples).toBe(1);
    expect(pen.read(T0)).toBeCloseTo(0.5, 4);
    expect(pen.read(T0 + NATIVE_PEN_FRESH_MS)).toBeCloseTo(0.5, 4);
    expect(pen.read(T0 + NATIVE_PEN_FRESH_MS + 1)).toBeNull();
    // 第二个样本刷新 recvAt
    pen.push({ raw: 8191, max: 8191, action: 'down' }, T0 + 500);
    expect(pen.read(T0 + 500 + 10)).toBe(1);
    expect(pen.lastSample()?.raw).toBe(8191);
  });

  it('非法样本不计数、不覆盖上一条有效样本', () => {
    const pen = new NativePenPressure();
    pen.push({ raw: 1000 }, T0);
    expect(pen.push({ raw: -3 }, T0 + 1)).toBeNull();
    expect(pen.push('garbage', T0 + 2)).toBeNull();
    expect(pen.samples).toBe(1);
    expect(pen.read(T0 + 10)).toBeCloseTo(1000 / 8191, 4);
  });

  it('clear() 清掉最近样本（样本计数保留）', () => {
    const pen = new NativePenPressure();
    pen.push({ raw: 500 }, T0);
    pen.clear();
    expect(pen.read(T0)).toBeNull();
    expect(pen.lastSample()).toBeNull();
    expect(pen.samples).toBe(1);
  });
});

describe('ink-native-pressure · window 桥协议 v1', () => {
  beforeEach(() => {
    nativePen.clear();
  });

  it('installNativePenBridge 在 host 上挂 __recurPenPush / __RECUR_PEN_BRIDGE__ / __recurPenLast，并消费对象与 JSON 字符串', () => {
    const host: Record<string, unknown> = {};
    let clock = T0;
    const uninstall = installNativePenBridge(host, () => clock);
    const push = host[PEN_BRIDGE_GLOBAL] as (p: unknown) => boolean;
    expect(typeof push).toBe('function');
    expect(host[PEN_BRIDGE_INFO]).toEqual({ version: PEN_BRIDGE_VERSION, ready: true, samples: 0 });

    expect(push({ raw: 4095.5, max: 8191, action: 'down', t: 7 })).toBe(true);
    expect(host[PEN_BRIDGE_INFO]).toEqual({ version: PEN_BRIDGE_VERSION, ready: true, samples: 1 });
    expect(nativePen.read(clock)).toBeCloseTo(0.5, 4);

    clock += 40;
    expect(push('{"raw":8191,"max":8191,"action":"move"}')).toBe(true);
    expect(nativePen.read(clock)).toBe(1);
    expect(nativePen.samples).toBe(2);

    // 坏 payload → 返回 false，不改变状态
    expect(push('oops')).toBe(false);
    expect(push({ raw: -1 })).toBe(false);
    expect(nativePen.samples).toBe(2);
    expect(nativePen.read(clock)).toBe(1);

    const last = (host[PEN_BRIDGE_LAST] as () => unknown)();
    expect(last).toMatchObject({ raw: 8191, max: 8191, action: 'move', recvAt: clock });

    uninstall();
    expect(host[PEN_BRIDGE_GLOBAL]).toBeUndefined();
    expect(host[PEN_BRIDGE_LAST]).toBeUndefined();
  });

  it('重复安装覆盖旧函数；卸载时恢复上一个 __recurPenPush（没有则删除）', () => {
    const host: Record<string, unknown> = {};
    const first = installNativePenBridge(host, () => T0);
    const firstPush = host[PEN_BRIDGE_GLOBAL];
    const second = installNativePenBridge(host, () => T0 + 10);
    const secondPush = host[PEN_BRIDGE_GLOBAL];
    expect(secondPush).not.toBe(firstPush);
    // 卸载第二次安装 → 恢复到第一次的函数
    second();
    expect(host[PEN_BRIDGE_GLOBAL]).toBe(firstPush);
    first();
    expect(host[PEN_BRIDGE_GLOBAL]).toBeUndefined();
  });
});