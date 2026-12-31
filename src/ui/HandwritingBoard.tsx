/**
 * 1.2.0-12 手写演算板（平板 / 手写笔优先）— 2.0 返工版
 *
 * 返工要点（用户实拍：联想手写笔写不进去 / 只有横线）：
 * - 落笔准入（v3.0）：默认只认 pointerType==='pen'；touch 只有显式打开「手指书写」才接受（不再按接触面尺寸猜笔），
 *   关闭时 canvas touch-action=pan-y（手指滑 = 滚动页面）；mouse 只有打开「指点设备书写」才接受；
 *   掌托：已有笔画在画时其余指针忽略；最近 2s 有 pen 事件时 touch 一律忽略；拒绝原因写 inkLog（reject-not-pen / reject-finger-off / reject-palm）。
 * - 多指 / 掌托：同一时刻只允许一条笔画；非 primary 指针一律忽略。
 * - 画布内联 touch-action:none，不把竖向手势交还页面滚动；setPointerCapture + window 级 pointerup 兜底。
 * - 压感：pen 用 e.pressure 调线宽；无压感（0）按 0.5。**原生压感桥（2026-12-27 云端批次）**：壳层可经
 *   window.__recurPenPush({raw,max,action}) 注入 MotionEvent 压感（见 ink-native-pressure.ts 协议 v1），
 *   pen 指针事件 150ms 内命中原生样本则优先用原生压力（raw/8191）；inkLog down 记 ps:'native'|'webview'。
 * - 笔迹平滑（U1-07，2026-12-27 云端批次）：中点二次贝塞尔（ink-geom.ts smoothStroke）——
 *   redraw 用 final=true 全量重绘；落笔过程按 final=false 的「前缀稳定」点列增量补画，收笔时 redraw 归一到终态曲线；
 *   压感分段线宽（segWidth）、橡皮 / 撤销 / 重做 / 清空逻辑不变。
 * - 调试：window.__INK_LOG 记录最近 80 条笔事件摘要；板底显示「笔：pen · 压感 0.62 · 接触面 0×0」。
 * - 导出：白底 PNG（裁空白边）；坐标归一化 0..1，DPR / 横竖屏重绘不糊不偏。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, Redo2, RotateCcw, Undo2 } from '../ui/icons';
import { PRESSURE_MAX, SMOOTH_SUBSTEPS, segWidth, smoothStroke, normalizePoint, sameInkPoint, type InkPt } from './ink-geom';
import { installNativePenBridge, nativePen } from './ink-native-pressure';
import { playSound } from './sound';

export type InkTool = 'pen' | 'eraser';

interface Stroke {
  color: string;
  /** 线宽（相对画布宽度 0..1） */
  size: number;
  erase: boolean;
  /** [x, y, pressure] 归一化坐标 0..1 */
  pts: Array<[number, number, number]>;
}

interface InkProbe {
  type: string;
  pt: string;
  pr: number;
  w: number;
  h: number;
  b: number;
  n: number;
}

const COLORS = ['#1c1c1e', '#0b57d0', '#c62828'];
const SIZES: Array<{ key: string; label: string; v: number }> = [
  { key: 'thin', label: '细', v: 0.004 },
  { key: 'mid', label: '中', v: 0.006 },
  { key: 'bold', label: '粗', v: 0.0095 },
];
const EXPORT_MAX_W = 1280;

const INK_LOG_KEY = 'recur-ink-log';
let inkPersistTimer = 0;
let inkPersistPending: Array<Record<string, unknown>> = [];

function flushInkLogPersist(): void {
  inkPersistTimer = 0;
  if (inkPersistPending.length === 0) return;
  try {
    const arr = JSON.parse(localStorage.getItem(INK_LOG_KEY) || '[]') as unknown[];
    for (const e of inkPersistPending) arr.push(e);
    inkPersistPending = [];
    if (arr.length > 60) arr.splice(0, arr.length - 60);
    localStorage.setItem(INK_LOG_KEY, JSON.stringify(arr));
  } catch {
    inkPersistPending = [];
    /* 忽略 */
  }
}

function inkLog(entry: Record<string, unknown>): void {
  try {
    const w = window as unknown as { __INK_LOG?: unknown[] };
    if (!w.__INK_LOG) w.__INK_LOG = [];
    w.__INK_LOG.push(entry);
    if (w.__INK_LOG.length > 80) w.__INK_LOG.splice(0, w.__INK_LOG.length - 80);
    // localStorage 写入是同步主线程操作：延后 ~200ms 合并落盘，避免笔抬起瞬间阻塞下一笔落笔
    inkPersistPending.push({ t: Date.now(), ...entry });
    if (!inkPersistTimer) inkPersistTimer = window.setTimeout(flushInkLogPersist, 200);
  } catch {
    /* 忽略 */
  }
}

