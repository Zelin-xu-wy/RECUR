/**
 * RECUR· 原型状态仓库（单例 store + localStorage）
 * 主链路已接入真实题库：题库本体只放在模块级缓存（见 content/bank.ts），
 * 持久化到 localStorage 的只有错题、其题目定义、作答记录与设置；不整库落盘。
 */
import { useSyncExternalStore } from 'react';
import {
  findQuestion,
  isPracticeable,
  isStudyable,
  kpNameOf,
  loadSubject,
  loadedSubject,
  matchQuestionKp,
  pickFallbackVariants,
  pickVariants,
  pickWithPassageGroups,
  plain,
  subjectOf,
  toAppQuestion,
  SUBJECT_SHORT,
  SUBJECT_ORDER,
  type BankQuestion,
  type SubjectKey,
} from '../content/bank';
import {
  aiDiagnose,
  aiJudge,
  aiSimilar,
  getAiStatusLabel,
  hasApiKey,
  type AiResult,
} from '../ai/index';
import { addDays, classifyAttempt, learningDay, schedule, emptyCard } from '../domain/schedule';
import {
  applyReview,
  deriveRelatedNodes,
  interleaveQueue,
  normalizeSqCard,
  recallFromAttempt,
  reviewModeFor,
  seedFromString,
  type SqReviewUpdate,
} from '../domain/sq';
import { MASTERY_LABEL, RECALL_LABEL, sqInitialFields } from '../domain/types';
import {
  activeStudySession,
  dueStudyReminderSlot,
  emptyStudyTime,
  finishStudy,
  formatDuration,
  formatRemaining,
  hasStudyReminder,
  normalizeStudyTime,
  recordStudyReminder,
  startStudy,
  studyGoalStatus,
  studyReminderText,
  type StudyFocusMode,
  type StudyReminderSlot,
  type StudyTimeState,
} from '../domain/studyTime';
import { enterStudyFocus, exitStudyFocus, openNotificationPolicySettings } from '../ui/study-focus';
import { isFocusFull } from './focus-full';
import {
  QUICK_SIZE_CANDIDATES,
  clampQuickSize,
  defaultQuickSize,
  quickSizeOptions,
  resolveQuickSize,
  type QuickSizeOption,
} from './quick-size';
import type {
  Attempt,
  AttemptContext,
  AttemptResult,
  Cause,
  InterleaveStrength,
  MasteryLevel,
  Mistake,
  MistakeEvent,
  Option,
  OptionKey,
  Question,
  RecallResult,
  SelfRating,
  StudyDay,
} from '../domain/types';

export type Route =
  | 'today'
  | 'recognizing'
  | 'review-confirm'
  | 'diagnose'
  | 'variants'
  | 'practice'
  | 'summary'
  | 'mistakes'
  | 'mistake-detail'
  | 'mastery'
  | 'me'
  | 'e01'
  | 'e02'
  | 'empty'
  | 'bank'
  | 'builder'
  | 'voice'
  | 'study'
  | 'vocab';

export type BookStatusFilter = 'all' | 'pending' | 'active' | 'observing' | 'eliminated';

export interface SessionItem {
  mistakeId: string | null;
  questionId: string;
  /** 一键练习里逐题上下文：到期错题 → due_review（计进度）；其余 → extra（只记作答） */
  context?: AttemptContext;
  selected: OptionKey | null;
  usedHint: boolean;
  hintsUsed: number[];
  submitted: boolean;
  rating: SelfRating | null;
  finalized: boolean;
  result: AttemptResult | null;
  note: string;
  draftText: string;
  /** 1.2.1 练习页草稿区手写图（PNG dataURL；只留在本机，不参与评分） */
  draftInkDataUrl?: string;
  /** 主观题作答文本（填空/解答/计算/作文等无选项题） */
  answerText: string;
  /** 1.2.0-12 手写作答图（PNG dataURL，随作答记录一起保存；与文字作答可共存） */
  inkDataUrl?: string;
  /** 1.2.0-12 主观题作答方式：手写板 / 键盘（未选过时平板默认手写板） */
  inkMode?: 'type' | 'pen';
  /** 主观题判定结果：AI 判定或本地自评；选择题为空 */
  judged: { correct: boolean; reason: string; source: 'ai' | 'self' } | null;
  /** 主观题 AI 判定请求进行中（按钮防重复） */
  judgePending: boolean;
  /** SQ v2：本题开始展示的时间戳（毫秒）；用于识别「秒答流畅性错觉」（老会话无此字段 → 不判） */
  shownAt?: number;
}

export interface SessionOutcome {
  mistakeId: string;
  questionId: string;
  result: AttemptResult;
  correct: boolean;
  usedHint: boolean;
  rating: SelfRating;
  advanced: boolean;
  eliminated: boolean;
  note: string;
  beforeStatus: string;
  afterStatus: string;
  afterDate: StudyDay | null;
  /** SQ v2（可选）：召回档位 / 掌握等级 / 下次复习时间 / 流畅性错觉预警 / 费曼·串联网关徽标 */
  recallResult?: RecallResult;
  masteryLevel?: MasteryLevel;
  nextReviewTime?: string | null;
  fluencyWarning?: boolean;
  feynmanDue?: boolean;
  chainDue?: boolean;
}

export interface PracticeSession {
  id: string;
  kind: 'variant' | 'extra' | 'due' | 'capture' | 'quick' | 'custom';
  context: AttemptContext;
  mistakeId: string | null;
  title: string;
  subtitle: string;
  /** 1.2.0-10 自定义组卷的卷名（如「机械基础 · 第十四章 液压传动 · 历年真题专项卷」）；其它类型为 undefined */
  paperName?: string;
  items: SessionItem[];
  index: number;
  startedAt: number;
  finished: boolean;
  outcomes: SessionOutcome[];
  /** 答题/练习/复习作答界面「专注全屏」开关：收起左侧导航与右栏，只在作答会话内生效 */
  focusFull?: boolean;
}

export interface DraftState {
  questionId: string;
  stemMd: string;
  options: Option[];
  answerKey: OptionKey | '';
  myAnswerKey: OptionKey | 'none';
  source: 'demo' | 'manual' | 'retry' | 'bank' | 'ocr' | 'clipboard';
  /** 收题时选定的学科 */
  subject?: SubjectKey;
  /** 识别出的知识点（aiSimilar / aiParseQuestion 透传） */
  knowledge?: string;
  /** 本次识别来源标注（DeepSeek 已连 / 本地规则） */
  aiLabel?: string;
}

type AnomalyKey = 'aiUnavailable' | 'validationFailed' | 'noVariants' | 'lowConfidence';

export interface BankLoadState {
  status: 'loading' | 'ready' | 'error';
  message: string;
}

export interface AppState {
  version: 1;
  route: Route;
  mistakes: Mistake[];
  questions: Record<string, Question>;
  session: PracticeSession | null;
  selectedMistakeId: string | null;
  kpFilter: string | null;
  bookFilter: { q: string; status: BookStatusFilter; cause: 'all' | Cause };
  captureOpen: boolean;
  captureNotice: string | null;
  draft: DraftState | null;
  draftMistakeId: string | null;
  /** 最近一次“保存草稿，稍后再说”指向的待确认错题；“继续上次”优先回到它 */
  lastDraftMistakeId: string | null;
  diagnosis: {
    mistakeId: string | null;
    kpId: string;
    barrier: string;
    cause: Cause | null;
    aiState: 'idle' | 'loading' | 'ready' | 'unavailable';
    editMode: boolean;
    /** AI 给出的其他候选卡点 / 知识点 */
    alt: string[];
    /** AI 复习建议（可空） */
    advice: string;
    /** 本次诊断来源标注（DeepSeek 已连 / 本地规则） */
    aiLabel: string;
  } | null;
  anomalies: Record<AnomalyKey, boolean>;
  e01: { reason: 'validation' | 'no_variants'; retried: boolean; failed: boolean; message: string } | null;
  settings: { theme: 'light' | 'dark'; reduceTransparency: boolean; reduceMotion: boolean; cloudAi: boolean; examDate: string; interleaveStrength: InterleaveStrength };
  /** 学习计时：会话记录、进行中会话、每日提醒日志（随 store 持久化，备份可带走） */
  study: StudyTimeState;
  /** 专注模式瞬时状态（不持久化）：是否已开启系统勿扰 / 仅网页专注 / 缺权限 */
  studyFocus: StudyFocusMode;
  byok: {
    baseUrl: string;
    model: string;
    supportsImage: boolean;
    keyMasked: string | null;
    testState: 'idle' | 'testing' | 'ok' | 'error';
    testMessage: string;
  };
  aiLog: Array<{ id: string; at: number; purpose: string; model: string; status: string; ms: number }>;
  toast: string | null;
  weekly: { independent: number; eliminated: number; note: string };
  ruleSheetOpen: boolean;
  /** 当前学科：今日 / 题库 / 错题 / 掌握度 / 练习全链路按此过滤 */
  currentSubject: SubjectKey;
  /** 真实题库加载状态（数学主链路优先） */
  bank: BankLoadState;
}

const STORAGE_KEY = 'recur-store-v2';

let persistEnabled = true;
let previewEmpty = false;
let memoryOnly = false;
let state: AppState = createInitial(Date.now());
const listeners = new Set<() => void>();

function freshState(now: number, empty: boolean): AppState {
  void now;
  return {
    version: 1,
    route: empty ? 'empty' : 'today',
    mistakes: [],
    questions: {},
    session: null,
    selectedMistakeId: null,
    kpFilter: null,
    bookFilter: { q: '', status: 'all', cause: 'all' },
    captureOpen: false,
    captureNotice: null,
    draft: null,
    draftMistakeId: null,
    lastDraftMistakeId: null,
    diagnosis: null,
    currentSubject: 'math',
    anomalies: { aiUnavailable: false, validationFailed: false, noVariants: false, lowConfidence: false },
    e01: null,
    settings: { theme: 'light' as 'light' | 'dark', reduceTransparency: false, reduceMotion: false, cloudAi: false, examDate: '2027-03-27', interleaveStrength: 'strong' as InterleaveStrength },
    study: emptyStudyTime(),
    studyFocus: 'off',
    byok: { baseUrl: '', model: '', supportsImage: false, keyMasked: null, testState: 'idle', testMessage: '' },
    aiLog: [],
    toast: null,
    weekly: { independent: 0, eliminated: 0, note: '真实错题数据' },
    ruleSheetOpen: false,
    bank: { status: 'loading', message: '' },
  };
}

function createInitial(now: number): AppState {
  return freshState(now, false);
}

function load(): AppState {
  if (previewEmpty) return freshState(Date.now(), true);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitial(Date.now());
    const parsed = JSON.parse(raw) as AppState;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.mistakes)) return createInitial(Date.now());
    // 历史夹具版本（v1 存储键）不迁移：题目定义只保留当前仍在 questions 里、且能被错题引用的部分。
    const fresh = createInitial(Date.now());
    const validSubject: SubjectKey = SUBJECT_ORDER.includes(parsed.currentSubject) ? parsed.currentSubject : 'math';
    const mergedQuestions: Record<string, Question> = { ...fresh.questions };
    for (const [id, q] of Object.entries(parsed.questions ?? {})) {
      if (q && typeof q === 'object' && typeof q.stemMd === 'string') mergedQuestions[id] = q;
    }
    // SQ v2：老数据迁移——缺 storageStrength / retrievalStrength / masteryLevel / reviewHistory / relatedNodes 等字段的错题补默认值
    const migratedMistakes = (parsed.mistakes as Mistake[]).map((m) => normalizeSqCard(m) as Mistake);
    const interleaveStrength: InterleaveStrength =
      parsed.settings && (parsed.settings as { interleaveStrength?: string }).interleaveStrength === 'light' ? 'light' : 'strong';
    // 学习计时：老数据无 study 字段 → 空账户；有则清洗非法会话 / 只留一个进行中 / 清理过期提醒
    const study = normalizeStudyTime(parsed.study);
    // 重载恢复时清掉悬挂的 AI 判定中态（崩溃/断网遗留）：避免重进后按钮一直卡「判定中…」
    const restoredSession = parsed.session
      ? { ...parsed.session, items: parsed.session.items.map((it) => ({ ...it, judgePending: false })) }
      : null;
    return save({
      ...fresh,
      ...parsed,
      mistakes: migratedMistakes,
      session: restoredSession,
      settings: { ...fresh.settings, ...(parsed.settings ?? {}), interleaveStrength },
      study,
      studyFocus: 'off',
      currentSubject: validSubject,
      questions: mergedQuestions,
      toast: null,
      captureNotice: null,
      captureOpen: false,
      ruleSheetOpen: false,
    });
  } catch {
    return createInitial(Date.now());
  }
}

function save(next: AppState): AppState {
  if (persistEnabled && !previewEmpty && !memoryOnly) {
    try {
      const { toast: _t, captureNotice: _c, studyFocus: _f, ...rest } = next;
      void _t;
      void _c;
      void _f;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
      } catch {
        // 1.2.0-12 手写图较大：配额不够时只保留当前题的手写图，其余题保留作答文本
        const cur = rest.session?.index ?? -1;
        const slimSession = rest.session
          ? {
              ...rest.session,
              items: rest.session.items.map((it, i) => (i === cur || !it.inkDataUrl ? it : { ...it, inkDataUrl: undefined })),
            }
          : null;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...rest, session: slimSession }));
      }
    } catch {
      /* 存储不可用时静默降级为内存态 */
    }
  }
  return next;
}

function emit(): void {
  for (const l of listeners) l();
}

function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = save({ ...state, ...p });
  emit();
}

