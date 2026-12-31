/**
 * RECUR · 动效交互 hooks
 * - useGlassPointer：全局委托 pointermove，把指针位置写成 CSS 变量 --mx/--my，供玻璃高光层跟随
 * - useNavIndicator：测量选中导航项的位置/尺寸，驱动玻璃胶囊指示器滑动
 * - useRouteScroll：按路由缓存并恢复窗口滚动位置
 * - useReducedMotion：汇总系统偏好与手动开关
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { transitionDust } from './motion-fx';

/** 是否应关闭动效（系统 reduced-motion 或 App 内手动开关） */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.dataset.reduceMotion === 'true'),
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () =>
      setReduced(mq.matches || document.documentElement.dataset.reduceMotion === 'true');
    mq.addEventListener('change', onChange);
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduce-motion'] });
    return () => {
      mq.removeEventListener('change', onChange);
      observer.disconnect();
    };
  }, []);
  return reduced;
}

const GLASS_TARGET =
  '[data-glass], .card, .btn, .btn-primary, .nav-item, .tab-item, .filter-chip, .book-row, .voice-row, .capture-option, .voice-btn, .voice-btn-primary, .voice-writing-item, .mastery-row';

/** 全局指针高光委托：节流到 ~60fps，仅在未关闭动效时监听 */
export function useGlassPointer(): void {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    let last = 0;
    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - last < 16) return;
      last = now;
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(GLASS_TARGET);
      if (!target) return;
      const rect = target.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      target.style.setProperty('--mx', `${(((e.clientX - rect.left) / rect.width) * 100).toFixed(2)}%`);
      target.style.setProperty('--my', `${(((e.clientY - rect.top) / rect.height) * 100).toFixed(2)}%`);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [reduced]);
}

export interface IndicatorPos {
  transform: string;
  width: number;
  height: number;
  ready: boolean;
}

/**
 * 导航指示器：监听 activeKey，用 active 按钮的 offset 测量胶囊位置。
 * 容器需 position: relative（见 motion.css .nav / .tabbar）。
 */
export function useNavIndicator(activeKey: string | null) {
  const listRef = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<IndicatorPos>({ transform: 'translate3d(0,0,0)', width: 0, height: 0, ready: false });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !activeKey) return;
    const measure = () => {
      const active = list.querySelector<HTMLElement>(`[data-nav="${activeKey}"]`);
      if (!active) return;
      // 用 getBoundingClientRect 相对定位容器（.nav / .tabbar 的 padding box）算位移：
      // 不再用 offsetLeft/offsetTop（会把容器 padding、静态位置和边框混进来，指示器整体偏移）。
      const lr = list.getBoundingClientRect();
      const ar = active.getBoundingClientRect();
      if (ar.width === 0 || ar.height === 0) return;
      let x = ar.left - lr.left - list.clientLeft + list.scrollLeft;
      let w = ar.width;
      // 亚像素取整会让指示器左/右缘探出容器内边界 0.1–0.5px（换字体后实测侧栏 gapLeft=-0.4px）：
      // 把指示器夹在容器可视宽内（位移 <1px，仍与激活项对齐误差 ≤1px），避免「胶囊出框」。
      const maxW = list.clientWidth;
      if (x < 0) {
        w = Math.max(0, w + x);
        x = 0;
      }
      if (x + w > maxW) w = Math.max(0, maxW - x);
      const y = ar.top - lr.top - list.clientTop + list.scrollTop;
      setPos({
        transform: `translate3d(${Math.round(x * 100) / 100}px, ${Math.round(y * 100) / 100}px, 0)`,
        width: Math.round(w * 100) / 100,
        height: Math.round(ar.height * 100) / 100,
        ready: true,
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    // 同时观察激活项本身：图标/字体加载完后按钮宽高可能二次收敛，仅观察 list 不会触发复测
    const activeEl = list.querySelector<HTMLElement>(`[data-nav="${activeKey}"]`);
    if (activeEl) ro.observe(activeEl);
    // r10：切页后页面高度/滚动条异步落定（题库长列表 + route 背景图解码）会让侧栏宽度二次变化 3–4px，
    // 仅观察 list 在部分 WebView 版本不触发 → 同时观察父级与文档视口，并补 3 个延迟复测点。
    if (list.parentElement) ro.observe(list.parentElement);
    if (typeof document !== 'undefined' && document.documentElement) ro.observe(document.documentElement);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    const timer = window.setTimeout(measure, 120);
    const timerLate = window.setTimeout(measure, 260);
    const timerLate2 = window.setTimeout(measure, 600);
    const timerLate3 = window.setTimeout(measure, 1100);
    const timerLate4 = window.setTimeout(measure, 1800);
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => measure()).catch(() => undefined);
    }
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.clearTimeout(timer);
      window.clearTimeout(timerLate);
      window.clearTimeout(timerLate2);
      window.clearTimeout(timerLate3);
      window.clearTimeout(timerLate4);
    };
  }, [activeKey]);

  return { listRef, pos };
}

