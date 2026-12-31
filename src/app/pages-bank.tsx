import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from '../ui/icons';
import {
  captureBankQuestion,
  setBuilderSeed,
  startBankExtraSession,
  startCustomSession,
  toast,
  useApp,
} from '../state/store';
import {
  SUBJECT_SHORT,
  expandPassageSelection,
  filterQuestions,
  facet,
  isPracticeable,
  isStudyable,
  loadSubject,
  passageRowTitle,
  questionNoRange,
  type BankQuestion,
  type SubjectKey,
} from '../content/bank';
import { Button, Chip, cx } from '../ui/components';
import { MathText } from '../ui/RichText';
import { EmptyArt } from '../ui/Artwork';
import { SubjectSwitch } from './subject-switch';
import type { LayoutMode } from './layout';

const PAGE_SIZE = 40;
const DIFFS = ['容易', '中等', '较难'];

interface Filters {
  q: string;
  module: string;
  paper: string;
  topic: string;
  source: string;
  diff: string;
  type: string;
  choiceOnly: boolean;
}

const EMPTY_FILTERS: Filters = { q: '', module: '', paper: '', topic: '', source: '', diff: '', type: '', choiceOnly: false };

/** 试卷分组：按卷类归成 4 组（近年真题 / 2027 预测 / 2026 模拟 / 专项训练），其余归“其他试卷” */
type PaperGroup = 'real' | 'predict' | 'mock' | 'drill' | 'other';
const PAPER_GROUPS: Array<{ key: PaperGroup; label: string }> = [
  { key: 'real', label: '近年真题' },
  { key: 'predict', label: '2027 预测' },
  { key: 'mock', label: '2026 模拟' },
  { key: 'drill', label: '专项训练' },
  { key: 'other', label: '其他试卷' },
];

function paperGroupOf(q: BankQuestion): PaperGroup {
  const st = q.sourceType || '';
  const yr = q.year ?? 0;
  if (/高补/.test(st)) return 'other';
  if (/专项/.test(st)) return 'drill';
  if (/真题/.test(st)) return 'real';
  if (/考纲样卷|样卷/.test(st)) return yr >= 2027 ? 'predict' : 'mock';
  if (/押题|预测/.test(st)) return yr >= 2027 || /2027/.test(q.paperId) ? 'predict' : 'mock';
  if (/模拟/.test(st)) return /2027/.test(q.paperId) ? 'predict' : 'mock';
  return 'other';
}

/** 卷名：优先 paperTitle，缺省用卷号，不露内部代号 */
function paperLabelOf(q: BankQuestion): string {
  return (q.paperTitle || q.paperId || '未分卷').trim();
}

/**
 * 1.2.0-9 列表行：普通题一行一条；材料题（同一篇 passageKey）合成一条「阅读理解 · 2027样卷1 第16–20题 · 5题」。
 * key 用于详情页定位：普通题 = uid；材料题 = `pg:${passageKey}`。
 */
type BankRow =
  | { key: string; kind: 'single'; bq: BankQuestion }
  | { key: string; kind: 'passage'; passageKey: string; items: BankQuestion[] };

function buildRows(list: BankQuestion[]): BankRow[] {
  const out: BankRow[] = [];
  const byKey = new Map<string, Extract<BankRow, { kind: 'passage' }>>();
  for (const q of list) {
    if (q.passageKey) {
      let row = byKey.get(q.passageKey);
      if (!row) {
        row = { key: `pg:${q.passageKey}`, kind: 'passage', passageKey: q.passageKey, items: [] };
        byKey.set(q.passageKey, row);
        out.push(row);
      }
      row.items.push(q);
    } else {
      out.push({ key: q.uid, kind: 'single', bq: q });
    }
  }
  return out;
}

/** 模块级缓存：切 tab 再回来保留科目 / 搜索词 / 筛选 / 页码 / 详情（B3） */
const bankCache: { subject: SubjectKey; filters: Filters; limit: number; detailUid: string | null } = {
  subject: 'math',
  filters: EMPTY_FILTERS,
  limit: PAGE_SIZE,
  detailUid: null,
};

function SkeletonRows({ rows = 8 }: { rows?: number }) {
  return (
    <div className="skeleton-wrap" role="status" aria-label="题库加载中">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton-row" key={i}>
          <div className="skeleton-line is-title" />
          <div className="skeleton-line is-sub" />
        </div>
      ))}
    </div>
  );
}

