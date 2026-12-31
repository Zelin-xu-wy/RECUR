/**
 * 背诵教库：机械基础合订本 → 挖空卡 / 章节权重 / 本地复习状态 / 错题清单映射。
 * 数据只在本机 localStorage（recur-vocab-v1），不上传。
 */
export type VocabRating = 'know' | 'fuzzy' | 'unknown';
export type VocabPriority = 'S' | 'A' | 'B' | 'C';

export interface VocabChapter {
  chapterNo: number;
  chapter: string;
  block: string;
  syllabus: string[];
  sections: string[];
  weight: number;
  priority: VocabPriority;
  std?: number | null;
  cv?: number | null;
  range?: string;
  recent5?: number | null;
  cardCount: number;
}

export interface VocabCard {
  id: string;
  chapterNo: number;
  chapter: string;
  section: string;
  sectionCode: string;
  subsection: string;
  kind: 'text' | 'table';
  prompt: string;
  answer: string;
  fullText: string;
  weight: number;
  priority: VocabPriority;
  hotCode: string;
  hotName: string;
  hotLevel: '' | 'S' | 'A' | 'B' | 'C';
  hotBonus: number;
  source: string;
  tableCaption?: string;
}

export interface VocabBook {
  version: number;
  generatedAt: string;
  title: string;
  subject: string;
  source: string;
  weightSource: string;
  weightNote: string;
  totalCards: number;
  chapters: VocabChapter[];
  cards: VocabCard[];
}

export interface VocabCardStat {
  seen: number;
  know: number;
  fuzzy: number;
  unknown: number;
  lastRating?: VocabRating;
  lastAt?: number;
  dueAt?: number;
  streak: number;
  errorHits: number;
}

export interface VocabImportItem {
  id: string;
  at: number;
  text: string;
  chapterNo: number | null;
  sectionCode: string;
  cardId: string;
  hits: number;
}

export interface VocabState {
  version: 1;
  stats: Record<string, VocabCardStat>;
  imported: VocabImportItem[];
  lastImportAt?: number;
}

export interface ParsedImportItem {
  text: string;
  chapterHint?: string;
}

export interface ImportResult {
  state: VocabState;
  items: VocabImportItem[];
  weakChapters: Array<{ chapterNo: number; chapter: string; hits: number }>;
}

const STORAGE_KEY = 'recur-vocab-v1';
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

let bookCache: Promise<VocabBook> | null = null;

function assetUrl(path: string): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}

export function loadVocabBook(): Promise<VocabBook> {
  if (!bookCache) {
    bookCache = fetch(assetUrl('content/vocab/machine.json'))
      .then((r) => {
        if (!r.ok) throw new Error(`背诵教库加载失败 HTTP ${r.status}`);
        return r.json() as Promise<VocabBook>;
      })
      .catch((e) => {
        bookCache = null;
        throw e;
      });
  }
  return bookCache;
}

export function emptyStat(): VocabCardStat {
  return { seen: 0, know: 0, fuzzy: 0, unknown: 0, streak: 0, errorHits: 0 };
}

export function loadVocabState(): VocabState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { version: 1, stats: {}, imported: [] };
    const parsed = JSON.parse(raw) as Partial<VocabState>;
    if (!parsed || parsed.version !== 1 || typeof parsed.stats !== 'object' || parsed.stats === null) {
      return { version: 1, stats: {}, imported: [] };
    }
    const stats: Record<string, VocabCardStat> = {};
    for (const [id, s] of Object.entries(parsed.stats)) {
      if (!s || typeof s !== 'object') continue;
      const v = s as Partial<VocabCardStat>;
      stats[id] = {
        seen: Number(v.seen) || 0,
        know: Number(v.know) || 0,
        fuzzy: Number(v.fuzzy) || 0,
        unknown: Number(v.unknown) || 0,
        lastRating: v.lastRating === 'know' || v.lastRating === 'fuzzy' || v.lastRating === 'unknown' ? v.lastRating : undefined,
        lastAt: typeof v.lastAt === 'number' ? v.lastAt : undefined,
        dueAt: typeof v.dueAt === 'number' ? v.dueAt : undefined,
        streak: Number(v.streak) || 0,
        errorHits: Number(v.errorHits) || 0,
      };
    }
    const imported = Array.isArray(parsed.imported)
      ? parsed.imported.filter((it): it is VocabImportItem => Boolean(it && typeof it === 'object' && typeof (it as VocabImportItem).text === 'string'))
      : [];
    return { version: 1, stats, imported, lastImportAt: parsed.lastImportAt };
  } catch {
    return { version: 1, stats: {}, imported: [] };
  }
}

