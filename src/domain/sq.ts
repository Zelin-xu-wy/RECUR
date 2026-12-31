/**
 * RECUR · SQ v2「五法融合」复习引擎（纯函数，零 DOM / 零存储 / 零时钟依赖）
 *
 *   五法 = 主动回忆（提取质量四档） + 动态间隔（按提取质量算 next_review_time）
 *        + 交错练习调度器（跨章节 / 跨题型洗牌，轻 / 强两档）
 *        + 费曼复述关卡（基本掌握后触发，卡壳点 gap_score 回写、失败降级回队列）
 *        + 知识串联 / 组块校验（relatedNodes 关联链，未通过不允许标「熟练」）
 *
 * 设计要点（对照《RECUR｜SQ 迭代方案（五法融合版）》）：
 *   - 不再只看答对 / 答错二值：召回四档 完全回忆 / 部分卡壳 / 提示后想起 / 完全遗忘
 *     · 完全回忆（无提示）           → 存储强度上升，间隔拉长
 *     · 部分卡壳（费力但无提示想起） → 最佳窗口：存储强度上升，间隔温和拉长
 *     · 提示后想起                   → 间隔偏长：小幅上升，间隔缩短
 *     · 完全遗忘                     → 存储强度回落，重置短间隔（1 天）
 *   - 流畅性错觉：连续 SQ_FLUENCY_STREAK 次「秒答 + 完全回忆」→ 判为提取强度虚高：
 *     本次存储强度少加、间隔不拉长（不无限拉长）、recommendedMode 变「交错混练」主动加难。
 *   - 旧固定天数（schedule.ts 的 streak 1/3 天逻辑）原样保留做兼容；写了 SQ v2 之后，
 *     dueDate 与 nextReviewTime 同步：dueDate = learningDay(nextReviewTime)。
 *   - 预留语音打分接口（FeynmanScorer）：v2 不接识别，UI 自评 → recordFeynmanResult。
 */
import { learningDay } from './schedule';
import {
  MASTERY_LABEL,
  RECALL_LABEL,
  sqInitialFields,
  type InterleaveStrength,
  type MasteryLevel,
  type RecallResult,
  type ReviewCard,
  type ReviewHistoryEntry,
  type ReviewMode,
  type SqCardFields,
  type SqTaskKind,
  type StudyDay,
} from './types';

export const SQ_VERSION = 'sq-v2' as const;
export const SQ_DAY_MS = 86_400_000;

/** 动态间隔上下限（天） */
export const SQ_INTERVAL_MIN = 1;
export const SQ_INTERVAL_MAX = 45;
/** 掌握等级阈值（存储强度） */
export const SQ_MASTERY_WEAK = 20;
export const SQ_MASTERY_BASIC = 45;
export const SQ_MASTERY_PROFICIENT = 75;
/** 秒答阈值：作答耗时 ≤ 4s 记为「秒答」（没有耗时数据时不判流畅性错觉） */
export const SQ_FAST_RECALL_MS = 4000;
/** 连续多少次「秒答 + 完全回忆」→ 判为流畅性错觉 */
export const SQ_FLUENCY_STREAK = 2;
/** 费曼复述通过允许的最大卡壳点比例（超过即卡壳） */
export const FEYNMAN_PASS_MAX_GAP = 0.35;
/** 知识串联校验通过允许的最大卡壳点比例 */
export const CHAIN_PASS_MAX_GAP = 0.5;
/** 费曼复述失败后存储强度上限（压到「薄弱」区间 20..44 内 → mastery 自动降级、回队列） */
export const FEYNMAN_FAIL_STORAGE_CAP = 35;
/** 费曼 / 串联闸门未全部通过前，间隔最长只放 7 天（组块未成型不拉长） */
export const SQ_PENDING_GATE_INTERVAL_CAP = 7;

/** 召回档位 → 默认卡壳点（0=丝滑；1=全忘） */
export const SQ_GAP_SCORE: Record<RecallResult, number> = { full: 0, partial: 0.3, hinted: 0.6, forgotten: 1 };

