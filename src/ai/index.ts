/**
 * RECUR · 云端 AI 线（A3）
 * 真接 DeepSeek（OpenAI 兼容，BYOK 优先，构建时注入默认 key 兜底），
 * 失败 / 超时 / 无 key 一律回退本地规则语义，不抛异常、不回显完整 key。
 *
 * 对外契约（dev核心链路 import 自本文件，签名不得改动）：
 *   AiMode / AiResult / getAiMode / getAiStatusLabel / getApiKeyMasked /
 *   hasApiKey / setApiKey / clearApiKey / aiPing /
 *   aiDiagnose / aiSimilar / aiParseQuestion / aiJudge
 */

import { routeAi, isLocalModelEnabled, setLocalModelEnabled as persistLocalGate, type Adapter } from './local/switch';
import { localDiagnoseAdapter, type LocalDiagnoseMapped } from './local/adapter';
import { localModelStatus } from './local/bridge';
import type { BridgeOutcome } from './local/bridge';
import type { LocalModelStatus, StatusLabel } from './local/types';

export type AiMode = 'deepseek' | 'local';

export interface AiResult<T> {
  ok: boolean;
  mode: AiMode;
  data: T | null;
  error?: string;
}

/* ------------------------------------------------------------------ *
 * 常量与内部状态
 * ------------------------------------------------------------------ */

const API_URL = 'https://api.deepseek.com/chat/completions';
const MODEL = 'deepseek-chat';
const TIMEOUT_MS = 15_000;
/** 多模态 OCR（图片输入）超时：图片比纯文本慢，给 60s */
export const OCR_TIMEOUT_MS = 60_000;
/** BYOK key 持久化键（与备份模块共用 recur.* 前缀） */
const AI_KEY_STORE = 'recur.ai.key';

/** 最近一次真实请求是否成功；仅在拿到可用 key 且成功后才置 true */
let lastDeepSeekOk: boolean | null = null;

/** 最近一次端侧/云端路由的三态标签（plan §1.1 / §8.1）；UI 端侧卡片直读 */
let lastRouteLabel: StatusLabel = 'cloud';

type TextPart = { type: 'text'; text: string };
type ImagePart = { type: 'image_url'; image_url: { url: string } };
export type ChatContent = string | Array<TextPart | ImagePart>;

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: ChatContent;
}

/** 安卓壳原生通道（dev安卓壳 提供，探测不到就走 fetch） */
interface RecurNative {
  httpPost?: (url: string, headersJson: string, body: string) => string | Promise<string>;
  /** 1.2.0 新增：带超时的 POST（同步通道；多模态 OCR 用 60s，普通请求仍可走 httpPost 15s） */
  httpPostTimeout?: (url: string, headersJson: string, body: string, timeoutMs: number) => string | Promise<string>;
  saveTextFile?: (name: string, content: string) => string;
  getClipboard?: () => string;
}

function getNative(): RecurNative | null {
  try {
    const w = window as unknown as { RECURNative?: RecurNative };
    const n = w.RECURNative;
    if (!n || typeof n !== 'object') return null;
    if (typeof n.httpPost === 'function' || typeof n.httpPostTimeout === 'function') return n;
    return null;
  } catch {
    return null;
  }
}

/** 解析生效 key：BYOK 优先，其次构建时注入的 VITE_DEEPSEEK_API_KEY；都无则空串 */
function resolveKey(): string {
  try {
    const byok = localStorage.getItem(AI_KEY_STORE);
    if (byok && byok.trim()) return byok.trim();
  } catch {
    /* 存储不可用，忽略 */
  }
  const injected = import.meta.env.VITE_DEEPSEEK_API_KEY;
  if (typeof injected === 'string' && injected.trim()) return injected.trim();
  return '';
}

/* ------------------------------------------------------------------ *
 * 状态查询契约
 * ------------------------------------------------------------------ */

export function getAiMode(): AiMode {
  return hasApiKey() && lastDeepSeekOk !== false ? 'deepseek' : 'local';
}

export function getAiStatusLabel(): string {
  return getAiMode() === 'deepseek' ? 'DeepSeek 已连' : '本地规则';
}

