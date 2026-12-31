/**
 * RECUR· 虚构演示夹具（全部虚构 · 动态学习日）
 * 契约：docs/contracts/domain.md §6 与 tests/fixtures/README.md
 * 注意：本文件内所有题目、姓名、统计均为原型虚构数据，未引用任何真实错题档案或试卷。
 * 日期全部由运行时 now 推导（Asia/Shanghai，00:00 学习日 · 自然日换天），不写死日历日。
 */
import type { Attempt, KnowledgePoint, Mistake, MistakeEvent, OptionKey, Question } from './types';
import { addDays, learningDay, schedule, emptyCard } from './schedule';

export const KP_LIST: KnowledgePoint[] = [
  { id: 'math.binomial', name: '二项式定理', chapter: '计数原理', order: 1 },
  { id: 'math.complex', name: '复数', chapter: '复数', order: 2 },
  { id: 'math.solid.cylinder', name: '圆柱的体积', chapter: '立体几何', order: 3 },
  { id: 'math.function.quadratic', name: '一元二次方程', chapter: '函数与方程', order: 4 },
  { id: 'math.analytic.ellipse', name: '椭圆', chapter: '解析几何', order: 5 },
  { id: 'math.trig.values', name: '特殊角的三角函数值', chapter: '三角函数', order: 6 },
];

export function kpName(id: string): string {
  return KP_LIST.find((k) => k.id === id)?.name ?? '未分组';
}

export function kpChapter(id: string): string {
  return KP_LIST.find((k) => k.id === id)?.chapter ?? '未分组';
}

function q(question: Question): Question {
  return question;
}

/* ------------------------------------------------------------------ *
 * 题目夹具（答案推导见 tests/fixtures/README.md；均由测试自动重算核对）
 * ------------------------------------------------------------------ */

const M01: Question = q({
  id: 'q-m01',
  titleText: '在 (1+2x)^6 展开式中，x^3 项的系数是？',
  stemMd: '在 $(1+2x)^6$ 展开式中，$x^3$ 项的系数是（　　）',
  options: [
    { key: 'A', textMd: '$120$' },
    { key: 'B', textMd: '$160$' },
    { key: 'C', textMd: '$240$' },
    { key: 'D', textMd: '$320$' },
  ],
  answerKey: 'B',
  answerMd: 'B（$160$）',
  explanationMd: [
    '写出通项：$T_{r+1}=C_6^r\\cdot 1^{6-r}\\cdot(2x)^r=C_6^r\\cdot 2^r\\cdot x^r$。',
    '要求 $x^3$ 项的系数，令 $r=3$：$C_6^3\\cdot 2^3=20\\times 8=160$。',
    '所以 $x^3$ 项的系数是 $160$，选 B。',
  ],
  pitfall: '二项式系数 $C_6^3=20$ 只是系数的一部分，别忘了乘 $2^3=8$。',
  hints: [
    '先把通项写出来：$T_{r+1}=C_6^r\\cdot 2^r x^r$，看清 $x$ 的指数在哪里。',
    '要求 $x^3$ 的系数，就是令 $r=3$，只看这一项。',
    '代入算 $C_6^3\\times 2^3=20\\times 8$，注意 2 的幂不能漏。',
  ],
  difficulty: '标准',
  changeAxis: '原题',
  kpId: 'math.binomial',
  origin: 'user_original',
  validated: true,
  demo: true,
});

const M02: Question = q({
  id: 'q-m02',
  titleText: '已知复数 z 满足 z(1+i)=2-4i，则 z 的共轭复数是？',
  stemMd: '已知复数 $z$ 满足 $z(1+i)=2-4i$，则 $\\bar z=$（　　）',
  options: [
    { key: 'A', textMd: '$-1-3i$' },
    { key: 'B', textMd: '$-1+3i$' },
    { key: 'C', textMd: '$1-3i$' },
    { key: 'D', textMd: '$1+3i$' },
  ],
  answerKey: 'B',
  answerMd: 'B（$-1+3i$）',
  explanationMd: [
    '两边同除以 $1+i$：$z=\\dfrac{2-4i}{1+i}$。',
    '分子分母同乘 $(1-i)$：$z=\\dfrac{(2-4i)(1-i)}{(1+i)(1-i)}=\\dfrac{-2-6i}{2}=-1-3i$。',
    '共轭复数虚部要变号：$\\bar z=-1+3i$，选 B。',
  ],
  pitfall: '最后一步是“共轭”：$-3i$ 的共轭是 $+3i$，只改虚部符号。',
  hints: [
    '先把 $z$ 单独解出来：两边同时除以 $1+i$。',
    '分母实数化：分子分母同乘 $1-i$，分母变成 $2$。',
    '算出 $z=-1-3i$ 后，题目问的是共轭 $\\bar z$，虚部要变号。',
  ],
  difficulty: '基础',
  changeAxis: '原题',
  kpId: 'math.complex',
  origin: 'user_original',
  validated: true,
  demo: true,
});