export function saveVocabState(state: VocabState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* 存储不可用时静默降级 */
  }
}

export function rateCard(state: VocabState, cardId: string, rating: VocabRating, now: number): VocabState {
  const prev = state.stats[cardId] ?? emptyStat();
  const next: VocabCardStat = {
    ...prev,
    seen: prev.seen + 1,
    know: prev.know + (rating === 'know' ? 1 : 0),
    fuzzy: prev.fuzzy + (rating === 'fuzzy' ? 1 : 0),
    unknown: prev.unknown + (rating === 'unknown' ? 1 : 0),
    lastRating: rating,
    lastAt: now,
  };
  if (rating === 'know') {
    next.streak = prev.streak + 1;
    next.dueAt = now + (next.streak >= 2 ? 7 : 3) * DAY;
  } else if (rating === 'fuzzy') {
    next.streak = 0;
    next.dueAt = now + DAY;
  } else {
    next.streak = 0;
    next.dueAt = now + 4 * HOUR;
  }
  return { ...state, stats: { ...state.stats, [cardId]: next } };
}

export function isDue(stat: VocabCardStat | undefined, now: number): boolean {
  if (!stat || stat.seen === 0) return true;
  return (stat.dueAt ?? 0) <= now;
}

export function scoreCard(card: VocabCard, stat: VocabCardStat | undefined, now: number): number {
  let score = card.weight;
  if (card.hotLevel === 'S') score += 8;
  else if (card.hotLevel === 'A') score += 5;
  else if (card.hotLevel === 'B') score += 2;
  if (stat?.errorHits) score += Math.min(4, stat.errorHits) * 6;
  if (!stat || stat.seen === 0) {
    score += 4;
  } else if (isDue(stat, now)) {
    score += 6;
    const overdue = Math.max(0, now - (stat.dueAt ?? now));
    score += Math.min(4, overdue / DAY * 1.5);
  }
  if (stat) {
    score += Math.min(4, stat.unknown) * 4 + Math.min(4, stat.fuzzy) * 2;
    if (stat.streak >= 3) score -= 10;
    else if (stat.streak >= 2) score -= 4;
  }
  return Math.round(score * 10) / 10;
}

export function recommendationReasons(card: VocabCard, stat: VocabCardStat | undefined, now: number): string[] {
  const out: string[] = [];
  if (card.priority === 'S') out.push(`S 类章 · 年均 ${card.weight} 分`);
  else if (card.priority === 'A') out.push(`A 类章 · 年均 ${card.weight} 分`);
  if (card.hotLevel === 'S') out.push(`S 级高频考点 ${card.hotCode}`);
  else if (card.hotLevel === 'A') out.push(`A 级高频考点 ${card.hotCode}`);
  if (stat?.errorHits) out.push(`错题命中 ×${stat.errorHits}`);
  if (stat && stat.seen > 0 && isDue(stat, now)) out.push('到期复习');
  if (stat?.lastRating === 'unknown') out.push('上次不会');
  else if (stat?.lastRating === 'fuzzy') out.push('上次模糊');
  if (!stat || stat.seen === 0) out.push('尚未背过');
  if (stat && stat.streak >= 3) out.push('已连续掌握');
  return out.slice(0, 3);
}

export type VocabMode = 'today' | 'due' | 'chapter' | 'all' | 'custom';

export function filterAndSortCards(
  book: VocabBook,
  state: VocabState,
  mode: VocabMode,
  chapterNo: number | null,
  query: string,
  now: number,
  customIds: readonly string[] = [],
): VocabCard[] {
  const q = query.trim().toLowerCase();
  const customSet = mode === 'custom' ? new Set(customIds) : null;
  let list = book.cards.filter((c) => {
    if (customSet && !customSet.has(c.id)) return false;
    if (chapterNo != null && c.chapterNo !== chapterNo) return false;
    if (mode === 'due') {
      const st = state.stats[c.id];
      if (st && st.seen > 0 && !isDue(st, now)) return false;
    }
    if (!q) return true;
    const hay = `${c.chapter} ${c.section} ${c.subsection} ${c.prompt} ${c.answer} ${c.fullText} ${c.hotName}`.toLowerCase();
    return hay.includes(q);
  });
  if (mode === 'today' || mode === 'due') {
    list = [...list].sort((a, b) => {
      const d = scoreCard(b, state.stats[b.id], now) - scoreCard(a, state.stats[a.id], now);
      if (d !== 0) return d;
      return b.weight - a.weight || a.id.localeCompare(b.id);
    });
    if (mode === 'today') list = list.slice(0, 30);
  } else {
    list = [...list].sort((a, b) => a.chapterNo - b.chapterNo || a.sectionCode.localeCompare(b.sectionCode) || a.id.localeCompare(b.id));
  }
  return list;
}