/** 端侧开关（默认关；plan §8.3）；持久化走 local/switch 同一存储键 */
export function getLocalGate(): boolean {
  return isLocalModelEnabled();
}

export function setLocalGate(on: boolean): void {
  persistLocalGate(on);
}

/** 最近一次路由的三态标签（plan §1.1 / §8.1），供端侧卡片渲染 */
export function getRouteStatusLabel(): StatusLabel {
  return lastRouteLabel;
}

/** 原生桥状态探测（无桥 / 无方法时安全返回失败，不抛到 UI） */
export function probeLocalModel(): Promise<BridgeOutcome<LocalModelStatus>> {
  return localModelStatus();
}

/**
 * W2 真机自测：固定样题走一次端侧/云端路由，回传三态标签与结果摘要。
 * 仅端侧卡片自测按钮调用；开关关闭时走既有云端 / 规则路径。
 */
export async function runLocalSelfTest(): Promise<{ label: StatusLabel; ok: boolean; summary: string }> {
  const r = await aiDiagnose({ question: '平键连接中，键的工作面是哪两侧？', subject: '机械基础' });
  const summary = r.ok && r.data ? `${r.data.gap}｜${r.data.points.join('、')}｜${r.data.advice}` : (r.error ?? '无结果');
  return { label: getRouteStatusLabel(), ok: r.ok, summary };
}

export function getApiKeyMasked(): string {
  const k = resolveKey();
  if (!k) return '';
  if (k.length <= 4) return '••••';
  return `sk-••••${k.slice(-4)}`;
}

export function hasApiKey(): boolean {
  return Boolean(resolveKey());
}

export function clearApiKey(): void {
  try {
    localStorage.removeItem(AI_KEY_STORE);
  } catch {
    /* 存储不可用，忽略 */
  }
  lastDeepSeekOk = false;
}

/** 保存（或清空）BYOK key，随后立刻发一次 ping 验证；不清空已存 key 的失败结果 */
export async function setApiKey(key: string): Promise<{ ok: boolean; msg: string }> {
  const trimmed = key.trim();
  try {
    if (!trimmed) {
      clearApiKey();
      return { ok: true, msg: '已清除 API Key，当前为本地规则' };
    }
    localStorage.setItem(AI_KEY_STORE, trimmed);
    const ok = await aiPing();
    if (ok) return { ok: true, msg: '连接成功：DeepSeek 已连' };
    return { ok: false, msg: 'Key 已保存，但连接失败，当前为本地规则' };
  } catch {
    return { ok: false, msg: '保存失败：本地存储不可用' };
  }
}

/* ------------------------------------------------------------------ *
 * 传输层：native 桥优先，fetch 兜底
 * ------------------------------------------------------------------ */

function friendlyError(err: unknown, timeoutMs: number = TIMEOUT_MS): string {
  const e = err as { name?: string; message?: string };
  if (e?.name === 'AbortError') return `请求超时（${Math.round(timeoutMs / 1000)}s）`;
  const msg = e?.message ?? '';
  const statusMatch = /^status:(\d+)$/.exec(msg);
  if (statusMatch) return `请求失败：${statusMatch[1]}`;
  if (/native:api-error/i.test(msg)) return '请求失败：模型返回错误';
  if (/native/i.test(msg)) return '原生通道返回异常';
  return '网络请求失败';
}

/** 从 OpenAI 兼容响应体文本里取出 message.content；解析失败抛错（不含 key） */
function extractContent(raw: string): string {
  let envelope: { choices?: Array<{ message?: { content?: unknown } }>; error?: { message?: string } };
  try {
    envelope = JSON.parse(raw) as typeof envelope;
  } catch {
    throw new Error('native:bad-response');
  }
  const content = envelope?.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  if (Array.isArray(content)) {
    // 有些网关会把 content 拆成多段 [{type:'text',text:'…'}]
    const joined = (content as Array<{ text?: unknown }>).map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
    if (joined.trim()) return joined;
  }
  if (envelope?.error?.message) throw new Error('native:api-error');
  throw new Error('native:bad-response');
}