/** 召回档位 → 基础强度增减（review 模式；秒答 / 模式系数另行修正） */
const SQ_BASE_DELTA: Record<RecallResult, { storage: number; retrieval: number }> = {
  full: { storage: 14, retrieval: 12 },
  partial: { storage: 7, retrieval: 4 },
  hinted: { storage: 2, retrieval: -8 },
  forgotten: { storage: -16, retrieval: -22 },
};

/** 复习模式的增益系数（正向增量才乘）：默写 1.0 / 选择题 0.7（轻松，增益小）/ 交错 1.1 / 费曼 1.25 */
const SQ_MODE_GAIN: Record<ReviewMode, number> = { recall: 1, choice: 0.7, interleaved: 1.1, feynman: 1.25 };

const MASTERY_VALUES: MasteryLevel[] = ['unmastered', 'weak', 'basic', 'proficient'];
const MODE_VALUES: ReviewMode[] = ['recall', 'choice', 'interleaved', 'feynman'];
const RECALL_VALUES: RecallResult[] = ['full', 'partial', 'hinted', 'forgotten'];

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
function clamp01(n: number): number {
  return clamp(Number.isFinite(n) ? n : 0, 0, 1);
}
function numOr(v: unknown, def: number, lo: number, hi: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : def;
}
function isMastery(v: unknown): v is MasteryLevel {
  return typeof v === 'string' && (MASTERY_VALUES as string[]).includes(v);
}
function isMode(v: unknown): v is ReviewMode {
  return typeof v === 'string' && (MODE_VALUES as string[]).includes(v);
}
function isRecall(v: unknown): v is RecallResult {
  return typeof v === 'string' && (RECALL_VALUES as string[]).includes(v);
}

/* ------------------------------------------------------------------ *
 * 1. 迁移 / 默认值（老数据缺字段时的兜底）
 * ------------------------------------------------------------------ */

/** 只按存储强度算的原始掌握等级（还没扣闸门） */
export function rawMastery(storage: number): MasteryLevel {
  if (storage >= SQ_MASTERY_PROFICIENT) return 'proficient';
  if (storage >= SQ_MASTERY_BASIC) return 'basic';
  if (storage >= SQ_MASTERY_WEAK) return 'weak';
  return 'unmastered';
}

function sanitizeEntry(raw: unknown): ReviewHistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<ReviewHistoryEntry>;
  const time = typeof e.time === 'string' ? e.time : '';
  if (!time) return null;
  const recallResult: RecallResult = isRecall(e.recallResult) ? e.recallResult : 'forgotten';
  const reviewMode: ReviewMode = isMode(e.reviewMode) ? e.reviewMode : 'recall';
  const gapScore = typeof e.gapScore === 'number' && Number.isFinite(e.gapScore) ? clamp01(e.gapScore) : SQ_GAP_SCORE[recallResult];
  const kind: SqTaskKind = e.kind === 'feynman' || e.kind === 'chain' ? e.kind : 'review';
  return {
    time,
    reviewMode,
    recallResult,
    gapScore,
    kind,
    ...(typeof e.elapsedMs === 'number' && Number.isFinite(e.elapsedMs) ? { elapsedMs: e.elapsedMs } : {}),
    ...(e.fluencySuspect === true ? { fluencySuspect: true } : {}),
  };
}

/**
 * 迁移 / 归一化：把老 ReviewCard / 老 localStorage 里的错题补上 SQ v2 字段并做范围校验。
 * 不缺字段时原样返回（幂等）。
 */