export function getState(): AppState {
  return state;
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useApp(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function bootstrap(opts: { embed: boolean; previewEmpty: boolean }): void {
  previewEmpty = opts.previewEmpty;
  // 产品本体是默认入口（不再有 iframe 壳）：无论 embed 与否都必须加载状态并拉取主库，
  // 否则今日页会停在“正在载入真实题库…”且没有种子错题。
  state = load();
  emit();
  void loadMathBank();
  void loadSubject(state.currentSubject).catch(() => undefined);
  // 学习记录重开后仍在进行：重新请求系统勿扰（壳层幂等），状态如实写入 studyFocus
  if (activeStudySession(state.study)) resumeStudyFocus(true);
}

/** 启动时异步拉取数学主库（种子错题用）；失败只标记错误，不阻塞今日页。 */
async function loadMathBank(): Promise<void> {
  setState({ bank: { status: 'loading', message: '' } });
  try {
    const bank = await loadSubject('math');
    setState({ bank: { status: 'ready', message: '' } });
    seedFromBank(bank);
  } catch (e) {
    setState({ bank: { status: 'error', message: e instanceof Error ? e.message : String(e) } });
  }
}

/** 切换学科：持久化并懒加载对应题库（数学已在启动时载入） */
export function setCurrentSubject(key: SubjectKey): void {
  if (state.currentSubject === key) return;
  setState({ currentSubject: key });
  void loadSubject(key).catch(() => undefined);
}

export function isPreviewEmpty(): boolean {
  return previewEmpty;
}

export function today(): StudyDay {
  return learningDay(Date.now());
}

/* ------------------------------------------------------------------ *
 * 真实题库访问（缓存层在 content/bank.ts，这里只做只读选择）
 * ------------------------------------------------------------------ */

export function mathBank(): BankQuestion[] {
  return loadedSubject('math') ?? [];
}

export function bankBySubject(key: SubjectKey): BankQuestion[] {
  return loadedSubject(key) ?? [];
}

/** 当前学科（只读快照） */
export function currentSubjectKey(): SubjectKey {
  return state.currentSubject;
}

/** 错题所属学科：优先题目记录，其次错题记录上的 subject 字段 */
function mistakeSubject(m: Mistake): SubjectKey | null {
  const q = state.questions[m.questionId];
  const raw = (q?.subject ?? m.subject) as SubjectKey | undefined;
  return raw && SUBJECT_ORDER.includes(raw) ? raw : null;
}

/** 按学科过滤错题记录（未标学科的旧记录归入数学，兼容历史种子） */
export function mistakesFor(subject: SubjectKey, s: AppState = state): Mistake[] {
  return s.mistakes.filter((m) => (mistakeSubject(m) ?? 'math') === subject);
}

export function bankReady(): boolean {
  return state.bank.status === 'ready';
}

/* ------------------------------------------------------------------ *
 * 选择器
 * ------------------------------------------------------------------ */

export function pendingMistakes(s: AppState = state): Mistake[] {
  return mistakesFor(s.currentSubject, s).filter((m) => m.status === 'needs_confirmation');
}

/**
 * 今日到期队列（SQ v2）：到期集合不再按 dueDate + id 平铺，而是交给交错调度器
 * 按「章节 / 题型」跨章跨题型洗牌（强度取 settings.interleaveStrength：light 轻度 / strong 强交错）。
 * 种子 = 学习日 + 学科 → 同一天同一学科的队列顺序稳定、刷新或重进不会跳来跳去。
 */
export function dueMistakes(s: AppState = state): Mistake[] {
  const L = learningDay(Date.now());
  const due = mistakesFor(s.currentSubject, s).filter((m) => m.status === 'active' && m.dueDate !== null && m.dueDate <= L);
  if (due.length <= 1) return due;
  const strength: InterleaveStrength = s.settings?.interleaveStrength === 'light' ? 'light' : 'strong';
  const items = due.map((m) => {
    const q = s.questions[m.questionId];
    return {
      id: m.id,
      subject: q?.subject ?? m.subject ?? '',
      chapter: q?.module || q?.topic || '未分组',
      type: q?.type || q?.typeLabel || '未知题型',
      dueDate: m.dueDate,
      masteryLevel: m.masteryLevel,
    };
  });
  const ordered = interleaveQueue(items, { strength, seed: seedFromString(`${L}|${s.currentSubject}`) });
  const pos = new Map(ordered.map((it, i) => [it.id, i]));
  return [...due].sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
}

/** SQ v2：交错强度配置（轻度交错 / 强交错） */
export function setInterleaveStrength(strength: InterleaveStrength): void {
  setState((prev) => ({ settings: { ...prev.settings, interleaveStrength: strength } }));
}

export function continueMistake(s: AppState = state): Mistake | null {
  const pending = pendingMistakes(s);
  if (pending.length === 0) return null;
  if (s.lastDraftMistakeId) {
    const justSaved = pending.find((m) => m.id === s.lastDraftMistakeId);
    if (justSaved) return justSaved;
  }
  return [...pending].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
}

export function getMistake(id: string | null, s: AppState = state): Mistake | null {
  if (!id) return null;
  return s.mistakes.find((m) => m.id === id) ?? null;
}

export function activeMistakes(s: AppState = state): Mistake[] {
  return mistakesFor(s.currentSubject, s).filter((m) => m.status === 'active');
}

export function humanDate(day: StudyDay | null | undefined, ref: StudyDay = today()): string {
  if (!day) return '—';
  const [y, m, d] = day.split('-').map(Number);
  const [ry, rm, rd] = ref.split('-').map(Number);
  const diff = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ry, rm - 1, rd)) / 86400_000);
  const base = `${m}月${d}日`;
  if (diff === 0) return `今天（${base}）`;
  if (diff === 1) return `明天（${base}）`;
  if (diff === 2) return `后天（${base}）`;
  if (diff === -1) return `昨天（${base}）`;
  return diff > 0 ? `${base}（${diff} 天后）` : `${base}（${-diff} 天前）`;
}

export function dueText(m: Pick<Mistake, 'status' | 'dueDate'>, ref: StudyDay = today()): string {
  if (m.status === 'needs_confirmation') return '—';
  if (m.status === 'eliminated') return '—';
  if (!m.dueDate) return '—';
  return humanDate(m.dueDate, ref);
}

/* 知识点名称展示：topic → module → kp:模块名 → 「未归类知识点」；绝不拿题干原文冒充知识点名 */
export function kpDisplayName(q: Question | undefined): string {
  if (!q) return '未归类知识点';
  const t = q.topic?.trim();
  if (t && t !== '未标注知识点') return t;
  const m = q.module?.trim();
  if (m) return m;
  return kpNameOf(q.kpId) ?? '未归类知识点';
}

export function kpChapterName(q: Question | undefined): string {
  if (q?.module) return q.subject ? `${SUBJECT_SHORT[q.subject as SubjectKey] ?? ''} · ${q.module}` : q.module;
  if (q?.subject) return SUBJECT_SHORT[q.subject as SubjectKey] ?? '未分组';
  return '未分组';
}

/* ------------------------------------------------------------------ *
 * 通用：错误提示 / 临时提示
 * ------------------------------------------------------------------ */

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(msg: string): void {
  setState({ toast: msg });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (state.toast === msg) setState({ toast: null });
  }, 2600);
  emit();
}

function logAi(purpose: string, ms = 900, status = 'ok'): void {
  const entry = { id: `ai-${Date.now()}-${Math.floor(Math.random() * 1e4)}`, at: Date.now(), purpose, model: 'mock', status, ms };
  setState((s) => ({ aiLog: [entry, ...s.aiLog].slice(0, 30) }));
}

/** 真实请求记账（1.2.0）：多模态 OCR 等真实云端调用写入「请求记录」，模型名如实标 */
export function logAiRequest(purpose: string, model: string, status: string, ms: number): void {
  const entry = { id: `ai-${Date.now()}-${Math.floor(Math.random() * 1e4)}`, at: Date.now(), purpose, model, status, ms };
  setState((s) => ({ aiLog: [entry, ...s.aiLog].slice(0, 30) }));
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
}

/* ------------------------------------------------------------------ *
 * 种子错题：用真实数学题回放，保证今日页一打开就有真题可点
 * ------------------------------------------------------------------ */

interface SeedAttemptSpec {
  dayOffset: number;
  context: Attempt['context'];
  correct: boolean;
  usedHint: boolean;
  selfRating: SelfRating;
  selectedKey: OptionKey;
}

interface SeedSpec {
  bq: BankQuestion;
  cause: Cause | null;
  barrierText: string;
  myAnswerKey: OptionKey | null;
  questionConfirmed: boolean;
  capturedDaysAgo: number;
  confirmDayOffset: number | null;
  attempts: SeedAttemptSpec[];
}

function replaySeed(spec: SeedSpec, now: number): Mistake {
  const L = learningDay(now);
  const ts = (dayOffset: number, hour = 21) => {
    const day = addDays(L, dayOffset);
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d, hour - 8, 0, 0);
  };
  const iso = (dayOffset: number, hour = 21) => new Date(ts(dayOffset, hour)).toISOString();

  const appQ = toAppQuestion(spec.bq, { origin: 'user_original' });
  upsertCapturedQuestion(appQ);

  let card = emptyCard();
  const events: MistakeEvent[] = [];
  const attempts: Attempt[] = [];
  const id = uid('M');

  events.push({ id: `${id}-ev-captured`, mistakeId: id, type: 'captured', at: iso(-spec.capturedDaysAgo, 20), title: '收题', detail: `真题入库：${spec.bq.paperTitle || spec.bq.id} · ${spec.bq.topic}` });
  if (spec.questionConfirmed) {
    events.push({ id: `${id}-ev-qconfirmed`, mistakeId: id, type: 'question_confirmed', at: iso(-spec.capturedDaysAgo, 20), title: '题目确认', detail: '用户核对题干、选项与答案无误' });
  }
  if (spec.confirmDayOffset !== null) {
    const at = ts(spec.confirmDayOffset, 20);
    const res = schedule(card, { type: 'confirm' }, at);
    card = res.card;
    events.push({ id: `${id}-ev-confirmed`, mistakeId: id, type: 'barrier_confirmed', at: new Date(at).toISOString(), title: '确认卡点', detail: spec.barrierText });
  }

  spec.attempts.forEach((a, idx) => {
    const at = ts(a.dayOffset, 21) + idx * 60_000;
    const before = { streak: card.streak, dueDate: card.dueDate, status: card.status };
    const res = schedule(card, { type: 'attempt', correct: a.correct, usedHint: a.usedHint, selfRating: a.selfRating, context: a.context }, at);
    card = res.card;
    const independent = a.correct && !a.usedHint && a.selfRating === 'sure';
    const attempt: Attempt = {
      id: `${id}-at-${idx + 1}`,
      mistakeId: id,
      questionId: appQ.id,
      context: a.context,
      selectedKey: a.selectedKey,
      correct: a.correct,
      usedHint: a.usedHint,
      hintLevelsUsed: a.usedHint ? [1] : [],
      selfRating: a.selfRating,
      independent,
      result: !a.correct ? 'incorrect' : independent ? 'independent' : 'assisted',
      at: new Date(at).toISOString(),
      day: learningDay(at),
      scheduleBefore: before,
      scheduleAfter: { streak: card.streak, dueDate: card.dueDate, status: card.status },
      note: res.note,
    };
    attempts.push(attempt);
    events.push({
      id: `${id}-ev-attempt-${idx + 1}`,
      mistakeId: id,
      type: 'attempt',
      at: attempt.at,
      title: `${attempt.result === 'independent' ? '独立做对' : attempt.result === 'assisted' ? '辅助完成' : '答错了'} · ${attempt.context === 'due_review' ? '到期复习' : attempt.context === 'variant' ? '同类题' : '练习'}`,
      detail: a.usedHint ? '用了提示' : a.correct ? '没有用提示' : `选了 ${a.selectedKey}`,
    });
  });

  const last = spec.attempts[spec.attempts.length - 1];
  return {
    id,
    questionId: appQ.id,
    cause: spec.cause,
    barrierText: spec.barrierText,
    primaryKpId: appQ.kpId,
    myAnswerKey: spec.myAnswerKey,
    questionConfirmed: spec.questionConfirmed,
    createdAt: iso(-spec.capturedDaysAgo, 20),
    updatedAt: last ? iso(last.dayOffset, 21) : iso(-spec.capturedDaysAgo, 20),
    revision: 1 + spec.attempts.length + (spec.confirmDayOffset !== null ? 1 : 0),
    lastResult: attempts.length ? attempts[attempts.length - 1].result : null,
    events,
    attempts,
    ...card,
  };
}

function wrongOptionOf(bq: BankQuestion): OptionKey | null {
  const other = bq.options.find((o) => o.key !== bq.answerKey);
  return (other?.key as OptionKey) ?? null;
}

function seedFromBank(bank: BankQuestion[]): void {
  if (state.mistakes.length > 0 || previewEmpty) return;
  const practiceable = bank.filter(isPracticeable);
  if (practiceable.length < 3) return;

  const pickOther = (pred: (q: BankQuestion) => boolean, exclude: BankQuestion[]): BankQuestion =>
    practiceable.find((q) => pred(q) && !exclude.includes(q)) ?? practiceable.find((q) => !exclude.includes(q)) ?? practiceable[0];

  const pendingBq = practiceable.find((q) => q.year === 2019) ?? practiceable[0];
  const s2Bq = pickOther((q) => q.module === '代数', [pendingBq]);
  const s3Bq = pickOther(() => true, [pendingBq, s2Bq]);

  const seeds: SeedSpec[] = [
    {
      bq: pendingBq,
      cause: null,
      barrierText: '',
      myAnswerKey: wrongOptionOf(pendingBq),
      questionConfirmed: true,
      capturedDaysAgo: 0,
      confirmDayOffset: null,
      attempts: [],
    },
    {
      bq: s2Bq,
      cause: 'forgotten',
      barrierText: '对应的公式/定义回忆不起来，第一次代入时方向走偏',
      myAnswerKey: wrongOptionOf(s2Bq),
      questionConfirmed: true,
      capturedDaysAgo: 6,
      confirmDayOffset: -5,
      attempts: [
        { dayOffset: -5, context: 'variant', correct: false, usedHint: false, selfRating: 'no', selectedKey: wrongOptionOf(s2Bq) ?? 'A' },
        { dayOffset: -4, context: 'variant', correct: true, usedHint: false, selfRating: 'sure', selectedKey: s2Bq.answerKey ?? 'A' },
        { dayOffset: -3, context: 'due_review', correct: true, usedHint: false, selfRating: 'sure', selectedKey: s2Bq.answerKey ?? 'A' },
      ],
    },
    {
      bq: s3Bq,
      cause: 'not_mastered',
      barrierText: '方法学过，但第一次自己做时步骤走不通',
      myAnswerKey: wrongOptionOf(s3Bq),
      questionConfirmed: true,
      capturedDaysAgo: 2,
      confirmDayOffset: -2,
      attempts: [
        { dayOffset: -2, context: 'variant', correct: false, usedHint: false, selfRating: 'no', selectedKey: wrongOptionOf(s3Bq) ?? 'A' },
        { dayOffset: -1, context: 'variant', correct: true, usedHint: false, selfRating: 'sure', selectedKey: s3Bq.answerKey ?? 'A' },
      ],
    },
  ];

  const mistakes = seeds.map((s) => replaySeed(s, Date.now()));
  setState({ mistakes, questions: { ...state.questions } });
}