async function postChat(messages: ChatMessage[], key: string, opts?: { timeoutMs?: number }): Promise<string> {
  const native = getNative();
  const timeoutMs = Math.max(5_000, opts?.timeoutMs ?? TIMEOUT_MS);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`,
  };
  const body = JSON.stringify({
    model: MODEL,
    messages,
    temperature: 0.2,
    response_format: { type: 'json_object' },
  });

  if (native && (native.httpPostTimeout || native.httpPost)) {
    // 原生通道：同步字符串或 Promise<string> 皆可；不暴露 key 到任何错误文案
    // 带图片（多模态）或显式要了长超时时优先走 httpPostTimeout(url, headers, body, timeoutMs)
    const raw =
      timeoutMs !== TIMEOUT_MS && typeof native.httpPostTimeout === 'function'
        ? await Promise.resolve(native.httpPostTimeout(API_URL, JSON.stringify(headers), body, timeoutMs))
        : typeof native.httpPost === 'function'
          ? await Promise.resolve(native.httpPost(API_URL, JSON.stringify(headers), body))
          : await Promise.resolve(native.httpPostTimeout!(API_URL, JSON.stringify(headers), body, timeoutMs));
    if (typeof raw !== 'string') throw new Error('native:bad-response');
    if (raw.startsWith('ERR:')) {
      const m = /^ERR:(\d{3})\b/.exec(raw);
      if (m) throw new Error(`status:${m[1]}`);
      if (/timeout|timed out|SocketTimeout/i.test(raw)) throw new Error('native:timeout');
      throw new Error(`native:${raw.slice(0, 24)}`);
    }
    return extractContent(raw);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`status:${res.status}`);
    const raw = await res.text();
    return extractContent(raw);
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ *
 * JSON 解析与结果校验
 * ------------------------------------------------------------------ */

/** 宽松解析：去掉 ```json 围栏后 JSON.parse；失败抛错 */
function parseJsonLoose(content: string): unknown {
  let text = content.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  return JSON.parse(text) as unknown;
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
}

function failResult<T>(error: string): AiResult<T> {
  return { ok: false, mode: 'local', data: null, error };
}

async function callAi<T>(
  systemPrompt: string,
  userPrompt: string,
  validate: (obj: unknown) => T,
  opts?: { imageDataUrl?: string; timeoutMs?: number },
): Promise<AiResult<T>> {
  const key = resolveKey();
  if (!key) return failResult<T>('未配置 API Key，当前为本地规则');
  const timeoutMs = opts?.timeoutMs ?? TIMEOUT_MS;
  const userContent: ChatContent = opts?.imageDataUrl
    ? [
        { type: 'text', text: userPrompt },
        { type: 'image_url', image_url: { url: opts.imageDataUrl } },
      ]
    : userPrompt;
  try {
    const content = await postChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      key,
      { timeoutMs },
    );
    const parsed = parseJsonLoose(content);
    const data = validate(parsed);
    lastDeepSeekOk = true;
    return { ok: true, mode: 'deepseek', data };
  } catch (err) {
    lastDeepSeekOk = false;
    return failResult<T>(friendlyError(err, timeoutMs));
  }
}

