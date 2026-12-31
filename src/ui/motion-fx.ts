/**
 * RECUR · 本地粒子 / 光效引擎（Round 9）
 * - Canvas 2D 自写，零第三方依赖；单例 + 对象池；粒子总数上限 120；DPR 上限 2
 * - rAF 按需运行：有存活粒子 / 环境光点时才启动；页面隐藏暂停；对象池复用
 * - 降级双路：prefers-reduced-motion: reduce 或 data-reduce-motion='true' → 引擎不启动 rAF、不生成粒子；
 *   data-reduce-transparency='true' 或 prefers-reduced-transparency: reduce → 降低透明度与数量
 * - 性能自保：滚动 60 帧均帧耗时 >22ms → 预算减半并 console.info('[RECUR] fx perf degrade …')
 * - 对外 API：window.__recurFX.burst / ripple / transitionDust / setAmbient；
 *   同时监听自定义事件 `recur:fx`（detail: { type, kind, x, y, opts }）
 *
 * 坐标约定：canvas 为 fixed 全屏层，事件坐标直接用 clientX / clientY（无偏移）。
 */

export type FxBurstKind = 'correct' | 'submit' | 'mistake' | 'celebrate' | 'spark';
export type FxTransitionDir = 'fwd' | 'back' | string;

export interface FxOptions {
  count?: number;
  /** 扩散角度幅度（弧度） */
  spread?: number;
  /** 初速度倍率 */
  speed?: number;
  /** 重力加速度 px/s² */
  gravity?: number;
  /** 寿命 ms */
  life?: number;
  /** 基础尺寸 px */
  size?: number;
  /** 显式颜色（覆盖按 kind 的调色板） */
  color?: string;
}

interface Particle {
  alive: boolean;
  type: 'dot' | 'ring';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  alpha: number;
  drag: number;
  gravity: number;
  r: number;
  vr: number;
}

const MAX_PARTICLES = 120;
const MAX_DPR = 2;
const DEGRADE_FRAMES = 60;
const DEGRADE_MS = 22;
const RECOVER_MS = 16;

const POINTER_SELECTOR =
  'a, button, .card, .btn, .btn-primary, .nav-item, .tab-item, .filter-chip, .chip, .chip-click, ' +
  '.book-row, .voice-row, .voice-writing-item, .option, .capture-option, .menu-item, .voice-btn, ' +
  '.voice-btn-primary, .mastery-row, .rating-btn, .task-row, .today-row, .choice-card';

function readSignal(): { reduced: boolean; reducedTransparency: boolean; dark: boolean } {
  let reduced = false;
  let reducedTransparency = false;
  let dark = false;
  if (typeof window === 'undefined') return { reduced, reducedTransparency, dark };
  try {
    reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    reducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  } catch {
    /* 老 WebView 无 matchMedia 媒体查询支持 */
  }
  const root = document.documentElement;
  if (root.dataset.reduceMotion === 'true') reduced = true;
  if (root.dataset.reduceTransparency === 'true') reducedTransparency = true;
  dark = root.dataset.theme === 'dark';
  return { reduced, reducedTransparency, dark };
}

/** 按 kind + 主题取色（低透明度由绘制阶段统一乘 alpha） */
function palette(kind: FxBurstKind, dark: boolean): string[] {
  switch (kind) {
    case 'correct':
      return dark ? ['#55d68a', '#eafff2', '#a7e8c6'] : ['#1f7a46', '#ffffff', '#55d68a'];
    case 'mistake':
      return dark ? ['#ff857b', '#e8e8ea'] : ['#c7362f', '#ffffff'];
    case 'submit':
    case 'celebrate':
      return dark ? ['#2997ff', '#ffffff', '#7db9ff'] : ['#0066cc', '#ffffff', '#64a8e8'];
    case 'spark':
    default:
      return dark ? ['#7db9ff', '#e8e8ea'] : ['#0066cc', '#ffffff'];
  }
}

interface FxEngine {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  particles: Particle[];
  pool: Particle[];
  raf: number | null;
  running: boolean;
  visible: boolean;
  reduced: boolean;
  reducedTransparency: boolean;
  dark: boolean;
  budget: number;
  degraded: boolean;
  frameTimes: number[];
  lastTs: number;
  ambientOn: boolean;
  ambientCap: number;
  ambientClock: number;
  w: number;
  h: number;
  dpr: number;
  listeners: Array<ListenerEntry>;
  onAttrChange: () => void;
}

type ListenerEntry =
  | { kind: 'event'; type: string; fn: EventListener; target: EventTarget }
  | { kind: 'mutation'; observer: MutationObserver };