export function normalizeSqCard<T extends Partial<ReviewCard>>(card: T): T & SqCardFields {
  if (!card || typeof card !== 'object') {
    return { ...(card as T), ...sqInitialFields() };
  }
  const d = sqInitialFields();
  const hasStorage = typeof card.storageStrength === 'number' && Number.isFinite(card.storageStrength);
  const storageStrength = numOr(card.storageStrength, d.storageStrength, 0, 100);
  const retrievalStrength = numOr(card.retrievalStrength, d.retrievalStrength, 0, 100);
  // 完全没写过 SQ 字段的老卡 → 用默认等级（未掌握）；只有存储强度、没写等级的半个老卡 → 按存储强度回推
  const masteryLevel: MasteryLevel = isMastery(card.masteryLevel)
    ? card.masteryLevel
    : hasStorage
      ? rawMastery(storageStrength)
      : d.masteryLevel;
  const reviewHistory: ReviewHistoryEntry[] = Array.isArray(card.reviewHistory)
    ? card.reviewHistory.map(sanitizeEntry).filter((x): x is ReviewHistoryEntry => Boolean(x))
    : [];
  const relatedNodes: string[] = Array.isArray(card.relatedNodes)
    ? card.relatedNodes.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  return {
    ...card,
    storageStrength,
    retrievalStrength,
    masteryLevel,
    lastReviewTime: typeof card.lastReviewTime === 'string' ? card.lastReviewTime : null,
    nextReviewTime: typeof card.nextReviewTime === 'string' ? card.nextReviewTime : null,
    reviewHistory,
    relatedNodes,
  } as T & SqCardFields;
}

/* ------------------------------------------------------------------ *
 * 2. 映射：作答 → 召回四档 / 复习模式
 * ------------------------------------------------------------------ */

/** 旧三档自评 + 用提示 + 对错 → SQ v2 召回四档 */
export function recallFromAttempt(correct: boolean, usedHint: boolean, selfRating: 'sure' | 'unsure' | 'no'): RecallResult {
  if (!correct) return 'forgotten';
  if (usedHint) return 'hinted';
  if (selfRating === 'sure') return 'full';
  if (selfRating === 'unsure') return 'partial'; // 费力但无提示想起 → 最佳窗口
  return 'hinted'; // 自称不会但蒙对 → 按提示后想起处理
}

/** 练习上下文 → 复习模式：到期复习 = 主动默写（闭卷）；其它有选项 = 选择题，无选项 = 主动默写 */
export function reviewModeFor(sessionKind: string, optionCount: number): ReviewMode {
  if (sessionKind === 'due') return 'recall';
  return optionCount > 0 ? 'choice' : 'recall';
}

/* ------------------------------------------------------------------ *
 * 3. 闸门（费曼复述 / 知识串联）
 * ------------------------------------------------------------------ */

export function feynmanPassedBy(recallResult: RecallResult, gapScore: number): boolean {
  return (recallResult === 'full' || recallResult === 'partial') && clamp01(gapScore) <= FEYNMAN_PASS_MAX_GAP;
}
export function chainPassedBy(recallResult: RecallResult, gapScore: number): boolean {
  return (recallResult === 'full' || recallResult === 'partial') && clamp01(gapScore) <= CHAIN_PASS_MAX_GAP;
}

/** 最近一条某类记录（费曼 / 串联） */
export function latestOfKind(history: ReviewHistoryEntry[], kind: SqTaskKind): ReviewHistoryEntry | null {
  for (let i = history.length - 1; i >= 0; i--) {
    if ((history[i].kind ?? 'review') === kind) return history[i];
  }
  return null;
}

export interface SqGateStatus {
  /** 是否要求串联（relatedNodes ≥ 2：当前 + 至少 1 个关联知识点） */
  chainRequired: boolean;
  /** 最近一次费曼复述是否通过（没做过 = false） */
  feynmanPassed: boolean;
  /** 最近一次串联校验是否通过（没做过 = false） */
  chainPassed: boolean;
  /** 已达基本掌握门槛且费曼未通过 → 该做费曼复述关卡 */
  needsFeynman: boolean;
  /** 有相关链、已达基本掌握且串联未通过 → 该做串联校验 */
  needsChain: boolean;
}

