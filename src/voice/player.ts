/**
 * 共享音频播放器：整页只持有一个 HTMLAudioElement。
 * - 独立 wav（音标 / 范文）：整篇播放，ended 复位。
 * - 合辑 wav 片段（考纲词汇 / 辨音词汇）：src 指向合辑，用 currentTime 跳到 start，
 *   timeupdate 监测到 >= end 即 pause 复位；不依赖 #t= 媒体片段的兼容性。
 * 状态用极简外部 store 订阅，React 侧 useSyncExternalStore 读取。
 */
import { useSyncExternalStore } from 'react';

export type VoiceSectionKey = 'phonetics' | 'words' | 'discrimination' | 'writing';

export interface PlayTarget {
  section: VoiceSectionKey;
  /** 分区内唯一键，如 `phonetics:7` */
  key: string;
  /** 展示名（词 / 音标 / 范文题） */
  label: string;
  /** 完整音频 URL（/voice/...） */
  url: string;
  /** 源文件名（错误提示用） */
  file: string;
  /** 片段起点秒；整篇为 null */
  start: number | null;
  /** 片段终点秒；整篇为 null */
  end: number | null;
}

export type PlayStatus = 'idle' | 'loading' | 'playing' | 'error';

export interface PlayState {
  target: PlayTarget | null;
  status: PlayStatus;
  currentTime: number;
  duration: number;
  error: string | null;
}

let audio: HTMLAudioElement | null = null;
let pendingSeek: number | null = null;

let snapshot: PlayState = {
  target: null,
  status: 'idle',
  currentTime: 0,
  duration: 0,
  error: null,
};

const listeners = new Set<() => void>();

/** #11 原生桥守卫：jsdom / vitest 无桥时返回 null，所有调用静默跳过，不能弄红测试。 */
function getVoiceBridge(): Record<string, unknown> | null {
  try {
    const w = window as unknown as { RECURNative?: Record<string, unknown> };
    return w.RECURNative && typeof w.RECURNative === 'object' ? w.RECURNative : null;
  } catch {
    return null;
  }
}

function callAudioKeepStart(): void {
  try {
    const b = getVoiceBridge();
    if (b && typeof b.startAudioKeep === 'function') b.startAudioKeep();
  } catch {
    /* 桥缺失 / 异常：静默 */
  }
}

function callAudioKeepStop(): void {
  try {
    const b = getVoiceBridge();
    if (b && typeof b.stopAudioKeep === 'function') b.stopAudioKeep();
  } catch {
    /* 桥缺失 / 异常：静默 */
  }
}

function getAudio(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio();
    audio.preload = 'none';
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
  }
  return audio;
}

function emit(): void {
  listeners.forEach((l) => l());
}

function setState(patch: Partial<PlayState>): void {
  // 必须返回新对象引用：useSyncExternalStore 按 Object.is 比对快照，原地改写会跳过重渲染。
  snapshot = { ...snapshot, ...patch };
  emit();
}

function onLoadedMetadata(): void {
  const a = getAudio();
  snapshot.duration = Number.isFinite(a.duration) ? a.duration : 0;
  if (pendingSeek != null) {
    try {
      a.currentTime = pendingSeek;
    } catch {
      /* 元数据未就绪，下一次 timeupdate 前再试 */
    }
    pendingSeek = null;
  }
  emit();
}

function onTimeUpdate(): void {
  const a = getAudio();
  snapshot.currentTime = a.currentTime;
  if (snapshot.target && snapshot.target.end != null && a.currentTime >= snapshot.target.end - 0.04) {
    stopInternal();
    return;
  }
  emit();
}

function onEnded(): void {
  stopInternal();
}

function onError(): void {
  setState({
    status: 'error',
    error: `音频文件缺失或无法播放：${snapshot.target?.file ?? ''}（语音包未推全或未放开读权限，先在电脑上跑 scripts/voice-sync.mjs）`,
  });
}

function onPlay(): void {
  if (snapshot.status === 'loading' || snapshot.status === 'error') {
    setState({ status: 'playing', error: null });
  }
}

function onPause(): void {
  /* 由我们主动 pause（切曲 / 停止 / 片段播完），状态在对应流程里复位；这里不额外改状态 */
}

function stopInternal(): void {
  const a = getAudio();
  a.pause();
  pendingSeek = null;
  if (snapshot.target) callAudioKeepStop();
  setState({ target: null, status: 'idle', currentTime: 0, duration: 0, error: null });
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getState(): PlayState {
  return snapshot;
}

/** 播放目标；点同一目标则停止。切曲先 pause 再换新 src。 */
export function play(target: PlayTarget): void {
  // 兜底：整篇目标（音标/范文）start/end 均为 null 属正常；片段目标（考纲/辨音）必须成对有值且 end>start，
  // 一边为空、两端皆空（待补录）或 end<=start 都视为待补录：不挂音频、不进 0 秒播放。
  const wholePiece = target.section === 'phonetics' || target.section === 'writing';
  const malformed = wholePiece
    ? !(target.start == null && target.end == null)
    : !(target.start != null && target.end != null && target.end > target.start);
  if (malformed) {
    setState({ target: null, status: 'idle', currentTime: 0, duration: 0, error: null });
    return;
  }
  const a = getAudio();
  if (snapshot.target && snapshot.target.key === target.key && snapshot.status !== 'error') {
    stopInternal();
    return;
  }
  a.pause();
  callAudioKeepStop();
  pendingSeek = null;
  setState({ target, status: 'loading', currentTime: target.start ?? 0, duration: 0, error: null });
  a.src = target.url;
  if (target.start != null) {
    try {
      a.currentTime = target.start;
    } catch {
      pendingSeek = target.start;
    }
  }
  const p = a.play();
  callAudioKeepStart();
  if (p && typeof p.catch === 'function') {
    p.catch(() => {
      setState({ status: 'error', error: `音频文件缺失或无法播放：${target.file}（语音包未推全或未放开读权限，先在电脑上跑 scripts/voice-sync.mjs）` });
    });
  }
}

export function stop(): void {
  stopInternal();
}

/** 页面卸载调用：暂停并释放源。 */
export function dispose(): void {
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  stopInternal();
}

export function useVoicePlayer(): PlayState & {
  play: (t: PlayTarget) => void;
  stop: () => void;
  isActive: (section: VoiceSectionKey, key: string) => boolean;
} {
  const state = useSyncExternalStore(subscribe, getState);
  const isActive = (section: VoiceSectionKey, no: string | number): boolean =>
    state.target?.section === section && state.target.key === `${section}:${no}`;
  return { ...state, play, stop, isActive };
}

// 自动化断言用的只读调试句柄（非产品 UI；不在界面上渲染任何调试元素）
if (typeof window !== 'undefined') {
  const w = window as unknown as Record<string, unknown>;
  w.__voiceDebug = {
    get audio(): HTMLAudioElement | null {
      return audio;
    },
    getState,
  };
}
