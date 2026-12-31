/**
 * RECUR · Round 10 动效继续丰富（MotionR10）
 * - 答对 / 提交 / 答错庆祝 burst 包装：落点自动取元素视口中心，缺省回落视口中上；
 *   优先调用 r9 引擎 window.__recurFX.burst，引擎未就绪时派发 `recur:fx` 事件兜底
 * - 路由转场 choreography：非首屏路由变化时注入一次性 veil（方向感知 fwd/back），
 *   并在页面节点上写 data-r10-route / data-r10 钩子供 CSS 与真机探针读取
 * - FPS 守护：连续帧耗时 >24ms 触发降档（.app 写 data-r10-degraded='true'），
 *   关闭非必要循环动画；持续 60 帧均帧 <16ms 自动恢复
 * - 兼容 r9 API：不改动 motion-fx / Particles / AmbientFX / LaunchIntro 的既有接口
 * - 降级：系统 prefers-reduced-motion 或 [data-reduce-motion='true'] 时不注入 veil、
 *   不启动 FPS 守护、不喷粒子；StrictMode 双挂载幂等，卸载全量清理
 */

import { useEffect, useRef } from 'react';
import { useReducedMotion } from './motion';
import type { FxOptions, FxBurstKind } from './motion-fx';

export type R10CelebrateKind = FxBurstKind;

export interface RecurR10 {
  celebrate: (kind: R10CelebrateKind, target?: Element | { x: number; y: number }) => void;
  readonly degraded: boolean;
  readonly reduced: boolean;
}

/* FPS 守护阈值（ms）：慢帧连续 N 次降档；好帧连续 M 次且均帧低于恢复线才回升 */
const SLOW_MS = 24;
const SLOW_STREAK = 12;
const RECOVER_MS = 16;
const RECOVER_STREAK = 60;
const WINDOW = 90;
const VEIL_MS = 340;

interface R10Window extends Window {
  __recurFX?: {
    burst: (kind: FxBurstKind, x: number, y: number, opts?: FxOptions) => void;
  };
  __recurR10?: RecurR10;
}

function resolvePoint(target?: Element | { x: number; y: number }): { x: number; y: number } {
  if (target && typeof (target as Element).getBoundingClientRect === 'function') {
    const rect = (target as Element).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }
  if (target && typeof (target as { x: number }).x === 'number' && typeof (target as { y: number }).y === 'number') {
    return { x: (target as { x: number; y: number }).x, y: (target as { x: number; y: number }).y };
  }
  return { x: window.innerWidth / 2, y: Math.round(window.innerHeight * 0.4) };
}

/** 庆祝 burst 包装：优先走 r9 引擎；引擎缺失时派发自定义事件兜底 */
function celebrate(kind: R10CelebrateKind, target?: Element | { x: number; y: number }): void {
  if (typeof window === 'undefined') return;
  const w = window as R10Window;
  const reduced =
    w.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.reduceMotion === 'true';
  if (reduced) return;
  const { x, y } = resolvePoint(target);
  const opts: FxOptions = kind === 'correct' ? { count: 16 } : kind === 'mistake' ? { count: 8 } : { count: 18 };
  if (w.__recurFX) {
    w.__recurFX.burst(kind, x, y, opts);
    return;
  }
  window.dispatchEvent(
    new CustomEvent('recur:fx', { detail: { type: 'burst', kind, x, y, opts } }),
  );
}

/** 在关键节点补 data-r10 钩子（只读标注，不改变既有 class 语义与文案） */
function markHooks(): void {
  const scope = document.querySelector('.page-enter') ?? document.body;
  const marks: Array<[string, string]> = [
    ['.practice-timer', 'timer'],
    ['.bar-fill', 'progress'],
    ['.feedback-banner', 'feedback'],
    ['.nav-item.is-active, .tab-item.is-active', 'active-nav'],
  ];
  for (const [sel, tag] of marks) {
    const el = scope.querySelector<HTMLElement>(sel);
    if (el) el.dataset.r10 = tag;
  }
}