export function sqGateStatus(card: Partial<ReviewCard>): SqGateStatus {
  const c = normalizeSqCard(card);
  const chainRequired = c.relatedNodes.length >= 2;
  const lastF = latestOfKind(c.reviewHistory, 'feynman');
  const lastC = latestOfKind(c.reviewHistory, 'chain');
  const feynmanPassed = lastF ? feynmanPassedBy(lastF.recallResult, lastF.gapScore) : false;
  const chainPassed = lastC ? chainPassedBy(lastC.recallResult, lastC.gapScore) : false;
  const raw = rawMastery(c.storageStrength);
  const reachedBasic = raw === 'basic' || raw === 'proficient';
  return {
    chainRequired,
    feynmanPassed,
    chainPassed,
    needsFeynman: reachedBasic && !feynmanPassed,
    needsChain: chainRequired && reachedBasic && !chainPassed,
  };
}

/** 掌握等级推导：存储强度定档；「熟练」必须费曼 + 串联（有链时）都通过，否则封顶「基本掌握」 */
export function deriveMastery(
  storage: number,
  gates: { feynmanPassed: boolean; chainPassed: boolean; chainRequired: boolean },
): MasteryLevel {
  const raw = rawMastery(storage);
  if (raw === 'proficient') {
    const gatesOk = gates.feynmanPassed && (!gates.chainRequired || gates.chainPassed);
    return gatesOk ? 'proficient' : 'basic';
  }
  return raw;
}

/* ------------------------------------------------------------------ *
 * 4. 动态间隔
 * ------------------------------------------------------------------ */

/** 这张卡「上一次排的间隔（天）」：优先 nextReviewTime − lastReviewTime；老卡按旧 streak 规则回推（1 天 / streak≥2 → 3 天） */
export function currentIntervalDays(card: Partial<ReviewCard>): number {
  const c = normalizeSqCard(card);
  if (c.lastReviewTime && c.nextReviewTime) {
    const a = Date.parse(c.lastReviewTime);
    const b = Date.parse(c.nextReviewTime);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) return Math.max(SQ_INTERVAL_MIN, Math.round((b - a) / SQ_DAY_MS));
  }
  return (card.streak ?? 0) >= 2 ? 3 : 1;
}

/** 历史末尾连续「秒答 + 完全回忆」的次数（只数普通复习记录） */
export function trailingFastFull(history: ReviewHistoryEntry[]): number {
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if ((e.kind ?? 'review') !== 'review') break;
    if (e.recallResult !== 'full') break;
    if (!(typeof e.elapsedMs === 'number' && e.elapsedMs <= SQ_FAST_RECALL_MS)) break;
    n++;
  }
  return n;
}

export interface SqIntervalInput {
  prevIntervalDays: number;
  recallResult: RecallResult;
  storageAfter: number;
  /** 流畅性错觉（本次判定）→ 不拉长（保持原间隔） */
  fluencySuspect?: boolean;
  kind?: SqTaskKind;
  gapScore?: number;
}

/**
 * 动态间隔（天）—— 替代固定天数表：
 *   完全遗忘 → 1 天（重置短间隔）
 *   提示后想起 → floor(prev×0.5)（间隔偏长，回调缩短）
 *   部分卡壳 → max(prev+1, round(prev×1.5))（最佳窗口：费力但无提示成功 → 延长）
 *   完全回忆 → round(prev×(1.5 + 存储强度/100)) + 1（延长，存储强度越高拉得越长，上限 45 天）
 *   秒答流畅性错觉 → 保持 prev（不无限拉长）
 *   费曼复述：通过 → 小延长；失败 → 1 天回队列
 *   串联校验：通过 → 小延长；失败 → floor(prev×0.5) 回队列
 */
