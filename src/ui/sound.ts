/**
 * RECUR 1.2.0 · 包内点击交互音效（④ 音效块 · Apple 质感重做版）
 *
 * 离线本地打包：素材在 public/sounds/*.wav，经 vite build 拷入 dist/sounds/。
 * 触发时机：pointerdown 按下即刻发声（与视觉同帧，不等 click 抬起）；键盘激活由 click 回落。
 * 同一音效带最短重播冷却，连续快速点击不叠成机械重复；并发数另有限流。
 * 播放优先 WebAudio（懒创建 AudioContext、fetch + decodeAudioData 缓存、BufferSource + GainNode），
 * WebAudio 不可用回落 HTMLAudioElement 池；任何失败静默处理，不阻塞点击、不影响功能。
 * 音效是独立开关，不受 prefers-reduced-motion 影响；用户关闭后 playSound 为 no-op，且不创建 AudioContext。
 * 触感（线性马达）由 ./haptics.ts 同帧联动，开关与声音各自独立，详见该文件契约。
 *
 * 跨块契约（§4.1）：⑤「我的」页与 ⑧ verify 断言按本文件导出的名字调用。
 */
import { triggerHaptic } from './haptics';

export const SOUND_NAMES = [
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
] as const;

export type SoundName = (typeof SOUND_NAMES)[number];

export const STORAGE_KEY = 'recur-sound-v1';
export const DEFAULT_ENABLED = true;
export const DEFAULT_VOLUME = 0.6;

const MAX_PLAYED = 50;
const MAX_CONCURRENCY = 3;
const ANSWER_DEDUPE_MS = 120;
// 同一音效最短重播间隔（仅限流叠音，不影响调试记录）：连续快速点击不叠成机械重复
const DEFAULT_COOLDOWN_MS = 55;
const SOUND_COOLDOWN_MS: Partial<Record<SoundName, number>> = {
  tap: 55,
  toggle: 55,
  segment: 55,
  nav: 55,
  flip: 55,
  sheet: 70,
  submit: 70,
  correct: 120,
  wrong: 120,
  complete: 120,
};

const BASE_URL =
  typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL
    ? import.meta.env.BASE_URL
    : './';

/* ------------------------------------------------------------------ */
/* 纯逻辑（无 DOM 依赖，供单测）                                        */
/* ------------------------------------------------------------------ */

/** 音量夹取到 0..1；非有限值回落到默认音量。 */
export function clampVolume(v: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_VOLUME;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

/** 校验音效名；非法值返回 null。 */
export function resolveSoundName(value: unknown): SoundName | null {
  if (typeof value !== 'string') return null;
  return (SOUND_NAMES as readonly string[]).includes(value) ? (value as SoundName) : null;
}

export interface SoundSettings {
  enabled: boolean;
  volume: number;
}

/** 解析 localStorage 持久化字符串；任何损坏/缺失都回默认值。 */
export function parseStoredSettings(raw: string | null | undefined): SoundSettings {
  const fallback: SoundSettings = { enabled: DEFAULT_ENABLED, volume: DEFAULT_VOLUME };
  if (raw == null) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (typeof parsed !== 'object' || parsed == null) return fallback;
  const obj = parsed as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_ENABLED;
  const volume = typeof obj.volume === 'number' ? clampVolume(obj.volume) : DEFAULT_VOLUME;
  return { enabled, volume };
}

export interface ClickTargetInfo {
  tag: string;
  className: string;
  text: string;
  dataSound: string | null;
  insideSidenav: boolean;
}

/**
 * 点击目标 → 音效名映射（纯函数，规则与 §4.1 一致）：
 * 1. [data-sound] 显式覆盖；
 * 2. 文案语义：提交答案 / 上一题·下一题·翻页 / 小结·完成；
 * 3. .seg-btn → segment；.sidenav 导航 → nav；button/.btn/.option/.rating-btn → tap。
 */
export function mapClickSound(info: ClickTargetInfo): SoundName | null {
  // data-sound="none" / "mute" / "off"：显式禁音标记（优先级最高，整页/单控件静默用）
  if (info.dataSound === 'none' || info.dataSound === 'mute' || info.dataSound === 'off') return null;
  const override = resolveSoundName(info.dataSound);
  if (override) return override;

  const text = info.text.trim();
  if (text.includes('提交答案')) return 'submit';
  if (text.includes('上一题') || text.includes('下一题') || text.includes('翻页')) return 'flip';
  if (text.includes('查看本次小结') || text.includes('完成') || text.includes('小结')) return 'complete';

  if (/(^|\s)seg-btn(\s|$)/.test(info.className)) return 'segment';
  if (info.insideSidenav) return 'nav';

  const cls = ` ${info.className.trim()} `;
  if (
    info.tag === 'BUTTON' ||
    cls.includes(' btn ') ||
    cls.includes(' option ') ||
    cls.includes(' rating-btn ')
  ) {
    return 'tap';
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 存储适配（默认浏览器 localStorage，测试可注入 mock）                 */
/* ------------------------------------------------------------------ */

interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let enabled: boolean = DEFAULT_ENABLED;
let volume: number = DEFAULT_VOLUME;
let storageAdapter: StorageAdapter | null = null;

function defaultAdapter(): StorageAdapter | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage as StorageAdapter;
    }
  } catch {
    /* 存储不可用（隐私模式/SSR）时回落内存态 */
  }
  return null;
}

