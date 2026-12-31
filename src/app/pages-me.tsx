import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { EmptyArt } from '../ui/Artwork';
import {
  ClipboardPaste,
  Cloud,
  CloudOff,
  Eraser,
  FileText,
  Info,
  KeyRound,
  Loader2,
  ShieldCheck,
  Speaker,
  Trash2,
} from '../ui/icons';
import {
  clearApiKey,
  getAiMode,
  getApiKeyMasked,
  getAiStatusLabel,
  getLocalGate,
  getRouteStatusLabel,
  hasApiKey,
  probeLocalModel,
  runLocalSelfTest,
  setApiKey,
  setLocalGate,
} from '../ai';
import { localModelUnload } from '../ai/local/bridge';
import { STATUS_LABEL_TEXT, type LocalModelState, type StatusLabel } from '../ai/local/types';
import {
  clearAiLog,
  examCountdown,
  exportBackup,
  formatRelative,
  importBackup,
  navigate,
  resetDemo,
  setExamDate,
  setReduceMotion,
  setReduceTransparency,
  setTheme,
  setRuleSheet,
  toast,
  useApp,
} from '../state/store';
import { ASSET_MODE } from '../ui/assetMode';
import { SUBJECTS } from '../content/bank';
import { Button, Chip, Dialog, Note, Segmented, Switch, cx } from '../ui/components';
import { getSoundEnabled, getSoundVolume, setSoundEnabled, setSoundVolume } from '../ui/sound';
import { getHapticsEnabled, setHapticsEnabled } from '../ui/haptics';

interface BackupNative {
  saveTextFile?: (name: string, content: string) => string;
}

function getBackupNative(): BackupNative | null {
  try {
    const w = window as unknown as { RECURNative?: BackupNative };
    return w.RECURNative && typeof w.RECURNative === 'object' ? w.RECURNative : null;
  } catch {
    return null;
  }
}

