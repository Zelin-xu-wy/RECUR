/**
 * 1.3.0 端侧模型 · 桥适配器（Web 侧接入真实桥通道）
 *
 * 路径 B：WebView → RECURNative.localModelChat（原生桥）→ 独立进程 llama-completion。
 * 适配器把桥返回的五字段诊断 JSON（kp/block/why/tip/confidence）规整为路由层统一结果；
 * 桥失败 / 超时 / 崩溃 / OOM / 非法 JSON 一律映射到 FallbackStage，交 routeAi 逐级回退。
 *
 * 本文件不打包权重、不起子进程；进程生命周期在 Android 壳层 LocalModelBridge.java。
 */

import { localModelChat } from './bridge';
import type { Adapter, AdapterRequest, AdapterResult } from './switch';
import type { FallbackStage, LocalDiagnoseJson } from './types';
import { LOCAL_MAX_TOKENS, LOCAL_TIMEOUT_MS } from './types';

/** 路由层使用的端侧诊断结果（原始五字段保留，便于真机日志留痕） */
export interface LocalDiagnoseMapped {
  gap: string;
  points: string[];
  advice: string;
  raw: LocalDiagnoseJson;
}

const DIAGNOSE_SYSTEM =
  '你是天津单招复习诊断助手。根据题面、科目与用户备注，判断卡点。' +
  '只输出严格 JSON，不要任何解释、不要 markdown 围栏：' +
  '{"kp":"对应知识点","block":"所属模块/章节","why":"一句话错因分析","tip":"针对性复习建议","confidence":"high或low"}。';

function composeUser(req: AdapterRequest): string {
  return [
    `题目：${req.question}`,
    req.subject ? `科目：${req.subject}` : '',
    req.userNote ? `用户备注：${req.userNote}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** 桥失败 reason → 回退阶段（plan §6.2 / §v2.1）；归类不出时落到 decode 兜底 */
export function stageOfBridgeReason(reason: string): FallbackStage {
  if (/^no_bridge/i.test(reason)) return 'no-bridge';
  if (/no-method/i.test(reason)) return 'no-bridge';
  if (/invalid-json|bad-json|parse|schema/i.test(reason)) return 'invalid-json';
  if (/absent|weights|sha256|missing|not-found/i.test(reason)) return 'absent';
  if (/oom|killed|sigkill|137|memory|low-mem/i.test(reason)) return 'oom';
  if (/timeout|first-token|timed/i.test(reason)) return 'first-token';
  if (/crash|throw|exit|signal|died/i.test(reason)) return 'crash';
  return 'decode';
}

/** 宽松提取首个 JSON 对象并解析（容忍模型在 JSON 前后输出少量空白 / 日志） */
function parseDiagnoseJson(content: string): LocalDiagnoseJson {
  const text = content.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('invalid-json:no-object');
  const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const out: LocalDiagnoseJson = {
    kp: str(parsed.kp),
    block: str(parsed.block),
    why: str(parsed.why),
    tip: str(parsed.tip),
    confidence: str(parsed.confidence) || 'low',
  };
  if (!out.why && !out.tip) throw new Error('invalid-json:missing-fields');
  return out;
}

/** 端侧诊断适配器（注入 routeAi；开关关闭 / 无桥时路由层不会调用） */
export function localDiagnoseAdapter(): Adapter<LocalDiagnoseMapped> {
  return {
    name: 'local-model',
    async run(req: AdapterRequest): Promise<AdapterResult<LocalDiagnoseMapped>> {
      const started = Date.now();
      const messages = [
        { role: 'system' as const, content: DIAGNOSE_SYSTEM },
        { role: 'user' as const, content: composeUser(req) },
      ];
      const out = await localModelChat({ messages, maxTokens: LOCAL_MAX_TOKENS }, LOCAL_TIMEOUT_MS);
      const elapsedMs = Date.now() - started;
      if (!out.ok) {
        return { ok: false, stage: stageOfBridgeReason(out.reason), reason: out.reason, elapsedMs };
      }
      let parsed: LocalDiagnoseJson;
      try {
        parsed = parseDiagnoseJson(out.value.content ?? '');
      } catch (err) {
        return {
          ok: false,
          stage: 'invalid-json',
          reason: (err as { message?: string })?.message ?? 'invalid-json',
          elapsedMs,
        };
      }
      const data: LocalDiagnoseMapped = {
        gap: parsed.why,
        points: [parsed.kp, parsed.block].filter(Boolean),
        advice: parsed.tip,
        raw: parsed,
      };
      return { ok: true, data, elapsedMs, confidence: parsed.confidence === 'high' ? 'high' : 'low' };
    },
  };
}
