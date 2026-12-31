/**
 * A7 英语跟读录音模块：getUserMedia → MediaRecorder → Blob URL（不写文件、不上传）。
 *
 * 兼容 / 兜底：
 * - 优先 navigator.mediaDevices.getUserMedia；
 * - 退一步 webkitGetUserMedia（旧 WebView）；
 * - 壳桥 window.RECURNative.getMicrophone（壳若后续提供则用；当前契约未提供，走兜底）；
 * - 三者都没有 / MediaRecorder 不支持 / 权限被拒 → status='unavailable'，给出明确文案，不崩、不影响原有播放。
 *
 * 释放：stop 所有 tracks；重录 / 卸载时 revokeObjectURL。
 */
import { useEffect, useRef, useState } from 'react';

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'ready' | 'unavailable';

export interface RecorderResult {
  blobUrl: string;
  seconds: number;
  mimeType: string;
}

export const RECORDER_UNAVAILABLE_MSG = '麦克风不可用或被拒：请在系统弹窗里允许录音权限';

/** 单次跟读录音上限（秒），到点自动停 */
export const MAX_RECORD_SECONDS = 4;

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

interface RecorderInternals {
  stream: MediaStream | null;
  mediaRecorder: MediaRecorder | null;
  chunks: BlobPart[];
  startedAt: number;
  autoStopTimer: number | null;
  tickTimer: number | null;
  resultUrl: string | null;
}

function stopTracks(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      /* 轨道已释放，忽略 */
    }
  });
}

function releaseInternals(r: RecorderInternals): void {
  if (r.autoStopTimer != null) {
    window.clearTimeout(r.autoStopTimer);
    r.autoStopTimer = null;
  }
  if (r.tickTimer != null) {
    window.clearInterval(r.tickTimer);
    r.tickTimer = null;
  }
  const rec = r.mediaRecorder;
  if (rec) {
    rec.onstop = null;
    rec.ondataavailable = null;
    if (rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        /* 忽略 */
      }
    }
  }
  stopTracks(r.stream);
  r.stream = null;
  r.mediaRecorder = null;
  r.chunks = [];
  if (r.resultUrl) {
    try {
      URL.revokeObjectURL(r.resultUrl);
    } catch {
      /* 忽略 */
    }
    r.resultUrl = null;
  }
}

type GumFn = (c: MediaStreamConstraints) => Promise<MediaStream>;

function pickGetUserMedia(): GumFn | null {
  const nav = navigator as unknown as {
    mediaDevices?: { getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream> };
    webkitGetUserMedia?: (
      c: MediaStreamConstraints,
      ok: (s: MediaStream) => void,
      err: (e: unknown) => void,
    ) => void;
  };
  if (nav.mediaDevices?.getUserMedia) {
    const gum = nav.mediaDevices.getUserMedia.bind(nav.mediaDevices);
    return (c) => gum(c);
  }
  if (typeof nav.webkitGetUserMedia === 'function') {
    const legacy = nav.webkitGetUserMedia;
    return (c) =>
      new Promise<MediaStream>((resolve, reject) => {
        legacy.call(navigator, c, resolve, reject);
      });
  }
  return null;
}

/** 壳桥兜底：壳若在 window.RECURNative 上暴露 getMicrophone，返回 MediaStream 则直接用。 */
function pickBridgeStream(): MediaStream | null {
  const w = window as unknown as {
    RECURNative?: { getMicrophone?: () => unknown };
  };
  const bridge = w.RECURNative;
  if (bridge && typeof bridge.getMicrophone === 'function') {
    try {
      const s = bridge.getMicrophone();
      if (s instanceof MediaStream) return s;
    } catch {
      /* 桥抛错 → 走兜底文案 */
    }
  }
  return null;
}

function classifyError(e: unknown): string {
  const name =
    e instanceof DOMException ? e.name : (e as { name?: string } | null)?.name;
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '未检测到可用麦克风设备';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '麦克风被其他应用占用，请关闭后重试';
  }
  return RECORDER_UNAVAILABLE_MSG;
}

