/**
 * 1.3.0 端侧本地模型 · 类型与契约（W2 离线工程线，路径 B 独立进程预留）
 *
 * 口径来源：docs/omniedu-1.3.0-plan.md §1.1 / §6 / §7.3 / §v2.2。
 * 本模块只定义接口与纯数据结构，不触碰真实权重、不拉起子进程、不打包 APK。
 *
 * 三态路由（与 plan §1.1 对齐）：
 *   local-model（端侧）→ deepseek（云端）→ local（本地规则保底）
 */

/** 1.3.0 扩展后的 AI 模式（1.2.0 仅有 deepseek / local，新增 local-model） */
export type AiModeV2 = 'deepseek' | 'local-model' | 'local';

/** 端侧模型生命周期状态（plan §7.3 localModelStatus） */
export type LocalModelState =
  | 'absent'      // 权重未下载 / 未就位
  | 'downloading' // 首用下载中
  | 'ready'       // 权重就位、可加载
  | 'running'     // 推理进程运行中
  | 'unavailable'; // 加载失败 / 校验失败 / 低内存不可用

/** 端侧侧桥返回的状态探测结果（字段与 plan §7.3 对齐，预留） */
export interface LocalModelStatus {
  ok: boolean;
  installed: boolean;
  hasWeights: boolean;
  mmprojReady: boolean;
  arch?: string;
  ramMb?: number;
  state: LocalModelState;
  reason?: string;
}

/** localModelChat 入参（OpenAI 兼容 messages 结构，预留） */
export interface LocalChatRequest {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  /** 输出硬限：诊断 JSON ≤ 256 tokens（plan §v2.1） */
  maxTokens?: number;
  /** 纯文本会话默认不挂 mmproj（plan §4.1） */
  vision?: boolean;
}

/** localModelChat 出参（与 plan §7.3 对齐） */
export interface LocalChatResult {
  ok: boolean;
  content?: string;
  confidence?: 'high' | 'low';
  mode?: AiModeV2;
  elapsedMs?: number;
  reason?: string;
}

/** 端侧不可用 / 回退触发的阶段（plan §6.2 / §v2.1，超时按 stage 记） */
export type FallbackStage =
  | 'gate-off'      // 端侧开关默认关闭
  | 'no-bridge'     // 无 RECURNative 桥
  | 'absent'       // 权重未就位 / 校验失败
  | 'first-token'   // 首 token 超时
  | 'decode'       // 解码阶段超时 / 崩溃 / OOM
  | 'invalid-json' // 输出结构非法
  | 'crash'        // 子进程崩溃 / 被杀
  | 'oom';         // 内存不足

/** 一次回退的留痕（plan §6.3：触发来源、耗时、失败原因可观测） */
export interface FallbackRecord {
  from: 'local-model';
  stage: FallbackStage;
  reason: string;
  elapsedMs?: number;
}

/** UI 三态标签（plan §8.1 + §v2.3；rule 保底沿用 1.2.0 文案） */
export type StatusLabel = 'cloud' | 'on-device' | 'fallback-cloud' | 'local';

export const STATUS_LABEL_TEXT: Record<StatusLabel, string> = {
  cloud: 'DeepSeek 已连',
  'on-device': '端侧模型',
  'fallback-cloud': '端侧失败已回退云端',
  local: '本地规则',
};

/** 端侧文本超时统一口径：30s（含首 token），plan §v2.1 唯一口径 */
export const LOCAL_TIMEOUT_MS = 30_000;
/** 诊断 JSON 输出硬限 tokens（plan §v2.1） */
export const LOCAL_MAX_TOKENS = 256;

/** 端侧模型输出的诊断 JSON（五字段：kp/block/why/tip/confidence，plan §v2.1） */
export interface LocalDiagnoseJson {
  /** 知识点（knowledge point） */
  kp: string;
  /** 所属模块 / 章节 */
  block: string;
  /** 错因分析 */
  why: string;
  /** 针对性复习建议 */
  tip: string;
  /** 置信度 high / low */
  confidence: 'high' | 'low' | string;
}