export function computeIntervalDays(input: SqIntervalInput): number {
  const prev = clamp(Math.round(input.prevIntervalDays || 1), SQ_INTERVAL_MIN, SQ_INTERVAL_MAX);
  const kind = input.kind ?? 'review';
  const gap = typeof input.gapScore === 'number' ? clamp01(input.gapScore) : SQ_GAP_SCORE[input.recallResult];
  const cap = (n: number) => clamp(n, SQ_INTERVAL_MIN, SQ_INTERVAL_MAX);

  if (kind === 'feynman') {
    if (!feynmanPassedBy(input.recallResult, gap)) return 1;
    if (input.recallResult === 'full') return cap(Math.max(prev + 1, Math.round(prev * 1.5)));
    return cap(Math.max(prev, Math.round(prev * 1.25)));
  }
  if (kind === 'chain') {
    if (!chainPassedBy(input.recallResult, gap)) return cap(Math.floor(prev * 0.5));
    return cap(Math.max(prev + 1, Math.round(prev * 1.25)));
  }
  switch (input.recallResult) {
    case 'forgotten':
      return 1;
    case 'hinted':
      return cap(Math.floor(prev * 0.5));
    case 'partial':
      return cap(Math.max(prev + 1, Math.round(prev * 1.5)));
    case 'full':
    default:
      if (input.fluencySuspect) return cap(prev);
      return cap(Math.round(prev * (1.5 + clamp(input.storageAfter, 0, 100) / 100)) + 1);
  }
}

/* ------------------------------------------------------------------ *
 * 5. 主入口：一次复习 → 新卡 + 更新明细
 * ------------------------------------------------------------------ */

export interface SqReviewInput {
  recallResult: RecallResult;
  reviewMode?: ReviewMode;
  kind?: SqTaskKind;
  /** 作答耗时（毫秒）；用于识别秒答流畅性错觉 */
  elapsedMs?: number;
  /** 卡壳点比例 0..1（费曼 / 串联必填；普通复习不传则按召回档位映射） */
  gapScore?: number;
  /** 卡上 relatedNodes 为空时用这里补（store 懒推导关联链后传入） */
  relatedNodes?: string[];
}

export interface SqReviewUpdate<T extends ReviewCard = ReviewCard> {
  /** 新卡（不修改入参）；algorithmVersion 置 'sq-v2'，dueDate = learningDay(nextReviewTime) */
  card: T;
  dueDate: StudyDay;
  nextReviewTime: string;
  intervalDays: number;
  prevIntervalDays: number;
  storageBefore: number;
  storageAfter: number;
  retrievalBefore: number;
  retrievalAfter: number;
  masteryBefore: MasteryLevel;
  masteryAfter: MasteryLevel;
  masteryChanged: boolean;
  /** 本次是否判为流畅性错觉（秒答连续全对） */
  fluencySuspect: boolean;
  /** 是否主动加难（下次推荐交错混练，不拉长间隔） */
  harderNext: boolean;
  recommendedMode: ReviewMode;
  gapScore: number;
  entry: ReviewHistoryEntry;
  gates: SqGateStatus;
  /** 接下来是否该做费曼复述 / 串联校验（给今日页 / 小结页挂徽标） */
  needsFeynman: boolean;
  needsChain: boolean;
  /** 中文一句话（写进事件 / 小结） */
  note: string;
}

