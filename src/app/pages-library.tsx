import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Target,
  X,
} from '../ui/icons';
import {
  backFromDetail,
  clearBookFilter,
  continueConfirm,
  dueText,
  kpChapterName,
  kpDisplayName,
  mistakesFor,
  navigate,
  openKp,
  openMistake,
  reopenMistake,
  setBookFilter,
  startEditBarrier,
  startExtraForMistake,
  today,
  useApp,
} from '../state/store';
import type { AppState } from '../state/store';
import { bookSortWeight } from '../domain/schedule';
import { CAUSE_LABEL, RESULT_LABEL, statusLabel } from '../domain/types';
import type { Cause, Mistake } from '../domain/types';
import { sqGateStatus } from '../domain/sq';
import { Button, Chip, Note, StatusChip, cx } from '../ui/components';
import { MathText, QuestionTitle, plainText } from '../ui/RichText';
import { SubjectSwitch } from './subject-switch';
import { EmptyArt } from '../ui/Artwork';
import { SqGateDialog } from './pages-today';
import type { LayoutMode } from './layout';
import { chapterShortName, loadVocabTests, requestOpenCustomSelection, saveCustomSelection } from '../vocab/vocab';
import '../styles/vocab.css';

type StatusKey = AppState['bookFilter']['status'];

const STATUS_FILTERS: Array<{ value: StatusKey; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'pending', label: '待确认' },
  { value: 'active', label: '待消灭' },
  { value: 'observing', label: '观察中' },
  { value: 'eliminated', label: '已消灭' },
];

const CAUSE_FILTERS: Array<{ value: 'all' | Cause; label: string }> = [
  { value: 'all', label: '全部错因' },
  { value: 'unlearned', label: '未学' },
  { value: 'not_mastered', label: '没掌握' },
  { value: 'forgotten', label: '遗忘' },
  { value: 'careless', label: '粗心' },
];

function matchStatus(m: Mistake, f: StatusKey): boolean {
  if (f === 'all') return true;
  if (f === 'pending') return m.status === 'needs_confirmation';
  if (f === 'eliminated') return m.status === 'eliminated';
  if (f === 'observing') return m.status === 'active' && m.streak === 2;
  return m.status === 'active' && m.streak !== 2;
}

