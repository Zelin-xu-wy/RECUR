import { describe, expect, it } from 'vitest';
import {
  AI_DIAGNOSIS,
  M01_BATCH_1,
  M01_BATCH_2,
  QUESTION_BANK,
  buildInitialState,
  kpName,
} from './fixtures';
import { cstTimestamp, learningDay } from './schedule';
import { statusLabel } from './types';
import type { Question } from './types';

const NOW = cstTimestamp(2026, 12, 25, 12, 0);
const L = learningDay(NOW); // 2026-12-25

function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i += 1) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

function optText(qid: string, key: string): string {
  return QUESTION_BANK[qid].options.find((o) => o.key === key)?.textMd ?? '';
}

describe('夹具答案核对（独立重算，不照抄题干）', () => {
  it('M-01 二项式：C(6,3)·2^3 = 160 → B', () => {
    const value = comb(6, 3) * 2 ** 3;
    expect(value).toBe(160);
    expect(QUESTION_BANK['q-m01'].answerKey).toBe('B');
    expect(optText('q-m01', 'B')).toContain('160');
    expect(optText('q-m01', 'B')).not.toContain('120');
  });

  it('M-02 复数：(2-4i)/(1+i) = -1-3i，共轭 -1+3i → B', () => {
    // (a+bi)/(c+di) = ((ac+bd) + (bc-ad)i) / (c^2+d^2)
    const a = 2, b = -4, c = 1, d = 1;
    const den = c * c + d * d;
    const re = (a * c + b * d) / den;
    const im = (b * c - a * d) / den;
    expect(re).toBe(-1);
    expect(im).toBe(-3);
    const conj = `${re}${im * -1 >= 0 ? '+' : ''}${im * -1}i`; // -1+3i
    expect(conj).toBe('-1+3i');
    expect(QUESTION_BANK['q-m02'].answerKey).toBe('B');
    expect(optText('q-m02', 'B')).toBe('$-1+3i$');
  });

  it('M-03 圆柱体积：π·(4/2)^2·3 = 12π → B', () => {
    const r = 4 / 2;
    const v = r * r * 3;
    expect(v).toBe(12);
    expect(QUESTION_BANK['q-m03'].answerKey).toBe('B');
    expect(optText('q-m03', 'B')).toContain('12\\pi');
  });

  it('M-04 一元二次方程：x²-5x+6=0 两根之和 = -b/a = 5 → A', () => {
    const a = 1, b = -5, c = 6;
    expect(-b / a).toBe(5);
    // 求根公式验证：2 与 3
    const disc = Math.sqrt(b * b - 4 * a * c);
    const r1 = (-b + disc) / (2 * a);
    const r2 = (-b - disc) / (2 * a);
    expect(r1 + r2).toBe(5);
    expect(QUESTION_BANK['q-m04'].answerKey).toBe('A');
    expect(optText('q-m04', 'A')).toBe('$5$');
  });

  it('M-05 椭圆：c²=25-9=16，c=4，焦距 2c=8 → C', () => {
    const c = Math.sqrt(25 - 9);
    expect(c).toBe(4);
    expect(2 * c).toBe(8);
    expect(QUESTION_BANK['q-m05'].answerKey).toBe('C');
    expect(optText('q-m05', 'C')).toBe('$8$');
  });

  it('M-06 三角函数：sin30° + cos60° = 1/2 + 1/2 = 1 → C', () => {
    const value = Math.sin(Math.PI / 6) + Math.cos(Math.PI / 3);
    expect(value).toBeCloseTo(1, 10);
    expect(QUESTION_BANK['q-m06'].answerKey).toBe('C');
    expect(optText('q-m06', 'C')).toBe('$1$');
  });

  it('批次 1 同类题：V1 40(B)、V2 160x³(C)、V3 -160(A)', () => {
    expect(M01_BATCH_1).toEqual(['q-m01-v1', 'q-m01-v2', 'q-m01-v3']);
    expect(comb(5, 2) * 2 ** 2).toBe(40);
    expect(QUESTION_BANK['q-m01-v1'].answerKey).toBe('B');
    expect(optText('q-m01-v1', 'B')).toContain('40');

    expect(comb(6, 3) * 2 ** 3).toBe(160);
    expect(QUESTION_BANK['q-m01-v2'].answerKey).toBe('C');
    expect(optText('q-m01-v2', 'C')).toBe('$160x^3$');
    expect(QUESTION_BANK['q-m01-v2'].changeAxis).toBe('表征迁移');

    expect(comb(6, 3) * (-2) ** 3).toBe(-160);
    expect(QUESTION_BANK['q-m01-v3'].answerKey).toBe('A');
    expect(optText('q-m01-v3', 'A')).toBe('$-160$');
  });

  it('批次 2 额外练习：V4 24(C)、V5 40(B)、V6 220(D)', () => {
    expect(M01_BATCH_2).toEqual(['q-m01-v4', 'q-m01-v5', 'q-m01-v6']);
    expect(comb(4, 2) * 2 ** 2).toBe(24);
    expect(QUESTION_BANK['q-m01-v4'].answerKey).toBe('C');
    expect(optText('q-m01-v4', 'C')).toBe('$24$');

    expect(comb(5, 3) * 2 ** (5 - 3)).toBe(40);
    expect(QUESTION_BANK['q-m01-v5'].answerKey).toBe('B');
    expect(optText('q-m01-v5', 'B')).toBe('$40$');

    expect(comb(6, 2) * 2 ** 2 + comb(6, 3) * 2 ** 3).toBe(220);
    expect(QUESTION_BANK['q-m01-v6'].answerKey).toBe('D');
    expect(optText('q-m01-v6', 'D')).toBe('$220$');
  });

  it('全部题目结构完整：4 个选项、答案在选项内、三级提示、解析非空', () => {
    for (const question of Object.values(QUESTION_BANK) as Question[]) {
      expect(question.options).toHaveLength(4);
      expect(question.options.map((o) => o.key)).toEqual(['A', 'B', 'C', 'D']);
      expect(question.options.some((o) => o.key === question.answerKey)).toBe(true);
      expect(question.hints).toHaveLength(3);
      expect(question.explanationMd.length).toBeGreaterThanOrEqual(2);
      expect(question.stemMd.length).toBeGreaterThan(4);
      expect(question.demo).toBe(true);
    }
  });

  it('考点 id 都能映射到 6 个虚构知识分组', () => {
    for (const question of Object.values(QUESTION_BANK)) {
      expect(kpName(question.kpId)).not.toBe('未分组');
    }
    expect(Object.keys(AI_DIAGNOSIS).length).toBeGreaterThanOrEqual(2);
  });
});