export function applyReview<T extends ReviewCard>(card: T, input: SqReviewInput, nowMs: number): SqReviewUpdate<T> {
  const c = normalizeSqCard(card);
  const kind: SqTaskKind = input.kind ?? 'review';
  const recall = input.recallResult;
  const mode: ReviewMode = input.reviewMode ?? (kind === 'feynman' ? 'feynman' : kind === 'chain' ? 'interleaved' : 'recall');
  const gapScore = clamp01(typeof input.gapScore === 'number' ? input.gapScore : SQ_GAP_SCORE[recall]);
  const elapsedMs = typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs) && input.elapsedMs >= 0 ? input.elapsedMs : undefined;
  const fast = elapsedMs !== undefined && elapsedMs <= SQ_FAST_RECALL_MS;
  const relatedNodes = c.relatedNodes.length > 0 ? c.relatedNodes : (input.relatedNodes ?? []).filter((x) => typeof x === 'string' && x.trim().length > 0);

  const history = c.reviewHistory;
  const prevFastStreak = trailingFastFull(history);
  const fluencySuspect = kind === 'review' && recall === 'full' && fast && prevFastStreak + 1 >= SQ_FLUENCY_STREAK;
  const prevIntervalDays = currentIntervalDays(c);

  const storageBefore = c.storageStrength;
  const retrievalBefore = c.retrievalStrength;
  const masteryBefore = c.masteryLevel;

  let ds = 0;
  let dr = 0;
  if (kind === 'feynman') {
    if (feynmanPassedBy(recall, gapScore)) {
      ds = 10;
      dr = 8;
    } else {
      // 费曼卡壳：存储强度回落，压到「薄弱」区间（mastery 自动降级）
      ds = -18;
      dr = -16;
    }
  } else if (kind === 'chain') {
    if (chainPassedBy(recall, gapScore)) {
      ds = 8;
      dr = 6;
    } else {
      ds = -8;
      dr = -6;
    }
  } else {
    const base = SQ_BASE_DELTA[recall];
    ds = base.storage;
    dr = base.retrieval;
    if (recall === 'full' && fast) {
      // 秒答：提取强度大幅上涨，但存储强度少加（识别「看着全会、一考就忘」）
      ds = fluencySuspect ? 4 : 8;
      dr = 18;
    }
    const gain = SQ_MODE_GAIN[mode] ?? 1;
    if (ds > 0) ds = Math.round(ds * gain);
    if (dr > 0) dr = Math.round(dr * gain);
  }

  let storageAfter = clamp(storageBefore + ds, 0, 100);
  const retrievalAfter = clamp(retrievalBefore + dr, 0, 100);
  if (kind === 'feynman' && !feynmanPassedBy(recall, gapScore)) {
    storageAfter = Math.min(storageAfter, FEYNMAN_FAIL_STORAGE_CAP);
  }

  const iso = new Date(nowMs).toISOString();
  const entry: ReviewHistoryEntry = {
    time: iso,
    reviewMode: mode,
    recallResult: recall,
    gapScore,
    kind,
    ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    ...(fluencySuspect ? { fluencySuspect: true } : {}),
  };
  const nextHistory = [...history, entry];

  const gates = sqGateStatus({ ...c, storageStrength: storageAfter, reviewHistory: nextHistory, relatedNodes });
  const masteryAfter = deriveMastery(storageAfter, gates);

  let intervalDays = computeIntervalDays({ prevIntervalDays, recallResult: recall, storageAfter, fluencySuspect, kind, gapScore });
  // 存储强度已到「熟练」档，但费曼 / 串联闸门没过 → 封顶「基本掌握」，间隔也不放长（组块未成型不拉长）
  if (rawMastery(storageAfter) === 'proficient' && masteryAfter !== 'proficient') {
    intervalDays = Math.min(intervalDays, SQ_PENDING_GATE_INTERVAL_CAP);
  }
  intervalDays = clamp(intervalDays, SQ_INTERVAL_MIN, SQ_INTERVAL_MAX);

  const nextMs = nowMs + intervalDays * SQ_DAY_MS;
  const nextReviewTime = new Date(nextMs).toISOString();
  const dueDate = learningDay(nextMs);

  const fluencySuspectFinal = fluencySuspect;
  const harderNext = fluencySuspect;
  const recommendedMode: ReviewMode = fluencySuspect ? 'interleaved' : gates.needsFeynman ? 'feynman' : 'recall';

  const nextCard = {
    ...c,
    storageStrength: storageAfter,
    retrievalStrength: retrievalAfter,
    masteryLevel: masteryAfter,
    lastReviewTime: iso,
    nextReviewTime,
    reviewHistory: nextHistory,
    relatedNodes,
    algorithmVersion: SQ_VERSION,
    dueDate,
  } as unknown as T;

  const noteParts: string[] = [
    `${RECALL_LABEL[recall]} → 掌握「${MASTERY_LABEL[masteryAfter]}」`,
    `下次复习 +${intervalDays} 天（${dueDate}）`,
  ];
  if (fluencySuspectFinal) noteParts.push('流畅性错觉预警：下次交错混练加难，不拉长间隔');
  if (kind === 'feynman' && !feynmanPassedBy(recall, gapScore)) noteParts.push('费曼复述卡壳：掌握度降级，已回队列');
  if (kind === 'chain' && !chainPassedBy(recall, gapScore)) noteParts.push('串联未成组块：不能标熟练，已回队列');

  return {
    card: nextCard,
    dueDate,
    nextReviewTime,
    intervalDays,
    prevIntervalDays,
    storageBefore,
    storageAfter,
    retrievalBefore,
    retrievalAfter,
    masteryBefore,
    masteryAfter,
    masteryChanged: masteryAfter !== masteryBefore,
    fluencySuspect: fluencySuspectFinal,
    harderNext,
    recommendedMode,
    gapScore,
    entry,
    gates,
    needsFeynman: gates.needsFeynman,
    needsChain: gates.needsChain,
    note: noteParts.join(' · '),
  };
}