const engine: FxEngine = {
  canvas: null,
  ctx: null,
  particles: [],
  pool: [],
  raf: null,
  running: false,
  visible: true,
  reduced: false,
  reducedTransparency: false,
  dark: false,
  budget: MAX_PARTICLES,
  degraded: false,
  frameTimes: [],
  lastTs: 0,
  ambientOn: false,
  ambientCap: 12,
  ambientClock: 0,
  w: 0,
  h: 0,
  dpr: 1,
  listeners: [],
  onAttrChange: () => undefined,
};

function acquire(): Particle {
  const p = engine.pool.pop();
  if (p) return p;
  return {
    alive: false, type: 'dot', x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1,
    size: 1, color: '#ffffff', alpha: 1, drag: 0.92, gravity: 0, r: 0, vr: 0,
  };
}

function release(p: Particle): void {
  p.alive = false;
  engine.pool.push(p);
}

function spawn(p: Particle): void {
  if (engine.particles.length >= engine.budget) return;
  p.alive = true;
  engine.particles.push(p);
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function spawnDot(x: number, y: number, opts: FxOptions, color: string, dirX = 0): void {
  const p = acquire();
  p.type = 'dot';
  p.x = x;
  p.y = y;
  const speed = (opts.speed ?? 1) * rand(60, 170);
  const spread = opts.spread ?? Math.PI * 2;
  const angle = dirX !== 0 ? dirX > 0 ? rand(-0.35, 0.35) + Math.PI / 2 : Math.PI + rand(-0.35, 0.35) : rand(0, spread);
  p.vx = Math.cos(angle) * speed + dirX * rand(30, 90);
  p.vy = Math.sin(angle) * speed - rand(10, 60);
  p.maxLife = (opts.life ?? 700) * rand(0.7, 1.15);
  p.life = p.maxLife;
  p.size = (opts.size ?? 2.4) * rand(0.7, 1.3);
  p.color = color;
  p.alpha = 1;
  p.drag = 0.9;
  p.gravity = opts.gravity ?? 260;
  p.r = 0;
  p.vr = 0;
  spawn(p);
}

function spawnRing(x: number, y: number, color: string): void {
  const p = acquire();
  p.type = 'ring';
  p.x = x;
  p.y = y;
  p.vx = 0;
  p.vy = 0;
  p.maxLife = 420;
  p.life = p.maxLife;
  p.size = 1.6;
  p.color = color;
  p.alpha = 0.5;
  p.drag = 1;
  p.gravity = 0;
  p.r = 10;
  p.vr = 90;
  spawn(p);
}

/**
 * 画布按 CSS 尺寸 × DPR 设置位图（bug ② 渲染精度）：
 * - DPR 取 devicePixelRatio，上限 MAX_DPR；横竖屏 / 缩放变化时复测
 * - 位图尺寸与 CSS 尺寸严格对齐，避免 CSS 把位图二次拉伸导致粒子发虚
 * - 上下文开启平滑插值 + 圆角线帽/连接，抗锯齿一致
 */
function applyContext(): void {
  const ctx = engine.ctx;
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

function resize(): void {
  const canvas = engine.canvas;
  if (!canvas || typeof window === 'undefined') return;
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  if (engine.w === w && engine.h === h && engine.dpr === dpr && canvas.width > 1 && canvas.height > 1) return;
  engine.dpr = dpr;
  engine.w = w;
  engine.h = h;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = engine.ctx;
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    applyContext();
  }
}

function readSignals(): void {
  const s = readSignal();
  engine.reduced = s.reduced;
  engine.reducedTransparency = s.reducedTransparency;
  engine.dark = s.dark;
  if (engine.reduced) {
    // 减少动效：不跑粒子、清空现有粒子
    engine.particles.forEach(release);
    engine.particles.length = 0;
  }
}

function loop(ts: number): void {
  engine.raf = null;
  if (!engine.visible || engine.reduced) {
    engine.running = false;
    return;
  }
  if (!engine.lastTs) engine.lastTs = ts;
  let dt = (ts - engine.lastTs) / 1000;
  engine.lastTs = ts;
  if (dt > 0.05) dt = 0.05; // 后台切回时防止大步长穿透
  const frameStart = performance.now();

  step(dt);
  draw();

  const frameMs = performance.now() - frameStart;
  recordFrame(frameMs);

  const hasParticles = engine.particles.length > 0;
  if (hasParticles || engine.ambientOn) {
    engine.raf = requestAnimationFrame(loop);
  } else {
    engine.running = false;
    engine.lastTs = 0;
  }
}

function step(dt: number): void {
  // 环境光点：低密度缓慢上浮
  if (engine.ambientOn && !engine.reduced) {
    engine.ambientClock -= dt;
    const ambientAlive = engine.particles.filter((p) => p.type === 'dot' && p.alpha <= 0.26).length;
    if (engine.ambientClock <= 0 && ambientAlive < engine.ambientCap) {
      engine.ambientClock = rand(0.7, 1.4);
      const color = engine.dark ? 'rgba(125,185,255,0.5)' : 'rgba(0,102,204,0.4)';
      const p = acquire();
      p.type = 'dot';
      p.x = rand(engine.w * 0.06, engine.w * 0.94);
      p.y = rand(engine.h * 0.55, engine.h * 0.98);
      p.vx = rand(-6, 6);
      p.vy = rand(-22, -10);
      p.maxLife = rand(3200, 4600);
      p.life = p.maxLife;
      p.size = rand(1.4, 2.4);
      p.color = color;
      p.alpha = 0.18;
      p.drag = 1;
      p.gravity = 0;
      p.r = 0;
      p.vr = 0;
      spawn(p);
    }
  }

  for (let i = engine.particles.length - 1; i >= 0; i--) {
    const p = engine.particles[i];
    p.life -= dt * 1000;
    if (p.life <= 0) {
      release(p);
      engine.particles.splice(i, 1);
      continue;
    }
    if (p.type === 'dot') {
      p.vy += p.gravity * dt;
      p.vx *= p.drag;
      p.vy *= p.drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    } else {
      p.r += p.vr * dt;
    }
  }
}

function draw(): void {
  const ctx = engine.ctx;
  if (!ctx) return;
  ctx.clearRect(0, 0, engine.w, engine.h);
  const alphaScale = engine.reducedTransparency ? 0.5 : 1;
  for (const p of engine.particles) {
    const t = p.life / p.maxLife;
    if (p.type === 'ring') {
      ctx.globalAlpha = Math.max(0, p.alpha * t) * alphaScale;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.globalAlpha = Math.max(0, p.alpha * t) * alphaScale;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.6 + 0.4 * t), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function recordFrame(ms: number): void {
  engine.frameTimes.push(ms);
  if (engine.frameTimes.length > DEGRADE_FRAMES) engine.frameTimes.shift();
  if (engine.frameTimes.length < DEGRADE_FRAMES) return;
  const avg = engine.frameTimes.reduce((a, b) => a + b, 0) / engine.frameTimes.length;
  if (!engine.degraded && avg > DEGRADE_MS) {
    engine.degraded = true;
    engine.budget = Math.max(30, Math.ceil(engine.budget / 2));
    console.info(`[RECUR] fx perf degrade · avg=${avg.toFixed(1)}ms budget=${engine.budget}`);
  } else if (engine.degraded && avg < RECOVER_MS) {
    engine.degraded = false;
    engine.budget = MAX_PARTICLES;
    console.info(`[RECUR] fx perf recover · avg=${avg.toFixed(1)}ms budget=${engine.budget}`);
  }
}

function ensureLoop(): void {
  if (engine.reduced || !engine.visible) return;
  if (!engine.running) {
    engine.running = true;
    engine.lastTs = 0;
    engine.raf = requestAnimationFrame(loop);
  }
}

function addListener(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions): void {
  target.addEventListener(type, fn, opts);
  engine.listeners.push({ kind: 'event', type, fn, target });
}

function onPointerDown(ev: Event): void {
  if (engine.reduced) return;
  const pe = ev as PointerEvent;
  const el = pe.target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return;
  const hit = el.closest(POINTER_SELECTOR);
  if (!hit) return;
  ripple(pe.clientX, pe.clientY);
}

function onRecurFx(ev: Event): void {
  const detail = (ev as CustomEvent).detail as
    | { type?: string; kind?: FxBurstKind; x?: number; y?: number; dir?: FxTransitionDir; opts?: FxOptions }
    | null;
  if (!detail) return;
  if (detail.type === 'burst' && typeof detail.x === 'number' && typeof detail.y === 'number') {
    burst(detail.kind ?? 'spark', detail.x, detail.y, detail.opts);
  } else if (detail.type === 'ripple' && typeof detail.x === 'number' && typeof detail.y === 'number') {
    ripple(detail.x, detail.y);
  } else if (detail.type === 'transition') {
    transitionDust(detail.dir ?? 'fwd');
  } else if (detail.type === 'ambient') {
    setAmbient(Boolean(detail.opts?.count));
  }
}

export interface RecurFX {
  burst: (kind: FxBurstKind, x: number, y: number, opts?: FxOptions) => void;
  ripple: (x: number, y: number) => void;
  transitionDust: (dir: FxTransitionDir) => void;
  setAmbient: (on: boolean) => void;
  readonly enabled: boolean;
}

function publicAPI(): RecurFX {
  return {
    burst,
    ripple,
    transitionDust,
    setAmbient,
    get enabled() {
      return !engine.reduced;
    },
  };
}

/** 答对 / 提交 / 完成时的星火彩屑 burst */
export function burst(kind: FxBurstKind, x: number, y: number, opts: FxOptions = {}): void {
  if (engine.reduced || typeof window === 'undefined') return;
  const colors = palette(kind, engine.dark);
  const count = opts.count ?? (kind === 'celebrate' ? 22 : kind === 'correct' ? 14 : 16);
  for (let i = 0; i < count; i++) {
    const color = opts.color ?? colors[i % colors.length];
    spawnDot(x, y, opts, color);
  }
  ensureLoop();
}

/** 点击 / 按压轻量涟漪光环 + 少量颗粒 */
export function ripple(x: number, y: number): void {
  if (engine.reduced || typeof window === 'undefined') return;
  const color = engine.dark ? 'rgba(125,185,255,0.8)' : 'rgba(0,102,204,0.55)';
  spawnRing(x, y, color);
  for (let i = 0; i < 6; i++) {
    spawnDot(x, y, { speed: 0.7, life: 380, size: 1.6 }, engine.dark ? '#7db9ff' : '#0066cc');
  }
  ensureLoop();
}

/** 页面转场：一束微尘沿方向轻移 */
export function transitionDust(dir: FxTransitionDir): void {
  if (engine.reduced || typeof window === 'undefined') return;
  const dirX = dir === 'back' ? -1 : 1;
  const count = 10;
  for (let i = 0; i < count; i++) {
    spawnDot(
      rand(engine.w * 0.2, engine.w * 0.8),
      rand(engine.h * 0.25, engine.h * 0.75),
      { speed: 0.45, life: 600, size: 1.5, gravity: 0 },
      engine.dark ? 'rgba(255,255,255,0.7)' : 'rgba(0,102,204,0.55)',
      dirX,
    );
  }
  ensureLoop();
}

/** 环境漂浮光点开关（空状态 / 后台低能耗） */
export function setAmbient(on: boolean): void {
  engine.ambientOn = on && !engine.reduced;
  if (engine.ambientOn) ensureLoop();
  else if (engine.particles.length === 0) {
    engine.running = false;
    if (engine.raf) cancelAnimationFrame(engine.raf);
    engine.raf = null;
  }
}

/** 把单例挂到 window，供主控 / 页面模块在答对、提交、完成时直接调用 */
function expose(): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __recurFX?: RecurFX };
  w.__recurFX = publicAPI();
}

/** 引擎挂载到 React 传入的 canvas；幂等，StrictMode 双挂载安全 */
export function attachFx(canvas: HTMLCanvasElement): void {
  if (typeof window === 'undefined') return;
  engine.canvas = canvas;
  engine.ctx = canvas.getContext('2d');
  readSignals();
  resize();

  const onResize = () => resize();
  addListener(window, 'resize', onResize);
  addListener(window, 'orientationchange', onResize);
  // 缩放 / 系统 DPR 变化（部分 WebView 不会触发 resize）：按当前 dpr 复测位图尺寸
  try {
    const dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    addListener(dprMq, 'change', onResize);
  } catch {
    /* 老 WebView 无 matchMedia 媒体查询支持，忽略 */
  }
  addListener(window, 'pointerdown', onPointerDown, { passive: true });
  addListener(window, 'recur:fx', onRecurFx);

  const onVisible = () => {
    engine.visible = document.visibilityState !== 'hidden';
    if (engine.visible) ensureLoop();
    else if (engine.raf) {
      cancelAnimationFrame(engine.raf);
      engine.raf = null;
      engine.running = false;
    }
  };
  addListener(document, 'visibilitychange', onVisible);

  engine.onAttrChange = () => readSignals();
  const observer = new MutationObserver(engine.onAttrChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduce-motion', 'data-reduce-transparency', 'data-theme'] });
  engine.listeners.push({ kind: 'mutation', observer });

  expose();
  ensureLoop();
}

/** 卸载：解绑全部监听、停 rAF、清粒子；单例状态随下次 attach 重建 */
export function detachFx(): void {
  if (engine.raf) cancelAnimationFrame(engine.raf);
  engine.raf = null;
  engine.running = false;
  engine.particles.forEach(release);
  engine.particles.length = 0;
  for (const entry of engine.listeners) {
    if (entry.kind === 'mutation') {
      entry.observer.disconnect();
    } else {
      entry.target.removeEventListener(entry.type, entry.fn);
    }
  }
  engine.listeners.length = 0;
  engine.canvas = null;
  engine.ctx = null;
  if (typeof window !== 'undefined') {
    const w = window as unknown as { __recurFX?: RecurFX };
    delete w.__recurFX;
  }
}
