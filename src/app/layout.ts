import { useEffect, useState } from 'react';

export type LayoutMode = 'win' | 'tablet-h' | 'tablet-v' | 'phone' | 'compact';

/** 断点按窗口宽/高判定（契约 routes.md §3 / DESIGN.md），不按机型 */
export function computeLayout(w: number, h: number): LayoutMode {
  if (h <= 480) return 'compact';
  if (w >= 1360) return 'win';
  if (w >= 1024) return 'tablet-h';
  if (w >= 600) return 'tablet-v';
  return 'phone';
}

export function useViewport(): { w: number; h: number } {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);
  return size;
}