export function dueCount(book: VocabBook, state: VocabState, now: number): number {
  return book.cards.reduce((n, c) => n + (isDue(state.stats[c.id], now) ? 1 : 0), 0);
}

export function masteredCount(book: VocabBook, state: VocabState): number {
  return book.cards.reduce((n, c) => n + ((state.stats[c.id]?.streak ?? 0) >= 2 ? 1 : 0), 0);
}

export function learnedCount(book: VocabBook, state: VocabState): number {
  return book.cards.reduce((n, c) => n + ((state.stats[c.id]?.seen ?? 0) > 0 ? 1 : 0), 0);
}

export function errorHitTotal(state: VocabState): number {
  return Object.values(state.stats).reduce((n, s) => n + (s.errorHits || 0), 0);
}

export function chapterShortName(chapter: string): string {
  return chapter.replace(/^第[一二三四五六七八九十]+章\s*/, '').replace(/^绪论.*$/, '绪论').trim();
}

export function chapterProgress(book: VocabBook, state: VocabState, chapterNo: number): { seen: number; mastered: number; total: number } {
  const list = book.cards.filter((c) => c.chapterNo === chapterNo);
  let seen = 0;
  let mastered = 0;
  for (const c of list) {
    const st = state.stats[c.id];
    if (st && st.seen > 0) seen += 1;
    if (st && st.streak >= 2) mastered += 1;
  }
  return { seen, mastered, total: list.length };
}

/* ------------------------------ 外部错题清单导入 ------------------------------ */

function stripNumbering(s: string): string {
  return s.replace(/^\s*(?:[-*•·]|\d+[.、)）]|[（(]\d+[)）])\s*/, '').trim();
}

export function parseImportInput(raw: string): ParsedImportItem[] {
  const text = raw.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const out: ParsedImportItem[] = [];
  // JSON：数组或 {items/questions}
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const j = JSON.parse(text) as unknown;
      const arr = Array.isArray(j) ? j : (j && typeof j === 'object' ? (j as { items?: unknown; questions?: unknown }).items ?? (j as { questions?: unknown }).questions : null);
      if (Array.isArray(arr)) {
        for (const it of arr) {
          if (typeof it === 'string') {
            if (it.trim()) out.push({ text: it.trim() });
          } else if (it && typeof it === 'object') {
            const o = it as Record<string, unknown>;
            const fields = ['stem', 'question', 'title', 'content', 'text', '题目', '题干', '知识点', '考点', 'kpName', 'tags'];
            const parts = fields.map((k) => (Array.isArray(o[k]) ? (o[k] as unknown[]).join(' ') : String(o[k] ?? ''))).filter((x) => x.trim());
            if (parts.length) {
              const hint = String(o.chapter ?? o.chapterName ?? o['章节'] ?? '').trim();
              out.push({ text: parts.join(' ').slice(0, 400), chapterHint: hint || undefined });
            }
          }
        }
        if (out.length) return dedupeImports(out);
      }
    } catch {
      /* 不是 JSON，继续按文本解析 */
    }
  }
  // CSV / TSV / 纯文本
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const delimiter = lines.some((l) => l.includes('\t')) ? '\t' : lines.some((l) => l.includes(',')) ? ',' : '';
  const first = delimiter ? lines[0].split(delimiter).map((x) => x.trim()) : [];
  const isHeader = first.some((x) => /题干|题目|知识点|考点|错题|chapter|stem|question/i.test(x));
  for (let i = isHeader ? 1 : 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (delimiter) {
      const cells = rawLine.split(delimiter).map((x) => stripNumbering(x.replace(/^"|"$/g, ''))).filter(Boolean);
      if (!cells.length) continue;
      const joined = cells.join(' ').slice(0, 400);
      if (joined.length >= 2) out.push({ text: joined });
    } else {
      const t = stripNumbering(rawLine);
      if (t.length >= 2) out.push({ text: t.slice(0, 400) });
    }
  }
  return dedupeImports(out);
}