export interface VoiceRecorder {
  status: RecorderStatus;
  result: RecorderResult | null;
  /** 录音中已录秒数 / 成品总秒数 */
  elapsed: number;
  errorMsg: string | null;
  start: (maxSeconds?: number) => Promise<void>;
  stop: () => void;
  reset: () => void;
}

export function useVoiceRecorder(): VoiceRecorder {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [result, setResult] = useState<RecorderResult | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const ref = useRef<RecorderInternals>({
    stream: null,
    mediaRecorder: null,
    chunks: [],
    startedAt: 0,
    autoStopTimer: null,
    tickTimer: null,
    resultUrl: null,
  });
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      releaseInternals(ref.current);
    };
  }, []);

  const clearTimers = (): void => {
    const r = ref.current;
    if (r.autoStopTimer != null) {
      window.clearTimeout(r.autoStopTimer);
      r.autoStopTimer = null;
    }
    if (r.tickTimer != null) {
      window.clearInterval(r.tickTimer);
      r.tickTimer = null;
    }
  };

  const stop = (): void => {
    const r = ref.current;
    clearTimers();
    const rec = r.mediaRecorder;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        stopTracks(r.stream);
      }
    } else {
      stopTracks(r.stream);
    }
  };

  const reset = (): void => {
    releaseInternals(ref.current);
    if (!aliveRef.current) return;
    setStatus('idle');
    setResult(null);
    setElapsed(0);
    setErrorMsg(null);
  };

  const start = async (maxSeconds: number = MAX_RECORD_SECONDS): Promise<void> => {
    releaseInternals(ref.current);
    if (!aliveRef.current) return;

    const gum = pickGetUserMedia();
    const bridgeStream = pickBridgeStream();
    if ((!gum && !bridgeStream) || typeof MediaRecorder === 'undefined') {
      setStatus('unavailable');
      setErrorMsg(RECORDER_UNAVAILABLE_MSG);
      return;
    }

    setStatus('requesting');
    setErrorMsg(null);
    setResult(null);
    setElapsed(0);

    try {
      const stream = bridgeStream ?? (await gum!({ audio: true }));
      if (!aliveRef.current) {
        stopTracks(stream);
        return;
      }

      let mimeType = '';
      if (typeof MediaRecorder.isTypeSupported === 'function') {
        for (const cand of MIME_CANDIDATES) {
          try {
            if (MediaRecorder.isTypeSupported(cand)) {
              mimeType = cand;
              break;
            }
          } catch {
            /* 逐个探测，忽略单项异常 */
          }
        }
      }

      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const r = ref.current;
      r.stream = stream;
      r.mediaRecorder = rec;
      r.chunks = [];
      r.startedAt = Date.now();

      rec.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) r.chunks.push(ev.data);
      };
      rec.onstop = () => {
        clearTimers();
        const type = rec.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(r.chunks, { type });
        const seconds = Math.max(0, Math.round((Date.now() - r.startedAt) / 1000));
        stopTracks(r.stream);
        r.stream = null;
        r.mediaRecorder = null;
        if (!aliveRef.current) return;
        if (r.resultUrl) {
          try {
            URL.revokeObjectURL(r.resultUrl);
          } catch {
            /* 忽略 */
          }
          r.resultUrl = null;
        }
        const url = URL.createObjectURL(blob);
        r.resultUrl = url;
        setResult({ blobUrl: url, seconds, mimeType: type });
        setElapsed(seconds);
        setStatus('ready');
      };

      rec.start();
      setStatus('recording');
      r.tickTimer = window.setInterval(() => {
        setElapsed(
          Math.min(maxSeconds, Math.max(0, Math.round((Date.now() - r.startedAt) / 1000))),
        );
      }, 200);
      r.autoStopTimer = window.setTimeout(() => stop(), maxSeconds * 1000);
    } catch (e) {
      releaseInternals(ref.current);
      if (!aliveRef.current) return;
      setStatus('unavailable');
      setErrorMsg(classifyError(e));
    }
  };

  return { status, result, elapsed, errorMsg, start, stop, reset };
}
