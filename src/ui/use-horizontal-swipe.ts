/**
 * RECUR · 通用横向滑动识别器（bug ④）
 *
 * 判据对齐 apple-design SKILL.md（WWDC 2018 Designing Fluid Interfaces）：
 * - 整卡根元素绑定，不设边缘 zone：主内容区与两侧边缘都能起滑
 * - pointerdown 即捕获指针（setPointerCapture），1:1 跟手；记录最近若干点位置 + 时间戳算释放速度
 * - 滞后阈值 ~10px：超过阈值才判定方向；横向 / 纵向并行识别，纵向交给浏览器滚动
 * - 可中断：指针抬起 / 取消即结算；释放速度随回调带出（落点投影由调用方的弹簧/翻页决定）
 * - click / swipe 解耦：一旦位移越过阈值，后续合成 click 被拦截，避免「滑动变成误触点击」
 *
 * 用法：
 *   const ref = useRef<HTMLElement>(null);
 *   useHorizontalSwipe(ref, { onSwipeLeft: () => ..., onSwipeRight: () => ..., enabled: true });
 *   <article ref={ref} className="card">…</article>
 */
import { useEffect, type RefObject } from 'react';

export interface HorizontalSwipeOptions {
  /** 左滑（手势向右 → 向左）回调；dx < 0 触发 */
  onSwipeLeft?: (velocity: number) => void;
  /** 右滑（dx > 0）回调 */
  onSwipeRight?: (velocity: number) => void;
  /** 横向判定阈值 px（默认 10） */
  thresholdPx?: number;
  /** 是否启用（默认 true） */
  enabled?: boolean;
}

interface TrackState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastT: number;
  locked: 'none' | 'horizontal' | 'vertical';
  swiped: boolean;
  history: Array<{ x: number; t: number }>;
}

const DEFAULT_THRESHOLD = 10;

export function useHorizontalSwipe(
  ref: RefObject<HTMLElement | null>,
  { onSwipeLeft, onSwipeRight, thresholdPx = DEFAULT_THRESHOLD, enabled = true }: HorizontalSwipeOptions,
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;

    const track: TrackState = {
      pointerId: -1,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastT: 0,
      locked: 'none',
      swiped: false,
      history: [],
    };
    let suppressClick = false;

    const onDown = (e: PointerEvent) => {
      if (track.pointerId !== -1) return; // 同一时刻只跟一条手势
      if (!e.isPrimary) return;
      track.pointerId = e.pointerId;
      track.startX = e.clientX;
      track.startY = e.clientY;
      track.lastX = e.clientX;
      track.lastT = performance.now();
      track.locked = 'none';
      track.swiped = false;
      track.history = [{ x: e.clientX, t: track.lastT }];
      suppressClick = false;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* 合成事件无活跃指针，忽略 */
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== track.pointerId) return;
      const dx = e.clientX - track.startX;
      const dy = e.clientY - track.startY;
      if (track.locked === 'none') {
        if (Math.abs(dx) >= thresholdPx && Math.abs(dx) > Math.abs(dy) * 1.2) {
          track.locked = 'horizontal';
        } else if (Math.abs(dy) >= thresholdPx && Math.abs(dy) > Math.abs(dx) * 1.2) {
          track.locked = 'vertical'; // 纵向：交还浏览器滚动，不再拦截
          return;
        } else {
          return;
        }
      }
      if (track.locked !== 'horizontal') return;
      track.lastX = e.clientX;
      const now = performance.now();
      track.history.push({ x: e.clientX, t: now });
      if (track.history.length > 6) track.history.shift();
      if (Math.abs(dx) >= thresholdPx) track.swiped = true;
    };

    const finish = (e: PointerEvent) => {
      if (e.pointerId !== track.pointerId) return;
      const dx = track.lastX - track.startX;
      // 释放速度 px/s：取最近一段历史（避免单点抖动放大）
      let velocity = 0;
      const h = track.history;
      if (h.length >= 2) {
        const a = h[0];
        const b = h[h.length - 1];
        const dt = Math.max(1, b.t - a.t);
        velocity = ((b.x - a.x) / dt) * 1000;
      }
      if (track.locked === 'horizontal' && track.swiped) {
        if (dx < 0) onSwipeLeft?.(velocity);
        else if (dx > 0) onSwipeRight?.(velocity);
        suppressClick = true; // 滑动过的手势不落到点击
      }
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      track.pointerId = -1;
    };

    const onClick = (e: MouseEvent) => {
      if (!suppressClick) return;
      e.stopPropagation();
      e.preventDefault();
      suppressClick = false;
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
    // 捕获阶段拦截被滑动取消的合成 click，避免误触内部按钮
    el.addEventListener('click', onClick, true);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', finish);
      el.removeEventListener('pointercancel', finish);
      el.removeEventListener('click', onClick, true);
    };
  }, [ref, enabled, thresholdPx, onSwipeLeft, onSwipeRight]);
}