/* ------------------------------------------------------------------ *
 * 收题 / 识别确认
 * ------------------------------------------------------------------ */

export function openCapture(): void {
  setState({ captureOpen: true, captureNotice: null, route: state.route === 'empty' ? 'empty' : state.route });
}

export function closeCapture(): void {
  setState({ captureOpen: false, captureNotice: null });
}

export function captureUnsupported(kind: string): void {
  setState({
    captureNotice: `未取到${kind}内容。可以从真题库挑一道，或手动输入题干继续。`,
  });
}

function upsertCapturedQuestion(question: Question): void {
  setState((s) => ({ questions: { ...s.questions, [question.id]: question } }));
}

/** 从真题题库收一道客观题（单选/有标准字母答案）进入识别确认 */
export function captureBankQuestion(bankUid: string): { ok: boolean; error?: string } {
  const bq = findQuestion(bankUid);
  if (!bq) return { ok: false, error: 'E_NOT_FOUND：这道题在题库里找不到了，刷新后再试。' };
  if (!isPracticeable(bq)) {
    return { ok: false, error: 'E_NON_OBJECTIVE：填空/解答题暂不进入客观题练习链路，可在题库里查看解析。' };
  }
  const q = toAppQuestion(bq, { origin: 'user_original' });
  upsertCapturedQuestion(q);
  const nowIso = new Date().toISOString();
  const m: Mistake = {
    id: uid('M'),
    questionId: q.id,
    subject: bq.subject,
    cause: null,
    barrierText: '',
    primaryKpId: q.kpId,
    myAnswerKey: null,
    questionConfirmed: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    revision: 1,
    lastResult: null,
    events: [{ id: uid('ev'), mistakeId: '', type: 'captured', at: nowIso, title: '收题', detail: `从真题题库收录：${bq.paperTitle || bq.id} · ${bq.topic}` }],
    attempts: [],
    status: 'needs_confirmation',
    streak: 0,
    dueDate: null,
    lastStreakDay: null,
    confirmedDay: null,
    lapses: 0,
    skipCount: 0,
    lastReviewedAt: null,
    algorithmVersion: 'recur-v1',
    ...sqInitialFields(),
  };
  m.events[0].mistakeId = m.id;
  setState((s) => ({ mistakes: [...s.mistakes, m] }));
  const draft: DraftState = {
    questionId: q.id,
    stemMd: q.stemMd,
    options: q.options.map((o) => ({ ...o })),
    answerKey: q.answerKey,
    myAnswerKey: 'none',
    source: 'bank',
  };
  setState({ draft, draftMistakeId: m.id, route: 'review-confirm', captureOpen: false, captureNotice: null });
  return { ok: true };
}

function draftFromQuestion(q: Question, myAnswer: OptionKey | 'none', source: DraftState['source']): DraftState {
  upsertCapturedQuestion(JSON.parse(JSON.stringify(q)) as Question);
  return {
    questionId: q.id,
    stemMd: q.stemMd,
    options: q.options.map((o) => ({ ...o })),
    answerKey: q.answerKey,
    myAnswerKey: myAnswer,
    source,
  };
}

let recognizeTimer: ReturnType<typeof setTimeout> | null = null;

/** 从数学真题库随机抽一道客观题，模拟识别后进入确认页（演示用真实真题） */
export function captureDemo(): void {
  setState({ captureOpen: false, captureNotice: null, route: 'recognizing', draft: null, draftMistakeId: null });
  if (recognizeTimer) clearTimeout(recognizeTimer);
  const delay = 950 + Math.round(Math.random() * 200);
  recognizeTimer = setTimeout(() => {
    logAi('本地识别（真题）', delay, 'ok');
    if (state.anomalies.lowConfidence) {
      setState({ route: 'e02' });
      return;
    }
    const bank = bankBySubject(state.currentSubject);
    const pool = bank.filter(isPracticeable);
    const bq = pool[Math.floor(Math.random() * pool.length)];
    if (!bq) {
      toast(`${SUBJECT_SHORT[state.currentSubject]}题库还没载入完成，稍后再试`);
      setState({ route: 'today' });
      return;
    }
    const q = toAppQuestion(bq, { origin: 'user_original' });
    upsertCapturedQuestion(q);
    const nowIso = new Date().toISOString();
    const m: Mistake = {
      id: uid('M'),
      questionId: q.id,
      subject: bq.subject,
      cause: null,
      barrierText: '',
      primaryKpId: q.kpId,
      myAnswerKey: null,
      questionConfirmed: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: 1,
      lastResult: null,
      events: [{ id: uid('ev'), mistakeId: '', type: 'captured', at: nowIso, title: '收题', detail: `随机抽自真实数学题库：${bq.topic}` }],
      attempts: [],
      status: 'needs_confirmation',
      streak: 0,
      dueDate: null,
      lastStreakDay: null,
      confirmedDay: null,
      lapses: 0,
      skipCount: 0,
      lastReviewedAt: null,
      algorithmVersion: 'recur-v1',
      ...sqInitialFields(),
    };
    m.events[0].mistakeId = m.id;
    setState((s) => ({ mistakes: [...s.mistakes, m] }));
    const draft = draftFromQuestion(q, 'none', 'bank');
    setState({ draft, draftMistakeId: m.id, route: 'review-confirm' });
  }, delay);
}

/** 收题：手动输入 → 直接进入识别确认（可编辑） */
export function captureManual(payload: { stem: string; options: [string, string, string, string]; answerKey: OptionKey; subject?: SubjectKey }): { ok: boolean; error?: string } {
  const stem = payload.stem.trim();
  if (!stem) return { ok: false, error: 'E_STEM_EMPTY：题干不能为空。写一句题目再继续。' };
  if (payload.options.some((o) => !o.trim())) return { ok: false, error: 'E_NO_OPTION：四个选项都要填写。' };
  const subject = payload.subject ?? state.currentSubject;
  const id = uid('q-manual').toUpperCase();
  const kp = matchQuestionKp(subject, { stem, options: payload.options });
  const q: Question = {
    id,
    titleText: stem.replace(/\\[()[\]]|\$/g, ' ').replace(/\s+/g, ' ').slice(0, 40),
    stemMd: stem,
    options: payload.options.map((t, i) => ({ key: (['A', 'B', 'C', 'D'] as OptionKey[])[i], textMd: t.trim() })),
    answerKey: payload.answerKey,
    answerMd: payload.answerKey,
    explanationMd: ['（手动录入题：未自动生成解析，可在确认后继续确认卡点。）'],
    pitfall: '',
    hints: ['先回忆相关公式。', '把已知条件逐一代入。', '检查最后一步计算与符号。'],
    difficulty: '标准',
    changeAxis: '原题',
    kpId: kp?.kpId ?? `${subject}.unknown`,
    topic: kp?.topic,
    module: kp?.module,
    origin: 'user_original',
    validated: false,
    demo: true,
    subject,
  };
  upsertCapturedQuestion(q);
  const draft = draftFromQuestion(q, 'none', 'manual');
  setState({ draft: { ...draft, subject }, draftMistakeId: null, lastDraftMistakeId: null, route: 'review-confirm', captureOpen: false, captureNotice: null });
  return { ok: true };
}

/** 收题：AI 识别 / 剪贴板解析后入草稿；低置信度落 E02，高置信度直接进确认页 */
export function captureParsed(payload: {
  stem: string;
  options: string[];
  subject?: SubjectKey;
  knowledge?: string;
  source: 'ocr' | 'clipboard';
  aiLabel: string;
  confidence: 'high' | 'low';
}): { ok: boolean; error?: string } {
  const stem = payload.stem.trim();
  if (!stem) return { ok: false, error: 'E_STEM_EMPTY：题干识别为空，先手动补一句题目文字。' };
  const cleaned = payload.options.map((o) => o.trim()).filter(Boolean).slice(0, 4);
  const subject = payload.subject ?? state.currentSubject;
  const id = uid('q-parse').toUpperCase();
  const keys = ['A', 'B', 'C', 'D'] as OptionKey[];
  const kp = matchQuestionKp(subject, { knowledge: payload.knowledge, stem, options: cleaned });
  const q: Question = {
    id,
    titleText: stem.replace(/\\[()[\]]|\$/g, ' ').replace(/\s+/g, ' ').slice(0, 40),
    stemMd: stem,
    options: cleaned.map((t, i) => ({ key: keys[i], textMd: t })),
    answerKey: 'A',
    answerMd: cleaned.length ? 'A' : '',
    explanationMd: ['（识别题：未自动生成解析，可在确认后继续确认卡点。）'],
    pitfall: '',
    hints: ['先回忆相关公式。', '把已知条件逐一代入。', '检查最后一步计算与符号。'],
    difficulty: '标准',
    changeAxis: '原题',
    kpId: kp?.kpId ?? `${subject}.unknown`,
    topic: kp?.topic,
    module: kp?.module,
    origin: 'user_original',
    validated: false,
    demo: true,
    subject,
  };
  upsertCapturedQuestion(q);
  const draft = draftFromQuestion(q, 'none', payload.source);
  setState({
    draft: { ...draft, subject, knowledge: payload.knowledge, aiLabel: payload.aiLabel },
    draftMistakeId: null,
    lastDraftMistakeId: null,
    route: payload.confidence === 'high' ? 'review-confirm' : 'e02',
    captureOpen: false,
    captureNotice: null,
  });
  return { ok: true };
}

export function updateDraft(patch: Partial<DraftState>): void {
  if (!state.draft) return;
  setState({ draft: { ...state.draft, ...patch } });
}

export function retakeCapture(): void {
  setState({ captureOpen: true, draft: null, draftMistakeId: null, route: state.route === 'empty' ? 'empty' : 'today', captureNotice: null });
}

/** 由真题生成的模拟诊断候选（仍标注“AI 模拟 · 非真实模型”） */
function diagnosisFor(q: Question): { kpId: string; barrier: string; alt: string[] } {
  const topic = q.topic?.trim() || '未标注知识点';
  return {
    kpId: q.kpId,
    barrier: `在「${topic}」上卡住：题干条件没有顺利翻译成标准形式，下一步选错了公式或方向`,
    alt: [`「${topic}」的定义或公式记混了`, '计算过程中代入或符号出错', '审题时漏掉了题干给出的条件'],
  };
}

/** 识别确认 → “题目没问题” → 进入确认卡点 */
export function confirmDraftQuestion(): { ok: boolean; error?: string } {
  const d = state.draft;
  if (!d) return { ok: false, error: 'E_STEM_EMPTY' };
  if (!d.stemMd.trim()) return { ok: false, error: 'E_STEM_EMPTY：题干不能为空。补上题目文字后再确认。' };
  if (d.options.length > 0 && d.options.some((o) => !o.textMd.trim())) return { ok: false, error: 'E_NO_OPTION：选项文字不完整，先补全选项。' };
  const subject = d.subject ?? (state.questions[d.questionId]?.subject as SubjectKey | undefined) ?? state.currentSubject;
  const nowIso = new Date().toISOString();
  let mistakeId = state.draftMistakeId;
  if (!mistakeId) {
    const id = uid('M');
    const m: Mistake = {
      id,
      questionId: d.questionId,
      subject,
      cause: null,
      barrierText: '',
      primaryKpId: state.questions[d.questionId]?.kpId ?? `${subject}.unknown`,
      myAnswerKey: d.myAnswerKey === 'none' ? null : d.myAnswerKey,
      questionConfirmed: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: 2,
      lastResult: null,
      events: [
        { id: uid('ev'), mistakeId: id, type: 'captured', at: nowIso, title: '收题', detail: '手动输入（本地草稿）' },
        { id: uid('ev'), mistakeId: id, type: 'question_confirmed', at: nowIso, title: '题目确认', detail: '用户确认题干与选项无误' },
      ],
      attempts: [],
      status: 'needs_confirmation',
      streak: 0,
      dueDate: null,
      lastStreakDay: null,
      confirmedDay: null,
      lapses: 0,
      skipCount: 0,
      lastReviewedAt: null,
      algorithmVersion: 'recur-v1',
      ...sqInitialFields(),
    };
    mistakeId = id;
    setState((s) => ({ mistakes: [...s.mistakes, m], draftMistakeId: id }));
    const mid = mistakeId;
    setState((s) => ({ mistakes: s.mistakes.map((x) => (x.id === mid ? { ...x, questionConfirmed: true } : x)) }));
  } else {
    const mid = mistakeId;
    setState((s) => ({
      mistakes: s.mistakes.map((m) =>
        m.id === mid
          ? {
              ...m,
              questionConfirmed: true,
              myAnswerKey: d.myAnswerKey === 'none' ? null : d.myAnswerKey,
              updatedAt: nowIso,
              revision: m.revision + 1,
              events: m.events.some((e) => e.type === 'question_confirmed')
                ? m.events
                : [...m.events, { id: uid('ev'), mistakeId: mid, type: 'question_confirmed' as const, at: nowIso, title: '题目确认', detail: '题干、选项、答案已核对' }],
            }
          : m,
      ),
    }));
  }
  const mid2 = mistakeId;
  const base = state.questions[d.questionId];
  const qPatch: Question = {
    ...(base as Question),
    stemMd: d.stemMd.trim(),
    titleText: plain(d.stemMd).slice(0, 60),
    options: d.options.map((o) => ({ ...o, textMd: o.textMd.trim() })),
    answerKey: (d.answerKey || 'A') as OptionKey,
    answerMd: d.answerKey ? `${d.answerKey}` : (base?.answerMd ?? ''),
    subject,
  };
  // 知识点映射：还没归到题库知识点（或旧数据 kp 仍是 unknown）时，用 AI 给的 knowledge + 题干/选项关键词再试一次
  if (!qPatch.topic || qPatch.kpId.endsWith('.unknown')) {
    const km = matchQuestionKp(subject, { knowledge: d.knowledge, stem: qPatch.stemMd, options: qPatch.options.map((o) => o.textMd) });
    if (km) {
      qPatch.kpId = km.kpId;
      qPatch.topic = km.topic;
      qPatch.module = km.module;
    }
  }
  upsertCapturedQuestion(qPatch);
  // 错题主知识点跟着题目走（只回填仍是 unknown / 空的情况，不覆盖用户手动选过的）
  setState((s) => ({
    mistakes: s.mistakes.map((x) =>
      x.id === mid2 && (!x.primaryKpId || x.primaryKpId.endsWith('.unknown')) ? { ...x, primaryKpId: qPatch.kpId } : x,
    ),
  }));
  const cause: Cause | null = getMistake(mid2)?.cause ?? null;
  const diag = diagnosisFor(qPatch);
  setState({
    diagnosis: {
      mistakeId: mid2,
      kpId: diag.kpId,
      barrier: getMistake(mid2)?.barrierText ?? '',
      cause,
      aiState: 'idle',
      editMode: false,
      alt: diag.alt,
      advice: '',
      aiLabel: getAiStatusLabel(),
    },
    route: 'diagnose',
  });
  return { ok: true };
}

