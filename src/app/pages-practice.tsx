import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Keyboard,
  Lightbulb,
  Pencil,
  SkipForward,
  XCircle,
} from '../ui/icons';
import {
  backToToday,
  exitPractice,
  finishSummary,
  getMistake,
  getQuickSize,
  goNextInSession,
  humanDate,
  isFocusFull,
  isSubjectiveQuestion,
  kpDisplayName,
  rateAndFinalize,
  quickPracticeCapacity,
  rateSelf,
  resolveQuickSize,
  selectOption,
  setItemAnswer,
  setItemDraft,
  setItemDraftInk,
  setItemInk,
  setItemInkMode,
  skipDueItem,
  startQuickPractice,
  toggleFocusFull,
  startVariantSession,
  submitAnswer,
  submitSubjectiveAnswer,
  today,
  useApp,
  useHint,
} from '../state/store';
import { MASTERY_LABEL, MASTERY_TONE, RECALL_LABEL, RESULT_LABEL } from '../domain/types';
import type { OptionKey, Question, SelfRating } from '../domain/types';
import { learningDay } from '../domain/schedule';
import { Button, Chip, FieldError, MockTag, Note, StatusChip, cx } from '../ui/components';
import { HandwritingBoard } from '../ui/HandwritingBoard';
import { MathText, QuestionTitle } from '../ui/RichText';
import { EmptyArt } from '../ui/Artwork';
import type { LayoutMode } from './layout';

const RATING_OPTIONS: Array<{ value: SelfRating; label: string; sub: string }> = [
  { value: 'sure', label: '真会了', sub: '下次遇到能独立做对' },
  { value: 'unsure', label: '还犹豫', sub: '做对了，但心里没底' },
  { value: 'no', label: '不会', sub: '靠猜或没思路' },
];

const HINT_LABELS = ['给我一点方向', '方法提示', '关键一步'];

/** 作答会话已用时长：mm:ss（满 1 小时走 h:mm:ss）；纯展示，不写入学习记录。 */
function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * 1.2.0-9 材料题：练习页题干上方的材料区（阅读材料 / 完形 / 七选五 / 短文改错 / 文言文 / 现代文）。
 * 默认可读高度内滚动（长文不挤压选项）；可一键展开全文 / 收起；同篇多题共用一个 component key，展开状态跟随整篇。
 */
function PassagePanel({ passage, label, groupNote }: { passage: string; label: string; groupNote?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={cx('q-passage', open && 'is-open')} aria-label={label} data-q-passage="1">
      <div className="q-passage-head">
        <span className="q-passage-label">{label}</span>
        {groupNote ? <span className="q-passage-note">{groupNote}</span> : null}
        <button
          type="button"
          className="q-passage-toggle"
          aria-expanded={open}
          data-passage-toggle="1"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? '收起材料' : '展开全文'}
        </button>
      </div>
      <div className="q-passage-body" data-passage-body="1">
        <div className="q-passage-text">
          <MathText text={passage} />
        </div>
      </div>
    </section>
  );
}

