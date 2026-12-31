/// <reference types="vitest/config" />
import { createReadStream, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 英语语音库为可选外置资源（WAV 不随开源仓库分发，见 OPEN-SOURCE-REVIEW.md）。
 * 开发/预览服务器把 `/voice/*` 只读映射到 RECUR_VOICE_ROOT（默认 ./voice-library）。
 * 支持 Range（audio seek 需要 206）。
 */
const VOICE_ROOT = process.env.RECUR_VOICE_ROOT || process.env.RETRACE_VOICE_ROOT || 'voice-library';
const VOICE_02_DIR = process.env.RECUR_VOICE_ROOT_02 || '';
// rel 形如 `02_考纲词汇/xxx.wav`；返回该 rel 所在的父根目录（与 rel 的顶层目录拼接）。
const voiceDirFor = (rel: string): string => {
  const top = rel.split('/')[0];
  if (top === '02_考纲词汇' && VOICE_02_DIR && existsSync(join(VOICE_02_DIR, rel.slice(top.length + 1)))) return dirname(VOICE_02_DIR);
  return VOICE_ROOT;
};

function voiceStatic(): Plugin {
  const handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const rawUrl = (req.url || '').split('?')[0];
    if (!rawUrl.startsWith('/voice/')) return next();
    let rel: string;
    try {
      rel = decodeURIComponent(rawUrl.slice('/voice/'.length));
    } catch {
      res.statusCode = 400;
      res.end('bad path');
      return;
    }
    const root = normalize(voiceDirFor(rel));
    const abs = normalize(join(root, rel));
    if (!abs.startsWith(root.endsWith(sep) ? root : root + sep)) {
      res.statusCode = 403;
      res.end('forbidden');
      return;
    }
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      res.statusCode = 404;
      res.end('voice file not found');
      return;
    }
    const size = statSync(abs).size;
    const ext = extname(abs).toLowerCase();
    const type = ext === '.wav' ? 'audio/wav' : ext === '.csv' ? 'text/csv; charset=utf-8' : ext === '.md' ? 'text/markdown; charset=utf-8' : ext === '.txt' ? 'text/plain; charset=utf-8' : 'application/octet-stream';
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Content-Type', type);
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : size - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end >= size) end = size - 1;
      if (start > end) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
      }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      createReadStream(abs, { start, end }).pipe(res);
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Length', String(size));
    createReadStream(abs).pipe(res);
  };
  return {
    name: 'retrace-voice-static',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  plugins: [react(), voiceStatic()],
  base: './',
  server: { port: 5173, strictPort: false },
  preview: { port: 4173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});