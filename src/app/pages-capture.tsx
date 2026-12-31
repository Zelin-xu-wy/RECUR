import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookPages, Camera, Check, ClipboardPaste, Image as ImageIcon, Keyboard, Lightbulb, Loader2, RefreshCw } from '../ui/icons';
import {
  backToToday,
  captureDemo,
  captureManual,
  captureParsed,
  closeCapture,
  confirmDraftQuestion,
  logAiRequest,
  navigate,
  retakeCapture,
  retryFromE02,
  saveDraftLater,
  updateDraft,
  useApp,
} from '../state/store';
import type { Option, OptionKey } from '../domain/types';
import { SUBJECT_ORDER, SUBJECT_SHORT, loadSubject, type SubjectKey } from '../content/bank';
import { aiParseQuestion, hasApiKey } from '../ai/index';
import { Button, Chip, FieldError, Note, Sheet, cx } from '../ui/components';
import { MathText } from '../ui/RichText';
import type { LayoutMode } from './layout';

const KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

/* 本地兜底解析：无 AI / 识别失败时，按 A./A、A） 行切分题干与选项 */
function localParseText(raw: string): { stem: string; options: string[] } {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const optRe = /^[A-D][\.\、\)\)）]\s*/;
  const optIdx = lines.findIndex((l) => optRe.test(l));
  if (optIdx < 0) return { stem: lines.join(' '), options: [] };
  return {
    stem: lines.slice(0, optIdx).join(' '),
    options: lines.slice(optIdx).map((l) => l.replace(optRe, '')),
  };
}

function mapSubject(v?: string): SubjectKey | undefined {
  if (!v) return undefined;
  const hit = SUBJECT_ORDER.find((k) => k === v || SUBJECT_SHORT[k].includes(v));
  return hit;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * 1.2.0 多模态 OCR：上传前把图压到长边 ≤1600、JPEG 0.85（控制请求体积与耗时；原图只在本机预览）。
 * 压缩失败（无 canvas / 动图 / 解码失败）退回原图 dataURL，不阻断识别。
 */
async function compressImageDataUrl(dataUrl: string, maxSide = 1600, quality = 0.85): Promise<string> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image-decode-failed'));
      el.src = dataUrl;
    });
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) return dataUrl;
    const scale = Math.min(1, maxSide / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    // 白底：透明 PNG 转 JPEG 不会变黑
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = canvas.toDataURL('image/jpeg', quality);
    return out.startsWith('data:image/jpeg') ? out : dataUrl;
  } catch {
    return dataUrl;
  }
}

/** 等一帧：原生 httpPost 是同步阻塞 JS 线程的，「正在识别」提示必须先画出来 */
function paintFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => window.setTimeout(resolve, 40));
  });
}

async function readClipboardText(): Promise<string> {
  const native = (window as unknown as { RECURNative?: { getClipboard?: () => string | Promise<string> } }).RECURNative;
  if (native?.getClipboard) return Promise.resolve(native.getClipboard());
  if (navigator.clipboard?.readText) return navigator.clipboard.readText();
  return '';
}

/* ------------------------------------------------------------------ *
 * P02 · 收题面板（手机底部玻璃弹层 / 平板居中面板）
 * ------------------------------------------------------------------ */