export function MotionR10({ route, dir }: { route: string; dir: string }): null {
  const reduced = useReducedMotion();
  const degradedRef = useRef(false);
  const veilRef = useRef<HTMLDivElement | null>(null);
  const firstRoute = useRef(true);

  /* ---- FPS 守护：rAF 采样帧耗时，降档 / 恢复写 .app 数据属性 ---- */
  useEffect(() => {
    if (reduced || typeof window === 'undefined') return;
    let raf = 0;
    let last = 0;
    let slowStreak = 0;
    let goodStreak = 0;
    const samples: number[] = [];
    let visible = document.visibilityState !== 'hidden';

    const root = () => document.querySelector<HTMLElement>('.app');
    const applyDegrade = (on: boolean) => {
      degradedRef.current = on;
      const app = root();
      if (app) app.dataset.r10Degraded = String(on);
      if (on) {
        console.info('[RECUR] r10 fx degrade · consecutive slow frames >24ms');
      } else {
        console.info('[RECUR] r10 fx recover · avg frame <16ms');
      }
    };

    const tick = (ts: number) => {
      raf = 0;
      if (!visible || reduced) return;
      if (!last) last = ts;
      const frameMs = ts - last;
      last = ts;
      if (frameMs > SLOW_MS) {
        slowStreak += 1;
        goodStreak = 0;
      } else {
        goodStreak += 1;
        slowStreak = 0;
      }
      samples.push(frameMs);
      if (samples.length > WINDOW) samples.shift();
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      if (!degradedRef.current && slowStreak >= SLOW_STREAK) {
        applyDegrade(true);
      } else if (degradedRef.current && goodStreak >= RECOVER_STREAK && avg < RECOVER_MS) {
        applyDegrade(false);
      }
      raf = requestAnimationFrame(tick);
    };

    const onVisible = () => {
      visible = document.visibilityState !== 'hidden';
      if (visible) {
        last = 0;
        if (!raf) raf = requestAnimationFrame(tick);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    raf = requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reduced]);

  /* ---- 路由转场 choreography veil + data-r10-route 钩子 ---- */
  useEffect(() => {
    if (reduced) return;
    if (firstRoute.current) {
      firstRoute.current = false;
      markHooks();
      return;
    }
    const app = document.querySelector<HTMLElement>('.app');
    const page = document.querySelector<HTMLElement>('.page-enter');
    if (app) app.dataset.r10Route = dir;
    if (page) page.dataset.r10Route = dir;

    // 上一次 veil 若残留先清掉，避免叠影
    if (veilRef.current) {
      veilRef.current.remove();
      veilRef.current = null;
    }
    const veil = document.createElement('div');
    veil.className = 'r10-route-veil';
    veil.dataset.dir = dir;
    veil.setAttribute('aria-hidden', 'true');
    veil.setAttribute('role', 'presentation');
    app?.appendChild(veil);
    veilRef.current = veil;
    const timer = window.setTimeout(() => {
      veil.remove();
      if (veilRef.current === veil) veilRef.current = null;
    }, VEIL_MS);

    markHooks();
    return () => {
      window.clearTimeout(timer);
      veil.remove();
      if (veilRef.current === veil) veilRef.current = null;
    };
  }, [route, dir, reduced]);

  /* ---- reduce-motion 开启时清掉残留的 r10 降级 / 路由属性 ---- */
  useEffect(() => {
    if (!reduced) return;
    const app = document.querySelector<HTMLElement>('.app');
    app?.removeAttribute('data-r10-degraded');
    app?.removeAttribute('data-r10-route');
    document.querySelector<HTMLElement>('.page-enter')?.removeAttribute('data-r10-route');
  }, [reduced]);

  /* ---- 对外 API 挂载 ---- */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as R10Window;
    w.__recurR10 = {
      celebrate,
      get degraded() {
        return degradedRef.current;
      },
      get reduced() {
        return reduced;
      },
    };
    return () => {
      delete w.__recurR10;
    };
  }, [reduced]);

  return null;
}
