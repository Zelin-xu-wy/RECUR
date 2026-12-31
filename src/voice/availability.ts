/**
 * 语音文件可用性探测：对索引里引用到的每个唯一 WAV 发 HEAD 请求（本地资源，无网络）。
 * 真机上语音包由 scripts/voice-sync.mjs 用 adb push 到 /sdcard/Android/data/com.recur.app/files/voice，
 * 若某目录/文件没推成功（或权限没放开）→ 壳层 serveVoice 返回 404 → 该条目必须明确显示「缺音频」而不是点了没声。
 */
import { voiceUrl, isVoiceItemPending } from '../content/voice';
import type { VoiceIndex } from '../content/voice';

export interface VoiceAvailability {
  /** 唯一 WAV 文件总数 */
  total: number;
  /** 缺失文件集合：`${folder}/${file}` */
  missing: Set<string>;
  /** 待补录条目集合：`${folder}\u0000${section}:${no}`（起止秒为空/零长，文件本身可能在） */
  pending: Set<string>;
  byFolder: Record<string, { total: number; missing: number }>;
}

export const voiceFileKey = (folder: string, file: string): string => `${folder}\u0000${file}`;

let cached: Promise<VoiceAvailability> | null = null;

async function probeOne(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return r.ok;
  } catch {
    return false;
  }
}

export function resetVoiceAvailabilityCache(): void {
  cached = null;
}

export function loadVoiceAvailability(index: VoiceIndex): Promise<VoiceAvailability> {
  if (!cached) {
    cached = (async () => {
      const uniq = new Map<string, { folder: string; file: string; url: string }>();
      for (const sec of Object.values(index.sections)) {
        const s = sec as { folder: string; items: { file: string }[] };
        for (const it of s.items) {
          const k = voiceFileKey(s.folder, it.file);
          if (!uniq.has(k)) uniq.set(k, { folder: s.folder, file: it.file, url: voiceUrl(s.folder, it.file) });
        }
      }
      const list = [...uniq.entries()];
      const missing = new Set<string>();
      const pending = new Set<string>();
      const byFolder: Record<string, { total: number; missing: number }> = {};
      for (const [, v] of list) {
        byFolder[v.folder] = byFolder[v.folder] ?? { total: 0, missing: 0 };
        byFolder[v.folder].total++;
      }
      // 待补录：起止秒为空或零长（不发 HEAD，纯索引判定）
      for (const sec of Object.values(index.sections)) {
        const s = sec as { folder: string; key: string; items: ({ no: number | string; start?: number | null; end?: number | null })[] };
        for (const it of s.items) {
          if (isVoiceItemPending(it)) pending.add(`${s.folder}\u0000${s.key}:${it.no}`);
        }
      }
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < list.length) {
          const [k, v] = list[cursor++];
          if (!(await probeOne(v.url))) {
            missing.add(k);
            byFolder[v.folder].missing++;
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, () => worker()));
      return { total: list.length, missing, pending, byFolder };
    })();
  }
  return cached;
}