/** 保存草稿，稍后再说（不丢题） */
export function saveDraftLater(): void {
  const d = state.draft;
  if (!d) {
    setState({ route: 'today' });
    return;
  }
  const nowIso = new Date().toISOString();
  const draftSubject = d.subject ?? (state.questions[d.questionId]?.subject as SubjectKey | undefined) ?? state.currentSubject;
  const kmDraft = matchQuestionKp(draftSubject, { knowledge: d.knowledge, stem: d.stemMd, options: d.options.map((o) => o.textMd) });
  const draftKpId = kmDraft?.kpId ?? state.questions[d.questionId]?.kpId ?? `${draftSubject}.unknown`;
  let mid = state.draftMistakeId;
  if (!mid) {
    const id = uid('M');
    const m: Mistake = {
      id,
      questionId: d.questionId,
      subject: draftSubject,
      cause: null,
      barrierText: '',
      primaryKpId: draftKpId,
      myAnswerKey: d.myAnswerKey === 'none' ? null : d.myAnswerKey,
      questionConfirmed: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      revision: 1,
      lastResult: null,
      events: [
        {
          id: uid('ev'),
          mistakeId: id,
          type: 'captured',
          at: nowIso,
          title: '收题',
          detail: d.source === 'manual' ? '手动输入草稿' : '真题收题草稿',
        },
      ],
      attempts: [],
      status: 'needs_confirmation',
      streak: 0,
      dueDate: null,
      lastStreakDay: null,
      confirmedDay: null,
      lapses: 0,
      skipCount: 0,
      lastReviewedAt: null,
      algorithmVersion: 'recur-v1',
      ...sqInitialFields(),
    };
    mid = id;
    setState((s) => ({ mistakes: [...s.mistakes, m] }));
  }
  const base = state.questions[d.questionId];
  if (base) {
    upsertCapturedQuestion({
      ...base,
      stemMd: d.stemMd,
      titleText: plain(d.stemMd).slice(0, 60) || base.titleText,
      options: d.options.map((o) => ({ ...o, textMd: o.textMd.trim() })),
      answerKey: (d.answerKey || 'A') as OptionKey,
      answerMd: d.answerKey ? `${d.answerKey}` : base.answerMd,
      subject: draftSubject,
      ...(kmDraft ? { kpId: kmDraft.kpId, topic: kmDraft.topic, module: kmDraft.module } : {}),
    });
  }
  toast('已保存草稿，稍后可在“继续上次 / 还需要确认”里接着做');
  setState({ draft: null, draftMistakeId: null, lastDraftMistakeId: mid, route: state.route === 'empty' ? 'empty' : 'today' });
}

/* ------------------------------------------------------------------ *
 * 确认卡点（P04）
 * ------------------------------------------------------------------ */

/** 本地兜底诊断候选（无 key / AI 失败 / 异常开关时使用） */
function localDiagnosis(q: Question | undefined): { kpId: string; barrier: string; alt: string[] } | null {
  return q ? diagnosisFor(q) : null;
}

/** 走 AI 诊断；失败 / 无 key / 异常开关 → 本地规则兜底，来源如实标注 */
async function runDiagnosis(cause: Cause): Promise<void> {
  const dg = state.diagnosis;
  if (!dg) return;
  const q = dg.mistakeId ? state.questions[getMistake(dg.mistakeId)?.questionId ?? ''] : undefined;
  const subject = (q?.subject as SubjectKey | undefined) ?? state.currentSubject;
  const fallback = localDiagnosis(q);
  let kpId = fallback?.kpId ?? dg.kpId;
  let barrier = dg.barrier.trim() || fallback?.barrier || '';
  let alt = fallback?.alt ?? [];
  let advice = '';
  let aiLabel = '本地规则';
  let ok = false;

  const startedAt = Date.now();
  const res: AiResult<{ gap: string; points: string[]; advice: string }> = await aiDiagnose({
    question: q?.stemMd ?? '',
    subject: SUBJECT_SHORT[subject],
    userNote: dg.barrier.trim() || undefined,
  });
  // 陈旧防护：期间错题或错因已被改动则不回写
  if (state.diagnosis?.mistakeId !== dg.mistakeId || state.diagnosis.cause !== cause) return;
  if (res.ok && res.data) {
    ok = true;
    if (res.data.gap.trim()) barrier = res.data.gap.trim();
    alt = res.data.points.length > 0 ? res.data.points : alt;
    advice = res.data.advice ?? '';
    aiLabel = res.mode === 'deepseek' ? 'DeepSeek 已连' : '本地规则';
  } else {
    aiLabel = res.mode === 'deepseek' ? 'DeepSeek 已连' : '本地规则';
  }
  logAi('AI 卡点诊断', Date.now() - startedAt, ok ? 'ok' : 'fallback');
  setState({
    diagnosis: { ...state.diagnosis!, kpId, barrier, cause, alt, advice, aiLabel, aiState: ok ? 'ready' : 'ready' },
  });
}

export function selectCause(cause: Cause): void {
  const dg = state.diagnosis;
  if (!dg) return;
  if (dg.editMode) {
    setState({ diagnosis: { ...dg, cause, aiState: 'ready' } });
    return;
  }
  if (state.anomalies.aiUnavailable) {
    setState({ diagnosis: { ...dg, cause, aiState: 'unavailable' } });
    return;
  }
  setState({ diagnosis: { ...dg, cause, aiState: 'loading' } });
  void runDiagnosis(cause);
}

export function retryDiagnosisAi(): void {
  const dg = state.diagnosis;
  if (!dg) return;
  if (state.anomalies.aiUnavailable) {
    toast('AI 未连接（或请求失败）。可以自己写卡点。');
    setState({ diagnosis: { ...dg, aiState: 'unavailable' } });
    return;
  }
  setState({ diagnosis: { ...dg, aiState: 'loading' } });
  void runDiagnosis(dg.cause ?? 'not_mastered');
}

export function updateDiagnosis(patch: Partial<NonNullable<AppState['diagnosis']>>): void {
  if (!state.diagnosis) return;
  setState({ diagnosis: { ...state.diagnosis, ...patch } });
}

/** 为一道真题安排同类题：只在**同学科**题库内按知识点 / 关键词匹配，不再回数学库 */
function registerVariants(seedBq: BankQuestion, mistakeId: string): string[] {
  const bank = loadedSubject(seedBq.subject) ?? [];
  const variants = pickVariants(bank, seedBq, 3);
  const axes: Question['changeAxis'][] = ['近迁移', '表征迁移', '变式迁移'];
  const ids: string[] = [];
  variants.forEach((v, i) => {
    const q = toAppQuestion(v, { origin: 'ai_variant', changeAxis: axes[i % axes.length] });
    upsertCapturedQuestion(q);
    ids.push(q.id);
  });
  setState((s) => ({
    mistakes: s.mistakes.map((x) => (x.id === mistakeId ? { ...x, variantIds: ids } : x)),
  }));
  return ids;
}

/**
 * 收题录入的题（不在题库里、没有 bankUid）的同类题：按同知识点 → 同模块 → 同学科，
 * 从真实题库里兜底挑 1–2 道可客观判分的题，并记下匹配依据（界面标「同知识点 / 同模块兜底 / 同科兜底」）。
 */
function registerFallbackVariants(q: Question, mistakeId: string, kpId: string): string[] {
  const subject = (q.subject as SubjectKey | undefined) ?? state.currentSubject;
  const bank = loadedSubject(subject) ?? [];
  if (bank.length === 0) return [];
  const km = matchQuestionKp(subject, { stem: q.stemMd, options: q.options.map((o) => o.textMd) });
  const topic = q.topic ?? km?.topic;
  const module = q.module ?? km?.module ?? kpNameOf(kpId) ?? undefined;
  const picked = pickFallbackVariants(bank, { topic, module, stem: q.stemMd }, 2);
  const axes: Question['changeAxis'][] = ['近迁移', '变式迁移'];
  const ids: string[] = [];
  picked.list.forEach(({ q: v, basis }, i) => {
    const aq = toAppQuestion(v, { origin: 'ai_variant', changeAxis: axes[i % axes.length] });
    upsertCapturedQuestion({ ...aq, matchBasis: basis });
    ids.push(aq.id);
  });
  // 挂到错题上（VariantsPage 读 m.variantIds 渲染）
  if (ids.length) {
    setState((s) => ({
      mistakes: s.mistakes.map((x) => (x.id === mistakeId ? { ...x, variantIds: ids } : x)),
    }));
  }
  return ids;
}

/** 调 aiSimilar 提炼关键词 / 知识点（失败用本地关键词兜底）；选题仍限定同学科题库 */
async function aiSimilarEnrich(seedBq: BankQuestion, mistakeId: string): Promise<void> {
  if (!seedBq) return;
  const startedAt = Date.now();
  const res = await aiSimilar({ question: seedBq.stem, subject: SUBJECT_SHORT[seedBq.subject], knowledge: seedBq.topic });
  const keywords = res.ok && res.data ? res.data.keywords : [];
  void keywords;
  logAi('AI 同类题关键词提炼', Date.now() - startedAt, res.ok ? 'ok' : 'fallback');
  void mistakeId;
}

/** 确认卡点：待确认草稿 → active；或编辑已有错题（只改文案/错因/知识点） */
export function confirmBarrier(): { ok: boolean; error?: string } {
  const dg = state.diagnosis;
  if (!dg || !dg.mistakeId) return { ok: false, error: 'E_BARRIER_EMPTY' };
  const barrier = dg.barrier.trim();
  if (!barrier) return { ok: false, error: 'E_BARRIER_EMPTY：卡点还不能为空。写一句当时卡住的地方，或点一条建议。' };
  if (!dg.cause) return { ok: false, error: 'E_BARRIER_EMPTY：先选一个最像的错因。' };
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const m = getMistake(dg.mistakeId);
  if (!m) return { ok: false, error: 'E_BARRIER_EMPTY' };
  const qCur = state.questions[m.questionId];
  // 知识点兜底：dg.kpId 还是 unknown 时，按题干/选项关键词 + AI 给的 knowledge 映射到题库现有 kp
  let kpId = dg.kpId;
  if (!kpId || kpId.endsWith('.unknown')) {
    const km = qCur
      ? matchQuestionKp((qCur.subject as SubjectKey | undefined) ?? (m.subject as SubjectKey | undefined) ?? state.currentSubject, { knowledge: state.draft?.knowledge, stem: qCur.stemMd, options: qCur.options.map((o) => o.textMd) })
      : null;
    if (km) {
      kpId = km.kpId;
      upsertCapturedQuestion({ ...qCur!, kpId: km.kpId, topic: km.topic, module: km.module });
    } else {
      toast('没认出这道题的知识点，可在「主知识点」里手动选一个');
      kpId = '';
    }
  }

  if (dg.editMode) {
    schedule(m, { type: 'edit_barrier' }, nowMs);
    const ev: MistakeEvent = {
      id: uid('ev'),
      mistakeId: m.id,
      type: 'barrier_edited',
      at: nowIso,
      title: '编辑卡点',
      detail: `${kpDisplayName(state.questions[m.questionId])} · ${barrier}（只改文案/错因/知识点，进度不变）`,
    };
    setState((s) => ({
      mistakes: s.mistakes.map((x) =>
        x.id === m.id
          ? { ...x, cause: dg.cause, barrierText: barrier, primaryKpId: kpId, updatedAt: nowIso, revision: x.revision + 1, events: [...x.events, ev] }
          : x,
      ),
      diagnosis: null,
      route: 'mistake-detail',
      selectedMistakeId: m.id,
    }));
  logAi('本地诊断候选（编辑卡点）', 300, 'ok');
  toast('卡点已更新；复习进度和下次复习日没有变化');
  return { ok: true };
  }

  if (m.status !== 'needs_confirmation') {
    setState({ route: 'variants' });
    return { ok: true };
  }

  const res = schedule(m, { type: 'confirm' }, nowMs);
  const ev: MistakeEvent = {
    id: uid('ev'),
    mistakeId: m.id,
    type: 'barrier_confirmed',
    at: nowIso,
    title: '确认卡点',
    detail: `${kpDisplayName(state.questions[m.questionId])} · ${barrier}`,
  };
  setState((s) => ({
    mistakes: s.mistakes.map((x) =>
      x.id === m.id
        ? {
            ...x,
            ...res.card,
            cause: dg.cause,
            barrierText: barrier,
            primaryKpId: kpId,
            questionConfirmed: true,
            updatedAt: nowIso,
            revision: x.revision + 1,
            events: [...x.events, ev],
          }
        : x,
    ),
    diagnosis: { ...dg, kpId, barrier },
    selectedMistakeId: m.id,
  }));

  // 同类题：题库原题 → 按题库知识点/模块匹配；收题录入的题（无 bankUid）→ 按同知识点/同模块/同学科从真题库兜底 1–2 道
  const qNow = state.questions[m.questionId];
  const seedBq = findQuestion(qNow?.bankUid ?? m.questionId);
  let variantIds = m.variantIds ?? [];
  if (variantIds.length === 0) {
    if (seedBq) variantIds = registerVariants(seedBq, m.id);
    else if (qNow) variantIds = registerFallbackVariants(qNow, m.id, kpId);
  }
  if (seedBq) void aiSimilarEnrich(seedBq, m.id);

  logAi('真实题库检索同类题', 900, 'ok');
  if (state.anomalies.validationFailed) {
    setState({ e01: { reason: 'validation', retried: false, failed: true, message: '' }, route: 'e01' });
  } else if (state.anomalies.noVariants || variantIds.length === 0) {
    setState({ e01: { reason: 'no_variants', retried: false, failed: true, message: '' }, route: 'e01' });
  } else {
    setState({ route: 'variants' });
  }
  return { ok: true };
}