describe('初始夹具状态（相对学习日 L 动态推导）', () => {
  const { mistakes } = buildInitialState(NOW);
  const byId = Object.fromEntries(mistakes.map((m) => [m.id, m]));

  it('初始错题本 5 条：M-02 / M-03 / M-04 / M-05 / M-06；M-01 不在初始列表', () => {
    expect(mistakes.map((m) => m.id)).toEqual(['M-02', 'M-03', 'M-04', 'M-05', 'M-06']);
    expect(byId['M-01']).toBeUndefined();
    expect(L).toBe('2026-12-25');
  });

  it('今日待确认 1 条（M-03），今日到期 2 条（M-02、M-04）', () => {
    const pending = mistakes.filter((m) => m.status === 'needs_confirmation');
    const due = mistakes.filter((m) => m.status === 'active' && m.dueDate !== null && m.dueDate <= L);
    expect(pending.map((m) => m.id)).toEqual(['M-03']);
    expect(due.map((m) => m.id).sort()).toEqual(['M-02', 'M-04']);
    expect(byId['M-03'].dueDate).toBeNull();
    expect(byId['M-03'].cause).toBeNull();
    expect(byId['M-03'].barrierText).toBe('');
    expect(byId['M-03'].questionConfirmed).toBe(true);
  });

  it('M-02 观察中：streak=2、due=L、lastStreakDay=L-3；M-04 待消灭：streak=1、due=L、lastStreakDay=L-1', () => {
    expect(statusLabel(byId['M-02'])).toBe('观察中');
    expect(byId['M-02'].streak).toBe(2);
    expect(byId['M-02'].dueDate).toBe('2026-12-25');
    expect(byId['M-02'].lastStreakDay).toBe('2026-12-22');
    expect(byId['M-02'].lapses).toBe(1);

    expect(statusLabel(byId['M-04'])).toBe('待消灭');
    expect(byId['M-04'].streak).toBe(1);
    expect(byId['M-04'].dueDate).toBe('2026-12-25');
    expect(byId['M-04'].lastStreakDay).toBe('2026-12-24');
  });

  it('M-05 已消灭：streak=3、due=null、lastStreakDay=L-3；M-06 待消灭未到期：due=L+1', () => {
    expect(statusLabel(byId['M-05'])).toBe('已消灭');
    expect(byId['M-05'].streak).toBe(3);
    expect(byId['M-05'].dueDate).toBeNull();
    expect(byId['M-05'].lastStreakDay).toBe('2026-12-22');

    expect(statusLabel(byId['M-06'])).toBe('待消灭');
    expect(byId['M-06'].streak).toBe(1);
    expect(byId['M-06'].dueDate).toBe('2026-12-26');
  });

  it('M-02 今日到期复习独立做对 → streak 3、已消灭；M-04 → streak 2、观察中、due=L+3', async () => {
    const { schedule, addDays } = await import('./schedule');
    const r2 = schedule(byId['M-02'], { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(r2.card.status).toBe('eliminated');
    expect(r2.card.streak).toBe(3);
    const r4 = schedule(byId['M-04'], { type: 'attempt', correct: true, usedHint: false, selfRating: 'sure', context: 'due_review' }, NOW);
    expect(r4.card.status).toBe('active');
    expect(r4.card.streak).toBe(2);
    expect(r4.card.dueDate).toBe(addDays(L, 3));
    expect(statusLabel({ status: r4.card.status, streak: r4.card.streak })).toBe('观察中');
  });

  it('夹具日期随 now 平移：换一天重新生成仍是“今日到期 2、待确认 1”', () => {
    const other = cstTimestamp(2027, 1, 10, 8, 0);
    const L2 = '2027-01-10';
    const s = buildInitialState(other).mistakes;
    const due = s.filter((m) => m.status === 'active' && m.dueDate !== null && m.dueDate <= L2);
    expect(due.map((m) => m.id).sort()).toEqual(['M-02', 'M-04']);
    expect(s.find((m) => m.id === 'M-06')?.dueDate).toBe('2027-01-11');
    expect(s.find((m) => m.id === 'M-05')?.lastStreakDay).toBe('2027-01-07');
  });

  it('自然日 00:00 换天：00:30 已属新学习日（不再按 04:00 回算前一天）', () => {
    const early = cstTimestamp(2026, 12, 26, 0, 30);
    expect(learningDay(early)).toBe('2026-12-26');
    const s = buildInitialState(early).mistakes;
    // 学习日 L=2026-12-26，今日到期 M-02/M-04 的 due 即 L
    expect(s.find((m) => m.id === 'M-02')?.dueDate).toBe('2026-12-26');
    const prev = cstTimestamp(2026, 12, 25, 23, 59);
    expect(learningDay(prev)).toBe('2026-12-25');
    expect(buildInitialState(prev).mistakes.find((m) => m.id === 'M-02')?.dueDate).toBe('2026-12-25');
  });
});