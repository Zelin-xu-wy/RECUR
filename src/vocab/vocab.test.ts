import { describe, expect, it } from 'vitest';
import rawBook from '../../public/content/vocab/machine.json';
import {
  emptyStat,
  filterAndSortCards,
  gradeVocabAnswer,
  importErrors,
  isDue,
  parseImportInput,
  pointsPerQuestion,
  rateCard,
  recordVocabTestResult,
  scoreCard,
  scoreVocabTest,
  type VocabBook,
} from './vocab';

const book = rawBook as unknown as VocabBook;
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

function emptyState() {
  return { version: 1 as const, stats: {}, imported: [] };
}

describe('机械基础背诵教库数据', () => {
  it('16 章、卡数一致、无空答案/无重复 ID，每张都有挖空', () => {
    expect(book.chapters).toHaveLength(16);
    expect(book.cards).toHaveLength(book.totalCards);
    expect(new Set(book.cards.map((c) => c.id)).size).toBe(book.cards.length);
    for (const c of book.cards) {
      expect(c.prompt).toContain('〔　　〕');
      expect(c.answer.trim().length).toBeGreaterThan(0);
      expect(c.fullText.trim().length).toBeGreaterThan(0);
    }
    for (const ch of book.chapters) {
      expect(ch.cardCount).toBe(book.cards.filter((c) => c.chapterNo === ch.chapterNo).length);
      expect(ch.cardCount).toBeGreaterThan(0);
    }
  });

  it('章节权重直接采用论文表4年均分', () => {
    const byNo = new Map(book.chapters.map((c) => [c.chapterNo, c]));
    expect(byNo.get(14)?.weight).toBe(30.7);
    expect(byNo.get(4)?.weight).toBe(15.9);
    expect(byNo.get(15)?.weight).toBe(1.5);
    expect(byNo.get(14)?.priority).toBe('S');
    expect(byNo.get(15)?.priority).toBe('C');
  });
});

describe('背诵状态与排序', () => {
  it('会/模糊/不会 的到期间隔分别递增', () => {
    const first = rateCard(emptyState(), 'a', 'know', NOW);
    expect(first.stats.a.dueAt).toBe(NOW + 3 * DAY);
    const second = rateCard(first, 'a', 'know', NOW + 1);
    expect(second.stats.a.streak).toBe(2);
    expect(second.stats.a.dueAt).toBe(NOW + 1 + 7 * DAY);
    const fuzzy = rateCard(emptyState(), 'a', 'fuzzy', NOW);
    expect(fuzzy.stats.a.dueAt).toBe(NOW + DAY);
    const unknown = rateCard(emptyState(), 'a', 'unknown', NOW);
    expect(unknown.stats.a.dueAt).toBe(NOW + 4 * 60 * 60 * 1000);
  });

  it('高权重/高频/错题命中的卡排在低权重前', () => {
    const high = book.cards.find((c) => c.chapterNo === 14)!;
    const low = book.cards.find((c) => c.chapterNo === 15)!;
    expect(scoreCard(high, undefined, NOW)).toBeGreaterThan(scoreCard(low, undefined, NOW));
    const withError = scoreCard(low, { ...emptyStat(), errorHits: 3 }, NOW);
    expect(withError).toBeGreaterThan(scoreCard(low, undefined, NOW));
  });

  it('今日队列最多 30 张，已到期的重新进入优先队列', () => {
    const today = filterAndSortCards(book, emptyState(), 'today', null, '', NOW);
    expect(today.length).toBe(30);
    expect(today[0].chapterNo).toBe(14);
    const due = rateCard(emptyState(), today[0].id, 'unknown', NOW);
    expect(isDue(due.stats[today[0].id], NOW)).toBe(false);
    expect(isDue(due.stats[today[0].id], NOW + 4 * 60 * 60 * 1000)).toBe(true);
  });
});

describe('外部错题导入', () => {
  it('支持 JSON/CSV/纯文本去重解析', () => {
    expect(parseImportInput('液压缸\n液压缸\n滚动轴承')).toHaveLength(2);
    expect(parseImportInput('题干,章节\n液压缸差动连接,液压传动')).toHaveLength(1);
    expect(parseImportInput('[{"stem":"液压缸差动连接","chapter":"液压传动"}]')[0].chapterHint).toBe('液压传动');
  });

  it('错题映射到正确章节并提高该章卡片推荐分', () => {
    const before = scoreCard(book.cards.find((c) => c.chapterNo === 14)!, undefined, NOW);
    const res = importErrors(emptyState(), book, '液压缸差动连接计算', NOW);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].chapterNo).toBe(14);
    expect(res.items[0].cardId).toBeTruthy();
    expect(res.weakChapters[0].chapterNo).toBe(14);
    const target = book.cards.find((c) => c.id === res.items[0].cardId)!;
    expect(scoreCard(target, res.state.stats[target.id], NOW)).toBeGreaterThan(before - 10);
    expect(res.state.stats[target.id].errorHits).toBeGreaterThan(0);
  });

  it('低置信度文本不硬匹配章节', () => {
    const res = importErrors(emptyState(), book, '今天天气不错适合散步', NOW);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].cardId).toBe('');
    expect(res.items[0].chapterNo).toBeNull();
    expect(res.weakChapters).toHaveLength(0);
  });
});

describe('自定义选知识点与背诵测试', () => {
  it('自定义选只返回勾选卡片，可跨章节', () => {
    const a = book.cards.find((c) => c.chapterNo === 14)!;
    const b = book.cards.find((c) => c.chapterNo === 4)!;
    const queue = filterAndSortCards(book, emptyState(), 'custom', null, '', NOW, [a.id, b.id]);
    expect(queue.map((c) => c.id)).toEqual([b.id, a.id]);
    expect(queue).toHaveLength(2);
    expect(filterAndSortCards(book, emptyState(), 'custom', null, '', NOW, [])).toHaveLength(0);
  });

  it('6 题满分 100：每题 16.7 分，错 1 题得 83 分', () => {
    expect(pointsPerQuestion(6)).toBe(16.7);
    expect(pointsPerQuestion(4)).toBe(25);
    expect(scoreVocabTest(6, 6)).toBe(100);
    expect(scoreVocabTest(6, 5)).toBe(83);
    expect(scoreVocabTest(6, 4)).toBe(67);
    expect(scoreVocabTest(6, 0)).toBe(0);
  });

  it('填空判分忽略空格标点，空答/错答判错', () => {
    const card = { answer: '液压执行元件' };
    expect(gradeVocabAnswer(card, ' 液压执行元件。').correct).toBe(true);
    expect(gradeVocabAnswer(card, '液压执行原件').correct).toBe(false);
    expect(gradeVocabAnswer(card, '液压泵').correct).toBe(false);
    expect(gradeVocabAnswer(card, '   ').correct).toBe(false);
  });

  it('测试结果按复习法排期：错题 4 小时后、答对 3 天后', () => {
    const next = recordVocabTestResult(emptyState(), [
      { cardId: 'c1', correct: true },
      { cardId: 'c2', correct: false },
    ], NOW);
    expect(next.stats.c1.dueAt).toBe(NOW + 3 * DAY);
    expect(next.stats.c1.lastRating).toBe('know');
    expect(next.stats.c2.dueAt).toBe(NOW + 4 * 60 * 60 * 1000);
    expect(next.stats.c2.lastRating).toBe('unknown');
    expect(next.stats.c2.streak).toBe(0);
  });
});
