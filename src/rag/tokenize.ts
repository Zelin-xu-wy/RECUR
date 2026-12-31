/**
 * 中文 BM25 分词（plan §v2.4-2：不用空白分词，字符 bigram 可叠 unigram）
 *
 * 规则：
 *   - NFKC 归一化 + 小写；
 *   - 连续 CJK 字符：逐字 unigram + 相邻字符 bigram；
 *   - 连续拉丁字母 / 数字：整段作为一个词 token；
 *   - 标点、空白、符号丢弃；
 *   - 纯英文 / 数字题面同样可检索（与现有 kpName / tags 关键词映射衔接）。
 */

const CJK = /[㐀-䶿一-鿿豈-﫿]/;

function isCjk(ch: string): boolean {
  return CJK.test(ch);
}

/** 归一化后切分：返回 token 数组（保留顺序，bigram 紧随其单字） */
export function tokenizeChinese(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const tokens: string[] = [];
  let latinRun = '';

  const flushLatin = () => {
    if (latinRun.length > 0) {
      tokens.push(latinRun);
      latinRun = '';
    }
  };

  const cjkSeq: string[] = [];
  const flushCjk = () => {
    if (cjkSeq.length === 0) return;
    for (let i = 0; i < cjkSeq.length; i += 1) {
      tokens.push(cjkSeq[i]);
      if (i + 1 < cjkSeq.length) tokens.push(cjkSeq[i] + cjkSeq[i + 1]);
    }
    cjkSeq.length = 0;
  };

  for (const raw of normalized) {
    if (/[a-z0-9]/.test(raw)) {
      flushCjk();
      latinRun += raw;
    } else if (isCjk(raw)) {
      flushLatin();
      cjkSeq.push(raw);
    } else {
      flushCjk();
      flushLatin();
    }
  }
  flushCjk();
  flushLatin();
  return tokens;
}
