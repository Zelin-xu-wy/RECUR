/**
 * RECUR· 领域类型（G1 原型）
 * 契约：docs/contracts/domain.md v1
 * 本文件零 React/DOM 依赖；题目来源为真实题库接入（demo=true 仅遗留夹具）。
 */

export type StudyDay = string; // 'YYYY-MM-DD'，Asia/Shanghai 学习日（自然日 00:00 切换）
export type MistakeStatus = 'needs_confirmation' | 'active' | 'eliminated' | 'archived';
export type Cause = 'unlearned' | 'not_mastered' | 'forgotten' | 'careless';
export type SelfRating = 'sure' | 'unsure' | 'no';
export type AttemptContext = 'capture_recheck' | 'variant' | 'due_review' | 'extra';
export type AttemptResult = 'independent' | 'assisted' | 'incorrect' | 'skipped';
export type OptionKey = 'A' | 'B' | 'C' | 'D';
export type Difficulty = '基础' | '标准' | '进阶';
export type ChangeAxis = '近迁移' | '表征迁移' | '变式迁移' | '原题' | '到期复习';

/* ------------------------------------------------------------------ *
 * SQ v2（五法融合：主动回忆 + 动态间隔 + 交错 + 费曼复述 + 知识串联）
 * 2026-12-27 云端新增；旧数据缺字段由 sqInitialFields()/normalizeSqCard() 补默认值。
 * ------------------------------------------------------------------ */

/** 召回四档：完全回忆 / 部分卡壳（费力但无提示想起）/ 提示后想起 / 完全遗忘 */
export type RecallResult = 'full' | 'partial' | 'hinted' | 'forgotten';
/** 复习模式：主动默写 / 选择题 / 交错混练 / 费曼口述 */
export type ReviewMode = 'recall' | 'choice' | 'interleaved' | 'feynman';
/** 掌握等级：未掌握 / 薄弱 / 基本掌握 / 熟练 */
export type MasteryLevel = 'unmastered' | 'weak' | 'basic' | 'proficient';
/** 交错强度：轻度交错 / 强交错 */
export type InterleaveStrength = 'light' | 'strong';
/** 复习记录来源：普通复习 / 费曼复述关卡 / 知识串联校验 */
export type SqTaskKind = 'review' | 'feynman' | 'chain';

export interface ReviewHistoryEntry {
  /** ISO 时间 */
  time: string;
  reviewMode: ReviewMode;
  recallResult: RecallResult;
  /** 0..1 卡壳点标记（费曼 / 串联为卡壳点比例；普通复习由召回档位映射） */
  gapScore: number;
  /** 本次作答耗时（毫秒）——识别「秒答流畅性错觉」 */
  elapsedMs?: number;
  kind?: SqTaskKind;
  /** 本次是否被判为流畅性错觉样本（不拉长间隔 + 下次加难） */
  fluencySuspect?: boolean;
}

export interface SqCardFields {
  /** 存储强度 0..100：长期掌握深度（新核心指标） */
  storageStrength: number;
  /** 提取强度 0..100：当下回想的难易（秒答会把提取强度拉高，不代表存储强度） */
  retrievalStrength: number;
  masteryLevel: MasteryLevel;
  /** 最近一次复习时间（ISO） */
  lastReviewTime: string | null;
  /** 下次复习时间（ISO）；与 dueDate 同步：dueDate = learningDay(nextReviewTime) */
  nextReviewTime: string | null;
  reviewHistory: ReviewHistoryEntry[];
  /** 关联知识点链（如 链传动 → 齿轮传动 → 蜗杆传动），用于知识串联 / 组块校验 */
  relatedNodes: string[];
}

export const SQ_INITIAL_STORAGE = 20;
export const SQ_INITIAL_RETRIEVAL = 30;