/* ------------------------------ 玻璃随动：滚动进度写入 --glass-scroll ------------------------------ */

/**
 * 页面滚动时（真机滚动容器是 document.body）把滚动相位写进 :root 的 --glass-scroll（0..1，160px 一个周期）。
 * liquid-motion.css 用它把玻璃 ::after 的镜面高光随滚动微移 0..3px → 玻璃不是一块死玻璃；
 * 折射本身由 backdrop-filter 实时按 SVG 位移图弯折，滚动时自然随内容变化。
 */
export function useGlassScroll(): void {
  const reduced = useReducedMotion();
  useEffect(() => {
    // M-7：减少动效下不监听滚动、不写高光变量，background-position 回落静态值（§14）
    if (reduced) {
      document.documentElement.style.removeProperty('--glass-scroll');
      document.documentElement.style.removeProperty('--glass-scroll-y');
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const y =
        (document.body && document.body.scrollTop) ||
        window.scrollY ||
        document.documentElement.scrollTop ||
        0;
      const phase = ((((y % 160) + 160) % 160) / 160).toFixed(3);
      document.documentElement.style.setProperty('--glass-scroll', phase);
      document.documentElement.style.setProperty('--glass-scroll-y', `${Math.min(240, Math.round(y))}px`);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      cancelAnimationFrame(raf);
    };
  }, [reduced]);
}

/* ------------------------------ 滚动位置缓存 ------------------------------ */

const routeScrollCache = new Map<string, number>();

/** 离开当前路由前保存滚动位置，回到该路由时恢复 */
export function useRouteScroll(route: string): void {
  useEffect(() => {
    const save = () => {
      routeScrollCache.set(route, window.scrollY);
    };
    return () => save();
  }, [route]);

  useEffect(() => {
    const y = routeScrollCache.get(route) ?? 0;
    let raf = 0;
    const restore = () => {
      raf = requestAnimationFrame(() => window.scrollTo(0, y));
    };
    restore();
    return () => cancelAnimationFrame(raf);
  }, [route]);
}

/* ------------------------------ Round 9：转场微尘 + 滚动进场 ------------------------------ */

/**
 * 路由切换时向粒子引擎发一束方向微尘（首屏挂载不触发）。
 * dir 沿用既有 .page-enter 的 data-dir 语义：'fwd' 向右轻推，'back' 向左。
 */
export function useRouteFx(route: string, dir: string): void {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    transitionDust(dir);
  }, [route, dir]);
}

/**
 * 滚动进场：观察当前页面内的 .fx-reveal 元素，进入视口后加 .is-in。
 * - 只动 opacity / transform，不隐藏初始内容（无 display:none），verify 首屏文本可读
 * - reduce-motion 下不启用；1s 超时兜底强制显示全部
 */
export function useFxReveal(route: string): void {
  const reduced = useReducedMotion();
  useEffect(() => {
    const scope = document.querySelector('.page-enter') ?? document.body;
    const items = Array.from(scope.querySelectorAll<HTMLElement>('.fx-reveal'));
    if (items.length === 0) return;
    if (reduced || typeof IntersectionObserver === 'undefined') {
      items.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    );
    items.forEach((el) => io.observe(el));
    const fallback = window.setTimeout(() => {
      items.forEach((el) => el.classList.add('is-in'));
    }, 1000);
    return () => {
      io.disconnect();
      window.clearTimeout(fallback);
    };
  }, [route, reduced]);
}
