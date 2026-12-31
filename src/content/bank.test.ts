import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  SUBJECTS,
  expandPassageSelection,
  filterQuestions,
  isPracticeable,
  isStudyable,
  kpNameOf,
  matchQuestionKp,
  normalizeBank,
  passageRowTitle,
  pickFallbackVariants,
  pickWithPassageGroups,
  pickVariants,
  questionNoRange,
  toAppQuestion,
  type BankQuestion,
  type SubjectKey,
} from './bank';

const FILES: Record<SubjectKey, string> = {
  math: 'math.json',
  physics: 'physics.json',
  machine: 'machine.json',
  english: 'english.json',
  chinese: 'chinese.json',
};

function load(subject: SubjectKey): BankQuestion[] {
  const raw = JSON.parse(
 readFileSync(join(process.cwd(), 'public/content/banks', FILES[subject]), 'utf8'),
  );
  return normalizeBank(subject, raw);
}

const MATH = load('math');

describe('真实题库适配层', () => {
  it('数学规范化后为 1934 题，关键字段齐全', () => {
    expect(MATH.length).toBe(1934);
  });

  it('各科题量与 SUBJECTS 清单一致', () => {
  for (const meta of SUBJECTS) {
      const list = load(meta.key);
      expect(list.length).toBe(meta.count);
      for (const q of list) {
        expect(q.uid.startsWith(`${meta.key}:`)).toBe(true);
        expect(q.stem.trim().length).toBeGreaterThan(0);
        expect(q.topic.trim().length).toBeGreaterThan(0);
        expect(q.module.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('isPracticeable 仅保留有标准字母答案且选项 ≥2 的客观题', () => {
    const practiceable = MATH.filter(isPracticeable);
    expect(practiceable.length).toBeGreaterThan(0);
    for (const q of practiceable) {
      expect(q.answerKey != null).toBe(true);
      expect(q.options.length).toBeGreaterThanOrEqual(2);
    }
    const nonObjective = MATH.filter((q) => !isPracticeable(q));
    expect(nonObjective.every((q) => q.answerKey == null || q.options.length < 2)).toBe(true);
  });

  it('pickVariants 避开原题、全部可客观判分，且同 topic 优先排在前面', () => {
    const seed = MATH.find(isPracticeable) ?? MATH[0];
    const variants = pickVariants(MATH, seed, 3);
    expect(variants.length).toBeGreaterThan(0);
    expect(variants.length).toBeLessThanOrEqual(3);
    for (const v of variants) {
      expect(v.uid).not.toBe(seed.uid);
      expect(isPracticeable(v)).toBe(true);
    }
    // 同 topic 命中的题优先于不同 topic 的题（排序单调性）
    const firstDifferent = variants.findIndex((v) => v.topic !== seed.topic);
    if (firstDifferent > 0) {
      for (let i = 0; i < firstDifferent; i += 1) {
        expect(variants[i].topic).toBe(seed.topic);
      }
    }
  });

  it('toAppQuestion 正确映射真题字段，demo=false', () => {
    const bq = MATH.find(isPracticeable) ?? MATH[0];
    const q = toAppQuestion(bq, { origin: 'user_original' });
    expect(q.bankUid).toBe(bq.uid);
    expect(q.subject).toBe(bq.subject);
    expect(q.topic).toBe(bq.topic);
    expect(q.module).toBe(bq.module);
    expect(q.paperTitle).toBe(bq.paperTitle);
    expect(q.origin).toBe('user_original');
    expect(q.demo).toBe(false);
    expect(q.kpId).toBe(bq.blockId);
    expect(q.typeLabel).toBe(bq.typeLabel);
  });

  it('matchQuestionKp：AI 知识点名映射到题库现有 topic/模块，绝不返回 unknown', () => {
    const stem = '已知集合 A = {1, 2, 3}，B = {2, 3, 4}，则 A ∩ B = （ ）';
    const options = ['{2}', '{1, 2, 3}', '{3}', '{1, 2, 3, 4}'];
    // ① AI 给「集合的交集运算」→ 命中题库更精确的 topic「集合的交集」（长词优先）
    const byAi = matchQuestionKp('math', { knowledge: '集合的交集运算', stem, options }, MATH);
    expect(byAi).not.toBeNull();
    expect(byAi?.topic).toBe('集合的交集');
    expect(byAi?.module).toBe('代数');
    expect(byAi?.kpId).toBe('kp:代数');
    expect(byAi?.by).toBe('ai');
    // ② AI 只给叫法不同的词「公共元素」→ AI 名对不上，靠题干里的「集合」关键词命中
    const byKw = matchQuestionKp('math', { knowledge: '公共元素', stem, options }, MATH);
    expect(byKw?.topic).toBe('集合');
    expect(byKw?.by).toBe('keyword');
    // ③ 完全无关的题干 → null（调用方显示「未归类知识点」，不显示题干原文）
    const none = matchQuestionKp('math', { knowledge: '量子隧穿', stem: '下列说法正确的是（　）', options: ['甲', '乙', '丙', '丁'] }, MATH);
    expect(none).toBeNull();
    // ④ 题库里没有的 kp id 不会被当成 kp 名
    expect(kpNameOf('math.unknown')).toBeNull();
    expect(kpNameOf('kp:代数')).toBe('代数');
  });

  it('pickFallbackVariants：收题同类题按 同知识点 → 同模块 → 同学科 兜底，至少 1 道且全部可练', () => {
    const byTopic = pickFallbackVariants(MATH, { topic: '集合的交集', module: '代数', stem: '已知集合 A = {1, 2, 3}，B = {2, 3, 4}，则 A ∩ B = （ ）' }, 2);
    expect(byTopic.basis).toBe('topic');
    expect(byTopic.list[0].basis).toBe('topic');
    expect(byTopic.list.length).toBeGreaterThanOrEqual(1);
    expect(byTopic.list.length).toBeLessThanOrEqual(2);
    expect(byTopic.list.every((x) => isPracticeable(x.q) && (x.basis === 'topic' || x.basis === 'module'))).toBe(true);
    // 同知识点不够 2 道时，用同模块题目补齐（并逐道带 basis）
    const byModule = pickFallbackVariants(MATH, { topic: '不存在知识点的名字', module: '三角', stem: '某个任意题干' }, 2);
    expect(byModule.basis).toBe('module');
    expect(byModule.list.length).toBe(2);
    expect(byModule.list.every((x) => x.q.module === '三角' && x.basis === 'module' && isPracticeable(x.q))).toBe(true);
    // 模块也没有 → 同学科任意可练题
    const bySubject = pickFallbackVariants(MATH, { topic: '未知A', module: '未知模块B', stem: '任意题干' }, 2);
    expect(bySubject.basis).toBe('subject');
    expect(bySubject.list.length).toBe(2);
    expect(bySubject.list.every((x) => x.basis === 'subject' && isPracticeable(x.q))).toBe(true);
  });

  it('filterQuestions 按模块与关键词筛选', () => {
    const onlyAlgebra = filterQuestions(MATH, { module: '代数' });
    expect(onlyAlgebra.length).toBeGreaterThan(0);
    expect(onlyAlgebra.every((q) => q.module === '代数')).toBe(true);

    const seed = MATH[0];
    const term = seed.topic.trim().split(/\s+/).filter(Boolean)[0];
    if (term) {
      const byKeyword = filterQuestions(MATH, { q: term });
      expect(byKeyword.length).toBeGreaterThan(0);
      for (const q of byKeyword) {
        const hay = `${q.paperTitle} ${q.module} ${q.topic} ${q.kps.join(' ')} ${q.stem}`.toLowerCase();
        expect(hay.includes(term.toLowerCase())).toBe(true);
      }
    }
  });
});

/* ---------------- 1.2.0-9 材料题整篇成套 + 1.2.0-10 整章专练（全题型可入卷） ---------------- */

describe('1.2.0-9 材料题（整篇成套）', () => {
  const ENGLISH = load('english');
  const CHINESE = load('chinese');

  it('英语阅读 / 七选五 / 完形按篇分组：同篇同 passageKey，且每组可练', () => {
    for (const t of ['reading_choice', 'dialogue_completion', 'cloze']) {
      const list = ENGLISH.filter((q) => q.type === t);
      expect(list.length).toBeGreaterThan(0);
      expect(list.every((q) => q.passage.length > 0)).toBe(true);
      const groups = new Map<string, number>();
      for (const q of list) groups.set(q.passageKey, (groups.get(q.passageKey) ?? 0) + 1);
      expect([...groups.keys()].every((k) => k.startsWith('eng:'))).toBe(true);
      // 同组题干数 ≥2 的篇占多数（整篇不是单题）
      const multi = [...groups.values()].filter((n) => n >= 2).length;
      expect(multi).toBeGreaterThan(50);
    }
  });

  it('英语七选五：选项 A–G 的答案字母（E/F/G）也是有效答案（不再被误判为非客观题）', () => {
    const seven = ENGLISH.filter((q) => q.type === 'dialogue_completion' && q.options.length >= 6);
    expect(seven.length).toBeGreaterThan(200);
    const graders = seven.filter((q) => q.answerKey != null);
    expect(graders.length).toBe(seven.length);
    expect(graders.some((q) => !['A', 'B', 'C', 'D'].includes(q.answerKey as string))).toBe(true);
  });

  it('英语短文改错 / 书面表达有参考答案 → 可入卷（写答案自评）', () => {
    for (const t of ['error_correction', 'writing']) {
      const list = ENGLISH.filter((q) => q.type === t);
      expect(list.length).toBeGreaterThan(0);
      expect(list.every((q) => q.options.length === 0 && q.answer.trim().length > 0)).toBe(true);
      expect(list.filter(isStudyable).length).toBe(list.length);
    }
  });

  it('语文文言文整篇 10 题全单选可练；现代文组内可入卷数 = 单选 + 判断 + 有答案的填空/简答/翻译', () => {
    const wen = CHINESE.filter((q) => q.passageKey === 'chn:P-ZT-2011-WEN');
    expect(wen.length).toBeGreaterThanOrEqual(10);
    expect(wen.every(isPracticeable)).toBe(true);
    const xd = CHINESE.filter((q) => q.passageKey === 'chn:P-ZT-2023-XD');
    expect(xd.length).toBe(7);
    const inPaper = xd.filter(isStudyable);
    expect(inPaper.length).toBeGreaterThanOrEqual(2);
    // 多选题（答案 A、E 这种）不进卷
    expect(xd.filter((q) => q.type === '多项选择题').every((q) => !isStudyable(q))).toBe(true);
  });

  it('语文判断题（原卷 answer=A/B）补成 A 正确 / B 错误 两个选项，可自动判分', () => {
    const judges = CHINESE.filter((q) => q.type === '判断题');
    expect(judges.length).toBe(231);
    expect(judges.every((q) => q.options.length === 2 && q.options[0].text === '正确' && q.answerKey != null)).toBe(true);
    expect(judges.some((q) => q.answerKey === 'A')).toBe(true);
    expect(judges.some((q) => q.answerKey === 'B')).toBe(true);
  });

  it('pickWithPassageGroups：抽中的材料题整篇一起入选（不拆篇），普通题单题抽', () => {
    const pool = ENGLISH.filter(isPracticeable);
    const picked = pickWithPassageGroups(pool, 20, () => 0.42);
    expect(picked.length).toBeGreaterThanOrEqual(20);
    const byUid = new Map(pool.map((q) => [q.uid, q] as const));
    const keyCount = new Map<string, number>();
    for (const u of picked) {
      const q = byUid.get(u);
      expect(q).toBeTruthy();
      if (q?.passageKey) keyCount.set(q.passageKey, (keyCount.get(q.passageKey) ?? 0) + 1);
    }
    // 已入选的每一篇，其组内可练小题全部在 picked 里（整篇）
    for (const [k, n] of keyCount) {
      const total = pool.filter((q) => q.passageKey === k).length;
      expect(n).toBe(total);
    }
    expect(new Set(picked).size).toBe(picked.length);
  });

  it('expandPassageSelection：勾到同篇任一小题 → 整篇可入卷小题一起带入（按题库顺序）', () => {
    const group = ENGLISH.filter((q) => q.passageKey.startsWith('eng:SY1:reading_choice:'));
    const firstGroup = [...new Set(group.map((q) => q.passageKey))].slice(0, 1).flatMap((k) => group.filter((q) => q.passageKey === k));
    expect(firstGroup.length).toBeGreaterThanOrEqual(2);
    const out = expandPassageSelection([firstGroup[1].uid], ENGLISH);
    const expectUids = ENGLISH.filter((q) => q.passageKey === firstGroup[0].passageKey && isStudyable(q)).map((q) => q.uid);
    expect(out).toEqual(expectUids);
    expect(out.length).toBeGreaterThan(1);
  });

  it('材料题列表行标题 / 题号区间', () => {
    const g = ENGLISH.filter((q) => q.passageKey.startsWith('eng:SY1:reading_choice:') && q.questionNo != null);
    if (g.length > 0) {
      const title = passageRowTitle(g);
      expect(title).toContain('阅读理解');
      expect(title).toMatch(/第\d+–?\d*题/);
      expect(title).toContain(`${g.length}题`);
      expect(questionNoRange(g)).toMatch(/^第\d+–\d+题$|^第\d+题$/);
    }
  });

  it('toAppQuestion 把 passage / passageKey / questionNo 带进练习链路', () => {
    const q = ENGLISH.find((x) => x.passageKey.startsWith('eng:SY1:reading_choice:') && x.passage.length > 200);
    expect(q).toBeTruthy();
    const aq = toAppQuestion(q as BankQuestion);
    expect(aq.passage).toBe(q?.passage);
    expect(aq.passageKey).toBe(q?.passageKey);
    expect(aq.questionNo).toBe(q?.questionNo);
  });
});

describe('1.2.0-10 整章专练：机械基础 第十四章 液压传动 132 题全可入卷', () => {
  const MACHINE = load('machine');
  const ch14 = MACHINE.filter((q) => q.chapterNo === 14);

  it('第十四章 液压传动 = 132 题，且 132 题全部可入卷（单选 31 + 判断 14 + 填空 18 + 简答 29 + 计算 40）', () => {
    expect(ch14.length).toBe(132);
    expect(ch14.every((q) => q.chapter === '第十四章 液压传动')).toBe(true);
    expect(ch14.filter(isStudyable).length).toBe(132);
    const byType = new Map<string, number>();
    for (const q of ch14) byType.set(q.type, (byType.get(q.type) ?? 0) + 1);
    expect(Object.fromEntries(byType)).toEqual({ choice: 31, judge: 14, fill: 18, short: 29, calc: 40 });
    // 自动判分的（有选项有字母答案）：单选 + 判断 = 45；其余 87 道写答案后对照参考答案自评
    expect(ch14.filter(isPracticeable).length).toBe(45);
  });

  it('机械基础判断题补成 正确 / 错误 两个选项，答案与布尔值一致', () => {
    const judges = MACHINE.filter((q) => q.type === 'judge');
    expect(judges.length).toBe(90);
    for (const q of judges) {
      expect(q.options.map((o) => o.text)).toEqual(['正确', '错误']);
      expect(q.answerKey === 'A' || q.answerKey === 'B').toBe(true);
    }
  });

  it('第十四章按来源筛选：真题 45 题（单选 15 + 判断/填空/简答/计算 30，全部可入卷）', () => {
    const zhenti = ch14.filter((q) => q.sourceType === '真题');
    expect(zhenti.length).toBe(45);
    expect(zhenti.every(isStudyable)).toBe(true);
    // 知识点 13 个以上（kpName 去重）
    expect(new Set(ch14.map((q) => q.topic)).size).toBeGreaterThanOrEqual(13);
  });

  it('全科可入卷总量：只是多了主观题，原本的客观题口径（isPracticeable）不变', () => {
    const MATH = load('math');
    expect(MATH.filter(isPracticeable).length).toBe(814);
    expect(MATH.filter(isStudyable).length).toBe(1934);
  });
});
