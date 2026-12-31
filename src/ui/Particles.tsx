/**
 * RECUR · 粒子 / 光效 Canvas 层（Round 9）
 * - 单例固定全屏层：pointer-events:none，位于内容之上、弹层之下（z-index 24）
 * - 引擎实现在 motion-fx.ts（对象池 / 120 上限 / rAF 按需 / 自适应降级）
 * - 自身不承载任何可读文本；纯装饰层
 */
import { useEffect, useRef } from 'react';
import { attachFx, detachFx } from './motion-fx';

export function Particles() {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    attachFx(canvas);
    canvas.classList.add('is-on');
    return () => {
      detachFx();
    };
  }, []);

  return <canvas ref={ref} className="recur-fx-canvas" aria-hidden="true" role="presentation" />;
}