/** 连通性探测：成功置 lastDeepSeekOk=true，失败置 false；无 key 直接 false */
export async function aiPing(): Promise<boolean> {
  const key = resolveKey();
  if (!key) {
    lastDeepSeekOk = false;
    return false;
  }
  try {
    await postChat(
      [
        { role: 'system', content: '你是连通性探测助手。只输出合法 JSON 对象：{"ok":true}。' },
        { role: 'user', content: 'ping' },
      ],
      key,
    );
    lastDeepSeekOk = true;
    return true;
  } catch {
    lastDeepSeekOk = false;
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * 业务能力契约
 * ------------------------------------------------------------------ */

export interface DiagnoseInput {
  question: string;
  subject?: string;
  userNote?: string;
}
export interface DiagnoseOutput {
  gap: string;
  points: string[];
  advice: string;
}

const DIAGNOSE_SYSTEM =
  '你是天津单招复习诊断助手。根据题面、科目与用户备注，输出严格 JSON：' +
  '{"gap":"一句话卡点描述","points":["知识点1","知识点2"],"advice":"针对性复习建议"}。只输出 JSON，不要任何解释。';

function validateDiagnose(obj: unknown): DiagnoseOutput {
  const o = (obj ?? {}) as Record<string, unknown>;
  return {
    gap: asString(o.gap),
    points: asStringArray(o.points),
    advice: asString(o.advice),
  };
}

/** 端侧五字段 → 现有 DiagnoseOutput 形状（UI 消费方不动；原始五字段在 adapter 结果留痕） */
function fromLocalDiagnose(m: LocalDiagnoseMapped): DiagnoseOutput {
  return { gap: m.gap, points: m.points, advice: m.advice };
}

export async function aiDiagnose(i: DiagnoseInput): Promise<AiResult<DiagnoseOutput>> {
  const user = [
    `题目：${i.question}`,
    i.subject ? `科目：${i.subject}` : '',
    i.userNote ? `用户备注：${i.userNote}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  // 端侧开关关闭：维持 1.2.0 既有云端 / 规则直连路径，行为不变
  if (!isLocalModelEnabled()) {
    return callAi<DiagnoseOutput>(DIAGNOSE_SYSTEM, user, validateDiagnose);
  }

  const cloudRunner = () => callAi<DiagnoseOutput>(DIAGNOSE_SYSTEM, user, validateDiagnose);
  const localAdapter: Adapter<DiagnoseOutput> = {
    name: 'local-model',
    async run(req) {
      const r = await localDiagnoseAdapter().run(req);
      if (!r.ok) return r;
      return { ok: true, data: fromLocalDiagnose(r.data), elapsedMs: r.elapsedMs, confidence: r.confidence };
    },
  };
  const cloudAdapter: Adapter<DiagnoseOutput> = {
    name: 'deepseek',
    async run() {
      const started = Date.now();
      const r = await cloudRunner();
      if (r.ok && r.data) return { ok: true, data: r.data, elapsedMs: Date.now() - started };
      return { ok: false, stage: 'decode', reason: r.error ?? 'cloud-failed', elapsedMs: Date.now() - started };
    },
  };
  const ruleAdapter: Adapter<DiagnoseOutput> = {
    name: 'local',
    async run() {
      return { ok: false, stage: 'decode', reason: 'rule-no-llm', elapsedMs: 0 };
    },
  };

  const route = await routeAi<DiagnoseOutput>(
    { question: i.question, subject: i.subject, userNote: i.userNote },
    { local: localAdapter, cloud: cloudAdapter, rule: ruleAdapter },
  );
  lastRouteLabel = route.label;

  if (route.data) {
    return { ok: true, mode: route.mode === 'local-model' ? 'local' : 'deepseek', data: route.data };
  }
  return { ok: false, mode: 'local', data: null, error: '端侧与云端均不可用，当前为本地规则兜底' };
}

export interface SimilarInput {
  question: string;
  subject?: string;
  knowledge?: string;
}
export interface SimilarOutput {
  keywords: string[];
  knowledge: string;
}

export async function aiSimilar(i: SimilarInput): Promise<AiResult<SimilarOutput>> {
  const system =
    '你是出题素材提炼助手。根据题面与知识点，输出严格 JSON：' +
    '{"keywords":["关键词1","关键词2"],"knowledge":"对应知识点/章节"}。只输出 JSON。';
  const user = [
    `题目：${i.question}`,
    i.subject ? `科目：${i.subject}` : '',
    i.knowledge ? `已知知识点：${i.knowledge}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return callAi<SimilarOutput>(system, user, (obj) => {
    const o = (obj ?? {}) as Record<string, unknown>;
    return {
      keywords: asStringArray(o.keywords),
      knowledge: asString(o.knowledge),
    };
  });
}

export interface ParseQuestionInput {
  text: string;
  imageDataUrl?: string;
}
export interface ParseQuestionOutput {
  stem: string;
  options: string[];
  subject?: string;
  knowledge?: string;
  confidence: 'high' | 'low';
}

export async function aiParseQuestion(i: ParseQuestionInput): Promise<AiResult<ParseQuestionOutput>> {
  const withImage = Boolean(i.imageDataUrl && i.imageDataUrl.startsWith('data:image/'));
  const system = withImage
    ? '你是题目识别助手（多模态 OCR）。用户会给你一张题目图片（可能是手机拍的试卷/平板截图/教材照片，可能带手写痕迹、倾斜或光线不均），' +
      '请逐字读出图片里的题目：题干 + 全部选项（A/B/C/D…），不要作答、不要解释、不要补图上没有的内容；' +
      '选项要按图上原样顺序给出，去掉「A.」这种前缀字母只留选项正文；数学符号写成普通文本或 LaTeX（\\( \\) 包裹）；' +
      '图里看不清、被裁掉或不是题目的部分宁可留空并把 confidence 设成 "low"。' +
      '若同时给了文字（用户手打补充），以图片内容为准、文字只用来补图上没有的信息。' +
      '输出严格 JSON：{"stem":"题干","options":["选项A正文","选项B正文"],"subject":"可选科目（数学/物理/机械基础/英语/语文）","knowledge":"可选知识点","confidence":"high"或"low"}。只输出 JSON，不要任何解释。'
    : '你是题目识别助手。从文本中拆分题干与选项（A/B/C/D…）。输出严格 JSON：' +
      '{"stem":"题干","options":["选项A","选项B"],"subject":"可选科目","knowledge":"可选知识点","confidence":"high"或"low"}。' +
      '信息不足、拿不准时 confidence 用 low。只输出 JSON。';
  const textPart = i.text.trim();
  const user = withImage
    ? [
        textPart ? `用户补充文字（仅供对照，以图片为准）：${textPart}` : '请识别这张图片里的题目。',
        '请只根据图片内容输出 JSON。',
      ].join('\n')
    : `文本：${i.text}`;
  return callAi<ParseQuestionOutput>(
    system,
    user,
    (obj) => {
      const o = (obj ?? {}) as Record<string, unknown>;
      const confidence = o.confidence === 'high' ? 'high' : 'low';
      return {
        stem: asString(o.stem),
        options: asStringArray(o.options),
        subject: asString(o.subject) || undefined,
        knowledge: asString(o.knowledge) || undefined,
        confidence,
      };
    },
    withImage ? { imageDataUrl: i.imageDataUrl, timeoutMs: OCR_TIMEOUT_MS } : undefined,
  );
}

export interface JudgeInput {
  question: string;
  answer: string;
  reference?: string;
  /** 1.2.0-12 手写作答图（PNG dataURL）：有图时走多模态判分 */
  imageDataUrl?: string;
}
export interface JudgeOutput {
  correct: boolean;
  reason: string;
}

export async function aiJudge(i: JudgeInput): Promise<AiResult<JudgeOutput>> {
  const withImage = Boolean(i.imageDataUrl && i.imageDataUrl.startsWith('data:image/'));
  const system = withImage
    ? '你是判题助手。用户会给出一张「手写作答」图片（可能是手写演算过程 / 手写答案，也可能字迹潦草），' +
      '请先辨认图片里的手写内容，再对比题目与参考答案判断对错（思路与关键步骤对即可；只有步骤不完整或最终结果明显错误才判错）。' +
      '输出严格 JSON：{"correct":true或false,"reason":"判断理由（先说看到的手写内容，再说对错原因）"}。只输出 JSON。'
    : '你是判题助手。对比题目、用户答案与参考答案，输出严格 JSON：' +
      '{"correct":true或false,"reason":"判断理由"}。只输出 JSON。';
  const user = [
    `题目：${i.question}`,
    withImage ? '用户答案：见所附手写作答图片' : '',
    `用户答案：${i.answer}`,
    i.reference ? `参考答案：${i.reference}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return callAi<JudgeOutput>(
    system,
    user,
    (obj) => {
      const o = (obj ?? {}) as Record<string, unknown>;
      return {
        correct: o.correct === true,
        reason: asString(o.reason),
      };
    },
    withImage ? { imageDataUrl: i.imageDataUrl, timeoutMs: OCR_TIMEOUT_MS } : undefined,
  );
}
