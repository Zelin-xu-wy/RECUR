import { describe, expect, it, beforeEach } from 'vitest';
import {
  DEFAULT_ENABLED,
  DEFAULT_VOLUME,
  SOUND_NAMES,
  STORAGE_KEY,
  clampVolume,
  getSoundEnabled,
  getSoundVolume,
  installSoundEffects,
  mapClickSound,
  parseStoredSettings,
  playSound,
  resolveSoundName,
  setSoundEnabled,
  setSoundVolume,
  __getSoundDebugState,
  __hydrateSoundSettings,
  __resetSoundState,
  __setSoundStorageAdapter,
  type ClickTargetInfo,
} from './sound';

function makeMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => map.set(k, v),
    map,
  };
}

function btn(over: Partial<ClickTargetInfo> = {}): ClickTargetInfo {
  return { tag: 'BUTTON', className: '', text: '', dataSound: null, insideSidenav: false, ...over };
}

beforeEach(() => {
  __resetSoundState();
  __setSoundStorageAdapter(null);
});

describe('音效名契约', () => {
  it('01 导出的音效名齐全：tap/toggle/segment/nav/submit/correct/wrong/flip/sheet/complete', () => {
    expect([...SOUND_NAMES]).toEqual([
      'tap',
      'toggle',
      'segment',
      'nav',
      'submit',
      'correct',
      'wrong',
      'flip',
      'sheet',
      'complete',
    ]);
    expect(SOUND_NAMES.length).toBe(10);
  });

  it('02 resolveSoundName：合法名原样返回；字符串 null/数字/非法值返回 null', () => {
    expect(resolveSoundName('correct')).toBe('correct');
    expect(resolveSoundName('tap')).toBe('tap');
    expect(resolveSoundName('nope')).toBeNull();
    expect(resolveSoundName(null)).toBeNull();
    expect(resolveSoundName(123)).toBeNull();
    expect(resolveSoundName(undefined)).toBeNull();
  });
});

describe('音量夹取与存储解析（纯函数）', () => {
  it('03 clampVolume：正常值保留；>1 夹到 1；<0 夹到 0；NaN/非数字回默认 0.6', () => {
    expect(clampVolume(0.4)).toBe(0.4);
    expect(clampVolume(2)).toBe(1);
    expect(clampVolume(-3)).toBe(0);
    expect(clampVolume(0)).toBe(0);
    expect(clampVolume(1)).toBe(1);
    expect(clampVolume(NaN)).toBe(DEFAULT_VOLUME);
    expect(clampVolume(undefined as unknown as number)).toBe(DEFAULT_VOLUME);
  });

  it('04 parseStoredSettings：null/损坏 JSON/非对象 → 回默认 enabled=true、volume=0.6', () => {
  expect(parseStoredSettings(null)).toEqual({ enabled: DEFAULT_ENABLED, volume: DEFAULT_VOLUME });
    expect(parseStoredSettings('not-json')).toEqual({ enabled: DEFAULT_ENABLED, volume: DEFAULT_VOLUME });
    expect(parseStoredSettings('123')).toEqual({ enabled: DEFAULT_ENABLED, volume: DEFAULT_VOLUME });
    expect(parseStoredSettings('"x"')).toEqual({ enabled: DEFAULT_ENABLED, volume: DEFAULT_VOLUME });
  });

  it('05 parseStoredSettings：缺字段回默认；volume 越界被夹取；enabled 非布尔回默认', () => {
    expect(parseStoredSettings('{}')).toEqual({ enabled: true, volume: 0.6 });
    expect(parseStoredSettings('{"enabled":false,"volume":2}')).toEqual({ enabled: false, volume: 1 });
    expect(parseStoredSettings('{"enabled":false,"volume":-0.5}')).toEqual({ enabled: false, volume: 0 });
    expect(parseStoredSettings('{"enabled":"yes","volume":0.3}')).toEqual({ enabled: true, volume: 0.3 });
  });
});