const M03: Question = q({
  id: 'q-m03',
  titleText: '圆柱底面直径为 4、高为 3，它的体积是？',
  stemMd: '圆柱底面直径为 $4$、高为 $3$，它的体积是（　　）',
  options: [
    { key: 'A', textMd: '$6\\pi$' },
    { key: 'B', textMd: '$12\\pi$' },
    { key: 'C', textMd: '$24\\pi$' },
    { key: 'D', textMd: '$48\\pi$' },
  ],
  answerKey: 'B',
  answerMd: 'B（$12\\pi$）',
  explanationMd: [
    '题目给的是直径，先求半径：$r=4\\div 2=2$。',
    '圆柱体积 $V=\\pi r^2 h=\\pi\\times 2^2\\times 3=12\\pi$。',
    '选 B。',
  ],
  pitfall: '直径 4 不能直接当半径；先除以 2，再平方。',
  hints: [
    '先想体积公式：$V=\\pi r^2 h$，缺的是半径。',
    '条件给的是直径 $4$，半径应该是 $2$。',
    '代入 $r=2,\\ h=3$：$\\pi\\times 4\\times 3$。',
  ],
  difficulty: '基础',
  changeAxis: '原题',
  kpId: 'math.solid.cylinder',
  origin: 'user_original',
  validated: true,
  demo: true,
});

const M04: Question = q({
  id: 'q-m04',
  titleText: '方程 x²-5x+6=0 的两根之和为？',
  stemMd: '方程 $x^2-5x+6=0$ 的两根之和为（　　）',
  options: [
    { key: 'A', textMd: '$5$' },
    { key: 'B', textMd: '$-5$' },
    { key: 'C', textMd: '$6$' },
    { key: 'D', textMd: '$-6$' },
  ],
  answerKey: 'A',
  answerMd: 'A（$5$）',
  explanationMd: [
    '由根与系数的关系：$x_1+x_2=-\\dfrac{b}{a}=-\\dfrac{-5}{1}=5$。',
    '也可以直接因式分解：$(x-2)(x-3)=0$，两根是 $2$ 和 $3$，$2+3=5$。',
    '选 A。',
  ],
  pitfall: '两根之和是 $-\\dfrac{b}{a}$，两根之积才是 $\\dfrac{c}{a}$；别把 6 当成和。',
  hints: [
    '先看 $x^2-5x+6=0$ 的 $a,b,c$ 分别是多少。',
    '两根之和用 $-b/a$，两根之积用 $c/a$。',
    '也可以因式分解成 $(x-2)(x-3)=0$，把两根加起来。',
  ],
  difficulty: '基础',
  changeAxis: '原题',
  kpId: 'math.function.quadratic',
  origin: 'user_original',
  validated: true,
  demo: true,
});

