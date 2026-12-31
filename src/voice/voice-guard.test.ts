import { describe, expect, it, beforeEach } from 'vitest';
import { isVoiceItemPending, voiceNoteKind } from '../content/voice';
import { play, getState, stop } from './player';

// node 环境无原生 Audio，给播放器一个空壳桩，避免 getAudio() 构造时抛错。
class StubAudio {
  preload = 'none';
  src = '';
  pause() {}
  load() {}
  play() { return Promise.resolve(); }
  addEventListener() {}
  removeAttribute() {}
}

describe('isVoiceItemPending 待补录判定', () => {
  it('起止秒为空判为待补录', () => {
    expect(isVoiceItemPending({ start: null, end: null })).toBe(true);
    expect(isVoiceItemPending({ start: 3, end: null })).toBe(true);
    expect(isVoiceItemPending({ start: null, end: 5 })).toBe(true);
  });

  it('零长/倒置区间判为待补录', () => {
    expect(isVoiceItemPending({ start: 5, end: 5 })).toBe(true);
    expect(isVoiceItemPending({ start: 8, end: 5 })).toBe(true);
  });

  it('合法区间不算待补录', () => {
    expect(isVoiceItemPending({ start: 1.2, end: 3.4 })).toBe(false);
  });

  it('整篇条目（无 start/end 字段）不算待补录', () => {
    expect(isVoiceItemPending({})).toBe(false);
  });
});

describe('player 待补录兜底（不挂音频、保持 idle）', () => {
  beforeEach(() => {
    (globalThis as unknown as { Audio: typeof StubAudio }).Audio = StubAudio;
    stop();
  });

  it('片段目标两端皆空（待补录）不加载音频', () => {
    stop();
    play({ section: 'words', key: 'words:43', label: 'acknowledge', url: 'voice/x.wav', file: 'x.wav', start: null, end: null });
    expect(getState().target).toBeNull();
    expect(getState().status).toBe('idle');
  });

  it('片段目标起止不对称或零长不加载音频', () => {
    play({ section: 'discrimination', key: 'discrimination:1', label: 'x', url: 'voice/x.wav', file: 'x.wav', start: 5, end: null });
    expect(getState().target).toBeNull();
    play({ section: 'words', key: 'words:2', label: 'y', url: 'voice/x.wav', file: 'x.wav', start: 5, end: 5 });
    expect(getState().target).toBeNull();
  });

  it('整篇目标（音标/范文）两端皆空不被兜底拦截', () => {
    stop();
    play({ section: 'writing', key: 'writing:1', label: '范文', url: 'voice/x.wav', file: 'x.wav', start: null, end: null });
    // 整篇目标在无 Audio 环境下会进入 loading；此处只断言没有被 malformed 兜底打回 idle
    expect(getState().target?.key).toBe('writing:1');
    stop();
  });
});

describe('voiceNoteKind 备注分类', () => {
  it('按备注前缀分类', () => {
    expect(voiceNoteKind('')).toBe('ok');
    expect(voiceNoteKind('待补录：本地 ASR 全量复核确认原音频未读到该词条')).toBe('pending');
    expect(voiceNoteKind('存疑：ASR 低置信或整段识别不足，建议人工听音')).toBe('review');
    expect(voiceNoteKind('待人工听音复核：ASR 整段识别不足，未机器确证缺读')).toBe('review');
    expect(voiceNoteKind('已重切：原始区间与目标词组偏移或含相邻词条')).toBe('recut');
  });
});