export function useFilteredMistakes(): { list: Mistake[]; total: number; stats: Record<string, number> } {
  const s = useApp();
  return useMemo(() => {
    const L = today();
    const mine = mistakesFor(s.currentSubject, s);
    const stats = {
      all: mine.length,
      pending: mine.filter((m) => m.status === 'needs_confirmation').length,
      active: mine.filter((m) => m.status === 'active' && m.streak !== 2).length,
      observing: mine.filter((m) => m.status === 'active' && m.streak === 2).length,
      eliminated: mine.filter((m) => m.status === 'eliminated').length,
    };
    const q = s.bookFilter.q.trim().toLowerCase();
    const list = mine
      .filter((m) => matchStatus(m, s.bookFilter.status))
      .filter((m) => s.bookFilter.cause === 'all' || m.cause === s.bookFilter.cause)
      .filter((m) => !s.kpFilter || m.primaryKpId === s.kpFilter)
      .filter((m) => {
        if (!q) return true;
        const question = s.questions[m.questionId];
        const hay = [
          question?.titleText ?? '',
          plainText(question?.stemMd ?? ''),
          plainText(m.barrierText),
          kpDisplayName(question),
          kpChapterName(question),
          m.cause ? CAUSE_LABEL[m.cause] : '',
          statusLabel(m),
          question?.answerMd ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const wa = bookSortWeight(a, L);
        const wb = bookSortWeight(b, L);
        if (wa !== wb) return wa - wb;
        return a.updatedAt < b.updatedAt ? 1 : -1;
      });
    return { list, total: mine.length, stats };
  }, [s]);
}

/* ------------------------------------------------------------------ *
 * P10 列表 / P11 详情（≥1024 主从分栏）
 * ------------------------------------------------------------------ */

export function LibraryPage({ layout, route }: { layout: LayoutMode; route: 'mistakes' | 'mistake-detail' }) {
  const s = useApp();
  const { list, total, stats } = useFilteredMistakes();
  const wide = layout === 'win' || layout === 'tablet-h';
  const selected = s.mistakes.find((m) => m.id === s.selectedMistakeId) ?? null;
  const showDetail = route === 'mistake-detail' && selected !== null;
  const lastVocabTest = useMemo(() => loadVocabTests().find((t) => t.items.some((i) => !i.correct)) ?? null, []);
  const vocabWrong = lastVocabTest ? lastVocabTest.items.filter((i) => !i.correct) : [];
  const openVocabWrong = () => {
    if (!vocabWrong.length) return;
    saveCustomSelection(vocabWrong.map((i) => i.cardId));
    requestOpenCustomSelection();
    navigate('vocab');
  };

  useEffect(() => {
    const main = document.querySelector('.main');
    if (main instanceof HTMLElement) main.scrollTo({ top: 0, behavior: 'auto' });
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.documentElement.scrollTo({ top: 0, behavior: 'auto' });
    document.body.scrollTo({ top: 0, behavior: 'auto' });
  }, [route]);

  const listPane = (
    <section className="book-pane" aria-label="错题列表">
      <header className={cx('page-head', wide && 'is-compact')}>
        <h1 className={cx('page-h1', wide ? 'h2' : 'h1')}>错题本</h1>
        <p className="lead book-lead">
          共 {total} 道：待确认 {stats.pending} · 待消灭 {stats.active} · 观察中 {stats.observing} · 已消灭 {stats.eliminated}。
        </p>
        <SubjectSwitch />
      </header>

      <div className="book-toolbar">
        <label className="search-box">
          <Search size={17} aria-hidden="true" />
          <span className="sr-only">搜索错题</span>
          <input
            type="search"
            className="search-input"
            placeholder="搜题干、知识点、错因或卡点…"
            value={s.bookFilter.q}
            onChange={(e) => setBookFilter({ q: e.target.value })}
          />
          {s.bookFilter.q ? (
            <button type="button" className="search-clear" aria-label="清空搜索" onClick={() => setBookFilter({ q: '' })}>
              <X size={15} aria-hidden="true" />
            </button>
          ) : null}
        </label>
        <div className="filter-row" role="group" aria-label="按状态筛选">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={cx('filter-chip', s.bookFilter.status === f.value && 'is-on')}
              aria-pressed={s.bookFilter.status === f.value}
              onClick={() => setBookFilter({ status: f.value })}
            >
              {f.label}
              {f.value !== 'all' ? <span className="filter-count">{stats[f.value]}</span> : null}
            </button>
          ))}
        </div>
        <div className="filter-row" role="group" aria-label="按错因筛选">
          {CAUSE_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={cx('filter-chip filter-chip-soft', s.bookFilter.cause === f.value && 'is-on')}
              aria-pressed={s.bookFilter.cause === f.value}
              onClick={() => setBookFilter({ cause: f.value })}
            >
              {f.label}
            </button>
          ))}
        </div>
        {s.kpFilter ? (
          <div className="filter-row">
            <button type="button" className="filter-chip is-on" onClick={() => setBookFilter({})}>
              <Target size={14} aria-hidden="true" />
              知识点：{kpDisplayName(s.questions[s.mistakes.find((x) => x.primaryKpId === s.kpFilter)?.questionId ?? ''])}
              <X size={14} aria-hidden="true" />
              <span className="sr-only">清除知识点筛选</span>
            </button>
          </div>
        ) : null}
      </div>

      {vocabWrong.length && lastVocabTest ? (
        <section className="card vocab-mistake-card" data-vocab-mistake-card="1">
          <div className="vocab-mistake-head">
            <div>
              <h2 className="section-title">最近背诵测试 · {lastVocabTest.score} 分</h2>
              <p className="caption">
                共 {lastVocabTest.total} 题，答对 {lastVocabTest.correct} 题，错 {vocabWrong.length} 题。已按背诵复习法排期：错题 4 小时后再复习。
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={openVocabWrong}>去背诵错题</Button>
          </div>
          <div className="vocab-mistake-list">
            {vocabWrong.slice(0, 4).map((it) => (
              <div className="vocab-mistake-row" key={it.cardId}>
                <div className="vocab-mistake-prompt">{it.prompt.replace('〔　　〕', '____')}</div>
                <div className="vocab-mistake-answer">
                  你的答案：{it.userAnswer || '未作答'} · 正确答案：<strong>{it.answer}</strong>
                </div>
                <div className="vocab-mistake-meta">{chapterShortName(it.chapter)} · {it.section}</div>
              </div>
            ))}
            {vocabWrong.length > 4 ? <div className="caption">还有 {vocabWrong.length - 4} 道错题，到背诵页查看完整分析。</div> : null}
          </div>
        </section>
      ) : null}

      {list.length === 0 ? (
        <div className="card book-empty">
          <h2 className="h3">{total === 0 ? '错题本还是空的' : '没有符合条件的错题'}</h2>
          <p className="lead">
            {total === 0
              ? '从真题题库挑一道不会的题收进来，确认卡点后会自动排进复习。'
              : '可以清空搜索或筛选，看看全部错题。'}
          </p>
          {total === 0 ? (
            <Button onClick={() => navigate('bank')}>去题库挑一道</Button>
          ) : (
            <Button variant="secondary" onClick={clearBookFilter}>
              清除筛选
            </Button>
          )}
          <EmptyArt kind={total === 0 ? 'mistakes' : 'filters'} alt="" className="empty-art" />
        </div>
      ) : (
        <div className="book-list">
          {list.map((m) => {
            const q = s.questions[m.questionId];
            const active = s.selectedMistakeId === m.id && showDetail;
            return (
              <button
                key={m.id}
                type="button"
                className={cx('book-row', active && 'is-active')}
                onClick={() => openMistake(m.id)}
              >
                <div className="book-row-main">
                  <QuestionTitle q={q} className="book-row-title" />
                  <div className="row-sub">
                    <StatusChip mistake={m} />
                    <span>{kpDisplayName(q)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{m.cause ? CAUSE_LABEL[m.cause] : '错因待确认'}</span>
                    {m.status === 'needs_confirmation' ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>卡点待确认</span>
                      </>
                    ) : m.status === 'eliminated' ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>已消灭</span>
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>下次复习：{dueText(m)}</span>
                      </>
                    )}
                  </div>
                  {m.lastResult ? (
                    <div className="book-row-last">
                      最近一次：{RESULT_LABEL[m.lastResult]}
                      {m.lapses > 0 ? ` · 累计答错 ${m.lapses} 次` : ''}
                    </div>
                  ) : null}
                </div>
                <ChevronRight size={18} className="row-chev" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div className={cx('page page-library', wide && 'is-split')}>
      {wide ? listPane : null}
      {wide ? (
        showDetail && selected ? (
          <MistakeDetail mistake={selected} layout={layout} />
        ) : (
          <aside className="detail-placeholder card" aria-label="错题详情">
            <h2 className="h3">选一道错题看详情</h2>
            <p className="lead">左边是错题列表，右边会显示原题、卡点、时间线和可以做的动作。</p>
          </aside>
        )
      ) : showDetail && selected ? (
        <MistakeDetail mistake={selected} layout={layout} />
      ) : route === 'mistakes' ? (
        listPane
      ) : (
        <div className="card book-empty">
          <h2 className="h3">没有选中错题</h2>
          <Button onClick={backFromDetail}>返回错题本</Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * P11 · 错题详情
 * ------------------------------------------------------------------ */

export function MistakeDetail({ mistake: m, layout }: { mistake: Mistake; layout: LayoutMode }) {
  const s = useApp();
  const q = s.questions[m.questionId];
  const L = today();
  const wide = layout === 'win' || layout === 'tablet-h';
  if (!q) return null;
  const events = [...m.events].reverse();
  const pending = m.status === 'needs_confirmation';
  const eliminated = m.status === 'eliminated';
  // SQ v2：费曼复测 / 串联校验入口（非到期的已掌握卡也可进；阈值与今日行共用 sqGateStatus）
  const gateStatus = sqGateStatus(m);
  const [gate, setGate] = useState<{ kind: 'feynman' | 'chain'; mistakeId: string } | null>(null);

  return (
    <article className="detail-pane" aria-label="错题详情">
      {!wide ? (
        <button type="button" className="link-btn back-link" onClick={backFromDetail}>
          <ArrowLeft size={16} aria-hidden="true" />
          返回错题本
        </button>
      ) : null}

      <header className="detail-head">
        <div>
          <h2 className={wide ? 'h2' : 'h1'}>错题详情</h2>
          <div className="meta-line">
            <StatusChip mistake={m} />
            <span>
              {kpDisplayName(q)} · {kpChapterName(q)}
            </span>
          </div>
        </div>
      </header>

      <section className="card detail-card" aria-labelledby="d-question">
        <div className="detail-card-head">
          <h3 className="section-title" id="d-question">
            原题
          </h3>
          <div className="detail-answer-meta">
            {q.options.length === 0 ? (
              <Chip tone="eliminated">主观题 · 参考答案见下方</Chip>
            ) : (
              <>
                <Chip tone="eliminated">正确答案 {q.answerKey}</Chip>
                <Chip tone={m.myAnswerKey && m.myAnswerKey !== q.answerKey ? 'pending' : 'eliminated'}>
                  我的作答 {m.myAnswerKey ?? '未作答'}
                </Chip>
              </>
            )}
          </div>
        </div>
        <div className="detail-stem">
          <MathText text={q.stemMd} />
        </div>
        {/* 1.2.0-11 修正：主观题（无选项）错题详情的参考答案走 MathText/KaTeX 回显，不再只显示空的选项字母 */}
        {q.options.length === 0 ? (
          <div className="answer-line" data-detail-answer-md="1">
            参考答案：<strong className="answer-strong"><MathText text={q.answerMd || '—'} /></strong>
          </div>
        ) : (
        <ul className="detail-options">
          {q.options.map((o) => (
            <li
              key={o.key}
              className={cx(
                o.key === q.answerKey && 'is-correct',
                m.myAnswerKey === o.key && o.key !== q.answerKey && 'is-wrong',
              )}
            >
              <span className="qb-key">{o.key}</span>
              <MathText text={o.textMd} />
              {o.key === q.answerKey ? <span className="qb-tag">正确答案</span> : null}
              {m.myAnswerKey === o.key && o.key !== q.answerKey ? <span className="qb-tag is-wrong">我的作答</span> : null}
            </li>
          ))}
        </ul>
        )}
      </section>

      <section className="card detail-card" aria-labelledby="d-barrier">
        <h3 className="section-title" id="d-barrier">
          已确认卡点
        </h3>
        {pending ? (
          <>
            <p className="lead">这道题还没有确认卡点，所以不计入掌握统计，也不会安排复习。</p>
            <Button onClick={() => continueConfirm(m.id)}>继续确认</Button>
          </>
        ) : (
          <>
            <p className="barrier-text">
              <MathText text={m.barrierText} />
            </p>
            <dl className="kv-list kv-compact">
              <div className="kv-row">
                <dt>错因</dt>
                <dd>{m.cause ? CAUSE_LABEL[m.cause] : '—'}</dd>
              </div>
              <div className="kv-row">
                <dt>主知识点</dt>
                <dd>{kpDisplayName(q)}</dd>
              </div>
            </dl>
            <p className="caption">编辑卡点只改这段文案、错因和知识点；掌握进度与下次复习日不变。</p>
          </>
        )}
      </section>

      {!pending ? (
        <section className="card detail-card" aria-labelledby="d-schedule">
          <h3 className="section-title" id="d-schedule">
            复习安排
          </h3>
          <dl className="kv-list">
            <div className="kv-row">
              <dt>状态</dt>
              <dd>
                <StatusChip mistake={m} />
              </dd>
            </div>
            <div className="kv-row">
              <dt>下次复习日</dt>
              <dd>{eliminated ? '已消灭，不再强制安排' : dueText(m, L)}</dd>
            </div>
            <div className="kv-row">
              <dt>掌握进度</dt>
              <dd>{m.streak} / 3</dd>
            </div>
            <div className="kv-row">
              <dt>累计错次</dt>
              <dd>{m.lapses} 次</dd>
            </div>
          </dl>
        </section>
      ) : null}

      <div className="detail-actions">
        {pending ? (
          <Button onClick={() => continueConfirm(m.id)}>继续确认</Button>
        ) : eliminated ? (
          <>
            <Button icon={<RotateCcw size={17} aria-hidden="true" />} onClick={() => reopenMistake(m.id)}>
              重新挑战
            </Button>
            <Button variant="secondary" icon={<Pencil size={16} aria-hidden="true" />} onClick={() => startEditBarrier(m.id)}>
              编辑卡点
            </Button>
          </>
        ) : (
          <>
            <Button icon={<Play size={17} aria-hidden="true" />} onClick={() => startExtraForMistake(m.id)}>
              再练一道
            </Button>
            <Button variant="secondary" icon={<Pencil size={16} aria-hidden="true" />} onClick={() => startEditBarrier(m.id)}>
              编辑卡点
            </Button>
          </>
        )}
      </div>
      {(gateStatus.needsFeynman || gateStatus.needsChain) && !pending ? (
        <div className="detail-actions">
          {gateStatus.needsFeynman ? (
            <Button variant="quiet" size="sm" data-sq-gate="feynman" onClick={() => setGate({ kind: 'feynman', mistakeId: m.id })}>
              费曼复测
            </Button>
          ) : null}
          {gateStatus.needsChain ? (
            <Button variant="quiet" size="sm" data-sq-gate="chain" onClick={() => setGate({ kind: 'chain', mistakeId: m.id })}>
              串联校验
            </Button>
          ) : null}
        </div>
      ) : null}
      {pending ? null : (
        <p className="caption detail-hint">
          {eliminated
            ? '重新挑战：回到待消灭，掌握进度从头算，历史作答保留。'
            : '再练一道属于额外练习：只记作答，不推进掌握进度。'}
        </p>
      )}
      <SqGateDialog gate={gate} onClose={() => setGate(null)} />

      {m.variantIds && m.variantIds.length > 0 ? (
        <div className="variants-entry">
          <button type="button" className="link-btn" onClick={() => navigate('variants')}>
            <BookOpen size={15} aria-hidden="true" />
            查看这道题的同类题组
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <section className="timeline" aria-labelledby="d-timeline">
        <h3 className="section-title" id="d-timeline">
          时间线
        </h3>
        <ol className="timeline-list">
          {events.map((e) => (
            <li key={e.id}>
              <span className={cx('tl-dot', e.type === 'attempt' && 'is-attempt')} aria-hidden="true" />
              <div className="tl-main">
                <div className="tl-title">{e.title}</div>
                {e.detail ? (
                  <div className="tl-detail">
                    <MathText text={e.detail} />
                  </div>
                ) : null}
              </div>
              <time className="tl-time">{rel(e.at, L)}</time>
            </li>
          ))}
        </ol>
      </section>

      {m.status === 'active' && m.skipCount > 0 ? (
        <Note tone="info">已跳过 {m.skipCount} 次（连续 2 次会顺延 1 天）。</Note>
      ) : null}
    </article>
  );
}

function rel(iso: string, ref: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);
  const [y, mo, da] = day.split('-').map(Number);
  const [ry, rm, rd] = ref.split('-').map(Number);
  const diff = Math.round((Date.UTC(y, mo - 1, da) - Date.UTC(ry, rm - 1, rd)) / 86400_000);
  const base = `${mo}月${da}日`;
  if (diff === 0) return `今天 · ${base}`;
  if (diff === -1) return `昨天 · ${base}`;
  if (diff === -2) return `前天 · ${base}`;
  return base;
}

/* ------------------------------------------------------------------ *
 * P12 · 掌握度
 * ------------------------------------------------------------------ */

export function MasteryPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const L = today();
  void L;
  const groups = new Map<string, { pending: number; active: number; observing: number; eliminated: number; due: number; q: typeof s.questions[string] }>();
  for (const m of mistakesFor(s.currentSubject, s)) {
    const g = groups.get(m.primaryKpId) ?? { pending: 0, active: 0, observing: 0, eliminated: 0, due: 0, q: s.questions[m.questionId] };
    if (m.status === 'needs_confirmation') g.pending += 1;
    else if (m.status === 'eliminated') g.eliminated += 1;
    else {
      if (m.streak === 2) g.observing += 1;
      else g.active += 1;
      if (m.dueDate && m.dueDate <= today()) g.due += 1;
    }
    groups.set(m.primaryKpId, g);
  }
  const size = (g: { pending: number; active: number; observing: number; eliminated: number }) => g.pending + g.active + g.observing + g.eliminated;
  const list = [...groups.entries()].sort((a, b) => size(b[1]) - size(a[1]));
  const wide = layout === 'win' || layout === 'tablet-h';

  return (
    <div className={cx('page page-mastery', wide && 'is-rail')}>
      <div className="mastery-main">
        <header className="page-head">
          <h1 className="h1 page-h1">掌握度</h1>
          <p className="lead">按知识点看：哪些还没过关、哪些已经稳了。点一个知识点，直接看它名下的错题。</p>
          <SubjectSwitch />
        </header>

        {list.length === 0 ? (
          <div className="card book-empty">
            <h2 className="h3">还没有掌握度数据</h2>
            <p className="lead">先收一道不会的题并确认卡点，这里会按知识点出现分组。</p>
            <Button onClick={() => navigate('today')}>回到今日</Button>
          </div>
        ) : (
          <div className="mastery-list">
            {list.map(([id, g]) => {
              const total = g.pending + g.active + g.observing + g.eliminated;
              return (
                <button key={id} type="button" className="mastery-row card" onClick={() => openKp(id)}>
                  <div className="mr-head">
                    <div>
                      <div className="mr-name">{kpDisplayName(g.q)}</div>
                      <div className="caption">
                        {kpChapterName(g.q)} · 共 {total} 道
                      </div>
                    </div>
                    <ChevronRight size={18} className="row-chev" aria-hidden="true" />
                  </div>
                  <div className="mr-counts">
                    {g.pending > 0 ? <Chip tone="pending">待确认 {g.pending}</Chip> : null}
                    {g.active > 0 ? <Chip tone="active">待消灭 {g.active}</Chip> : null}
                    {g.observing > 0 ? <Chip tone="observing">观察中 {g.observing}</Chip> : null}
                    {g.eliminated > 0 ? <Chip tone="eliminated">已消灭 {g.eliminated}</Chip> : null}
                    {g.due > 0 ? <Chip tone="pending">今天到期 {g.due}</Chip> : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
        <p className="caption mastery-note">
          <Target size={14} aria-hidden="true" /> 已消灭 = 连续 3 个学习日各独立做对 1 次；观察中 = 已连续独立做对 2 次（3 天后再复习）。待确认的题不计入掌握统计。
        </p>
      </div>
      {wide ? (
        <aside className="rail-inner mastery-rail" aria-label="掌握度说明">
          <section>
            <h2 className="rail-title">怎么读这页</h2>
            <ul className="rail-rule-list">
              <li>先看“待消灭”和“观察中”多的知识点，它们是当前的主战场。</li>
              <li>“已消灭”不是永远告别：到期不再强制安排，想练可以手动重新挑战。</li>
              <li>“待确认”只算收进来的题，确认卡点后才会进入统计。</li>
            </ul>
          </section>
          <section>
            <h2 className="rail-title">数据来源</h2>
            <p className="caption">错题与知识点均来自真实题库收录；本页统计只按你收进错题本的题聚合，不展示整库题目。</p>
          </section>
        </aside>
      ) : null}
    </div>
  );
}