/**
 * RECUR · History API 集中同步
 * - 普通路由条目：{ route }
 * - 弹层条目：{ overlay: true, key }
 * 路由切换统一在 App.tsx 订阅 store.route 后推栈；弹层在 useOverlay 内推栈/退栈。
 * 避免同一 route 重复 push；根页不写入空历史。
 */

export interface RouteEntry {
  route: string;
  __root?: boolean;
}

export interface OverlayEntry {
  overlay: true;
  key: string;
}

export function currentState(): unknown {
  return window.history.state;
}

export function isOverlayState(st: unknown): st is OverlayEntry {
  return !!st && typeof st === 'object' && (st as OverlayEntry).overlay === true;
}

/** 初始根条目：replace，不新增历史 */
export function replaceRoot(route: string): void {
  window.history.replaceState({ route, __root: true } satisfies RouteEntry, '');
}

/** 路由变化后 push（同一 route 不重复推） */
export function pushRoute(route: string): void {
  const st = currentState() as Partial<RouteEntry> | null;
  if (st && st.route === route) return;
  window.history.pushState({ route } satisfies RouteEntry, '');
}

/** 弹层打开时压一条 overlay 历史（安卓返回键可关闭弹层而不是退页） */
export function pushOverlay(key: string): void {
  window.history.pushState({ overlay: true, key } satisfies OverlayEntry, '');
}

/** 内部触发关闭：若栈顶是本弹层条目则退栈（popstate 回调里再真正关闭），否则直接关闭 */
export function popOverlay(): void {
  const st = currentState();
  if (isOverlayState(st)) {
    window.history.back();
  }
}
