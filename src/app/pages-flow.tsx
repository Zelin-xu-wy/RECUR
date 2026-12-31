import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  XCircle,
} from '../ui/icons';
import {
  confirmBarrier,
  exitE01,
  getMistake,
  humanDate,
  kpOptions,
  kpDisplayName,
  leaveDiagnose,
  navigate,
  reanalyzeDiagnosis,
  retryDiagnosisAi,
  retryVariants,
  selectCause,
  startCaptureRecheck,
  startVariantSession,
  today,
  updateDiagnosis,
  useApp,
} from '../state/store';
import { CAUSE_HINT, CAUSE_LABEL, statusLabel } from '../domain/types';
import type { Cause, Question } from '../domain/types';
import { Button, Chip, FieldError, MockTag, Note, StatusChip, cx } from '../ui/components';
import { MathText } from '../ui/RichText';
import type { LayoutMode } from './layout';

/* ------------------------------------------------------------------ *
 * P04 · 确认卡点（先选错因，再看 AI 候选，可编辑，必须用户确认）
 * ------------------------------------------------------------------ */

export function DiagnosePage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const dg = s.diagnosis;
  const [error, setError] = useState<string | null>(null);
  if (!dg) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">没有正在确认的题</h1>
          <Button onClick={() => navigate('today')}>回到今日</Button>
        </div>
      </div>
    );
  }
  const m = getMistake(dg.mistakeId);
  const q: Question | undefined = m ? s.questions[m.questionId] : undefined;
  if (!m || !q) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">找不到这道题</h1>
          <Button onClick={() => navigate('today')}>回到今日</Button>
        </div>
      </div>
    );
  }

  const wide = layout === 'win' || layout === 'tablet-h';
  const causeChosen = dg.cause !== null;
  // D-02：编辑卡点进入即展示并回填当前卡点（编辑态不需要重选错因再等模拟分析）
  const aiState = dg.editMode && dg.aiState === 'idle' ? 'ready' : dg.aiState;
  const aiVisible = dg.editMode || (causeChosen && (aiState === 'loading' || aiState === 'ready' || aiState === 'unavailable'));
  const barrierEmpty = !dg.barrier.trim();
  const showBarrierError = aiVisible && aiState !== 'loading' && barrierEmpty;
  const canSubmit = !barrierEmpty && causeChosen && aiState !== 'loading';

  const onSubmit = () => {
    const r = confirmBarrier();
    if (!r.ok) setError(r.error ?? '请检查输入');
  };

  return (
    <div className="page page-diagnose">
      <header className="page-head">
        <button
          type="button"
          className="link-btn back-link"
          onClick={() => {
            if (dg.editMode && m) {
              navigate('mistake-detail');
            } else {
              leaveDiagnose();
            }
          }}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {dg.editMode ? '返回错题详情' : '先放一放，回到今日'}
        </button>
        <h1 className="h1 page-h1">{dg.editMode ? '编辑卡点' : '当时卡在哪一步？'}</h1>
        <p className="lead">
          {dg.editMode
            ? '只改卡点文案、错因和主知识点；复习进度和下次复习日不变。'
            : '先选一个最像的错因，再核对 AI 给出的候选。AI 只是建议，最后由你确认才会入库。'}
        </p>
        {dg.editMode ? <Note tone="info">编辑卡点不会重置掌握进度，也不会删掉历史作答记录。</Note> : null}
        {dg.editMode ? (
          <p className="edit-current-barrier">
            <span className="caption">当前已确认卡点：</span>
            <span className="edit-current-text">{m.barrierText || '（还没有填写卡点）'}</span>
          </p>
        ) : null}
      </header>

      <div className={cx('diagnose-grid', wide && 'is-wide')}>
        <section className="question-brief card" aria-label="题目回顾">
          <div className="qb-head">
            <span className="caption">题目回顾 · 真题</span>
            <StatusChip mistake={m} />
          </div>
          <div className="qb-stem">
            <MathText text={q.stemMd} />
          </div>
          {q.options.length > 0 ? (
            <ul className="qb-options">
              {q.options.map((o) => (
                <li key={o.key} className={cx(o.key === q.answerKey && 'is-correct', m.myAnswerKey === o.key && o.key !== q.answerKey && 'is-wrong')}>
                  <span className="qb-key">{o.key}</span>
                  <MathText text={o.textMd} />
                  {o.key === q.answerKey ? <span className="qb-tag">正确答案</span> : null}
                  {m.myAnswerKey === o.key && o.key !== q.answerKey ? <span className="qb-tag is-wrong">你的作答</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <div className="diagnose-form">
          <section aria-labelledby="cause-title">
            <h2 className="section-title" id="cause-title">
              <span className="step-no">1</span> 更像哪种错因？
            </h2>
            <div className="choice-grid" role="radiogroup" aria-label="错因">
              {(Object.keys(CAUSE_LABEL) as Cause[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={dg.cause === c}
                  className={cx('choice-card', dg.cause === c && 'is-selected')}
                  onClick={() => {
                    setError(null);
                    selectCause(c);
                  }}
                >
                  <span className="choice-title">{CAUSE_LABEL[c]}</span>
                  <span className="choice-sub">{CAUSE_HINT[c]}</span>
                </button>
              ))}
            </div>
          </section>

          {aiVisible ? (
            <section aria-labelledby="ai-title">
              <h2 className="section-title" id="ai-title">
                <span className="step-no">2</span> {dg.editMode ? '核对当前卡点' : '核对 AI 候选'}
              </h2>

              {aiState === 'loading' ? (
                <div className="card ai-card ai-loading" aria-live="polite">
                  <Loader2 size={20} className="spin" aria-hidden="true" />
                  <div>
                    <div className="ai-title">正在分析这道题的卡点…</div>
                    <div className="caption">若未连接云端 AI，将使用本地规则兜底。</div>
                  </div>
                </div>
              ) : null}

              {aiState === 'unavailable' ? (
                <div className="card ai-card">
                  <div className="ai-head">
                    <Chip tone="warn">AI 未连接</Chip>
                  </div>
                  <p className="body">
                    这次没有取得 AI 建议（未连接 DeepSeek 或请求失败）。可以自己写卡点，或重试。
                  </p>
                  <div className="ai-actions">
                    <Button variant="secondary" size="sm" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={retryDiagnosisAi}>
                      重试
                    </Button>
                  </div>
                  <label className="field">
                    <span className="label">主知识点</span>
                    <select className="select" value={dg.kpId} onChange={(e) => updateDiagnosis({ kpId: e.target.value })}>
                      {kpOptions().map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.name}（{k.chapter}）
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="label">具体卡点（自己写）</span>
                    <textarea
                      className={cx('textarea', barrierEmpty && 'is-error')}
                      value={dg.barrier}
                      onChange={(e) => updateDiagnosis({ barrier: e.target.value })}
                      placeholder="例如：公式记混、题意理解错，或卡在中间某一步"
                      rows={2}
                      inputMode="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={barrierEmpty}
                    />
                  </label>
                </div>
              ) : null}

              {aiState === 'ready' ? (
                <div className="card ai-card">
                  <div className="ai-head">
                    {dg.editMode ? (
                      <Chip>当前卡点 · 可修改</Chip>
                    ) : (
                      <>
                        <Chip tone="active">{dg.aiLabel === 'DeepSeek 已连' ? 'DeepSeek 已连 · 建议待确认' : '本地规则 · 建议待确认'}</Chip>
                        {dg.aiLabel !== 'DeepSeek 已连' ? <MockTag>本地规则兜底</MockTag> : null}
                      </>
                    )}
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="ai-kp">
                      主知识点
                    </label>
                    <select id="ai-kp" className="select" value={dg.kpId} onChange={(e) => updateDiagnosis({ kpId: e.target.value })}>
                      {kpOptions().map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.name}（{k.chapter}）
                        </option>
                      ))}
                      {!kpOptions().some((k) => k.id === dg.kpId) ? <option value={dg.kpId}>{kpDisplayName(q)}</option> : null}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="ai-barrier">
                      具体卡点（可以直接改）
                    </label>
                    <textarea
                      id="ai-barrier"
                      className={cx('textarea', barrierEmpty && 'is-error')}
                      value={dg.barrier}
                      onChange={(e) => updateDiagnosis({ barrier: e.target.value })}
                      rows={2}
                      inputMode="text"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={barrierEmpty}
                    />
                  </div>
                  {dg.advice ? (
                    <p className="body ai-advice">
                      <Sparkles size={14} aria-hidden="true" /> {dg.advice}
                    </p>
                  ) : null}
                  {!dg.editMode ? (
                    <>
                      {dg.alt.length > 0 ? (
                        <div className="ai-alt">
                          <span className="caption">其他候选（点一下替换）：</span>
                          <div className="ai-alt-list">
                            {dg.alt.map((alt) => (
                              <button key={alt} type="button" className="chip chip-click" onClick={() => updateDiagnosis({ barrier: alt })}>
                                {alt}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      <div className="ai-actions">
                        <Button variant="quiet" size="sm" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={reanalyzeDiagnosis}>
                          重新分析
                        </Button>
                        <span className="caption">同一道题再分析一次，措辞可能略有不同。</span>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              {showBarrierError ? <FieldError message="E_BARRIER_EMPTY：卡点还不能为空。写一句你当时卡住的地方，或点一条建议。" /> : null}
            </section>
          ) : null}

          <FieldError message={error} />
          <div className="form-actions">
            <Button onClick={onSubmit} disabled={!canSubmit} icon={<CheckCircle2 size={18} aria-hidden="true" />}>
              {dg.editMode ? '保存修改' : '确认卡点'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                if (dg.editMode) navigate('mistake-detail');
                else leaveDiagnose();
              }}
            >
              {dg.editMode ? '取消' : '稍后再说'}
            </Button>
          </div>
          {!dg.editMode ? (
            <p className="caption">
              {!causeChosen
                ? '先选一个错因，AI 候选才会出现。'
                : barrierEmpty
                  ? '确认前请先补全卡点。'
                  : '确认后：这道题记为“待消灭”，排入下一个学习日；AI 候选不会自动入库。'}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * P05 · 建立成功 + 同类题推荐
 * ------------------------------------------------------------------ */

export function VariantsPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const m = getMistake(s.diagnosis?.mistakeId ?? null) ?? getMistake(s.selectedMistakeId ?? null) ?? s.mistakes[s.mistakes.length - 1] ?? null;
  const L = today();
  if (!m) {
    return (
      <div className="page">
        <div className="state-card card">
          <h1 className="h2">还没有已确认卡点的错题</h1>
          <p className="lead">先收一道不会的题并确认卡点，这里就会出现同类题。</p>
          <Button onClick={() => navigate('today')}>回到今日</Button>
        </div>
      </div>
    );
  }
  const seedQ = s.questions[m.questionId];
  const variantIds = m.variantIds ?? [];
  const variants = variantIds.map((id) => s.questions[id]).filter((q): q is NonNullable<typeof q> => Boolean(q));
  const wide = layout === 'win' || layout === 'tablet-h';
  const BASIS_LABEL: Record<NonNullable<Question['matchBasis']>, string> = {
    topic: '真题库兜底 · 同知识点',
    module: '真题库兜底 · 同模块',
    subject: '真题库兜底 · 同学科',
  };
  const usedFallback = variants.some((q) => Boolean(q.matchBasis));

  return (
    <div className="page page-variants">
      <header className="page-head">
        <div className="success-banner">
          <CheckCircle2 size={20} aria-hidden="true" />
          <span>薄弱点已建立</span>
        </div>
        <h1 className="h1 page-h1">薄弱点已建立，要现在练几道同类题吗？</h1>
        <p className="lead">
          已把 {kpDisplayName(seedQ)} 记为“{statusLabel(m)}”。先练一组真实题库里的同类题，趁热把方法用一遍；不想练也可以稍后再说。
        </p>
        <div className="meta-line">
          <StatusChip mistake={m} />
          <span>下次复习日：{humanDate(m.dueDate, L)}</span>
          <span aria-hidden="true">·</span>
          <span>当前掌握进度：{m.streak} / 3</span>
        </div>
      </header>

      <section aria-labelledby="variants-title">
        <h2 className="section-title" id="variants-title">
          同类题推荐 <span className="count">{variants.length} 道</span>
        </h2>
        {variants.length === 0 ? (
          <Note tone="warn">这道题在当前知识点下没有检索到可用的同类题，可先重做原题。</Note>
        ) : (
          <div className={cx('variant-grid', wide && 'is-wide')}>
            {variants.map((q, i) => (
              <article className="card variant-card" key={q.id}>
                <div className="variant-head">
                  <span className="variant-no">{i + 1}</span>
                  <Chip tone={q.changeAxis === '表征迁移' ? 'active' : 'pending'}>{q.changeAxis}</Chip>
                  <Chip>{q.difficulty}</Chip>
                  {q.matchBasis ? <MockTag>{BASIS_LABEL[q.matchBasis]}</MockTag> : <MockTag>真题同类 · 已校验</MockTag>}
                </div>
                <div className="variant-stem">
                  <MathText text={q.stemMd} />
                </div>
                <div className="variant-foot">
                  <Clock size={15} aria-hidden="true" />
                  <span>约 1–2 分钟</span>
                  <span aria-hidden="true">·</span>
                  <span>{kpDisplayName(q)}</span>
                </div>
              </article>
            ))}
          </div>
        )}
        <p className="caption variants-note">
          <Sparkles size={14} aria-hidden="true" />{' '}
          {usedFallback
            ? '这道题是你自己收进来的、不在真题库里，所以同类题按「同知识点 → 同模块 → 同学科」从真实真题库兜底挑的（卡片上标了匹配依据）；按关键词检索，不等于逐题人工校验。'
            : '同类题来自真实题库检索：同知识点优先，其次同模块、不同卷、难度相近；顺序为近迁移 → 表征迁移 → 变式迁移。'}
        </p>
      </section>

      <div className="form-actions variants-actions">
        <Button onClick={() => startVariantSession(1)} disabled={variants.length === 0}>
          开始同类题
        </Button>
        <Button variant="secondary" onClick={() => startCaptureRecheck(m.id)}>
          先重做原题
        </Button>
        <Button variant="quiet" onClick={() => navigate('today')}>
          稍后再说
        </Button>
      </div>
      <p className="caption">开始后：第 1 道题可以先试一次“给提示”，感受一下辅助完成是怎么记录的。</p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * E01 · 校验失败 / 无同类题
 * ------------------------------------------------------------------ */

export function E01Page() {
  const s = useApp();
  const e = s.e01 ?? { reason: 'validation', retried: false, failed: false, message: '' };
  const m = getMistake(s.diagnosis?.mistakeId ?? null) ?? getMistake(s.selectedMistakeId ?? null) ?? s.mistakes[s.mistakes.length - 1] ?? null;
  const isValidation = e.reason === 'validation';
  const rows = isValidation
    ? [
        { name: '题 1 · 近迁移', status: '未通过：干扰项不唯一', ok: false },
        { name: '题 2 · 表征迁移', status: '未通过：与源题只换了数字', ok: false },
        { name: '题 3 · 变式迁移', status: '已拦截，不展示', ok: false },
      ]
    : [{ name: '候选题目', status: '0 道可用（知识点与难度约束下没有找到合格同类题）', ok: false }];

  return (
    <div className="page state-center">
      <div className="state-card card state-wide">
        <div className="state-icon is-warn" aria-hidden="true">
          <XCircle size={26} />
        </div>
        <h1 className="h2">{isValidation ? '同类题没有通过校验，这次不展示' : '这次没有可用的同类题'}</h1>
        <p className="lead">
          {isValidation
            ? '为了不让你练到错题，系统会把没通过独立求解校验的题拦下来。可以先重做原题，或稍后重试。'
            : '系统没有找到合格的同类题。可以先重做原题，或稍后重试。'}
        </p>
        <ul className="e01-list">
          {rows.map((r) => (
            <li key={r.name}>
              <span className="e01-name">{r.name}</span>
              <Chip tone="warn">已拦截</Chip>
              <span className="e01-status">{r.status}</span>
            </li>
          ))}
        </ul>
        {e.failed && e.message ? <Note tone="warn">{e.message}</Note> : null}
        <div className="state-actions">
          <Button icon={<RefreshCw size={17} aria-hidden="true" />} onClick={retryVariants}>
            重试
          </Button>
          <Button
            variant="secondary"
            icon={<RotateCcw size={17} aria-hidden="true" />}
            disabled={!m}
            onClick={() => m && startCaptureRecheck(m.id)}
          >
            先重做原题
          </Button>
          <Button variant="quiet" onClick={exitE01}>
            返回今日
          </Button>
        </div>
        <p className="caption">未通过校验的题不会展示，也不会用占位题凑数；“重做原题”只记作答，不推进掌握进度。</p>
      </div>
    </div>
  );
}

/* 保留：供路由层判断是否显示 */
export function isE01Reason(r: string | undefined): r is 'validation' | 'no_variants' {
  return r === 'validation' || r === 'no_variants';
}