export function leaveDiagnose(): void {
  setState({ diagnosis: null, route: 'today' });
}

/** 今日“继续上次 / 继续确认”：进入该待确认错题的卡点确认 */
export function continueConfirm(id: string): void {
  const m = getMistake(id);
  if (!m) return;
  if (m.status !== 'needs_confirmation') {
    setState({ selectedMistakeId: id, route: 'mistake-detail' });
    return;
  }
  if (!m.questionConfirmed) {
    const q = state.questions[m.questionId];
    if (q) {
      const isManual = m.questionId.startsWith('Q-MANUAL') || q.kpId.endsWith('.unknown');
      const draft: DraftState = {
        questionId: q.id,
        stemMd: q.stemMd,
        options: q.options.map((o) => ({ ...o })),
        answerKey: q.answerKey,
        myAnswerKey: m.myAnswerKey ?? 'none',
        source: isManual ? 'manual' : 'bank',
        subject: (q.subject as SubjectKey | undefined) ?? state.currentSubject,
      };
      setState({ draft, draftMistakeId: m.id, route: 'review-confirm', captureOpen: false, captureNotice: null });
      return;
    }
  }
  const q = state.questions[m.questionId];
  const diag = q ? diagnosisFor(q) : null;
  setState({
    diagnosis: {
      mistakeId: id,
      kpId: diag?.kpId ?? m.primaryKpId,
      barrier: m.barrierText,
      cause: m.cause,
      aiState: 'idle',
      editMode: false,
      alt: diag?.alt ?? [],
      advice: '',
      aiLabel: getAiStatusLabel(),
    },
    route: 'diagnose',
  });
}

/** 重新分析（模拟）：换一条候选措辞，仍为“AI 建议 · 待确认” */
export function reanalyzeDiagnosis(): void {
  const dg = state.diagnosis;
  if (!dg) return;
  if (state.anomalies.aiUnavailable) {
    toast('AI 未连接（或请求失败）。可以自己写卡点。');
    setState({ diagnosis: { ...dg, aiState: 'unavailable' } });
    return;
  }
  setState({ diagnosis: { ...dg, aiState: 'loading' } });
  setTimeout(() => {
    const cur = state.diagnosis;
    if (!cur) return;
    const m = getMistake(cur.mistakeId);
    const q = m ? state.questions[m.questionId] : undefined;
    const diag = q ? diagnosisFor(q) : null;
    const pool = diag ? [diag.barrier, ...diag.alt] : [cur.barrier];
    const idx = pool.indexOf(cur.barrier);
    const next = pool[(idx + 1) % pool.length];
    logAi('本地诊断候选（重新分析）', 820, 'ok');
    setState({ diagnosis: { ...cur, barrier: next, kpId: diag?.kpId ?? cur.kpId, aiState: 'ready' } });
  }, 820);
}

/** E02 “手动修正”：带着真题草稿进入识别确认 */
export function retryFromE02(): void {
  const draft = state.draft;
  if (draft) {
    setState({ route: 'review-confirm', captureOpen: false, captureNotice: null });
    return;
  }
  captureDemo();
}

/* ------------------------------------------------------------------ *
 * 同类题推荐（P05）与练习会话（P06/P07）
 * ------------------------------------------------------------------ */

function sessionItem(mistakeId: string | null, questionId: string): SessionItem {
  return { mistakeId, questionId, selected: null, usedHint: false, hintsUsed: [], submitted: false, rating: null, finalized: false, result: null, note: '', draftText: '', answerText: '', judged: null, judgePending: false, shownAt: Date.now() };
}

/** 当前用于同类题链路的错题（诊断错题优先，其次选中错题） */
function currentChainMistake(): Mistake | null {
 const dg = state.diagnosis?.mistakeId;
  return getMistake(dg ?? null) ?? getMistake(state.selectedMistakeId ?? null) ?? state.mistakes[state.mistakes.length - 1] ?? null;
}

export function startVariantSession(batch: 1 | 2 = 1): void {
  const m = currentChainMistake();
  if (!m) {
    toast('还没有已确认卡点的错题');
    return;
  }
  const ids = batch === 1 ? (m.variantIds ?? []) : (m.variantIds ?? []).slice(0, 1);
  const usable = ids.filter((id) => state.questions[id]);
  if (usable.length === 0) {
    toast('这道题还没有安排同类题');
    setState({ route: 'variants' });
    return;
  }
  const s: PracticeSession = {
    id: uid('sess'),
    kind: batch === 1 ? 'variant' : 'extra',
    context: batch === 1 ? 'variant' : 'extra',
    mistakeId: m.id,
    title: batch === 1 ? '同类题练习' : '额外练习',
    subtitle: batch === 1 ? '基于真题知识点的同类题 · 近迁移 / 表征迁移 / 变式迁移' : '批次 2 · 今日进度已计入，本次只作额外练习',
    items: usable.map((qid) => sessionItem(m.id, qid)),
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  setState({ session: s, route: 'practice' });
}

export function startExtraForMistake(mistakeId: string): void {
  const m = getMistake(mistakeId);
  if (!m) return;
  const s: PracticeSession = {
    id: uid('sess'),
    kind: 'extra',
    context: 'extra',
    mistakeId: m.id,
    title: '额外练习',
    subtitle: '提前重做只记作答，不推进掌握进度',
    items: [sessionItem(m.id, m.questionId)],
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  setState({ session: s, route: 'practice' });
}

/** 题库页直接开一道真题的单题练习（额外上下文，不挂错题） */
export function startBankExtraSession(bankUid: string): { ok: boolean; error?: string } {
  const bq = findQuestion(bankUid);
  if (!bq) return { ok: false, error: 'E_NOT_FOUND：题目不存在。' };
  const q = toAppQuestion(bq, { origin: 'user_original' });
  upsertCapturedQuestion(q);
  const s: PracticeSession = {
    id: uid('sess'),
    kind: 'extra',
    context: 'extra',
    mistakeId: null,
    title: '真题练习',
    subtitle: '题库直接练习 · 只记作答，不推进掌握进度',
    items: [sessionItem(null, q.id)],
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  setState({ session: s, route: 'practice' });
  return { ok: true };
}

export function startCaptureRecheck(mistakeId?: string): void {
  const m = mistakeId ? getMistake(mistakeId) : currentChainMistake();
  if (!m) return;
  const s: PracticeSession = {
    id: uid('sess'),
    kind: 'capture',
    context: 'capture_recheck',
    mistakeId: m.id,
    title: '先重做原题',
    subtitle: '重做原题只记作答，不推进掌握进度',
    items: [sessionItem(m.id, m.questionId)],
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  setState({ session: s, route: 'practice' });
}

export function startDueSession(ids: string[]): void {
  const items = ids.map((id) => {
    const m = getMistake(id);
    return sessionItem(m ? m.id : null, m ? m.questionId : '');
  }).filter((it) => it.questionId);
  if (items.length === 0) {
    toast('今天没有到期复习');
    return;
  }
  const s: PracticeSession = {
    id: uid('sess'),
    kind: 'due',
    context: 'due_review',
    mistakeId: items[0].mistakeId,
    title: '到期复习',
    subtitle: `今日到期 ${items.length} 道 · 只给题面，不露历史答案`,
    items,
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  setState({ session: s, route: 'practice' });
}

/* ------------------------------------------------------------------ *
 * 一键练习（自动组卷）
 * ------------------------------------------------------------------ */

/**
 * 一键练习每组题数。档位由当前可选题量动态给出（见 quickSizeOptions），
 * 存的是具体题数；类型放宽为 number，避免小题库下 3/5/10 越界。
 * 档位推导纯函数在 ./quick-size（可 node 直测）；这里只做模块态 + 轻量持久化。
 */
export type QuickSize = number;

/** 题数偏好单独落盘（不并进 recur-store-v2 主表，便于 verify 脚本备份/回写）。 */
const QUICK_SIZE_STORAGE_KEY = 'recur-quick-size-v1';
const QUICK_SIZE_DEFAULT = 5;

function readStoredQuickSize(): number {
  try {
    const raw = localStorage.getItem(QUICK_SIZE_STORAGE_KEY);
    if (raw == null) return QUICK_SIZE_DEFAULT;
    const n = Number(raw);
    return Number.isFinite(n) ? clampQuickSize(n) : QUICK_SIZE_DEFAULT;
  } catch {
    return QUICK_SIZE_DEFAULT;
  }
}

let quickSize: QuickSize = readStoredQuickSize();
export function getQuickSize(): QuickSize {
  return quickSize;
}
export function setQuickSize(n: QuickSize): void {
  quickSize = clampQuickSize(n);
  try {
    localStorage.setItem(QUICK_SIZE_STORAGE_KEY, String(quickSize));
  } catch {
    /* 存储不可用：降级为内存态 */
  }
}

/** 基准档位 / 选项结构 / 容量推导 / 落档规则（纯函数，见 ./quick-size）。 */
export { QUICK_SIZE_CANDIDATES, quickSizeOptions, resolveQuickSize, defaultQuickSize, type QuickSizeOption };

/**
 * 当前可练题量（容量）：今日到期错题 + 待确认 / 观察中错题 + 当前学科可练真题。
 * 其他学科可练数保守不计；题库未载入时按已加载部分估算。
 */
export function quickPracticeCapacity(subjectKey?: SubjectKey): number {
  const subj = subjectKey ?? state.currentSubject;
  const L = learningDay(Date.now());
  const mine = mistakesFor(subj, state).filter((m) => m.status !== 'eliminated' && state.questions[m.questionId]);
  const dueN = mine.filter((m) => m.status === 'active' && m.dueDate !== null && m.dueDate <= L).length;
  const pendN = mine.filter((m) => m.status === 'needs_confirmation' || (m.status === 'active' && (m.dueDate === null || m.dueDate > L))).length;
  const bank = loadedSubject(subj) ?? [];
  const bankN = bank.filter((bq) => isPracticeable(bq)).length;
  return dueN + pendN + bankN;
}

/**
 * 按容量生成档位与落档规则已下沉到 ./quick-size（quickSizeOptions / resolveQuickSize），
 * 这里通过上方 re-export 保持既有导出名不变，页面 import 无需改动。
 */

/**
 * 一键练习：一次点击自动组卷并开练。
 * 选题优先级：今日到期错题 → 待确认 / 观察中错题 → 当前学科薄弱知识点（错题考点）的未练真题 → 其余真题随机。
 * 到期错题独立做对会推进掌握进度（context=due_review）；其余只记作答（context=extra），不计进度。
 */
export async function startQuickPractice(count: QuickSize = quickSize, subjectKey?: SubjectKey): Promise<{ ok: boolean; error?: string }> {
  // 已有未完成练习（含题库单题/错题重做等）：直接续上，避免切页后回来把当前题与手写草稿覆盖成新组卷
  if (state.session && !state.session.finished) {
    if (state.route !== 'practice') setState({ route: 'practice' });
    return { ok: true };
  }
  const subj = subjectKey ?? state.currentSubject;
  const L = learningDay(Date.now());
  const want = count;
  const picked: { mistakeId: string | null; q: Question; context: AttemptContext }[] = [];
  const usedQ = new Set<string>();
  const mine = mistakesFor(subj, state).filter((m) => m.status !== 'eliminated' && state.questions[m.questionId]);

  const due = mine
    .filter((m) => m.status === 'active' && m.dueDate !== null && m.dueDate <= L)
    .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : a.dueDate! > b.dueDate! ? 1 : a.id.localeCompare(b.id)));
  for (const m of due) {
    if (picked.length >= want) break;
    const q = state.questions[m.questionId];
    if (!q || usedQ.has(q.id) || q.options.length < 2) continue;
    picked.push({ mistakeId: m.id, q, context: 'due_review' });
    usedQ.add(q.id);
  }

  // 待确认 / 观察中（active 但未到期）
  const pending = mine.filter((m) => m.status === 'needs_confirmation' || (m.status === 'active' && (m.dueDate === null || m.dueDate > L)));
  for (const m of pending) {
    if (picked.length >= want) break;
    const q = state.questions[m.questionId];
    if (!q || usedQ.has(q.id) || q.options.length < 2) continue;
    picked.push({ mistakeId: m.id, q, context: 'extra' });
    usedQ.add(q.id);
  }

  // 薄弱知识点：当前学科未消灭错题的考点
  const kps = new Set<string>();
  for (const m of mine) {
    const q = state.questions[m.questionId];
    if (q?.kpId) kps.add(q.kpId);
    if (m.primaryKpId) kps.add(m.primaryKpId);
  }

  let bank = loadedSubject(subj) ?? [];
  if (bank.length === 0) {
    try {
      bank = await loadSubject(subj);
    } catch {
      bank = [];
    }
  }
  // 1.2.0-9：材料题按整篇成套抽（pickWithPassageGroups：阅读/完形/七选五/文言文整篇一起，不拆散）；
  // 题数按「小题数」算，一篇整篇入选时宁可超出一点也要完整。
  const addFromBank = (list: BankQuestion[]) => {
    const need = want - picked.length;
    if (need <= 0) return;
    const pool = list.filter((bq) => isPracticeable(bq) && !usedQ.has(bq.uid));
    if (pool.length === 0) return;
    const byUid = new Map(pool.map((bq) => [bq.uid, bq] as const));
    for (const uid of pickWithPassageGroups(pool, need)) {
      if (usedQ.has(uid)) continue;
      const bq = byUid.get(uid);
      if (!bq) continue;
      const q = toAppQuestion(bq, { origin: 'user_original' });
      picked.push({ mistakeId: null, q, context: 'extra' });
      usedQ.add(q.id);
      if (picked.length >= want + 24) break;
    }
  };
  if (kps.size > 0) addFromBank(bank.filter((bq) => kps.has(bq.blockId) || kps.has(bq.topic)));
  addFromBank(bank);
  if (picked.length < want) {
    // 本学科不够 → 其他四科真题随机补齐
    for (const k of SUBJECT_ORDER) {
      if (picked.length >= want) break;
      if (k === subj) continue;
      let ob: BankQuestion[] = loadedSubject(k) ?? [];
      if (ob.length === 0) {
        try {
          ob = await loadSubject(k);
        } catch {
          ob = [];
        }
      }
      addFromBank(ob);
    }
  }
  if (picked.length === 0) {
    toast('题库还在载入，稍后再试一次');
    return { ok: false, error: 'E_BANK_EMPTY' };
  }

  const qs: Record<string, Question> = {};
  for (const p of picked) if (!state.questions[p.q.id]) qs[p.q.id] = p.q;
  const items: SessionItem[] = picked.map((p) => ({ ...sessionItem(p.mistakeId, p.q.id), context: p.context }));
  const dueN = picked.filter((p) => p.context === 'due_review').length;
  const s: PracticeSession = {
    id: uid('sess'),
    kind: 'quick',
    context: 'extra',
    mistakeId: items[0]?.mistakeId ?? null,
    title: '一键练习',
    subtitle: `自动组卷 ${items.length} 题 · ${SUBJECT_SHORT[subj]}${dueN ? ` · 含 ${dueN} 道今日到期` : ''} · 到期与薄弱考点优先`,
    items,
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  setState((prev) => ({ questions: { ...prev.questions, ...qs }, session: s, route: 'practice' }));
  return { ok: true };
}

/* ------------------------------ 自定义组卷（1.2.0-4 / 1.2.0-5） ------------------------------ */

/** 从题库多选 / 筛选结果带入组卷页的预选 uid（只读一次，不落盘） */
let builderSeed: string[] | null = null;

export function setBuilderSeed(uids: string[]): void {
  builderSeed = [...new Set(uids)];
  setState({ route: 'builder' });
}

export function peekBuilderSeed(): string[] {
  return builderSeed ?? [];
}

export function clearBuilderSeed(): void {
  builderSeed = null;
}

/**
 * 自定义组卷开练：按给定 uid 顺序（允许跨学科）组卷。
 * kind='custom'，全部 context='extra'（只记作答，不计掌握进度）。
 * 只会收「可客观判分」的题（有选项 + 标准字母答案），不能练的题跳过并在返回里说明。
 */
export async function startCustomSession(
  uids: string[],
  opts: { paperName?: string } = {},
): Promise<{ ok: boolean; error?: string; skipped?: number }> {
  const uniq = [...new Set(uids)];
  if (uniq.length === 0) return { ok: false, error: 'E_EMPTY' };
  const bySubject = new Map<SubjectKey, string[]>();
  for (const u of uniq) {
    const subj = subjectOf(u);
    if (!subj) continue;
    const arr = bySubject.get(subj) ?? [];
    arr.push(u);
    bySubject.set(subj, arr);
  }
  const map = new Map<string, BankQuestion>();
  /** 1.2.0-9 材料题整篇成套：选中某篇材料里任意一道小题 → 同一篇全部可练小题按题库原顺序补齐（不拆散） */
  const groupMembers = new Map<string, string[]>();
  for (const [subj, list] of bySubject) {
    let bank: BankQuestion[] = loadedSubject(subj) ?? [];
    if (bank.length === 0) {
      try {
        bank = await loadSubject(subj);
      } catch {
        bank = [];
      }
    }
    const want = new Set(list);
    for (const q of bank) if (want.has(q.uid)) map.set(q.uid, q);
    for (const q of bank) {
      if (!q.passageKey || !isStudyable(q)) continue;
      const arr = groupMembers.get(q.passageKey) ?? [];
      arr.push(q.uid);
      groupMembers.set(q.passageKey, arr);
    }
  }
  // 按原 uid 顺序展开：遇到材料题，把整篇成员紧接着插进来（去重、保序）
  const finalUids: string[] = [];
  const seen = new Set<string>();
  const push = (u: string) => {
    if (seen.has(u)) return;
    seen.add(u);
    finalUids.push(u);
  };
  for (const u of uniq) {
    const bq = map.get(u);
    if (bq && bq.passageKey && isStudyable(bq)) {
      const members = groupMembers.get(bq.passageKey);
      if (members && members.length > 1) {
        for (const m of members) if (map.has(m)) push(m);
        continue;
      }
    }
    push(u);
  }
  const picked: { q: Question }[] = [];
  for (const u of finalUids) {
    const bq = map.get(u);
    if (!bq || !isStudyable(bq)) continue;
    picked.push({ q: toAppQuestion(bq, { origin: 'user_original' }) });
  }
  if (picked.length === 0) {
    toast('这些题没有可判的参考答案（多选 / 无答案），暂不能组卷');
    return { ok: false, error: 'E_NO_PRACTICEABLE' };
  }
  const qs: Record<string, Question> = {};
  for (const p of picked) if (!state.questions[p.q.id]) qs[p.q.id] = p.q;
  const items: SessionItem[] = picked.map((p) => ({ ...sessionItem(null, p.q.id), context: 'extra' }));
  const subjCount = new Set(picked.map((p) => p.q.subject ?? '')).size;
  const paperName = (opts.paperName ?? '').trim();
  const s: PracticeSession = {
    id: uid('sess'),
    kind: 'custom',
    context: 'extra',
    mistakeId: null,
    title: '自定义组卷',
    subtitle: `${paperName ? `${paperName} · ` : ''}自选 ${items.length} 题${subjCount > 1 ? ' · 多学科' : ''} · 只记作答，不计进度`,
    paperName: paperName || undefined,
    items,
    index: 0,
    startedAt: Date.now(),
    finished: false,
    outcomes: [],
  };
  builderSeed = null;
  setState((prev) => ({ questions: { ...prev.questions, ...qs }, session: s, route: 'practice' }));
  return { ok: true, skipped: uniq.length - picked.length };
}

export function selectOption(key: OptionKey): void {
  const s = state.session;
  if (!s) return;
  const item = s.items[s.index];
  if (item.submitted) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, selected: key } : it));
  setState({ session: { ...s, items } });
}

export function useHint(level: 1 | 2 | 3): void {
  const s = state.session;
  if (!s) return;
  const item = s.items[s.index];
  if (item.submitted) return;
  if (item.hintsUsed.includes(level)) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, usedHint: true, hintsUsed: [...it.hintsUsed, level] } : it));
  setState({ session: { ...s, items } });
}

