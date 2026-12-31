/**
 * 纯 JS BM25 中文检索（plan §5.2 P1 / §v2.4-2）
 *
 * 首版不引入端侧嵌入模型；题库 7,694 题规模用 BM25 + 知识点映射即可覆盖（plan §5.2）。
 * 评分：标准 Okapi BM25（k1=1.5，b=0.75）；查询词与文档均走 tokenizeChinese。
 */

import { tokenizeChinese } from './tokenize';

export interface Bm25Hit {
  id: string;
  score: number;
}

interface Doc {
  id: string;
  tokens: string[];
}

export class Bm25Index {
  private docs: Doc[] = [];
  private df = new Map<string, number>();
  private postings = new Map<string, Map<number, number>>();
  private docLen: number[] = [];

  constructor(
    private readonly k1: number = 1.5,
    private readonly b: number = 0.75,
  ) {}

  get size(): number {
    return this.docs.length;
  }

  addDocument(id: string, text: string): void {
    const tokens = tokenizeChinese(text);
    const docIdx = this.docs.length;
    this.docs.push({ id, tokens });
    this.docLen.push(tokens.length);

    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const [term, n] of tf) {
      const post = this.postings.get(term) ?? new Map<number, number>();
      post.set(docIdx, n);
      this.postings.set(term, post);
      this.df.set(term, (this.df.get(term) ?? 0) + 1);
    }
  }

  private idf(term: string): number {
    const n = this.docs.length;
    const d = this.df.get(term) ?? 0;
    return Math.log(1 + (n - d + 0.5) / (d + 0.5));
  }

  private avgdl(): number {
    if (this.docLen.length === 0) return 0;
    return this.docLen.reduce((a, x) => a + x, 0) / this.docLen.length;
  }

  search(query: string, k: number = 3): Bm25Hit[] {
    const qTokens = tokenizeChinese(query);
    if (qTokens.length === 0 || this.docs.length === 0) return [];
    const avg = this.avgdl();

    const scores = new Map<number, number>();
    for (const term of qTokens) {
      const post = this.postings.get(term);
      if (!post) continue;
      const idf = this.idf(term);
      for (const [docIdx, tf] of post) {
        const dl = this.docLen[docIdx];
        const norm = 1 - this.b + (this.b * dl) / (avg || 1);
        const score = (idf * (tf * (this.k1 + 1))) / (tf + this.k1 * norm);
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + score);
      }
    }

    const hits: Bm25Hit[] = [...scores.entries()]
      .map(([docIdx, score]) => ({ id: this.docs[docIdx].id, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(0, k));
    return hits;
  }
}
