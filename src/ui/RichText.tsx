import { useMemo } from 'react';
import katex from 'katex';
import type { ReactNode } from 'react';

/**
 * 富文本 + LaTeX 渲染：支持四种定界符——
 *   $$...$$ / \[...\]  块级；$...$ / \(...\)  行内。
 * 真实题库（数学/物理/英语/语文）统一使用 \( \) 与 \[ \]，原型早期夹具用 $ $，两者都兼容。
 * 渲染为 KaTeX HTML；无外链资源（KaTeX 字体随构建打包）。
 */
const TOKEN = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g;

function renderTex(tex: string, displayMode: boolean, key: string): ReactNode {
  return (
    <span
      key={key}
      className={displayMode ? 'katex-block' : 'katex-inline'}
      dangerouslySetInnerHTML={{
        __html: katex.renderToString(tex, { displayMode, throwOnError: false, strict: 'ignore' }),
      }}
    />
  );
}

export function renderRichText(input: string, opts: { blockDisplay?: boolean } = {}): ReactNode[] {
  const nodes: ReactNode[] = [];
  if (!input) return nodes;
  const segments = input.split(TOKEN);
  let key = 0;
  for (const seg of segments) {
    if (!seg) continue;
    if (seg.startsWith('$$') && seg.endsWith('$$') && seg.length > 4) {
      nodes.push(renderTex(seg.slice(2, -2).trim(), true, `k${key++}`));
      continue;
    }
    if (seg.startsWith('\\[') && seg.endsWith('\\]') && seg.length > 4) {
      nodes.push(renderTex(seg.slice(2, -2).trim(), true, `k${key++}`));
      continue;
    }
    if (seg.startsWith('\\(') && seg.endsWith('\\)') && seg.length > 4) {
      nodes.push(renderTex(seg.slice(2, -2).trim(), false, `k${key++}`));
      continue;
    }
    if (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2) {
      nodes.push(renderTex(seg.slice(1, -1).trim(), false, `k${key++}`));
      continue;
    }
    const lines = seg.split('\n');
    lines.forEach((line, i) => {
      if (i > 0) nodes.push(<br key={`br${key++}`} />);
      if (line) nodes.push(<span key={`t${key++}`}>{line}</span>);
    });
  }
  void opts;
  return nodes;
}

export function MathText({ text, className }: { text: string; className?: string }) {
  const nodes = useMemo(() => renderRichText(text), [text]);
  return <span className={className ? `math-text ${className}` : 'math-text'}>{nodes}</span>;
}

/**
 * 题目行标题：用真实题干 stemMd 走 KaTeX 渲染（列表里不再显示被剥掉 LaTeX 的纯文本摘要）。
 * 无 stemMd 时退回 titleText。
 */
export function QuestionTitle({ q, className, fallback = '（题目）' }: { q?: { stemMd?: string; titleText?: string } | null; className?: string; fallback?: string }) {
  const text = q?.stemMd?.trim();
  if (!text) return <div className={className}>{q?.titleText ?? fallback}</div>;
  return (
    <div className={className}>
      <MathText text={text} />
    </div>
  );
}

/** 纯文本摘要（去 LaTeX 定界符与命令，用于 aria-label / 搜索） */
export function plainText(md: string): string {
  return md
    .replace(/\\[\(\)\[\]]/g, ' ')
    .replace(/\$\$?/g, '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}^_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}