/* ------------------------------------------------------------------ *
 * 6. 交错练习调度器（到期队列：跨章节 / 跨题型混洗）
 * ------------------------------------------------------------------ */

export interface SqQueueItem {
  id: string;
  /** 学科（可选，只做次级分桶参考） */
  subject?: string;
  /** 章节 / 模块（交错的主维度） */
  chapter?: string;
  /** 题型（次级维度：相邻尽量不同题型） */
  type?: string;
  /** 到期日（越早到期越靠前决定桶序） */
  dueDate?: StudyDay | null;
  masteryLevel?: MasteryLevel;
}

export interface InterleaveOptions {
  /** 'light' 轻度交错：章节仍成块，块序洗牌 + 块内打散题型；'strong' 强交错：跨章节轮流穿插（默认） */
  strength?: InterleaveStrength;
  /** 可复现洗牌种子（同一天同一学科固定 → 队列顺序稳定） */
  seed?: number;
}

/** mulberry32：小而稳的确定性 PRNG */
function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 把字符串（如学习日）转成 32 位种子，给交错洗牌用 */
export function seedFromString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function chapterKey(it: SqQueueItem): string {
  return `${it.subject ?? ''}|${it.chapter || '未分组'}`;
}
function typeKey(it: SqQueueItem): string {
  return it.type || '未知题型';
}

/**
 * 交错调度：输入一组待复习题目（一般是到期队列），输出打散后的顺序。
 *   light ：按章节分块（块序按最早到期 / 桶名，块内洗牌并让相邻不同题型）；
 *   strong：跨章节轮转穿插（相邻尽量不同章节、再尽量不同题型）。
 * 同种子可复现；不修改入参。
 */
export function interleaveQueue<T extends SqQueueItem>(items: T[], opts: InterleaveOptions = {}): T[] {
  if (items.length <= 1) return [...items];
  const strength: InterleaveStrength = opts.strength ?? 'strong';
  const rng = mulberry32(opts.seed ?? 1);

  // 分桶：章节为主；桶按「最早到期日升序 → 桶名」排（更久没复习 / 到期更早的章节先出）
  const buckets = new Map<string, T[]>();
  for (const it of items) {
    const k = chapterKey(it);
    const arr = buckets.get(k);
    if (arr) arr.push(it);
    else buckets.set(k, [it]);
  }
  const bucketOrder = [...buckets.entries()]
    .map(([key, arr]) => {
      const earliest = arr
        .map((x) => x.dueDate ?? '9999-12-31')
        .sort()
        .find(Boolean) as string;
      return { key, arr, earliest };
    })
    .sort((a, b) => (a.earliest < b.earliest ? -1 : a.earliest > b.earliest ? 1 : a.key.localeCompare(b.key)));

  // 桶内：先按到期日稳一下（同到期保持原序），再洗牌；轻度交错时再做「相邻不同题型」修正
  const prepared = bucketOrder.map((b) => {
    const byDue = [...b.arr].sort((x, y) => {
      const dx = x.dueDate ?? '9999-12-31';
      const dy = y.dueDate ?? '9999-12-31';
      return dx < dy ? -1 : dx > dy ? 1 : 0;
    });
    return { ...b, arr: shuffle(byDue, rng) };
  });

  if (strength === 'light') {
    const out: T[] = [];
    for (const b of prepared) out.push(...deDupAdjacentType(b.arr));
    return out;
  }

  // 强交错：轮转各桶；桶顺序按种子旋转一下，避免永远同一章先出
  const rotate = prepared.length > 1 ? Math.floor(rng() * prepared.length) : 0;
  const order = [...prepared.slice(rotate), ...prepared.slice(0, rotate)];
  const cursors = order.map(() => 0);
  const out: T[] = [];
  let remaining = items.length;
  let lastType: string | null = null;
  while (remaining > 0) {
    let progressed = false;
    for (let bi = 0; bi < order.length; bi++) {
      const arr = order[bi].arr;
      let ci = cursors[bi];
      if (ci >= arr.length) continue;
      // 相邻不同题型：桶头与上一题同题型、且桶里还有别的题型 → 换一个（不改桶内整体顺序，只换出下一个）
      if (lastType !== null && typeKey(arr[ci]) === lastType) {
        const alt = arr.findIndex((x, k) => k > ci && typeKey(x) !== lastType);
        if (alt >= 0) {
          [arr[ci], arr[alt]] = [arr[alt], arr[ci]];
        }
      }
      const pick = arr[ci];
      cursors[bi] = ci + 1;
      out.push(pick);
      lastType = typeKey(pick);
      remaining--;
      progressed = true;
    }
    if (!progressed) break;
  }
  return out;
}