function dedupeImports(items: ParsedImportItem[]): ParsedImportItem[] {
  const seen = new Set<string>();
  const out: ParsedImportItem[] = [];
  for (const it of items) {
    const key = it.text.replace(/\s+/g, '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out.slice(0, 300);
}

function charBigrams(text: string): Set<string> {
  const t = text.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').toLowerCase();
  const set = new Set<string>();
  for (let i = 0; i < t.length - 1; i += 1) set.add(t.slice(i, i + 2));
  return set;
}

function overlapScore(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n += 1;
  return n / Math.max(1, Math.min(a.size, b.size));
}

export function importErrors(state: VocabState, book: VocabBook, raw: string, now: number): ImportResult {
  const parsed = parseImportInput(raw);
  const stats: Record<string, VocabCardStat> = { ...state.stats };
  const imported: VocabImportItem[] = [];
  const chapterHits = new Map<number, number>();
  const cardBigrams = new Map<string, Set<string>>();
  for (const c of book.cards) {
    cardBigrams.set(c.id, charBigrams(`${c.chapter} ${c.section} ${c.subsection} ${c.prompt} ${c.answer} ${c.fullText}`));
  }
  parsed.forEach((item, idx) => {
    const itemBig = charBigrams(item.text);
    let pool = book.cards;
    if (item.chapterHint) {
      const hint = item.chapterHint.replace(/^第[一二三四五六七八九十]+章\s*/, '').trim();
      const matched = book.chapters.find((ch) => ch.chapter.includes(hint) || chapterShortName(ch.chapter).includes(hint));
      if (matched) pool = book.cards.filter((c) => c.chapterNo === matched.chapterNo);
    }
    // 显式写章节名也优先收窄
    if (pool === book.cards) {
      const explicit = book.chapters.find((ch) => {
        const short = chapterShortName(ch.chapter);
        return short && short.length >= 2 && item.text.includes(short);
      });
      if (explicit) pool = book.cards.filter((c) => c.chapterNo === explicit.chapterNo);
    }
    const scored = pool.map((c) => {
      const cb = cardBigrams.get(c.id) ?? new Set<string>();
      let score = overlapScore(itemBig, cb);
      if (item.text.includes(c.answer) && c.answer.length >= 2) score += 0.35;
      if (item.text.includes(c.hotName) && c.hotName.length >= 2) score += 0.25;
      return { c, score };
    }).sort((a, b) => b.score - a.score || b.c.weight - a.c.weight);
    const best = scored[0];
    if (!best) return;
    // 低置信度不硬凑：宁可标为“未匹配”，也不能把无关错题算到随便一个章节头上。
    if (best.score < 0.18) {
      imported.push({
        id: `imp-${now}-${idx}`,
        at: now,
        text: item.text.slice(0, 160),
        chapterNo: null,
        sectionCode: '',
        cardId: '',
        hits: 0,
      });
      return;
    }
    const secCards = book.cards
      .filter((c) => c.chapterNo === best.c.chapterNo && c.sectionCode === best.c.sectionCode && c.id !== best.c.id)
      .slice(0, 2);
    const targets = [best.c, ...secCards];
    for (const c of targets) {
      const prev = stats[c.id] ?? emptyStat();
      stats[c.id] = { ...prev, errorHits: prev.errorHits + 1 };
    }
    chapterHits.set(best.c.chapterNo, (chapterHits.get(best.c.chapterNo) ?? 0) + 1);
    imported.push({
      id: `imp-${now}-${idx}`,
      at: now,
      text: item.text.slice(0, 160),
      chapterNo: best.c.chapterNo,
      sectionCode: best.c.sectionCode,
      cardId: best.c.id,
      hits: 1,
    });
  });
  let next: VocabState = {
    version: 1,
    stats,
    imported: [...(state.imported ?? []), ...imported].slice(-300),
    lastImportAt: imported.length ? now : state.lastImportAt,
  };
  const weakChapters = imported.length
    ? book.chapters
        .filter((ch) => (chapterHits.get(ch.chapterNo) ?? 0) > 0)
        .map((ch) => ({ chapterNo: ch.chapterNo, chapter: ch.chapter, hits: chapterHits.get(ch.chapterNo) ?? 0, weight: ch.weight }))
        .sort((a, b) => b.hits - a.hits || b.weight - a.weight)
        .map(({ chapterNo, chapter, hits }) => ({ chapterNo, chapter, hits }))
    : [];
  return { state: next, items: imported, weakChapters };
}

export function formatDueLabel(stat: VocabCardStat | undefined, now: number): string {
  if (!stat || stat.seen === 0) return '尚未背过';
  if (isDue(stat, now)) return '到期';
  const diff = Math.max(0, (stat.dueAt ?? now) - now);
  if (diff < HOUR) return '马上到期';
  if (diff < DAY) return `${Math.ceil(diff / HOUR)} 小时后`;
  return `${Math.ceil(diff / DAY)} 天后`;
}

/* ------------------------------ 自定义选知识点 / 背诵测试 ------------------------------ */

const CUSTOM_KEY = 'recur-vocab-custom-v1';
const TESTS_KEY = 'recur-vocab-tests-v1';
const OPEN_CUSTOM_KEY = 'recur-vocab-open-custom';

export function loadCustomSelection(): string[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? [...new Set(parsed.filter((x): x is string => typeof x === 'string'))] : [];
  } catch {
    return [];
  }
}

export function saveCustomSelection(ids: readonly string[]): void {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    /* 存储不可用时静默降级 */
  }
}

