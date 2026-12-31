import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  LayoutDashboard,
  Moon,
  RotateCcw,
  Ruler,
  Sun,
  TriangleAlert,
} from '../ui/icons';
import type { JumpTarget } from '../state/store';
import type { LayoutMode } from '../app/layout';
import { ASSET_MODE } from '../ui/assetMode';
import { Button, Chip, Dialog, Switch, cx } from '../ui/components';

interface CanvasDef {
  key: LayoutMode;
  label: string;
  short: string;
  w: number;
  h: number;
}

const CANVASES: CanvasDef[] = [
  { key: 'win', label: 'Windows 1440×900', short: '电脑', w: 1440, h: 900 },
  { key: 'tablet-h', label: '平板横屏 1280×800', short: '平板横', w: 1280, h: 800 },
  { key: 'tablet-v', label: '平板竖屏 800×1280', short: '平板竖', w: 800, h: 1280 },
  { key: 'phone', label: '手机竖屏 390×844', short: '手机竖', w: 390, h: 844 },
  { key: 'compact', label: '手机横屏 844×390', short: '手机横', w: 844, h: 390 },
];

const SCREENS: Array<{ id: JumpTarget; label: string; group: string }> = [
  { id: 'today', label: '今日', group: '主链路' },
  { id: 'capture', label: '收题', group: '主链路' },
  { id: 'review-confirm', label: '识别确认', group: '主链路' },
  { id: 'diagnose', label: '确认卡点', group: '主链路' },
  { id: 'variants', label: '同类题推荐', group: '主链路' },
  { id: 'practice', label: '练习', group: '主链路' },
  { id: 'feedback', label: '反馈', group: '主链路' },
  { id: 'summary', label: '小结', group: '主链路' },
  { id: 'due', label: '到期复习', group: '主链路' },
  { id: 'mistakes', label: '错题本', group: '资料库' },
  { id: 'mistake-detail', label: '错题详情', group: '资料库' },
  { id: 'mastery', label: '掌握度', group: '资料库' },
  { id: 'me', label: '我的与AI', group: '资料库' },
  { id: 'e01', label: '校验失败', group: '边界态' },
  { id: 'e02', label: '识别失败', group: '边界态' },
  { id: 'empty', label: '首次空状态', group: '边界态' },
];

type AnomalyKey = 'aiUnavailable' | 'validationFailed' | 'noVariants' | 'lowConfidence';

const ANOMALY_DEFS: Array<{ key: AnomalyKey; label: string; hint: string }> = [
  { key: 'aiUnavailable', label: 'AI 不可用', hint: '确认卡点时取不到 AI 候选，可手动写' },
  { key: 'validationFailed', label: '校验失败', hint: '确认卡点后进入 E01：同类题被校验拦截' },
  { key: 'noVariants', label: '无同类题', hint: '确认卡点后进入 E01：没有可用同类题' },
  { key: 'lowConfidence', label: '识别低置信度', hint: '载入演示题后进入 E02：先不入库' },
];

interface HelloInfo {
  font: string;
  interLoaded: boolean;
  notoLoaded: boolean;
  assetMode: string;
}

