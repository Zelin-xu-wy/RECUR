import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cstTimestamp, emptyCard, learningDay, schedule } from './schedule';
import {
  CHAIN_PASS_MAX_GAP,
  FEYNMAN_FAIL_STORAGE_CAP,
  FEYNMAN_PASS_MAX_GAP,
  SQ_FAST_RECALL_MS,
  SQ_FLUENCY_STREAK,
  SQ_INTERVAL_MAX,
  SQ_PENDING_GATE_INTERVAL_CAP,
  applyReview,
  chainPassedBy,
  computeIntervalDays,
  currentIntervalDays,
  deriveMastery,
  deriveRelatedNodes,
  feynmanInputFromScore,
  feynmanPassedBy,
  interleaveQueue,
  normalizeSqCard,
  rawMastery,
  recallFromAttempt,
  reviewModeFor,
  seedFromString,
  sqGateStatus,
  trailingFastFull,
  type SqQueueItem,
} from './sq';
import type { ReviewCard, ReviewHistoryEntry } from './types';

const NOW = cstTimestamp(2026, 12, 27, 12, 0); // L = 2026-12-27（Asia/Shanghai）
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** 一张处于 active 的到期卡（默认：存储 20 / 提取 30 / 未掌握，上次没排过间隔 → 默认 1 天） */
function card(over: Partial<ReviewCard> = {}): ReviewCard {
  return { ...emptyCard(), status: 'active', confirmedDay: '2026-12-26', dueDate: '2026-12-27', ...over };
}

/** 上次复习是 NOW − days 天前，上次排的间隔正好 days 天（nextReviewTime = NOW） */
function cardWithInterval(days: number, over: Partial<ReviewCard> = {}): ReviewCard {
  return card({ lastReviewTime: iso(NOW - days * DAY), nextReviewTime: iso(NOW), ...over });
}

function h(over: Partial<ReviewHistoryEntry> = {}): ReviewHistoryEntry {
  return { time: iso(NOW - DAY), reviewMode: 'recall', recallResult: 'full', gapScore: 0, kind: 'review', ...over };
}

describe('SQ v2 · 领域模型默认值与旧数据迁移', () => {
  it('01 emptyCard 带齐 SQ 字段：存储 20 / 提取 30 / 未掌握 / 空历史 / 空关联链；旧 schedule 仍兼容', () => {
    const c = emptyCard();
    expect(c.storageStrength).toBe(20);
    expect(c.retrievalStrength).toBe(30);
    expect(c.masteryLevel).toBe('unmastered');
    expect(c.lastReviewTime).toBeNull();
    expect(c.nextReviewTime).toBeNull();
    expect(c.reviewHistory).toEqual([]);
    expect(c.relatedNodes).toEqual([]);
    expect(c.algorithmVersion).toBe('recur-v1');
    // 旧排期逻辑（固定 1/3 天、streak 3 消灭）原样保留
    const confirmed = schedule(emptyCard(), { type: 'confirm' }, NOW).card;
    expect(confirmed.dueDate).toBe('2026-12-28');
    expect(confirmed.storageStrength).toBe(20);
  });

  it('02 normalizeSqCard：老数据（没有 SQ 字段）补默认值；坏字段被清洗；幂等', () => {
    const legacy = {
      status: 'active',
      streak: 2,
      dueDate: '2026-12-27',
      lastStreakDay: '2026-12-25',
      confirmedDay: '2026-12-24',
      lapses: 1,
      skipCount: 0,
      lastReviewedAt: '2026-12-25T01:00:00.000Z',
      algorithmVersion: 'recur-v1',
    } as unknown as ReviewCard;
    const m = normalizeSqCard(legacy);
    expect(m.storageStrength).toBe(20);
    expect(m.retrievalStrength).toBe(30);
    expect(m.masteryLevel).toBe('unmastered');
    expect(m.lastReviewTime).toBeNull();
    expect(m.nextReviewTime).toBeNull();
    expect(m.reviewHistory).toEqual([]);
    expect(m.relatedNodes).toEqual([]);
    expect(m.streak).toBe(2); // 老字段原样保留

    const dirtyInput: Partial<ReviewCard> = {
      ...legacy,
      storageStrength: 999,
      retrievalStrength: -5,
      masteryLevel: 'god' as unknown as ReviewCard['masteryLevel'],
      reviewHistory: [
        { time: '2026-12-26T00:00:00.000Z', reviewMode: 'weird', recallResult: 'full', gapScore: 9 } as unknown as ReviewHistoryEntry,
        { nope: 1 } as unknown as ReviewHistoryEntry,
      ],
      relatedNodes: ['链传动', '', 42] as unknown as string[],
    };
    const dirty = normalizeSqCard(dirtyInput);
    expect(dirty.storageStrength).toBe(100);
    expect(dirty.retrievalStrength).toBe(0);
    expect(dirty.masteryLevel).toBe('proficient'); // 非法等级 → 按存储强度回推
    expect(dirty.reviewHistory).toHaveLength(1);
    expect(dirty.reviewHistory[0].gapScore).toBe(1);
    expect(dirty.relatedNodes).toEqual(['链传动']);
    expect(normalizeSqCard({ ...m, reviewHistory: [], relatedNodes: [] }).storageStrength).toBe(20);
  });

  it('03 rawMastery 四档阈值：<20 未掌握 / 20 薄弱 / 45 基本掌握 / 75 熟练', () => {
    expect(rawMastery(0)).toBe('unmastered');
    expect(rawMastery(19)).toBe('unmastered');
    expect(rawMastery(20)).toBe('weak');
    expect(rawMastery(44)).toBe('weak');
    expect(rawMastery(45)).toBe('basic');
    expect(rawMastery(74)).toBe('basic');
    expect(rawMastery(75)).toBe('proficient');
    expect(rawMastery(100)).toBe('proficient');
  });
});