export const MASTERY_LEVELS: MasteryLevel[] = ['unmastered', 'weak', 'basic', 'proficient'];
export const MASTERY_LABEL: Record<MasteryLevel, string> = {
  unmastered: '未掌握',
  weak: '薄弱',
  basic: '基本掌握',
  proficient: '熟练',
};
/** 复用现有 chip 色板：未掌握=灰（archived）、薄弱=黄（pending）、基本掌握=蓝（observing）、熟练=绿（eliminated） */
export const MASTERY_TONE: Record<MasteryLevel, string> = {
  unmastered: 'archived',
  weak: 'pending',
  basic: 'observing',
  proficient: 'eliminated',
};
export const RECALL_LABEL: Record<RecallResult, string> = {
  full: '完全回忆',
  partial: '部分卡壳',
  hinted: '提示后想起',
  forgotten: '完全遗忘',
};
export const REVIEW_MODE_LABEL: Record<ReviewMode, string> = {
  recall: '主动默写',
  choice: '选择题',
  interleaved: '交错混练',
  feynman: '费曼口述',
};
export const INTERLEAVE_LABEL: Record<InterleaveStrength, string> = {
  light: '轻度交错',
  strong: '强交错',
};

/** SQ v2 默认卡片字段（旧 ReviewCard / 旧 localStorage 数据迁移时用） */
export function sqInitialFields(): SqCardFields {
  return {
    storageStrength: SQ_INITIAL_STORAGE,
    retrievalStrength: SQ_INITIAL_RETRIEVAL,
    masteryLevel: 'unmastered',
    lastReviewTime: null,
    nextReviewTime: null,
    reviewHistory: [],
    relatedNodes: [],
  };
}

export interface Option {
  key: OptionKey;
  textMd: string;
}

export interface Question {
  id: string;
  /** 题干，Markdown + LaTeX（真实题库用 \( \) / \[ \]） */
  stemMd: string;
  /** 列表/搜索用的纯文本摘要（不参与渲染） */
  titleText: string;
  options: Option[];
  answerKey: OptionKey;
  /** 正确答案的简短文字表示，如 “B（160）” */
  answerMd: string;
  /** 分步解析 */
  explanationMd: string[];
  /** 易错提醒 */
  pitfall: string;
  /** 三级提示：方向 / 方法 / 关键一步 */
  hints: [string, string, string];
  difficulty: Difficulty;
  changeAxis: ChangeAxis;
  kpId: string;
  /** 收进错题的原题；ai_variant 为真实题库同类题/变式 */
  origin: 'user_original' | 'ai_variant';
  /** 同类题校验状态 */
  validated: boolean;
  /** 旧虚构夹具为 true；真实题库接入后为 false */
  demo: boolean;
  /** 真实题库来源：`${subject}:${id}`（真题接入后存在） */
  bankUid?: string;
  subject?: string;
  topic?: string;
  module?: string;
  paperTitle?: string;
  sourceType?: string;
  year?: number | null;
  /** 题型原始 key（真题接入后存在） */
  type?: string;
  /** 题型中文标签（真题接入后存在） */
  typeLabel?: string;
  /** 收题兜底同类题的匹配依据：同知识点 / 同模块 / 同学科（界面如实标注） */
  matchBasis?: 'topic' | 'module' | 'subject';
  /** 1.2.0-9 材料题：阅读材料 / 完形 / 七选五 / 短文改错 / 文言文 / 现代文（无材料为 undefined） */
  passage?: string;
  /** 1.2.0-9 材料分组键：同一篇材料的多道小题共用同一 key（如 chn:P-ZT-2011-WEN / eng:SY1:reading_choice:<hash>） */
  passageKey?: string;
  /** 1.2.0-9 题目在原材料里的编号（如 16） */
  questionNo?: number | string | null;
}

export interface ReviewCard extends SqCardFields {
  status: MistakeStatus;
  streak: number;
  dueDate: StudyDay | null;
  lastStreakDay: StudyDay | null;
  confirmedDay: StudyDay | null;
  lapses: number;
  skipCount: number;
  lastReviewedAt: string | null;
  /** 旧固定天数排期（recur-v1，schedule.ts 兼容保留）；走 SQ v2 引擎后写 'sq-v2' */
  algorithmVersion: 'recur-v1' | 'sq-v2';
}