const M05: Question = q({
  id: 'q-m05',
  titleText: '椭圆 x²/25 + y²/9 = 1 的焦距为？',
  stemMd: '椭圆 $\\dfrac{x^2}{25}+\\dfrac{y^2}{9}=1$ 的焦距为（　　）',
  options: [
    { key: 'A', textMd: '$4$' },
    { key: 'B', textMd: '$6$' },
    { key: 'C', textMd: '$8$' },
    { key: 'D', textMd: '$10$' },
  ],
  answerKey: 'C',
  answerMd: 'C（$8$）',
  explanationMd: [
    '由方程得 $a^2=25$，$b^2=9$，焦点在 $x$ 轴上。',
    '$c^2=a^2-b^2=25-9=16$，所以 $c=4$。',
    '焦距是 $2c=8$，选 C。',
  ],
  pitfall: '焦距是 $2c$，不是 $c$；选项里的 $4$ 就是只算到 $c$ 的陷阱。',
  hints: [
    '先看椭圆标准方程里 $a^2$ 和 $b^2$ 分别对应哪个数。',
    '焦点在 $x$ 轴上时，$c^2=a^2-b^2$。',
    '题目问“焦距”，最后别忘了乘 2。',
  ],
  difficulty: '基础',
  changeAxis: '原题',
  kpId: 'math.analytic.ellipse',
  origin: 'user_original',
  validated: true,
  demo: true,
});

const M06: Question = q({
  id: 'q-m06',
  titleText: 'sin30° + cos60° = ？',
  stemMd: '$\\sin 30^\\circ+\\cos 60^\\circ=$（　　）',
  options: [
    { key: 'A', textMd: '$0$' },
    { key: 'B', textMd: '$\\dfrac{1}{2}$' },
    { key: 'C', textMd: '$1$' },
    { key: 'D', textMd: '$\\dfrac{\\sqrt{3}}{2}$' },
  ],
  answerKey: 'C',
  answerMd: 'C（$1$）',
  explanationMd: [
    '$\\sin 30^\\circ=\\dfrac{1}{2}$，$\\cos 60^\\circ=\\dfrac{1}{2}$。',
    '$\\dfrac{1}{2}+\\dfrac{1}{2}=1$，选 C。',
  ],
  pitfall: '$\\cos 60^\\circ$ 也等于 $\\frac{1}{2}$，别和 $\\cos 30^\\circ=\\frac{\\sqrt{3}}{2}$ 弄混。',
  hints: [
    '把两个特殊角的值分别写出来。',
    '$\\sin 30^\\circ$ 和 $\\cos 60^\\circ$ 是一对相等的值。',
    '它们都等于 $\\frac{1}{2}$，加起来就是答案。',
  ],
  difficulty: '基础',
  changeAxis: '原题',
  kpId: 'math.trig.values',
  origin: 'user_original',
  validated: true,
  demo: true,
});

/* ------------------------------------------------------------------ *
 * M-01 同类题：批次 1（3 道 · 近迁移 / 表征迁移 / 变式迁移）
 * ------------------------------------------------------------------ */

const V1: Question = q({
  id: 'q-m01-v1',
  titleText: '在 (1+2x)^5 展开式中，x^2 项的系数是？',
  stemMd: '在 $(1+2x)^5$ 展开式中，$x^2$ 项的系数是（　　）',
  options: [
    { key: 'A', textMd: '$10$' },
    { key: 'B', textMd: '$40$' },
    { key: 'C', textMd: '$80$' },
    { key: 'D', textMd: '$20$' },
  ],
  answerKey: 'B',
  answerMd: 'B（$40$）',
  explanationMd: [
    '通项 $T_{r+1}=C_5^r\\cdot 2^r\\cdot x^r$。',
    '令 $r=2$：$C_5^2\\cdot 2^2=10\\times 4=40$。',
    '选 B。',
  ],
  pitfall: '系数同样要乘 $2^r$，不是只写 $C_5^2$。',
  hints: [
    '和原题一样，先写通项。',
    '这里是 5 次方、求 $x^2$ 项，所以 $r=2$。',
    '$C_5^2=10$，再乘 $2^2=4$。',
  ],
  difficulty: '基础',
  changeAxis: '近迁移',
  kpId: 'math.binomial',
  origin: 'ai_variant',
  validated: true,
  demo: true,
});

