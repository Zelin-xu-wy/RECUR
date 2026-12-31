import { describe, expect, it } from 'vitest';
import {
  addDays,
  cstTimestamp,
  classifyAttempt,
  emptyCard,
  learningDay,
  schedule,
} from './schedule';
import type { ReviewCard } from './types';

const NOW = cstTimestamp(2026, 12, 25, 12, 0); // L = 2026-12-25
const L = '2026-12-25';
const day = (n: number) => addDays(L, n);
const at = (dayOffset: number, h = 10) => {
  const d = addDays(L, dayOffset);
  const [y, m, dd] = d.split('-').map(Number);
  return cstTimestamp(y, m, dd, h, 0);
};

function activeCard(patch: Partial<ReviewCard> = {}): ReviewCard {
  return { ...emptyCard(), status: 'active', confirmedDay: day(-1), dueDate: L, ...patch };
}

function confirmed(now = NOW): ReviewCard {
  return schedule(emptyCard(), { type: 'confirm' }, now).card;
}

describe('学习日与 00:00 边界（Asia/Shanghai 自然日）', () => {
  it('01 确认卡点 → active, streak=0, due=L+1, confirmedDay=L', () => {
    const res = schedule(emptyCard(), { type: 'confirm' }, NOW);
    expect(res.card.status).toBe('active');
    expect(res.card.streak).toBe(0);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.card.confirmedDay).toBe(L);
    expect(res.changed).toBe(true);
  });

  it('02 学习日 00:00 边界：23:59 仍属当天，00:00 进入新学习日', () => {
    expect(learningDay(cstTimestamp(2026, 12, 26, 23, 59))).toBe('2026-12-26');
    expect(learningDay(cstTimestamp(2026, 12, 27, 0, 0))).toBe('2026-12-27');
    // 凌晨时段不再回算前一天：00:00 起的任何时刻都属于当天
    expect(learningDay(cstTimestamp(2026, 12, 26, 0, 0))).toBe('2026-12-26');
    expect(learningDay(cstTimestamp(2026, 12, 26, 3, 59))).toBe('2026-12-26');
  });

  it('03 时区：UTC 15:59（= CST 23:59）属当天；UTC 16:00（= CST 次日 00:00）进入 L+1', () => {
    expect(learningDay(Date.UTC(2026, 11, 26, 15, 59))).toBe('2026-12-26');
    expect(learningDay(Date.UTC(2026, 11, 26, 16, 0))).toBe('2026-12-27');
  });

  it('04 确认当天首次同类题独立做对：streak 0→1，due=L+1（新学练习可计入当天）', () => {
    const card = confirmed();
    expect(card.dueDate).toBe(day(1));
    const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, NOW);
    expect(res.card.streak).toBe(1);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.card.lastStreakDay).toBe(L);
    expect(res.advanced).toBe(true);
  });

  it('05 同一学习日再次独立做对：不重复加分（demo：辅助→独立→独立 = streak=1）', () => {
    let card = confirmed();
    // 第 1 题：用提示后答对 → 辅助完成，streak 保持 0
    const a1 = schedule(card, { type: 'attempt', correct: true, usedHint: true, selfRating: 'sure', context: 'variant' }, NOW);
    card = a1.card;
    expect(a1.advanced).toBe(false);
    expect(card.streak).toBe(0);
    expect(card.dueDate).toBe(day(1));
    // 第 2 题：首次独立做对 → streak 0→1
    const a2 = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, NOW + 60_000);
    card = a2.card;
    expect(a2.advanced).toBe(true);
    expect(card.streak).toBe(1);
    expect(card.dueDate).toBe(day(1));
    // 第 3 题：同日独立做对 → 不变
    const a3 = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, NOW + 120_000);
    expect(a3.advanced).toBe(false);
    expect(a3.reason).toBe('same_day_extra');
    expect(a3.card.streak).toBe(1);
    expect(a3.card.dueDate).toBe(day(1));
    expect(a3.card.status).toBe('active');
  });

  it('06 独立做对 1→2：观察中，due=当日+3 天', () => {
    const card = activeCard({ streak: 1, dueDate: L, lastStreakDay: day(-1) });
    const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(res.card.streak).toBe(2);
    expect(res.card.dueDate).toBe(day(3));
    expect(res.card.status).toBe('active');
    expect(res.reason).toBe('advanced_to_2');
  });

  it('07 独立做对 2→3：已消灭，due=null', () => {
    const card = activeCard({ streak: 2, dueDate: L, lastStreakDay: day(-3) });
    const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(res.card.streak).toBe(3);
    expect(res.card.status).toBe('eliminated');
    expect(res.card.dueDate).toBeNull();
    expect(res.eliminated).toBe(true);
  });

  it('08 辅助完成（用提示后答对）：不计独立，streak 归 0，排下一学习日', () => {
    const card = activeCard({ streak: 1, dueDate: L, lastStreakDay: day(-1) });
    const res = schedule(card, { type: 'attempt', correct: true, usedHint: true, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(res.card.streak).toBe(0);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.advanced).toBe(false);
    expect(res.reason).toBe('assisted');
  });

  it('09 答对但自评“还犹豫”：按未稳处理，streak 归 0，不加 lapse', () => {
    const card = activeCard({ streak: 2, dueDate: L, lastStreakDay: day(-3), lapses: 1 });
    const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'unsure', context: 'due_review' }, NOW);
    expect(res.card.streak).toBe(0);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.card.lapses).toBe(1);
    expect(res.reason).toBe('self_unsure');
  });

  it('10 答对但自评“不会”与自评“还犹豫”同样不计独立', () => {
    const card = activeCard({ streak: 1, dueDate: L, lastStreakDay: day(-1) });
    const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'no', context: 'due_review' }, NOW);
    expect(res.card.streak).toBe(0);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.card.lapses).toBe(0);
  });

  it('11 答错：streak 归 0，lapses+1，排下一学习日', () => {
    const card = activeCard({ streak: 2, dueDate: L, lastStreakDay: day(-3), lapses: 1 });
    const res = schedule(card, { type: 'attempt', correct: false, usedHint: false, selfRating: 'no', context: 'due_review' }, NOW);
    expect(res.card.streak).toBe(0);
    expect(res.card.lapses).toBe(2);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.reason).toBe('incorrect_lapse');
  });

  it('12 今日已推进后再次答错 / 用提示：不把当天已得进度清零', () => {
    const card = activeCard({ streak: 1, dueDate: day(1), lastStreakDay: L, lapses: 0 });
    const wrong = schedule(card, { type: 'attempt', correct: false, usedHint: false, selfRating: 'no', context: 'variant' }, NOW + 5000);
    expect(wrong.changed).toBe(false);
    expect(wrong.card.streak).toBe(1);
    expect(wrong.card.lapses).toBe(0);
    expect(wrong.card.dueDate).toBe(day(1));
    const hinted = schedule(card, { type: 'attempt', correct: true, usedHint: true, selfRating: 'sure', context: 'variant' }, NOW + 9000);
    expect(hinted.card.streak).toBe(1);
    expect(hinted.card.dueDate).toBe(day(1));
  });

  it('13 跳过：1 次只记次数仍留今日；连续 2 次顺延 1 天，进度不变', () => {
    const card = activeCard({ streak: 1, dueDate: L, lastStreakDay: day(-1) });
    const s1 = schedule(card, { type: 'skip' }, NOW);
    expect(s1.card.dueDate).toBe(L);
    expect(s1.card.streak).toBe(1);
    expect(s1.card.skipCount).toBe(1);
    const s2 = schedule(s1.card, { type: 'skip' }, NOW + 60_000);
    expect(s2.card.dueDate).toBe(day(1));
    expect(s2.card.streak).toBe(1);
    expect(s2.card.skipCount).toBe(0);
  });

  it('14 重新挑战（重开已消灭）：active, streak=0, due=L+1，保留历史 lapse', () => {
    const card = activeCard({ streak: 3, status: 'eliminated', dueDate: null, lastStreakDay: day(-3), lapses: 2 });
    const res = schedule(card, { type: 'reopen' }, NOW);
    expect(res.card.status).toBe('active');
    expect(res.card.streak).toBe(0);
    expect(res.card.dueDate).toBe(day(1));
    expect(res.card.lastStreakDay).toBeNull();
    expect(res.card.lapses).toBe(2);
    // 非已消灭不可重开
    const noop = schedule(activeCard(), { type: 'reopen' }, NOW);
    expect(noop.changed).toBe(false);
  });

  it('15 提前练习（extra / capture_recheck / 未到期）：只记作答，不推进掌握', () => {
    const card = activeCard({ streak: 1, dueDate: day(2), lastStreakDay: day(-1) });
    for (const context of ['extra', 'capture_recheck'] as const) {
      const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context }, NOW);
      expect(res.advanced).toBe(false);
      expect(res.card.streak).toBe(1);
      expect(res.card.dueDate).toBe(day(2));
    }
    // 到期复习上下文但还没到期 → 同样不推进
    const early = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(early.advanced).toBe(false);
    expect(early.card.streak).toBe(1);
  });

  it('16 编辑卡点：只改卡点内容，不改变排期字段（Q1=A）', () => {
    const card = activeCard({ streak: 2, dueDate: day(3), lastStreakDay: day(-3), lapses: 1 });
    const res = schedule(card, { type: 'edit_barrier' }, NOW);
    expect(res.changed).toBe(false);
    expect(res.card).toEqual(card);
  });

  it('17 未确认草稿的作答/跳过不改变排期', () => {
    const draft = emptyCard();
    const a = schedule(draft, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, NOW);
    expect(a.changed).toBe(false);
    expect(a.card.status).toBe('needs_confirmation');
    const sk = schedule(draft, { type: 'skip' }, NOW);
    expect(sk.card.dueDate).toBeNull();
  });

  it('18 答对判定派生：只有“答对 + 未用提示 + 真会了”才是独立做对', () => {
    expect(classifyAttempt(true, false, 'sure')).toBe('independent');
    expect(classifyAttempt(true, true, 'sure')).toBe('assisted');
    expect(classifyAttempt(true, false, 'unsure')).toBe('assisted');
    expect(classifyAttempt(true, false, 'no')).toBe('assisted');
    expect(classifyAttempt(false, false, 'sure')).toBe('incorrect');
    expect(classifyAttempt(false, true, 'sure')).toBe('incorrect');
  });

  it('19 连续 3 个不同学习日各独立做对 1 次 → 已消灭（跨日回放）', () => {
    let card = confirmed(at(-7, 20));
    const d1 = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, at(-7));
    card = d1.card;
    expect(card.streak).toBe(1);
    expect(card.dueDate).toBe(day(-6));
    const d2 = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, at(-6));
    card = d2.card;
    expect(card.streak).toBe(2);
    expect(card.dueDate).toBe(day(-3));
    // 还没到期（day -5）提前做不推进
    const early = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, at(-5));
    expect(early.advanced).toBe(false);
    const d3 = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, at(-3));
    expect(d3.card.status).toBe('eliminated');
    expect(d3.card.streak).toBe(3);
    expect(d3.card.dueDate).toBeNull();
  });

  it('20 同一天只是“多做了几道”不会提前消灭（一晚连刷三道仍为 streak=1）', () => {
    let card = confirmed();
    for (let i = 0; i < 5; i += 1) {
      const res = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, NOW + i * 1000);
      card = res.card;
    }
    expect(card.status).toBe('active');
    expect(card.streak).toBe(1);
  });

  it('21 辅助完成之后，同一天再独立做对仍可拿到当天 1 次进度', () => {
    let card = confirmed();
    const assisted = schedule(card, { type: 'attempt', correct: true, usedHint: true, selfRating: 'sure', context: 'variant' }, NOW);
    card = assisted.card;
    expect(card.streak).toBe(0);
    const indep = schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'variant' }, NOW + 10_000);
    expect(indep.card.streak).toBe(1);
    expect(indep.card.dueDate).toBe(day(1));
  });

  it('22 纯函数：不修改传入的 card 对象', () => {
    const card = activeCard({ streak: 1, dueDate: L, lastStreakDay: day(-1) });
    const snapshot = JSON.stringify(card);
    schedule(card, { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(JSON.stringify(card)).toBe(snapshot);
  });
});