function readSettings(): void {
  const adapter = storageAdapter ?? defaultAdapter();
  if (!adapter) return;
  const parsed = parseStoredSettings(adapter.getItem(STORAGE_KEY));
  enabled = parsed.enabled;
  volume = parsed.volume;
}

function persistSettings(): void {
  const adapter = storageAdapter ?? defaultAdapter();
  if (!adapter) return;
  try {
    adapter.setItem(STORAGE_KEY, JSON.stringify({ enabled, volume }));
  } catch {
    /* 写入失败不影响内存态 */
  }
}

/* ------------------------------------------------------------------ */
/* 公开读写 API（契约固定名）                                          */
/* ------------------------------------------------------------------ */

export function getSoundEnabled(): boolean {
  return enabled;
}

export function setSoundEnabled(v: boolean): void {
  enabled = Boolean(v);
  persistSettings();
  syncDebugHook();
}

export function getSoundVolume(): number {
  return volume;
}

export function setSoundVolume(v: number): void {
  volume = clampVolume(v);
  persistSettings();
  syncDebugHook();
}

/* ------------------------------------------------------------------ */
/* 调试钩子 / 播放记录                                                  */
/* ------------------------------------------------------------------ */

export interface RecurSoundDebug {
  enabled: boolean;
  volume: number;
  last: SoundName | null;
  played: SoundName[];
}

let lastPlayed: SoundName | null = null;
const played: SoundName[] = [];

function currentDebug(): RecurSoundDebug {
  return { enabled, volume, last: lastPlayed, played: [...played] };
}

function syncDebugHook(): void {
  const w = globalThis as unknown as { __recurSound?: RecurSoundDebug };
  if (typeof w === 'object' && w !== null) {
    w.__recurSound = currentDebug();
  }
}

function recordPlayed(name: SoundName): void {
  lastPlayed = name;
  played.push(name);
  if (played.length > MAX_PLAYED) played.shift();
  syncDebugHook();
  const w = globalThis as unknown as { dispatchEvent?: (e: Event) => void };
  try {
    w.dispatchEvent?.(new CustomEvent('recur:sound-played', { detail: name }));
  } catch {
    /* 非浏览器环境忽略 */
  }
}

/* ------------------------------------------------------------------ */
/* 播放层：WebAudio 优先，HTMLAudio 池回落                              */
/* ------------------------------------------------------------------ */

let audioCtx: AudioContext | null = null;
const bufferCache = new Map<SoundName, AudioBuffer>();
const activeBySound = new Map<SoundName, number>();
const audioPool = new Map<SoundName, HTMLAudioElement>();
const lastPlayAt = new Map<SoundName, number>();

function assetUrl(name: SoundName): string {
  return `${BASE_URL}sounds/${name}.wav`;
}

function getContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const w = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    audioCtx = new Ctor();
  } catch {
    audioCtx = null;
  }
  return audioCtx;
}

