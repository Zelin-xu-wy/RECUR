/**
 * RECUR 自定义组卷（1.2.0-4 / 1.2.0-10）
 * 全维度筛选 → 按题数抽题（材料题整篇成套）→ 卷子预览（卷名/题数/年份分布/题单可删）→ 开练。
 * 维度：学科 / 来源 / 关键词 / 章节·模块 / 知识点（多选） / 试卷类型 / 卷别 / 年份 / 题型 / 难度 / 题数。
 * 题数规则（1.2.0-10）：最少 10 道；最多 = 当前筛选命中的全部可练题（如机械基础 第十四章 液压传动 全部 132 题整章专练）。
 * 筛选命中不足 10 题：提示并允许按实际全部（<10）组卷。
 * 另支持「从题库多选带入」：题库页多选 / 筛选结果组卷 → 以带入 uid 为预选（可删题），开练走同一套 startCustomSession。
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, Play, RefreshCw, Search, Trash2, X } from '../ui/icons';
import {
  clearBuilderSeed,
  navigate,
  peekBuilderSeed,
  startCustomSession,
  toast,
  useApp,
} from '../state/store';
import {
  SUBJECT_ORDER,
  SUBJECT_SHORT,
  facet,
  isStudyable,
  loadSubject,
  pickWithPassageGroups,
  type BankQuestion,
  type SubjectKey,
} from '../content/bank';
import { Button, Chip, cx } from '../ui/components';
import { MathText } from '../ui/RichText';
import type { LayoutMode } from './layout';

const DIFFS = ['容易', '中等', '较难'];
const MIN_N = 10;
const DEFAULT_N = 10;
const QUICK_N = [10, 20, 50];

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

function paperLabelOf(q: BankQuestion): string {
  return (q.paperTitle || q.paperId || '未分卷').trim();
}


/** 给 pickWithPassageGroups 用的随机源（同一 seed 同一结果） */
export function mulberry32(seed: number): () => number {
  let a = (seed + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 章节 / 模块：机械基础按章号（chapterNo）筛；语/英/数/物按 module 筛 */
function matchScope(b: BankQuestion, subject: SubjectKey, scopeKey: string): boolean {
  if (!scopeKey) return true;
  if (subject === 'machine') return b.chapterNo != null && String(b.chapterNo) === scopeKey;
  return b.module === scopeKey;
}

export function BuilderPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const wide = layout === 'win' || layout === 'tablet-h' || layout === 'tablet-v';

  // 题库多选带入：进入时只读一次
  const [seedUids, setSeedUids] = useState<string[]>(() => peekBuilderSeed());
  const [seedMap, setSeedMap] = useState<Map<string, BankQuestion>>(new Map());
  const seedMode = seedUids.length > 0;

  // 1.2.0-9 修正（r2 遗留风险）：seed 只在「进入组卷页这一次」生效——首渲染已把它读进 state，
  // 挂载后立刻清掉模块级种子。否则未开练就离开（返回题库 / 侧栏切页 / 系统返回键回退 / #builder 深链）
  // 再进组卷页，peekBuilderSeed() 仍返回旧种子 → 新组卷被上一次多选的题劫持。
  useEffect(() => {
    clearBuilderSeed();
  }, []);

  const [subject, setSubject] = useState<SubjectKey>(s.currentSubject);
  const [list, setList] = useState<BankQuestion[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errMsg, setErrMsg] = useState('');

  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [yearSel, setYearSel] = useState('');
  const [scopeKey, setScopeKey] = useState('');
  const [topicSel, setTopicSel] = useState<string[]>([]);
  const [group, setGroup] = useState('');
  const [paper, setPaper] = useState('');
  const [typeKey, setTypeKey] = useState('');
  const [diff, setDiff] = useState('');
  const [count, setCount] = useState(DEFAULT_N);
  const [tick, setTick] = useState(1);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);

  /* ---------- 题库加载（筛选模式用当前学科；带入模式用 seed 涉及的学科） ---------- */
  useEffect(() => {
    if (seedMode) return;
    let cancelled = false;
    setStatus('loading');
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
  }, [subject, seedMode]);

  useEffect(() => {
    if (!seedMode) return;
    let cancelled = false;
    const subjects = [...new Set(seedUids.map((u) => u.split(':')[0]))].filter((k): k is SubjectKey =>
      (SUBJECT_ORDER as string[]).includes(k),
    );
    Promise.all(subjects.map((k) => loadSubject(k).catch(() => [] as BankQuestion[])))
      .then((arrs) => {
        if (cancelled) return;
        const m = new Map<string, BankQuestion>();
        for (const arr of arrs) for (const b of arr) m.set(b.uid, b);
        setSeedMap(m);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [seedMode, seedUids]);

  /* ---------- 切换学科时清掉依赖学科的筛选 ---------- */
  const pickSubject = (k: SubjectKey) => {
    if (k === subject) return;
    setSubject(k);
    setSource('');
    setYearSel('');
    setScopeKey('');
    setTopicSel([]);
    setGroup('');
    setPaper('');
    setTypeKey('');
    setDiff('');
    setQ('');
    setCount(DEFAULT_N);
    setRemoved(new Set());
  };

  /* ---------- 维度选项 ---------- */
  const sources = useMemo(() => facet(list, (b) => b.sourceType || '未标注'), [list]);
  /** 章节 / 模块选项：机械按章（章号排序），其他科按 module */
  const scopes = useMemo(() => {
    if (subject === 'machine') {
      const m = new Map<string, { key: string; label: string; count: number; no: number }>();
      for (const b of list) {
        if (b.chapterNo == null) continue;
        const key = String(b.chapterNo);
        const cur = m.get(key);
        if (cur) cur.count += 1;
        else m.set(key, { key, label: b.chapter || `第 ${key} 章`, count: 1, no: b.chapterNo });
      }
      return [...m.values()].sort((a, b) => a.no - b.no).map(({ key, label, count }) => ({ key, label, count }));
    }
    return facet(list, (b) => b.module);
  }, [list, subject]);
  const scopeLabel = useMemo(() => scopes.find((x) => x.key === scopeKey)?.label ?? '', [scopes, scopeKey]);

  /** 知识点候选：跟着章节 / 模块走（机械= kpName、语文=knowledge_point、英语/数学/物理= topic） */
  const topics = useMemo(() => {
    const base = scopeKey ? list.filter((b) => matchScope(b, subject, scopeKey)) : list;
    return facet(base, (b) => b.topic);
  }, [list, scopeKey, subject]);

  const years = useMemo(() => {
    const f = facet(list, (b) => (b.year ? String(b.year) : ''));
    return f.filter((x) => x.key).sort((a, b) => Number(b.key) - Number(a.key));
  }, [list]);

  const groupFacet = useMemo(() => {
    const counts = new Map<PaperGroup, number>();
    for (const b of list) {
      const g = paperGroupOf(b);
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return PAPER_GROUPS.map((g) => ({ key: g.key as string, label: g.label, count: counts.get(g.key) ?? 0 })).filter((g) => g.count > 0);
  }, [list]);
  const papers = useMemo(() => {
    const m = new Map<string, { key: string; label: string; group: PaperGroup; count: number }>();
    for (const b of list) {
      const key = b.paperId || '__none__';
      const cur = m.get(key);
      if (cur) cur.count += 1;
      else m.set(key, { key, label: paperLabelOf(b), group: paperGroupOf(b), count: 1 });
    }
    return [...m.values()].sort(
      (a, b) =>
        PAPER_GROUPS.findIndex((g) => g.key === a.group) - PAPER_GROUPS.findIndex((g) => g.key === b.group) ||
        b.count - a.count ||
        a.label.localeCompare(b.label),
    );
  }, [list]);
  const paperSelectable = papers.length > 1 && papers.length <= 80;
  const types = useMemo(() => {
    const raw = facet(list, (b) => b.type);
    const labelOf = new Map(list.map((b) => [b.type, b.typeLabel || b.type]));
    return raw.map((f) => ({ ...f, label: labelOf.get(f.key) ?? f.label }));
  }, [list]);

  /* ---------- 筛选 → 可练池 ---------- */
  const filtered = useMemo(() => {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const topicSet = new Set(topicSel);
    return list.filter((b) => {
      if (source && (b.sourceType || '') !== source) return false;
      if (yearSel && String(b.year ?? '') !== yearSel) return false;
      if (scopeKey && !matchScope(b, subject, scopeKey)) return false;
      if (topicSet.size && !topicSet.has(b.topic)) return false;
      if (group && paperGroupOf(b) !== group) return false;
      if (paperSelectable && paper && b.paperId !== paper) return false;
      if (typeKey && b.type !== typeKey) return false;
      if (diff && b.difficulty !== diff) return false;
      if (terms.length) {
        const h = `${b.stem} ${b.topic} ${b.module} ${b.paperTitle} ${b.kps.join(' ')} ${b.chapter}`.toLowerCase();
        if (!terms.every((t) => h.includes(t))) return false;
      }
      return true;
    });
  }, [list, q, source, yearSel, scopeKey, topicSel, group, paper, paperSelectable, typeKey, diff, subject]);

  const pool = useMemo(() => filtered.filter(isStudyable), [filtered]);

  /* ---------- 题数规则（1.2.0-10）：最少 10；最多 = 当前筛选可练全部；不足 10 → 允许按实际全部组 ---------- */
  const maxCount = pool.length;
  const minCount = Math.min(MIN_N, maxCount);
  const effCount = maxCount === 0 ? 0 : Math.min(Math.max(count, minCount), maxCount);
  const countShort = maxCount > 0 && maxCount < MIN_N;

  /* ---------- 抽题（材料题整篇成套）：seed = tick + 题数 + 筛选指纹 ---------- */
  const filterFingerprint = `${subject}|${q}|${source}|${yearSel}|${scopeKey}|${topicSel.join(',')}|${group}|${paper}|${typeKey}|${diff}|${pool.length}`;
  const pickKey = `${tick}|${effCount}|${filterFingerprint}`;
  const autoPicked = useMemo(() => {
    if (effCount <= 0) return [] as string[];
    return pickWithPassageGroups(pool, effCount, mulberry32(hashStr(pickKey)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, effCount, tick, filterFingerprint]);

  // 筛选变化 → 清空「删题」记录
  useEffect(() => {
    setRemoved(new Set());
  }, [filterFingerprint]);

  const pickedUids = seedMode ? seedUids : autoPicked;
  const shownUids = pickedUids.filter((u) => !removed.has(u));
  const byUid = useMemo(() => {
    const m = new Map<string, BankQuestion>();
    if (seedMode) {
      for (const [k, v] of seedMap) m.set(k, v);
    } else {
      for (const b of list) m.set(b.uid, b);
    }
    return m;
  }, [seedMode, seedMap, list]);

  /** 年份分布（卷子预览用） */
  const yearDist = useMemo(() => {
    const m = new Map<string, number>();
    for (const u of shownUids) {
      const b = byUid.get(u);
      if (!b) continue;
      const k = b.year ? `${b.year}` : '未标年份';
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => (Number(b[0]) || 0) - (Number(a[0]) || 0));
  }, [shownUids, byUid]);

  /** 材料题篇数（预览用） */
  const passageGroupsInPaper = useMemo(() => {
    const keys = new Set<string>();
    for (const u of shownUids) {
      const b = byUid.get(u);
      if (b?.passageKey) keys.add(b.passageKey);
    }
    return keys.size;
  }, [shownUids, byUid]);

  /** 卷名（自然表达）：机械基础 · 第十四章 液压传动 · 历年真题专项卷 */
  const paperName = useMemo(() => {
    const parts: string[] = [SUBJECT_SHORT[subject]];
    if (scopeKey && scopeLabel) parts.push(scopeLabel);
    if (topicSel.length === 1) parts.push(topicSel[0]);
    else if (topicSel.length > 1) parts.push(`${topicSel.length} 个知识点`);
    let tail = '';
    if (source) {
      if (yearSel) tail = `${yearSel}年${source}卷`;
      else if (source === '真题') tail = '历年真题专项卷';
      else tail = `${source}专项卷`;
    } else if (yearSel) tail = `${yearSel}年真题卷`;
    else if (typeKey) tail = `${types.find((t) => t.key === typeKey)?.label ?? typeKey}专项卷`;
    else if (diff) tail = `${diff}难度专练卷`;
    else tail = '综合练习卷';
    parts.push(tail);
    return parts.join(' · ');
  }, [subject, scopeKey, scopeLabel, topicSel, source, yearSel, typeKey, diff, types]);

  const onStart = async () => {
    if (shownUids.length === 0 || busy) return;
    setBusy(true);
    const r = await startCustomSession(shownUids, { paperName: seedMode ? '自定义组卷' : paperName });
    setBusy(false);
    if (!r.ok) toast(r.error ?? '组卷失败');
  };

  const resetAll = () => {
    setQ('');
    setSource('');
    setYearSel('');
    setScopeKey('');
    setTopicSel([]);
    setGroup('');
    setPaper('');
    setTypeKey('');
    setDiff('');
    setCount(DEFAULT_N);
    setRemoved(new Set());
    setTick((t) => t + 1);
  };

  const clearSeed = () => {
    clearBuilderSeed();
    setSeedUids([]);
    setSeedMap(new Map());
    setRemoved(new Set());
  };

  const setCountClamped = (n: number) => {
    if (!Number.isFinite(n)) return;
    const lo = maxCount === 0 ? 0 : minCount;
    const hi = Math.max(maxCount, 0);
    setCount(Math.min(Math.max(Math.round(n), lo), hi));
  };

  const toggleTopic = (t: string) => {
    setTopicSel((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  };

  const activeFilterSummary: string[] = [];
  if (q.trim()) activeFilterSummary.push(`关键词“${q.trim()}”`);
  if (source) activeFilterSummary.push(sources.find((x) => x.key === source)?.label ?? source);
  if (yearSel) activeFilterSummary.push(`${yearSel} 年`);
  if (topicSel.length === 1) activeFilterSummary.push(`知识点 ${topicSel[0]}`);
  else if (topicSel.length > 1) activeFilterSummary.push(`${topicSel.length} 个知识点`);
  if (group) activeFilterSummary.push(groupFacet.find((x) => x.key === group)?.label ?? group);
  if (paper && paperSelectable) activeFilterSummary.push(papers.find((x) => x.key === paper)?.label ?? paper);
  if (typeKey) activeFilterSummary.push(types.find((x) => x.key === typeKey)?.label ?? typeKey);
  if (diff) activeFilterSummary.push(`${diff}难度`);

  return (
    <div className="page page-builder" data-builder-mode={seedMode ? 'seed' : 'filter'}>
      <header className="builder-head">
        <button type="button" className="link-btn" onClick={() => navigate('bank')}>
          <ArrowLeft size={16} aria-hidden="true" />
          返回题库
        </button>
        <h1 className="h1 page-h1">组题</h1>
        <p className="lead">选学科和章节，抽一套直接练。默认 10 题，可调题数或换一批；要更细的范围再展开“更多筛选”。</p>
      </header>

      {seedMode ? (
        <section className="card builder-seed" aria-label="来自题库的已选题">
          <div className="builder-seed-head">
            <div>
              <h2 className="section-title">已从题库选入 {seedUids.length} 题</h2>
              <p className="caption">直接开始练习；需要调整就展开下面的题单删题。</p>
            </div>
            <Button variant="quiet" size="sm" onClick={clearSeed}>
              改为按条件组卷
            </Button>
          </div>
        </section>
      ) : (
        <section className="card builder-form" aria-label="组卷条件">
          <div className="builder-field">
            <span className="builder-label">学科</span>
            <div className="filter-row" role="group" aria-label="学科">
              {SUBJECT_ORDER.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={cx('filter-chip', subject === k && 'is-on')}
                  aria-pressed={subject === k}
                  data-builder-subject={k}
                  onClick={() => pickSubject(k)}
                >
                  {SUBJECT_SHORT[k]}
                </button>
              ))}
            </div>
          </div>

          <div className="builder-row builder-primary-row">
            <label className="builder-field builder-scope-field">
              <span className="builder-label">{subject === 'machine' ? '章节 / 模块' : '模块'}</span>
              <select
                className="builder-select"
                value={scopeKey}
                data-builder-scope="1"
                aria-label={subject === 'machine' ? '章节' : '模块'}
                onChange={(e) => {
                  setScopeKey(e.target.value);
                  setTopicSel([]);
                }}
              >
                <option value="">{subject === 'machine' ? `全部章节（${scopes.length} 章）` : `全部模块（${scopes.length} 个）`}</option>
                {scopes.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label} · {f.count} 题
                  </option>
                ))}
              </select>
            </label>
            <div className="builder-field builder-count-field">
              <span className="builder-label">题数</span>
              <div className="builder-count">
                <div className="builder-quick" role="group" aria-label="题数快捷档">
                  {QUICK_N.filter((n) => n <= maxCount).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={cx('filter-chip', effCount === n && 'is-on')}
                      aria-pressed={effCount === n}
                      data-builder-quick={n}
                      onClick={() => setCount(n)}
                    >
                      {n} 题
                    </button>
                  ))}
                  <button
                    type="button"
                    className={cx('filter-chip', maxCount > 0 && effCount === maxCount && 'is-on')}
                    aria-pressed={maxCount > 0 && effCount === maxCount}
                    data-builder-quick="all"
                    disabled={maxCount === 0}
                    onClick={() => setCount(maxCount)}
                  >
                    全部（{maxCount} 题）
                  </button>
                </div>
                <label className="builder-count-custom">
                  <input
                    type="number"
                    className="builder-count-num"
                    min={minCount}
                    max={maxCount}
                    value={effCount}
                    aria-label="自定义题数（10 道起，最多到当前筛选的全部题）"
                    disabled={maxCount === 0}
                    onChange={(e) => setCountClamped(Number(e.target.value))}
                  />
                  <span className="caption">题</span>
                </label>
              </div>
              {countShort ? (
                <p className="builder-count-hint" role="status" data-builder-count-hint="1">
                  当前筛选只有 {maxCount} 道可练题，不足 10 道：可以按实际全部 {maxCount} 题组卷，或放宽条件再选。
                </p>
              ) : null}
            </div>
          </div>

          <div className="builder-more">
            <button
              type="button"
              className="builder-more-toggle"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              data-builder-more-toggle="1"
            >
              <span className="builder-more-title">
                更多筛选
                <span className="builder-more-hint">
                  {activeFilterSummary.length > 0 ? `已启用 ${activeFilterSummary.length} 项` : '关键词、知识点、年份、题型、难度'}
                </span>
              </span>
              <ChevronDown size={16} className={cx('builder-more-chev', moreOpen && 'is-open')} aria-hidden="true" />
            </button>
            {!moreOpen && activeFilterSummary.length > 0 ? (
              <p className="builder-active-line caption" data-builder-active-filters="1">
                已启用：{activeFilterSummary.join(' · ')}
              </p>
            ) : null}
          </div>

          <div className="builder-row builder-advanced" hidden={!moreOpen}>
            <label className="builder-field">
              <span className="builder-label">关键词</span>
              <span className="search-box builder-search">
                <Search size={16} aria-hidden="true" />
                <input
                  type="search"
                  className="search-input"
                  placeholder="搜题干、知识点、卷名…"
                  value={q}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => setQ(e.target.value)}
                />
                {q ? (
                  <button type="button" className="search-clear" aria-label="清空关键词" onClick={() => setQ('')}>
                    <X size={15} aria-hidden="true" />
                  </button>
                ) : null}
              </span>
            </label>
            <label className="builder-field">
              <span className="builder-label">来源</span>
              <select
                className="builder-select"
                value={source}
                data-builder-source="1"
                onChange={(e) => setSource(e.target.value)}
                aria-label="来源"
              >
                <option value="">全部来源（{list.length} 题）</option>
                {sources.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label} · {f.count} 题
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="builder-row builder-advanced" hidden={!moreOpen}>
            <label className="builder-field">
              <span className="builder-label">年份</span>
              <select className="builder-select" value={yearSel} data-builder-year-sel="1" onChange={(e) => setYearSel(e.target.value)} aria-label="年份">
                <option value="">全部年份（{years.length} 个）</option>
                {years.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.key} 年 · {f.count} 题
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="builder-field builder-advanced" hidden={!moreOpen}>
            <span className="builder-label">知识点（可多选）</span>
            <div className="builder-kps" role="group" aria-label="知识点（可多选）">
              {topics.length === 0 ? <span className="caption">这个章节 / 模块下暂无知识点</span> : null}
              {topics.map((t) => {
                const on = topicSel.includes(t.key);
                return (
                  <button
                    key={t.key}
                    type="button"
                    className={cx('filter-chip', 'builder-kp-chip', on && 'is-on')}
                    aria-pressed={on}
                    data-builder-kp={t.key}
                    onClick={() => toggleTopic(t.key)}
                  >
                    {t.label}
                    <span className="filter-count">{t.count}</span>
                  </button>
                );
              })}
            </div>
            {topicSel.length > 0 ? (
              <span className="caption">
                已选知识点：{topicSel.join('、')}
                <button type="button" className="link-btn builder-kp-clear" onClick={() => setTopicSel([])}>
                  清空知识点
                </button>
              </span>
            ) : null}
          </div>

          <div className="builder-field builder-advanced" hidden={!moreOpen}>
            <span className="builder-label">试卷类型</span>
            <div className="filter-row" role="group" aria-label="试卷类型">
              <button
                type="button"
                className={cx('filter-chip', group === '' && 'is-on')}
                aria-pressed={group === ''}
                onClick={() => {
                  setGroup('');
                  setPaper('');
                }}
              >
                全部
              </button>
              {groupFacet.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  className={cx('filter-chip', group === g.key && 'is-on')}
                  aria-pressed={group === g.key}
                  data-builder-group={g.key}
                  onClick={() => {
                    setGroup(group === g.key ? '' : g.key);
                    setPaper('');
                  }}
                >
                  {g.label}
                  <span className="filter-count">{g.count}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="builder-row builder-advanced" hidden={!moreOpen}>
            {paperSelectable ? (
              <label className="builder-field">
                <span className="builder-label">卷别</span>
                <select
                  className="builder-select"
                  value={paper}
                  onChange={(e) => setPaper(e.target.value)}
                  aria-label="卷别"
                >
                  <option value="">全部试卷（{papers.length} 卷）</option>
                  {PAPER_GROUPS.map((pg) => {
                    const items = papers.filter((p) => {
                      if (p.group !== pg.key) return false;
                      if (group && group !== pg.key) return false;
                      return true;
                    });
                    if (items.length === 0) return null;
                    return (
                      <optgroup key={pg.key} label={`${pg.label}（${items.length} 卷）`}>
                        {items.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label} · {p.count} 题
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>
            ) : null}
            <label className="builder-field">
              <span className="builder-label">题型</span>
              <select className="builder-select" value={typeKey} data-builder-type="1" onChange={(e) => setTypeKey(e.target.value)} aria-label="题型">
                <option value="">全部题型（{types.length} 种）</option>
                {types.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label} · {f.count} 题
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="builder-field builder-advanced" hidden={!moreOpen}>
            <span className="builder-label">难度</span>
            <div className="filter-row" role="group" aria-label="难度">
              <button
                type="button"
                className={cx('filter-chip', diff === '' && 'is-on')}
                aria-pressed={diff === ''}
                onClick={() => setDiff('')}
              >
                不限
              </button>
              {DIFFS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={cx('filter-chip', diff === d && 'is-on')}
                  aria-pressed={diff === d}
                  data-builder-diff={d}
                  onClick={() => setDiff(diff === d ? '' : d)}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="builder-summary" role="status">
            <span>
              命中 <b data-builder-pool={pool.length}>{pool.length}</b> 道可练题，将组{' '}
              <b data-builder-will={shownUids.length} data-builder-shown={shownUids.length}>
                {shownUids.length}
              </b>{' '}
              题
            </span>
            <span className="builder-actions">
              <Button variant="quiet" size="sm" icon={<RefreshCw size={15} aria-hidden="true" />} onClick={() => setTick((t) => t + 1)}>
                换一批
              </Button>
              <Button variant="quiet" size="sm" onClick={resetAll}>
                清空条件
              </Button>
            </span>
          </div>
        </section>
      )}

      {!seedMode && status === 'loading' ? (
        <p className="caption" role="status">
          {SUBJECT_SHORT[subject]} · 题库读取中…
        </p>
      ) : null}
      {!seedMode && status === 'error' ? (
        <div className="card book-empty">
          <h2 className="h3">题库载入失败</h2>
          <p className="body">{errMsg}</p>
        </div>
      ) : null}

      <section className="card builder-picked" aria-label="本次组卷">
        <div className="builder-paper" data-builder-paper="1">
          <div className="builder-paper-head">
            <div>
              <span className="caption">本次组卷</span>
              <h2 className="builder-paper-name" data-builder-paper-name="1">
                {seedMode ? '自定义组卷' : paperName}
              </h2>
            </div>
            <span className="builder-paper-count" data-builder-paper-count={shownUids.length}>
              {shownUids.length} 题
            </span>
          </div>
          <div className="builder-paper-meta">
            <span className="caption">年份分布：</span>
            {yearDist.length === 0 ? (
              <span className="caption">—</span>
            ) : (
              yearDist.map(([y, n]) => (
                <span key={y} className="chip builder-year-chip" data-builder-year={y}>
                  {y} × {n}
                </span>
              ))
            )}
            {passageGroupsInPaper > 0 ? <span className="caption">· 材料题 {passageGroupsInPaper} 篇（整篇成套入卷）</span> : null}
          </div>
        </div>

        <div className="builder-picked-actions">
          {removed.size > 0 ? (
            <Button variant="quiet" size="sm" onClick={() => setRemoved(new Set())}>
              恢复已删的 {removed.size} 题
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setListOpen((v) => !v)}
            disabled={shownUids.length === 0}
            aria-expanded={listOpen}
            data-builder-list-toggle="1"
          >
            {listOpen ? '收起题单' : `查看题单（${shownUids.length}）`}
          </Button>
          <span className="builder-start-count" data-builder-shown={shownUids.length}>
            已选 <b>{shownUids.length}</b> 题
          </span>
          <Button
            onClick={onStart}
            disabled={shownUids.length === 0 || busy}
            icon={<Play size={17} aria-hidden="true" />}
            data-builder-start="1"
          >
            {busy ? '正在组卷…' : `开始练习（${shownUids.length} 题）`}
          </Button>
        </div>

        {shownUids.length === 0 ? (
          <p className="caption">
            {seedMode
              ? '这一组题都被删掉了。点「改为按条件组卷」重新圈定范围。'
              : pool.length === 0
                ? '当前条件下没有可刷的题（多选或没有参考答案的题不进卷子）。放宽一个条件试试。'
                : '题都被删掉了，点「换一批」或「恢复已删的题」。'}
          </p>
        ) : listOpen ? (
          <>
            <div className="builder-picked-head">
              <h2 className="section-title">
                {seedMode ? '带入的题' : '卷子题单'} <span className="voice-section-count">{shownUids.length} 题</span>
              </h2>
            </div>
            <ol className="builder-picked-list">
              {shownUids.slice(0, wide ? 60 : 30).map((uid, i) => {
                const bq = byUid.get(uid);
                if (!bq) return null;
                return (
                  <li key={uid} className="builder-picked-item">
                    <span className="builder-picked-no">{i + 1}</span>
                    <div className="builder-picked-main">
                      <div className="builder-picked-title clamp-1">
                        <MathText text={bq.stem} />
                      </div>
                      <div className="row-sub">
                        {seedMode ? <Chip>{SUBJECT_SHORT[bq.subject]}</Chip> : null}
                        {bq.passageKey ? <Chip tone="active">材料题 · 整篇</Chip> : null}
                        <Chip>{bq.typeLabel}</Chip>
                        <Chip>{bq.difficulty}</Chip>
                        <span>{bq.module}</span>
                        <span aria-hidden="true">·</span>
                        <span>{bq.topic}</span>
                        {bq.year ? <span>· {bq.year}</span> : null}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="builder-remove"
                      aria-label={`删掉第 ${i + 1} 题`}
                      data-builder-remove={uid}
                      onClick={() =>
                        setRemoved((prev) => {
                          const next = new Set(prev);
                          next.add(uid);
                          return next;
                        })
                      }
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ol>
            {shownUids.length > (wide ? 60 : 30) ? (
              <p className="caption">列表只展示前 {wide ? 60 : 30} 题，开练会带上全部 {shownUids.length} 题。</p>
            ) : null}
          </>
        ) : null}
      </section>
    </div>
  );
}