export function Workbench() {
  const [canvas, setCanvas] = useState<LayoutMode>('win');
  const [screen, setScreen] = useState<JumpTarget>('today');
  const [dark, setDark] = useState(false);
  const [reduceTransparency, setReduceTransparencyState] = useState(false);
  const [reduceMotion, setReduceMotionState] = useState(false);
  const [anomalies, setAnomaliesState] = useState<Record<AnomalyKey, boolean>>({
    aiUnavailable: false,
    validationFailed: false,
    noVariants: false,
    lowConfidence: false,
  });
  const [previewEmpty, setPreviewEmpty] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [hello, setHello] = useState<HelloInfo | null>(null);
  const [resetNote, setResetNote] = useState<string | null>(null);
  const [stageSize, setStageSize] = useState({ w: 1200, h: 800 });
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const pendingNav = useRef<JumpTarget | null>(null);
  const previewRef = useRef(previewEmpty);
  previewRef.current = previewEmpty;

  const def = CANVASES.find((c) => c.key === canvas) ?? CANVASES[0];
  const src = useMemo(() => `${location.pathname}?embed=1${previewEmpty ? '&preview=empty' : ''}`, [previewEmpty]);

  const postCmd = (cmd: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'recur:cmd', ...cmd }, '*');
  };

  // 监听 iframe 回报（字体实证 + 当前偏好）
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as
        | {
            type?: string;
            font?: string;
            interLoaded?: boolean;
            notoLoaded?: boolean;
            assetMode?: string;
            theme?: 'light' | 'dark';
            reduceTransparency?: boolean;
            reduceMotion?: boolean;
            anomalies?: Record<AnomalyKey, boolean>;
          }
        | null;
      if (!data || data.type !== 'recur:hello') return;
      setHello({
        font: data.font ?? '',
        interLoaded: Boolean(data.interLoaded),
        notoLoaded: Boolean(data.notoLoaded),
        assetMode: data.assetMode ?? 'open',
      });
      if (!previewRef.current) {
        if (data.theme) setDark(data.theme === 'dark');
        if (typeof data.reduceTransparency === 'boolean') setReduceTransparencyState(data.reduceTransparency);
        if (typeof data.reduceMotion === 'boolean') setReduceMotionState(data.reduceMotion);
        if (data.anomalies) setAnomaliesState(data.anomalies);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // 舞台可用空间
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStageSize({ w: el.clientWidth - 32, h: el.clientHeight - 24 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = Math.min(1, stageSize.w / def.w);
  const scaledW = Math.round(def.w * scale);
  const scaledH = Math.round(def.h * scale);

  // iframe 加载完成 / 切回预览后：把工作台当前开关同步进去，并执行待办跳转
  const onFrameLoad = () => {
    postCmd({ cmd: 'setTheme', theme: dark ? 'dark' : 'light' });
    postCmd({ cmd: 'setReduceTransparency', on: reduceTransparency });
    postCmd({ cmd: 'setReduceMotion', on: reduceMotion });
    (Object.keys(anomalies) as AnomalyKey[]).forEach((k) => postCmd({ cmd: 'setAnomaly', key: k, on: anomalies[k] }));
    if (pendingNav.current) {
      const to = pendingNav.current;
      pendingNav.current = null;
      setTimeout(() => postCmd({ cmd: 'navigate', to }), 80);
    }
  };

  const pickScreen = (val: JumpTarget) => {
    setScreen(val);
    setResetNote(null);
    if (val === 'empty') {
      pendingNav.current = null;
      if (!previewEmpty) setPreviewEmpty(true);
      return;
    }
    if (previewEmpty) {
      pendingNav.current = val;
      setPreviewEmpty(false);
      return;
    }
    postCmd({ cmd: 'navigate', to: val });
  };

  const toggleDark = (v: boolean) => {
    setDark(v);
    postCmd({ cmd: 'setTheme', theme: v ? 'dark' : 'light' });
  };

  const toggleRT = (v: boolean) => {
    setReduceTransparencyState(v);
    postCmd({ cmd: 'setReduceTransparency', on: v });
  };

  const toggleRM = (v: boolean) => {
    setReduceMotionState(v);
    postCmd({ cmd: 'setReduceMotion', on: v });
  };

  const toggleAnomaly = (key: AnomalyKey, v: boolean) => {
    const next = { ...anomalies, [key]: v };
    setAnomaliesState(next);
    postCmd({ cmd: 'setAnomaly', key, on: v });
  };

  const reset = () => {
    postCmd({ cmd: 'reset' });
    setDark(false);
    setReduceTransparencyState(false);
    setReduceMotionState(false);
    setAnomaliesState({ aiUnavailable: false, validationFailed: false, noVariants: false, lowConfidence: false });
    setScreen('today');
    setResetNote('已重置演示数据：回到固定初始状态（待确认 1 = 圆柱 M-03、今日到期 2 = 复数 M-02 / 一元二次方程 M-04、错题本 5 道）。');
  };

  return (
    <div className="wb" data-theme={dark ? 'dark' : 'light'}>
      <header className="wb-head">
        <div className="wb-brand">
          <span className="wb-logo" aria-hidden="true">
            <LayoutDashboard size={20} />
          </span>
          <div>
            <div className="wb-title">RECUR · 天津单招真题复习原型</div>
            <div className="wb-sub">本地评审工作台（仅调试用 ?workbench=1）· 三个端 / 五个画布 · 真实交付题库 + 本地字体/图标资产</div>
          </div>
        </div>
        <div className="wb-head-right">
          <span className="wb-asset" title={ASSET_MODE.note}>
            <Ruler size={14} aria-hidden="true" />
            资产模式：{ASSET_MODE.label}
            {hello ? (
              <span className="wb-asset-detail">
                {' '}
                · 实测 {hello.font.split(',')[0]} · 资产：{hello.assetMode === 'open' ? '开源回退' : hello.assetMode}
              </span>
            ) : null}
          </span>
          <Button variant="secondary" size="sm" onClick={() => setRuleOpen(true)}>
            规则说明
          </Button>
        </div>
      </header>

      <section className="wb-controls" aria-label="评审控制">
        <div className="wb-row">
          <span className="wb-label">画布</span>
          <div className="wb-seg" role="group" aria-label="画布尺寸">
            {CANVASES.map((c) => (
              <button
                key={c.key}
                type="button"
                className={cx('wb-seg-btn', canvas === c.key && 'is-on')}
                aria-pressed={canvas === c.key}
                onClick={() => setCanvas(c.key)}
                title={c.label}
              >
                {c.short}
                <span className="wb-seg-size">
                  {c.w}×{c.h}
                </span>
              </button>
            ))}
          </div>

          <span className="wb-label">屏幕跳转</span>
          <select className="select wb-select" value={screen} onChange={(e) => pickScreen(e.target.value as JumpTarget)} aria-label="屏幕跳转">
            {['主链路', '资料库', '边界态'].map((group) => (
              <optgroup key={group} label={group}>
                {SCREENS.filter((sc) => sc.group === group).map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          <div className="wb-toggles">
            <span className="wb-toggle">
              <Switch checked={dark} onChange={toggleDark} label="深色模式预览" />
              <span>{dark ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />} 深色预览</span>
            </span>
            <span className="wb-toggle">
              <Switch checked={reduceTransparency} onChange={toggleRT} label="减少透明" />
              <span>减少透明</span>
            </span>
            <span className="wb-toggle">
              <Switch checked={reduceMotion} onChange={toggleRM} label="减少动效" />
              <span>减少动效</span>
            </span>
            <span className="wb-toggle">
              <Switch
                checked={previewEmpty}
                onChange={(v) => {
                  if (v) pickScreen('empty');
                  else pickScreen('today');
                }}
                label="空状态预览"
              />
              <span>空状态预览（E03）</span>
            </span>
          </div>
        </div>

        <div className="wb-row wb-row-anomaly">
          <span className="wb-label">
            <TriangleAlert size={14} aria-hidden="true" /> 异常开关（只影响 iframe 内模拟，不改题面）
          </span>
          {ANOMALY_DEFS.map((a) => (
            <span className="wb-toggle" key={a.key} title={a.hint}>
              <Switch checked={anomalies[a.key]} onChange={(v) => toggleAnomaly(a.key, v)} label={a.label} />
              <span>{a.label}</span>
            </span>
          ))}
          <span className="wb-spacer" />
          <span className="wb-canvas-note">
            当前：{def.label} · 缩放 {Math.round(scale * 100)}%
          </span>
          <Button variant="secondary" size="sm" icon={<RotateCcw size={15} aria-hidden="true" />} onClick={reset}>
            重置演示数据
          </Button>
        </div>
        {resetNote ? (
          <div className="wb-note" role="status">
            <CheckCircle2 size={15} aria-hidden="true" /> {resetNote}
          </div>
        ) : null}
        {previewEmpty ? (
          <div className="wb-note is-warn" role="status">
            E03 空状态预览中：iframe 以 <code>?embed=1&amp;preview=empty</code> 加载，只在内存里操作，不会改写 localStorage 里的演示数据。切回其它屏幕即退出预览。
          </div>
        ) : null}
      </section>

      <div className="wb-stage" ref={stageRef}>
        <div className="wb-frame-wrap" style={{ width: scaledW, height: scaledH }}>
          <iframe
            ref={iframeRef}
            key={src}
            src={src}
            title="RECUR 原型（iframe）"
            className="wb-frame"
            style={{ width: def.w, height: def.h, transform: `scale(${scale})` }}
            onLoad={onFrameLoad}
          />
        </div>
      </div>

      <footer className="wb-foot">
        <span>
          {hello ? (
            <>
              实际渲染字体：<code>{hello.font.split(',')[0]}</code>· 资产模式：{hello.assetMode === 'open' ? '开源回退' : hello.assetMode}
            </>
          ) : (
            '等待 iframe 回报字体与资产模式…'
          )}
        </span>
        <span>题库/字体/图标/语音均为本地交付数据 · 不联网 · AI 诊断与 OCR 为本地规则</span>
      </footer>

      <Dialog
        open={ruleOpen}
        onClose={() => setRuleOpen(false)}
        title="规则说明（评审速查）"
        actions={<Button onClick={() => setRuleOpen(false)}>知道了</Button>}
      >
        <div className="rule-dialog">
          <h3 className="label">状态</h3>
          <ul className="rule-list">
            <li>待确认：题收进来了、卡点还没确认；不入统计、不安排复习。</li>
            <li>待消灭：已确认卡点，掌握进度 0 或 1。</li>
            <li>观察中：已连续独立做对 2 次，3 天后再复习。</li>
            <li>已消灭：连续 3 个学习日各独立做对 1 次。</li>
          </ul>
          <h3 className="label">独立做对</h3>
          <p className="body">没看提示 + 答对 + 自评“真会了”。缺一即“辅助完成”，不计独立。</p>
          <h3 className="label">日期</h3>
          <p className="body">下次复习日：确认 / 辅助 / 犹豫 / 答错 → 下一个学习日；独立第 1 次 → 下一个学习日；第 2 次 → 3 天后；第 3 次 → 已消灭。同一道题每天只计 1 次。学习日按北京时间自然日 00:00 切换（Asia/Shanghai）。</p>
          <h3 className="label">工作台操作</h3>
          <ul className="rule-list">
            <li>画布切换不会重载 iframe；屏幕跳转只发 postMessage，不刷新页面。</li>
            <li>异常开关：AI 不可用 / 校验失败 / 无同类题 / 识别低置信度。</li>
            <li>空状态预览为独立内存态；重置演示数据回到固定初始。</li>
          </ul>
          <p className="caption">
            当前异常：{Object.entries(anomalies).filter(([, v]) => v).map(([k]) => ANOMALY_DEFS.find((d) => d.key === k)?.label).join('、') || '无'}
          </p>
          <Chip>{previewEmpty ? 'E03 空状态预览中' : '主演示数据'}</Chip>
        </div>
      </Dialog>
    </div>
  );
}