export function MePage({ layout }: { layout: string }) {
  const s = useApp();
  const [showPayload, setShowPayload] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const narrow = layout === 'phone' || layout === 'compact';

  // A3 · 真实 DeepSeek BYOK 状态
  const [realKey, setRealKey] = useState('');
  const [realBusy, setRealBusy] = useState(false);
  const [realMsg, setRealMsg] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [aiMode, setAiMode] = useState<'deepseek' | 'local'>(getAiMode());
  // 1.3.0 端侧模型：开关（默认关）+ 原生桥状态探测 + 三态标签
  const [localGate, setLocalGateState] = useState<boolean>(() => getLocalGate());
  const [localBusy, setLocalBusy] = useState(false);
  const [selfTest, setSelfTest] = useState<{ ok: boolean; label: string; summary: string } | null>(null);
  const [selfTestBusy, setSelfTestBusy] = useState(false);
  const [localProbe, setLocalProbe] = useState<{
    state: LocalModelState;
    installed: boolean;
    hasWeights: boolean;
    mmprojReady: boolean;
    ramMb?: number;
    reason?: string;
  } | null>(null);

  const refreshLocal = async () => {
    setLocalBusy(true);
    try {
      const out = await probeLocalModel();
      if (out.ok) {
        setLocalProbe({
          state: out.value.state,
          installed: out.value.installed,
          hasWeights: out.value.hasWeights,
          mmprojReady: out.value.mmprojReady,
          ramMb: out.value.ramMb,
        });
      } else {
        setLocalProbe({ state: 'unavailable', installed: false, hasWeights: false, mmprojReady: false, reason: out.reason });
      }
    } finally {
      setLocalBusy(false);
    }
  };

  useEffect(() => {
    void refreshLocal();
  }, []);

  const onLocalToggle = (v: boolean) => {
    setLocalGate(v);
    setLocalGateState(v);
    if (v) void refreshLocal();
  };

  const onLocalUnload = async () => {
    setLocalBusy(true);
    try {
      await localModelUnload();
      await refreshLocal();
    } finally {
      setLocalBusy(false);
    }
  };

  const onSelfTest = async () => {
    setSelfTestBusy(true);
    setSelfTest(null);
    try {
      const r = await runLocalSelfTest();
      setSelfTest({ ok: r.ok, label: r.label, summary: r.summary });
    } finally {
      setSelfTestBusy(false);
    }
  };
  // A6 · 备份导出 / 导入状态
  const [backupMsg, setBackupMsg] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const [backupPayload, setBackupPayload] = useState<string | null>(null);
  const backupFileRef = useRef<HTMLInputElement>(null);

  // ④ 音效设置：状态初值读 sound.ts getter，变更经 setter 持久化；不引入额外存储。
  const [soundOn, setSoundOn] = useState<boolean>(() => getSoundEnabled());
  const [soundVol, setSoundVol] = useState<number>(() => Math.round(getSoundVolume() * 100));
  const onSoundToggle = (v: boolean) => {
    setSoundEnabled(v);
    setSoundOn(v);
  };
  const onSoundVol = (v: number) => {
    setSoundVolume(v / 100);
    setSoundVol(v);
  };
  // 触感设置：与音效独立开关，单独持久化（haptics.ts）
  const [hapticsOn, setHapticsOn] = useState<boolean>(() => getHapticsEnabled());
  const onHapticsToggle = (v: boolean) => {
    setHapticsEnabled(v);
    setHapticsOn(v);
  };

  // C 轮 v4（2026-12-29）：6 张卡两列；枚举所有「两列分组」子集，选两列总高差最小者。
  // grid 槽位按行优先：偶槽（0,2,4…）落左列，奇槽（1,3,5…）落右列；每列内部按高度降序自上而下填。
  // 卡片仍是 .me-grid 直接子元素（兼容 #14 探针 :scope > .me-card 与 meCol===0 断言）。
  const cardRefs = useRef<Array<HTMLElement | null>>([]);
  const [orderMap, setOrderMap] = useState<Record<number, number>>({});

  const recomputeOrder = () => {
    if (narrow) return;
    const heights = cardRefs.current.map((el) => (el ? el.offsetHeight : 0));
    if (heights.every((h) => h === 0)) { setOrderMap({}); return; } // jsdom / 未布局兜底：按 DOM 顺序
    const n = heights.length;
    const total = heights.reduce((a, b) => a + b, 0);
    let bestMask = 0;
    let bestScore = Infinity;
    for (let mask = 0; mask < (1 << n); mask++) {
      let cnt = 0;
      let sumA = 0;
      for (let i = 0; i < n; i++) {
        if (mask & (1 << i)) { cnt += 1; sumA += heights[i]; }
      }
      if (cnt < 2 || cnt > n - 2) continue; // 每列 ≥2 卡
      const score = Math.abs(total - sumA * 2);
      if (score < bestScore) { bestScore = score; bestMask = mask; }
    }
    const colA: number[] = [];
    const colB: number[] = [];
    for (let i = 0; i < n; i++) (bestMask & (1 << i) ? colA : colB).push(i);
    colA.sort((a, b) => heights[b] - heights[a]);
    colB.sort((a, b) => heights[b] - heights[a]);
    const seq: number[] = [];
    for (let k = 0; k < Math.max(colA.length, colB.length); k++) {
      if (colA[k] != null) seq.push(colA[k]);
      if (colB[k] != null) seq.push(colB[k]);
    }
    const map: Record<number, number> = {};
    seq.forEach((cardIdx, slot) => { map[cardIdx] = slot; });
    setOrderMap(map);
  };

  useLayoutEffect(recomputeOrder, [narrow]);
  useEffect(() => {
    recomputeOrder();
    const onResize = () => recomputeOrder();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow, s.aiLog.length, showPayload, backupPayload, backupMsg, realMsg]);
  const onSaveRealKey = async () => {
    if (realBusy) return;
    setRealBusy(true);
    setRealMsg({ tone: 'info', text: '正在测试连接…' });
    const r = await setApiKey(realKey);
    setAiMode(getAiMode());
    setRealMsg({ tone: r.ok ? 'ok' : 'error', text: r.msg });
    if (r.ok) setRealKey('');
    setRealBusy(false);
  };

  const onClearRealKey = () => {
    clearApiKey();
    setAiMode(getAiMode());
    setRealKey('');
    setRealMsg({ tone: 'info', text: '已清除 Key，当前为本地规则' });
  };

  const onExportBackup = () => {
    try {
      const json = exportBackup();
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const name = `recur-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
      const native = getBackupNative();
      if (native?.saveTextFile) {
        const path = native.saveTextFile(name, json);
        if (path && !path.startsWith('ERR:')) {
          const mb = (new Blob([json]).size / 1048576).toFixed(2);
          const savedName = name;
          setBackupMsg({ tone: 'ok', text: `备份已保存：${savedName}（${mb} MB，下载目录）` });
          toast(`备份已保存：${savedName}`);
        } else {
          const msg = `导出失败：${path || '未知错误'}`;
          setBackupMsg({ tone: 'error', text: msg });
          toast(msg);
        }
        setBackupPayload(null);
        return;
      }
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBackupMsg({ tone: 'ok', text: `备份已导出：${name}（${json.length} 字符）` });
      toast(`备份已保存：${name}`);
      setBackupPayload(null);
    } catch {
      setBackupPayload(exportBackup());
      setBackupMsg({ tone: 'warn', text: '浏览器下载不可用，可在下方文本框手动复制备份内容' });
      toast('浏览器下载不可用，请手动复制备份内容');
    }
  };

  const onImportPicked = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const r = importBackup(text);
      if (r.ok) {
        setBackupMsg({ tone: 'ok', text: r.msg });
        window.setTimeout(() => window.location.reload(), 700);
      } else {
        setBackupMsg({ tone: 'error', text: r.msg });
      }
    } catch {
      setBackupMsg({ tone: 'error', text: '读取文件失败，未改动本机数据' });
    }
  };

  const onCopyBackup = async () => {
    if (!backupPayload) return;
    try {
      await navigator.clipboard.writeText(backupPayload);
      setBackupMsg({ tone: 'ok', text: '备份内容已复制到剪贴板' });
    } catch {
      setBackupMsg({ tone: 'warn', text: '复制失败，请手动全选文本复制' });
    }
  };

  const routeLabel: StatusLabel = getRouteStatusLabel();
  const localChipLabel =
    routeLabel === 'fallback-cloud'
      ? STATUS_LABEL_TEXT['fallback-cloud']
      : localProbe?.state === 'running'
        ? '端侧推理中'
        : localProbe?.state === 'ready'
          ? STATUS_LABEL_TEXT['on-device']
          : localProbe?.state === 'absent'
            ? '端侧未就位'
            : localProbe?.state === 'unavailable'
              ? '端侧不可用'
              : STATUS_LABEL_TEXT[routeLabel];
  const localChipTone =
    localProbe?.state === 'ready' || routeLabel === 'on-device' ? 'active' : 'pending';
  const probeText = localProbe
    ? [
        localProbe.installed ? '运行时已安装' : '运行时未安装',
        `权重${localProbe.hasWeights ? '已就位' : '未就位'}`,
        localProbe.mmprojReady ? '含视觉投影' : null,
        localProbe.ramMb ? `内存 ${(localProbe.ramMb / 1024).toFixed(1)} GB` : null,
        localProbe.reason ? localProbe.reason : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '正在探测端侧模型…';

  const payloadItems = [
    '题面文字（不含姓名或任何个人信息）',
    '拍照 / 相册识别时：压缩后的题面图片（长边 ≤1600 的 JPEG，随该次多模态 OCR 请求发出）',
    '你确认的卡点短句、错因与主知识点',
    '选项文字与正确答案',
    '用途：识别题目（多模态 OCR）/ 生成同类题（3 道）/ 返回诊断候选',
  ];

  return (
    <div className="page page-me" data-sound="none">
      <header className="page-head">
        <h1 className="h1 page-h1">我的</h1>
        <p className="lead">
          {aiMode === 'deepseek'
            ? '数据存在这台设备；识别、诊断、同类题、判题由 DeepSeek 实时响应。'
            : '数据存在这台设备；识别、诊断、同类题、判题在本机按规则完成。'}
        </p>
      </header>

      {/* C 轮 v2（2026-12-29）：两列 grid + 穷举最优分区列归属（order 控制网格槽位）；
          不再用 CSS column-count 自动平衡（大卡片不可切分 → 一列塞爆、一列留白）。窄屏仍单列。 */}
      <div className={cx('me-grid', !narrow && 'is-wide')}>
          {/* ---------------- 云端 AI · DeepSeek（真实连接） ---------------- */}
          <section
            ref={(el) => { cardRefs.current[0] = el; }}
            style={{ order: orderMap[0] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-real-ai"
          >
            <div className="me-card-head">
              <div>
                <h2 className="section-title" id="me-real-ai">云端 AI · DeepSeek</h2>
                <p className="caption">填自己的 DeepSeek Key 真连模型；未填或失败时走本地规则。</p>
              </div>
              <Chip tone={aiMode === 'deepseek' ? 'active' : 'pending'}>
                {aiMode === 'deepseek' ? <Cloud size={14} aria-hidden="true" /> : <CloudOff size={14} aria-hidden="true" />}
                {getAiStatusLabel()}
              </Chip>
            </div>

            <div className="byok-grid">
              <label className="field byok-key">
                <span className="label">DeepSeek API Key</span>
                <span className="key-wrap">
                  <input
                    className="input"
                    type="password"
                    value={realKey}
                    onChange={(e) => {
                      setRealKey(e.target.value);
                      setRealMsg(null);
                    }}
                    placeholder="填 DeepSeek API Key（sk-…）"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </span>
              </label>
            </div>

            <div className="byok-saved" role="status" aria-live="polite">
              <KeyRound size={17} aria-hidden="true" />
              {hasApiKey() ? (
                <span>
                  当前 Key：<code className="key-mask">{getApiKeyMasked()}</code>
                  <span className="caption">（只显示末 4 位，完整 Key 不可读回）</span>
                </span>
              ) : (
                <span className="caption">还没有配置 Key，当前为本地规则。</span>
              )}
            </div>

            <div className="byok-actions">
              <Button
                variant="secondary"
                onClick={onSaveRealKey}
                disabled={realBusy}
                icon={realBusy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <KeyRound size={16} aria-hidden="true" />}
              >
                {realBusy ? '测试中…' : '保存并测试'}
              </Button>
              <Button variant="quiet" onClick={onClearRealKey} icon={<Trash2 size={16} aria-hidden="true" />}>
                清除 Key
              </Button>
            </div>

            {realMsg ? (
              <div className={cx('byok-test', realMsg.tone === 'ok' ? 'is-ok' : realMsg.tone === 'error' ? 'is-error' : '')} role="status" aria-live="polite">
                <span>{realMsg.text}</span>
              </div>
            ) : null}

            <div className="me-status">
              <Button variant="quiet" size="sm" icon={<Info size={15} aria-hidden="true" />} onClick={() => setShowPayload((v) => !v)} aria-expanded={showPayload}>
                {showPayload ? '收起发送内容说明' : '查看将发送什么内容'}
              </Button>
            </div>

            {showPayload ? (
              <div className="payload-box">
                <h3 className="label">走 DeepSeek 时会发送什么？</h3>
                <ul className="payload-list">
                  {payloadItems.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                <p className="caption">不会发送：账号、设备信息、其他错题。只有你选图做识别时，压缩后的题面图（长边 ≤1600 JPEG）才会随该次识别请求发出；请求只发往 api.deepseek.com；本地规则时不联网。</p>
              </div>
            ) : null}

            <Note tone="info">Key 只存在本机浏览器存储，不上传、不显示、不进日志；清除后立即回到本地规则。</Note>
          </section>

          {/* ---------------- 请求记录 ---------------- */}
          <section
            ref={(el) => { cardRefs.current[1] = el; }}
            style={{ order: orderMap[1] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-log"
          >
            <div className="me-card-head">
              <div>
                <h2 className="section-title" id="me-log">
                  请求记录
                </h2>
                <p className="caption">每次调用记一笔：时间、用途、模型、状态、耗时，不含密钥。</p>
              </div>
              <Button variant="quiet" size="sm" onClick={clearAiLog} icon={<Eraser size={15} aria-hidden="true" />} disabled={s.aiLog.length === 0}>
                清空记录
              </Button>
            </div>
            {s.aiLog.length === 0 ? (
              <>
                <EmptyArt kind="study" alt="" size={56} />
                <p className="caption">还没有记录。完成一次收题、确认卡点或测试连接后会出现在这里。</p>
              </>
            ) : (
              <ul className="log-list">
                {s.aiLog.slice(0, 8).map((l) => (
                  <li key={l.id}>
                    <span className="log-time">{formatRelative(new Date(l.at).toISOString())}</span>
                    <span className="log-purpose">{l.purpose}</span>
                    <span className="log-meta">
                      {l.model} · {l.status} · {l.ms}ms
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ---------------- 外观 ---------------- */}
          <section
            ref={(el) => { cardRefs.current[2] = el; }}
            style={{ order: orderMap[2] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-look"
          >
            <h2 className="section-title" id="me-look">
              外观
            </h2>
            <div className="setting-row">
              <span className="setting-label">主题</span>
              <Segmented
                label="主题"
                value={s.settings.theme}
                onChange={(v) => setTheme(v)}
                options={[
                  { value: 'light', label: '浅色' },
                  { value: 'dark', label: '深色' },
                ]}
              />
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">考试日（可改）</div>
                <div className="caption">
                  {(() => {
                    const cd = examCountdown(s);
                    return cd.days > 0
                      ? `距 2027 天津单招 还有 ${cd.days} 天`
                      : cd.days === 0
                        ? '今天就是考试日'
                        : `已过考试日 ${Math.abs(cd.days)} 天`;
                  })()}
                </div>
              </div>
              <input
                className="input exam-date-input"
                type="date"
                aria-label="考试日（可改）"
                value={s.settings.examDate}
                onChange={(e) => setExamDate(e.target.value)}
              />
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">减少透明</div>
                <div className="caption">玻璃控件改为实底，文字对比更稳。</div>
              </div>
              <Switch checked={s.settings.reduceTransparency} onChange={setReduceTransparency} label="减少透明" />
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">减少动效</div>
                <div className="caption">关闭位移与缩放，只保留即时状态变化。</div>
              </div>
              <Switch checked={s.settings.reduceMotion} onChange={setReduceMotion} label="减少动效" />
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">音效</div>
                <div className="caption">按钮、切页、答对答错等短提示音</div>
              </div>
              <div className="me-sound-toggle" data-sound-toggle="1">
                <Switch checked={soundOn} onChange={onSoundToggle} label="音效" />
              </div>
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">触感</div>
                <div className="caption">按钮、切换、答对答错时的马达震动，与音效同帧</div>
              </div>
              <div className="me-haptics-toggle" data-haptics-toggle="1">
                <Switch checked={hapticsOn} onChange={onHapticsToggle} label="触感" />
              </div>
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">音量</div>
                <div className="caption">提示音大小，关闭音效后不可调</div>
              </div>
              <div className="me-sound-volume">
                <input
                  type="range"
                  data-sound-volume="1"
                  aria-label="音效音量"
                  min={0}
                  max={100}
                  step={5}
                  value={soundVol}
                  disabled={!soundOn}
                  onChange={(e) => onSoundVol(Number(e.target.value))}
                />
                <span className="volume-pct">{soundVol}%</span>
              </div>
            </div>
          </section>

          {/* ---------------- 数据 ---------------- */}
          <section
            ref={(el) => { cardRefs.current[3] = el; }}
            style={{ order: orderMap[3] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-data"
          >
            <h2 className="section-title" id="me-data">
              数据与隐私
            </h2>
            <ul className="rule-list">
              <li>错题、题目定义、作答记录与设置只存在这台设备的浏览器本地存储（键名 <code>recur-store-v2</code>、<code>recur.ai.key</code>）；题库本体只在内存缓存，不整库落盘。</li>
              <li>
                {aiMode === 'deepseek'
                  ? '识别（含拍照 / 相册的云端多模态 OCR）、卡点诊断、同类题、判题把题面文字发往 api.deepseek.com；选图识别时还会发送压缩后的题面图（长边 ≤1600 JPEG）；账号与设备信息不发送。'
                  : '未连接云端 AI 时不联网：识别在机内完成文字切分，卡点候选与判题按本地规则给出。'}
              </li>
              <li>题库为内置只读资产（五科真题库），题量与版本如下；不收集任何个人资料。</li>
            </ul>
            <ul className="log-list" aria-label="各科题库来源">
              {SUBJECTS.map((s) => (
                <li key={s.key}>
                  <span className="log-purpose">{s.name}</span>
                  <span className="log-meta">
                    {s.count} 题{s.papers > 0 ? ` · ${s.papers} 卷` : ''} · {s.version} · {s.audit}
                  </span>
                </li>
              ))}
            </ul>
            {backupMsg ? (
              <div className="backup-feedback" role="status" aria-live="polite" data-backup-msg={backupMsg.tone}>
                <div className={cx('byok-test', backupMsg.tone === 'ok' ? 'is-ok' : backupMsg.tone === 'error' ? 'is-error' : '')} style={{ marginBottom: 10 }}>
                  <span>{backupMsg.text}</span>
                </div>
              </div>
            ) : null}
            <div className="me-data-actions">
              <Button variant="secondary" data-sound="tap" icon={<FileText size={16} aria-hidden="true" />} onClick={onExportBackup}>
                导出备份 JSON
              </Button>
              <Button variant="secondary" onClick={() => backupFileRef.current?.click()} icon={<ShieldCheck size={16} aria-hidden="true" />}>
                导入恢复
              </Button>
              <Button variant="secondary" icon={<Speaker size={16} aria-hidden="true" />} onClick={() => navigate('voice')}>
                进入语音库
              </Button>
              <Button variant="secondary" onClick={() => setResetOpen(true)} icon={<Trash2 size={16} aria-hidden="true" />}>
                重置本地数据
              </Button>
              <Button variant="quiet" onClick={() => setRuleSheet(true)}>
                查看规则说明
              </Button>
              <input
                ref={backupFileRef}
                type="file"
                accept="application/json,.json"
                style={{ display: 'none' }}
                onChange={onImportPicked}
              />
            </div>

            {backupPayload ? (
              <div className="payload-box">
                <h3 className="label">备份内容（请复制保存到安全位置）</h3>
                <textarea className="input" readOnly value={backupPayload} rows={6} />
                <div className="caption">共 {backupPayload.length} 字符</div>
                <div className="byok-actions">
                  <Button variant="quiet" onClick={onCopyBackup} icon={<ClipboardPaste size={16} aria-hidden="true" />}>
                    复制备份
                  </Button>
                </div>
              </div>
            ) : null}
          </section>

          {/* ---------------- 已具备的能力 ---------------- */}
          <section
            ref={(el) => { cardRefs.current[4] = el; }}
            style={{ order: orderMap[4] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-scope"
          >
            <h2 className="section-title" id="me-scope">
              已具备的能力
            </h2>
            <dl className="kv-list kv-compact">
              <div className="kv-row">
                <dt>五科题库</dt>
                <dd>语数英物机五科：收题 → 卡点 → 同类题 → 做题 → 巩固。</dd>
              </div>
              <div className="kv-row">
                <dt>一键练习</dt>
                <dd>到期错题、待确认与薄弱点优先；题量按可选题量动态给档。</dd>
              </div>
              <div className="kv-row">
                <dt>自定义组卷</dt>
                <dd>按学科、来源、知识点、题型、难度等圈定范围，抽 5–50 题，可删题再练。</dd>
              </div>
              <div className="kv-row">
                <dt>云端 AI</dt>
                <dd>DeepSeek 识别（拍照/相册多模态 OCR）、诊断、同类题与判题；当前：{getAiStatusLabel()}</dd>
              </div>
            </dl>
            <div className="me-asset-note">
              <ShieldCheck size={16} aria-hidden="true" />
              <span className="caption">
                {ASSET_MODE.label} · {ASSET_MODE.fonts} · 图标 {ASSET_MODE.icons}
              </span>
            </div>
          </section>

          {/* ---------------- 收题与作答 ---------------- */}
          <section
            ref={(el) => { cardRefs.current[5] = el; }}
            style={{ order: orderMap[5] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-answer"
          >
            <h2 className="section-title" id="me-answer">
              收题与作答
            </h2>
            <dl className="kv-list kv-compact">
              <div className="kv-row">
                <dt>收题方式</dt>
                <dd>拍照 / 相册 / 文件 / 剪贴板 / 手动输入，也可从五科真题库直接抽题。</dd>
              </div>
              <div className="kv-row">
                <dt>主观题</dt>
                <dd>手写板（压感、掌托防误触，可切键盘）或打字，可手写+文字一起交；AI 判分或对照答案自评。</dd>
              </div>
              <div className="kv-row">
                <dt>英语</dt>
                <dd>48 音标、考纲词汇、语音辨析、书面表达范文点读与跟读录音回放。</dd>
              </div>
              <div className="kv-row">
                <dt>数据</dt>
                <dd>备份导出 JSON / 导入恢复。</dd>
              </div>
            </dl>
          </section>

          {/* ---------------- 端侧模型（1.3.0 离线 · 实验） ---------------- */}
          <section
            ref={(el) => { cardRefs.current[6] = el; }}
            style={{ order: orderMap[6] ?? 0 }}
            className="card me-card"
            aria-labelledby="me-local-model"
          >
            <div className="me-card-head">
              <div>
                <h2 className="section-title" id="me-local-model">端侧模型（离线 · 实验）</h2>
                <p className="caption">诊断优先在本机 4B 模型完成；超时 / 崩溃 / 内存不足自动回退云端。权重首用下载到本机私有目录，不进安装包。</p>
              </div>
              <Chip tone={localChipTone}>{localChipLabel}</Chip>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">端侧推理</div>
                <div className="caption">关闭时一律走云端 / 本地规则；开启后先尝试端侧，失败自动回退。</div>
              </div>
              <Switch checked={localGate} onChange={onLocalToggle} label="端侧推理" />
            </div>

            <div className="byok-saved" role="status" aria-live="polite">
              <ShieldCheck size={17} aria-hidden="true" />
              <span>{probeText}</span>
            </div>

            <div className="byok-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refreshLocal()}
                disabled={localBusy}
                icon={<Info size={15} aria-hidden="true" />}
              >
                刷新状态
              </Button>
              <Button
                variant="quiet"
                size="sm"
                onClick={() => void onLocalUnload()}
                disabled={localBusy || !localProbe?.installed}
              >
                卸载模型进程
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void onSelfTest()}
                disabled={selfTestBusy}
                icon={<Loader2 size={15} className="spin" aria-hidden="true" />}
              >
                {selfTestBusy ? '自测中…' : '端侧自测'}
              </Button>
            </div>

            {selfTest ? (
              <div className="byok-test" role="status" aria-live="polite">
                <span>
                  {STATUS_LABEL_TEXT[selfTest.label as StatusLabel] ?? selfTest.label}
                  {selfTest.ok ? ' · 成功' : ' · 未成功'}：{selfTest.summary}
                </span>
              </div>
            ) : null}

            <Note tone="info">端侧能力为 1.3.0 实验项：权重约 2.7 GB，仅存本机私有目录；未就位时开关开启也会直接回退云端。</Note>
          </section>
      </div>

      <Dialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="重置本地数据？"
        actions={
          <>
            <Button variant="secondary" onClick={() => setResetOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                setResetOpen(false);
                resetDemo();
                navigate('today');
              }}
            >
              重置为初始种子
            </Button>
          </>
        }
      >
        <p className="body">
          会清空手动收录的错题、作答记录与手动设置，回到初始种子错题；题库重新载入。电脑上的其他文件不受影响。
        </p>
      </Dialog>
    </div>
  );
}