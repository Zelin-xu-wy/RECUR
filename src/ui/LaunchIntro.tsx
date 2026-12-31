/**
 * RECUR · 冷启动品牌入场（Round 9）
 * - SVG 路径描边 + 光带扫过 + 轻微弹性缩放；常规总时长 ≤900ms
 * - pointer-events:none、无可聚焦元素、不拦截键盘；DOM 中不含可读文本（无 <text>），纯装饰层
 * - sessionStorage 标记：同一次会话（切路由 / 热重载）只播一次
 * - reduce-motion：≤120ms 淡出后直接移除，不做描边 / 弹性
 */
import { useEffect, useState } from 'react';

const FLAG = 'recur.launchIntroV1';

function reducedNow(): boolean {
  if (typeof window === 'undefined') return false;
  let mq = false;
  try {
    mq = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    mq = false;
  }
  return mq || document.documentElement.dataset.reduceMotion === 'true';
}

export function LaunchIntro() {
  const [show, setShow] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return !sessionStorage.getItem(FLAG);
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (!show) return;
    const reduced = reducedNow();
    const dur = reduced ? 120 : 900;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        sessionStorage.setItem(FLAG, '1');
      } catch {
        /* 隐私模式下 sessionStorage 不可写：不阻塞首屏 */
      }
      setShow(false);
    }, dur);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [show]);

  if (!show) return null;

  return (
    <div className="recur-launch" aria-hidden="true" role="presentation">
      <div className="recur-launch-wrap">
        <svg className="recur-launch-svg" viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
          <rect className="recur-launch-mark" x="26" y="26" width="68" height="68" rx="20" />
          <path className="recur-launch-check" d="M44 62 L55 73 L78 48" />
          <circle className="recur-launch-dot" cx="86" cy="34" r="4" />
        </svg>
        <span className="recur-launch-sweep" />
      </div>
    </div>
  );
}