export interface ScheduleResult {
  card: ReviewCard;
  /** 是否实际改动了排期字段 */
  changed: boolean;
  /** 本次是否使 streak 推进 +1 */
  advanced: boolean;
  /** 本次是否进入已消灭 */
  eliminated: boolean;
  reason: string;
  /** 中文说明（给时间线/小结用） */
  note: string;
}

export interface Attempt {
  id: string;
  mistakeId: string;
  questionId: string;
  context: AttemptContext;
  selectedKey: OptionKey | null;
  correct: boolean;
  usedHint: boolean;
  hintLevelsUsed: number[];
  selfRating: SelfRating;
  independent: boolean;
  result: AttemptResult;
  at: string; // ISO
  day: StudyDay;
  scheduleBefore: { streak: number; dueDate: StudyDay | null; status: MistakeStatus };
  scheduleAfter: { streak: number; dueDate: StudyDay | null; status: MistakeStatus };
  note: string;
}

export type MistakeEventType =
  | 'captured'
  | 'question_confirmed'
  | 'barrier_confirmed'
  | 'barrier_edited'
  | 'attempt'
  | 'reopened'
  | 'skipped'
  | 'due_changed'
  /** SQ v2：费曼复述关卡 / 知识串联校验的结果事件 */
  | 'sq_review';

export interface MistakeEvent {
  id: string;
  mistakeId: string;
  type: MistakeEventType;
  at: string;
  title: string;
  detail?: string;
}

export interface Mistake extends ReviewCard {
  id: string;
  questionId: string;
  /** 所属学科（math/physics/machine/english/chinese），与 Question.subject 一致 */
  subject?: string;
  cause: Cause | null;
  barrierText: string;
  primaryKpId: string;
  myAnswerKey: OptionKey | null;
  /** 待确认草稿：用户是否已在识别确认页点过“题目没问题” */
  questionConfirmed: boolean;
  createdAt: string;
  updatedAt: string;
  revision: number;
  /** 最近一次作答结果（列表展示） */
  lastResult: AttemptResult | null;
  /** 本错题确认卡点后安排的同类题（state.questions 里的 id，真实题库变体） */
  variantIds?: string[];
  events: MistakeEvent[];
  attempts: Attempt[];
}

export interface KnowledgePoint {
  id: string;
  name: string;
  chapter: string;
  order: number;
}

export interface KpStat {
  kpId: string;
  name: string;
  chapter: string;
  pending: number;
  active: number;
  observing: number;
  eliminated: number;
  due: number;
  total: number;
}

export const CAUSE_LABEL: Record<Cause, string> = {
  unlearned: '未学',
  not_mastered: '没掌握',
  forgotten: '遗忘',
  careless: '粗心',
};

export const CAUSE_HINT: Record<Cause, string> = {
  unlearned: '完全没接触过这个知识点',
  not_mastered: '学过，但不会用或用错',
  forgotten: '以前会，现在想不起来了',
  careless: '会做，但看错、算错或抄错',
};

export const RESULT_LABEL: Record<AttemptResult, string> = {
  independent: '独立做对',
  assisted: '辅助完成',
  incorrect: '答错了',
  skipped: '跳过',
};

export const CONTEXT_LABEL: Record<AttemptContext, string> = {
  capture_recheck: '重做原题',
  variant: '同类题练习',
  due_review: '到期复习',
  extra: '额外练习',
};

/** UI 状态标签（“观察中”不是数据库状态，而是 active && streak===2 的显示标签） */
export function statusLabel(m: Pick<Mistake, 'status' | 'streak'>): string {
  if (m.status === 'needs_confirmation') return '待确认';
  if (m.status === 'eliminated') return '已消灭';
  if (m.status === 'archived') return '已归档';
  return m.streak === 2 ? '观察中' : '待消灭';
}

export type StatusTone = 'pending' | 'active' | 'observing' | 'eliminated' | 'archived';

export function statusTone(m: Pick<Mistake, 'status' | 'streak'>): StatusTone {
  if (m.status === 'needs_confirmation') return 'pending';
  if (m.status === 'eliminated') return 'eliminated';
  if (m.status === 'archived') return 'archived';
  return m.streak === 2 ? 'observing' : 'active';
}