export function HandwritingBoard({
  value,
  onChange,
  disabled = false,
  height = 300,
  fingerByDefault = false,
}: {
  value: string;
  onChange: (dataUrl: string) => void;
  disabled?: boolean;
  height?: number;
  /** 草稿等无掌托风险场景：默认允许手指直接书写（仍可在「⋯」里关掉） */
  fingerByDefault?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const redoRef = useRef<Stroke[]>([]);
  const drawingRef = useRef<{ id: number; pointerType: string; stroke: Stroke; moves: number; painted: number } | null>(null);
  const rasterRef = useRef<HTMLImageElement | null>(null);
  const selfUrlRef = useRef<string>('');
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  /** 最近一次拿到的外部 value（commit 里判断「此前是否已保存过图」用） */
  const valueRef = useRef(value);
  valueRef.current = value;
  const [strokesTick, setStrokesTick] = useState(0);
  const [tool, setTool] = useState<InkTool>('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [sizeKey, setSizeKey] = useState('mid');
  const [fingerAllowed, setFingerAllowed] = useState(fingerByDefault);
  /** 指点设备书写（鼠标 / 联想蓝牙笔的 Mouse 通道）：安卓 WebView 默认不接受 mouse，必须显式打开 */
  const [pointerAllowed, setPointerAllowed] = useState(false);
  const [probe, setProbe] = useState<InkProbe | null>(null);
  /** 「⋯ 更多」面板展开状态：两个书写开关 + 重做 / 清空收进面板，主行只留高频工具 */
  const [moreOpen, setMoreOpen] = useState(false);
  const lastProbeRef = useRef(0);
  /** 最近一次 pen 事件时间戳（任何 pen pointer 事件都刷新）：掌托窗口判定用 */
  const lastPenAtRef = useRef(0);
  /** 增量描边的 rAF 句柄：一帧只平滑 / 补画一次，避免一个 move 事件队列里重复 paintSegments */
  const paintRafRef = useRef(0);
  /** 收笔后的重绘/PNG 导出合并定时器：抬笔瞬间不再同步 toDataURL 阻塞下一笔落笔 */
  const commitTimerRef = useRef(0);
  /** 本笔期间的画布矩形缓存：pointermove 的 coalesced 点不再逐点触发布局读取 */
  const rectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  /** 实时压感读数 / 笔尖悬停圈：直写 DOM，不走 React setState（书写过程中不触发整板重渲染） */
  const probeElRef = useRef<HTMLSpanElement | null>(null);
  const hoverElRef = useRef<HTMLSpanElement | null>(null);
  const toolRef = useRef({ tool, color, sizeKey, fingerAllowed, pointerAllowed, disabled });
  toolRef.current = { tool, color, sizeKey, fingerAllowed, pointerAllowed, disabled };

  const redraw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const { w, h, dpr } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 已保存的手写图（重进题目 / 刷新后）作为底图
    const base = rasterRef.current;
    if (base && base.complete && base.naturalWidth > 0) {
      const scale = Math.min(w / base.naturalWidth, h / base.naturalHeight);
      const dw = base.naturalWidth * scale;
      const dh = base.naturalHeight * scale;
      ctx.drawImage(base, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 逐段按两端压感取线宽（同一 path 里改 lineWidth 不生效，所以每段单独 stroke）
    // U1-07：先用 smoothStroke 把原始采样点加密成「中点二次贝塞尔」折线，再逐段描边。
    for (const s of strokesRef.current) {
      const base = Math.max(1, s.size * w);
      ctx.strokeStyle = s.erase ? '#ffffff' : s.color;
      ctx.fillStyle = s.erase ? '#ffffff' : s.color;
      if (s.pts.length === 0) continue;
      const pts = smoothStroke(s.pts, true, SMOOTH_SUBSTEPS);
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0] * w, pts[0][1] * h, Math.max(1, segWidth(base, pts[0][2], pts[0][2])) / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      for (let i = 1; i < pts.length; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        ctx.lineWidth = segWidth(base, a[2], b[2]);
        ctx.beginPath();
        ctx.moveTo(a[0] * w, a[1] * h);
        ctx.lineTo(b[0] * w, b[1] * h);
        ctx.stroke();
      }
    }
  }, []);

  /** 单点轨迹：画一个圆点（落笔瞬间）。 */
  const paintDot = useCallback((s: Stroke, pt: InkPt) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const { w, h, dpr } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const base = Math.max(1, s.size * w);
    ctx.fillStyle = s.erase ? '#ffffff' : s.color;
    ctx.beginPath();
    ctx.arc(pt[0] * w, pt[1] * h, Math.max(1, segWidth(base, pt[2], pt[2])) / 2, 0, Math.PI * 2);
    ctx.fill();
  }, []);

  /**
   * 增量描边：把折线点列 pts 里「还没画过的那些段」（下标 from..pts.length-1，段 = pts[i-1]→pts[i]）逐段描边。
   * U1-07：pts 是 smoothStroke(..., final=false) 的中途点列（前缀稳定），所以只补画末尾新增的曲线段即可；
   * 已画的像素不会被改写；收笔时 endStroke 里 redraw() 用 final=true 的终态曲线整幅重绘（把最后半段补到真正的笔尖）。
   */
  const paintSegments = useCallback((s: Stroke, pts: InkPt[], from: number) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const { w, h, dpr } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    if (pts.length < 2) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const base = Math.max(1, s.size * w);
    ctx.strokeStyle = s.erase ? '#ffffff' : s.color;
    ctx.fillStyle = s.erase ? '#ffffff' : s.color;
    const start = Math.max(1, from);
    for (let i = start; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      ctx.lineWidth = segWidth(base, a[2], b[2]);
      ctx.beginPath();
      ctx.moveTo(a[0] * w, a[1] * h);
      ctx.lineTo(b[0] * w, b[1] * h);
      ctx.stroke();
    }
  }, []);

  /** 调度一帧增量描边：同一帧内多个 pointermove 只平滑 / 补画一次（rAF 合批，降卡顿、防重复描边） */
  const schedulePaint = useCallback(() => {
    if (paintRafRef.current) return;
    paintRafRef.current = requestAnimationFrame(() => {
      paintRafRef.current = 0;
      const d = drawingRef.current;
      if (!d) return;
      const interim = smoothStroke(d.stroke.pts, false, SMOOTH_SUBSTEPS);
      paintSegments(d.stroke, interim, d.painted);
      d.painted = interim.length;
      // 实时压感读数直写 DOM（节流 ~70ms），书写过程不触发 React 整板重渲染
      const last = d.stroke.pts[d.stroke.pts.length - 1];
      if (last) {
        const now = Date.now();
        if (now - lastProbeRef.current > 70) {
          lastProbeRef.current = now;
          const pr = Math.round(last[2] * 100) / 100;
          const el = probeElRef.current;
          if (el) {
            el.textContent =
              d.pointerType === 'pen'
                ? `输入：pen · raw ${Math.round(pr * PRESSURE_MAX)}/${PRESSURE_MAX} · ${Math.round(pr * 100)}%`
                : `输入：${d.pointerType || '?'} · 压感 ${pr} · ${d.stroke.pts.length} 点`;
            el.dataset.inkProbeText = `${d.pointerType || '?'}:${pr}:${d.stroke.pts.length}`;
          }
        }
      }
    });
  }, [paintSegments]);

  /** 导出白底 PNG（裁掉空白边，最长边 ≤ EXPORT_MAX_W） */
  const exportPng = useCallback((): string => {
    const cv = canvasRef.current;
    const { w, h, dpr } = sizeRef.current;
    if (!cv || w <= 0 || h <= 0) return '';
    const all = strokesRef.current;
    if (all.length === 0) return '';
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const s of all) {
      if (s.erase) continue;
      for (const [x, y] of s.pts) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX <= minX || maxY <= minY) return '';
    const pad = 14;
    const sx = Math.max(0, minX * w - pad);
    const sy = Math.max(0, minY * h - pad);
    const sw = Math.min(w - sx, (maxX - minX) * w + pad * 2);
    const sh = Math.min(h - sy, (maxY - minY) * h + pad * 2);
    const scale = Math.min(1, EXPORT_MAX_W / sw);
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(sw * scale));
    out.height = Math.max(1, Math.round(sh * scale));
    const octx = out.getContext('2d');
    if (!octx) return '';
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);
    try {
      octx.drawImage(cv, sx * dpr, sy * dpr, sw * dpr, sh * dpr, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    } catch {
      return '';
    }
  }, []);

  const commit = useCallback(() => {
    setStrokesTick((t) => t + 1);
    const url = exportPng();
    if (url) {
      selfUrlRef.current = url;
      onChange(url);
      return;
    }
    // 1.2.0-12 修正：橡皮把笔迹全部擦掉（或只剩橡皮笔画）/ 撤销到最后为空 时 exportPng 返回空串。
    // 旧逻辑不通知上层 → 已保存的旧图残留（界面还显示「手写已保存」，提交仍带旧图）。
    // 这里显式清空（含底图），值与画板保持一致。
    if (selfUrlRef.current || valueRef.current) {
      selfUrlRef.current = '';
      rasterRef.current = null;
      onChange('');
    }
  }, [exportPng, onChange]);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  /* 画布尺寸：CSS 尺寸 × DPR，跟随容器（横竖屏切换）重设并重绘 */
  useEffect(() => {
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    if (!wrap || !cv) return;
    let raf = 0;
    const fit = () => {
      const r = wrap.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      if (w <= 0 || h <= 0) return;
      const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      const cur = sizeRef.current;
      if (cur.w === w && cur.h === h && cur.dpr === dpr) return;
      sizeRef.current = { w, h, dpr };
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      redraw();
    };
    fit();
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fit);
    });
    ro.observe(wrap);
    window.addEventListener('orientationchange', fit);
    // 系统 DPR / 缩放变化（部分 WebView 不触发 resize）：复测位图，避免笔迹按旧 dpr 发虚
    let dprMq: MediaQueryList | null = null;
    try {
      dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprMq.addEventListener('change', fit);
    } catch {
      /* 老 WebView 忽略 */
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('orientationchange', fit);
      if (dprMq) {
        try { dprMq.removeEventListener('change', fit); } catch { /* ignore */ }
      }
    };
  }, [redraw]);

  /* 卸载：取消失效的增量描边 rAF；若最后一笔的 140ms 合并提交还没到点，先同步冲刷进 store，避免切页丢笔迹 */
  useEffect(() => () => {
    if (paintRafRef.current) cancelAnimationFrame(paintRafRef.current);
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = 0;
      try {
        commitRef.current();
      } catch {
        /* 卸载冲刷失败不影响切页 */
      }
    }
    flushInkLogPersist();
  }, []);

  /** 收笔提交：合并短窗口内的连续笔画，抬笔与再落笔之间不再同步执行 exportPng + canvas.toDataURL */
  const scheduleCommit = useCallback(() => {
    if (commitTimerRef.current) window.clearTimeout(commitTimerRef.current);
    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = 0;
      commit();
    }, 140);
  }, [commit]);

  /** 立刻冲刷未提交的导出（点在画板外/提交之前），保证父组件值不滞后 */
  const flushPendingCommit = useCallback(() => {
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = 0;
      commit();
    }
  }, [commit]);

  /* 点在画板外（提交/切换/工具）或失焦前立即冲刷待提交笔迹，避免父级读到旧手写图；capture 阶段先于 click */
  useEffect(() => {
    const onOutsideDown = (e: PointerEvent) => {
      if (!commitTimerRef.current) return;
      const wrap = wrapRef.current;
      if (wrap && e.target instanceof Node && wrap.contains(e.target)) return;
      flushPendingCommit();
    };
    window.addEventListener('pointerdown', onOutsideDown, true);
    window.addEventListener('blur', flushPendingCommit);
    return () => {
      window.removeEventListener('pointerdown', onOutsideDown, true);
      window.removeEventListener('blur', flushPendingCommit);
    };
  }, [flushPendingCommit]);

  /* 外部 value 变化（换了题 / 清空 / 恢复）：同步画布；自己刚导出的 url 不重置笔画 */
  useEffect(() => {
    if (value === selfUrlRef.current) return;
    if (!value) {
      if (strokesRef.current.length === 0 && !rasterRef.current) return;
      strokesRef.current = [];
      redoRef.current = [];
      rasterRef.current = null;
      redraw();
      setStrokesTick((t) => t + 1);
      return;
    }
    if (!value.startsWith('data:image/')) return;
    strokesRef.current = [];
    redoRef.current = [];
    rasterRef.current = null;
    const img = new Image();
    img.onload = () => {
      rasterRef.current = img;
      redraw();
      setStrokesTick((t) => t + 1);
    };
    img.src = value;
  }, [value, redraw]);

  /* 白底初始化（即使还没画，也给一个干净画布） */
  useEffect(() => {
    redraw();
  }, [redraw]);

  const normPoint = useCallback((clientX: number, clientY: number, useCache = false): [number, number] => {
    const cached = useCache ? rectRef.current : null;
    const r = cached ?? canvasRef.current!.getBoundingClientRect();
    return normalizePoint(clientX, clientY, r as DOMRect);
  }, []);

  const endStroke = useCallback(
    (pointerId: number, cancelled: boolean) => {
      const d = drawingRef.current;
      if (!d || d.id !== pointerId) return;
      drawingRef.current = null;
      if (paintRafRef.current) {
        cancelAnimationFrame(paintRafRef.current);
        paintRafRef.current = 0;
      }
      try {
        canvasRef.current?.releasePointerCapture(pointerId);
      } catch {
        /* ignore */
      }
      const prs = d.stroke.pts.map((q) => q[2]);
      const prMin = prs.length ? Math.round(Math.min(...prs) * 1000) / 1000 : 0;
      const prMax = prs.length ? Math.round(Math.max(...prs) * 1000) / 1000 : 0;
      const prAvg = prs.length ? Math.round((prs.reduce((a, b) => a + b, 0) / prs.length) * 1000) / 1000 : 0;
      const step = Math.max(1, Math.floor(prs.length / 10));
      const samples: number[] = [];
      for (let i = 0; i < prs.length; i += step) samples.push(Math.round(prs[i] * 100) / 100);
      inkLog({ k: 'up', pt: d.pointerType, id: pointerId, moves: d.moves, pts: d.stroke.pts.length, cancelled, prMin, prMax, prAvg, rawMin: Math.round(prMin * PRESSURE_MAX), rawMax: Math.round(prMax * PRESSURE_MAX), samples });
      // U1-07：落笔过程中画的是「前缀稳定」的中途曲线，收笔后用终态曲线（末段补到 p[n-1]）整幅重绘；
      // PNG 导出/onChange 合并到 140ms 定时器，抬笔后立刻再落笔不再被同步 canvas.toDataURL 阻塞。
      redraw();
      scheduleCommit();
    },
    [redraw, scheduleCommit],
  );

  /* 原生压感桥（2026-12-27 云端批次）：安装 window.__recurPenPush，壳层可随时注入 MotionEvent 压感样本；
     未注入时 read() 返回 null，全部回退 PointerEvent.pressure，行为与旧版一致。 */
  useEffect(() => {
    const uninstall = installNativePenBridge();
    return uninstall;
  }, []);

  /* 笔活动计时：window 级捕获任何 pen 事件（悬停 move / 落笔 down / 抬起 up）→ 刷 lastPenAtRef（掌托防误触窗口） */
  useEffect(() => {
    const touchPenClock = (e: PointerEvent) => {
      if (e.pointerType === 'pen') lastPenAtRef.current = Date.now();
    };
    const types: Array<keyof WindowEventMap> = ['pointerdown', 'pointermove', 'pointerup', 'pointerover'];
    for (const t of types) window.addEventListener(t, touchPenClock as EventListener, true);
    return () => {
      for (const t of types) window.removeEventListener(t, touchPenClock as EventListener, true);
    };
  }, []);

  /* 兜底：万一 capture 失效、pointerup 落在画布外，window 上也能收到 */
  useEffect(() => {
    const onUp = (e: PointerEvent) => endStroke(e.pointerId, false);
    const onCancel = (e: PointerEvent) => endStroke(e.pointerId, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    return () => {
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
    };
  }, [endStroke]);

  /**
   * 落笔准入（v3.0，「不开手写模式，手也能写」返工）：
   * - 默认唯一写入源 = pointerType==='pen'（真手写笔）。
   * - touch：不再用接触面尺寸猜笔！只有显式打开「手指书写」才接受；关闭时一律拒绝（reject-finger-off），
   *   画布 touch-action=pan-y，手指滑过 = 页面滚动，不画线、不锁死。
   * - mouse：只有显式打开「指点设备书写」才接受（安卓 WebView 的蓝牙笔 Mouse 通道 / 桌面鼠标）。
   * - 掌托：已有笔画在画 → 其余指针 reject-palm；最近 2s 内有 pen 事件（含落笔前后 300ms 窗口）→ touch 一律 reject-palm。
   */
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = toolRef.current;
    if (st.disabled) return;
    const pt = (e.pointerType || 'unknown') as string;
    const w = Number.isFinite(e.width) ? e.width : 0;
    const h = Number.isFinite(e.height) ? e.height : 0;
    const now = Date.now();
    if (pt === 'pen') lastPenAtRef.current = now;
    const reject = (reason: 'reject-not-pen' | 'reject-finger-off' | 'reject-palm', why: string) => {
      inkLog({ k: reason, why, pt, w, h, pr: e.pressure, b: e.button, prim: e.isPrimary });
      setProbe({ type: reason, pt: pt || '?', pr: Math.round((e.pressure || 0) * 100) / 100, w: Math.round(w), h: Math.round(h), b: e.button, n: 0 });
    };
    // 同一时刻只允许一条笔画（掌托 / 第二根手指不落笔）
    if (drawingRef.current) {
      reject('reject-palm', drawingRef.current.pointerType === 'pen' ? 'pen-active' : 'busy');
      return;
    }
    if (pt === 'pen') {
      /* 真手写笔：默认唯一写入源 */
    } else if (pt === 'mouse') {
      // 鼠标 / 蓝牙笔鼠标通道：只有打开「指点设备书写」才接受；只认主键（左键 0 / 笔侧键 5）
      if (!st.pointerAllowed) {
        reject('reject-not-pen', 'mouse-off');
        return;
      }
      if (e.button !== 0 && e.button !== 5) {
        reject('reject-not-pen', `mouse-button-${e.button}`);
        return;
      }
    } else if (pt === 'touch') {
      if (!st.fingerAllowed) {
        // 笔刚落笔 / 悬停前后（最近 2s 有 pen）→ 按掌托误触忽略；否则是普通手指且开关没开
        if (now - lastPenAtRef.current <= 2000) {
          reject('reject-palm', 'pen-recent');
          return;
        }
        reject('reject-finger-off', 'finger-toggle-off');
        return;
      }
    } else {
      reject('reject-not-pen', `type-${pt}`);
      return;
    }
    e.preventDefault();
    const cv = canvasRef.current!;
    // 新一笔落笔：撤销上一笔待提交的重绘/导出，避免在落笔瞬间阻塞主线程
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = 0;
    }
    rectRef.current = cv.getBoundingClientRect();
    try {
      cv.setPointerCapture(e.pointerId);
    } catch {
      /* 合成事件可能没有活跃指针，忽略 */
    }
    // 手写笔/书写落笔：与音效、X 轴线性马达同帧联动（轻 tap 声 + 短促触感；全局 55ms 冷却防连笔堆积）
    playSound('tap');
    const [x, y] = normPoint(e.clientX, e.clientY, true);
    // 原生压感桥优先（只对 pen；样本须 ≤150ms 内），拿不到回退 PointerEvent.pressure
    const nativeP = pt === 'pen' ? nativePen.read(now) : null;
    const p = nativeP != null ? nativeP : pt === 'pen' ? e.pressure || 0.5 : e.pressure && e.pressure > 0 ? e.pressure : 0.5;
    const sizeV = SIZES.find((s) => s.key === st.sizeKey)?.v ?? SIZES[1].v;
    const stroke: Stroke = { color: st.color, size: st.tool === 'eraser' ? Math.max(sizeV * 3, 0.02) : sizeV, erase: st.tool === 'eraser', pts: [[x, y, p]] };
    strokesRef.current = [...strokesRef.current, stroke];
    redoRef.current = [];
    drawingRef.current = { id: e.pointerId, pointerType: pt, stroke, moves: 0, painted: 1 };
    inkLog({ k: 'down', pt, id: e.pointerId, pr: Math.round(p * 1000) / 1000, raw: Math.round(p * PRESSURE_MAX), w, h, b: e.button, prim: e.isPrimary, x: Math.round(e.clientX), y: Math.round(e.clientY), ps: nativeP != null ? 'native' : 'webview' });
    setProbe({ type: 'down', pt: pt || '?', pr: Math.round(p * 100) / 100, w: Math.round(w), h: Math.round(h), b: e.button, n: 0 });
    paintDot(stroke, stroke.pts[0]);
    setStrokesTick((t) => t + 1);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drawingRef.current;
    if (d && d.id === e.pointerId) {
      e.preventDefault();
      const native = e.nativeEvent as PointerEvent;
      const evs: Array<{ clientX: number; clientY: number; pressure?: number }> = [];
      if (typeof native.getCoalescedEvents === 'function') {
        try {
          const list = native.getCoalescedEvents();
          if (list && list.length) for (const ce of list) evs.push(ce as PointerEvent);
        } catch {
          /* ignore */
        }
      }
      if (evs.length === 0) evs.push(e);
      const now = Date.now();
      for (const ev of evs) {
        const [x, y] = normPoint(ev.clientX, ev.clientY, true);
        const nativeP = d.pointerType === 'pen' ? nativePen.read(now) : null;
        const p = nativeP != null ? nativeP : (ev.pressure ?? 0.5) || 0.5;
        const lastPt = d.stroke.pts[d.stroke.pts.length - 1];
        // 去重：与上一采样点重合（归一化距离 ≤ 阈值）则跳过，避免零长段 / 重复圆点造成多笔重影
        if (lastPt && sameInkPoint(lastPt, [x, y, p])) continue;
        d.stroke.pts.push([x, y, p]);
      }
      d.moves += 1;
      // rAF 合批：本帧末尾只平滑 / 补画一次，不再随每个 move 事件同步重绘
      schedulePaint();
      return;
    }
    // 悬停（手写笔 hover）：直写悬停圈 DOM 位置，不触发 React setState 重渲染
    if (e.pointerType === 'pen') {
      const r = canvasRef.current!.getBoundingClientRect();
      const el = hoverElRef.current;
      if (el) {
        el.style.display = 'block';
        el.style.left = `${e.clientX - r.left}px`;
        el.style.top = `${e.clientY - r.top}px`;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    endStroke(e.pointerId, false);
  };
  const onPointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    endStroke(e.pointerId, true);
  };

  const undo = () => {
    if (disabled) return;
    const all = strokesRef.current;
    if (all.length === 0) return;
    const last = all[all.length - 1];
    strokesRef.current = all.slice(0, -1);
    redoRef.current = [...redoRef.current, last];
    redraw();
    commit();
  };
  const redo = () => {
    if (disabled) return;
    const r = redoRef.current;
    if (r.length === 0) return;
    const s = r[r.length - 1];
    redoRef.current = r.slice(0, -1);
    strokesRef.current = [...strokesRef.current, s];
    redraw();
    commit();
  };
  const clearAll = () => {
    if (disabled) return;
    if (strokesRef.current.length === 0 && !rasterRef.current) return;
    strokesRef.current = [];
    redoRef.current = [];
    rasterRef.current = null;
    selfUrlRef.current = '';
    redraw();
    setStrokesTick((t) => t + 1);
    onChange('');
  };

  /** 画板上是否还有「看得见」的笔迹：只看非橡皮笔画（全被擦掉不算有墨）+ 底图 */
  const hasInk = strokesRef.current.some((s) => !s.erase && s.pts.length > 0) || Boolean(rasterRef.current);
  /** 恢复已保存笔迹：只有 PNG 底图、无矢量笔画序列（重进题目 / 刷新后）。此时计数/探针不再报「0 笔 · 等待落笔」 */
  const restoredRaster = Boolean(rasterRef.current) && strokesRef.current.length === 0;
  const sizeV = SIZES.find((s) => s.key === sizeKey)?.v ?? SIZES[1].v;

  return (
    <div
      className="ink-board"
      data-ink-board="1"
      data-ink-tool={tool}
      data-ink-strokes={strokesRef.current.length}
      data-ink-has={hasInk ? '1' : '0'}
      data-ink-last-pt={probe ? `${probe.type}:${probe.pt}` : ''}
      data-ink-locked={disabled ? '1' : '0'}
      data-ink-restored={restoredRaster ? '1' : '0'}
    >
      <div className="ink-toolbar" role="toolbar" aria-label="手写板工具">
        <button type="button" className={cxBtn(tool === 'pen')} aria-pressed={tool === 'pen'} data-ink-tool-pen="1" disabled={disabled} onClick={() => setTool('pen')}>
          <span className="ink-dot" aria-hidden="true" />笔
        </button>
        <button type="button" className={cxBtn(tool === 'eraser')} aria-pressed={tool === 'eraser'} data-ink-tool-eraser="1" disabled={disabled} onClick={() => setTool('eraser')}>
          <Eraser size={15} aria-hidden="true" />
          橡皮
        </button>
        <span className="ink-sep" aria-hidden="true" />
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={`ink-color${color === c && tool === 'pen' ? ' is-on' : ''}`}
            aria-label={`颜色 ${c}`}
            aria-pressed={color === c && tool === 'pen'}
            data-ink-color={c}
            disabled={disabled}
            onClick={() => {
              setColor(c);
              setTool('pen');
            }}
          >
            <span className="ink-color-dot" style={{ background: c }} aria-hidden="true" />
          </button>
        ))}
        <span className="ink-sep" aria-hidden="true" />
        {SIZES.map((s) => (
          <button
            key={s.key}
            type="button"
            className={cxBtn(sizeKey === s.key)}
            aria-pressed={sizeKey === s.key}
            data-ink-size={s.key}
            disabled={disabled}
            onClick={() => setSizeKey(s.key)}
          >
            {s.label}
          </button>
        ))}
        <span className="ink-sep" aria-hidden="true" />
        <button type="button" className="ink-btn" aria-label="撤销" data-ink-undo="1" disabled={disabled || strokesRef.current.length === 0} onClick={undo}>
          <Undo2 size={15} aria-hidden="true" />
          撤销
        </button>
        <div className="ink-more-wrap">
          <button
            type="button"
            className="ink-btn ink-more-btn"
            aria-label="更多"
            aria-expanded={moreOpen}
            data-ink-more="1"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <span className="ink-more-dots" aria-hidden="true">⋯</span>
          </button>
          {moreOpen ? (
            <div className="ink-more-panel" data-ink-more-panel="1">
              <label className="ink-finger">
                <input type="checkbox" checked={fingerAllowed} disabled={disabled} data-ink-finger="1" onChange={(e) => setFingerAllowed(e.target.checked)} />
                手指书写
              </label>
              <label className="ink-finger">
                <input type="checkbox" checked={pointerAllowed} disabled={disabled} data-ink-pointer="1" onChange={(e) => setPointerAllowed(e.target.checked)} />
                鼠标 / 蓝牙笔书写
              </label>
              <div className="ink-more-sep" aria-hidden="true" />
              <button type="button" className="ink-btn" aria-label="重做" data-ink-redo="1" disabled={disabled || redoRef.current.length === 0} onClick={redo}>
                <Redo2 size={15} aria-hidden="true" />
                重做
              </button>
              <button type="button" className="ink-btn" aria-label="清空" data-ink-clear="1" disabled={disabled || !hasInk} onClick={clearAll}>
                <RotateCcw size={15} aria-hidden="true" />
                清空
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {moreOpen ? (
        <button type="button" className="ink-more-backdrop" aria-label="关闭更多" onClick={() => setMoreOpen(false)} />
      ) : null}
      <div
        className="ink-canvas-wrap"
        ref={wrapRef}
        style={{ height, touchAction: fingerAllowed && !disabled ? 'none' : 'pan-y' }}
        data-ink-wrap="1"
        data-ink-finger-on={fingerAllowed ? '1' : '0'}
        data-ink-pointer-on={pointerAllowed ? '1' : '0'}
      >
        <canvas
          ref={canvasRef}
          className="ink-canvas"
          data-ink-canvas="1"
          style={{ cursor: tool === 'eraser' ? 'cell' : 'crosshair', touchAction: fingerAllowed && !disabled ? 'none' : 'pan-y' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          onPointerLeave={() => {
            const el = hoverElRef.current;
            if (el) el.style.display = 'none';
          }}
          onContextMenu={(e) => e.preventDefault()}
        />
        {fingerAllowed ? (
          <span className="ink-finger-badge" data-ink-finger-badge="1" role="status">
            手指书写已开
          </span>
        ) : null}
        <span
          ref={hoverElRef}
          className="ink-hover"
          aria-hidden="true"
          data-ink-hover="1"
          style={{ display: 'none', width: Math.max(8, sizeV * (wrapRef.current?.clientWidth ?? 600)), height: Math.max(8, sizeV * (wrapRef.current?.clientWidth ?? 600)) }}
        />
        {!hasInk ? (
          <span className="ink-placeholder" aria-hidden="true">
            在此演算
          </span>
        ) : null}
      </div>
      <div className="ink-foot caption">
        <span data-ink-saved={value ? '1' : '0'}>{disabled ? '本题已提交，手写板已锁定（手写图见下方作答区）' : value ? '手写已保存，可提交' : '还没写；写几笔后会自动保存为手写图'}</span>
        <span data-ink-strokes-label={strokesRef.current.length}>{restoredRaster ? '已保存笔迹（底图）' : `笔画 ${strokesRef.current.length} 笔`}</span>
        <span ref={probeElRef} data-ink-probe="1" data-ink-probe-text={probe ? (probe.pt === 'pen' ? `${probe.type}:pen:${probe.pr}:raw${Math.round(probe.pr * PRESSURE_MAX)}/${PRESSURE_MAX}:${Math.round(probe.pr * 100)}%` : `${probe.type}:${probe.pt}:${probe.pr}:${probe.w}x${probe.h}`) : (restoredRaster ? '已保存笔迹（底图）' : '')}>
          {probe ? (probe.pt === 'pen' ? `输入：pen · raw ${Math.round(probe.pr * PRESSURE_MAX)}/${PRESSURE_MAX} · ${Math.round(probe.pr * 100)}%` : `输入：${probe.pt} · 压感 ${probe.pr} · 接触面 ${probe.w}×${probe.h}`) : (restoredRaster ? '已保存笔迹（底图）' : '输入：等待落笔')}
        </span>
      </div>
      <span className="sr-only" data-ink-tick={strokesTick}>tick</span>
    </div>
  );
}

function cxBtn(on: boolean): string {
  return `ink-btn${on ? ' is-on' : ''}`;
}