import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 口径一致性护栏（2026-12-27 云端批次）：
 * 「材料题 .q-passage 默认折叠 → 点展开全文」这一口径必须在 源码 / 回归断言 / 两份文档 里保持一致；
 * 「回顾 / 已提交」只读标识的文案也要在练习页里存在（U1-04）。
 * 只读文件文本，不跑浏览器。
 */
const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('口径契约 · 材料题默认折叠（A9 / 1.2.0-9）', () => {
  const practice = read('src/app/pages-practice.tsx');

  it('源码：PassagePanel 的折叠开关默认 false（默认折叠）且按钮文案为 展开全文 / 收起材料', () => {
    expect(practice).toMatch(/function PassagePanel[\s\S]{0,400}const \[open, setOpen\] = useState\(false\);/);
    expect(practice).toContain("'收起材料' : '展开全文'");
    expect(practice).toContain('data-passage-toggle="1"');
    expect(practice).toContain('data-q-passage="1"');
  });

  it('源码：展开/收起交互由 data-passage-toggle 与 is-open 控制（开源暂存版已剔除私有真机回归脚本）', () => {
    const practiceSrc = read('src/app/pages-practice.tsx');
    expect(practiceSrc).toContain('data-passage-toggle="1"');
    expect(practiceSrc).toContain('is-open');
  });
});

describe('文案契约 · U1-04 已提交 / 回顾只读标识', () => {
  const practice = read('src/app/pages-practice.tsx');

  it('顶栏有状态徽标，两档措辞区分「待自评」与「回顾只读」', () => {
    expect(practice).toContain('data-practice-state-chip="1"');
    expect(practice).toContain('已作答 · 回顾（只读）');
    expect(practice).toContain('已提交 · 待自评（不可改答案）');
  });

  it('页面根节点带 data-practice-state（answering / submitted / review），供真机回归与走查断言', () => {
    expect(practice).toContain("data-practice-state={submitted ? (finalized ? 'review' : 'submitted') : 'answering'}");
  });

  it('手写板锁定提示与「提交后锁定」断言口径一致（含后缀说明）', () => {
    const board = read('src/ui/HandwritingBoard.tsx');
    expect(board).toContain('本题已提交，手写板已锁定（手写图见下方作答区）');
    expect(board).toContain('data-ink-locked={disabled ? \'1\' : \'0\'}');
  });
});

describe('口径契约 · 笔迹平滑 U1-07 与原生压感桥', () => {
  const board = read('src/ui/HandwritingBoard.tsx');

  it('redraw 走 smoothStroke(final=true)，过程中按 final=false 前缀稳定点列增量描边，收笔先 redraw 再 commit', () => {
    expect(board).toContain("import { PRESSURE_MAX, SMOOTH_SUBSTEPS, segWidth, smoothStroke, normalizePoint, sameInkPoint, type InkPt } from './ink-geom'");
    expect(board).toContain('smoothStroke(s.pts, true, SMOOTH_SUBSTEPS)');
    expect(board).toContain('const interim = smoothStroke(d.stroke.pts, false, SMOOTH_SUBSTEPS)');
    expect(board).toContain('paintSegments(d.stroke, interim, d.painted)');
    expect(board).toMatch(/redraw\(\);\s*\n\s*commit\(\);/);
    // 不再保留旧的逐段直线 paintStroke
    expect(board).not.toContain('const paintStroke = useCallback');
  });

  it('原生压感桥：安装 __recurPenPush 并在 pen 的 down / move 里优先读 nativePen.read()，日志带 ps 来源', () => {
    expect(board).toContain("import { installNativePenBridge, nativePen } from './ink-native-pressure'");
    expect(board).toContain('installNativePenBridge()');
    expect(board).toContain('nativePen.read(now)');
    expect(board).toContain("ps: nativeP != null ? 'native' : 'webview'");
    // 探针文案保持原格式（真机断言依赖）
    expect(board).toContain('输入：pen · raw ${Math.round(probe.pr * PRESSURE_MAX)}/${PRESSURE_MAX} · ${Math.round(probe.pr * 100)}%');
  });
});