// 真实内容接入：五科题库统一读取层（运行时 fetch 自 public/content/banks）
// 数据来源：由构建流程写入 public/content/banks（开源仓库中的题库授权状态见 OPEN-SOURCE-REVIEW.md）
import type { Difficulty, OptionKey, Question } from '../domain/types';

export type SubjectKey = 'math' | 'physics' | 'machine' | 'english' | 'chinese';

export interface SubjectInfo {
  key: SubjectKey;
  name: string;
  short: string;
  file: string;
  count: number;
  papers: number;
  version: string;
  audit: string;
}

export interface BankOption {
  key: string;
  text: string;
  underline?: string;
}

export interface BankQuestion {
  /** 全局唯一：`${subject}:${sourceId}` */
  uid: string;
  subject: SubjectKey;
  /** 题库内原始 id */
  id: string;
  /** 题干（保留原始 LaTeX 定界符 \( \) ） */
  stem: string;
  /** 阅读材料 / 完形 / 文言文语境（无则空串） */
  passage: string;
  options: BankOption[];
  /** 可读答案文本 */
  answer: string;
  /** 单选题标准选项字母（A/B/C/D），非选择题为 null */
  answerKey: OptionKey | null;
  explanation: string;
  steps: string[];
  /** 一级分类：数学=模块 / 物理=section / 机械=block / 英语=module / 语文=section */
  module: string;
  /** 二级分类：topic / kpName / knowledge_point */
  topic: string;
  kps: string[];
  difficulty: '容易' | '中等' | '较难';
  type: string;
  typeLabel: string;
  paperId: string;
  paperTitle: string;
  year: number | null;
  sourceType: string;
  score: number | null;
  questionNo: number | string | null;
  tier: 'core' | 'extended' | 'archive' | null;
  hasSolution: boolean;
  /** 知识板块 id（用于掌握度聚合）：`kp:${module}` */
  blockId: string;
  /** 1.2.0-10 章号（机械基础 chapterNo；其他科为 null） */
  chapterNo: number | null;
  /** 1.2.0-10 章名（机械基础「第十四章 液压传动」；其他科为 ''） */
  chapter: string;
  /** 1.2.0-10 节（机械基础 section；其他科为 ''） */
  section: string;
  /** 1.2.0-9 材料分组键：同篇材料的小题同一 key；非材料题为 '' */
  passageKey: string;
}

export const SUBJECT_ORDER: SubjectKey[] = ['math', 'physics', 'machine', 'english', 'chinese'];

export const SUBJECT_SHORT: Record<SubjectKey, string> = {
  math: '数学',
  physics: '物理',
  machine: '机械基础',
  english: '英语',
  chinese: '语文',
};

const BANK_FILE: Record<SubjectKey, { file: string; count: number; papers: number; version: string; audit: string }> = {
  math: { file: 'content/banks/math.json', count: 1934, papers: 60, version: '5.2.0', audit: 'PASS（AUDIT-20261226-009）' },
  physics: { file: 'content/banks/physics.json', count: 822, papers: 0, version: '2.0.0', audit: 'PASS_WITH_MINOR（第二轮独立复审）' },
  machine: { file: 'content/banks/machine.json', count: 600, papers: 0, version: '2027.1-rectified', audit: 'PASS_WITH_MINOR（整改后独立审计）' },
  english: { file: 'content/banks/english.json', count: 3471, papers: 38, version: 'v2.0（2026-12-25 整改版）', audit: 'PASS_WITH_MINOR' },
  chinese: { file: 'content/banks/chinese.json', count: 867, papers: 26, version: 'v3', audit: 'PASS（独立复核 0 阻断）' },
};

export const SUBJECTS: SubjectInfo[] = SUBJECT_ORDER.map((key) => ({
  key,
  name: SUBJECT_SHORT[key],
  short: SUBJECT_SHORT[key],
  file: BANK_FILE[key].file,
  count: BANK_FILE[key].count,
  papers: BANK_FILE[key].papers,
  version: BANK_FILE[key].version,
  audit: BANK_FILE[key].audit,
}));

/* --------------------------- 规范化工具 --------------------------- */

const DIFF_MAP: Record<string, '容易' | '中等' | '较难'> = {
  容易: '容易', 基础: '容易', basic: '容易', easy: '容易',
  中等: '中等', 中档: '中等', medium: '中等',
  较难: '较难', hard: '较难', difficult: '较难',
};

function normDiff(v: unknown): '容易' | '中等' | '较难' {
  return DIFF_MAP[String(v ?? '').trim()] ?? '中等';
}