/** 数字滚动：0 → value 缓出（520ms），用于小结页统计数字 */
function CountNum({ value }: { value: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!(value > 0)) {
      setN(0);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const dur = 520;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      setN(Math.round(value * e));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{n}</>;
}

export function PracticePage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const session = s.session;
  const focusFull = isFocusFull(session);
  const [error, setError] = useState<string | null>(null);
  /* 1.2.0-12 2.1 手写板放大 / 收起 + 视口高度跟踪（按题型给作答空间） */
  const [inkExpanded, setInkExpanded] = useState(false);
  /* 1.2.1 草稿区手写 / 键盘切换：平板与宽屏默认手写，手机默认键盘 */
  const [draftMode, setDraftMode] = useState<'pen' | 'type'>(() => (layout === 'compact' ? 'type' : 'pen'));
  /* W1：展开态顶部题干摘要条（可展开全文 / 收起为两行），换题复位 */
  const [stemOpen, setStemOpen] = useState(false);
  const [vh, setVh] = useState<number>(() => (typeof window !== 'undefined' ? window.innerHeight : 800));
  /* 作答会话已用时长：基于 session.startedAt 每秒刷新；纯展示，不改 studyTime、不写网络/存储 */
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const base = Number(session?.startedAt);
    const tick = () => {
      setElapsed(Number.isFinite(base) && base > 0 ? Math.max(0, Date.now() - base) : 0);
    };
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [session?.startedAt]);
  useEffect(() => {
    const on = () => setVh(window.innerHeight);
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  const curQid = session ? session.items[session.index]?.questionId : '';
  useEffect(() => {
    setInkExpanded(false);
    setStemOpen(false);
  }, [curQid, session?.index]);
  // 专注全屏：Esc 退出（可选快捷键）；关闭后会话内可再次从头部按钮进入
  useEffect(() => {
    if (!focusFull) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggleFocusFull();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusFull]);

  /* r10：答对 / 答错反馈落点喷庆祝 burst（prev 快照去重 StrictMode 双跑；reduce-motion 下 celebrate 内部静默） */
  const prevFeedback = useRef<{ qid: string; submitted: boolean }>({ qid: '', submitted: false });
  useEffect(() => {
    if (!session) return;
    const item0 = session.items[session.index];
    const q0 = s.questions[item0?.questionId];
    if (!item0 || !q0) return;
    const submitted = item0.submitted;
    const correct = item0.judged ? item0.judged.correct : item0.selected === q0.answerKey;
    const prev = prevFeedback.current;
    if (submitted && !prev.submitted && prev.qid !== item0.questionId) {
      const w = window as unknown as {
        __recurR10?: { celebrate: (kind: string, target?: Element) => void };
      };
      if (correct) {
        const el = document.querySelector('.feedback-banner.is-correct, .option.is-correct');
        w.__recurR10?.celebrate('correct', el ?? undefined);
      } else if (!isSubjectiveQuestion(q0) || item0.judged) {
        const el = document.querySelector('.feedback-banner.is-wrong, .option.is-wrong');
        w.__recurR10?.celebrate('mistake', el ?? undefined);
      }
    }
    prevFeedback.current = { qid: item0.questionId, submitted };
  }, [session, s.questions]);

  if (!session) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">现在没有进行中的练习</h1>
          <p className="lead">点「练习」或今日页的「一键练习」就能直接开一组。</p>
          <Button onClick={backToToday}>回到今日</Button>
          <EmptyArt kind="practice" alt="" className="empty-art" />
        </div>
      </div>
    );
  }
  const item = session.items[session.index];
  const q: Question | undefined = s.questions[item.questionId];
  const m = getMistake(item.mistakeId);
  if (!q) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">这道题的数据找不到了</h1>
          <Button onClick={exitPractice}>回到今日</Button>
        </div>
      </div>
    );
  }

  const compact = layout === 'compact';
  const twoCol = layout === 'win' || layout === 'tablet-h' || compact;
  const isLast = session.index === session.items.length - 1;
  // 1.2.0-9 同篇材料题组信息：本篇共几题 / 当前第几题
  const samePassage = q.passageKey
    ? [...new Set(session.items.map((it) => s.questions[it.questionId]).filter((x): x is Question => Boolean(x && x.passageKey === q.passageKey && x.passage)).map((x) => x.id))]
    : [];
  const passageNote = q.passageKey && samePassage.length > 1
    ? `本篇共 ${samePassage.length} 题 · 第 ${samePassage.indexOf(q.id) + 1} 题${q.questionNo != null ? `（原题号 ${q.questionNo}）` : ''}`
    : undefined;
  const subjective = isSubjectiveQuestion(q);
  /** 1.2.0-12 主观题作答方式：平板 / 宽屏默认手写板（手写笔优先），手机默认键盘；可随时切换 */
  const inkMode: 'type' | 'pen' = item.inkMode ?? (compact ? 'type' : 'pen');
  /* 1.2.0-12 2.1 按题型给作答空间：计算 / 解答 / 证明 / 写作 → 大；填空 / 改错 / 简答 → 中；其余 → 标准 */
  const qKind = `${q.type || ''} ${q.typeLabel || ''}`;
  const bigWork = /calc|calculation|解答|计算|证明|proof|writing|书面表达|作文|essay|翻译|translation/i.test(qKind);
  const midWork = !bigWork && /short|简答|分析|问答|fill|填空|error|改错/i.test(qKind);
  const tabletish = layout === 'win' || layout === 'tablet-h' || layout === 'tablet-v';
  const boardBase = compact ? (bigWork ? 240 : midWork ? 200 : 170) : bigWork ? (tabletish ? 440 : 280) : midWork ? (tabletish ? 320 : 220) : tabletish ? 280 : 200;
  const boardHeight = inkExpanded ? Math.max(boardBase, Math.round(vh * (compact ? 0.68 : 0.72))) : boardBase;
  const areaRows = bigWork ? (compact ? 4 : inkMode === 'pen' ? 3 : 10) : compact ? 3 : inkMode === 'pen' ? 2 : 6;
  const hasInk = Boolean(item.inkDataUrl && item.inkDataUrl.startsWith('data:image/'));
  const canSubmitSubjective = Boolean(item.answerText.trim() || hasInk);
  const correct = item.judged ? item.judged.correct : item.selected === q.answerKey;
  const submitted = item.submitted;
  const finalized = item.finalized;
  const judging = item.judgePending;

  /** 1.2.0-12 2.1 放大 / 收起画板：放大到约 72vh 演算，并滚到画板顶部保证工具条可见 */
  const toggleInkExpand = () => {
    setInkExpanded((v) => {
      const next = !v;
      window.setTimeout(() => {
        const el = document.querySelector('.subjective-wrap');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 90);
      return next;
    });
  };

  const onSubmit = async () => {
    if (subjective) {
      const r = await submitSubjectiveAnswer();
      if (!r.ok) setError(r.error ?? '请先在作答区写下答案');
      else setError(null);
    } else {
      const r = submitAnswer();
      if (!r.ok) setError(r.error ?? '请先选择一个答案');
      else setError(null);
    }
  };

  const onRate = (r: SelfRating) => {
    const res = rateAndFinalize(r);
    if (!res.ok) setError(res.error ?? '先提交答案');
  };

  const hintsBlock = (
    <div className="hints-block">
      <div className="hints-head">
        <Lightbulb size={17} aria-hidden="true" />
        <span>需要一点提示吗？</span>
      </div>
      {q.hints.map((h, i) => {
        const used = item.hintsUsed.includes((i + 1) as 1 | 2 | 3);
        const canOpen = !submitted && (i === 0 || item.hintsUsed.includes(i as 1 | 2 | 3));
        return (
          <div className={cx('hint-item', used && 'is-open')} key={i}>
            <button
              type="button"
              className="hint-toggle"
              disabled={!canOpen}
              aria-expanded={used}
              onClick={() => useHint((i + 1) as 1 | 2 | 3)}
            >
              <span className="hint-no">{i + 1}</span>
              <span>{HINT_LABELS[i]}</span>
              {used ? <span className="hint-used">已查看</span> : canOpen ? <span className="hint-open">点开</span> : <span className="hint-locked">先看上一级</span>}
            </button>
            {used ? (
              <div className="hint-body">
                <MathText text={h} />
              </div>
            ) : null}
          </div>
        );
      })}
      {item.usedHint && !submitted ? (
        <p className="hint-note">已用提示：这道题会记为“辅助完成”，不计独立做对——但不算答错。</p>
      ) : null}
    </div>
  );

  const draftBlock = (
    <div className="field draft-field draft-workbench" data-draft-workbench="1">
      <div className="draft-head">
        <span className="label">草稿（不参与评分，只留在本机）</span>
        <div className="ink-mode draft-mode" role="tablist" aria-label="草稿方式">
          <button
            type="button"
            role="tab"
            aria-selected={draftMode === 'pen'}
            className={cx('ink-mode-btn', draftMode === 'pen' && 'is-on')}
            data-draft-mode="pen"
            disabled={submitted}
            onClick={() => setDraftMode('pen')}
          >
            <Pencil size={15} aria-hidden="true" />
            手写
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={draftMode === 'type'}
            className={cx('ink-mode-btn', draftMode === 'type' && 'is-on')}
            data-draft-mode="type"
            disabled={submitted}
            onClick={() => setDraftMode('type')}
          >
            <Keyboard size={15} aria-hidden="true" />
            键盘
          </button>
        </div>
      </div>
      {draftMode === 'pen' ? (
        <div className="draft-ink-panel" data-draft-ink="1">
          <HandwritingBoard
            key={`draft-${item.questionId}-${session.index}`}
            value={item.draftInkDataUrl ?? ''}
            onChange={setItemDraftInk}
            disabled={submitted}
            height={compact ? 260 : Math.max(400, Math.min(560, Math.round(vh * 0.46)))}
            fingerByDefault
          />
          <p className="caption draft-hint">手写草稿只留在本机，不参与评分；需要打字时切到「键盘」，两边内容都会保留。</p>
        </div>
      ) : (
        <textarea
          className="textarea draft-textarea"
          value={item.draftText}
          onChange={(e) => setItemDraft(e.target.value)}
          placeholder="在这里写演算过程…"
          rows={compact ? 7 : 14}
          disabled={submitted}
        />
      )}
    </div>
  );

  return (
    <div
      className={cx('page page-practice', twoCol && 'is-two-col', compact && 'is-compact', inkExpanded && 'is-ink-expanded')}
      data-practice-state={submitted ? (finalized ? 'review' : 'submitted') : 'answering'}
    >
      <header className="practice-top">
        <button type="button" className="link-btn" onClick={exitPractice}>
          <ArrowLeft size={16} aria-hidden="true" />
          退出练习
        </button>
        <button
          type="button"
          className="link-btn"
          data-focus-full-toggle="1"
          aria-label={focusFull ? '退出专注全屏' : '进入专注全屏'}
          onClick={toggleFocusFull}
        >
          {focusFull ? '退出全屏' : '专注全屏'}
        </button>
        <div className="practice-title">
          <span className="practice-name">{session.title}</span>
          <span className="practice-sub">{session.subtitle}</span>
        </div>
        <div className="practice-meta">
          <span className="progress-pill" aria-label={`第 ${session.index + 1} 题，共 ${session.items.length} 题`}>
            {session.index + 1} / {session.items.length}
          </span>
          <span className="practice-timer" data-practice-timer="1" aria-label={`已用 ${formatElapsed(elapsed)}`}>
            <Clock size={14} aria-hidden="true" />
            {formatElapsed(elapsed)}
          </span>
          {/* U1-04：重载 / 返回会恢复上次会话；已提交或已定级的题是只读回看态，顶栏要明确标出来，
              不能让人误以为「画板 / 选项坏了」。未定级的还能自评，措辞区分两档。 */}
          {submitted ? (
            <span className={cx('chip', finalized ? 'tone-eliminated' : 'tone-pending')} data-practice-state-chip="1">
              {finalized ? '已作答 · 回顾（只读）' : '已提交 · 待自评（不可改答案）'}
            </span>
          ) : null}
          {session.kind === 'variant' ? <MockTag>真题同类 · 已校验</MockTag> : null}
          {session.kind === 'due' ? <Chip tone="active">到期复习 · 不露历史答案</Chip> : null}
          {session.kind === 'quick' ? (
            item.context === 'due_review' ? <Chip tone="active">到期错题 · 计入进度</Chip> : <Chip>真题 · 只记作答</Chip>
          ) : null}
          {session.kind === 'extra' || session.kind === 'capture' || session.kind === 'custom' ? <Chip>不计进度</Chip> : null}
        </div>
        {/* 横屏紧凑（844×390）：提交放顶栏，避免吸底条遮挡选项与提示 */}
        {compact && !submitted ? (
          <Button size="sm" onClick={onSubmit} disabled={subjective ? judging || !canSubmitSubjective : !item.selected}>
            提交答案
          </Button>
        ) : null}
      </header>

      <div
        className="practice-progress"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={session.items.length}
        aria-valuenow={session.index + 1}
        aria-label={`练习进度：第 ${session.index + 1} 题，共 ${session.items.length} 题`}
      >
        <div className="bar-fill" style={{ width: '100%', transform: `scaleX(${(session.index + 1) / session.items.length})` }} />
      </div>

      <div className="practice-grid">
        <main className="practice-main card" aria-label="题目">
          <div className="q-chips">
            <Chip>{q.typeLabel || q.type}</Chip>
            <Chip>{q.difficulty}</Chip>
            {q.changeAxis !== '原题' && q.changeAxis !== '到期复习' ? <Chip tone="active">{q.changeAxis}</Chip> : null}
            <Chip>{kpDisplayName(q)}</Chip>
          </div>
          {q.passage ? (
            <PassagePanel
              key={q.passageKey || q.id}
              passage={q.passage}
              label={`${q.typeLabel || q.module || '阅读'}材料`}
              groupNote={passageNote}
            />
          ) : null}
          <h1 className="q-stem">
            <MathText text={q.stemMd} />
          </h1>

          {!subjective ? (
            <div className="options" role="radiogroup" aria-label="选项">
              {q.options.map((o) => {
                const selected = item.selected === o.key;
                const showCorrect = submitted && o.key === q.answerKey;
                const showWrong = submitted && selected && o.key !== q.answerKey;
                return (
                  <button
                    key={o.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={submitted}
                    className={cx('option', selected && !submitted && 'is-selected', showCorrect && 'is-correct', showWrong && 'is-wrong')}
                    onClick={() => selectOption(o.key as OptionKey)}
                  >
                    <span className="option-key" aria-hidden="true">
                      {o.key}
                    </span>
                    <span className="option-text">
                      <MathText text={o.textMd} />
                    </span>
                    {showCorrect ? <span className="option-tag">正确答案</span> : null}
                    {showWrong ? <span className="option-tag is-wrong">你的选择</span> : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className={cx('subjective-wrap', inkExpanded && 'is-expanded')} data-ink-mode-now={inkMode} data-ink-expanded={inkExpanded ? '1' : '0'} data-board-kind={bigWork ? 'big' : midWork ? 'mid' : 'small'}>
              {/* 1.2.0-12 手写板 / 键盘 切换（手写 + 文字可共存） */}
              <div className="ink-mode-row">
              <div className="ink-mode" role="tablist" aria-label="作答方式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={inkMode === 'pen'}
                  className={cx('ink-mode-btn', inkMode === 'pen' && 'is-on')}
                  data-ink-mode="pen"
                  disabled={submitted}
                  onClick={() => setItemInkMode('pen')}
                >
                  <Pencil size={16} aria-hidden="true" />
                  手写板
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inkMode === 'type'}
                  className={cx('ink-mode-btn', inkMode === 'type' && 'is-on')}
                  data-ink-mode="type"
                  disabled={submitted}
                  onClick={() => setItemInkMode('type')}
                >
                  <Keyboard size={16} aria-hidden="true" />
                  键盘
                </button>
              </div>
              {inkMode === 'pen' ? (
                <button
                  type="button"
                  className={cx('ink-expand-btn', inkExpanded && 'is-on')}
                  data-ink-expand="1"
                  aria-pressed={inkExpanded}
                  aria-label={inkExpanded ? '收起画板' : '放大画板'}
                  disabled={submitted}
                  onClick={toggleInkExpand}
                >
                  {inkExpanded ? '收起画板' : '放大画板'}
                </button>
              ) : null}
              </div>
              <div className={cx('ink-panel', inkMode !== 'pen' && 'is-hidden', inkExpanded && 'is-expanded')} data-ink-panel="1">
                <HandwritingBoard
                  key={`${item.questionId}-${session.index}`}
                  value={item.inkDataUrl ?? ''}
                  onChange={setItemInk}
                  disabled={submitted}
                  height={boardHeight}
                />
              </div>
              <label className="field subjective-field">
                <span className="label">
                  {inkMode === 'pen' ? '补充文字（可选：手写 + 打字可以一起交）' : '作答 / 演算区'}
                </span>
                <textarea
                  className="textarea"
                  value={item.answerText}
                  onChange={(e) => setItemAnswer(e.target.value)}
                  placeholder={inkMode === 'pen' ? '也可以在这里补一句结论或说明…' : '在这里写答案或演算过程…'}
                  rows={areaRows}
                  inputMode="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={submitted}
                />
              </label>
            </div>
          )}

          {!submitted ? (
            <div className="practice-actions">
              <FieldError message={error} />
              {subjective ? (
                <div className="practice-cta">
                  <Button onClick={onSubmit} disabled={judging || !canSubmitSubjective}>
                    {judging ? '判定中…' : '提交答案'}
                  </Button>
                  {!canSubmitSubjective ? (
                    <span className="caption">先在作答区写下答案（手写板写几笔，或用键盘输入），才能提交。</span>
                  ) : inkMode === 'pen' && hasInk ? (
                    <span className="caption">手写图已保存为作答；也可以补一段文字一起交。</span>
                  ) : null}
                </div>
              ) : layout !== 'phone' && !compact ? (
                <div className="practice-cta">
                  <Button onClick={onSubmit} disabled={!item.selected}>
                    提交答案
                  </Button>
                  {!item.selected ? <span className="caption">先选一个答案，才能提交。</span> : null}
                </div>
              ) : !item.selected ? (
                <span className="caption">先选一个答案，才能提交。</span>
              ) : null}
            </div>
          ) : null}

          {submitted ? (
            <section className="feedback" aria-live="polite" aria-label="作答反馈">
              {subjective && !item.judged ? (
                <div className={cx('feedback-banner', 'is-neutral')}>
                  <div>
                    <div className="feedback-title">已提交，请先自评结果</div>
                    <div className="feedback-sub">未连接云端 AI，本次由你自己判断对错；结果会记入错题与掌握度。</div>
                  </div>
                </div>
              ) : (
                <div className={cx('feedback-banner', correct ? 'is-correct' : 'is-wrong')}>
                  {correct ? <CheckCircle2 size={22} aria-hidden="true" /> : <XCircle size={22} aria-hidden="true" />}
                  <div>
                    <div className="feedback-title">
                      {subjective
                        ? item.judged?.source === 'ai'
                          ? correct
                            ? 'AI 判定：答对了'
                            : 'AI 判定：答错了'
                          : correct
                            ? '自评：我算对了'
                            : '自评：没算对'
                        : correct
                          ? item.usedHint
                            ? '答对了，这次用了提示'
                            : '答对了'
                          : '答错了，先别急'}
                    </div>
                    <div className="feedback-sub">
                      {subjective && item.judged?.reason
                        ? item.judged.reason
                        : correct
                          ? item.usedHint
                            ? '用了提示的答对，记为“辅助完成”，不计独立做对。'
                            : '先完成下面的自评，系统再按你的真实感受记录。'
                          : '看一下解析和易错提醒，再按真实感受自评。'}
                    </div>
                  </div>
                </div>
              )}

              {q.passage ? (
                <button
                  type="button"
                  className="link-btn passage-back"
                  data-passage-back="1"
                  onClick={() => document.querySelector('.q-passage')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  ↑ 回看材料
                </button>
              ) : null}

              {/* 1.2.0-12 结果页回看手写作答成图 */}
              {hasInk ? (
                <figure className="ink-answer" data-ink-answer="1">
                  <figcaption className="caption">你的手写作答（已随作答记录保存，点图可放大 / 收起）</figcaption>
                  <img
                    src={item.inkDataUrl}
                    alt="手写作答"
                    className="ink-answer-img"
                    data-ink-answer-img="1"
                    onClick={(e) => e.currentTarget.classList.toggle('is-full')}
                  />
                </figure>
              ) : null}

              <div className="answer-line">
                {subjective ? (
                  <>
                    <span>
                      参考答案：<strong className="answer-strong" data-answer-md="1"><MathText text={q.answerMd || '—'} /></strong>
                    </span>
                    <span>
                      你的作答：
                      <strong>
                        {item.inkDataUrl ? '✍ 手写（见上方手写图）' : ''}
                        {item.inkDataUrl && item.answerText.trim() ? ' ＋ ' : ''}
                        {item.answerText || (item.inkDataUrl ? '' : '未作答')}
                      </strong>
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      正确答案：<strong>{q.answerKey}</strong>
                    </span>
                    <span>
                      你的作答：<strong>{item.selected}</strong>
                    </span>
                  </>
                )}
                {item.usedHint ? <span>用了提示</span> : <span>未用提示</span>}
              </div>

              {!correct ? (
                <div className="direction-box">
                  <div className="direction-title">
                    <Lightbulb size={16} aria-hidden="true" /> 方向提示
                  </div>
                  <div>
                    <MathText text={q.hints[0]} />
                  </div>
                </div>
              ) : null}

              <div className="explain-block">
                <h2 className="section-title">分步解析</h2>
                <ol className="explain-list">
                  {q.explanationMd.map((line, i) => (
                    <li key={i}>
                      <MathText text={line} />
                    </li>
                  ))}
                </ol>
              </div>

              {q.pitfall ? (
                <div className="pitfall-box">
                  <div className="pitfall-title">易错提醒</div>
                  <div>
                    <MathText text={q.pitfall} />
                  </div>
                </div>
              ) : null}

              {subjective && !item.judged ? (
                <div className="rating-block">
                  <h2 className="section-title">这次算对了吗？</h2>
                  <p className="caption">自评（未连接 AI）：结果同样会记入错题与掌握度。</p>
                  <div className="rating-grid" role="radiogroup" aria-label="自评对错">
                    <button
                      type="button"
                      className="rating-btn"
                      disabled={finalized}
                      onClick={() => rateSelf(true)}
                    >
                      <span className="rating-label">我算对了</span>
                      <span className="rating-sub">答案对得上</span>
                    </button>
                    <button
                      type="button"
                      className="rating-btn"
                      disabled={finalized}
                      onClick={() => rateSelf(false)}
                    >
                      <span className="rating-label">没算对</span>
                      <span className="rating-sub">思路或结果有误</span>
                    </button>
                  </div>
                  <FieldError message={error} />
                </div>
              ) : (
                <div className="rating-block">
                  <h2 className="section-title">这一步，你觉得自己算真会了吗？</h2>
                  <p className="caption">必须自己选一个（不可跳过）。只有“独立做对 + 真会了”才计掌握进度。</p>
                  <div className="rating-grid" role="radiogroup" aria-label="自评">
                    {RATING_OPTIONS.map((ro) => (
                      <button
                        key={ro.value}
                        type="button"
                        role="radio"
                        aria-checked={item.rating === ro.value}
                        disabled={finalized}
                        className={cx('rating-btn', item.rating === ro.value && 'is-selected')}
                        onClick={() => onRate(ro.value)}
                      >
                        <span className="rating-label">{ro.label}</span>
                        <span className="rating-sub">{ro.sub}</span>
                      </button>
                    ))}
                  </div>
                  <FieldError message={error} />
                </div>
              )}

              {finalized ? (
                <>
                  <Note tone={item.result === 'independent' ? 'ok' : item.result === 'assisted' ? 'warn' : 'info'}>
                    <strong>{RESULT_LABEL[item.result ?? 'assisted']}</strong>
                    ：{item.note}
                  </Note>
                  <div className="feedback-next">
                    <Button onClick={() => goNextInSession()} icon={<ArrowRight size={18} aria-hidden="true" />}>
                      {isLast ? (session.kind === 'due' ? '查看复习小结' : '查看本次小结') : '下一题'}
                    </Button>
                  </div>
                </>
              ) : null}
            </section>
          ) : null}
        </main>

        {/* W1：展开态顶部题干摘要条（sticky）。完整题干全文在 .ink-stem-bar-text，
            默认收起两行，可一键展开全文；原 .q-stem 不做省略。 */}
        {inkExpanded ? (
          <div className={cx('ink-stem-bar', stemOpen && 'is-open')} data-stem-bar="1">
            <div className="ink-stem-bar-head">
              <span className="ink-stem-bar-label">当前题干</span>
              <div className="ink-stem-actions">
                <button
                  type="button"
                  className="ink-stem-toggle"
                  data-stem-toggle="1"
                  aria-expanded={stemOpen}
                  onClick={() => setStemOpen((v) => !v)}
                >
                  {stemOpen ? '收起题干' : '展开题干'}
                </button>
                {/* 展开态沉浸演算时画板占满首屏，原「提交答案」落到首屏之下；摘要条吸顶常驻一个提交入口（U1-01） */}
                {!submitted ? (
                  <Button
                    size="sm"
                    className="ink-stem-submit"
                    data-stem-submit="1"
                    onClick={onSubmit}
                    disabled={subjective ? judging || !canSubmitSubjective : !item.selected}
                  >
                    {judging ? '判定中…' : '提交答案'}
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="ink-stem-bar-text" data-stem-text="1">
              <MathText text={q.stemMd} />
            </div>
          </div>
        ) : null}

        <aside className="practice-side" aria-label="草稿与提示">
          {submitted ? (
            <>
              {draftBlock}
              <div className="card side-note">
                <div className="caption">这一题的状态</div>
                {m ? (
                  <>
                    <div className="side-line">
                      <StatusChip mistake={m} />
                      <span>掌握进度 {m.streak} / 3</span>
                    </div>
                    {/* SQ v2：掌握等级（四档）+ 下次复习时间（动态间隔算出，与 dueDate 同步） */}
                    <div className="side-line" data-sq-side="1">
                      <span className={cx('chip', `tone-${MASTERY_TONE[m.masteryLevel ?? 'unmastered']}`)} data-sq-mastery="1">
                        {MASTERY_LABEL[m.masteryLevel ?? 'unmastered']}
                      </span>
                      {m.nextReviewTime ? (
                        <span className="caption" data-sq-next-review="1">
                          下次复习：{humanDate(learningDay(Date.parse(m.nextReviewTime)), today())}
                        </span>
                      ) : null}
                    </div>
                    <div className="caption">提交后按自评结果决定是否计进度；自评不可跳过。SQ v2：间隔按提取质量动态算。</div>
                  </>
                ) : (
                  <div className="caption">本次为题库额外练习，不记入错题本与掌握进度。</div>
                )}
              </div>
            </>
          ) : (
            <>
              {draftBlock}
              {hintsBlock}
            </>
          )}
        </aside>
      </div>

      {!submitted && layout === 'phone' ? (
        <div className="actionbar glass" role="region" aria-label="提交答案">
          <Button onClick={onSubmit} disabled={subjective ? judging || !canSubmitSubjective : !item.selected} block>
            提交答案
          </Button>
        </div>
      ) : null}

      {session.kind === 'due' && !submitted ? (
        <div className="due-skip">
          <Button variant="quiet" size="sm" icon={<SkipForward size={15} aria-hidden="true" />} onClick={skipDueItem}>
            先跳过这道
          </Button>
          <span className="caption">跳过仍留在今日；连续跳过 2 次会顺延 1 天。</span>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * P08 · 本次小结（同类题 / 额外练习 / 重做原题 / 到期复习）
 * ------------------------------------------------------------------ */

export function SummaryPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const session = s.session;
  if (!session) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">没有可回顾的练习</h1>
          <Button onClick={backToToday}>回到今日</Button>
          <EmptyArt kind="practice" alt="" className="empty-art" />
        </div>
      </div>
    );
  }
  const L = today();
  const wide = layout === 'win' || layout === 'tablet-h';

  if (session.kind === 'due') {
    const done = session.outcomes;
    return (
      <div className="page page-summary">
        <header className="page-head">
          <div className="success-banner">
            <CheckCircle2 size={20} aria-hidden="true" />
            <span>到期复习</span>
          </div>
          <h1 className="h1 page-h1">{done.length > 0 ? '今天到期的题处理完了。' : '还没有处理到期题。'}</h1>
          <p className="lead">到期复习只给题面，不露历史答案。每道题按刚才的自评，已经算进掌握进度。</p>
        </header>

        <section className="card summary-card">
          <ul className="due-summary-list">
            {done.map((o) => {
              const mm = getMistake(o.mistakeId);
              const q = s.questions[o.questionId];
              return (
                <li key={`${o.mistakeId}-${o.questionId}`}>
                  <div className="ds-main">
                    <QuestionTitle q={q} className="row-title" />
                    <div className="row-sub">
                      <Chip tone={o.result === 'independent' ? 'eliminated' : o.result === 'assisted' ? 'pending' : 'active'}>
                        {RESULT_LABEL[o.result]}
                      </Chip>
                      {o.masteryLevel ? (
                        <span className={cx('chip', `tone-${MASTERY_TONE[o.masteryLevel]}`)} data-sq-mastery="1">
                          掌握：{MASTERY_LABEL[o.masteryLevel]}
                        </span>
                      ) : null}
                      {o.recallResult ? <span className="caption">召回：{RECALL_LABEL[o.recallResult]}</span> : null}
                      {o.fluencyWarning ? <Chip tone="pending">流畅性错觉预警 · 下次加难</Chip> : null}
                      {o.feynmanDue ? <Chip tone="pending">待费曼复测</Chip> : null}
                      {o.chainDue ? <Chip tone="pending">待串联校验</Chip> : null}
                      <span>{o.note}</span>
                      {o.nextReviewTime ? (
                        <span className="caption" data-sq-next-review="1">
                          下次复习：{humanDate(learningDay(Date.parse(o.nextReviewTime)), L)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {mm ? <StatusChip mistake={mm} /> : null}
                </li>
              );
            })}
          </ul>
          {done.length === 0 ? <p className="caption">这次没有完成的题；被跳过的题仍然留在今日。</p> : null}
        </section>

        <div className="summary-actions">
          <Button onClick={finishSummary}>回到今日</Button>
          <Button variant="quiet" onClick={backToToday}>
            先看今日
          </Button>
        </div>
        <p className="caption">回到今日后：已消灭的题不再出现在到期列表；观察中的题会显示下一次复习日。</p>
      </div>
    );
  }

  if (session.kind === 'quick' || session.kind === 'custom') {
    const items = session.items;
    const independent = items.filter((it) => it.result === 'independent').length;
    const assisted = items.filter((it) => it.result === 'assisted').length;
    const incorrect = items.filter((it) => it.result === 'incorrect').length;
    const counted = items.filter((it) => it.context === 'due_review').length;
    const bannerLabel = session.kind === 'custom' ? (session.paperName || '自定义组卷') : '一键练习';
    return (
      <div className="page page-summary">
        <header className="page-head">
          <div className="success-banner">
            <CheckCircle2 size={20} aria-hidden="true" />
            <span>{bannerLabel}</span>
          </div>
          <h1 className="h1 page-h1">这一组做完了，共 {items.length} 题。</h1>
          <p className="lead">
            {counted > 0
              ? `其中 ${counted} 道是到期错题，按自评已计入掌握进度；其余真题只记作答，不改变进度。`
              : '这一组都是真题，只记作答，不改变掌握进度。'}
          </p>
        </header>

        <section className="summary-stats" aria-label="本次结果">
          <div className="stat-block">
            <span className="stat-num">
              <CountNum value={independent} />
              <span className="stat-den">/{items.length}</span>
            </span>
            <span className="stat-label">独立做对</span>
          </div>
          <div className="stat-block">
            <span className="stat-num">
              <CountNum value={assisted} />
            </span>
            <span className="stat-label">辅助完成</span>
          </div>
          {incorrect > 0 ? (
            <div className="stat-block">
              <span className="stat-num is-wrong">
                <CountNum value={incorrect} />
              </span>
              <span className="stat-label">答错</span>
            </div>
          ) : null}
          <div className="stat-block">
            <span className="stat-num">{counted}</span>
            <span className="stat-label">到期错题已计入</span>
          </div>
        </section>

        <section className="card summary-card" aria-labelledby="quick-list">
          <h2 className="section-title" id="quick-list">
            这一组
          </h2>
          <ul className="due-summary-list">
            {items.map((it, i) => {
              const q = s.questions[it.questionId];
              return (
                <li key={`${it.questionId}-${i}`}>
                  <div className="ds-main">
                    <QuestionTitle q={q} className="row-title" />
                    <div className="row-sub">
                      <Chip tone={it.result === 'independent' ? 'eliminated' : it.result === 'assisted' ? 'pending' : 'active'}>
                        {RESULT_LABEL[it.result ?? 'assisted']}
                      </Chip>
                      <span>{it.context === 'due_review' ? '到期错题 · 已计入进度' : '只记作答 · 不计进度'}</span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="summary-actions">
          <Button onClick={finishSummary}>回到今日</Button>
          <Button
            variant="secondary"
            onClick={() => {
              finishSummary();
              void startQuickPractice(resolveQuickSize(getQuickSize(), quickPracticeCapacity()));
            }}
          >
            再来一组
          </Button>
        </div>
      </div>
    );
  }

  const m = getMistake(session.mistakeId);
  const mq = m ? s.questions[m.questionId] : undefined;
  const items = session.items;
  const total = items.length;
  const independent = items.filter((it) => it.result === 'independent').length;
  const assisted = items.filter((it) => it.result === 'assisted').length;
  const incorrect = items.filter((it) => it.result === 'incorrect').length;
  const anyAdvanced = session.outcomes.some((o) => o.advanced);
  const isVariant = session.kind === 'variant';
  const isExtra = session.kind === 'extra';
  const heading = isVariant ? '这一组练完了。' : isExtra ? '额外练习做完了。' : '原题重做完了。';
  const sub = isVariant
    ? '下面是系统对这道错题的最新记录。下次什么时候复习，按规则算好了。'
    : '这次只记作答，不改变掌握进度和下次复习日。';

  return (
    <div className="page page-summary">
      <header className="page-head">
        <div className={cx('success-banner', !isVariant && 'is-neutral')}>
          <CheckCircle2 size={20} aria-hidden="true" />
          <span>{isVariant ? '同类题练习' : isExtra ? '额外练习' : '重做原题'}</span>
        </div>
        <h1 className="h1 page-h1">{heading}</h1>
        <p className="lead">{sub}</p>
      </header>

      <section className="summary-stats" aria-label="本次结果">
        <div className="stat-block">
          <span className="stat-num">
            <CountNum value={independent} />
            <span className="stat-den">/{total}</span>
          </span>
          <span className="stat-label">独立做对</span>
        </div>
        <div className="stat-block">
          <span className="stat-num"><CountNum value={assisted} /></span>
          <span className="stat-label">辅助完成</span>
        </div>
        {incorrect > 0 ? (
          <div className="stat-block">
            <span className="stat-num is-wrong"><CountNum value={incorrect} /></span>
            <span className="stat-label">答错</span>
          </div>
        ) : null}
        <div className="stat-block">
          <span className={cx('stat-num', anyAdvanced && 'is-action')}>{anyAdvanced ? (<>+<CountNum value={1} /></>) : '0'}</span>
          <span className="stat-label">今日掌握进度</span>
        </div>
      </section>

      <div className={cx('summary-grid', wide && 'is-wide')}>
        <section className="card summary-card" aria-labelledby="sum-record">
          <h2 className="section-title" id="sum-record">
            系统怎么记的
          </h2>
          {m ? (
            <dl className="kv-list">
              <div className="kv-row">
                <dt>状态</dt>
                <dd>
                  <StatusChip mistake={m} />
                </dd>
              </div>
              <div className="kv-row">
                <dt>掌握进度</dt>
                <dd>
                  <span className="streak-dots" aria-label={`掌握进度 ${m.streak} / 3`}>
                    {[1, 2, 3].map((n) => (
                      <span key={n} className={cx('streak-dot', n <= m.streak && 'is-on')} aria-hidden="true" />
                    ))}
                  </span>
                  <span>
                    {m.streak} / 3{m.streak === 2 ? '（观察中）' : m.streak === 1 ? '（待消灭）' : ''}
                  </span>
                </dd>
              </div>
              <div className="kv-row">
                <dt>下次复习日</dt>
                <dd>{m.status === 'eliminated' ? '已消灭，不再强制安排' : humanDate(m.dueDate, L)}</dd>
              </div>
              <div className="kv-row">
                <dt>知识点更新</dt>
                <dd>
                  {kpDisplayName(mq)} · 1 道
                </dd>
              </div>
            </dl>
          ) : (
            <Note tone="info">本次为题库额外练习，不记入错题本，也不改变掌握进度与下次复习日。</Note>
          )}
          {!anyAdvanced && isVariant ? (
            <Note tone="info">今天还没有拿到独立做对：用了提示、自评不是“真会了”或答错，都不计进度。下一个学习日再独立做对就算。</Note>
          ) : null}
          {isExtra && m ? <Note tone="info">今日进度已经计入过了；这组只算额外练习，不改变掌握进度。</Note> : null}
          {anyAdvanced && isVariant ? (
            <Note tone="ok">
              这道题今天拿到 1 次独立做对，已排到下一个学习日。同一道题每天只计 1 次，多练不重复加分。
            </Note>
          ) : null}
        </section>

        <section className="card summary-card" aria-labelledby="sum-rule">
          <h2 className="section-title" id="sum-rule">
            接下来怎么走
          </h2>
          <ul className="rule-list">
            <li>第 1 个学习日独立做对 → 明天再见一面。</li>
            <li>第 2 个学习日独立做对 → 进入“观察中”，3 天后再复习。</li>
            <li>第 3 个学习日独立做对 → 已消灭，不再强制安排。</li>
            <li>用了提示 / 看了解析 → 辅助完成，不计独立，明天重来。</li>
            <li>答错 → 记一次错，还是待消灭，明天再见。</li>
          </ul>
          <div className="summary-items">
            {items.map((it, i) => (
              <div className="summary-item" key={i}>
                <span className="si-no">{i + 1}</span>
                <span className="si-text">
                  {RESULT_LABEL[it.result ?? 'assisted']}
                  {it.usedHint ? ' · 用了提示' : ''}
                </span>
                <span className="si-note">{it.note}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="summary-actions">
        <Button onClick={finishSummary}>回到今日</Button>
        {m && m.variantIds && m.variantIds.length > 0 ? (
          <Button variant="secondary" onClick={() => startVariantSession(2)}>
            再练一道
          </Button>
        ) : null}
        <span className="caption summary-foot">
          <Clock size={14} aria-hidden="true" /> 同一道题每天只计 1 次掌握进度；连续 3 个学习日各独立做对 1 次 → 已消灭。
        </span>
      </div>
    </div>
  );
}