export function requestOpenCustomSelection(): void {
  try {
    localStorage.setItem(OPEN_CUSTOM_KEY, '1');
  } catch {
    /* 忽略 */
  }
}

export function isOpenCustomSelectionRequested(): boolean {
  try {
    return localStorage.getItem(OPEN_CUSTOM_KEY) === '1';
  } catch {
    return false;
  }
}

export function consumeOpenCustomSelection(): boolean {
  try {
    const on = localStorage.getItem(OPEN_CUSTOM_KEY) === '1';
    if (on) localStorage.removeItem(OPEN_CUSTOM_KEY);
    return on;
  } catch {
    return false;
  }
}

export interface VocabTestRecordItem {
  cardId: string;
  prompt: string;
  answer: string;
  chapter: string;
  chapterNo: number;
  section: string;
  subsection: string;
  userAnswer: string;
  correct: boolean;
}

export interface VocabTestRecord {
  id: string;
  at: number;
  scopeLabel: string;
  total: number;
  correct: number;
  score: number;
  perQuestion: number;
  items: VocabTestRecordItem[];
}

export function pointsPerQuestion(total: number): number {
  if (!total) return 0;
  return Math.round((100 / total) * 10) / 10;
}

export function scoreVocabTest(total: number, correct: number): number {
  if (!total) return 0;
  const safe = Math.max(0, Math.min(total, correct));
  return Math.round((safe / total) * 100);
}

function normalizeForTest(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\u3000，。；：、,.!?！？;:（）()《》〈〉“”"'‘’·\-—_/\\]/g, '');
}

function diceBigrams(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const g = a.slice(i, i + 2);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  let inter = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const g = b.slice(i, i + 2);
    const n = counts.get(g) ?? 0;
    if (n > 0) {
      inter += 1;
      counts.set(g, n - 1);
    }
  }
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

export function gradeVocabAnswer(
  card: Pick<VocabCard, 'answer'>,
  userAnswer: string,
): { correct: boolean; similarity: number; reason: string } {
  const expected = normalizeForTest(card.answer);
  const actual = normalizeForTest(userAnswer);
  if (!actual) return { correct: false, similarity: 0, reason: '未作答' };
  if (actual === expected) return { correct: true, similarity: 1, reason: '完全正确' };
  const similarity = diceBigrams(actual, expected);
  // 允许同义转述和个别笔误，但必须足够接近；答得太短/太空不放过。
  if (similarity >= 0.82) return { correct: true, similarity, reason: '表述接近，判对' };
  return { correct: false, similarity, reason: '与标准答案不一致' };
}

export function recordVocabTestResult(
  state: VocabState,
  results: ReadonlyArray<{ cardId: string; correct: boolean }>,
  now: number,
): VocabState {
  let next = state;
  for (const r of results) {
    // 测试也按背诵复习法排期：答对 3 天后再复习，答错 4 小时后重来。
    next = rateCard(next, r.cardId, r.correct ? 'know' : 'unknown', now);
  }
  return next;
}

export function loadVocabTests(): VocabTestRecord[] {
  try {
    const raw = localStorage.getItem(TESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r): r is VocabTestRecord =>
      Boolean(r && typeof r === 'object' && typeof (r as VocabTestRecord).id === 'string' && Array.isArray((r as VocabTestRecord).items)),
    );
  } catch {
    return [];
  }
}

export function saveVocabTest(record: VocabTestRecord): VocabTestRecord[] {
  const next = [record, ...loadVocabTests().filter((r) => r.id !== record.id)].slice(0, 30);
  try {
    localStorage.setItem(TESTS_KEY, JSON.stringify(next));
  } catch {
    /* 存储不可用时静默降级 */
  }
  return next;
}