function normOptions(raw: unknown, mode: 'label' | 'key' | 'string'): BankOption[] {
  if (!Array.isArray(raw)) return [];
  const out: BankOption[] = [];
  for (const o of raw) {
    if (typeof o === 'string') {
      const m = /^\s*([A-H])[\.、．:：)]\s*([\s\S]+)$/.exec(o);
      if (m) out.push({ key: m[1], text: m[2].trim() });
      else out.push({ key: String.fromCharCode(65 + out.length), text: o.trim() });
    } else if (o && typeof o === 'object') {
      const r = o as Record<string, unknown>;
      const key = String(mode === 'label' ? r.label ?? r.key ?? '' : r.key ?? r.label ?? '').trim() || String.fromCharCode(65 + out.length);
      const text = String(r.text ?? r.content ?? '').trim();
      const item: BankOption = { key, text };
      if (typeof r.underline === 'string' && r.underline) item.underline = r.underline;
      out.push(item);
    }
  }
  return out;
}

const OPTION_LETTERS = /^[A-H]$/;

function answerKeyOf(answer: unknown, options: BankOption[]): OptionKey | null {
  if (typeof answer !== 'string') return null;
  const a = answer.trim().toUpperCase();
  if (OPTION_LETTERS.test(a) && options.some((o) => o.key === a)) return a as OptionKey;
  return null;
}

function answerTextOf(answer: unknown, options: BankOption[], answerKey: OptionKey | null): string {
  if (answerKey) {
    const opt = options.find((o) => o.key === answerKey);
    return opt ? `${answerKey}．${opt.text}` : answerKey;
  }
  if (typeof answer === 'boolean') return answer ? '正确' : '错误';
  if (Array.isArray(answer)) return answer.map(String).join('；');
  return String(answer ?? '').trim();
}