async function ensureBuffer(ctx: AudioContext, name: SoundName): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(name);
  if (cached) return cached;
  try {
    const resp = await fetch(assetUrl(name));
    if (!resp.ok) return null;
    const raw = await resp.arrayBuffer();
    const buf = await ctx.decodeAudioData(raw);
    bufferCache.set(name, buf);
    return buf;
  } catch {
    return null;
  }
}

/** WebAudio 播放；返回 false 表示不可用（调用方回落 HTMLAudio）。限流/解码失败返回 true。 */
function playWithWebAudio(name: SoundName): boolean {
  const ctx = getContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }
  const active = activeBySound.get(name) ?? 0;
  if (active >= MAX_CONCURRENCY) return true;
  void (async () => {
    const buf = await ensureBuffer(ctx, name);
    if (!buf) return;
    const source = ctx.createBufferSource();
    source.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(ctx.destination);
    activeBySound.set(name, active + 1);
    source.onended = () => {
      const n = activeBySound.get(name) ?? 1;
      activeBySound.set(name, Math.max(0, n - 1));
    };
    source.start();
  })();
  return true;
}

function playWithAudioPool(name: SoundName): boolean {
  try {
    let el = audioPool.get(name);
    if (!el) {
      el = new Audio(assetUrl(name));
      el.preload = 'auto';
      el.addEventListener('error', () => undefined);
      audioPool.set(name, el);
    }
    el.volume = volume;
    try {
      el.currentTime = 0;
    } catch {
      /* 部分实现不支持 currentTime 重置 */
    }
    void el.play().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

export function playSound(name: SoundName): void {
  const resolved = resolveSoundName(name);
  if (!resolved) return;
  // 触感与声音同帧触发；触感开关独立于声音开关，声音关闭时触感仍按其自身开关执行
  try {
    triggerHaptic(resolved);
  } catch {
    /* 触感失败不影响声音与功能 */
  }
  if (!enabled) return; // 关闭即 no-op，不创建 AudioContext、不发请求
  recordPlayed(resolved);
  // 冷却限流：连续快速点击不叠成机械重复（调试记录仍照常写入）
  const now = Date.now();
  const cooldown = SOUND_COOLDOWN_MS[resolved] ?? DEFAULT_COOLDOWN_MS;
  const last = lastPlayAt.get(resolved) ?? 0;
  if (now - last < cooldown) return;
  lastPlayAt.set(resolved, now);
  try {
    const wa = playWithWebAudio(resolved);
    if (!wa) playWithAudioPool(resolved);
  } catch {
    /* 失败静默，不影响功能 */
  }
}

/* ------------------------------------------------------------------ */
/* 事件委托 / 观察器（install 时绑定，幂等）                           */
/* ------------------------------------------------------------------ */

let installed = false;
let lastAnswerAt = 0;

function playAnswerSound(name: SoundName): void {
  const now = Date.now();
  if (now - lastAnswerAt < ANSWER_DEDUPE_MS) return;
  lastAnswerAt = now;
  playSound(name);
}

function detectAnswerState(): void {
  if (typeof document === 'undefined') return;
  // 答错时页面同时标出「正确选项 is-correct」和「你的选择 is-wrong」：必须先判 wrong，否则错答会播成 correct 上行音
  if (document.querySelector('.option.is-wrong, .feedback-banner.is-wrong')) {
    playAnswerSound('wrong');
    return;
  }
  if (document.querySelector('.option.is-correct, .feedback-banner.is-correct')) {
    playAnswerSound('correct');
  }
}

function delegateInteraction(target: EventTarget | null): void {
  const elTarget = target as HTMLElement | null;
  if (!elTarget || typeof elTarget.closest !== 'function') return;
  // 祖先带 data-sound="none" 的区域（如「我的」页）整块静默；但内部显式带 data-sound="toggle/segment/tap" 的控件可覆盖
  const explicitHost = elTarget.closest('[data-sound]') as HTMLElement | null;
  if (explicitHost) {
    const ds = explicitHost.getAttribute('data-sound');
    if (ds === 'none' || ds === 'mute' || ds === 'off') return;
  } else if (elTarget.closest('[data-sound="none"]')) return;
  const el =
    elTarget.closest('button, .btn, .option, .rating-btn, .seg-btn, .nav-item, [data-sound]') ?? elTarget;
  const info: ClickTargetInfo = {
    tag: el.tagName ?? '',
    className: typeof el.className === 'string' ? el.className : '',
    text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
    dataSound: typeof el.getAttribute === 'function' ? el.getAttribute('data-sound') : null,
    insideSidenav: el.closest('.sidenav') != null,
  };
  const name = mapClickSound(info);
  if (name) playSound(name);
  // 答对/答错：按下后短窗内复查答案态 class（提交后状态由 React 渲染补齐）
  setTimeout(detectAnswerState, 60);
}

// pointerdown 主路径：手指/鼠标按下即刻发声（与视觉同帧，不等 click 抬起）
function onPointerDownDelegation(ev: PointerEvent): void {
  if (ev.button !== 0) return; // 仅主按键；右键/中键不触发
  delegateInteraction(ev.target);
}

// 键盘可达性回落：无 pointerdown 的键盘激活（detail===0）走 click，鼠标已由 pointerdown 覆盖
function onClickKeyboardFallback(ev: MouseEvent): void {
  if (ev.detail !== 0) return;
  delegateInteraction(ev.target);
}

function onCustomEvent(ev: Event): void {
  const detail = (ev as CustomEvent<unknown>).detail;
  const name = resolveSoundName(detail);
  if (name) playSound(name);
}

function observeOverlays(): void {
  if (typeof document === 'undefined' || !document.body) return;
  const mo = new MutationObserver((muts) => {
    for (const m of muts) {
      for (const node of Array.from(m.addedNodes)) {
        if (node instanceof HTMLElement) {
          if (node.matches('.sheet, .dialog') || node.querySelector('.sheet, .dialog')) {
            playSound('sheet');
          }
        }
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });
}

function observeAnswerClasses(): void {
  if (typeof document === 'undefined' || !document.body) return;
  let pending = 0;
  const mo = new MutationObserver((muts) => {
    let hit = false;
    for (const m of muts) {
      const el = m.target as HTMLElement;
      if (!(el instanceof HTMLElement) || !el.classList.contains('option')) continue;
      if (el.classList.contains('is-correct') || el.classList.contains('is-wrong')) {
        hit = true;
        break;
      }
    }
    if (!hit) return;
    // 合并一次作答渲染里的多处 class 变更后再判定，避免先看到 is-correct 就误播答对
    if (pending) window.clearTimeout(pending);
    pending = window.setTimeout(() => {
      pending = 0;
      detectAnswerState();
    }, 0);
  });
  mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
}

/** 安装 document 级事件委托与观察器；重复调用安全（幂等）。 */
export function installSoundEffects(): void {
  if (installed) return;
  if (typeof document === 'undefined' || typeof globalThis === 'undefined') return;
  readSettings();
  installed = true;

  document.addEventListener('pointerdown', onPointerDownDelegation, true);
  document.addEventListener('click', onClickKeyboardFallback, true);
  window.addEventListener('recur:sound', onCustomEvent);
  observeOverlays();
  observeAnswerClasses();

  // 自动播放策略：首次手势时唤醒/恢复 AudioContext
  const unlock = () => {
    const ctx = getContext();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => undefined);
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  syncDebugHook();
}

/* ------------------------------------------------------------------ */
/* 测试/验收内部钩子                                                   */
/* ------------------------------------------------------------------ */

export function __resetSoundState(): void {
  enabled = DEFAULT_ENABLED;
  volume = DEFAULT_VOLUME;
  storageAdapter = null;
  lastPlayed = null;
  played.length = 0;
  audioCtx = null;
  bufferCache.clear();
  activeBySound.clear();
  audioPool.clear();
  lastPlayAt.clear();
  installed = false;
  lastAnswerAt = 0;
}

export function __setSoundStorageAdapter(adapter: StorageAdapter | null): void {
  storageAdapter = adapter;
}

export function __hydrateSoundSettings(): void {
  readSettings();
  syncDebugHook();
}

export function __getSoundDebugState(): RecurSoundDebug {
  return currentDebug();
}