/** 轻度交错：同章节块内做一遍相邻不同题型交换（贪心，确定性） */
function deDupAdjacentType<T extends SqQueueItem>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = 1; i < a.length; i++) {
    if (typeKey(a[i]) !== typeKey(a[i - 1])) continue;
    for (let j = i + 1; j < a.length; j++) {
      if (typeKey(a[j]) !== typeKey(a[i - 1]) && (i + 1 >= a.length || typeKey(a[j]) !== typeKey(a[i + 1]))) {
        [a[i], a[j]] = [a[j], a[i]];
        break;
      }
    }
  }
  return a;
}

/* ------------------------------------------------------------------ *
 * 7. 关联知识点链推导（知识串联 / 组块校验）
 * ------------------------------------------------------------------ */

/**
 * 从同一个章节 / 模块的候选知识点里，挑出与当前知识点最相近的若干，
 * 组成「当前 → 关联1 → 关联2 …」的串联链。相近度：二字组重叠数（同后缀如「…传动」会排前面）。
 */
export function deriveRelatedNodes(currentTopic: string, candidates: string[], maxNodes = 4): string[] {
  const cur = (currentTopic || '').trim();
  if (!cur || maxNodes <= 1) return cur ? [cur] : [];
  const seen = new Set<string>([cur]);
  const pool: Array<{ topic: string; score: number; order: number }> = [];
  candidates.forEach((raw, i) => {
    const t = (raw || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    pool.push({ topic: t, score: bigramOverlap(cur, t), order: i });
  });
  pool.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.order - b.order));
  return [cur, ...pool.slice(0, maxNodes - 1).map((x) => x.topic)];
}

function bigramOverlap(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) grams.add(a.slice(i, i + 2));
  let n = 0;
  for (let i = 0; i < b.length - 1; i++) if (grams.has(b.slice(i, i + 2))) n++;
  return n;
}

/* ------------------------------------------------------------------ *
 * 8. 预留：费曼复述语音识别打分接口（SQ v2 不接，云端不接麦克风）
 * ------------------------------------------------------------------ */

export interface FeynmanScorer {
  /** 录音转写文本 → 召回档位 + 卡壳点比例（0..1） */
  score(input: { transcript: string; durationMs?: number }): Promise<{ recallResult: RecallResult; gapScore: number }>;
}

/** 把语音打分结果转成 SQ 输入（接入识别后调用）：recallResult / gapScore 直接喂给 applyReview(kind:'feynman') */
export function feynmanInputFromScore(s: { recallResult: RecallResult; gapScore: number }): SqReviewInput {
  return { recallResult: s.recallResult, gapScore: s.gapScore, reviewMode: 'feynman', kind: 'feynman' };
}