function arr(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter((x) => x.trim() !== '');
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

/** 1.2.0-9 短哈希（FNV-1a，36 进制）：给没有 passage_id 的英语材料（按 卷号+题型+材料全文）生成稳定分组键 */
function shortHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** 从来源说明里抠年份（如「2015年天津高考《机械基础》真题 …」→ 2015） */
function yearOfRef(ref: string): number | null {
  const m = /(19|20)\d{2}(?=年)/.exec(ref);
  return m ? Number(m[0]) : null;
}

/* --------------------------- 各科规范化 --------------------------- */

type Raw = Record<string, unknown>;

function normalizeMath(j: { questions: Raw[] }): BankQuestion[] {
  return j.questions.map((q) => {
    const options = normOptions(q.options, 'label');
    const answerKey = answerKeyOf(q.answer, options);
    const steps = arr(q.solution_steps);
    const explanation = str(q.solution) || steps.join('\n');
    const module = str(q.module) || '未分类';
    return {
      uid: `math:${str(q.id)}`, subject: 'math' as const, id: str(q.id),
      stem: str(q.stem), passage: '',
      options, answer: answerTextOf(q.answer, options, answerKey), answerKey,
      explanation, steps,
      module, topic: str(q.topic) || '未标注知识点',
      kps: arr(q.knowledge_points).length ? arr(q.knowledge_points) : [str(q.topic)].filter(Boolean),
      difficulty: normDiff(q.difficulty), type: str(q.type), typeLabel: str(q.type) === 'single_choice' ? '单选题' : str(q.type) === 'fill_blank' ? '填空题' : '解答题',
      paperId: str(q.paper_id), paperTitle: str(q.paper_title), year: typeof q.year === 'number' ? q.year : null,
      sourceType: str(q.source_type), score: typeof q.score === 'number' ? q.score : null,
      questionNo: (q.question_no as number | null) ?? null,
      tier: q.tier === 'core' ? 'core' : q.tier === 'extended' ? 'extended' : null,
      hasSolution: Boolean(q.has_solution ?? explanation), blockId: `kp:${module}`,
      chapterNo: null, chapter: '', section: '', passageKey: '',
    };
  });
}

function normalizePhysics(j: { questions: Raw[] }): BankQuestion[] {
  return j.questions.map((q) => {
    const options = normOptions(q.options, 'string');
    const answerKey = answerKeyOf(q.answer, options);
    const src = (q.source ?? {}) as Raw;
    const steps = arr(q.steps);
    const explanation = str(q.explanation) || str(q.answer) || steps.join('\n');
    const module = str(q.section) || '未分类';
    const type = str(q.question_type);
    const typeLabel: Record<string, string> = { choice: '选择题', fill_blank: '填空题', simple_calc: '简单计算', calculation: '计算题' };
    const figNote = Array.isArray(q.figures) && q.figures.length
      ? (q.figures as Raw[]).map((f) => `[${str(f.label) || '图'}] ${str(f.description)}`).join('\n')
      : '';
    return {
      uid: `physics:${str(q.id)}`, subject: 'physics' as const, id: str(q.id),
      stem: figNote ? `${str(q.stem)}\n${figNote}` : str(q.stem), passage: '',
      options, answer: answerTextOf(q.answer, options, answerKey), answerKey,
      explanation, steps,
      module, topic: str(q.topic) || '未标注知识点',
      kps: arr(q.tags).length ? arr(q.tags) : [str(q.topic)].filter(Boolean),
      difficulty: normDiff(q.difficulty), type, typeLabel: typeLabel[type] ?? type,
      paperId: str(src.paper) || str(src.file), paperTitle: str(src.paper) || '物理题库',
      year: typeof src.year === 'number' ? src.year : null,
      sourceType: str(src.paper_type) || '题库', score: typeof q.score === 'number' ? q.score : null,
      questionNo: (src.question_no as string | number | undefined) ?? null,
      tier: null, hasSolution: Boolean(explanation), blockId: `kp:${module}`,
      chapterNo: null, chapter: '', section: module, passageKey: '',
    };
  });
}

/** 判断题 → 两个选项（A 正确 / B 错误），让它走标准单选链路（自动判分）。答对=true → A */
const JUDGE_OPTIONS: BankOption[] = [
  { key: 'A', text: '正确' },
  { key: 'B', text: '错误' },
];
function judgeKeyOf(answer: unknown): OptionKey | null {
  if (answer === true) return 'A';
  if (answer === false) return 'B';
  const a = String(answer ?? '').trim().toUpperCase();
  if (a === 'A' || a === '正确' || a === 'T' || a === 'TRUE' || a === '对' || a === '√') return 'A';
  if (a === 'B' || a === '错误' || a === 'F' || a === 'FALSE' || a === '错' || a === '×') return 'B';
  return null;
}

function normalizeMachine(j: { questions: Raw[] }): BankQuestion[] {
  return j.questions.map((q) => {
    const isJudge = str(q.type) === 'judge';
    const rawOptions = normOptions(q.options, 'key');
    const options = isJudge && rawOptions.length < 2 ? JUDGE_OPTIONS : rawOptions;
    const answerKey = isJudge && options === JUDGE_OPTIONS ? judgeKeyOf(q.answer) : answerKeyOf(q.answer, options);
    const steps = arr(q.steps);
    const explanation = str(q.explanation) || steps.join('\n');
    const module = str(q.block) || '未分类';
    const src = (q.source ?? {}) as Raw;
    return {
      uid: `machine:${str(q.id)}`, subject: 'machine' as const, id: str(q.id),
      stem: str(q.stem), passage: '',
      options, answer: answerTextOf(q.answer, options, answerKey), answerKey,
      explanation, steps,
      module, topic: str(q.kpName) || str(q.kp) || '未标注知识点',
      kps: arr(q.tags).length ? arr(q.tags) : [str(q.kpName)].filter(Boolean),
      difficulty: normDiff(q.difficulty), type: str(q.type), typeLabel: str(q.typeName) || str(q.type),
      paperId: str(src.ref) || str(src.type), paperTitle: str(src.ref) || str(q.chapter) || '机械基础题库',
      year: yearOfRef(str(src.ref)), sourceType: str(src.type) || '题库',
      score: null, questionNo: (q.seq as number | undefined) ?? null,
      tier: null, hasSolution: Boolean(explanation), blockId: `kp:${module}`,
      chapterNo: typeof q.chapterNo === 'number' ? q.chapterNo : null,
      chapter: str(q.chapter),
      section: str(q.section),
      passageKey: '',
    };
  });
}

function normalizeEnglish(j: { questions: Raw[] }): BankQuestion[] {
  const typeLabel: Record<string, string> = {
    pronunciation: '语音辨音', cloze: '完形填空', reading_choice: '阅读理解', dialogue_completion: '七选五',
    error_correction: '短文改错', writing: '书面表达',
  };
  return j.questions.map((q) => {
    const options = normOptions(q.options, 'label');
    const answerKey = answerKeyOf(q.answer, options);
    const steps = arr(q.solution_steps);
    const explanation = str(q.solution) || steps.join('\n');
    const module = str(q.module) || '未分类';
    const type = str(q.type);
    return {
      uid: `english:${str(q.id)}`, subject: 'english' as const, id: str(q.id),
      stem: str(q.stem), passage: str(q.passage),
      options, answer: answerTextOf(q.answer, options, answerKey), answerKey,
      explanation, steps,
      module, topic: str(q.topic) || '未标注知识点',
      kps: arr(q.knowledge_points).length ? arr(q.knowledge_points) : [str(q.topic)].filter(Boolean),
      difficulty: normDiff(q.difficulty), type, typeLabel: typeLabel[type] ?? type,
      paperId: str(q.paper_id), paperTitle: str(q.paper_title),
      year: typeof q.year === 'number' ? q.year : null,
      sourceType: str(q.source_type), score: typeof q.score === 'number' ? q.score : null,
      questionNo: (q.question_no as number | null) ?? null,
      tier: q.tier === 'core' ? 'core' : q.tier === 'extended' ? 'extended' : null,
      hasSolution: Boolean(q.has_solution ?? explanation), blockId: `kp:${module}`,
      passageKey: str(q.passage).trim() ? `eng:${str(q.paper_id)}:${type}:${shortHash(str(q.passage).trim())}` : '',
      chapterNo: null, chapter: '', section: '', 
    };
  });
}

function normalizeChinese(j: { questions: Raw[]; passages?: Raw[]; papers?: Raw[] }): BankQuestion[] {
  const passageMap = new Map<string, string>();
  for (const p of j.passages ?? []) {
    const id = str(p.passage_id);
    if (id) passageMap.set(id, `${str(p.title)}${p.author ? ` · ${str(p.author)}` : ''}\n${str(p.text)}`);
  }
  // 卷名用 papers[].paper_name（“2011年真题”“模拟3”），不直接露内部卷号
  const paperInfo = new Map<string, { name: string; type: string; year: number | null }>();
  for (const p of j.papers ?? []) {
    const id = str(p.paper_id);
    if (!id) continue;
    paperInfo.set(id, {
      name: str(p.paper_name) || id,
      type: str(p.source_type) || '历年真题',
      year: typeof p.year === 'number' ? p.year : null,
    });
  }
  return j.questions.map((q) => {
    const pid = str(q.paper_id);
    const pinfo = paperInfo.get(pid);
    const rawOptions = normOptions(q.options, 'label');
    /** 语文判断题：原卷 answer=A/B（answer_text 正确/错误），补成 A 正确 / B 错误 两个选项才能自动判分 */
    const judgeFix = str(q.question_type) === '判断题' && rawOptions.length < 2;
    const options = judgeFix ? JUDGE_OPTIONS : rawOptions;
    const answerKey = judgeFix ? judgeKeyOf(q.answer) : answerKeyOf(q.answer, options);
    const answerText = str(q.answer_text);
    const explanation = str(q.explanation);
    const module = str(q.section) || '未分类';
    return {
      uid: `chinese:${str(q.id)}`, subject: 'chinese' as const, id: str(q.id),
      stem: str(q.stem), passage: passageMap.get(str(q.passage_id)) ?? '',
      options,
      answer: answerKey && options.length ? `${answerKey}．${options.find((o) => o.key === answerKey)?.text ?? ''}` : answerText || answerTextOf(q.answer, options, answerKey),
      answerKey,
      explanation, steps: explanation ? explanation.split(/(?<=。)/).map((s) => s.trim()).filter((s) => s.length > 8).slice(0, 6) : [],
      module, topic: str(q.knowledge_point) || '未标注知识点',
      kps: arr(q.tags).length ? arr(q.tags) : [str(q.knowledge_point)].filter(Boolean),
      difficulty: normDiff(q.difficulty), type: str(q.question_type), typeLabel: str(q.question_type) || str(q.section),
      paperId: pid, paperTitle: pinfo?.name || pid || '语文题库', year: pinfo?.year ?? null,
      sourceType: pinfo?.type || '历年真题', score: typeof q.score === 'number' ? q.score : null,
      questionNo: (q.original_number as string | number | undefined) ?? null,
      tier: null, hasSolution: Boolean(explanation), blockId: `kp:${module}`,
      passageKey: str(q.passage_id) ? `chn:${str(q.passage_id)}` : '',
      chapterNo: null, chapter: '', section: '',
    };
  });
}

const NORMALIZERS: Record<SubjectKey, (j: never) => BankQuestion[]> = {
  math: normalizeMath as (j: never) => BankQuestion[],
  physics: normalizePhysics as (j: never) => BankQuestion[],
  machine: normalizeMachine as (j: never) => BankQuestion[],
  english: normalizeEnglish as (j: never) => BankQuestion[],
  chinese: normalizeChinese as (j: never) => BankQuestion[],
};

/** 规范化入口（供测试与种子构造复用；运行时加载仍走 loadSubject 缓存） */
export function normalizeBank(subject: SubjectKey, raw: unknown): BankQuestion[] {
  return NORMALIZERS[subject](raw as never);
}

/* --------------------------- 加载（带缓存） --------------------------- */

const cache = new Map<SubjectKey, Promise<BankQuestion[]>>();
const resolved = new Map<SubjectKey, BankQuestion[]>();

function assetUrl(path: string): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}

