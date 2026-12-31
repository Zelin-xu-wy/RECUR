// 英语语音库数据层：读取 public/content/voice-index.json（由 scripts/build-content.mjs / build-voice-index.mjs 从 index.csv 生成）
// 音频本体不拷贝：vite 中间件把 /voice/* 只读映射到语音库；02 考纲词汇取整改包目录，01/03/04 取旧库根。

export interface PhoneticItem {
  no: number;
  ipa: string;
  category: string;
  example: string;
  file: string;
  seconds: number | null;
  note: string;
}
export interface WordItem {
  no: number;
  word: string;
  pos: string;
  cn: string;
  file: string;
  start: number | null;
  end: number | null;
  note: string;
}
export interface DiscriminationItem {
  no: number;
  word: string;
  file: string;
  start: number | null;
  end: number | null;
  source: string;
  refs: string;
}
export interface WritingItem {
  no: number;
  topic: string;
  wordCount: number | null;
  seconds: number | null;
  file: string;
  segments: string;
  text: string;
}
export interface VoiceIndex {
  generated_at: string;
  format: string;
  sections: {
    phonetics: { key: 'phonetics'; folder: string; title: string; items: PhoneticItem[] };
    words: { key: 'words'; folder: string; title: string; items: WordItem[] };
    discrimination: { key: 'discrimination'; folder: string; title: string; items: DiscriminationItem[] };
    writing: { key: 'writing'; folder: string; title: string; items: WritingItem[] };
  };
  stats: { totalRows: number; uniqueWavReferenced: number; missingWav: number };
}

export type VoiceSectionKey = keyof VoiceIndex['sections'];

function assetUrl(path: string): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}

/** 音频地址：/voice/<中文目录>/<文件名>（中文目录做 encodeURIComponent） */
export function voiceUrl(folder: string, file: string): string {
  return assetUrl(`voice/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`);
}

/** 条目是否待补录：起止秒为空，或零长（end <= start）。整篇条目（音标/范文，无 start/end 字段）不在此列。 */
export function isVoiceItemPending(it: { start?: number | null; end?: number | null }): boolean {
  if (!('start' in it) && !('end' in it)) return false;
  return it.start == null || it.end == null || it.end <= it.start;
}

/** 备注分类：pending=待补录（空时间）；review=存疑待人工听音；recut=已重切（内部痕迹，不展示）；ok=正常。 */
export type VoiceNoteKind = 'ok' | 'pending' | 'review' | 'recut';
export function voiceNoteKind(note: string): VoiceNoteKind {
  if (!note) return 'ok';
  if (note.startsWith('待补录')) return 'pending';
  if (note.startsWith('存疑') || note.startsWith('待人工听音复核')) return 'review';
  if (note.startsWith('已重切')) return 'recut';
  return 'ok';
}

let cached: Promise<VoiceIndex> | null = null;
export function loadVoiceIndex(): Promise<VoiceIndex> {
  if (!cached) {
    cached = fetch(assetUrl('content/voice-index.json'))
      .then((r) => {
        if (!r.ok) throw new Error(`语音索引加载失败 HTTP ${r.status}`);
        return r.json();
      })
      .then((j) => j as VoiceIndex)
      .catch((e) => {
        cached = null;
        throw e;
      });
  }
  return cached;
}

/** 取一个音频条目的整段 URL（忽略起止秒）；分段播放由调用方用 start/end 控制 currentTime */
export function itemUrl(folder: string, file: string, start?: number, end?: number): string {
  const u = voiceUrl(folder, file);
  if (typeof start === 'number' && typeof end === 'number') return `${u}#t=${start},${end}`;
  return u;
}