const V2: Question = q({
  id: 'q-m01-v2',
  titleText: '(1+2x)^6 展开式中，含 x^3 的项是？',
  stemMd: '$(1+2x)^6$ 展开式中，含 $x^3$ 的项是（　　）',
  options: [
    { key: 'A', textMd: '$96x^3$' },
    { key: 'B', textMd: '$120x^3$' },
    { key: 'C', textMd: '$160x^3$' },
    { key: 'D', textMd: '$240x^3$' },
  ],
  answerKey: 'C',
  answerMd: 'C（$160x^3$）',
  explanationMd: [
    '含 $x^3$ 的项就是通项取 $r=3$：$C_6^3(2x)^3=20\\times 8x^3=160x^3$。',
    '这题问的是“项”，不是“系数”，答案要带上 $x^3$。',
    '选 C。',
  ],
  pitfall: '问“项”要带 $x^3$；问“系数”只取数字部分。',
  hints: [
    '注意这题问的是“项”，不是“系数”。',
    '先按原题的方法算出 $x^3$ 的系数。',
    '把系数和 $x^3$ 一起写出来。',
  ],
  difficulty: '标准',
  changeAxis: '表征迁移',
  kpId: 'math.binomial',
  origin: 'ai_variant',
  validated: true,
  demo: true,
});

const V3: Question = q({
  id: 'q-m01-v3',
  titleText: '在 (1-2x)^6 展开式中，x^3 项的系数是？',
  stemMd: '在 $(1-2x)^6$ 展开式中，$x^3$ 项的系数是（　　）',
  options: [
    { key: 'A', textMd: '$-160$' },
    { key: 'B', textMd: '$160$' },
    { key: 'C', textMd: '$-120$' },
    { key: 'D', textMd: '$120$' },
  ],
  answerKey: 'A',
  answerMd: 'A（$-160$）',
  explanationMd: [
    '通项 $T_{r+1}=C_6^r\\cdot(-2x)^r=C_6^r\\cdot(-2)^r\\cdot x^r$。',
    '令 $r=3$：$C_6^3\\cdot(-2)^3=20\\times(-8)=-160$。',
    '选 A。',
  ],
  pitfall: '负号也跟着乘方：$(-2)^3=-8$，不能只算 $20\\times 8$。',
  hints: [
    '和原题只差一个负号，先把通项里的 $(-2)^r$ 写清楚。',
    '令 $r=3$，注意 $(-2)^3$ 的符号。',
    '$20\\times(-8)=-160$。',
  ],
  difficulty: '标准',
  changeAxis: '变式迁移',
  kpId: 'math.binomial',
  origin: 'ai_variant',
  validated: true,
  demo: true,
});

/* ------------------------------------------------------------------ *
 * M-01 同类题：批次 2（再练一道 · extra，不推进进度）
 * ------------------------------------------------------------------ */

const V4: Question = q({
  id: 'q-m01-v4',
  titleText: '在 (1+2x)^4 展开式中，x^2 项的系数是？',
  stemMd: '在 $(1+2x)^4$ 展开式中，$x^2$ 项的系数是（　　）',
  options: [
    { key: 'A', textMd: '$6$' },
    { key: 'B', textMd: '$12$' },
    { key: 'C', textMd: '$24$' },
    { key: 'D', textMd: '$48$' },
  ],
  answerKey: 'C',
  answerMd: 'C（$24$）',
  explanationMd: ['通项 $T_{r+1}=C_4^r\\cdot 2^r x^r$，令 $r=2$。', '$C_4^2\\cdot 2^2=6\\times 4=24$。', '选 C。'],
  pitfall: '别把 $C_4^2$ 算成 $4\\times 3=12$ 后忘记乘 $4$。',
  hints: ['先写通项。', '令 $r=2$。', '$C_4^2=6$，乘 $2^2=4$。'],
  difficulty: '基础',
  changeAxis: '近迁移',
  kpId: 'math.binomial',
  origin: 'ai_variant',
  validated: true,
  demo: true,
});

const V5: Question = q({
  id: 'q-m01-v5',
  titleText: '在 (2+x)^5 展开式中，x^3 项的系数是？',
  stemMd: '在 $(2+x)^5$ 展开式中，$x^3$ 项的系数是（　　）',
  options: [
    { key: 'A', textMd: '$10$' },
    { key: 'B', textMd: '$40$' },
    { key: 'C', textMd: '$20$' },
    { key: 'D', textMd: '$80$' },
  ],
  answerKey: 'B',
  answerMd: 'B（$40$）',
  explanationMd: [
    '通项 $T_{r+1}=C_5^r\\cdot 2^{5-r}\\cdot x^r$（这次 2 是常数项）。',
    '令 $r=3$：$C_5^3\\cdot 2^2=10\\times 4=40$。',
    '选 B。',
  ],
  pitfall: '2 和 $x$ 交换了位置，$2$ 的指数是 $5-r$，不是 $r$。',
  hints: ['写通项时注意 2 是常数项。', '令 $r=3$，2 的指数是 $5-3=2$。', '$C_5^3=10$，乘 $2^2$。'],
  difficulty: '标准',
  changeAxis: '表征迁移',
  kpId: 'math.binomial',
  origin: 'ai_variant',
  validated: true,
  demo: true,
});