export function loadSubject(subject: SubjectKey): Promise<BankQuestion[]> {
  const hit = cache.get(subject);
  if (hit) return hit;
  const p = fetch(assetUrl(BANK_FILE[subject].file))
    .then((r) => {
      if (!r.ok) throw new Error(`题库加载失败：${subject} HTTP ${r.status}`);
      return r.json();
    })
    .then((j) => {
      const list = NORMALIZERS[subject](j as never);
      resolved.set(subject, list);
      return list;
    })
    .catch((e) => {
      cache.delete(subject);
      throw e;
    });
  cache.set(subject, p);
  return p;
}

export function loadedSubject(subject: SubjectKey): BankQuestion[] | null {
  return resolved.get(subject) ?? null;
}

export function allLoaded(): BankQuestion[] {
  return SUBJECT_ORDER.flatMap((k) => resolved.get(k) ?? []);
}

export function findQuestion(uid: string): BankQuestion | null {
  const idx = uid.indexOf(':');
  const subject = uid.slice(0, idx) as SubjectKey;
  const list = resolved.get(subject);
  if (!list) return null;
  return list.find((q) => q.uid === uid) ?? null;
}

/* --------------------------- 检索 / 筛选 --------------------------- */

export interface BankFilter {
  q?: string;
  module?: string;
  topic?: string;
  paperId?: string;
  sourceType?: string;
  difficulty?: string;
  type?: string;
  tier?: string;
  /** 仅可客观判分的单选题 */
  choiceOnly?: boolean;
}

