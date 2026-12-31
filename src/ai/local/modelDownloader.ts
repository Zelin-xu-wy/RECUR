/**
 * 1.3.0 端侧模型 · 首用下载器（W2 离线工程线）
 *
 * 口径（plan §2.4 / §7.2 / §v2.4-1）：
 *   - 通道：hf-mirror.com（HF 直连不可达，W1 实测）；支持 Range 断点续传、分片重试；
 *   - 落盘：应用私有外部目录 getExternalFilesDir()（与语音目录同策略），不申请公共存储权限，
 *     卸载随包清理；**权重绝不进 APK assets**；
 *   - 校验：SHA256 + 字节数与发布清单一致；缺失 / 损坏不启动推理，触发重下；失败回滚，
 *     最终路径不留半截文件（半截内容只在 `.part` 临时文件）；
 *   - 缓存目录只写 D 盘（PC 开发）/ 私有外部目录（平板）。
 *
 * 本文件是纯内核（fs / http / digest 全部注入，便于单测）；浏览器 / 原生适配层在真机线接入。
 * 不打包任何权重；清单内的 sha256 全量值在发布前补齐（空串 = 未校验，按 absent 处理）。
 */

export interface ModelFileSpec {
  id: string;
  /** 落盘文件名（私有目录内） */
  fileName: string;
  /** hf-mirror 直链（https://hf-mirror.com/<repo>/resolve/main/<file>） */
  url: string;
  /** 发布清单 SHA256（hex 64）；空串 = 未发布校验值，不视为就位 */
  sha256: string;
  /** 期望字节数（防截断） */
  bytes: number;
  /** 视觉投影；纯文本会话不挂载（plan §4.1） */
  mmproj?: boolean;
}

export interface ModelManifest {
  modelId: string;
  version: string;
  files: ModelFileSpec[];
}

export type DownloadOutcome =
  | { ok: true; path: string; bytes: number; sha256: string; resumed: boolean; skipped: boolean }
  | { ok: false; reason: string; fileName: string };

/** 注入的文件系统（测试用内存桩；真机侧对接 Web 原生文件通道） */
export interface DownloadFs {
  exists(path: string): boolean;
  size(path: string): number;
  readAll(path: string): Promise<Uint8Array>;
  append(path: string, chunk: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  mkdir(dir: string): Promise<void>;
}

/** 注入的 HTTP 通道；Range 未命中时服务端可回 200 全量，内核据此从头重下 */
export interface DownloadHttp {
  /** 拉取 [start, end] 闭区间；status=206 分片 / 200 全量 */
  getRange(url: string, start: number, end: number): Promise<{ status: number; body: Uint8Array }>;
}

export interface DownloaderEnv {
  fs: DownloadFs;
  http: DownloadHttp;
  digest(data: Uint8Array): Promise<string>;
  /** 单片大小（字节），默认 16 MiB；断点续传按单片推进 */
  chunkBytes?: number;
  /** 单片失败重试次数（默认 3） */
  retries?: number;
}

const CHUNK = 16 * 1024 * 1024;

async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 默认摘要实现（WebCrypto / Node 22 webcrypto 通用） */
export const defaultDigest = (data: Uint8Array): Promise<string> => sha256Hex(data);

function joinPath(dir: string, name: string): string {
  return dir.endsWith('/') || dir.endsWith('\\') ? dir + name : `${dir}/${name}`;
}

/**
 * 校验单个文件是否就位：存在 + 字节数一致 + SHA256 一致。
 * sha256 为空串时一律视为未就位（禁止把未校验权重当 ready）。
 */
export async function isVerified(
  spec: ModelFileSpec,
  finalPath: string,
  fs: DownloadFs,
  digest: DownloaderEnv['digest'],
): Promise<boolean> {
  if (!spec.sha256) return false;
  if (!fs.exists(finalPath)) return false;
  if (fs.size(finalPath) !== spec.bytes) return false;
  const raw = await fs.readAll(finalPath);
  const actual = await digest(raw);
  return actual.toLowerCase() === spec.sha256.toLowerCase();
}

/** 下载（含续传 / 重试 / 校验 / 回滚）；不落半截文件到最终路径 */
export async function ensureFile(
  spec: ModelFileSpec,
  dir: string,
  env: DownloaderEnv,
): Promise<DownloadOutcome> {
  const fs = env.fs;
  const chunk = env.chunkBytes ?? CHUNK;
  const retries = env.retries ?? 3;
  const finalPath = joinPath(dir, spec.fileName);
  const partPath = `${finalPath}.part`;

  await fs.mkdir(dir);

  if (await isVerified(spec, finalPath, fs, env.digest)) {
    return { ok: true, path: finalPath, bytes: spec.bytes, sha256: spec.sha256, resumed: false, skipped: true };
  }

  let resumed = false;
  let attempts = 0;

  while (attempts <= retries) {
    try {
      let start = fs.exists(partPath) ? fs.size(partPath) : 0;
      resumed = start > 0;
      while (start < spec.bytes) {
        const end = Math.min(spec.bytes - 1, start + chunk - 1);
        const { status, body } = await env.http.getRange(spec.url, start, end);
        if (body.length === 0) break; // EOF：交给下方字节数校验拦截截断 / 超短响应
        if (status === 200) {
          // 服务端忽略 Range：从头重下，丢弃已有 .part
          if (fs.exists(partPath)) await fs.remove(partPath);
          start = 0;
          await fs.append(partPath, body);
          start += body.length;
        } else {
          await fs.append(partPath, body);
          start += body.length;
        }
      }

      const raw = await fs.readAll(partPath);
      const actual = await env.digest(raw);
      if (raw.length !== spec.bytes) {
        await fs.remove(partPath);
        return { ok: false, reason: `size-mismatch:${raw.length}!=${spec.bytes}`, fileName: spec.fileName };
      }
      if (spec.sha256 && actual.toLowerCase() !== spec.sha256.toLowerCase()) {
        await fs.remove(partPath);
        return { ok: false, reason: 'sha256-mismatch', fileName: spec.fileName };
      }

      await fs.rename(partPath, finalPath);
      return { ok: true, path: finalPath, bytes: spec.bytes, sha256: spec.sha256, resumed, skipped: false };
    } catch (err) {
      attempts += 1;
      if (attempts > retries) {
        if (fs.exists(partPath)) await fs.remove(partPath);
        const msg = (err as { message?: string })?.message || 'download-failed';
        return { ok: false, reason: `download-failed:${msg.slice(0, 80)}`, fileName: spec.fileName };
      }
    }
  }
  return { ok: false, reason: 'retries-exhausted', fileName: spec.fileName };
}

/** 按清单逐个就位；任一失败即整体失败（不上半套权重进推理） */
export async function ensureWeights(
  manifest: ModelManifest,
  dir: string,
  env: DownloaderEnv,
): Promise<{ ok: boolean; files: DownloadOutcome[] }> {
  const files: DownloadOutcome[] = [];
  for (const spec of manifest.files) {
    const out = await ensureFile(spec, dir, env);
    files.push(out);
    if (!out.ok) return { ok: false, files };
  }
  return { ok: true, files };
}

/**
 * 打包防线：发布前扫描拟打入 APK assets 的清单，出现 .gguf / .gguf 权重即拦截。
 * （plan §7.2：native 库可入 jniLibs，权重绝不入 assets。）
 */
export function assertNoWeightsBundled(assetPaths: string[]): void {
  const bad = assetPaths.filter((p) => /\.gguf(\.bin)?$/i.test(p));
  if (bad.length > 0) {
    throw new Error(`weights-must-not-bundle:${bad.slice(0, 3).join(',')}`);
  }
}