export function setItemDraft(text: string): void {
  const s = state.session;
  if (!s) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, draftText: text } : it));
  setState({ session: { ...s, items } });
}

/** 1.2.1 草稿区手写：只更新当前题草稿图，不影响正式作答与评分 */
export function setItemDraftInk(dataUrl: string): void {
  const s = state.session;
  if (!s) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, draftInkDataUrl: dataUrl } : it));
  setState({ session: { ...s, items } });
}

export function submitAnswer(): { ok: boolean; error?: string } {
  const s = state.session;
  if (!s) return { ok: false, error: 'E_NO_OPTION' };
  const item = s.items[s.index];
  if (item.submitted) return { ok: true };
  if (!item.selected) return { ok: false, error: 'E_NO_OPTION：请先选一个答案。' };
  const items = s.items.map((it, i) => (i === s.index ? { ...it, submitted: true } : it));
  setState({ session: { ...s, items } });
  return { ok: true };
}

/** 主观题：是否为无选项题（填空 / 解答 / 计算 / 作文等） */
export function isSubjectiveQuestion(q: Question | undefined): boolean {
  return q ? q.options.length === 0 : true;
}

export function setItemAnswer(text: string): void {
  const s = state.session;
  if (!s) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, answerText: text } : it));
  setState({ session: { ...s, items } });
}

/** 1.2.0-12 手写作答图（空串 = 清空） */
export function setItemInk(dataUrl: string): void {
  const s = state.session;
  if (!s) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, inkDataUrl: dataUrl || undefined } : it));
  setState({ session: { ...s, items } });
}

/** 1.2.0-12 主观题作答方式切换：手写板 / 键盘 */
export function setItemInkMode(mode: 'type' | 'pen'): void {
  const s = state.session;
  if (!s) return;
  const items = s.items.map((it, i) => (i === s.index ? { ...it, inkMode: mode } : it));
  setState({ session: { ...s, items } });
}

/** 主观题提交：有 key 先走 aiJudge（带手写图走多模态）；无 key / 判定失败 → 本地自评（judged 置空，页面出自评按钮） */
export async function submitSubjectiveAnswer(): Promise<{ ok: boolean; error?: string }> {
  const s = state.session;
  if (!s) return { ok: false, error: 'E_NO_SESSION' };
  const item = s.items[s.index];
  const q = state.questions[item.questionId];
  if (!q) return { ok: false, error: 'E_NO_QUESTION' };
  if (item.submitted) return { ok: true };
  const answer = item.answerText.trim();
  const ink = item.inkDataUrl && item.inkDataUrl.startsWith('data:image/') ? item.inkDataUrl : '';
  if (!answer && !ink) return { ok: false, error: 'E_ANSWER_EMPTY：先在作答区写下答案（手写板写几笔，或用键盘输入）。' };

  const patchItem = (p: Partial<SessionItem>) => {
    const cur = state.session;
    if (!cur) return;
    const items = cur.items.map((it, i) => (i === cur.index ? { ...it, ...p } : it));
    setState({ session: { ...cur, items } });
  };

  if (!hasApiKey()) {
    patchItem({ submitted: true, judged: null, judgePending: false });
    return { ok: true };
  }
  patchItem({ judgePending: true });
  const reference = [q.answerMd, ...q.explanationMd].filter(Boolean).join('；');
  const res: AiResult<{ correct: boolean; reason: string }> = await aiJudge({
    question: q.stemMd,
    answer: answer || (ink ? '（见手写图）' : ''),
    reference: reference || undefined,
    imageDataUrl: ink || undefined,
  });
  const cur = state.session;
  if (!cur || !cur.items[cur.index].judgePending) {
    // 会话已变（陈旧响应）：复位悬挂的判定中状态，避免按钮一直卡「判定中…」、自评入口不出现
    patchItem({ judgePending: false, judged: null });
    return { ok: false, error: 'E_STALE' };
  }
  if (res.ok && res.data) {
    patchItem({
      submitted: true,
      judged: { correct: res.data.correct, reason: res.data.reason || 'AI 判定', source: 'ai' },
      judgePending: false,
    });
    return { ok: true };
  }
  // AI 不可用 / 失败 → 本地自评
  patchItem({ submitted: true, judged: null, judgePending: false });
  return { ok: true };
}

/** 主观题本地自评：我算对了 / 没算对（如实标本地规则自评） */
export function rateSelf(correct: boolean): void {
  const s = state.session;
  if (!s) return;
  const items = s.items.map((it, i) =>
    i === s.index
      ? { ...it, judged: { correct, reason: correct ? '本地自评：我算对了' : '本地自评：没算对', source: 'self' as const } }
      : it,
  );
  setState({ session: { ...s, items } });
}

/** 自评 → 结算本次作答（写入错题状态、事件、时间线）；无错题的额外练习不推进排期 */
/** SQ v2：懒推导 relatedNodes（当前知识点 → 同模块最相近的关联知识点，如 链传动→齿轮传动→蜗杆传动） */
function relatedForQuestion(q: Question | undefined, m: Mistake): string[] {
  if (m.relatedNodes && m.relatedNodes.length > 0) return m.relatedNodes;
  if (!q) return [];
  const cur = (q.topic || q.module || '').trim();
  if (!cur) return [];
  let candidates: string[] = [];
  const subj = q.subject as SubjectKey | undefined;
  if (subj && SUBJECT_ORDER.includes(subj)) {
    candidates = bankBySubject(subj)
      .filter((b) => b.module === q.module && b.topic && b.topic !== cur)
      .map((b) => b.topic);
  }
  if (candidates.length === 0) {
    candidates = Object.values(state.questions)
      .filter((x) => x.subject === q.subject && x.module === q.module && x.topic && x.topic !== cur)
      .map((x) => x.topic as string);
  }
  return deriveRelatedNodes(cur, candidates, 4);
}

