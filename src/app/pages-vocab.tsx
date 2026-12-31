import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Eye,
  FileText,
  RotateCcw,
  Scroll,
  Search,
  Sparkles,
  Target,
  Trophy,
  X,
} from '../ui/icons';
import { Button, Chip, Note, Sheet, cx } from '../ui/components';
import {
  chapterProgress,
  chapterShortName,
  consumeOpenCustomSelection,
  dueCount,
  errorHitTotal,
  filterAndSortCards,
  formatDueLabel,
  gradeVocabAnswer,
  importErrors,
  isOpenCustomSelectionRequested,
  learnedCount,
  loadCustomSelection,
  loadVocabBook,
  loadVocabState,
  masteredCount,
  pointsPerQuestion,
  rateCard,
  recordVocabTestResult,
  recommendationReasons,
  saveCustomSelection,
  saveVocabState,
  saveVocabTest,
  scoreCard,
  scoreVocabTest,
  type ImportResult,
  type VocabBook,
  type VocabCard,
  type VocabMode,
  type VocabRating,
  type VocabState,
  type VocabTestRecord,
  type VocabTestRecordItem,
} from '../vocab/vocab';
import '../styles/vocab.css';

function PromptText({ prompt }: { prompt: string }) {
  const parts = prompt.split(/(〔　　〕)/g);
  return (
    <>
      {parts.map((p, i) =>
        p === '〔　　〕' ? (
          <span key={i} className="vocab-blank" aria-label="挖空">
            （　　）
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function ratingLabel(rating: VocabRating | undefined): string {
  if (rating === 'know') return '会';
  if (rating === 'fuzzy') return '模糊';
  if (rating === 'unknown') return '不会';
  return '未背';
}

export function VocabPage() {
  const [book, setBook] = useState<VocabBook | null>(null);
  const [loadError, setLoadError] = useState('');
  const [state, setState] = useState<VocabState>(() => loadVocabState());
  const [openedFromMistakes] = useState(() => isOpenCustomSelectionRequested());
  const [mode, setMode] = useState<VocabMode>(() => (openedFromMistakes ? 'custom' : 'today'));
  const [chapterNo, setChapterNo] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const [importSummary, setImportSummary] = useState<ImportResult | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [customIds, setCustomIds] = useState<string[]>(() => loadCustomSelection());
  const [customPicking, setCustomPicking] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerChapter, setPickerChapter] = useState<number | 'all'>('all');
  const [testOpen, setTestOpen] = useState(false);
  const [testCount, setTestCount] = useState<number | 'all'>(10);
  const [testPhase, setTestPhase] = useState<'idle' | 'running' | 'result'>('idle');
  const [testQueue, setTestQueue] = useState<VocabCard[]>([]);
  const [testIndex, setTestIndex] = useState(0);
  const [testAnswer, setTestAnswer] = useState('');
  const [testItems, setTestItems] = useState<VocabTestRecordItem[]>([]);
  const [testResult, setTestResult] = useState<VocabTestRecord | null>(null);
  const [testScopeLabel, setTestScopeLabel] = useState('');

  useEffect(() => {
    let alive = true;
    loadVocabBook()
      .then((b) => {
        if (alive) setBook(b);
      })
      .catch((e) => {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    consumeOpenCustomSelection();
  }, []);

  useEffect(() => {
    saveCustomSelection(customIds);
  }, [customIds]);

  useEffect(() => {
    const main = document.querySelector('.main');
    if (main instanceof HTMLElement) main.scrollTo({ top: 0, behavior: 'auto' });
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.documentElement.scrollTo({ top: 0, behavior: 'auto' });
    document.body.scrollTo({ top: 0, behavior: 'auto' });
  }, [testPhase, customPicking, mode]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const queue = useMemo(() => {
    if (!book) return [];
    return filterAndSortCards(book, state, mode, chapterNo, query, now, customIds);
  }, [book, state, mode, chapterNo, query, now, customIds]);

  const pickerCards = useMemo(() => {
    if (!book) return [];
    const q = pickerQuery.trim().toLowerCase();
    return book.cards.filter((c) => {
      if (pickerChapter !== 'all' && c.chapterNo !== pickerChapter) return false;
      if (!q) return true;
      const hay = `${c.chapter} ${c.section} ${c.subsection} ${c.prompt} ${c.answer} ${c.fullText} ${c.hotName}`.toLowerCase();
      return hay.includes(q);
    });
  }, [book, pickerQuery, pickerChapter]);

  const card = useMemo(() => {
    if (!queue.length) return null;
    return queue.find((c) => c.id === currentId) ?? queue[0];
  }, [queue, currentId]);

  // 当前卡被移出队列（例如“到期复习”里答对后不再到期）→ 自动落到下一张
  useEffect(() => {
    if (!queue.length) {
      setCurrentId(null);
      return;
    }
    if (!currentId || !queue.some((c) => c.id === currentId)) {
      setCurrentId(queue[0].id);
      setRevealed(false);
    }
  }, [queue, currentId]);

  const stats = useMemo(() => {
    if (!book) {
      return { total: 0, due: 0, learned: 0, mastered: 0, errorHits: 0, today: 0 };
    }
    return {
      total: book.totalCards,
      due: dueCount(book, state, now),
      learned: learnedCount(book, state),
      mastered: masteredCount(book, state),
      errorHits: errorHitTotal(state),
      today: filterAndSortCards(book, state, 'today', null, '', now).length,
    };
  }, [book, state, now]);

  const topReco = useMemo(() => {
    if (!book) return [];
    return filterAndSortCards(book, state, 'today', null, '', now).slice(0, 5);
  }, [book, state, now]);

  const stat = card ? state.stats[card.id] : undefined;
  const previewReasons = card ? recommendationReasons(card, stat, now) : [];
  const totalProgress = stats.total ? Math.round((stats.learned / stats.total) * 100) : 0;
  const selectedChapter = book && chapterNo != null ? book.chapters.find((c) => c.chapterNo === chapterNo) ?? null : null;
  const scopeLabel = mode === 'today'
    ? '今日推荐'
    : mode === 'due'
      ? '到期复习'
      : mode === 'custom'
        ? `自定义已选 ${customIds.length} 张`
        : selectedChapter
          ? chapterShortName(selectedChapter.chapter)
          : '全部教库';

  const updateState = (next: VocabState) => {
    setState(next);
    saveVocabState(next);
  };

  const resetView = () => {
    setCurrentId(null);
    setRevealed(false);
  };

  const clearTest = () => {
    setTestPhase('idle');
    setTestQueue([]);
    setTestIndex(0);
    setTestAnswer('');
    setTestItems([]);
    setTestResult(null);
    setTestScopeLabel('');
  };

  const pickMode = (next: VocabMode) => {
    clearTest();
    setMode(next);
    if (next !== 'chapter') setChapterNo(null);
    if (next !== 'custom') setCustomPicking(false);
    resetView();
  };

  const openCustomPicker = () => {
    clearTest();
    setMode('custom');
    setChapterNo(null);
    setQuery('');
    setCustomPicking(true);
    resetView();
  };

  const pickChapter = (no: number) => {
    clearTest();
    setChapterNo(no);
    setMode('chapter');
    setCustomPicking(false);
    resetView();
  };

  const toggleCustomCard = (id: string) => {
    setCustomIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectVisibleCustom = () => {
    setCustomIds((prev) => [...new Set([...prev, ...pickerCards.map((c) => c.id)])]);
  };

  const clearCustomSelection = () => {
    setCustomIds([]);
  };

  const pickCard = (id: string) => {
    setCurrentId(id);
    setRevealed(false);
  };

  const goRelative = (delta: number) => {
    if (!card || !queue.length) return;
    const i = queue.findIndex((c) => c.id === card.id);
    const next = queue[(i + delta + queue.length) % queue.length];
    if (next) pickCard(next.id);
  };

  const handleRate = (rating: VocabRating) => {
    if (!card) return;
    const nextState = rateCard(state, card.id, rating, Date.now());
    updateState(nextState);
    const i = queue.findIndex((c) => c.id === card.id);
    const nextCard = queue[i + 1] ?? queue[i - 1] ?? queue[0];
    setRevealed(false);
    setCurrentId(nextCard && nextCard.id !== card.id ? nextCard.id : null);
  };

  const startTest = () => {
    if (!book || !queue.length) return;
    const count = testCount === 'all' ? queue.length : Math.min(testCount, queue.length);
    const picked = queue.slice(0, count);
    setTestQueue(picked);
    setTestIndex(0);
    setTestItems([]);
    setTestAnswer('');
    setTestResult(null);
    setTestScopeLabel(scopeLabel);
    setTestOpen(false);
    setCustomPicking(false);
    setTestPhase('running');
    resetView();
  };

  const finishTest = (items: VocabTestRecordItem[]) => {
    const total = items.length;
    const correct = items.filter((i) => i.correct).length;
    const nowTs = Date.now();
    updateState(recordVocabTestResult(
      state,
      items.map((i) => ({ cardId: i.cardId, correct: i.correct })),
      nowTs,
    ));
    const record: VocabTestRecord = {
      id: `vocab-test-${nowTs}`,
      at: nowTs,
      scopeLabel: testScopeLabel,
      total,
      correct,
      score: scoreVocabTest(total, correct),
      perQuestion: pointsPerQuestion(total),
      items,
    };
    saveVocabTest(record);
    setTestItems(items);
    setTestResult(record);
    setTestPhase('result');
  };

  const submitTestAnswer = (skip: boolean) => {
    const current = testQueue[testIndex];
    if (!current) return;
    const answerText = skip ? '' : testAnswer.trim();
    const grade = gradeVocabAnswer(current, answerText);
    const item: VocabTestRecordItem = {
      cardId: current.id,
      prompt: current.prompt,
      answer: current.answer,
      chapter: current.chapter,
      chapterNo: current.chapterNo,
      section: current.section,
      subsection: current.subsection,
      userAnswer: answerText,
      correct: grade.correct,
    };
    const nextItems = [...testItems, item];
    setTestItems(nextItems);
    if (testIndex + 1 < testQueue.length) {
      setTestIndex(testIndex + 1);
      setTestAnswer('');
    } else {
      finishTest(nextItems);
    }
  };

  const retestWrong = () => {
    if (!book || !testResult) return;
    const wrongSet = new Set(testResult.items.filter((i) => !i.correct).map((i) => i.cardId));
    const wrongCards = book.cards.filter((c) => wrongSet.has(c.id));
    if (!wrongCards.length) return;
    setTestQueue(wrongCards);
    setTestIndex(0);
    setTestItems([]);
    setTestAnswer('');
    setTestResult(null);
    setTestScopeLabel(`错题重测 · ${wrongCards.length} 题`);
    setTestPhase('running');
  };

  const handleImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then((t) => {
      setImportText(t);
      setImportError('');
      setImportSummary(null);
    }).catch(() => setImportError('文件读取失败，请重试'));
    e.target.value = '';
  };

  const handleImport = () => {
    if (!book) return;
    if (!importText.trim()) {
      setImportError('先粘贴错题清单，或选择一个 txt / csv / json 文件');
      return;
    }
    const res = importErrors(state, book, importText, Date.now());
    if (!res.items.length) {
      setImportError('没有识别到有效错题。可以每行粘贴一道错题题干或知识点。');
      setImportSummary(null);
      return;
    }
    updateState(res.state);
    setImportSummary(res);
    setImportError('');
    clearTest();
    setCustomPicking(false);
    setMode('today');
    setChapterNo(null);
    setQuery('');
    resetView();
  };

  const clearImport = () => {
    setImportText('');
    setImportSummary(null);
    setImportError('');
  };

  if (loadError) {
    return (
      <div className="page page-vocab" data-vocab-page="1" data-vocab-state="error">
        <Note tone="error">
          <div className="vocab-error">
            <strong>背诵教库加载失败</strong>
            <span>{loadError}</span>
            <Button size="sm" onClick={() => { setLoadError(''); loadVocabBook().then(setBook).catch((e) => setLoadError(String(e))); }}>
              重试
            </Button>
          </div>
        </Note>
      </div>
    );
  }

  if (!book) {
    return (
      <div className="page page-vocab" data-vocab-page="1" data-vocab-state="loading">
        <div className="vocab-loading">
          <Scroll size={28} aria-hidden="true" />
          <span>正在载入《机械基础》背诵教库…</span>
        </div>
      </div>
    );
  }

  const testWrongItems = testResult ? testResult.items.filter((i) => !i.correct) : [];
  const testWeakChapters = book && testWrongItems.length
    ? book.chapters
        .map((ch) => ({
          chapter: ch.chapter,
          chapterNo: ch.chapterNo,
          count: testWrongItems.filter((i) => i.chapterNo === ch.chapterNo).length,
        }))
        .filter((w) => w.count > 0)
        .sort((a, b) => b.count - a.count)
    : [];
  const testPreviewCount = testCount === 'all' ? queue.length : Math.min(testCount, queue.length);
  const testPreviewPoints = pointsPerQuestion(testPreviewCount);

  return (
    <div
      className="page page-vocab"
      data-vocab-page="1"
      data-vocab-state="ready"
      data-vocab-cards={book.totalCards}
      data-vocab-mode={mode}
      data-vocab-test-phase={testPhase}
      data-vocab-custom-count={customIds.length}
      data-vocab-current={card?.id ?? ''}
    >
      <header className="page-head vocab-head">
        <div className="vocab-eyebrow">
          <Scroll size={15} aria-hidden="true" />
          背诵 · 机械基础
        </div>
        <h1 className="h1 page-h1">先背最值钱的章节。</h1>
        <p className="lead">
          教库来自《机械基础》合订本。按 2014—2024 真题章节权重、到期复习和你的错题清单排序，每天先背最该背的。
        </p>
        <div className="vocab-head-actions">
          <Button icon={<ClipboardPaste size={16} aria-hidden="true" />} onClick={() => { setImportSummary(null); setImportError(''); setImportOpen(true); }} data-vocab-import-open="1">
            导入错题清单
          </Button>
          <Button variant="secondary" icon={<Trophy size={16} aria-hidden="true" />} onClick={() => setTestOpen(true)} disabled={!queue.length || testPhase !== 'idle'} data-vocab-test-open="1">
            背诵测试
          </Button>
          <Button variant="secondary" icon={<Target size={16} aria-hidden="true" />} onClick={() => setWeightsOpen(true)}>
            章节权重说明
          </Button>
        </div>
      </header>

      <section className="vocab-stats" aria-label="背诵概览">
        <div className="vocab-stat">
          <span className="vocab-stat-num">{stats.today}</span>
          <span className="vocab-stat-label">今日优先</span>
          <span className="vocab-stat-sub">按考频 × 到期 × 错题排序</span>
        </div>
        <div className="vocab-stat">
          <span className="vocab-stat-num">{stats.due}</span>
          <span className="vocab-stat-label">到期复习</span>
          <span className="vocab-stat-sub">未背 + 到期一题不落</span>
        </div>
        <div className="vocab-stat">
          <span className="vocab-stat-num">{stats.mastered}<small> / {stats.total}</small></span>
          <span className="vocab-stat-label">已掌握</span>
          <span className="vocab-stat-sub">连续两次答“会”</span>
        </div>
        <div className="vocab-stat">
          <span className="vocab-stat-num">{stats.errorHits}</span>
          <span className="vocab-stat-label">错题命中</span>
          <span className="vocab-stat-sub">{state.imported.length} 条外部错题已映射</span>
        </div>
      </section>

      <div className="vocab-progress-bar" role="progressbar" aria-label="教库学习进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={totalProgress}>
        <span style={{ width: `${totalProgress}%` }} />
        <em>已背过 {stats.learned} / {stats.total} 张 · {totalProgress}%</em>
      </div>

      <div className="vocab-layout">
        <aside className="vocab-side">
          <section className="card vocab-reco-card">
            <div className="vocab-side-head">
              <div>
                <h2 className="section-title">今日优先背</h2>
                <p className="caption">点一张直接开始</p>
              </div>
              <Sparkles size={18} aria-hidden="true" />
            </div>
            <ol className="vocab-reco-list">
              {topReco.map((c, i) => {
                const s = state.stats[c.id];
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={cx('vocab-reco-item', card?.id === c.id && 'is-active')}
                      onClick={() => { pickMode('today'); pickCard(c.id); }}
                    >
                      <span className="vocab-reco-rank">{i + 1}</span>
                      <span className="vocab-reco-body">
                        <span className="vocab-reco-chapter">
                          {chapterShortName(c.chapter)}
                          {c.hotLevel ? <b className={`vocab-hot-dot is-${c.hotLevel}`}>{c.hotLevel}</b> : null}
                        </span>
                        <span className="vocab-reco-prompt">{c.prompt.replace('〔　　〕', '____')}</span>
                      </span>
                      <span className="vocab-reco-score">{scoreCard(c, s, now)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="card vocab-filter-card">
            <div className="vocab-side-head">
              <div>
                <h2 className="section-title">按章节背</h2>
                <p className="caption">权重取 11 年真题年均分</p>
              </div>
              <BookOpen size={18} aria-hidden="true" />
            </div>
            <div className="vocab-chapter-list" role="list">
              {book.chapters
                .slice()
                .sort((a, b) => b.weight - a.weight)
                .map((ch) => {
                  const prog = chapterProgress(book, state, ch.chapterNo);
                  const active = mode === 'chapter' && chapterNo === ch.chapterNo;
                  return (
                    <button
                      key={ch.chapterNo}
                      type="button"
                      className={cx('vocab-chapter-item', active && 'is-active')}
                      onClick={() => pickChapter(ch.chapterNo)}
                    >
                      <span className="vocab-chapter-main">
                        <span className="vocab-chapter-name">{chapterShortName(ch.chapter)}</span>
                        <span className="vocab-chapter-meta">
                          {ch.weight} 分/年 · {prog.mastered}/{prog.total} 已掌握
                        </span>
                      </span>
                      <span className={`vocab-priority is-${ch.priority}`}>{ch.priority}</span>
                    </button>
                  );
                })}
            </div>
          </section>
        </aside>

        <section className="vocab-main" aria-label="背诵卡片">
          <div className="vocab-toolbar">
            <div className="vocab-modes" role="tablist" aria-label="背诵范围">
              {([
                ['today', '今日推荐'],
                ['due', '到期复习'],
                ['all', '全部教库'],
                ['custom', '自定义选'],
              ] as Array<[VocabMode, string]>).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  className={cx('vocab-mode-btn', mode === m && 'is-on')}
                  onClick={() => (m === 'custom' ? openCustomPicker() : pickMode(m))}
                  data-vocab-mode-tab={m}
                >
                  {label}
                  {m === 'custom' && customIds.length ? <span className="vocab-mode-count">{customIds.length}</span> : null}
                </button>
              ))}
              {selectedChapter ? (
                <button type="button" role="tab" aria-selected className="vocab-mode-btn is-on">
                  {chapterShortName(selectedChapter.chapter)}
                </button>
              ) : null}
            </div>
            {mode === 'custom' && !customPicking && customIds.length ? (
              <button type="button" className="link-btn vocab-picker-adjust" onClick={openCustomPicker} data-vocab-picker-adjust="1">
                调整选择
              </button>
            ) : null}
            <label className="vocab-search">
              <Search size={16} aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => { setQuery(e.target.value); resetView(); }}
                placeholder="搜章节、考点、题干…"
                aria-label="搜索背诵卡"
              />
              {query ? (
                <button type="button" className="vocab-search-clear" onClick={() => { setQuery(''); resetView(); }} aria-label="清空搜索">
                  <X size={14} aria-hidden="true" />
                </button>
              ) : null}
            </label>
          </div>

          {testPhase === 'running' && testQueue[testIndex] ? (
            <div
              className="card vocab-test"
              data-vocab-test="running"
              data-vocab-test-card={testQueue[testIndex].id}
              data-vocab-test-index={testIndex}
              data-vocab-test-total={testQueue.length}
            >
              <div className="vocab-test-top">
                <span className="vocab-test-badge"><Trophy size={15} aria-hidden="true" /> 背诵测试</span>
                <span className="vocab-test-scope">{testScopeLabel}</span>
                <span className="vocab-test-progress-text">{testIndex + 1} / {testQueue.length}</span>
              </div>
              <div className="vocab-test-progress" aria-hidden="true">
                <span style={{ width: `${(testIndex / testQueue.length) * 100}%` }} />
              </div>
              <div className="vocab-card-top">
                <Chip tone={testQueue[testIndex].priority === 'S' ? 'active' : testQueue[testIndex].priority === 'A' ? 'pending' : 'info'}>
                  {chapterShortName(testQueue[testIndex].chapter)}
                </Chip>
                <span className="vocab-section-code">{testQueue[testIndex].sectionCode || '总览'}</span>
                {testQueue[testIndex].hotLevel ? (
                  <span className={`vocab-hot-badge is-${testQueue[testIndex].hotLevel}`}>
                    {testQueue[testIndex].hotLevel} 级高频考点 · {testQueue[testIndex].hotCode}
                  </span>
                ) : null}
                <span className="vocab-weight-tag">{testQueue[testIndex].weight} 分/年</span>
              </div>
              <div className="vocab-card-sub">{testQueue[testIndex].subsection || testQueue[testIndex].section}</div>
              <div className="vocab-prompt-label">请填写空缺内容</div>
              <div className="vocab-prompt">
                <PromptText prompt={testQueue[testIndex].prompt} />
              </div>
              <form className="vocab-test-form" onSubmit={(e) => { e.preventDefault(); submitTestAnswer(false); }}>
                <input
                  className="vocab-test-input"
                  value={testAnswer}
                  onChange={(e) => setTestAnswer(e.target.value)}
                  placeholder="输入答案，回车提交"
                  aria-label="你的答案"
                  autoComplete="off"
                  autoFocus
                  data-vocab-test-input="1"
                />
                <div className="vocab-test-actions">
                  <Button type="submit" block data-vocab-test-submit="1">提交答案</Button>
                  <Button type="button" variant="quiet" block onClick={() => submitTestAnswer(true)} data-vocab-test-skip="1">
                    不会，跳过
                  </Button>
                </div>
              </form>
              <div className="vocab-test-hint">
                满分 100 分 · 共 {testQueue.length} 题 · 每题 {pointsPerQuestion(testQueue.length)} 分，答错扣该题分
              </div>
            </div>
          ) : testPhase === 'result' && testResult ? (
            <div className="card vocab-test vocab-test-result" data-vocab-test="result" data-vocab-test-score={testResult.score}>
              <div className="vocab-test-result-head">
                <div className="vocab-test-badge"><Trophy size={15} aria-hidden="true" /> {testResult.scopeLabel} · 背诵测试</div>
                <div className="vocab-test-score-line">
                  <strong className="vocab-test-score">{testResult.score}</strong>
                  <span>分 <small>/ 100</small></span>
                </div>
                <p className="vocab-test-summary">
                  共 {testResult.total} 题，答对 {testResult.correct} 题，答错 {testResult.total - testResult.correct} 题；
                  每题 {testResult.perQuestion} 分，错 1 题扣 {testResult.perQuestion} 分。
                </p>
              </div>
              <div className="vocab-test-plan">
                <CheckCircle2 size={16} aria-hidden="true" />
                已按背诵复习法排期：答对 3 天后复习，答错 4 小时后重新出现，并写入错题分析。
              </div>
              {testWeakChapters.length ? (
                <div className="vocab-test-weak">
                  <span>薄弱章节</span>
                  {testWeakChapters.map((w) => (
                    <b key={w.chapterNo}>{chapterShortName(w.chapter)} · {w.count} 题</b>
                  ))}
                </div>
              ) : (
                <div className="vocab-test-weak is-ok">全对，没有薄弱章节。</div>
              )}
              <div className="vocab-test-review">
                <div className="vocab-test-review-head">
                  <h3 className="section-title">错题分析</h3>
                  <span className="caption">{testWrongItems.length} 道需要重背</span>
                </div>
                {testWrongItems.length ? testWrongItems.map((item, i) => (
                  <article key={`${item.cardId}-${i}`} className="vocab-test-wrong" data-vocab-test-wrong={item.cardId}>
                    <div className="vocab-test-wrong-meta">
                      {chapterShortName(item.chapter)} · {item.section}{item.subsection ? ` · ${item.subsection}` : ''}
                    </div>
                    <div className="vocab-test-wrong-prompt"><PromptText prompt={item.prompt} /></div>
                    <div className="vocab-test-wrong-answers">
                      <span><em>你的答案</em>{item.userAnswer || '未作答'}</span>
                      <span><em>正确答案</em><strong>{item.answer}</strong></span>
                    </div>
                  </article>
                )) : <Note tone="ok">这次全部答对，不需要重背。</Note>}
              </div>
              <div className="vocab-test-result-actions">
                {testWrongItems.length ? (
                  <Button onClick={retestWrong} data-vocab-test-retry-wrong="1">错题重测（{testWrongItems.length} 题）</Button>
                ) : null}
                <Button variant="secondary" onClick={() => setTestOpen(true)} disabled={!queue.length}>再测一次</Button>
                <Button variant="quiet" onClick={clearTest}>返回背诵</Button>
              </div>
            </div>
          ) : mode === 'custom' && customPicking ? (
            <div className="card vocab-picker" data-vocab-picker="1">
              <div className="vocab-picker-head">
                <div>
                  <h2 className="section-title">自定义选知识点</h2>
                  <p className="caption">勾选要背或要测的卡，可跨章节；已选 {customIds.length} 张。</p>
                </div>
                <Button variant="quiet" size="sm" onClick={selectVisibleCustom} disabled={!pickerCards.length}>
                  全选当前 {pickerCards.length} 张
                </Button>
              </div>
              <div className="vocab-picker-tools">
                <select
                  className="vocab-picker-select"
                  value={pickerChapter}
                  onChange={(e) => setPickerChapter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                  aria-label="按章节筛选知识点"
                >
                  <option value="all">全部章节</option>
                  {book.chapters
                    .slice()
                    .sort((a, b) => b.weight - a.weight)
                    .map((ch) => (
                      <option key={ch.chapterNo} value={ch.chapterNo}>
                        {chapterShortName(ch.chapter)}（{ch.cardCount}）
                      </option>
                    ))}
                </select>
                <label className="vocab-search vocab-picker-search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    value={pickerQuery}
                    onChange={(e) => setPickerQuery(e.target.value)}
                    placeholder="搜章节、考点、题干、答案…"
                    aria-label="搜索要选的知识点"
                  />
                  {pickerQuery ? (
                    <button type="button" className="vocab-search-clear" onClick={() => setPickerQuery('')} aria-label="清空搜索">
                      <X size={14} aria-hidden="true" />
                    </button>
                  ) : null}
                </label>
              </div>
              <div className="vocab-picker-list">
                {pickerCards.length ? pickerCards.map((c) => {
                  const checked = customIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={cx('vocab-picker-item', checked && 'is-checked')}
                      onClick={() => toggleCustomCard(c.id)}
                      aria-pressed={checked}
                      data-vocab-picker-card={c.id}
                    >
                      <span className="vocab-picker-check" aria-hidden="true">{checked ? '✓' : ''}</span>
                      <span className="vocab-picker-main">
                        <span className="vocab-picker-meta">
                          {chapterShortName(c.chapter)} · {c.sectionCode || '总览'}
                          {c.hotLevel ? ` · ${c.hotLevel} 级高频` : ''}
                        </span>
                        <span className="vocab-picker-prompt">{c.prompt.replace('〔　　〕', '____')}</span>
                        <span className="vocab-picker-answer">答案：{c.answer}</span>
                      </span>
                    </button>
                  );
                }) : (
                  <div className="vocab-picker-empty">没有匹配的知识点，换个关键词或章节。</div>
                )}
              </div>
              <div className="vocab-picker-foot">
                <span>已选 <strong>{customIds.length}</strong> 张</span>
                <div className="vocab-picker-foot-actions">
                  <Button variant="quiet" size="sm" onClick={clearCustomSelection} disabled={!customIds.length}>清空</Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={startTest}
                    disabled={!customIds.length}
                    data-vocab-picker-test="1"
                  >
                    测试已选（{customIds.length}）
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => { if (!customIds.length) return; setCustomPicking(false); resetView(); }}
                    disabled={!customIds.length}
                    data-vocab-picker-start="1"
                  >
                    开始背这套（{customIds.length} 张）
                  </Button>
                </div>
              </div>
            </div>
          ) : card ? (
            <>
              <article className="card vocab-card" data-vocab-card={card.id} data-vocab-revealed={String(revealed)}>
                <div className="vocab-card-top">
                  <Chip tone={card.priority === 'S' ? 'active' : card.priority === 'A' ? 'pending' : 'info'}>
                    {chapterShortName(card.chapter)}
                  </Chip>
                  <span className="vocab-section-code">{card.sectionCode || '总览'}</span>
                  {card.hotLevel ? <span className={`vocab-hot-badge is-${card.hotLevel}`}>{card.hotLevel} 级高频考点 · {card.hotCode}</span> : null}
                  <span className="vocab-weight-tag">{card.weight} 分/年</span>
                </div>

                <div className="vocab-card-sub">{card.subsection || card.section}</div>

                <div className="vocab-prompt-label">挖空默背</div>
                <div className="vocab-prompt">
                  <PromptText prompt={card.prompt} />
                </div>

                {revealed ? (
                  <div className="vocab-answer" data-vocab-answer="1">
                    <div className="vocab-answer-head">
                      <CheckCircle2 size={17} aria-hidden="true" />
                      答案
                    </div>
                    <div className="vocab-answer-text">{card.answer}</div>
                    <div className="vocab-answer-source">{card.source}</div>
                  </div>
                ) : (
                  <div className="vocab-mask">
                    <Eye size={18} aria-hidden="true" />
                    <span>先在心里默背，再点「看答案」。</span>
                  </div>
                )}

                {revealed ? (
                  <div className="vocab-rate-row" role="group" aria-label="背诵结果">
                    <Button variant="danger" block onClick={() => handleRate('unknown')} data-vocab-rate="unknown">
                      不会
                    </Button>
                    <Button variant="secondary" block onClick={() => handleRate('fuzzy')} data-vocab-rate="fuzzy">
                      模糊
                    </Button>
                    <Button block onClick={() => handleRate('know')} data-vocab-rate="know">
                      会
                    </Button>
                  </div>
                ) : (
                  <Button block icon={<Eye size={17} aria-hidden="true" />} onClick={() => setRevealed(true)} data-vocab-reveal="1">
                    看答案
                  </Button>
                )}

                <div className="vocab-card-foot">
                  <div className="vocab-reasons">
                    {previewReasons.map((r) => <span key={r}>{r}</span>)}
                  </div>
                  <div className="vocab-foot-right">
                    <button type="button" className="link-btn" onClick={() => setSourceOpen(true)} data-vocab-source-open="1">
                      看合订本原文
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="vocab-card-stat">
                  已背 {stat?.seen ?? 0} 次 · 上次 {ratingLabel(stat?.lastRating)} · 下次 {formatDueLabel(stat, now)}
                  {stat?.errorHits ? ` · 错题命中 ${stat.errorHits} 次` : ''}
                </div>
              </article>

              <div className="vocab-pager">
                <Button variant="quiet" size="sm" icon={<ChevronLeft size={15} aria-hidden="true" />} onClick={() => goRelative(-1)} disabled={queue.length < 2}>
                  上一张
                </Button>
                <span className="vocab-pager-count">
                  {queue.findIndex((c) => c.id === card.id) + 1} / {queue.length}
                  <small>
                    {mode === 'today'
                      ? '今日优先队列'
                      : mode === 'due'
                        ? '到期队列'
                        : mode === 'custom'
                          ? '自定义队列'
                          : selectedChapter
                            ? chapterShortName(selectedChapter.chapter)
                            : '全部教库'}
                  </small>
                </span>
                <Button variant="quiet" size="sm" onClick={() => goRelative(1)} disabled={queue.length < 2}>
                  下一张
                  <ChevronRight size={15} aria-hidden="true" />
                </Button>
              </div>
            </>
          ) : (
            <div className="card vocab-empty">
              <RotateCcw size={26} aria-hidden="true" />
              <h2 className="section-title">{mode === 'custom' && !customIds.length ? '还没有自定义选卡' : '这个范围暂时没有卡片'}</h2>
              <p className="caption">
                {mode === 'custom' && !customIds.length ? '去「自定义选」勾选要背或要测的知识点，跨章节也可以。' : '换一个章节，或清空搜索词再试。'}
              </p>
              {mode === 'custom' && !customIds.length ? (
                <Button variant="secondary" size="sm" onClick={openCustomPicker}>去自定义选</Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => { setQuery(''); pickMode('today'); }}>
                  回到今日推荐
                </Button>
              )}
            </div>
          )}
        </section>
      </div>

      <Sheet open={importOpen} onClose={() => setImportOpen(false)} title="导入错题清单" wide>
        <div className="vocab-sheet">
          <p className="caption">
            支持直接粘贴、txt、csv、json。每行一道错题或一个知识点；系统会把它映射到合订本章节和卡片，之后「今日推荐」会自动加权。
          </p>
          <div className="vocab-import-actions">
            <label className="btn btn-secondary btn-sm vocab-file-btn">
              <FileText size={15} aria-hidden="true" />
              选择文件
              <input type="file" accept=".txt,.csv,.json,text/plain,text/csv,application/json" onChange={handleImportFile} />
            </label>
            <Button variant="quiet" size="sm" onClick={clearImport}>清空</Button>
          </div>
          <textarea
            className="textarea vocab-import-textarea"
            value={importText}
            onChange={(e) => { setImportText(e.target.value); setImportError(''); setImportSummary(null); }}
            placeholder={'每行一条，例如：\n液压缸差动连接计算\n滚动轴承代号 6205\n平键连接工作面\n平带与V带的承载能力比较'}
            aria-label="错题清单文本"
            rows={10}
          />
          {importError ? <Note tone="error">{importError}</Note> : null}
          {importSummary ? (
            <div className="vocab-import-result" data-vocab-import-result="1">
              <Note tone="ok">
                已识别 <strong>{importSummary.items.length}</strong> 条错题，已匹配 <strong>{importSummary.items.filter((it) => it.cardId).length}</strong> 条，
                未匹配 <strong>{importSummary.items.filter((it) => !it.cardId).length}</strong> 条；命中 <strong>{importSummary.weakChapters.length}</strong> 个薄弱章节。
              </Note>
              {importSummary.weakChapters.length ? (
                <div className="vocab-weak-list">
                  {importSummary.weakChapters.slice(0, 6).map((w) => (
                    <button
                      key={w.chapterNo}
                      type="button"
                      className="vocab-weak-item"
                      onClick={() => { setImportOpen(false); pickChapter(w.chapterNo); }}
                    >
                      <span>{chapterShortName(w.chapter)}</span>
                      <b>{w.hits} 条</b>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ) : null}
              <Button
                block
                onClick={() => {
                  const top = importSummary.weakChapters[0];
                  setImportOpen(false);
                  if (top) pickChapter(top.chapterNo);
                  else pickMode('today');
                }}
              >
                {importSummary.weakChapters.length ? '按最薄弱章节开始背' : '回到今日推荐'}
              </Button>
            </div>
          ) : null}
          <div className="vocab-sheet-foot">
            <Button onClick={handleImport} icon={<ClipboardPaste size={16} aria-hidden="true" />} data-vocab-import-submit="1">
              解析并匹配到教库
            </Button>
            <Button variant="quiet" onClick={() => setImportOpen(false)}>取消</Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={testOpen} onClose={() => setTestOpen(false)} title="背诵测试" wide>
        <div className="vocab-sheet">
          <p className="caption">
            测试范围：<strong>{scopeLabel}</strong>（{queue.length} 张）。满分 100 分，按题均分；答错扣该题分。
            结果会按背诵复习法排期，并写入错题分析。
          </p>
          <div className="vocab-test-counts" role="group" aria-label="测试题量">
            {([[10, '10 题'], [20, '20 题'], [30, '30 题'], ['all', '全部']] as Array<[number | 'all', string]>).map(([n, label]) => (
              <button
                key={String(n)}
                type="button"
                className={cx('vocab-test-count-btn', testCount === n && 'is-on')}
                aria-pressed={testCount === n}
                onClick={() => setTestCount(n)}
              >
                {label}
              </button>
            ))}
          </div>
          <Note tone="info">
            本次 {testPreviewCount} 题，每题 {testPreviewPoints} 分，满分 100 分；错 1 题扣 {testPreviewPoints} 分。
            {testCount !== 'all' && queue.length < testCount ? ` 当前范围只有 ${queue.length} 张，按全部 ${queue.length} 题测试。` : ''}
          </Note>
          <div className="vocab-sheet-foot">
            <Button onClick={startTest} disabled={!queue.length} data-vocab-test-start="1">开始测试</Button>
            <Button variant="quiet" onClick={() => setTestOpen(false)}>取消</Button>
          </div>
        </div>
      </Sheet>

      <Sheet open={sourceOpen && Boolean(card)} onClose={() => setSourceOpen(false)} title="合订本原文" wide>
        {card ? (
          <div className="vocab-source-sheet" data-vocab-source={card.id}>
            <div className="vocab-source-path">
              <span>{card.chapter}</span>
              <span>{card.section}</span>
              {card.subsection ? <span>{card.subsection}</span> : null}
            </div>
            <div className="vocab-source-quote">{card.fullText}</div>
            <div className="vocab-source-answer">
              <span>本卡答案</span>
              <strong>{card.answer}</strong>
            </div>
            <div className="vocab-source-note">
              <AlertCircle size={15} aria-hidden="true" />
              只摘录合订本原文，不改写、不补充教材外内容。
            </div>
          </div>
        ) : null}
      </Sheet>

      <Sheet open={weightsOpen} onClose={() => setWeightsOpen(false)} title="章节权重怎么来的" wide>
        <div className="vocab-weights-sheet">
          <p className="caption">
            来源：《天津高考机械基础2014—2024真题统计分析与2027考点预测》论文表4（11 套真题、440 道小题的 16 章年均分值）和表8（S/A 高频考点）；2027 版考纲只作为范围依据。没有编造比例。
          </p>
          <div className="vocab-weight-rule">
            <span><b>S</b> 年均 ≥10 分</span>
            <span><b>A</b> ≥6.5 分</span>
            <span><b>B</b> ≥4 分</span>
            <span><b>C</b> &lt;4 分</span>
          </div>
          <div className="vocab-weight-table-wrap">
            <table className="vocab-weight-table">
              <thead>
                <tr>
                  <th>章节</th>
                  <th>年均分</th>
                  <th>卷面占比</th>
                  <th>级别</th>
                  <th>卡片</th>
                </tr>
              </thead>
              <tbody>
                {book.chapters
                  .slice()
                  .sort((a, b) => b.weight - a.weight)
                  .map((ch) => (
                    <tr key={ch.chapterNo}>
                      <td>{ch.chapter}</td>
                      <td>{ch.weight}</td>
                      <td>{((ch.weight / 150) * 100).toFixed(1)}%</td>
                      <td><span className={`vocab-priority is-${ch.priority}`}>{ch.priority}</span></td>
                      <td>{ch.cardCount}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <p className="caption">
            卡片排序 = 章节年均分值 + 高频考点等级 + 错题命中 + 到期/薄弱状态；低权重章节不删除，只是排在后面。
          </p>
        </div>
      </Sheet>
    </div>
  );
}

export default VocabPage;