describe('默认值 / 开关 / 音量状态', () => {
  it('06 默认 enabled=true、volume=0.6', () => {
    expect(getSoundEnabled()).toBe(true);
    expect(getSoundVolume()).toBe(0.6);
  });

  it('07 关闭后 playSound 为 no-op：不更新 last、不写入 played', () => {
    setSoundEnabled(false);
    playSound('tap');
    playSound('correct');
    const dbg = __getSoundDebugState();
    expect(dbg.last).toBeNull();
    expect(dbg.played).toEqual([]);
  });

  it('08 开启后 playSound 记录 last 与 played（node 环境音频层静默失败不抛错）', () => {
    playSound('nav');
    playSound('sheet');
    const dbg = __getSoundDebugState();
    expect(dbg.last).toBe('sheet');
    expect(dbg.played).toEqual(['nav', 'sheet']);
  });

  it('09 setSoundVolume 夹取到 0..1：2 → 1；-3 → 0', () => {
    setSoundVolume(2);
    expect(getSoundVolume()).toBe(1);
    setSoundVolume(-3);
    expect(getSoundVolume()).toBe(0);
    setSoundVolume(0.35);
    expect(getSoundVolume()).toBe(0.35);
  });
});

describe('localStorage 持久化', () => {
  it('10 写入 {enabled,volume} 到 recur-sound-v1；重置后重新水合能读回', () => {
    const mock = makeMockStorage();
    __setSoundStorageAdapter(mock);
    setSoundEnabled(false);
    setSoundVolume(0.3);
    const raw = mock.map.get(STORAGE_KEY) as string;
    expect(raw).toContain('"enabled":false');
    expect(raw).toContain('"volume":0.3');

    __resetSoundState();
    __setSoundStorageAdapter(mock);
    __hydrateSoundSettings();
    expect(getSoundEnabled()).toBe(false);
    expect(getSoundVolume()).toBe(0.3);
  });

  it('11 存储损坏/缺失时水合回默认，不抛错', () => {
    const mock = makeMockStorage();
    mock.map.set(STORAGE_KEY, '{{{broken');
    __setSoundStorageAdapter(mock);
    __hydrateSoundSettings();
    expect(getSoundEnabled()).toBe(true);
    expect(getSoundVolume()).toBe(0.6);
  });
});

describe('点击映射规则（纯函数）', () => {
  it('12 [data-sound] 属性优先覆盖其他规则', () => {
    expect(mapClickSound(btn({ className: 'btn', text: '提交答案', dataSound: 'complete' }))).toBe(
      'complete',
    );
    expect(mapClickSound(btn({ dataSound: 'toggle' }))).toBe('toggle');
  });

  it('13 .seg-btn → segment；.sidenav 内 → nav；button/.btn/.option/.rating-btn → tap', () => {
    expect(mapClickSound(btn({ className: 'seg-btn' }))).toBe('segment');
    expect(mapClickSound(btn({ insideSidenav: true, className: 'nav-item' }))).toBe('nav');
    expect(mapClickSound(btn({ tag: 'BUTTON', text: '确定' }))).toBe('tap');
    expect(mapClickSound(btn({ className: 'btn' }))).toBe('tap');
    expect(mapClickSound(btn({ className: 'option' }))).toBe('tap');
    expect(mapClickSound(btn({ className: 'rating-btn' }))).toBe('tap');
  });

  it('14 文案语义：提交答案→submit；下一题/翻页→flip；查看本次小结/完成→complete；无关元素 null', () => {
    expect(mapClickSound(btn({ text: '提交答案' }))).toBe('submit');
    expect(mapClickSound(btn({ text: '下一题' }))).toBe('flip');
    expect(mapClickSound(btn({ text: '上一题' }))).toBe('flip');
    expect(mapClickSound(btn({ text: '翻页' }))).toBe('flip');
    expect(mapClickSound(btn({ text: '查看本次小结' }))).toBe('complete');
    expect(mapClickSound(btn({ text: '完成练习' }))).toBe('complete');
    expect(mapClickSound({ tag: 'DIV', className: 'caption', text: '说明文字', dataSound: null, insideSidenav: false })).toBeNull();
  });
});

describe('播放记录与安装', () => {
  it('15 played 最多保留 50 条；超出后丢弃最旧，last 为最新', () => {
    for (let i = 0; i < 60; i += 1) playSound('tap');
    const dbg = __getSoundDebugState();
    expect(dbg.played.length).toBe(50);
    expect(dbg.last).toBe('tap');
  });

  it('16 installSoundEffects 幂等：node 环境（无 document）重复调用不抛错', () => {
    expect(() => installSoundEffects()).not.toThrow();
    expect(() => installSoundEffects()).not.toThrow();
  });
});