export function rateAndFinalize(rating: SelfRating): { ok: boolean; error?: string } {
  const s = state.session;
  if (!s) return { ok: false, error: 'E_NEED_RATING' };
  const item = s.items[s.index];
  if (!item.submitted) return { ok: false, error: 'E_NEED_RATING：先提交答案。' };
  if (item.finalized) return { ok: true };
  const q = state.questions[item.questionId];
  const m = item.mistakeId ? getMistake(item.mistakeId) : null;
  if (!q) return { ok: false, error: 'E_NEED_RATING' };
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  // 主观题结果取 AI 判定 / 本地自评；选择题仍按所选选项比对
  const correct = item.judged ? item.judged.correct : item.selected === q.answerKey;

  const ctxItem: AttemptContext = item.context ?? s.context;
  if (!m) {
    const result: AttemptResult = classifyAttempt(correct, item.usedHint, rating);
    const noMistakeNote =
      s.kind === 'quick'
        ? '一键练习真题 · 只记作答，不记入掌握进度'
        : s.kind === 'custom'
          ? '自定义组卷 · 只记作答，不记入掌握进度'
          : '题库直接练习，不记入掌握进度';
    const items = s.items.map((it, i) => (i === s.index ? { ...it, rating, finalized: true, result, note: noMistakeNote } : it));
    const outcome: SessionOutcome = {
      mistakeId: '',
      questionId: q.id,
      result,
      correct,
      usedHint: item.usedHint,
      rating,
      advanced: false,
      eliminated: false,
      note: noMistakeNote,
      beforeStatus: '—',
      afterStatus: '—',
      afterDate: null,
    };
    setState({ session: { ...s, items, outcomes: [...s.outcomes, outcome] } });
    return { ok: true };
  }

  const res = schedule(m, { type: 'attempt', correct, usedHint: item.usedHint, selfRating: rating, context: ctxItem }, nowMs);
  const result = classifyAttempt(correct, item.usedHint, rating);
  const before = { streak: m.streak, dueDate: m.dueDate, status: m.status };

  // ---- SQ v2：本次是有效复习（会推进排期）→ 按召回四档更新 存储强度 / 提取强度 / 掌握等级 / reviewHistory / 下次复习时间 ----
  let sq: SqReviewUpdate | null = null;
  if (res.changed) {
    const related = relatedForQuestion(q, m);
    const baseCard = related.length > 0 && m.relatedNodes.length === 0 ? { ...m, relatedNodes: related } : m;
    sq = applyReview(
      baseCard,
      {
        recallResult: recallFromAttempt(correct, item.usedHint, rating),
        reviewMode: reviewModeFor(s.kind, q.options.length),
        elapsedMs: typeof item.shownAt === 'number' ? Math.max(0, nowMs - item.shownAt) : undefined,
      },
      nowMs,
    );
  }
  // dueDate 与 nextReviewTime 同步：未消灭的卡按 SQ v2 动态间隔排期；已消灭保持 dueDate=null（不再强制安排）
  const finalDueDate: StudyDay | null = sq && res.card.status !== 'eliminated' ? sq.dueDate : res.card.dueDate;
  const sqNote = sq
    ? ` ｜ SQ v2：${sq.note}${sq.harderNext ? '（下次推荐：交错混练加难）' : sq.recommendedMode === 'feynman' ? '（下一步：费曼复述关卡）' : ''}`
    : '';
  const fullNote = `${res.note}${sqNote}`;

  const attempt: Attempt = {
    id: uid('at'),
    mistakeId: m.id,
    questionId: q.id,
    context: ctxItem,
    selectedKey: item.selected,
    correct,
    usedHint: item.usedHint,
    hintLevelsUsed: item.hintsUsed,
    selfRating: rating,
    independent: result === 'independent',
    result,
    at: nowIso,
    day: learningDay(nowMs),
    scheduleBefore: before,
    scheduleAfter: { streak: res.card.streak, dueDate: finalDueDate, status: res.card.status },
    note: fullNote,
  };
  const ev: MistakeEvent = {
    id: uid('ev'),
    mistakeId: m.id,
    type: 'attempt',
    at: nowIso,
    title: `${result === 'independent' ? '独立做对' : result === 'assisted' ? '辅助完成' : '答错了'} · ${s.title}`,
    detail: `${item.usedHint ? '用了提示' : '未用提示'} · 自评：${rating === 'sure' ? '真会了' : rating === 'unsure' ? '还犹豫' : '不会'}${
      sq ? ` · 召回：${RECALL_LABEL[sq.entry.recallResult]} · 存储 ${sq.storageBefore}→${sq.storageAfter} · 掌握：${MASTERY_LABEL[sq.masteryAfter]}` : ''
    }`,
  };
  const updated: Mistake = {
    ...m,
    ...res.card,
    ...(sq
      ? {
          storageStrength: sq.storageAfter,
          retrievalStrength: sq.retrievalAfter,
          masteryLevel: sq.masteryAfter,
          lastReviewTime: sq.card.lastReviewTime,
          nextReviewTime: sq.nextReviewTime,
          reviewHistory: sq.card.reviewHistory,
          relatedNodes: sq.card.relatedNodes,
          algorithmVersion: 'sq-v2' as const,
          dueDate: finalDueDate,
        }
      : {}),
    lastResult: result,
    updatedAt: nowIso,
    revision: m.revision + 1,
    attempts: [...m.attempts, attempt],
    events: [...m.events, ev],
  };
  const items = s.items.map((it, i) =>
    i === s.index ? { ...it, rating, finalized: true, result, note: fullNote } : it,
  );
  const outcome: SessionOutcome = {
    mistakeId: m.id,
    questionId: q.id,
    result,
    correct,
    usedHint: item.usedHint,
    rating,
    advanced: res.advanced,
    eliminated: res.eliminated,
    note: fullNote,
    beforeStatus: before.status,
    afterStatus: res.card.status,
    afterDate: finalDueDate,
    ...(sq
      ? {
          recallResult: sq.entry.recallResult,
          masteryLevel: sq.masteryAfter,
          nextReviewTime: sq.nextReviewTime,
          fluencyWarning: sq.fluencySuspect,
          feynmanDue: sq.needsFeynman,
          chainDue: sq.needsChain,
        }
      : {}),
  };
  setState((prev) => ({
    mistakes: prev.mistakes.map((x) => (x.id === m.id ? updated : x)),
    session: { ...s, items, outcomes: [...s.outcomes, outcome] },
  }));
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * SQ v2：费曼复述关卡 / 知识串联校验（最小闭环；语音打分接口预留见 domain/sq.ts FeynmanScorer）
 * ------------------------------------------------------------------ */

function applySqGateTask(
  mistakeId: string,
  kind: 'feynman' | 'chain',
  input: { recallResult: RecallResult; gapScore?: number },
): { ok: boolean; error?: string } {
  const m = getMistake(mistakeId);
  if (!m) return { ok: false, error: 'E_NOT_FOUND：找不到这道错题' };
  if (m.status === 'needs_confirmation') return { ok: false, error: 'E_STATE：先确认卡点后再做复测' };
  const q = state.questions[m.questionId];
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const related = relatedForQuestion(q, m);
  const baseCard = related.length > 0 && m.relatedNodes.length === 0 ? { ...m, relatedNodes: related } : m;
  const sq = applyReview(baseCard, { recallResult: input.recallResult, gapScore: input.gapScore, kind, reviewMode: kind === 'feynman' ? 'feynman' : 'interleaved' }, nowMs);
  const taskName = kind === 'feynman' ? '费曼复述' : '知识串联';
  const ev: MistakeEvent = {
    id: uid('ev'),
    mistakeId: m.id,
    type: 'sq_review',
    at: nowIso,
    title: `${taskName} · ${MASTERY_LABEL[sq.masteryBefore]} → ${MASTERY_LABEL[sq.masteryAfter]}`,
    detail: sq.note,
  };
  const updated: Mistake = {
    ...m,
    storageStrength: sq.storageAfter,
    retrievalStrength: sq.retrievalAfter,
    masteryLevel: sq.masteryAfter,
    lastReviewTime: sq.card.lastReviewTime,
    nextReviewTime: sq.nextReviewTime,
    reviewHistory: sq.card.reviewHistory,
    relatedNodes: sq.card.relatedNodes,
    algorithmVersion: 'sq-v2',
    dueDate: m.status === 'eliminated' ? null : sq.dueDate,
    updatedAt: nowIso,
    revision: m.revision + 1,
    events: [...m.events, ev],
  };
  setState((prev) => ({ mistakes: prev.mistakes.map((x) => (x.id === m.id ? updated : x)) }));
  toast(`${taskName}：${sq.note}`);
  return { ok: true };
}

/** 费曼复述关卡结果（口述自评；将来接 FeynmanScorer 语音打分后把 score 结果换算成 recallResult + gapScore 传入） */
export function recordFeynmanResult(mistakeId: string, input: { recallResult: RecallResult; gapScore?: number }): { ok: boolean; error?: string } {
  return applySqGateTask(mistakeId, 'feynman', input);
}

/** 知识串联 / 组块校验结果：未通过（只记得单点）→ 不允许标「熟练」，降回基本掌握并回队列 */
export function recordChainResult(mistakeId: string, input: { recallResult: RecallResult; gapScore?: number }): { ok: boolean; error?: string } {
  return applySqGateTask(mistakeId, 'chain', input);
}

export function goNextInSession(): void {
  const s = state.session;
  if (!s) return;
  const item = s.items[s.index];
  if (!item.finalized) {
    toast('先完成自评，再进入下一题');
    return;
  }
  if (s.index + 1 < s.items.length) {
    // SQ v2：换到下一题时重置展示时间（秒答识别只看本题停留时长）
    const items = s.items.map((it, i) => (i === s.index + 1 ? { ...it, shownAt: Date.now() } : it));
    setState({ session: { ...s, index: s.index + 1, items } });
  } else {
    setState({ session: { ...s, finished: true }, route: 'summary' });
  }
}

export function skipDueItem(): void {
  const s = state.session;
  if (!s) return;
  const item = s.items[s.index];
  const m = item.mistakeId ? getMistake(item.mistakeId) : null;
  if (m && m.status === 'active') {
    const nowMs = Date.now();
    const res = schedule(m, { type: 'skip' }, nowMs);
    const ev: MistakeEvent = { id: uid('ev'), mistakeId: m.id, type: 'skipped', at: new Date(nowMs).toISOString(), title: '跳过', detail: res.note };
    setState((prev) => ({
      mistakes: prev.mistakes.map((x) => (x.id === m.id ? { ...x, ...res.card, events: [...x.events, ev], updatedAt: new Date(nowMs).toISOString() } : x)),
    }));
    toast(res.note);
  }
  const cur = state.session;
  if (!cur) return;
  if (cur.index + 1 < cur.items.length) {
    const items = cur.items.map((it, i) => (i === cur.index + 1 ? { ...it, shownAt: Date.now() } : it));
    setState({ session: { ...cur, index: cur.index + 1, items } });
  } else {
    setState({ session: { ...cur, finished: true }, route: 'summary' });
  }
}

export function exitPractice(): void {
  setState({ session: null, route: 'today' });
}

export function finishSummary(): void {
  setState({ session: null, route: 'today' });
}

/** 专注全屏判断（纯函数，独立单测）：未设置默认进入；只有显式 false 才退出。 */
export { isFocusFull };

/** 切换作答会话的「专注全屏」；会话结束 / 退出练习后随 session 一并清空，不会残留到其它页面。 */
export function toggleFocusFull(): void {
  setState((prev) =>
    prev.session ? { session: { ...prev.session, focusFull: !isFocusFull(prev.session) } } : prev,
  );
}

/* ------------------------------------------------------------------ *
 * 错题本 / 详情 / 掌握度
 * ------------------------------------------------------------------ */

export function setBookFilter(patch: Partial<AppState['bookFilter']>): void {
  setState((s) => ({ bookFilter: { ...s.bookFilter, ...patch } }));
}

export function clearBookFilter(): void {
  setState((s) => ({ bookFilter: { q: '', status: 'all', cause: 'all' }, kpFilter: null }));
}

export function openMistake(id: string): void {
  setState({ selectedMistakeId: id, route: 'mistake-detail' });
}

export function backFromDetail(): void {
  setState({ selectedMistakeId: null, route: 'mistakes' });
}

export function startEditBarrier(id: string): void {
  const m = getMistake(id);
  if (!m) return;
  setState({
    diagnosis: {
      mistakeId: id,
      kpId: m.primaryKpId,
      barrier: m.barrierText,
      cause: m.cause,
      aiState: 'ready',
      editMode: true,
      alt: [],
      advice: '',
      aiLabel: getAiStatusLabel(),
    },
    route: 'diagnose',
  });
}

export function reopenMistake(id: string): void {
  const m = getMistake(id);
  if (!m || m.status !== 'eliminated') return;
  const nowMs = Date.now();
  const res = schedule(m, { type: 'reopen' }, nowMs);
  const ev: MistakeEvent = { id: uid('ev'), mistakeId: id, type: 'reopened', at: new Date(nowMs).toISOString(), title: '重新挑战', detail: res.note };
  setState((prev) => ({
    mistakes: prev.mistakes.map((x) => (x.id === id ? { ...x, ...res.card, events: [...x.events, ev], updatedAt: new Date(nowMs).toISOString(), revision: x.revision + 1 } : x)),
  }));
  toast('已重新挑战：回到待消灭，排入下一个学习日');
}

export function openKp(kpId: string): void {
  setState({ kpFilter: kpId, bookFilter: { q: '', status: 'all', cause: 'all' }, route: 'mistakes' });
}

/* ------------------------------------------------------------------ *
 * 我的 / AI 与数据（模拟 BYOK）
 * ------------------------------------------------------------------ */

export function setCloudAi(on: boolean): void {
  setState((s) => ({ settings: { ...s.settings, cloudAi: on } }));
  if (on) logAi('检查云端 AI 开关（模拟）', 200, 'mock');
}

export function setTheme(theme: 'light' | 'dark'): void {
  setState((s) => ({ settings: { ...s.settings, theme } }));
}

export function setReduceTransparency(on: boolean): void {
  setState((s) => ({ settings: { ...s.settings, reduceTransparency: on } }));
}

export function setReduceMotion(on: boolean): void {
  setState((s) => ({ settings: { ...s.settings, reduceMotion: on } }));
}

/** 考试日（可改，默认 2027-03-27；写进 settings 并随备份导出） */
export function setExamDate(day: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const t = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(t)) return;
  setState((s) => ({ settings: { ...s.settings, examDate: day } }));
}

