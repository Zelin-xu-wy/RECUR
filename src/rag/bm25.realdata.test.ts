import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Bm25Index } from './bm25';

const BANK = join(process.cwd(), 'public/content/banks/machine.json');

interface RawQuestion {
  id: string;
  stem: string;
  kpName?: string;
  explanation?: string;
}

function load(): RawQuestion[] {
  const raw = JSON.parse(readFileSync(BANK, 'utf8')) as { questions: RawQuestion[] };
  return raw.questions;
}

describe('BM25 真实题库冒烟（机械基础 600 题）', () => {
  it('题库就位时：知识点查询召回相关真题，不跨主题乱序', () => {
    if (!existsSync(BANK)) return;
    const qs = load();
    const idx = new Bm25Index();
    for (const q of qs) {
      idx.addDocument(q.id, [q.stem, q.kpName ?? '', q.explanation ?? ''].join(' '));
    }
    expect(idx.size).toBe(600);

    const worm = idx.search('蜗杆传动 自锁 导程角 效率', 3);
    expect(worm.length).toBeGreaterThan(0);
    const wormDoc = qs.find((q) => q.id === worm[0].id);
    expect(wormDoc?.stem).toContain('蜗杆');

    const key = idx.search('平键 连接 工作表面', 3);
    expect(key.length).toBeGreaterThan(0);
    for (const hit of key) {
      const doc = qs.find((q) => q.id === hit.id);
      expect(doc?.stem).toContain('键');
    }
  });
});