describe('SQ v2 · 主动回忆四档（不再只看对错二值）', () => {
  it('04 作答映射：对+真会+无提示→完全回忆；对+还犹豫+无提示→部分卡壳；提示后对→提示后想起；答错→完全遗忘', () => {
    expect(recallFromAttempt(true, false, 'sure')).toBe('full');
    expect(recallFromAttempt(true, false, 'unsure')).toBe('partial');
    expect(recallFromAttempt(true, true, 'sure')).toBe('hinted');
    expect(recallFromAttempt(true, true, 'unsure')).toBe('hinted');
    expect(recallFromAttempt(true, false, 'no')).toBe('hinted');
    expect(recallFromAttempt(false, false, 'sure')).toBe('forgotten');
    expect(recallFromAttempt(false, true, 'no')).toBe('forgotten');
    // 模式映射：到期复习=主动默写；其它有选项=选择题，无选项=主动默写
    expect(reviewModeFor('due', 4)).toBe('recall');
    expect(reviewModeFor('quick', 4)).toBe('choice');
    expect(reviewModeFor('quick', 0)).toBe('recall');
  });

  it('05 完全回忆（无提示、非秒答）：存储 20→34、提取 30→42、掌握→薄弱，reviewHistory 记一条 recall/full/0', () => {
    const u = applyReview(card(), { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(u.storageBefore).toBe(20);
    expect(u.storageAfter).toBe(34);
    expect(u.retrievalAfter).toBe(42);
    expect(u.masteryBefore).toBe('unmastered');
    expect(u.masteryAfter).toBe('weak');
    expect(u.masteryChanged).toBe(true);
    expect(u.card.algorithmVersion).toBe('sq-v2');
    expect(u.card.reviewHistory).toHaveLength(1);
    expect(u.entry).toMatchObject({ time: iso(NOW), reviewMode: 'recall', recallResult: 'full', gapScore: 0, kind: 'review' });
    expect(u.gapScore).toBe(0);
    expect(u.fluencySuspect).toBe(false);
    expect(u.harderNext).toBe(false);
    expect(u.recommendedMode).toBe('recall');
    // 入参没被改
    expect(u.storageBefore).toBe(20);
    // lastReviewTime / nextReviewTime 写入，dueDate 与 nextReviewTime 同步
    expect(u.card.lastReviewTime).toBe(iso(NOW));
    expect(u.nextReviewTime).toBe(u.card.nextReviewTime);
    expect(u.dueDate).toBe(u.card.dueDate);
    expect(u.dueDate).toBe(learningDay(Date.parse(u.nextReviewTime)));
    expect(u.dueDate).toBe(learningDay(NOW + u.intervalDays * DAY));
  });

  it('06 部分卡壳（费力无提示想起）：存储 20→27、提取 30→34，gapScore 0.3，间隔比完全回忆短但比上次长', () => {
    const u = applyReview(card(), { recallResult: 'partial', reviewMode: 'recall' }, NOW);
    expect(u.storageAfter).toBe(27);
    expect(u.retrievalAfter).toBe(34);
    expect(u.entry.gapScore).toBeCloseTo(0.3, 5);
    expect(u.masteryAfter).toBe('weak');
    expect(u.intervalDays).toBe(2); // max(prev+1=2, round(1×1.5)=2)
    const full = applyReview(card(), { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(full.intervalDays).toBeGreaterThan(u.intervalDays);
  });

  it('07 提示后想起：存储 20→22、提取 30→22（提取强度下降），间隔缩短（7 天→3 天）', () => {
    const u = applyReview(cardWithInterval(7), { recallResult: 'hinted', reviewMode: 'recall' }, NOW);
    expect(u.storageAfter).toBe(22);
    expect(u.retrievalAfter).toBe(22);
    expect(u.prevIntervalDays).toBe(7);
    expect(u.intervalDays).toBe(3); // floor(7×0.5)
    expect(u.entry.gapScore).toBeCloseTo(0.6, 5);
    expect(u.masteryAfter).toBe('weak');
  });

  it('08 完全遗忘：存储 60→44（基本掌握→薄弱）、提取 30→8，间隔重置为 1 天', () => {
    const before = cardWithInterval(10, { storageStrength: 60, retrievalStrength: 30, masteryLevel: 'basic' });
    const u = applyReview(before, { recallResult: 'forgotten', reviewMode: 'recall' }, NOW);
    expect(u.storageAfter).toBe(44);
    expect(u.retrievalAfter).toBe(8);
    expect(u.masteryBefore).toBe('basic');
    expect(u.masteryAfter).toBe('weak');
    expect(u.intervalDays).toBe(1);
    expect(u.dueDate).toBe('2026-12-28');
    expect(u.entry.gapScore).toBe(1);
  });

  it('09 模式系数：选择题全对增益更小（存储 +10、提取 +8）；交错混练增益更大（存储 +15、提取 +13）', () => {
    const choice = applyReview(card(), { recallResult: 'full', reviewMode: 'choice' }, NOW);
    expect(choice.storageAfter - choice.storageBefore).toBe(10); // round(14×0.7)
    expect(choice.retrievalAfter - choice.retrievalBefore).toBe(8); // round(12×0.7)
    const inter = applyReview(card(), { recallResult: 'full', reviewMode: 'interleaved' }, NOW);
    expect(inter.storageAfter - inter.storageBefore).toBe(15); // round(14×1.1)
    expect(inter.retrievalAfter - inter.retrievalBefore).toBe(13); // round(12×1.1)
  });
});

describe('SQ v2 · 动态间隔（按提取质量算，不是固定天数表）', () => {
  it('10 完全回忆延长：prev 4 天 + 存储 20→34 → 8 天（存储越高拉得越长）', () => {
    const u = applyReview(cardWithInterval(4), { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(u.intervalDays).toBe(8); // round(4×(1.5+0.34))+1 = 7+1
    // 存储强度已经很高 → 拉得更长
    const hi = computeIntervalDays({ prevIntervalDays: 4, recallResult: 'full', storageAfter: 80 });
    expect(hi).toBeGreaterThan(u.intervalDays);
  });

  it('11 提示后想起缩短 / 完全遗忘重置 / 部分卡壳延长：同一 prev=7 天 → 3 天 / 1 天 / 11 天', () => {
    expect(computeIntervalDays({ prevIntervalDays: 7, recallResult: 'hinted', storageAfter: 60 })).toBe(3);
    expect(computeIntervalDays({ prevIntervalDays: 7, recallResult: 'forgotten', storageAfter: 60 })).toBe(1);
    expect(computeIntervalDays({ prevIntervalDays: 7, recallResult: 'partial', storageAfter: 60 })).toBe(11); // round(10.5)
    expect(computeIntervalDays({ prevIntervalDays: 1, recallResult: 'hinted', storageAfter: 60 })).toBe(1); // 不低于 1
  });

  it('12 上下限：最大不超过 45 天；最小 1 天', () => {
    expect(computeIntervalDays({ prevIntervalDays: 40, recallResult: 'full', storageAfter: 95 })).toBe(SQ_INTERVAL_MAX);
    expect(computeIntervalDays({ prevIntervalDays: 0, recallResult: 'full', storageAfter: 0 })).toBeGreaterThanOrEqual(1);
  });

  it('13 间隔天数取自 nextReviewTime − lastReviewTime；老卡按旧 streak 回推（streak≥2 → 3 天，其余 1 天）', () => {
    expect(currentIntervalDays(cardWithInterval(6))).toBe(6);
    expect(currentIntervalDays(card({ streak: 0 }))).toBe(1);
    expect(currentIntervalDays(card({ streak: 2 }))).toBe(3);
  });

  it('14 秒答（≤4s）第一次：不判虚高，但提取强度大涨、存储只 +8；间隔仍延长', () => {
    const u = applyReview(card(), { recallResult: 'full', reviewMode: 'recall', elapsedMs: 1500 }, NOW);
    expect(u.fluencySuspect).toBe(false);
    expect(u.entry.elapsedMs).toBe(1500);
    expect(u.storageAfter).toBe(28); // 20 + 8（少加）
    expect(u.retrievalAfter).toBe(48); // 30 + 18（虚高）
    expect(u.intervalDays).toBe(3); // round(1×(1.5+0.28))+1 = 2+1
    // 超阈值就不算秒答
    expect(applyReview(card(), { recallResult: 'full', reviewMode: 'recall', elapsedMs: SQ_FAST_RECALL_MS + 1 }, NOW).storageAfter).toBe(34);
  });

  it('15 连续秒答流畅性错觉：第 2 次连续秒答全对 → 预警、存储只 +4、间隔不拉长（保持 3 天）、推荐交错混练加难', () => {
    const first = applyReview(cardWithInterval(3, { storageStrength: 50, retrievalStrength: 40, masteryLevel: 'basic' }), {
      recallResult: 'full',
      reviewMode: 'choice',
      elapsedMs: 1200,
    }, NOW);
    // 第一次：mode=choice 增益 0.7 → 存储只 +round(8×0.7)=6；间隔为延长
    expect(first.fluencySuspect).toBe(false);
    expect(first.storageAfter).toBe(56);
    expect(first.intervalDays).toBeGreaterThan(3);

    // 第二次：带着“上一次秒答全对”的历史 + 本次也是秒答全对 → 判虚高
    const before = cardWithInterval(3, {
      storageStrength: 50,
      retrievalStrength: 40,
      masteryLevel: 'basic',
      reviewHistory: [h({ reviewMode: 'choice', recallResult: 'full', gapScore: 0, elapsedMs: 1200 })],
    });
    expect(trailingFastFull(before.reviewHistory)).toBe(1);
    const u = applyReview(before, { recallResult: 'full', reviewMode: 'choice', elapsedMs: 1200 }, NOW);
    expect(u.fluencySuspect).toBe(true);
    expect(u.harderNext).toBe(true);
    expect(u.recommendedMode).toBe('interleaved');
    // 存储 +round(4×0.7)=3（预警样本少加）、提取 +round(18×0.7)=13（虚高）
    expect(u.storageAfter).toBe(53);
    expect(u.retrievalAfter).toBe(53);
    // 不无限拉长：间隔保持上次的 3 天（对照：不秒答的完全回忆会拉到 7 天以上）
    expect(u.intervalDays).toBe(3);
    const normal = applyReview(before, { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(normal.intervalDays).toBeGreaterThan(3);
    expect(u.entry.fluencySuspect).toBe(true);
    expect(SQ_FLUENCY_STREAK).toBe(2);
  });

  it('16 连续秒答计数只数普通复习的尾段（中间夹一次慢答 / 费曼记录会打断）', () => {
    expect(trailingFastFull([h({ elapsedMs: 1000 }), h({ elapsedMs: 1000 })])).toBe(2);
    expect(trailingFastFull([h({ elapsedMs: 1000 }), h({ elapsedMs: 9000 })])).toBe(0);
    expect(trailingFastFull([h({ elapsedMs: 1000 }), h({ kind: 'feynman', reviewMode: 'feynman', elapsedMs: 1000 })])).toBe(0);
    expect(trailingFastFull([h({ elapsedMs: 1000, recallResult: 'partial' })])).toBe(0);
  });
});

describe('SQ v2 · 费曼复述关卡（基本掌握后触发，卡壳降级回队列）', () => {
  it('17 触发阈值：未掌握 / 薄弱不触发；存储到 45（基本掌握）后才需要费曼复述', () => {
    expect(sqGateStatus(card({ storageStrength: 30 })).needsFeynman).toBe(false);
    expect(sqGateStatus(card({ storageStrength: 44 })).needsFeynman).toBe(false);
    expect(sqGateStatus(card({ storageStrength: 45 })).needsFeynman).toBe(true);
    expect(sqGateStatus(card({ storageStrength: 80 })).needsFeynman).toBe(true); // 熟练档但费曼没过 → 仍需复测
    // 复习后存储跨过 45 → 本次结果直接给出「下一步：费曼复述」
    const u = applyReview(card({ storageStrength: 40, masteryLevel: 'weak' }), { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(u.storageAfter).toBe(54);
    expect(u.masteryAfter).toBe('basic');
    expect(u.needsFeynman).toBe(true);
    expect(u.recommendedMode).toBe('feynman');
  });

  it('18 费曼通过：存储 +10、最近一次费曼为通过；存储到 75 档且无串联要求 → 掌握「熟练」', () => {
    const u = applyReview(card({ storageStrength: 75, masteryLevel: 'basic' }), { recallResult: 'full', gapScore: 0, kind: 'feynman' }, NOW);
    expect(u.storageAfter).toBe(85);
    expect(u.retrievalAfter).toBe(38);
    expect(u.masteryAfter).toBe('proficient');
    expect(u.gates.feynmanPassed).toBe(true);
    expect(u.needsFeynman).toBe(false);
    expect(u.entry.kind).toBe('feynman');
    expect(u.entry.reviewMode).toBe('feynman');
    expect(feynmanPassedBy('partial', FEYNMAN_PASS_MAX_GAP)).toBe(true);
    expect(feynmanPassedBy('partial', FEYNMAN_PASS_MAX_GAP + 0.01)).toBe(false);
    expect(feynmanPassedBy('hinted', 0)).toBe(false);
  });

  it('19 费曼卡壳（讲不出来 / 卡壳超 0.35）：掌握度从基本掌握降到薄弱、存储压到 ≤35、间隔重置 1 天回队列', () => {
    const before = cardWithInterval(5, { storageStrength: 60, retrievalStrength: 40, masteryLevel: 'basic' });
    const u = applyReview(before, { recallResult: 'forgotten', gapScore: 1, kind: 'feynman' }, NOW);
    expect(u.storageAfter).toBeLessThanOrEqual(FEYNMAN_FAIL_STORAGE_CAP);
    expect(u.storageAfter).toBe(35);
    expect(u.masteryBefore).toBe('basic');
    expect(u.masteryAfter).toBe('weak');
    expect(u.intervalDays).toBe(1);
    expect(u.dueDate).toBe('2026-12-28'); // 明天回队列
    expect(u.needsFeynman).toBe(false); // 已掉回薄弱，不再挂费曼关
    expect(u.note).toContain('费曼复述卡壳');

    const partialFail = applyReview(before, { recallResult: 'partial', gapScore: 0.6, kind: 'feynman' }, NOW);
    expect(partialFail.masteryAfter).toBe('weak');
    expect(partialFail.intervalDays).toBe(1);
  });

  it('20 费曼通过的小幅延长（部分卡壳但 gap≤0.35）与失败后的下一次普通复习能重新爬回来', () => {
    const pass = applyReview(cardWithInterval(4, { storageStrength: 60, masteryLevel: 'basic' }), { recallResult: 'partial', gapScore: 0.3, kind: 'feynman' }, NOW);
    expect(pass.masteryAfter).toBe('basic');
    expect(pass.gates.feynmanPassed).toBe(true);
    expect(pass.intervalDays).toBe(5); // max(prev+1=5, round(4×1.25)=5)
    // 失败后 storage 35（薄弱）再普通复习全对 → 回到基本掌握，再次触发费曼关
    const fail = applyReview(card({ storageStrength: 60, masteryLevel: 'basic' }), { recallResult: 'forgotten', gapScore: 1, kind: 'feynman' }, NOW);
    const back = applyReview(fail.card, { recallResult: 'full', reviewMode: 'recall' }, NOW + DAY);
    expect(back.storageAfter).toBe(49);
    expect(back.masteryAfter).toBe('basic');
    expect(back.needsFeynman).toBe(true);
  });

  it('21 预留语音打分接口：FeynmanScorer 结果 → SqReviewInput（kind=feynman）可直接喂 applyReview', () => {
    const input = feynmanInputFromScore({ recallResult: 'partial', gapScore: 0.2 });
    expect(input).toEqual({ recallResult: 'partial', gapScore: 0.2, reviewMode: 'feynman', kind: 'feynman' });
    const u = applyReview(card({ storageStrength: 60, masteryLevel: 'basic' }), input, NOW);
    expect(u.gates.feynmanPassed).toBe(true);
  });
});

describe('SQ v2 · 知识串联 / 组块校验（relatedNodes 关联链）', () => {
  const chain = ['链传动', '齿轮传动', '蜗杆传动'];
  const feynmanDone = [h({ kind: 'feynman', reviewMode: 'feynman', recallResult: 'full', gapScore: 0 })];

  it('22 串联未通过：存储到 75 档但最近一次串联失败 → 只能封顶「基本掌握」，不允许标「熟练」', () => {
    const failedChain = [...feynmanDone, h({ kind: 'chain', reviewMode: 'interleaved', recallResult: 'forgotten', gapScore: 1 })];
    const before = card({ storageStrength: 80, masteryLevel: 'basic', relatedNodes: chain, reviewHistory: failedChain });
    // 直接推导：闸门不过 → 封顶 basic
    expect(deriveMastery(90, { feynmanPassed: true, chainPassed: false, chainRequired: true })).toBe('basic');
    expect(deriveMastery(90, { feynmanPassed: true, chainPassed: true, chainRequired: true })).toBe('proficient');
    expect(deriveMastery(90, { feynmanPassed: true, chainPassed: false, chainRequired: false })).toBe('proficient');
    // 本次复习全对：存储涨到 90+，但串联没过 → masteryAfter 仍是 basic，且间隔被闸门封顶 7 天
    const u = applyReview(cardWithInterval(4, { storageStrength: 80, retrievalStrength: 60, masteryLevel: 'basic', relatedNodes: chain, reviewHistory: feynmanDone }), { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(u.storageAfter).toBe(94);
    expect(u.masteryAfter).toBe('basic');
    expect(u.needsChain).toBe(true);
    expect(u.intervalDays).toBe(SQ_PENDING_GATE_INTERVAL_CAP); // round(4×(1.5+0.94))+1=11 → 封顶 7
    expect(before.masteryLevel).toBe('basic');
  });

  it('23 串联失败任务（只能背单点）：存储 −8、mastery 封顶基本掌握、间隔减半回队列', () => {
    const before = cardWithInterval(8, { storageStrength: 82, retrievalStrength: 60, masteryLevel: 'basic', relatedNodes: chain, reviewHistory: feynmanDone });
    expect(sqGateStatus(before).needsChain).toBe(true);
    const u = applyReview(before, { recallResult: 'forgotten', gapScore: 1, kind: 'chain' }, NOW);
    expect(u.storageAfter).toBe(74);
    expect(u.masteryAfter).toBe('basic');
    expect(u.gates.chainPassed).toBe(false);
    expect(u.needsChain).toBe(true);
    expect(u.intervalDays).toBe(4); // floor(8×0.5)
    expect(u.entry.kind).toBe('chain');
    expect(u.entry.reviewMode).toBe('interleaved');
    expect(u.note).toContain('串联未成组块');
    expect(chainPassedBy('partial', CHAIN_PASS_MAX_GAP)).toBe(true);
    expect(chainPassedBy('partial', CHAIN_PASS_MAX_GAP + 0.01)).toBe(false);
  });

  it('24 串联通过：费曼已过 + 串联通过 → 掌握「熟练」，不再挂费曼 / 串联徽标', () => {
    const before = cardWithInterval(7, { storageStrength: 80, retrievalStrength: 60, masteryLevel: 'basic', relatedNodes: chain, reviewHistory: feynmanDone });
    const u = applyReview(before, { recallResult: 'full', gapScore: 0, kind: 'chain' }, NOW);
    expect(u.storageAfter).toBe(88);
    expect(u.masteryAfter).toBe('proficient');
    expect(u.gates.feynmanPassed).toBe(true);
    expect(u.gates.chainPassed).toBe(true);
    expect(u.needsFeynman).toBe(false);
    expect(u.needsChain).toBe(false);
    expect(u.intervalDays).toBe(9); // max(prev+1=8, round(7×1.25)=9)
    // 费曼没过只过串联 → 仍是基本掌握
    const noFeynman = cardWithInterval(7, { storageStrength: 80, retrievalStrength: 60, masteryLevel: 'basic', relatedNodes: chain, reviewHistory: [h({ kind: 'chain', reviewMode: 'interleaved', recallResult: 'full', gapScore: 0 })] });
    const u2 = applyReview(noFeynman, { recallResult: 'full', reviewMode: 'recall' }, NOW);
    expect(u2.storageAfter).toBe(94);
    expect(u2.masteryAfter).toBe('basic');
    expect(u2.needsFeynman).toBe(true);
  });

  it('25 relatedNodes 少于 2 个（没有关联链）不要求串联', () => {
    const single = card({ storageStrength: 80, masteryLevel: 'basic', relatedNodes: ['链传动'], reviewHistory: feynmanDone });
    const g = sqGateStatus(single);
    expect(g.chainRequired).toBe(false);
    expect(g.needsChain).toBe(false);
    expect(deriveMastery(80, { feynmanPassed: true, chainPassed: false, chainRequired: false })).toBe('proficient');
  });

  it('26 关联链推导：同模块候选里挑出最相近的（链传动 → 齿轮传动 → 蜗杆传动 → 带传动），排除自己与无关项', () => {
    const rel = deriveRelatedNodes('链传动', ['液压泵', '齿轮传动', '蜗杆传动', '带传动', '键连接', '链传动', '  ']);
    expect(rel).toEqual(['链传动', '齿轮传动', '蜗杆传动', '带传动']);
    expect(deriveRelatedNodes('链传动', ['齿轮传动', '蜗杆传动'], 2)).toEqual(['链传动', '齿轮传动']);
    expect(deriveRelatedNodes('', ['齿轮传动'])).toEqual([]);
  });
});

describe('SQ v2 · 交错练习调度器（跨章节 / 跨题型混洗）', () => {
  const mk = (): SqQueueItem[] => {
    const out: SqQueueItem[] = [];
    for (let c = 0; c < 3; c++) {
      for (let t = 0; t < 3; t++) {
        out.push({
          id: `ch${c}-t${t}`,
          subject: 'machine',
          chapter: ['链传动', '齿轮传动', '蜗杆传动'][c],
          type: ['choice', 'judge', 'calc'][t],
          dueDate: '2026-12-27',
        });
      }
    }
    return out;
  };
  const chapterOf = (it: SqQueueItem) => it.chapter ?? '';
  const ids = (arr: SqQueueItem[]) => arr.map((x) => x.id).sort();

  it('27 强交错：9 题 3 章 → 相邻题不同章节；题目一个不多一个不少；不改入参', () => {
    const input = mk();
    const snapshot = JSON.stringify(input);
    const out = interleaveQueue(input, { strength: 'strong', seed: seedFromString('2026-12-27|machine') });
    expect(out).toHaveLength(9);
    expect(ids(out)).toEqual(ids(input));
    for (let i = 1; i < out.length; i++) {
      expect(chapterOf(out[i])).not.toBe(chapterOf(out[i - 1]));
    }
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('28 强交错里相邻题尽量不同题型（同桶换位）；不是按章节 / 题型原序平铺', () => {
    const out = interleaveQueue(mk(), { strength: 'strong', seed: 7 });
    // 输出不可能是原序（原序是 ch0 三连 / ch1 三连）
    expect(out.map((x) => x.id)).not.toEqual(mk().map((x) => x.id));
    // 相邻同题型的对数不超过 1（轮转 + 换位后应基本打散）
    let sameTypeAdj = 0;
    for (let i = 1; i < out.length; i++) if (out[i].type === out[i - 1].type) sameTypeAdj++;
    expect(sameTypeAdj).toBeLessThanOrEqual(1);
  });

  it('29 轻度交错：章节仍成块（块内相邻），块内打散题型；块序 / 块内顺序随种子可复现', () => {
    const out = interleaveQueue(mk(), { strength: 'light', seed: 3 });
    expect(ids(out)).toEqual(ids(mk()));
    expect(chapterOf(out[0])).toBe(chapterOf(out[1]));
    expect(chapterOf(out[1])).toBe(chapterOf(out[2]));
    expect(chapterOf(out[3])).toBe(chapterOf(out[4]));
    expect(chapterOf(out[6])).toBe(chapterOf(out[7]));
    // 只出现 2 次章节切换（3 个块）
    let switches = 0;
    for (let i = 1; i < out.length; i++) if (chapterOf(out[i]) !== chapterOf(out[i - 1])) switches++;
    expect(switches).toBe(2);
    // 同块内相邻不都是同题型（有别的题型可换时）
    expect(out[0].type === out[1].type && out[1].type === out[2].type).toBe(false);
    expect(interleaveQueue(mk(), { strength: 'light', seed: 3 }).map((x) => x.id)).toEqual(out.map((x) => x.id));
  });

  it('30 同种子结果一致（同一天同一学科队列稳定）；不同种子给出不同顺序；空 / 单题原样返回', () => {
    const a = interleaveQueue(mk(), { strength: 'strong', seed: 11 }).map((x) => x.id);
    const b = interleaveQueue(mk(), { strength: 'strong', seed: 11 }).map((x) => x.id);
    expect(a).toEqual(b);
    const seeds = [11, 12, 13, 14, 15].map((s) => interleaveQueue(mk(), { strength: 'strong', seed: s }).map((x) => x.id).join(','));
    expect(new Set(seeds).size).toBeGreaterThan(1);
    expect(interleaveQueue([], { strength: 'strong' })).toEqual([]);
    expect(interleaveQueue([{ id: 'x', chapter: 'a' }])).toEqual([{ id: 'x', chapter: 'a' }]);
  });

  it('31 章节量不均衡时仍先轮转（多的章节剩下的只能连续）；越早到期的章节桶排在前面', () => {
    const items: SqQueueItem[] = [
      { id: 'a1', chapter: 'A', type: 't1', dueDate: '2026-12-25' },
      { id: 'a2', chapter: 'A', type: 't2', dueDate: '2026-12-25' },
      { id: 'a3', chapter: 'A', type: 't3', dueDate: '2026-12-26' },
      { id: 'a4', chapter: 'A', type: 't1', dueDate: '2026-12-27' },
      { id: 'b1', chapter: 'B', type: 't1', dueDate: '2026-12-27' },
      { id: 'c1', chapter: 'C', type: 't2', dueDate: '2026-12-27' },
    ];
    const out = interleaveQueue(items, { strength: 'strong', seed: 5 });
    expect(out).toHaveLength(6);
    expect(ids(out)).toEqual(ids(items));
    // 前 3 题覆盖 3 个章节（轮转）
    expect(new Set(out.slice(0, 3).map(chapterOf)).size).toBe(3);
  });
});

describe('SQ v2 · 接入闭环护栏（store / 今日页 / 练习页源码接线）', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  it('32 store：到期队列走 interleaveQueue（按 settings.interleaveStrength 洗牌）；作答结算走 applyReview 写 reviewHistory / 强度 / 掌握度', () => {
    const store = read('src/state/store.ts');
    expect(store).toContain('interleaveQueue(items, { strength, seed: seedFromString(');
    expect(store).toContain('export function setInterleaveStrength(');
    expect(store).toContain('sq = applyReview(');
    expect(store).toContain('recallResult: recallFromAttempt(correct, item.usedHint, rating)');
    expect(store).toContain('reviewMode: reviewModeFor(s.kind, q.options.length)');
    expect(store).toContain("algorithmVersion: 'sq-v2' as const");
    expect(store).toContain('export function recordFeynmanResult(');
    expect(store).toContain('export function recordChainResult(');
    // 老数据迁移
    expect(store).toContain('normalizeSqCard(m) as Mistake');
  });

  it('33 今日页：到期行显示掌握等级 + 费曼复测 / 串联校验入口；有交错强度开关；关卡弹层调 store 的 recordFeynmanResult / recordChainResult', () => {
    const today = read('src/app/pages-today.tsx');
    expect(today).toContain('data-sq-mastery="1"');
    expect(today).toContain('data-sq-gate="feynman"');
    expect(today).toContain('data-sq-gate="chain"');
    expect(today).toContain('data-sq-interleave="1"');
    expect(today).toContain('onChange={(v) => setInterleaveStrength(v)}');
    expect(today).toContain('recordFeynmanResult(gate.mistakeId, { recallResult, gapScore })');
    expect(today).toContain('recordChainResult(gate.mistakeId, { recallResult, gapScore })');
    expect(today).toContain('sqGateStatus(m)');
  });

  it('34 练习页小结：到期复习小结显示掌握等级 / 召回档位 / 下次复习；侧栏显示掌握等级与下次复习时间', () => {
    const practice = read('src/app/pages-practice.tsx');
    expect(practice).toContain('data-sq-mastery="1"');
    expect(practice).toContain('data-sq-next-review="1"');
    expect(practice).toContain('掌握：{MASTERY_LABEL[o.masteryLevel]}');
    expect(practice).toContain('召回：{RECALL_LABEL[o.recallResult]}');
    expect(practice).toContain('流畅性错觉预警 · 下次加难');
    expect(practice).toContain('待费曼复测');
    expect(practice).toContain('待串联校验');
  });
});