const V6: Question = q({
  id: 'q-m01-v6',
  titleText: '(1+2x)^6 中 x^2 项与 x^3 项的系数之和是？',
  stemMd: '在 $(1+2x)^6$ 展开式中，$x^2$ 项与 $x^3$ 项的系数之和是（　　）',
  options: [
    { key: 'A', textMd: '$180$' },
    { key: 'B', textMd: '$200$' },
    { key: 'C', textMd: '$240$' },
    { key: 'D', textMd: '$220$' },
  ],
  answerKey: 'D',
  answerMd: 'D（$220$）',
  explanationMd: [
    '$x^2$ 项系数：$C_6^2\\cdot 2^2=15\\times 4=60$。',
    '$x^3$ 项系数：$C_6^3\\cdot 2^3=20\\times 8=160$。',
    '相加：$60+160=220$，选 D。',
  ],
  pitfall: '两问都要乘 $2^r$；只算对一项就会选错。',
  hints: ['分别求两个系数。', '$r=2$ 和 $r=3$ 各算一次。', '$60+160=220$。'],
  difficulty: '进阶',
  changeAxis: '变式迁移',
  kpId: 'math.binomial',
  origin: 'ai_variant',
  validated: true,
  demo: true,
});

export const QUESTION_BANK: Record<string, Question> = {
  [M01.id]: M01,
  [M02.id]: M02,
  [M03.id]: M03,
  [M04.id]: M04,
  [M05.id]: M05,
  [M06.id]: M06,
  [V1.id]: V1,
  [V2.id]: V2,
  [V3.id]: V3,
  [V4.id]: V4,
  [V5.id]: V5,
  [V6.id]: V6,
};

/** M-01 同类题批次（批次 1 用于演示主链路；批次 2 用于“再练一道”） */
export const M01_BATCH_1 = ['q-m01-v1', 'q-m01-v2', 'q-m01-v3'];
export const M01_BATCH_2 = ['q-m01-v4', 'q-m01-v5', 'q-m01-v6'];

/** 模拟 AI 诊断候选（原型固定脚本；AI 始终只是候选，等待用户确认） */
export interface DiagnosisCandidate {
  kpId: string;
  barrier: string;
  altBarriers: string[];
  confidence: 'high' | 'low';
}

export const AI_DIAGNOSIS: Record<string, DiagnosisCandidate> = {
  'q-m01': {
    kpId: 'math.binomial',
    barrier: '把二项式系数当项的系数，漏乘 $2^3$',
    altBarriers: ['通项里 $r$ 与 $x$ 的指数没对上', '把组合数 $C_6^3$ 算成了排列数 $A_6^3$'],
    confidence: 'high',
  },
  'q-m03': {
    kpId: 'math.solid.cylinder',
    barrier: '把直径 $4$ 直接当半径代入',
    altBarriers: ['体积公式记成了 $\\pi d h$', '底面积忘记乘高'],
    confidence: 'high',
  },
};

/** 本周节奏：静态虚构演示统计（契约 B7，刷新不自行变化） */
export const DEMO_WEEKLY = { independent: 5, eliminated: 1, note: '演示统计' } as const;
/* ------------------------------------------------------------------ *
 * 初始状态（日期相对运行时学习日 L 动态推导；以“确认 → 逐次作答”回放生成，
 * 保证初始 streak / dueDate 与调度规则严格一致）
 * ------------------------------------------------------------------ */

interface SeedAttemptSpec {
  dayOffset: number;
  context: Attempt['context'];
  correct: boolean;
  usedHint: boolean;
  selfRating: 'sure' | 'unsure' | 'no';
  selectedKey: OptionKey;
}

