import { describe, expect, it } from 'vitest';
import {
  assertNoWeightsBundled,
  ensureFile,
  ensureWeights,
  defaultDigest,
  type DownloadFs,
  type DownloadHttp,
  type ModelFileSpec,
} from './modelDownloader';

class MemFs implements DownloadFs {
  private files = new Map<string, Uint8Array>();
  exists(p: string): boolean { return this.files.has(p); }
  size(p: string): number { return this.files.get(p)?.length ?? 0; }
  async readAll(p: string): Promise<Uint8Array> { return this.files.get(p) ?? new Uint8Array(); }
  async append(p: string, chunk: Uint8Array): Promise<void> {
    const cur = this.files.get(p) ?? new Uint8Array();
    const next = new Uint8Array(cur.length + chunk.length);
    next.set(cur, 0);
    next.set(chunk, cur.length);
    this.files.set(p, next);
  }
  async rename(a: string, b: string): Promise<void> {
    this.files.set(b, this.files.get(a) ?? new Uint8Array());
    this.files.delete(a);
  }
  async remove(p: string): Promise<void> { this.files.delete(p); }
  async mkdir(): Promise<void> { /* noop */ }
}

function sha(bytes: Uint8Array): Promise<string> { return defaultDigest(bytes); }

function httpFake(body: Uint8Array, ranges: number[][]): DownloadHttp {
  return {
    async getRange(_url: string, start: number, end: number) {
      ranges.push([start, end]);
      return { status: 206, body: body.slice(start, end + 1) };
    },
  };
}

const PAYLOAD = new TextEncoder().encode('hello-world');

async function makeSpec(over: Partial<ModelFileSpec> = {}): Promise<ModelFileSpec> {
  return {
    id: 't',
    fileName: 'model.gguf',
    url: 'https://hf-mirror.com/repo/resolve/main/model.gguf',
    sha256: await sha(PAYLOAD),
    bytes: PAYLOAD.length,
    ...over,
  };
}

describe('首用下载器：断点续传 / 校验 / 回滚', () => {
  it('完整下载 → 校验通过 → 落最终路径；二次就位跳过', async () => {
    const fs = new MemFs();
    const ranges: number[][] = [];
    const spec = await makeSpec();
    const env = { fs, http: httpFake(PAYLOAD, ranges), digest: defaultDigest };

    const first = await ensureFile(spec, '/models', env);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.skipped).toBe(false);

    const second = await ensureFile(spec, '/models', env);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.skipped).toBe(true);
  });

  it('已有 .part 时从断点续传（Range 起点 = 已落盘字节）', async () => {
    const fs = new MemFs();
    await fs.append('/models/model.gguf.part', PAYLOAD.slice(0, 4));
    const ranges: number[][] = [];
    const spec = await makeSpec();
    const out = await ensureFile(spec, '/models', { fs, http: httpFake(PAYLOAD, ranges), digest: defaultDigest });
    expect(out.ok).toBe(true);
    expect(ranges[0][0]).toBe(4);
    if (out.ok) expect(out.resumed).toBe(true);
  });

  it('SHA256 不一致 → 拒绝并删除半截 .part', async () => {
    const fs = new MemFs();
    const spec = await makeSpec({ sha256: '0'.repeat(64) });
    const out = await ensureFile(spec, '/models', { fs, http: httpFake(PAYLOAD, []), digest: defaultDigest });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('sha256-mismatch');
    expect(fs.exists('/models/model.gguf.part')).toBe(false);
    expect(fs.exists('/models/model.gguf')).toBe(false);
  });

  it('字节数不符 → 拒绝并回滚', async () => {
    const fs = new MemFs();
    const spec = await makeSpec({ bytes: PAYLOAD.length + 5 });
    const out = await ensureFile(spec, '/models', { fs, http: httpFake(PAYLOAD, []), digest: defaultDigest });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toContain('size-mismatch');
  });

  it('清单内任一文件失败 → 整体不就位（不上半套权重）', async () => {
    const fs = new MemFs();
    const good = await makeSpec({ id: 'a', fileName: 'a.gguf' });
    const bad = await makeSpec({ id: 'b', fileName: 'b.gguf', sha256: '1'.repeat(64) });
    const out = await ensureWeights(
      { modelId: 'm', version: 'v', files: [good, bad] },
      '/models',
      { fs, http: httpFake(PAYLOAD, []), digest: defaultDigest },
    );
    expect(out.ok).toBe(false);
  });

  it('打包防线：assets 出现 .gguf 即拦截', () => {
    expect(() => assertNoWeightsBundled(['assets/www/index.html', 'jniLibs/arm64-v8a/libllama.so'])).not.toThrow();
    expect(() => assertNoWeightsBundled(['assets/www/model.gguf'])).toThrow(/weights-must-not-bundle/);
  });
});