export function CaptureSheet() {
  const s = useApp();
  const [manualOpen, setManualOpen] = useState(false);
  const [subject, setSubject] = useState<SubjectKey>(s.currentSubject);
  const [stem, setStem] = useState('');
  const [options, setOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [answer, setAnswer] = useState<OptionKey>('A');
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);

  const cameraRef = useRef<HTMLInputElement | null>(null);
  const albumRef = useRef<HTMLInputElement | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fallbackText, setFallbackText] = useState('');

  // 校验失败：抖动反馈，动画结束后撤下 class 以便下次再触发
  useEffect(() => {
    if (!error) return;
    setShaking(true);
    const t = window.setTimeout(() => setShaking(false), 380);
    return () => window.clearTimeout(t);
  }, [error]);

  const reset = () => {
    setManualOpen(false);
    setSubject(s.currentSubject);
    setStem('');
    setOptions(['', '', '', '']);
    setAnswer('A');
    setError(null);
    setImageUrl(null);
    setParseError(null);
    setFallbackText('');
  };

  const submitManual = () => {
    const r = captureManual({ stem, options, answerKey: answer, subject });
    if (!r.ok) {
      setError(r.error ?? '请检查输入');
      return;
    }
    setError(null);
    reset();
  };

  /** 文本解析：先 AI，失败 / 低质走本地切分；来源如实标注 */
  const parseTextRaw = async (raw: string, source: 'ocr' | 'clipboard') => {
    const text = raw.trim();
    if (!text) {
      setParseError('剪贴板 / 文本为空，先复制题目文字再识别。');
      return;
    }
    setBusy(source);
    setParseError(null);
    let subject: SubjectKey | undefined;
    let knowledge: string | undefined;
    let stemText = '';
    let optList: string[] = [];
    let confidence: 'high' | 'low' = 'low';
    let aiLabel = '本地规则';
    try {
      const res = await aiParseQuestion({ text });
      if (res.ok && res.data && res.data.stem.trim()) {
        stemText = res.data.stem;
        optList = res.data.options;
        subject = mapSubject(res.data.subject);
        knowledge = res.data.knowledge;
        confidence = res.data.confidence;
        aiLabel = res.mode === 'deepseek' ? 'DeepSeek 已连' : '本地规则';
      } else {
        const local = localParseText(text);
        stemText = local.stem;
        optList = local.options;
        confidence = 'low';
        aiLabel = '本地规则';
      }
    } finally {
      // 1.2.0-A1 修正：无论 aiParseQuestion 返回失败还是同步抛错，都要复位 busy，避免卡在「识别中…」
      setBusy(null);
    }
    if (!stemText.trim()) {
      setParseError('识别没读到题干，请在下方手动补全后再试。');
      return;
    }
    // 题库要先在内存里，captureParsed 才能把 AI 给的知识点映射到题库现有 kp（映射在同步函数里做）
    await loadSubject(subject ?? s.currentSubject).catch(() => undefined);
    const r = captureParsed({
      stem: stemText,
      options: optList,
      subject,
      knowledge,
      source,
      aiLabel,
      confidence,
    });
    if (!r.ok) setParseError(r.error ?? '识别失败，请手动输入。');
  };

  const onPickFile = async (file: File | undefined, kind: 'camera' | 'album') => {
    if (!file) return;
    setParseError(null);
    // 1.2.0-A1 修正：未连接云端 AI 时前置拦截——不发图、不压缩、不调 OCR（与收题面板底部说明一致），
    // 只留本机预览，提示在下方补题面文字再识别。
    if (!hasApiKey()) {
      setParseError('未连接云端 AI：图片不会上传。请在下方补题面文字再识别（或直接手动输入）。');
      try {
        setImageUrl(await fileToDataUrl(file));
      } catch {
        /* 本机预览失败不影响补文字识别 */
      }
      return;
    }
    setBusy(kind);
    const startedAt = Date.now();
    try {
      const rawDataUrl = await fileToDataUrl(file);
      setImageUrl(rawDataUrl);
      // 1.2.0：真做多模态 OCR —— 压缩后把图片随请求发到云端模型
      const sendUrl = await compressImageDataUrl(rawDataUrl);
      await paintFrame();
      const extra = fallbackText.trim();
      const res = await aiParseQuestion({ text: extra, imageDataUrl: sendUrl });
      logAiRequest(
        kind === 'camera' ? '多模态 OCR 识别（拍照）' : '多模态 OCR 识别（相册）',
        res.ok ? 'deepseek-chat（图片输入）' : 'local',
        res.ok ? 'ok' : 'fallback',
        Date.now() - startedAt,
      );
      if (res.ok && res.data && res.data.stem.trim()) {
        const subj = mapSubject(res.data.subject);
        await loadSubject(subj ?? s.currentSubject).catch(() => undefined);
        const r = captureParsed({
          stem: res.data.stem,
          options: res.data.options,
          subject: subj,
          knowledge: res.data.knowledge,
          source: 'ocr',
          aiLabel: 'DeepSeek 多模态识别',
          confidence: res.data.confidence,
        });
        if (!r.ok) setParseError(r.error ?? '识别失败，请手动补题干。');
      } else {
        setParseError(
          res.ok
            ? '图片识别不确定或没读到题干，请在下方手动补题面文字再识别。'
            : `云端图片识别失败：${res.error ?? '未知原因'}。可在下方补题面文字再点「用这段文字识别」。`,
        );
      }
    } catch {
      setParseError('读取图片失败，请改用相册选择或手动输入。');
    } finally {
      setBusy(null);
    }
  };

  const onPaste = async () => {
    setBusy('clipboard');
    setParseError(null);
    try {
      const text = await readClipboardText();
      await parseTextRaw(text, 'clipboard');
    } catch {
      setBusy(null);
      setParseError('读取剪贴板失败，可在下方输入框长按粘贴后再识别。');
    }
  };

  const busyLabel = busy === 'camera' ? '拍照识别中（云端多模态 OCR）…' : busy === 'album' ? '相册识别中（云端多模态 OCR）…' : busy === 'clipboard' ? '读取剪贴板…' : null;

  return (
    <Sheet open={s.captureOpen} onClose={closeCapture} title="收一道不会的题">
      {s.captureNotice ? (
        <Note tone="info">{s.captureNotice}</Note>
      ) : null}

      <div className="capture-list">
        <button type="button" className="capture-option capture-option-demo" onClick={() => { closeCapture(); navigate('bank'); }}>
          <span className="capture-icon" aria-hidden="true">
            <BookPages size={22} />
          </span>
          <span className="capture-text">
            <span className="capture-title">从真题题库挑一道</span>
            <span className="capture-sub">去题库按知识点、卷别和难度检索真实题目</span>
          </span>
          <Chip tone="active">真题</Chip>
        </button>

        <button type="button" className="capture-option" onClick={() => { reset(); captureDemo(); }}>
          <span className="capture-icon" aria-hidden="true">
            <Lightbulb size={22} />
          </span>
          <span className="capture-text">
            <span className="capture-title">随机抽一道真题体验</span>
            <span className="capture-sub">用当前学科真题走一次完整收题流程</span>
          </span>
          <Chip>真题</Chip>
        </button>

        <button
          type="button"
          className={cx('capture-option', manualOpen && 'is-open')}
          onClick={() => { setManualOpen((v) => !v); setError(null); }}
          aria-expanded={manualOpen}
        >
          <span className="capture-icon" aria-hidden="true">
            <Keyboard size={22} />
          </span>
          <span className="capture-text">
            <span className="capture-title">手动输入</span>
            <span className="capture-sub">自己写题干、选项和正确答案</span>
          </span>
        </button>

        {manualOpen ? (
          <form
            className={cx('manual-form', shaking && 'shake')}
  onSubmit={(e) => {
              e.preventDefault();
              submitManual();
            }}
          >
            <div className="manual-options">
              <label className="field">
                <span className="label">学科</span>
                <select className="select" value={subject} onChange={(e) => setSubject(e.target.value as SubjectKey)}>
                  {SUBJECT_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {SUBJECT_SHORT[k]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span className="label">题干（可用 \( \) 写公式）</span>
              <textarea
                className="textarea"
                value={stem}
                onChange={(e) => setStem(e.target.value)}
                placeholder="例如：已知集合 P=\{x\mid -1<x<2\}，求 P 与 Q 的并集"
                rows={3}
                inputMode="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <div className="manual-options">
              {KEYS.map((k, i) => (
                <label className="field" key={k}>
                  <span className="label">选项 {k}</span>
                  <input
                    className="input"
                    value={options[i]}
                    inputMode="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => {
                      const next = [...options] as [string, string, string, string];
                      next[i] = e.target.value;
                      setOptions(next);
                    }}
                  />
                </label>
              ))}
            </div>
            <label className="field">
              <span className="label">正确答案</span>
              <select className="select" value={answer} onChange={(e) => setAnswer(e.target.value as OptionKey)}>
                {KEYS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <FieldError message={error} />
            <Button type="submit" block>
              进入识别确认
            </Button>
          </form>
        ) : null}

        <div className="capture-unavailable" role="group" aria-label="拍照 / 相册 / 粘贴收题">
          <button
            type="button"
            className="capture-option"
            disabled={busy !== null}
            onClick={() => cameraRef.current?.click()}
          >
            <span className="capture-icon" aria-hidden="true"><Camera size={20} /></span>
            <span className="capture-text">
              <span className="capture-title">拍照</span>
              <span className="capture-sub">{busy === 'camera' ? busyLabel : '走系统照片选择器：现拍或选一张题面图（Android 13+ 不直接开相机）'}</span>
            </span>
          </button>
          <button
            type="button"
            className="capture-option"
            disabled={busy !== null}
            onClick={() => albumRef.current?.click()}
          >
            <span className="capture-icon" aria-hidden="true"><ImageIcon size={20} /></span>
            <span className="capture-text">
              <span className="capture-title">相册 / 文件</span>
              <span className="capture-sub">{busy === 'album' ? busyLabel : '从相册（系统照片选择器）里选一张已有题面图'}</span>
            </span>
          </button>
          <button
            type="button"
            className="capture-option"
            disabled={busy !== null}
            onClick={() => void onPaste()}
          >
            <span className="capture-icon" aria-hidden="true"><ClipboardPaste size={20} /></span>
            <span className="capture-text">
              <span className="capture-title">粘贴</span>
              <span className="capture-sub">{busy === 'clipboard' ? busyLabel : '从剪贴板读取已复制的题目文字'}</span>
            </span>
          </button>
        </div>

        {imageUrl ? (
          <div
            className="capture-preview"
            aria-label="题面图片预览"
            style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, padding: 10, border: '1px solid var(--hairline)', borderRadius: 'var(--radius-compact)' }}
          >
            <img
              src={imageUrl}
              alt="题面预览"
              style={{ maxWidth: 96, maxHeight: 96, objectFit: 'contain', borderRadius: 'var(--radius-thumb)' }}
            />
            <Button variant="secondary" size="sm" onClick={() => albumRef.current?.click()}>
              重选图片
            </Button>
          </div>
        ) : null}

        {busyLabel ? <Note tone="info">{busyLabel}</Note> : null}
        {parseError ? <FieldError message={parseError} /> : null}

        {parseError || imageUrl ? (
          <form
            className="manual-form"
            onSubmit={(e) => {
              e.preventDefault();
              void parseTextRaw(fallbackText, 'ocr');
            }}
          >
            <label className="field">
              <span className="label">手动补题干 / 粘贴题目文字</span>
              <textarea
                className="textarea"
                value={fallbackText}
                onChange={(e) => setFallbackText(e.target.value)}
                placeholder="把题面文字贴在这里，或直接打字…"
                rows={3}
                inputMode="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <Button type="submit" block disabled={!fallbackText.trim() || busy !== null}>
              用这段文字识别
            </Button>
          </form>
        ) : null}

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            void onPickFile(e.target.files?.[0], 'camera');
            e.target.value = '';
          }}
        />
        <input
          ref={albumRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void onPickFile(e.target.files?.[0], 'album');
            e.target.value = '';
          }}
        />
      </div>

      <p className="caption capture-foot">选图后直接做云端多模态 OCR：图片压缩到长边 1600 的 JPEG 后随请求发往 api.deepseek.com 识别题干与选项（未连接云端 AI 时不发图，需在下方补题面文字再识别）。识别结果进「识别确认」页，可改可撤回；原图只留本机预览。</p>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ *
 * 识别中（模拟 800–1200ms）
 * ------------------------------------------------------------------ */