interface SeedSpec {
  id: string;
  questionId: string;
  cause: Mistake['cause'];
  barrierText: string;
  primaryKpId: string;
  myAnswerKey: OptionKey | null;
  questionConfirmed: boolean;
  capturedDaysAgo: number;
  /** 确认卡点所在学习日相对 L 的偏移；null = 仍是待确认草稿 */
  confirmDayOffset: number | null;
  attempts: SeedAttemptSpec[];
}

/**
 * 回放推导（L = 运行时学习日）：
 * - M-02 复数：confirm L-5 → 错 1 次(lapse+1) → L-4 独立(streak1, due L-3) → L-3 独立(streak2, due L) ⇒ 观察中、今日到期。
 * - M-03 圆柱：今日收题，待确认草稿，无 streak / 无 due。
 * - M-04 一元二次方程：confirm L-2 → 错 1 次 → L-1 独立(streak1, due L) ⇒ 待消灭、今日到期。
 * - M-05 椭圆：(confirm L-7) → L-7 独立(s1,due L-6) → L-6 独立(s2,due L-3) → L-3 独立(s3) ⇒ 已消灭。
 * - M-06 三角函数：confirm L-1 → L 独立(streak1, due L+1) ⇒ 待消灭、未到期。
 * - M-01 二项式：不在初始列表；收题进入。
 */
const SEEDS: SeedSpec[] = [
  {
    id: 'M-02',
    questionId: 'q-m02',
    cause: 'forgotten',
    barrierText: '共轭时虚部符号忘记改变',
    primaryKpId: 'math.complex',
    myAnswerKey: 'A',
    questionConfirmed: true,
    capturedDaysAgo: 6,
    confirmDayOffset: -5,
    attempts: [
      { dayOffset: -5, context: 'variant', correct: false, usedHint: false, selfRating: 'no', selectedKey: 'A' },
      { dayOffset: -4, context: 'variant', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'B' },
      { dayOffset: -3, context: 'due_review', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'B' },
    ],
  },
  {
    id: 'M-03',
    questionId: 'q-m03',
    cause: null,
    barrierText: '',
    primaryKpId: 'math.solid.cylinder',
    myAnswerKey: 'C',
    questionConfirmed: true,
    capturedDaysAgo: 0,
    confirmDayOffset: null,
    attempts: [],
  },
  {
    id: 'M-04',
    questionId: 'q-m04',
    cause: 'not_mastered',
    barrierText: '把两根之和与两根之积的公式记混',
    primaryKpId: 'math.function.quadratic',
    myAnswerKey: 'C',
    questionConfirmed: true,
    capturedDaysAgo: 2,
    confirmDayOffset: -2,
    attempts: [
      { dayOffset: -2, context: 'variant', correct: false, usedHint: false, selfRating: 'no', selectedKey: 'C' },
      { dayOffset: -1, context: 'variant', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'A' },
    ],
  },
  {
    id: 'M-05',
    questionId: 'q-m05',
    cause: 'careless',
    barrierText: '焦距是 $2c$，只算到了 $c$',
    primaryKpId: 'math.analytic.ellipse',
    myAnswerKey: 'A',
    questionConfirmed: true,
    capturedDaysAgo: 8,
    confirmDayOffset: -7,
    attempts: [
      { dayOffset: -7, context: 'variant', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'C' },
      { dayOffset: -6, context: 'due_review', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'C' },
      { dayOffset: -3, context: 'due_review', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'C' },
    ],
  },
  {
    id: 'M-06',
    questionId: 'q-m06',
    cause: 'forgotten',
    barrierText: '把 $\\cos 60^\\circ$ 记成了 $\\dfrac{\\sqrt{3}}{2}$',
    primaryKpId: 'math.trig.values',
    myAnswerKey: 'D',
    questionConfirmed: true,
    capturedDaysAgo: 1,
    confirmDayOffset: -1,
    attempts: [
      { dayOffset: 0, context: 'variant', correct: true, usedHint: false, selfRating: 'sure', selectedKey: 'C' },
    ],
  },
];

export interface InitialState {
  mistakes: Mistake[];
  learningDay: string;
}