/** 富文本 → 纯文本（去 LaTeX 命令，用于搜索与摘要） */
export function plain(md: string): string {
  return md
    .replace(/\\[\(\)\[\]]/g, ' ')
    .replace(/\$\$?/g, '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\\./g, ' ')
    .replace(/[{}^_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const searchIndex = new WeakMap<BankQuestion, string>();
function haystack(q: BankQuestion): string {
  let h = searchIndex.get(q);
  if (!h) {
    h = `${q.id} ${q.paperTitle} ${q.module} ${q.topic} ${q.kps.join(' ')} ${plain(q.stem)} ${q.options.map((o) => o.text).join(' ')} ${plain(q.passage).slice(0, 800)}`.toLowerCase();
    searchIndex.set(q, h);
  }
  return h;
}

export function filterQuestions(list: BankQuestion[], f: BankFilter): BankQuestion[] {
  const kw = (f.q ?? '').trim().toLowerCase();
  const terms = kw ? kw.split(/\s+/).filter(Boolean) : [];
  return list.filter((q) => {
    if (f.module && q.module !== f.module) return false;
    if (f.topic && q.topic !== f.topic) return false;
    if (f.paperId && q.paperId !== f.paperId) return false;
    if (f.sourceType && q.sourceType !== f.sourceType) return false;
    if (f.difficulty && q.difficulty !== f.difficulty) return false;
    if (f.type && q.type !== f.type) return false;
    if (f.tier && q.tier !== f.tier) return false;
    if (f.choiceOnly && !(q.answerKey && q.options.length > 0)) return false;
    if (terms.length) {
      const h = haystack(q);
      for (const t of terms) if (!h.includes(t)) return false;
    }
    return true;
  });
}

export interface FacetCount {
  key: string;
  label: string;
  count: number;
}

/** 按字段聚合（保持首次出现顺序：数学模块按大纲顺序） */
export function facet(list: BankQuestion[], pick: (q: BankQuestion) => string): FacetCount[] {
  const m = new Map<string, number>();
  for (const q of list) {
    const k = pick(q);
    if (!k) continue;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].map(([key, count]) => ({ key, label: key, count }));
}

/** 题目允许进入「客观练习」链路（有选项 + 标准字母答案） */
export function isPracticeable(q: BankQuestion): boolean {
  return Boolean(q.answerKey && q.options.length >= 2);
}

/**
 * 1.2.0-10：题目允许进入「自定义组卷 / 整章专练 / 材料题整篇成套」链路。
 * 比 isPracticeable 宽一档：
 *  - 选择题 / 判断题（已补成 A/B 两选项）：有标准字母答案 → 自动判分；
 *  - 填空题 / 简答题 / 计算题 / 短文改错 / 书面表达 / 翻译题（无选项，但有参考答案）：写答案 → 对照参考答案 / AI 判 → 自评。
 * 多选（答案不是单个字母，如 A、E）与没有参考答案的题不收（没法判）。
 */
export function isStudyable(q: BankQuestion): boolean {
  if (q.options.length >= 2) return Boolean(q.answerKey);
  if (q.options.length === 1) return false;
  const a = (q.answer ?? '').trim();
  return a !== '' && a !== '—' && a !== '-';
}

/* ---------------------- 1.2.0-9 材料题：整篇成套（分组键 / 抽样单位 / 整篇展开） ---------------------- */

/** 抽样单位：材料题按「篇」一整个单位（整篇小题都在里面），普通题一题一个单位 */
export interface SampleUnit {
  key: string;
  /** 材料题 = 该篇材料分组键；普通题 = 题目 uid */
  passageKey: string;
  items: BankQuestion[];
}

/** 把一个题池拆成抽样单位（保持首次出现顺序）：同 passageKey 的题合并成一个单位 */
export function sampleUnits<T extends BankQuestion>(pool: T[]): Array<{ key: string; passageKey: string; items: T[] }> {
  const units: Array<{ key: string; passageKey: string; items: T[] }> = [];
  const byKey = new Map<string, { key: string; passageKey: string; items: T[] }>();
  for (const q of pool) {
    if (q.passageKey) {
      const hit = byKey.get(q.passageKey);
      if (hit) hit.items.push(q);
      else {
        const u = { key: q.passageKey, passageKey: q.passageKey, items: [q] };
        byKey.set(q.passageKey, u);
        units.push(u);
      }
    } else {
      units.push({ key: q.uid, passageKey: '', items: [q] });
    }
  }
  return units;
}

/**
 * 随机整篇成套抽题：返回 uid 列表；材料题一旦被抽中，该篇所有小题一起入选（哪怕超出 want 一点也要整篇完整）。
 * 普通题照旧单题抽。want 按「小题数」算。
 */
export function pickWithPassageGroups(pool: BankQuestion[], want: number, rand: () => number = Math.random): string[] {
  if (want <= 0) return [];
  const units = sampleUnits(pool);
  for (let i = units.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [units[i], units[j]] = [units[j], units[i]];
  }
  const out: string[] = [];
  const deferred: typeof units = [];
  // 第一轮：能整篇放进剩余名额的整篇入选，放不下的先放一边（不拆篇）
  for (const u of units) {
    if (out.length >= want) break;
    if (out.length > 0 && out.length + u.items.length > want) {
      deferred.push(u);
      continue;
    }
    for (const q of u.items) out.push(q.uid);
  }
  // 第二轮：小单位都抽完了还没凑够 → 补上放不下的大篇（整篇入选，宁可超出一点）
  if (out.length < want) {
    for (const u of deferred) {
      if (out.length >= want) break;
      for (const q of u.items) out.push(q.uid);
    }
  }
  return out;
}

/**
 * 把一组已选 uid 补成整篇成套：只要选了某篇材料里的一道小题，就把同一篇可练的小题全部补齐（按题库原顺序）。
 * 返回 order 保持：第一次出现的位置按整篇展开。取不到的同科题原样保留。
 */
export function expandPassageSelection(uids: string[], banks: BankQuestion[]): string[] {
  const byUid = new Map(banks.map((q) => [q.uid, q] as const));
  const groupOrder = new Map<string, string[]>();
  for (const q of banks) {
    if (!q.passageKey || !isStudyable(q)) continue;
    const arr = groupOrder.get(q.passageKey) ?? [];
    arr.push(q.uid);
    groupOrder.set(q.passageKey, arr);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (u: string) => {
    if (seen.has(u)) return;
    seen.add(u);
    out.push(u);
  };
  for (const u of uids) {
    const bq = byUid.get(u);
    if (bq && bq.passageKey) {
      for (const x of groupOrder.get(bq.passageKey) ?? [u]) push(x);
    } else push(u);
  }
  return out;
}

/** 材料题组的题号区间文案：16–20 / 单题 16 / 无编号 '' */
export function questionNoRange(items: Array<{ questionNo?: number | string | null }>): string {
  const nums = items
    .map((q) => Number(q.questionNo))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (nums.length === 0) return '';
  const a = nums[0];
  const b = nums[nums.length - 1];
  return a === b ? `第${a}题` : `第${a}–${b}题`;
}

/** 材料题列表行标题：阅读理解 · 2027年天津单招英语考纲样卷1 第16–20题 · 5题 */
export function passageRowTitle(items: BankQuestion[]): string {
  const first = items[0];
  const range = questionNoRange(items);
  return `${first.typeLabel || first.module} · ${first.paperTitle || first.sourceType}${range ? ` ${range}` : ''} · ${items.length}题`;
}

/**
 * 同类题：优先同知识点（topic），再退到同模块；避开原题、优先不同卷、难度相近。
 * 返回至多 n 道可客观判分的题。
 */
export function pickVariants(bank: BankQuestion[], seed: BankQuestion, n = 3): BankQuestion[] {
  const pool = bank.filter((q) => q.uid !== seed.uid && isPracticeable(q));
  const diffRank: Record<string, number> = { 容易: 0, 中等: 1, 较难: 2 };
  const seedRank = diffRank[seed.difficulty] ?? 1;
  const score = (q: BankQuestion): number => {
    let s = 0;
    if (q.topic === seed.topic) s += 100;
    else if (q.kps.some((k) => seed.kps.includes(k))) s += 60;
    if (q.module === seed.module) s += 30;
    if (q.paperId !== seed.paperId) s += 10;
    s -= Math.abs((diffRank[q.difficulty] ?? 1) - seedRank) * 8;
    if (q.tier === 'core') s += 4;
    return s;
  };
  return pool
    .map((q) => ({ q, s: score(q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.q.id.localeCompare(b.q.id))
    .slice(0, n)
    .map((x) => x.q);
}

/** kpId（kp:模块）→ 模块名；未知 / 空 → null */
export function kpNameOf(kpId: string | undefined | null): string | null {
  if (!kpId) return null;
  if (kpId.endsWith('.unknown')) return null;
  return kpId.startsWith('kp:') ? kpId.slice(3) : null;
}

export interface KpMatch {
  kpId: string;
  module: string;
  topic: string;
  by: 'ai' | 'keyword';
}

/**
 * 把 AI 返回的知识点名 / 题干·选项关键词，映射到题库里已有的知识点（topic）与模块（kp:模块）。
 * 顺序：AI 点名 ↔ 题库 topic（相等 / 互相包含）→ AI 点名 ↔ 模块名 → 题干/选项里出现 topic → 题干里出现模块名。
 * 映射不到返回 null（调用方不得把题干原文当知识点名展示）。
 */
export function matchQuestionKp(
  subject: SubjectKey,
  hints: { knowledge?: string; stem?: string; options?: string[] },
  bank?: BankQuestion[],
): KpMatch | null {
  const list = bank ?? resolved.get(subject);
  if (!list || list.length === 0) return null;
  const topicsByModule = new Map<string, Map<string, number>>();
  for (const q of list) {
    if (!q.topic || q.topic === '未标注知识点') continue;
    const m = topicsByModule.get(q.module) ?? new Map<string, number>();
    m.set(q.topic, (m.get(q.topic) ?? 0) + 1);
    topicsByModule.set(q.module, m);
  }
  const kn = (hints.knowledge ?? '').trim();
  if (kn) {
    let best: { m: string; t: string; score: number } | null = null;
    for (const [m, ts] of topicsByModule) {
      for (const [t, cnt] of ts) {
        let score = 0;
        if (t === kn) score = 1000;
        else if (kn.includes(t)) score = 600 + t.length * 10;
        else if (t.includes(kn) && kn.length >= 2) score = 500 + kn.length * 10;
        const total = score + cnt * 0.01;
        if (score > 0 && (!best || total > best.score)) best = { m, t, score: total };
      }
    }
    if (best) return { kpId: `kp:${best.m}`, module: best.m, topic: best.t, by: 'ai' };
    for (const [m, ts] of topicsByModule) {
      if (m === kn || kn.includes(m) || (m.includes(kn) && kn.length >= 2)) {
        // 只命中了模块名：归到该模块下题量最多的题库 topic（不拿 AI 原话冒充知识点名）
        const top = [...ts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        return { kpId: `kp:${m}`, module: m, topic: top ?? m, by: 'ai' };
      }
    }
  }
  const text = `${hints.stem ?? ''} ${(hints.options ?? []).join(' ')}`;
  let bestK: { m: string; t: string; len: number } | null = null;
  for (const [m, ts] of topicsByModule) {
    for (const t of ts.keys()) {
      if (t.length < 2) continue;
      if (text.includes(t) && (!bestK || t.length > bestK.len)) bestK = { m, t, len: t.length };
    }
  }
  if (bestK) return { kpId: `kp:${bestK.m}`, module: bestK.m, topic: bestK.t, by: 'keyword' };
  for (const m of topicsByModule.keys()) {
    if (text.includes(m)) return { kpId: `kp:${m}`, module: m, topic: m, by: 'keyword' };
  }
  return null;
}

/**
 * 收题（非题库来源的题）的同类题兜底：同知识点 topic → 同模块 module → 同学科任意可练真题。
 * 返回 1–n 道可客观判分的真题与匹配依据（basis），供界面如实标注来源。
 */
export type FallbackBasis = 'topic' | 'module' | 'subject';

export function pickFallbackVariants(
  bank: BankQuestion[],
  hints: { topic?: string; module?: string; stem?: string },
  n = 2,
): { list: { q: BankQuestion; basis: FallbackBasis }[]; basis: FallbackBasis } {
  const stemKey = plain(hints.stem ?? '').slice(0, 20);
  const pool = bank.filter((q) => isPracticeable(q) && (!stemKey || !plain(q.stem).includes(stemKey)));
  // 逐级兜底凑够 n 道：同知识点 → 同模块 → 同学科；每一道都带上自己的匹配依据（界面逐卡如实标注）
  const out: { q: BankQuestion; basis: FallbackBasis }[] = [];
  const seen = new Set<string>();
  const take = (arr: BankQuestion[], basis: FallbackBasis) => {
    for (const q of arr) {
      if (out.length >= n) return;
      if (seen.has(q.uid)) continue;
      seen.add(q.uid);
      out.push({ q, basis });
    }
  };
  const byTopic = hints.topic ? pool.filter((q) => q.topic === hints.topic || q.kps.includes(hints.topic as string)) : [];
  take(byTopic, 'topic');
  if (out.length < n) take(hints.module ? pool.filter((q) => q.module === hints.module) : [], 'module');
  if (out.length < n) take(pool, 'subject');
  return { list: out, basis: out[0] ? out[0].basis : 'subject' };
}

/* --------------------------- 适配现有 Question 模型 --------------------------- */

const DIFF_TO_APP: Record<BankQuestion['difficulty'], Difficulty> = { 容易: '基础', 中等: '标准', 较难: '进阶' };

/**
 * 把真题转成现有练习/复习链路使用的 Question（仅对可客观判分的题有意义）。
 * hints：三级提示从解析步骤里取，不够则用通用引导语。
 */
export function toAppQuestion(
  bq: BankQuestion,
  opts: { origin?: 'user_original' | 'ai_variant'; changeAxis?: Question['changeAxis'] } = {},
): Question {
  const answerKey = (bq.answerKey ?? 'A') as OptionKey;
  const options = bq.options.map((o) => ({ key: o.key as OptionKey, textMd: o.text }));
  const steps = bq.steps.length ? bq.steps : [bq.explanation].filter(Boolean);
  const solutionChunk = (bq.explanation || '').split(/(?<=。)/).map((s) => s.trim()).filter(Boolean);
  const hints: [string, string, string] = [
    steps[0] ?? `先回顾「${bq.topic}」的定义或公式，再读题干条件。`,
    steps[1] ?? solutionChunk[0] ?? `尝试把已知条件翻译成「${bq.topic}」的标准形式。`,
    steps[2] ?? solutionChunk[1] ?? (steps[0] ?? '对照解析第一步，检查自己卡在哪一步。'),
  ];
  return {
    id: bq.uid,
    stemMd: bq.stem,
    titleText: plain(bq.stem).slice(0, 48),
    options,
    answerKey,
    answerMd: bq.answer,
    explanationMd: [bq.explanation, ...steps].filter(Boolean),
    pitfall: `本题考点：${bq.topic}${bq.kps.length ? `（${bq.kps.slice(0, 3).join('、')}）` : ''}。提交前先自查是否遗漏题干条件。`,
    hints,
    difficulty: DIFF_TO_APP[bq.difficulty],
    changeAxis: opts.changeAxis ?? (opts.origin === 'ai_variant' ? '近迁移' : '原题'),
    kpId: bq.blockId,
    origin: opts.origin ?? 'user_original',
    validated: true,
    demo: false,
    bankUid: bq.uid,
    subject: bq.subject,
    topic: bq.topic,
    module: bq.module,
    paperTitle: bq.paperTitle,
    sourceType: bq.sourceType,
    year: bq.year,
    type: bq.type,
    typeLabel: bq.typeLabel,
    /** 1.2.0-9 材料题：材料正文 + 同篇分组键 + 原题号一起带进练习链路（不丢材料） */
    ...(bq.passage ? { passage: bq.passage } : {}),
    ...(bq.passageKey ? { passageKey: bq.passageKey } : {}),
    questionNo: bq.questionNo,
  };
}

export function subjectOf(uid: string): SubjectKey | null {
  const idx = uid.indexOf(':');
  const s = uid.slice(0, idx) as SubjectKey;
  return SUBJECT_ORDER.includes(s) ? s : null;
}