export function RecognizingPage() {
  return (
    <div className="page state-center" aria-live="polite">
      <div className="state-card card">
        <div className="state-icon is-busy" aria-hidden="true">
          <Loader2 size={28} className="spin" />
        </div>
        <h1 className="h2">正在识别这道题…</h1>
        <p className="lead">正在识别题目文字：图片或文本随请求发给 DeepSeek 多模态模型解析（未连接云端 AI 时走本地规则）；识别结果只进本机草稿，原图只留本机预览。</p>
        <div className="progress-track" role="progressbar" aria-label="识别进度" aria-valuemin={0} aria-valuemax={100}>
          <div className="progress-fill progress-indeterminate" />
        </div>
        <ul className="state-steps">
          <li>读取题面文字</li>
          <li>识别选项与公式</li>
          <li>准备让你核对</li>
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * P03 · 识别确认（可编辑 + LaTeX 预览）
 * ------------------------------------------------------------------ */

export function ReviewConfirmPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const d = s.draft;
  const [error, setError] = useState<string | null>(null);

  if (!d) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">还没有待确认的题目</h1>
          <p className="lead">先收一道不会的题，识别结果会出现在这里。</p>
          <Button onClick={() => navigate('today')}>回到今日</Button>
        </div>
      </div>
    );
  }

  const stemEmpty = !d.stemMd.trim();
  const optionEmpty = d.options.some((o) => !o.textMd.trim());
  const stemError = stemEmpty ? 'E_STEM_EMPTY：题干不能为空。补上题目文字后再确认。' : null;
  const optionError = optionEmpty ? 'E_NO_OPTION：选项文字不完整，先补全 4 个选项。' : null;
  const twoCol = layout !== 'phone';

  const setOption = (idx: number, text: string) => {
    const cur = d.options[idx];
    // 显示时去掉整串包裹的 $...$，保存时若原来是公式则补回
    const wasMath = /^\$[^$]+\$$/.test(cur.textMd);
    const next = wasMath && text.trim() ? `$${text}$` : text;
    const options: Option[] = d.options.map((o, i) => (i === idx ? { ...o, textMd: next } : o));
    updateDraft({ options });
  };
  const shownOption = (text: string) => {
    const m = /^\$([^$]+)\$$/.exec(text);
    return m ? m[1] : text;
  };

  const onConfirm = () => {
    const r = confirmDraftQuestion();
    if (!r.ok) setError(r.error ?? '请检查输入');
  };

  return (
    <div className="page page-confirm">
      <header className="page-head">
        <button type="button" className="link-btn back-link" onClick={retakeCapture}>
          <ArrowLeft size={16} aria-hidden="true" />
          重拍 / 重新选
        </button>
        <h1 className="h1 page-h1">先核对一下识别结果</h1>
        <p className="lead">“原图、题干、选项、答案”都是可直接改的草稿。哪里不对就改哪里，确认后再入库。</p>
        <div className="meta-line">
          <Chip tone="pending">题目草稿 · 待你核对</Chip>
          {d.aiLabel ? <Chip>{d.aiLabel}</Chip> : null}
          <span className="muted">真题由题库带入，手动 / 识别录入的题目先核对再入库</span>
        </div>
      </header>

      <div className={cx('confirm-grid', twoCol && 'is-two-col')}>
        <section className="confirm-source" aria-label="原图缩略">
          <h2 className="section-title">题目预览</h2>
          <div className="paper-thumb" role="img" aria-label="题目预览">
            <div className="paper-tape" aria-hidden="true" />
            <div className="paper-line paper-no">7.</div>
            <div className="paper-line paper-stem">
              <MathText text={d.stemMd || '（题干为空）'} />
            </div>
            <div className="paper-options">
              {d.options.map((o) => (
                <div key={o.key} className="paper-opt">
                  {o.key}. <MathText text={o.textMd || '　'} />
                </div>
              ))}
            </div>
            <div className="paper-stamp">按当前草稿绘制的预览</div>
          </div>
          <p className="caption">这里是按草稿文字生成的题目预览；拍照或相册选的原图不在此展示。</p>
        </section>

        <section className="confirm-form" aria-label="编辑识别结果">
          <label className="field">
            <span className="label">题干（可用 $...$ 写 LaTeX 公式）</span>
            <textarea
              className={cx('textarea', stemEmpty && 'is-error')}
              value={d.stemMd}
              onChange={(e) => updateDraft({ stemMd: e.target.value })}
              rows={3}
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={stemEmpty}
            />
            <FieldError message={stemError} />
          </label>

          <div className="preview-box" aria-live="polite">
            <div className="preview-label">渲染预览</div>
            <div className="preview-stem">
              <MathText text={d.stemMd || '（题干预览）'} />
            </div>
            <ul className="preview-options">
              {d.options.map((o) => (
                <li key={o.key} className={cx(o.key === d.answerKey && 'is-answer')}>
                  <span className="preview-key">{o.key}</span>
                  <MathText text={o.textMd || '（空）'} />
                  {o.key === d.answerKey ? <span className="preview-answer-tag">答案</span> : null}
                </li>
              ))}
            </ul>
          </div>

          <div className="confirm-options">
            {d.options.map((o, i) => (
              <label className="field" key={o.key}>
                <span className="label">选项 {o.key}</span>
                <input
                  className={cx('input', !o.textMd.trim() && 'is-error')}
                  value={shownOption(o.textMd)}
                  inputMode="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
  onKeyDown={(e) => {
                    if (e.key === 'Enter') onConfirm();
                  }}
                  onChange={(e) => setOption(i, e.target.value)}
                  aria-invalid={!o.textMd.trim()}
                />
              </label>
            ))}
          </div>
          <FieldError message={optionError} />

          <div className="confirm-selects">
            <label className="field">
              <span className="label">正确答案</span>
              <select className="select" value={d.answerKey} onChange={(e) => updateDraft({ answerKey: e.target.value as OptionKey })}>
                {KEYS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">我的作答</span>
              <select
                className="select"
                value={d.myAnswerKey}
                onChange={(e) => updateDraft({ myAnswerKey: e.target.value as OptionKey | 'none' })}
              >
                {KEYS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
                <option value="none">未作答</option>
              </select>
            </label>
          </div>

          <FieldError message={error} />

          <div className="form-actions">
            <Button onClick={onConfirm} disabled={stemEmpty || optionEmpty} icon={<Check size={18} aria-hidden="true" />}>
              题目没问题
            </Button>
            <Button variant="secondary" onClick={saveDraftLater}>
              保存草稿，稍后再说
            </Button>
          </div>
          <p className="caption">
            识别结果是草稿：真题库题目原样带入；拍照 / 相册 / 剪贴板来的文字经 AI 或本地规则解析后，也先核对再入库。
          </p>
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * E02 · 低置信度识别
 * ------------------------------------------------------------------ */

export function E02Page() {
  const s = useApp();
  const d = s.draft;
  const [text, setText] = useState(d?.stemMd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFixText = async () => {
    const raw = text.trim();
    if (!raw) {
      setError('先补一句题干文字再继续。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await aiParseQuestion({ text: raw });
      if (res.ok && res.data && res.data.stem.trim()) {
        const subj = mapSubject(res.data.subject);
        await loadSubject(subj ?? s.currentSubject).catch(() => undefined);
        const r = captureParsed({
          stem: res.data.stem,
          options: res.data.options,
          subject: subj,
          knowledge: res.data.knowledge,
          source: 'clipboard',
          aiLabel: res.mode === 'deepseek' ? 'DeepSeek 已连' : '本地规则',
          confidence: 'high',
        });
        if (!r.ok) setError(r.error ?? '识别失败，请再补全文字。');
      } else {
        const local = localParseText(raw);
        if (!local.stem.trim()) {
          setError('没读到题干，请再补全文字。');
          return;
        }
        captureParsed({
          stem: local.stem,
          options: local.options,
          source: 'clipboard',
          aiLabel: '本地规则',
          confidence: 'high',
        });
      }
    } finally {
      // 1.2.0-A1 修正：busy 放 finally，任何分支 / 抛错都复位，不卡「识别中…」
      setBusy(false);
    }
  };

  return (
    <div className="page state-center">
      <div className="state-card card">
        <div className="state-icon" aria-hidden="true">
          <RefreshCw size={26} />
        </div>
        <h1 className="h2">这道题识别得不够确定</h1>
        <p className="lead">
          识别置信度偏低，为避免把错题记错，先不入库。你可以把题面文字补全后再识别，或直接带着当前草稿去核对。
        </p>
        <label className="field" style={{ textAlign: 'left' }}>
          <span className="label">题干 / 题面文字（可粘贴）</span>
          <textarea
            className="textarea"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            placeholder="把题面文字贴在这里…"
            inputMode="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <FieldError message={error} />
        <div className="state-actions">
          <Button onClick={() => void onFixText()} disabled={busy || !text.trim()}>
            {busy ? '识别中…' : '用这段文字再识别'}
          </Button>
          <Button variant="secondary" onClick={retryFromE02}>
            手动修正草稿
          </Button>
        </div>
        <p className="caption">带着当前草稿去可编辑的识别确认页；重拍会回到收题面板。</p>
        <div className="state-actions">
          <Button variant="secondary" onClick={retakeCapture}>重拍 / 重新选</Button>
        </div>
        <button type="button" className="link-btn" onClick={backToToday}>
          <ArrowLeft size={15} aria-hidden="true" />
          先返回今日
        </button>
      </div>
    </div>
  );
}