/** 距考试日还有几天（按北京时间学习日与考试日的自然日差） */
export function examCountdown(s: AppState = state): { date: string; days: number } {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(s.settings.examDate) ? s.settings.examDate : '2027-03-27';
  const L = today();
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${L}T00:00:00Z`)) / 86400_000);
  return { date, days };
}

export function setByokField(patch: Partial<Pick<AppState['byok'], 'baseUrl' | 'model' | 'supportsImage'>>): void {
  setState((s) => ({ byok: { ...s.byok, testState: 'idle', testMessage: '' } }));
}

/** 保存模拟 BYOK：只保留末 4 位掩码；完整 key 仅在本函数栈内短暂存在，绝不落盘/打印/发送 */
export function saveByokKey(rawKey: string): { ok: boolean; error?: string } {
  const key = rawKey.trim();
  if (!key) return { ok: false, error: 'E_KEY_EMPTY：还没有填写密钥。' };
  if (key.length < 4) return { ok: false, error: 'E_KEY_EMPTY：密钥太短，至少 4 位（这是模拟保存）。' };
  const last4 = key.slice(-4);
  const masked = `••••••••${last4}`;
  setState((s) => ({ byok: { ...s.byok, keyMasked: masked, testState: 'idle', testMessage: '' } }));
  logAi('保存模拟密钥（仅末 4 位掩码，不发起请求）', 120, 'mock');
  return { ok: true };
}

export function clearByokKey(): void {
  setState((s) => ({ byok: { ...s.byok, keyMasked: null, testState: 'idle', testMessage: '' } }));
  logAi('清除密钥（仅本地规则）', 80, 'mock');
}

let testTimer: ReturnType<typeof setTimeout> | null = null;
export function testByokConnection(): void {
  const b = state.byok;
  if (!b.keyMasked) {
    setState((s) => ({ byok: { ...s.byok, testState: 'error', testMessage: 'E_KEY_EMPTY：还没有填写密钥。先保存一个演示密钥。' } }));
    return;
  }
  if (!b.baseUrl.trim() || !b.model.trim()) {
    setState((s) => ({ byok: { ...s.byok, testState: 'error', testMessage: '服务地址和模型名都要填写。' } }));
    return;
  }
  setState((s) => ({ byok: { ...s.byok, testState: 'testing', testMessage: '正在测试连接（模拟）…' } }));
  if (testTimer) clearTimeout(testTimer);
  testTimer = setTimeout(() => {
    logAi('测试连接（模拟，无网络请求）', 900, 'mock');
    setState((s) => ({
      byok: {
        ...s.byok,
        testState: 'ok',
        testMessage: '连接成功（模拟）：模型返回了一段固定问候。没有发送任何题目，也没有真实联网。',
      },
    }));
  }, 900);
}

export function clearAiLog(): void {
  setState({ aiLog: [] });
}

/* ------------------------------------------------------------------ *
 * 异常 / 重置 / 边界页（E01–E03）
 * ------------------------------------------------------------------ */

export function setAnomaly(key: AnomalyKey, on: boolean): void {
  setState((s) => ({ anomalies: { ...s.anomalies, [key]: on } }));
}

/** 校验失败 / 无同类题：重试（模拟） */
export function retryVariants(): void {
  const e = state.e01;
  if (!e) return;
  const reason = e.reason;
  const still = reason === 'validation' ? state.anomalies.validationFailed : state.anomalies.noVariants;
  if (still || e.retried) {
    setState({
      e01: {
        reason,
        retried: true,
        failed: true,
        message: reason === 'validation' ? '重新检索的同类题仍有未通过校验，已拦截、不展示。' : '又试了一次，仍然没有找到可用的同类题。',
      },
    });
    logAi('真实题库检索同类题（重试）', 800, 'fallback');
    return;
  }
  setState({ e01: { ...e, retried: true, failed: false, message: '' }, route: 'variants' });
}

export function goE01(reason: 'validation' | 'no_variants'): void {
  setState({ e01: { reason, retried: false, failed: false, message: '' }, route: 'e01' });
}

export function exitE01(): void {
  setState({ route: 'today', e01: null });
}

/* ------------------------------------------------------------------ *
 * 重置 / 工作台命令 / 屏幕跳转
 * ------------------------------------------------------------------ */

export function resetDemo(): void {
  state = freshState(Date.now(), false);
  state = save(state);
  emit();
  void loadMathBank();
}

export function navigate(route: Route): void {
  setState({ route });
}

export function backToToday(): void {
  setState({ route: 'today' });
}

export function setRuleSheet(open: boolean): void {
  setState({ ruleSheetOpen: open });
}

/* ------------------------------------------------------------------ *
 * 学习计时（每日目标 4 小时 + 专注勿扰 + 未达标提醒）
 * ------------------------------------------------------------------ */

/** 开始记录学习：立刻落一条进行中会话（刷新不丢），并请求系统勿扰；无壳层时如实标为网页专注 */
export function startStudySession(now: number = Date.now()): void {
  if (activeStudySession(state.study)) {
    toast('学习记录已在进行中');
    return;
  }
  const res = startStudy(state.study, now, uid('study'));
  setState({ study: res.study, studyFocus: 'pending' });
  toast('开始记录学习，正在进入专注模式…');
  void enterStudyFocus().then((r) => {
    if (!activeStudySession(state.study)) return;
    setState({ studyFocus: r.mode });
    if (r.mode === 'native') toast('已开始记录，系统勿扰已开启（通知已屏蔽）');
    else if (r.mode === 'needs_permission') toast('已开始记录；去「学习记录」授权勿扰权限后可屏蔽通知');
    else if (r.mode === 'web') toast('已开始记录；当前环境无法屏蔽系统通知');
    else toast(r.message);
  });
}

/** 退出学习记录：结束会话、恢复系统通知，并结算今日是否满 4 小时 */
export function stopStudySession(now: number = Date.now()): void {
  const active = activeStudySession(state.study);
  if (!active) return;
  const res = finishStudy(state.study, now);
  const day = learningDay(now);
  const status = studyGoalStatus(res.study, day, now);
  setState({ study: res.study, studyFocus: 'off' });
  void exitStudyFocus();
  if (!res.recorded || !res.session) {
    toast('本次不足 1 秒，未记入学习时间');
    return;
  }
  const durMs = (res.session.endedAt ?? now) - res.session.startedAt;
  if (status.reached) {
    toast(`已退出学习：本次 ${formatDuration(durMs)}，今天累计 ${formatDuration(status.totalMs)}，4 小时目标达成。`);
  } else {
    toast(`已退出学习：本次 ${formatDuration(durMs)}，今天累计 ${formatDuration(status.totalMs)}，还差 ${formatRemaining(status.remainingMs)} 满 4 小时。`);
  }
}

/** 重新请求系统勿扰（授权返回后或壳层权限刚开）；silent 用于启动恢复时不弹提示 */
export function resumeStudyFocus(silent = false): void {
  if (!activeStudySession(state.study)) {
    setState({ studyFocus: 'off' });
    return;
  }
  setState({ studyFocus: 'pending' });
  void enterStudyFocus().then((r) => {
    if (!activeStudySession(state.study)) return;
    setState({ studyFocus: r.mode });
    if (!silent) toast(r.message);
  });
}

/** 打开系统「勿扰权限」授权页；无壳层返回 false 并提示 */
export function openStudyFocusPermission(): boolean {
  const ok = openNotificationPolicySettings();
  if (!ok) toast('当前环境没有系统勿扰授权页（需安卓壳层支持）');
  return ok;
}

/** App 定时调用：20:00 / 21:30 / 22:30 检查今日是否满 4 小时；未满且未在记录 → 每个槽位提醒一次 */
export function checkStudyReminder(now: number = Date.now()): { slot: StudyReminderSlot; message: string } | null {
  const slot = dueStudyReminderSlot(now);
  if (!slot) return null;
  const study = state.study;
  if (activeStudySession(study)) return null;
  const day = learningDay(now);
  if (hasStudyReminder(study, day, slot)) return null;
  const status = studyGoalStatus(study, day, now);
  if (status.reached) return null;
  setState({ study: recordStudyReminder(study, day, slot, now) });
  const message = studyReminderText(status, slot);
  toast(message);
  return { slot, message };
}

/* 工作台 16 项屏幕跳转 */
export type JumpTarget =
  | 'today'
  | 'capture'
  | 'review-confirm'
  | 'diagnose'
  | 'variants'
  | 'practice'
  | 'feedback'
  | 'summary'
  | 'due'
  | 'mistakes'
  | 'mistake-detail'
  | 'mastery'
  | 'me'
  | 'e01'
  | 'e02'
  | 'empty';

export function jumpTo(target: JumpTarget): void {
  const s0 = state;
  switch (target) {
    case 'today':
      setState({ route: 'today', captureOpen: false });
      return;
    case 'capture':
      setState({ route: 'today', captureOpen: true, captureNotice: null });
      return;
    case 'review-confirm': {
      if (!s0.draft) captureDemo();
      else setState({ route: 'review-confirm', captureOpen: false });
      return;
    }
    case 'diagnose': {
      if (!state.draft) {
        captureDemo();
        return;
      }
      confirmDraftQuestion();
      return;
    }
    case 'variants': {
      const m = currentChainMistake();
      if (m && m.status === 'needs_confirmation') {
        const q = state.questions[m.questionId];
        if (q) setState({ diagnosis: { mistakeId: m.id, kpId: q.kpId, barrier: m.barrierText, cause: m.cause, aiState: 'idle', editMode: false, alt: [], advice: '', aiLabel: getAiStatusLabel() }, route: 'diagnose' });
        else setState({ route: 'variants' });
      } else setState({ route: 'variants' });
      return;
    }
    case 'practice': {
      ensureChainReady();
      const m = currentChainMistake();
      if (m?.variantIds?.length) startVariantSession(1);
      else if (m) startExtraForMistake(m.id);
      return;
    }
    case 'feedback': {
      ensureChainReady();
      const m = currentChainMistake();
      if (!m?.variantIds?.length) return;
      startVariantSession(1);
      const cur = state.session;
      if (!cur) return;
      const q = state.questions[cur.items[0].questionId];
      if (q) cur.items[0] = { ...cur.items[0], selected: q.answerKey, usedHint: true, hintsUsed: [1], submitted: true };
      setState({ session: { ...cur } });
      return;
    }
    case 'summary': {
      ensureChainReady();
      const m = currentChainMistake();
      if (!m?.variantIds?.length) return;
      startVariantSession(1);
      const cur = state.session;
      if (!cur) return;
      let session = { ...cur, items: [...cur.items] };
      for (let i = 0; i < session.items.length; i += 1) {
        session.index = i;
        const qid = session.items[i].questionId;
        const q = state.questions[qid];
        if (!q) continue;
        const usedHint = i === 0;
        session.items[i] = { ...session.items[i], selected: q.answerKey, usedHint, hintsUsed: usedHint ? [1] : [], submitted: true };
        setState({ session: { ...session } });
        rateAndFinalize('sure');
        session = state.session as typeof cur;
      }
      session.index = session.items.length - 1;
      setState({ session: { ...session, finished: true }, route: 'summary' });
      return;
    }
    case 'due': {
      const due = dueMistakes(state);
      if (due.length === 0) {
        toast('今天没有到期复习');
        setState({ route: 'today' });
        return;
      }
      startDueSession(due.map((m) => m.id));
      return;
    }
    case 'mistakes':
      setState({ route: 'mistakes', kpFilter: null });
      return;
    case 'mistake-detail':
      setState({ route: 'mistake-detail', selectedMistakeId: getMistake(state.selectedMistakeId)?.id ?? state.mistakes[0]?.id ?? null });
      return;
    case 'mastery':
      setState({ route: 'mastery' });
      return;
    case 'me':
      setState({ route: 'me' });
      return;
    case 'e01':
      goE01(state.anomalies.noVariants ? 'no_variants' : 'validation');
      return;
    case 'e02':
      setState({ route: 'e02' });
      return;
    default:
      return;
  }
}

/** 确保工作台直达“同类题/练习”时有一条已确认的错题链（真题种子） */
function ensureChainReady(): void {
  const m = currentChainMistake();
  if (m && m.status === 'needs_confirmation') {
    const q = state.questions[m.questionId];
    if (q) {
      setState({ diagnosis: { mistakeId: m.id, kpId: q.kpId, barrier: q.topic ?? q.titleText, cause: 'not_mastered', aiState: 'ready', editMode: false, alt: [], advice: '', aiLabel: getAiStatusLabel() } });
      confirmBarrier();
    }
  }
}

/* 供 QA 与集成读取的只读快照（不写盘） */
export function debugSnapshot(): { route: Route; mistakes: Mistake[]; learningDay: string } {
  return { route: state.route, mistakes: state.mistakes, learningDay: learningDay(Date.now()) };
}

/** 知识点下拉选项：来自当前学科已载入题库的模块 */
export function kpOptions(): { id: string; name: string; chapter: string }[] {
  const bank = bankBySubject(state.currentSubject);
  const mods = new Map<string, number>();
  for (const q of bank) mods.set(q.module, (mods.get(q.module) ?? 0) + 1);
  const short = SUBJECT_SHORT[state.currentSubject];
  return [...mods.entries()].map(([name, count]) => ({ id: `kp:${name}`, name, chapter: `${short} · ${count} 题` }));
}

export function formatRelative(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const L = today();
  const [y, m, dd] = L.split('-').map(Number);
  const day = learningDay(d.getTime());
  const diff = Math.round((Date.UTC(y, m - 1, dd) - Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))) / 86400_000);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const base = `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日 ${hm}`;
  if (diff === 0) return `今天 ${hm}`;
  if (diff === 1) return `明天 ${hm}`;
  if (diff === -1) return `昨天 ${hm}`;
  return base;
}

export { addDays };

/* ------------------------------------------------------------------ *
 * A6 · 数据备份导出 / 导入（只碰 localStorage 的 recur.* 键，定点追加）
 * ------------------------------------------------------------------ */

const BACKUP_PREFIX = 'recur';
const BACKUP_APP = 'RECUR';
const BACKUP_VERSION = 1;

/** 列出本机 localStorage 中所有 recur.* 键（存储不可用时返回空数组） */
function recurBackupKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BACKUP_PREFIX)) keys.push(k);
    }
  } catch {
    /* 存储不可用，返回空 */
  }
  return keys;
}

/** 导出整包备份 JSON 字符串：{ app, version, exportedAt, data:{ 键:原始字符串 } } */
export function exportBackup(): string {
  const data: Record<string, string> = {};
  for (const k of recurBackupKeys()) {
    const v = localStorage.getItem(k);
    if (v !== null) data[k] = v;
  }
  return JSON.stringify({
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  });
}

/** 导入恢复：先校验 JSON 合法性与版本/结构，全部通过后才写回；失败不动原数据 */
export function importBackup(json: string): { ok: boolean; msg: string } {
  let parsed: { app?: unknown; version?: unknown; data?: unknown };
  try {
    parsed = JSON.parse(json) as typeof parsed;
  } catch {
    return { ok: false, msg: '备份文件不是合法 JSON，未改动本机数据' };
  }
  if (!parsed || parsed.app !== BACKUP_APP || typeof parsed.data !== 'object' || parsed.data === null) {
    return { ok: false, msg: '备份文件结构不匹配，未改动本机数据' };
  }
  if (parsed.version !== BACKUP_VERSION) {
    return { ok: false, msg: `备份版本不兼容（v${String(parsed.version)}），未改动本机数据` };
  }
const data = parsed.data as Record<string, string>;
  for (const [k, v] of Object.entries(data)) {
    if (!k.startsWith(BACKUP_PREFIX) || typeof v !== 'string') {
      return { ok: false, msg: '备份含非本应用数据，未改动本机数据' };
    }
  }
  try {
    // 校验通过后：先清掉当前 recur.* 旧值，再逐条写回备份内容
    for (const k of recurBackupKeys()) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v as string);
  } catch {
    return { ok: false, msg: '写入本地存储失败，本机数据未完整恢复' };
  }
  return { ok: true, msg: '已恢复，重启生效' };
}