/** 依据当前时间构造固定的初始演示状态（全部日期相对 L 推导） */
export function buildInitialState(now: number): InitialState {
  const L = learningDay(now);
  const ts = (dayOffset: number, hour = 21) => {
    const day = addDays(L, dayOffset);
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d, hour - 8, 0, 0);
  };
  const iso = (dayOffset: number, hour = 21) => new Date(ts(dayOffset, hour)).toISOString();

  const mistakes: Mistake[] = SEEDS.map((s) => {
    let card = emptyCard();
    const events: MistakeEvent[] = [];
    const attempts: Attempt[] = [];

    events.push({
      id: `${s.id}-ev-captured`,
      mistakeId: s.id,
      type: 'captured',
      at: iso(-s.capturedDaysAgo, 20),
      title: '收题',
      detail: '经识别确认后建立草稿',
    });
    if (s.questionConfirmed) {
      events.push({
        id: `${s.id}-ev-qconfirmed`,
        mistakeId: s.id,
        type: 'question_confirmed',
        at: iso(-s.capturedDaysAgo, 20),
        title: '题目确认',
        detail: '用户确认题干与选项无误',
      });
    }
    if (s.confirmDayOffset !== null) {
      const at = ts(s.confirmDayOffset, 20);
      const res = schedule(card, { type: 'confirm' }, at);
      card = res.card;
      events.push({
        id: `${s.id}-ev-confirmed`,
        mistakeId: s.id,
        type: 'barrier_confirmed',
        at: new Date(at).toISOString(),
        title: '确认卡点',
        detail: s.barrierText,
      });
    }

    s.attempts.forEach((a, idx) => {
      const at = ts(a.dayOffset, 21) + idx * 60_000;
      const before = { streak: card.streak, dueDate: card.dueDate, status: card.status };
      const res = schedule(card, { type: 'attempt', correct: a.correct, usedHint: a.usedHint, selfRating: a.selfRating, context: a.context }, at);
      card = res.card;
      const independent = a.correct && !a.usedHint && a.selfRating === 'sure';
      const attempt: Attempt = {
        id: `${s.id}-at-${idx + 1}`,
        mistakeId: s.id,
        questionId: s.questionId,
        context: a.context,
        selectedKey: a.selectedKey,
        correct: a.correct,
        usedHint: a.usedHint,
        hintLevelsUsed: a.usedHint ? [1] : [],
        selfRating: a.selfRating,
        independent,
        result: !a.correct ? 'incorrect' : independent ? 'independent' : 'assisted',
        at: new Date(at).toISOString(),
        day: learningDay(at),
        scheduleBefore: before,
        scheduleAfter: { streak: card.streak, dueDate: card.dueDate, status: card.status },
        note: res.note,
      };
      attempts.push(attempt);
      events.push({
        id: `${s.id}-ev-attempt-${idx + 1}`,
        mistakeId: s.id,
        type: 'attempt',
        at: attempt.at,
        title: `${attempt.result === 'independent' ? '独立做对' : attempt.result === 'assisted' ? '辅助完成' : '答错了'} · ${contextName(a.context)}`,
        detail: a.usedHint ? '用了提示' : a.correct ? '没有用提示' : `选了 ${a.selectedKey}`,
      });
    });

    const last = s.attempts[s.attempts.length - 1];
    return {
      id: s.id,
      questionId: s.questionId,
      cause: s.cause,
      barrierText: s.barrierText,
      primaryKpId: s.primaryKpId,
      myAnswerKey: s.myAnswerKey,
      questionConfirmed: s.questionConfirmed,
      createdAt: iso(-s.capturedDaysAgo, 20),
      updatedAt: last ? iso(last.dayOffset, 21) : iso(-s.capturedDaysAgo, 20),
      revision: 1 + s.attempts.length + (s.confirmDayOffset !== null ? 1 : 0),
      lastResult: attempts.length ? attempts[attempts.length - 1].result : null,
      events,
      attempts,
      ...card,
    };
  });

  return { mistakes, learningDay: L };
}

function contextName(c: Attempt['context']): string {
  return c === 'due_review' ? '到期复习' : c === 'variant' ? '同类题' : c === 'extra' ? '额外练习' : '重做原题';
}