export function BankPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const [subject, setSubject] = useState<SubjectKey>(s.currentSubject);
  const [list, setList] = useState<BankQuestion[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errMsg, setErrMsg] = useState('');
  const [filters, setFilters] = useState<Filters>(bankCache.filters);
  const [limit, setLimit] = useState(bankCache.limit);
  const [detailUid, setDetailUid] = useState<string | null>(bankCache.detailUid);
  const [reloadTick, setReloadTick] = useState(0);
  // 1.2.0-5 多选组卷：勾选模式 + 已选 uid（保序）
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const prevSubject = useRef(subject);
  const cacheSubjectAtMount = useRef(bankCache.subject);

  // 学科与主链路 store 同步：其他页切换学科后，题库页跟随
  useEffect(() => {
    if (s.currentSubject !== subject) setSubject(s.currentSubject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.currentSubject]);

  // 状态回写缓存（切 tab 不丢）
  useEffect(() => {
    bankCache.subject = subject;
    bankCache.filters = filters;
    bankCache.limit = limit;
    bankCache.detailUid = detailUid;
  }, [subject, filters, limit, detailUid]);

  useEffect(() => {
    let cancelled = false;
  const subjectChanged = prevSubject.current !== subject || cacheSubjectAtMount.current !== subject;
  prevSubject.current = subject;
  setStatus('loading');
  setErrMsg('');
  // 仅切换科目时重置筛选/页码/详情；初次挂载与重试保留缓存的搜索词/筛选/页码
  if (subjectChanged) {
    setDetailUid(null);
    setFilters(EMPTY_FILTERS);
    setLimit(PAGE_SIZE);
  }
  loadSubject(subject)
      .then((loaded) => {
        if (!cancelled) {
          setList(loaded);
          setStatus('ready');
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setStatus('error');
          setErrMsg(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [subject, reloadTick]);

  const modules = useMemo(() => facet(list, (q) => q.module), [list]);
  // 卷别：按 paperId 聚合并换成人类可读卷名；卷数过多（如机械基础按题注明出处）则不铺卷别，只用卷型分组
  const papers = useMemo(() => {
    const m = new Map<string, { key: string; label: string; group: PaperGroup; count: number }>();
    for (const q of list) {
      const key = q.paperId || '__none__';
      const cur = m.get(key);
      if (cur) cur.count += 1;
      else m.set(key, { key, label: paperLabelOf(q), group: paperGroupOf(q), count: 1 });
    }
    return [...m.values()].sort(
      (a, b) =>
        PAPER_GROUPS.findIndex((g) => g.key === a.group) - PAPER_GROUPS.findIndex((g) => g.key === b.group) ||
        b.count - a.count ||
        a.label.localeCompare(b.label),
    );
  }, [list]);
  const usePaperSelect = papers.length > 1 && papers.length <= 80;
  const groupFacet = useMemo(() => {
    const counts = new Map<PaperGroup, number>();
    for (const q of list) {
      const g = paperGroupOf(q);
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return PAPER_GROUPS.map((g) => ({ key: g.key, label: g.label, count: counts.get(g.key) ?? 0 })).filter((g) => g.count > 0);
  }, [list]);
  const types = useMemo(() => {
    const raw = facet(list, (q) => q.type);
    const labelOf = new Map(list.map((q) => [q.type, q.typeLabel || q.type]));
    return raw.map((f) => ({ ...f, label: labelOf.get(f.key) ?? f.label }));
  }, [list]);
  const diffFacet = useMemo(() => facet(list, (q) => q.difficulty), [list]);
  const filtered = useMemo(() => {
    const base = filterQuestions(list, {
      q: filters.q,
      module: filters.module,
      paperId: usePaperSelect ? filters.paper : '',
      topic: filters.topic,
      sourceType: '',
      difficulty: filters.diff,
      type: filters.type,
      choiceOnly: filters.choiceOnly,
    });
    return filters.source ? base.filter((q) => paperGroupOf(q) === filters.source) : base;
  }, [list, filters, usePaperSelect]);
  const topics = useMemo(() => facet(filtered, (q) => q.topic).slice(0, 8), [filtered]);

  // 1.2.0-9：列表按材料分组（同篇多题合成一条）
  const rows = useMemo(() => buildRows(filtered), [filtered]);
  const passageCount = useMemo(() => rows.filter((r) => r.kind === 'passage').length, [rows]);
  const visible = rows.slice(0, limit);
  const detailRow: BankRow | null = detailUid
    ? rows.find((r) => r.key === detailUid) ??
      (() => {
        const bq = list.find((q) => q.uid === detailUid);
        return bq ? ({ key: bq.uid, kind: 'single', bq } as BankRow) : null;
      })()
    : null;

  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));

  const onCapture = (bq: BankQuestion) => {
    const r = captureBankQuestion(bq.uid);
    if (!r.ok) toast(r.error ?? '无法收录这道题');
  };

  const onPractice = (bq: BankQuestion) => {
    const r = startBankExtraSession(bq.uid);
    if (!r.ok) toast(r.error ?? '无法开始练习');
  };

  const toggleSelect = (uid: string) => {
    setSelected((prev) => (prev.includes(uid) ? prev.filter((u) => u !== uid) : [...prev, uid]));
  };
  /** 材料题行：整篇勾选 / 取消（勾一行 = 勾这一篇的全部小题） */
  const togglePassageSelect = (items: BankQuestion[]) => {
    const uids = items.filter(isStudyable).map((q) => q.uid);
    if (uids.length === 0) {
      toast('这一篇的题都没有可判的参考答案（多选 / 无答案），暂不能组卷');
      return;
    }
    setSelected((prev) => {
      const allOn = uids.every((u) => prev.includes(u));
      if (allOn) return prev.filter((u) => !uids.includes(u));
      const next = [...prev];
      for (const u of uids) if (!next.includes(u)) next.push(u);
      return next;
    });
  };
  const exitSelect = () => {
    setSelectMode(false);
    setSelected([]);
  };
  const goCustomFromSelected = () => {
    if (selected.length === 0) {
      toast('先勾选几道题，再点组卷练习');
      return;
    }
    // 1.2.0-9：勾到材料题里任意一小题 → 整篇可练小题一起带入组卷（不拆篇）
    setBuilderSeed(expandPassageSelection(selected, list));
  };
  const goCustomFromFiltered = () => {
    const uids = expandPassageSelection(filtered.filter(isStudyable).map((q) => q.uid), list);
    if (uids.length === 0) {
      toast('当前筛选结果里的题都没有可判的参考答案（多选 / 无答案），暂不能组卷');
      return;
    }
    setBuilderSeed(uids);
  };
  /** 材料题整篇开练：整篇材料 + 可练小题按原顺序一起进练习 */
  const startPassageGroup = async (items: BankQuestion[]) => {
    const uids = items.filter(isStudyable).map((q) => q.uid);
    if (uids.length === 0) {
      toast('这一篇的题都没有可判的参考答案（多选 / 无答案），暂不能组卷');
      return;
    }
    const r = await startCustomSession(uids, { paperName: passageRowTitle(items) });
    if (!r.ok) toast(r.error ?? '组卷失败');
  };

  const wide = layout === 'win' || layout === 'tablet-h';

  return (
    <div className={cx('page page-bank', (selectMode || selected.length > 0) && 'has-select-bar')}>
      <header className="bank-head">
        <div className="bank-head-text">
          <h1 className="h1 page-h1">真题库</h1>
          <p className="lead">
            五科真实题目按知识点、卷别和难度检索；收录进错题后进入确认卡点 → 同类题 → 练习 → 复习链路。
          </p>
        </div>
        <SubjectSwitch />
      </header>

      {status === 'loading' ? (
        <div className="bank-state">
          <p className="caption" role="status">{SUBJECT_SHORT[subject]} · 题库读取中，题目只留在本机浏览器。</p>
          <SkeletonRows rows={8} />
        </div>
      ) : status === 'error' ? (
        <div className="state-card card">
          <h2 className="h3">题库载入失败</h2>
          <p className="body">{errMsg}</p>
          <Button variant="secondary" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={() => setReloadTick((n) => n + 1)}>
            重试
          </Button>
        </div>
      ) : (
        <>
          <section className="bank-stats" aria-label="题库统计">
            <div className="bank-stat">
              <span className="bank-stat-num">{filtered.length}</span>
              <span className="bank-stat-label">{filtered.length === list.length ? '道题' : `道题（筛后／共 ${list.length} 题）`}</span>
            </div>
            <div className="bank-stat">
              <span className="bank-stat-num">{modules.length}</span>
              <span className="bank-stat-label">个模块</span>
            </div>
            <span className="bank-meta">题库已校验 · {SUBJECT_SHORT[subject]} {list.length} 题</span>
          </section>

          <div className="bank-toolbar">
            <label className="search-box">
              <Search size={17} aria-hidden="true" />
              <span className="sr-only">搜题干、知识点、卷名</span>
              <input
                type="search"
                className="search-input"
                placeholder="搜题干、知识点、卷名…"
                value={filters.q}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => {
                  set({ q: e.target.value });
                  setLimit(PAGE_SIZE);
                }}
              />
              {filters.q ? (
                <button type="button" className="search-clear" aria-label="清空搜索" onClick={() => set({ q: '' })}>
                  <X size={15} aria-hidden="true" />
                </button>
              ) : null}
            </label>
            <div className="filter-row" role="group" aria-label="仅可客观判分">
              <button
                type="button"
                className={cx('filter-chip filter-chip-soft', filters.choiceOnly && 'is-on')}
                aria-pressed={filters.choiceOnly}
                onClick={() => set({ choiceOnly: !filters.choiceOnly })}
              >
                仅选择题
              </button>
              <button
                type="button"
                className={cx('filter-chip filter-chip-soft', selectMode && 'is-on')}
                aria-pressed={selectMode}
                data-bank-selectmode="1"
                onClick={() => {
                  if (selectMode) exitSelect();
                  else setSelectMode(true);
                }}
              >
                {selectMode ? '多选中（点题勾选）' : '多选组卷'}
              </button>
            </div>
          </div>

          <div className="bank-facets">
            <FacetChips
              label="模块"
              active={filters.module}
              items={modules}
              onPick={(v) => {
                set({ module: v });
                setLimit(PAGE_SIZE);
              }}
            />
            {groupFacet.length > 1 ? (
              <FacetChips
                label="试卷类型"
                active={filters.source}
                items={groupFacet}
                onPick={(v) => {
                  set({ source: v, paper: '' });
                  setLimit(PAGE_SIZE);
                }}
              />
            ) : null}
            {usePaperSelect ? (
              <div className="facet-group">
                <label className="facet-label" htmlFor="bank-paper-select">
                  卷别
                </label>
                <select
                  id="bank-paper-select"
                  className="bank-paper-select"
                  value={filters.paper}
                  onChange={(e) => {
                    set({ paper: e.target.value });
                    setLimit(PAGE_SIZE);
                  }}
                >
                  <option value="">全部试卷（{papers.length} 卷）</option>
                  {PAPER_GROUPS.map((g) => {
                    const items = papers.filter((p) => p.group === g.key);
                    if (items.length === 0) return null;
                    return (
                      <optgroup key={g.key} label={`${g.label}（${items.length} 卷）`}>
                        {items.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label} · {p.count} 题
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </div>
            ) : null}
            {types.length > 1 ? (
              <FacetChips
                label="题型"
                active={filters.type}
                items={types}
                onPick={(v) => {
                  set({ type: v });
                  setLimit(PAGE_SIZE);
                }}
              />
            ) : null}
            <FacetChips
              label="难度"
              active={filters.diff}
              items={DIFFS.map((d) => ({ key: d, label: d, count: diffFacet.find((x) => x.key === d)?.count ?? 0 }))}
              onPick={(v) => {
                set({ diff: v });
                setLimit(PAGE_SIZE);
              }}
            />
          </div>

          {topics.length > 0 ? (
            <div className="bank-topics">
              <span className="caption">当前筛选下的知识点：</span>
              {topics.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className="chip chip-click"
                  onClick={() => set({ topic: t.key })}
                >
                  {t.label} · {t.count}
                </button>
              ))}
            </div>
          ) : null}

          {detailRow ? (
            detailRow.kind === 'single' ? (
              <BankDetail
                bq={detailRow.bq}
                wide={wide}
                onBack={() => setDetailUid(null)}
                onCapture={() => onCapture(detailRow.bq)}
                onPractice={() => onPractice(detailRow.bq)}
              />
            ) : (
              <PassageDetail
                items={detailRow.items}
                wide={wide}
                onBack={() => setDetailUid(null)}
                onCapture={(bq) => onCapture(bq)}
                onStartGroup={() => startPassageGroup(detailRow.items)}
              />
            )
          ) : filtered.length === 0 ? (
            <div className="card book-empty">
              <h2 className="h3">没有符合条件的题目</h2>
              <p className="lead">换个关键词，或清空模块、卷别、难度等筛选条件。</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setFilters(EMPTY_FILTERS);
                  setLimit(PAGE_SIZE);
                }}
              >
                清空筛选
              </Button>
              <EmptyArt kind="filters" alt="" className="empty-art" />
            </div>
          ) : (
            <>
              <div className="bank-list" data-bank-rows={rows.length} data-bank-passages={passageCount}>
                {visible.map((row) => {
                  if (row.kind === 'passage') {
                    const items = row.items;
                    const uids = items.filter(isStudyable).map((q) => q.uid);
                    const on = selectMode && uids.length > 0 && uids.every((u) => selected.includes(u));
                    const first = items[0];
                    const preview = String(first.passage || '').replace(/\s+/g, ' ').trim().slice(0, 96);
                    return (
                      <button
                        key={row.key}
                        type="button"
                        className={cx('book-row', 'book-row-passage', selectMode && 'is-selecting', on && 'is-selected')}
                        aria-pressed={selectMode ? on : undefined}
                        data-bank-passage={row.passageKey}
                        data-bank-uid={first.uid}
                        data-bank-count={items.length}
                        onClick={() => (selectMode ? togglePassageSelect(items) : setDetailUid(row.key))}
                      >
                        {selectMode ? (
                          <span className={cx('book-check', on && 'is-on')} aria-hidden="true">
                            {on ? <Check size={15} /> : null}
                          </span>
                        ) : null}
                        <div className="book-row-main">
                          <div className="book-row-title clamp-1">{passageRowTitle(items)}</div>
                          <div className="row-sub">
                            <Chip tone="active">材料题 · 整篇</Chip>
                            <Chip>{first.difficulty}</Chip>
                            <span>{first.module}</span>
                            {first.paperTitle ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{first.paperTitle}</span>
                              </>
                            ) : null}
                          </div>
                          <div className="book-row-last clamp-2">{preview ? `${preview}…` : first.paperTitle}</div>
                        </div>
                        <ArrowUpRight size={17} className="row-chev" aria-hidden="true" />
                      </button>
                    );
                  }
                  const bq = row.bq;
                  const on = selectMode && selected.includes(bq.uid);
                  return (
                    <button
                      key={bq.uid}
                      type="button"
                      className={cx('book-row', selectMode && 'is-selecting', on && 'is-selected')}
                      aria-pressed={selectMode ? on : undefined}
                      data-bank-uid={bq.uid}
                      onClick={() => (selectMode ? toggleSelect(bq.uid) : setDetailUid(bq.uid))}
                    >
                      {selectMode ? (
                        <span className={cx('book-check', on && 'is-on')} aria-hidden="true">
                          {on ? <Check size={15} /> : null}
                        </span>
                      ) : null}
                      <div className="book-row-main">
                        <div className="book-row-title clamp-1"><MathText text={bq.stem} /></div>
                        <div className="row-sub">
                          <Chip>{bq.typeLabel}</Chip>
                          <Chip>{bq.difficulty}</Chip>
                          <span>{bq.module}</span>
                          <span aria-hidden="true">·</span>
                          <span>{bq.topic}</span>
                        </div>
                        <div className="book-row-last">
                          {bq.paperTitle || bq.sourceType}
                          {isPracticeable(bq) ? '' : isStudyable(bq) ? ' · 写答案自评' : ' · 多选 / 不可判'}
                        </div>
                      </div>
                      <ArrowUpRight size={17} className="row-chev" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              {rows.length > limit ? (
                <div className="bank-more">
                  <Button variant="secondary" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                    加载更多（还剩 {rows.length - limit} 条）
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </>
      )}

      {/* 1.2.0-5 多选组卷：底部工具条（已选 N 题 · 组卷练习 / 用当前筛选结果组卷） */}
      {selectMode || selected.length > 0 ? (
        <div className="bank-select-bar" role="region" aria-label="多选组卷工具条">
          <span className="bank-select-tip caption">
            {selectMode ? '点题目勾选 / 取消；跨「加载更多」后仍保留' : `已勾选 ${selected.length} 题`}
          </span>
          <div className="bank-select-actions">
            <Button
              size="sm"
              data-bank-makegroup="1"
              icon={<Play size={15} aria-hidden="true" />}
              disabled={selected.length === 0}
              onClick={goCustomFromSelected}
            >
              已选 {selected.length} 题 · 组卷练习
            </Button>
            <Button variant="secondary" size="sm" data-bank-makegroup-filtered="1" onClick={goCustomFromFiltered}>
              用当前筛选结果组卷
            </Button>
            <Button variant="quiet" size="sm" onClick={exitSelect}>
              退出多选
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FacetChips({
  label,
  active,
  items,
  onPick,
}: {
  label: string;
  active: string;
  items: Array<{ key: string; label: string; count: number }>;
  onPick: (v: string) => void;
}) {
  if (items.length <= 1) return null;
  return (
    <div className="facet-group">
      <span className="facet-label">{label}</span>
      <div className="filter-row">
        {items.map((it) => {
          const isOn = active === it.key;
          return (
            <button
              key={it.key}
              type="button"
              className={cx('filter-chip', isOn && 'is-on')}
              aria-pressed={isOn}
              onClick={() => onPick(isOn ? '' : it.key)}
            >
              {it.label}
              <span className="filter-count">{it.count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function BankDetail({
  bq,
  wide,
  onBack,
  onCapture,
  onPractice,
}: {
  bq: BankQuestion;
  wide: boolean;
  onBack: () => void;
  onCapture: () => void;
  onPractice: () => void;
}) {
  const [showAnswer, setShowAnswer] = useState(false);

  return (
    <article className={cx('card bank-detail', wide && 'is-wide')}>
      <button type="button" className="link-btn back-link" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
        返回题库列表
      </button>

      <div className="bank-detail-head">
        <div className="qb-head">
          <Chip>{bq.typeLabel}</Chip>
          <Chip>{bq.difficulty}</Chip>
          <Chip>{bq.module}</Chip>
          {bq.year ? <Chip>{bq.year} 真题</Chip> : null}
        </div>
        <div className="caption">
          {bq.paperTitle || bq.sourceType}
          {bq.questionNo != null ? ` · 第 ${bq.questionNo} 题` : ''}
        </div>
      </div>

      {bq.passage ? (
        <section className="bank-passage">
          <span className="label">阅读材料</span>
          <div className="bank-passage-text">
            <MathText text={bq.passage} />
          </div>
        </section>
      ) : null}

      <section className="bank-detail-stem">
        <MathText text={bq.stem} />
      </section>

      {bq.options.length > 0 ? (
        <ul className="detail-options">
          {bq.options.map((o) => (
            <li
              key={o.key}
              className={cx(showAnswer && bq.answerKey === o.key && 'is-correct')}
            >
              <span className="qb-key">{o.key}</span>
              <MathText text={o.text} />
            </li>
          ))}
        </ul>
      ) : null}

      <div className="bank-detail-answer">
        <Button variant="quiet" size="sm" onClick={() => setShowAnswer((v) => !v)}>
          {showAnswer ? '收起答案' : '查看答案'}
          <ChevronDown size={15} aria-hidden="true" />
        </Button>
        {showAnswer ? (
          <div className="bank-answer-text">
            <CheckCircle2 size={16} aria-hidden="true" />
            <MathText text={bq.answer} />
          </div>
        ) : null}
      </div>

      {bq.explanation ? (
        <section className="bank-detail-explain">
          <h3 className="section-title">解析</h3>
          <div className="bank-explain-text">
            <MathText text={bq.explanation} />
          </div>
          {bq.steps.length > 0 ? (
            <ol className="explain-list">
              {bq.steps.map((step, i) => (
                <li key={i}>
                  <MathText text={step} />
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      ) : null}

      <div className="bank-detail-kps">
        <span className="caption">知识点：{bq.topic}</span>
        {bq.kps.length > 0 ? <span className="caption">· {bq.kps.join('、')}</span> : null}
      </div>

      <div className="bank-detail-actions">
        <Button onClick={onCapture} icon={<Plus size={18} aria-hidden="true" />}>
          收进错题
        </Button>
        <Button variant="secondary" onClick={onPractice} icon={<Play size={17} aria-hidden="true" />}>
          开始练习
        </Button>
      </div>
    </article>
  );
}

/**
 * 1.2.0-9 材料题详情：整篇材料 + 本篇全部小题一起看（每道小题可单独查看答案 / 解析 / 收进错题），整篇开练。
 */
function PassageDetail({
  items,
  wide,
  onBack,
  onCapture,
  onStartGroup,
}: {
  items: BankQuestion[];
  wide: boolean;
  onBack: () => void;
  onCapture: (bq: BankQuestion) => void;
  onStartGroup: () => void;
}) {
  const [shown, setShown] = useState<Set<string>>(new Set());
  const first = items[0];
  const practiceableN = items.filter(isStudyable).length;
  const range = questionNoRange(items);
  const toggle = (uid: string) =>
    setShown((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  return (
    <article className={cx('card bank-detail', 'is-passage', wide && 'is-wide')} data-bank-passage-detail={first.passageKey}>
      <button type="button" className="link-btn back-link" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
        返回题库列表
      </button>

      <div className="bank-detail-head">
        <div className="qb-head">
          <Chip tone="active">材料题 · 整篇</Chip>
          <Chip>{first.typeLabel}</Chip>
          <Chip>{first.module}</Chip>
          {first.year ? <Chip>{first.year} 真题</Chip> : null}
        </div>
        <div className="caption">
          {first.paperTitle || first.sourceType}
          {range ? ` · ${range}` : ''} · 共 {items.length} 题（可入卷 {practiceableN} 题）
        </div>
      </div>

      <section className="bank-passage" aria-label="材料原文">
        <span className="label">材料原文</span>
        <div className="bank-passage-text passage-full">
          <MathText text={first.passage} />
        </div>
      </section>

      <div className="bank-detail-actions">
        <Button onClick={onStartGroup} icon={<Play size={17} aria-hidden="true" />} disabled={practiceableN === 0}>
          整篇开始练习（{practiceableN} 题）
        </Button>
        <span className="caption">整篇材料 + 本篇全部小题按原顺序一起入卷，不拆篇；单选 / 判断自动判分，填空 / 简答 / 计算 / 改错 / 写作写完对照参考答案自评。</span>
      </div>

      <ol className="passage-subs" aria-label="本篇小题">
        {items.map((bq, i) => {
          const open = shown.has(bq.uid);
          return (
            <li key={bq.uid} className="passage-sub" data-bank-sub={bq.uid}>
              <div className="passage-sub-head">
                <span className="passage-sub-no">{bq.questionNo != null ? `第 ${bq.questionNo} 题` : `第 ${i + 1} 题`}</span>
                <Chip>{bq.difficulty}</Chip>
                <Chip>{bq.topic}</Chip>
                {isPracticeable(bq) ? null : isStudyable(bq) ? <Chip>写答案自评</Chip> : <Chip>多选 / 不可判</Chip>}
              </div>
              <div className="passage-sub-stem">
                <MathText text={bq.stem} />
              </div>
              {bq.options.length > 0 ? (
                <ul className="detail-options">
                  {bq.options.map((o) => (
                    <li key={o.key} className={cx(open && bq.answerKey === o.key && 'is-correct')}>
                      <span className="qb-key">{o.key}</span>
                      <MathText text={o.text} />
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="passage-sub-actions">
                <Button variant="quiet" size="sm" onClick={() => toggle(bq.uid)} data-bank-sub-answer={bq.uid}>
                  {open ? '收起答案' : '查看答案'}
                </Button>
                <Button variant="quiet" size="sm" icon={<Plus size={15} aria-hidden="true" />} onClick={() => onCapture(bq)}>
                  收进错题
                </Button>
              </div>
              {open ? (
                <>
                  <div className="bank-answer-text">
                    <CheckCircle2 size={16} aria-hidden="true" />
                    <MathText text={bq.answer} />
                  </div>
                  {bq.explanation ? (
                    <div className="bank-explain-text">
                      <MathText text={bq.explanation} />
                    </div>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ol>
    </article>
  );
}
