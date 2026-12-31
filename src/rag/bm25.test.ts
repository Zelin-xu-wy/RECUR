import { describe, expect, it } from 'vitest';
import { Bm25Index } from './bm25';
import { tokenizeChinese } from './tokenize';

const DOCS: Array<[string, string]> = [
  ['machine-key', '平键连接由两侧面工作，对中性好，用于轴与轮毂的周向固定'],
  ['machine-worm', '蜗杆传动自锁条件为导程角不大于5度，导程角大则效率高'],
  ['machine-gear', '直齿圆柱齿轮外啮合转向相反，内啮合转向相同'],
  ['math-linear', '一次函数 y 等于 ax 加 b，图像为直线'],
  ['physics-newton', '牛顿第二定律 F 等于质量乘以加速度，方向与合力一致'],
];

function build() {
  const idx = new Bm25Index();
  for (const [id, text] of DOCS) idx.addDocument(id, text);
  return idx;
}

describe('中文 bigram 分词', () => {
  it('CJK 逐字 unigram + 相邻 bigram，拉丁词整段保留，标点丢弃', () => {
    const toks = tokenizeChinese('平键连接, Q4_K_M');
    expect(toks).toContain('平');
    expect(toks).toContain('键');
    expect(toks).toContain('平键');
    expect(toks).toContain('键连');
    expect(toks).toContain('连接');
    expect(toks).toContain('q4');
    expect(toks).not.toContain(',');
  });

  it('空文本返回空数组', () => {
    expect(tokenizeChinese('   ，。！')).toEqual([]);
  });
});

describe('BM25 机械基础真题检索', () => {
  it('题干关键词命中对应真题且排在最前', () => {
    const idx = build();
    const hits = idx.search('平键连接 侧面 工作', 3);
    expect(hits[0].id).toBe('machine-key');
  });

  it('蜗杆自锁 / 导程角命中蜗杆传动题', () => {
    const idx = build();
    const hits = idx.search('蜗杆 自锁 导程角 效率', 3);
    expect(hits[0].id).toBe('machine-worm');
  });

  it('跨科目不串：数学函数题不抢机械基础命中', () => {
    const idx = build();
    const hits = idx.search('齿轮 啮合 转向', 3);
    expect(hits[0].id).toBe('machine-gear');
    expect(hits.map((h) => h.id)).not.toContain('math-linear');
  });

  it('空查询 / 空索引返回空数组', () => {
    expect(build().search('   ')).toEqual([]);
    expect(new Bm25Index().search('平键')).toEqual([]);
  });

  it('分数随相关度单调（命中词越多分越高）', () => {
    const idx = build();
    const tight = idx.search('平键 连接 侧面 对中性', 1)[0];
    const loose = idx.search('蜗杆', 1)[0];
    expect(tight.score).toBeGreaterThan(loose.score);
  });
});
