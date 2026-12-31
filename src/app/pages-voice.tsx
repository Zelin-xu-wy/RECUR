/**
 * 英语语音库页面：48 音标 / 考纲词汇 / 辨音词汇 / 书面表达范文，真实播放本地 WAV。
 * 音频本体不拷贝：vite 中间件把 /voice/* 只读映射到语音库（02 取整改包目录，01/03/04 取旧库根）。
 * 播放器见 src/voice/player.ts（单一共享 Audio 实例，片段用 currentTime + timeupdate 停）。
 */
import { useEffect, useMemo, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import {
  BookPages,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Mic,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Speaker,
  SpeakerFill,
  Stop,
  Waveform,
  X,
} from '../ui/icons';
import { cx } from '../ui/components';
import { EmptyArt } from '../ui/Artwork';
import { loadVoiceIndex, voiceUrl, isVoiceItemPending, voiceNoteKind } from '../content/voice';
import type {
  DiscriminationItem,
  PhoneticItem,
  VoiceIndex,
  WordItem,
  WritingItem,
} from '../content/voice';
import { dispose, useVoicePlayer } from '../voice/player';
import type { PlayTarget, VoiceSectionKey } from '../voice/player';
import { loadVoiceAvailability, resetVoiceAvailabilityCache, voiceFileKey } from '../voice/availability';
import type { VoiceAvailability } from '../voice/availability';
import { RECORDER_UNAVAILABLE_MSG, useVoiceRecorder } from '../voice/recorder';

const WORDS_PER_PAGE = 40;
const DISC_PER_PAGE = 30;
const WRITING_PER_PAGE = 12;

/** 模块级缓存：切 tab 再回来保留搜索 / 首字母 / 页码 / 选中范文（B3） */
const voiceCache = {
  words: { query: '', letter: '全部', page: 1 },
  disc: { query: '', page: 1 },
  writing: { selNo: 0, listPage: 1 },
};

function VoiceSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="skeleton-wrap" role="status" aria-label="语音库加载中">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton-row" key={i}>
          <div className="skeleton-line is-title" />
          <div className="skeleton-line is-sub" />
        </div>
      ))}
    </div>
  );
}

function fmt(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '0.0';
  return n.toFixed(1);
}

/* ------------------------------ 外壳：加载 / 失败 ------------------------------ */

export function VoicePage() {
  const [index, setIndex] = useState<VoiceIndex | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoadError(null);
    loadVoiceIndex()
      .then((idx) => {
        if (alive) setIndex(idx);
      })
      .catch((e: unknown) => {
        if (alive) setLoadError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [retryTick]);

  useEffect(() => () => dispose(), []);

  if (loadError) {
    return (
      <div className="voice-page">
        <div className="voice-error-box" role="alert">
          <h2 className="voice-error-title">语音索引加载失败</h2>
          <p className="voice-error-detail">{loadError}</p>
          <button
            type="button"
            className="voice-btn-primary"
            onClick={() => setRetryTick((t) => t + 1)}
          >
            <RefreshCw size={18} aria-hidden="true" />
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!index) {
    return (
      <div className="voice-page">
        <p className="voice-loading">语音库索引加载中…</p>
        <VoiceSkeleton rows={6} />
      </div>
    );
  }

  return <VoiceBody index={index} />;
}

/* ------------------------------ 主体 ------------------------------ */

/**
 * 分区锚点：点按钮页内滚动到对应分区，不写 hash、不压 history。
 * 本机布局（html,body 100% + body overflow-y:auto）真实滚动容器是 document.body，
 * html / document.scrollingElement / window.scrollY 常为 0；部分 WebView 上
 * scrollIntoView 对 body 滚动器不生效，且 smooth 动画可能在读取时还没落地。
 * 这里先在当前可见语音页实例内定位目标，按视口位置直接把 body / html 两个滚动器
 * 的 scrollTop 写到目标位置，scrollIntoView 仅作 instant 兜底。
 */
function scrollVoiceAnchor(btn: HTMLButtonElement, id: string): void {
  const page = btn.closest('.voice-page');
  const el = page ? page.querySelector<HTMLElement>(`#${id}`) : document.getElementById(id);
  if (!el) return;
  const cur = document.body.scrollTop || document.documentElement.scrollTop || window.scrollY || 0;
  const next = Math.max(0, cur + el.getBoundingClientRect().top);
  document.body.scrollTop = next;
  document.documentElement.scrollTop = next;
  window.scrollTo({ top: next, behavior: 'instant' });
  el.scrollIntoView({ behavior: 'instant', block: 'start' });
}

function VoiceBody({ index }: { index: VoiceIndex }) {
  const player = useVoicePlayer();
  const { phonetics, words, discrimination, writing } = index.sections;
  // 语音文件可用性：探测每个唯一 WAV（HEAD）→ 缺文件的条目要明确标「缺音频」且不可播
  const [avail, setAvail] = useState<VoiceAvailability | null>(null);
  const [probeTick, setProbeTick] = useState(0);
  useEffect(() => {
    let alive = true;
    loadVoiceAvailability(index)
      .then((a) => {
        if (alive) setAvail(a);
      })
      .catch(() => {
        /* 探测失败不阻断页面 */
      });
    return () => {
      alive = false;
    };
  }, [index, probeTick]);
  const missingSet = avail ? avail.missing : null;
  const isMissing = (folder: string, file: string): boolean =>
    missingSet ? missingSet.has(voiceFileKey(folder, file)) : false;
  const missingCount = avail ? avail.missing.size : 0;
  const folderMiss = avail
    ? Object.entries(avail.byFolder)
        .filter(([, v]) => v.missing > 0)
        .map(([k, v]) => `${k} 缺 ${v.missing}/${v.total}`)
        .join('、')
    : '';

  return (
    <div className="voice-page">
      <header className="voice-head">
        <h1 className="voice-h1">英语语音库 · 真人音色本地音频</h1>
        <p className="voice-desc">
          考纲音标 {phonetics.items.length} · 考纲词汇 {words.items.length} · 辨音词汇 {discrimination.items.length} · 范文{' '}
          {writing.items.length}；真人音色本地音频，不联网，点哪条播哪条。
        </p>
        <div className="voice-stats" aria-label="各分区条数">
          <span className="voice-chip">音标 {phonetics.items.length}</span>
          <span className="voice-chip">考纲词汇 {words.items.length}</span>
          <span className="voice-chip">辨音词汇 {discrimination.items.length}</span>
          <span className="voice-chip">范文 {writing.items.length}</span>
        </div>
        {/* 分区跳转：用 button + scrollIntoView，不用 <a href="#…">。
            之前用锚点会往 history 压一条 state=null 的条目，按返回/触发 popstate 时会被当成「回退到今日」。 */}
        <nav className="voice-anchors" aria-label="语音库分区">
          {(
            [
              ['voice-phonetics', '音标'],
              ['voice-words', '考纲词汇'],
              ['voice-discrimination', '辨音词汇'],
              ['voice-writing', '范文'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="voice-anchor-btn"
              data-voice-anchor={id}
              onClick={(e) => scrollVoiceAnchor(e.currentTarget, id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {avail && missingCount > 0 ? (
          <div className="voice-missing-banner" role="alert" data-voice-missing-count={missingCount}>
            <strong>语音文件缺失 {missingCount} 个</strong>：{folderMiss}
            <br />
            缺音频的条目已标成「缺音频」，不能播放（避免点了没声）；重新同步一次语音文件后，点下方「重新检测」。
            <button
              type="button"
              className="voice-missing-retry"
              onClick={() => {
                resetVoiceAvailabilityCache();
                setProbeTick((t) => t + 1);
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              重新检测
            </button>
          </div>
        ) : null}
        {player.error ? (
          <p className="voice-player-error" role="alert">
            <Stop size={16} aria-hidden="true" />
            {player.error}
          </p>
        ) : null}
      </header>

      <PhoneticsSection index={index} player={player} isMissing={isMissing} />
      <WordsSection index={index} player={player} isMissing={isMissing} />
      <DiscriminationSection index={index} player={player} isMissing={isMissing} />
      <WritingSection index={index} player={player} isMissing={isMissing} />
    </div>
  );
}

/* ------------------------------ 播放器目标构造 ------------------------------ */

function targetOf(
  section: VoiceSectionKey,
  folder: string,
  file: string,
  label: string,
  no: number | string,
  start: number | null,
  end: number | null,
): PlayTarget {
  return {
    section,
    key: `${section}:${no}`,
    label,
    url: voiceUrl(folder, file),
    file,
    start,
    end,
  };
}

interface PlayerApi {
  play: (t: PlayTarget) => void;
  stop: () => void;
  isActive: (section: VoiceSectionKey, key: string) => boolean;
  target: PlayTarget | null;
  status: 'idle' | 'loading' | 'playing' | 'error';
  currentTime: number;
}

function SectionHead({
  icon,
  title,
  desc,
  count,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  count: number;
}) {
  return (
    <div className="voice-section-head">
      <span className="voice-section-icon">{icon}</span>
      <div className="voice-section-title-wrap">
        <h2 className="voice-section-title">
          {title}
          <span className="voice-section-count">{count}</span>
        </h2>
        <p className="voice-section-desc">{desc}</p>
      </div>
    </div>
  );
}

/* ------------------------------ A7 跟读：播放标准音 → 录音 → 回放对比 ------------------------------ */

type FollowStage =
  | 'standard'
  | 'ready'
  | 'requesting'
  | 'recording'
  | 'recorded'
  | 'unavailable';

interface FollowReadProps {
  player: PlayerApi;
  target: PlayTarget;
  label: string;
  disabled: boolean;
  variant?: 'card' | 'row' | 'writing';
}

function FollowRead({ player, target, label, disabled, variant = 'card' }: FollowReadProps) {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<'standard' | 'ready'>('standard');
  const rec = useVoiceRecorder();

  // 标准音播完（共享播放器回到 idle）→ 进入可开始录音状态
  useEffect(() => {
    if (stage !== 'standard') return;
    if (player.target == null && player.status === 'idle') setStage('ready');
  }, [player.target, player.status, stage]);

  const followStage: FollowStage =
    rec.status === 'unavailable'
      ? 'unavailable'
      : rec.status === 'requesting'
        ? 'requesting'
        : rec.status === 'recording'
          ? 'recording'
          : rec.status === 'ready'
            ? 'recorded'
            : stage;

  const startFollow = (e: MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    rec.reset();
    setOpen(true);
    player.stop();
    player.play(target);
    setStage('standard');
  };

  const beginRecord = (e: MouseEvent) => {
    e.stopPropagation();
    player.stop();
    void rec.start();
  };

  const stopRecord = (e: MouseEvent) => {
    e.stopPropagation();
    rec.stop();
  };

  const replayStandard = (e: MouseEvent) => {
    e.stopPropagation();
    player.stop();
    player.play(target);
  };

  const retryRecord = (e: MouseEvent) => {
    e.stopPropagation();
    void rec.start();
  };

  const redoRecord = (e: MouseEvent) => {
    e.stopPropagation();
    rec.reset();
    setStage('ready');
  };

  const statusText: string =
    followStage === 'standard'
      ? '正在播放标准音…'
      : followStage === 'ready'
        ? '标准音已播完，可以开始录音'
        : followStage === 'requesting'
          ? '正在请求麦克风权限…'
          : followStage === 'recording'
            ? `录音中… ${rec.elapsed}s`
            : followStage === 'recorded'
              ? `已录 ${rec.result?.seconds ?? rec.elapsed} 秒`
              : (rec.errorMsg ?? RECORDER_UNAVAILABLE_MSG);

  return (
    <div className={cx('voice-follow', `voice-follow--${variant}`)}>
      {!open ? (
        <button
          type="button"
          className="voice-follow-btn"
          data-follow-read
          disabled={disabled}
          aria-label={disabled ? `缺音频 ${label}` : `跟读 ${label}`}
          onClick={startFollow}
        >
          <Mic size={16} aria-hidden="true" />
          跟读
        </button>
      ) : (
        <div
          className="voice-follow-panel"
          onClick={(e) => e.stopPropagation()}
        >
          <p
            className={cx(
              'voice-follow-status',
              followStage === 'recording' && 'is-recording',
              followStage === 'unavailable' && 'is-error',
            )}
            data-follow-status
          >
            {statusText}
          </p>

          <div className="voice-follow-actions">
            {followStage === 'standard' || followStage === 'ready' ? (
              <button
                type="button"
                className="voice-follow-btn"
                data-follow-record
                disabled={disabled}
                onClick={beginRecord}
              >
                <Mic size={16} aria-hidden="true" />
                开始录音
              </button>
            ) : null}
            {followStage === 'requesting' ? (
              <button type="button" className="voice-follow-btn" disabled>
                <Mic size={16} aria-hidden="true" />
                请求权限中…
              </button>
            ) : null}
            {followStage === 'recording' ? (
              <button
                type="button"
                className="voice-follow-btn is-danger"
                data-follow-record
                onClick={stopRecord}
              >
                <Stop size={16} aria-hidden="true" />
                停止
              </button>
            ) : null}
            {followStage === 'recorded' ? (
              <button type="button" className="voice-follow-btn" onClick={redoRecord}>
                <RotateCcw size={16} aria-hidden="true" />
                重录
              </button>
            ) : null}
            {followStage === 'unavailable' ? (
              <button
                type="button"
                className="voice-follow-btn"
                onClick={retryRecord}
              >
                <RefreshCw size={16} aria-hidden="true" />
                重试
              </button>
            ) : null}
          </div>

          {followStage === 'recorded' && rec.result ? (
            <div className="voice-follow-compare">
              <button
                type="button"
                className="voice-follow-replay"
                onClick={replayStandard}
              >
                <Speaker size={16} aria-hidden="true" />
                标准音 · 再听一次
              </button>
              <span className="voice-follow-self-label">我的录音 · 回放</span>
              <audio
                data-follow-playback
                className="voice-follow-audio"
                controls
                src={rec.result.blobUrl}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ 1. 48 音标 ------------------------------ */

function PhoneticsSection({
  index,
  player,
  isMissing,
}: {
  index: VoiceIndex;
  player: PlayerApi;
  isMissing: (folder: string, file: string) => boolean;
}) {
  const sec = index.sections.phonetics;
  return (
    <section className="voice-section" id="voice-phonetics" aria-label="48 个音标">
      <SectionHead
        icon={<Headphones size={20} aria-hidden="true" />}
        title="48 个音标"
        desc="每条独立 WAV，点整卡或喇叭播放；切换曲目自动换下一条。"
        count={sec.items.length}
      />
      <div className="voice-phon-grid">
        {sec.items.map((it: PhoneticItem) => {
          const active = player.isActive('phonetics', String(it.no));
          const miss = isMissing(sec.folder, it.file);
          const target = targetOf(
            'phonetics',
            sec.folder,
            it.file,
            it.ipa,
            it.no,
            null,
            null,
          );
          return (
            <article
              key={it.no}
              className={cx('voice-phon-card', active && 'is-active', miss && 'is-missing')}
              data-voice-active={active ? target.key : undefined}
              data-voice-missing={miss ? '1' : undefined}
              aria-disabled={miss ? 'true' : undefined}
              onClick={() => {
                if (!miss) player.play(target);
              }}
            >
              <div className="phon-top">
                <span className="phon-ipa">{it.ipa}</span>
                {active ? <Waveform size={18} className="phon-wave" aria-hidden="true" /> : null}
              </div>
              <div className="phon-meta">
                <span className="phon-cat">{it.category}</span>
                <span className="phon-example">例词：{it.example}</span>
              </div>
              <div className="phon-foot">
                <span className="phon-sec">{miss ? '缺音频 · ' : ''}{it.seconds ? `${fmt(it.seconds)}s` : '—'}</span>
                <button
                  type="button"
                  className="voice-btn"
                  disabled={miss}
                  aria-label={miss ? `缺音频 ${it.ipa}` : active ? `停止播放音标 ${it.ipa}` : `播放音标 ${it.ipa}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!miss) player.play(target);
                  }}
                >
                  {active ? <SpeakerFill size={18} aria-hidden="true" /> : <Speaker size={18} aria-hidden="true" />}
                </button>
              </div>
              <FollowRead player={player} target={target} label={it.ipa} disabled={miss} variant="card" />
            </article>
          );
        })}
      </div>
    </section>
  );
}

/* ------------------------------ 2. 考纲词汇 ------------------------------ */

function useFilteredWords(
  items: WordItem[],
  query: string,
  letter: string,
): WordItem[] {
  return useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((w) => {
      if (letter !== '全部') {
        const first = w.word.trim().charAt(0).toLowerCase();
        const group = /[a-z]/.test(first) ? first : '其他';
        if (group !== letter) return false;
      }
      if (!q) return true;
      return w.word.toLowerCase().includes(q) || w.cn.toLowerCase().includes(q);
    });
  }, [items, query, letter]);
}

function letterGroups(items: WordItem[]): string[] {
  const set = new Set<string>();
  items.forEach((w) => {
    const f = w.word.trim().charAt(0).toLowerCase();
    set.add(/[a-z]/.test(f) ? f : '其他');
  });
  const letters = Array.from(set).sort();
  return ['全部', ...letters];
}

function SearchBox({
  query,
  onQuery,
  placeholder,
  label,
}: {
  query: string;
  onQuery: (v: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="voice-search">
      <Search size={18} aria-hidden="true" />
      <input
        type="search"
        inputMode="text"
        value={query}
        aria-label={label}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onInput={(e) => onQuery((e.target as HTMLInputElement).value)}
        onCompositionEnd={(e) => onQuery((e.target as HTMLInputElement).value)}
      />
      {query ? (
        <button type="button" className="voice-icon-btn" aria-label="清空搜索" onClick={() => onQuery('')}>
          <X size={16} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function Pager({
  page,
  totalPages,
  onPage,
}: {
  page: number;
  totalPages: number;
  onPage: (p: number) => void;
}) {
  return (
    <div className="voice-pager">
      <button
        type="button"
        className="voice-icon-btn"
        disabled={page <= 1}
        aria-label="上一页"
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft size={18} aria-hidden="true" />
      </button>
      <span className="voice-pager-text">
        第 {page} / {totalPages} 页
      </span>
      <button
        type="button"
        className="voice-icon-btn"
        disabled={page >= totalPages}
        aria-label="下一页"
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

function WordsSection({
  index,
  player,
  isMissing,
}: {
  index: VoiceIndex;
  player: PlayerApi;
  isMissing: (folder: string, file: string) => boolean;
}) {
  const sec = index.sections.words;
  const [query, setQuery] = useState(voiceCache.words.query);
  const [letter, setLetter] = useState(voiceCache.words.letter);
  const [page, setPage] = useState(voiceCache.words.page);

  useEffect(() => {
    voiceCache.words.query = query;
    voiceCache.words.letter = letter;
    voiceCache.words.page = page;
  }, [query, letter, page]);

  const filtered = useFilteredWords(sec.items, query, letter);
  const letters = useMemo(() => letterGroups(sec.items), [sec.items]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / WORDS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const slice = filtered.slice((safePage - 1) * WORDS_PER_PAGE, safePage * WORDS_PER_PAGE);

  const onQuery = (v: string) => {
    setQuery(v);
    setPage(1);
  };
  const onLetter = (l: string) => {
    setLetter(l);
    setPage(1);
  };

  return (
    <section className="voice-section" id="voice-words" aria-label="考纲词汇">
      <SectionHead
        icon={<BookPages size={20} aria-hidden="true" />}
        title="考纲词汇"
        desc="合辑 WAV 内起止秒片段播放；再次点击同一词停止。"
        count={sec.items.length}
      />
      <div className="voice-controls">
        <SearchBox query={query} onQuery={onQuery} placeholder="搜索英文单词或中文释义" label="搜索考纲词汇" />
        <div className="voice-letters" role="group" aria-label="首字母筛选">
          {letters.map((l) => (
            <button
              key={l}
              type="button"
              className={cx('voice-letter', letter === l && 'is-active')}
              aria-pressed={letter === l}
              onClick={() => onLetter(l)}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <ul className="voice-rows">
        {slice.map((w: WordItem) => {
          const active = player.isActive('words', String(w.no));
          const miss = isMissing(sec.folder, w.file);
          const pending = isVoiceItemPending(w);
          const noteKind = voiceNoteKind(w.note);
          const review = noteKind === 'review';
          const off = miss || pending;
          const target = targetOf('words', sec.folder, w.file, w.word, w.no, w.start, w.end);
          const clipLen = w.start != null && w.end != null ? w.end - w.start : null;
          return (
            <li
              key={w.no}
              className={cx('voice-row', active && 'is-active', miss && 'is-missing', pending && 'is-pending')}
              data-voice-active={active ? target.key : undefined}
              data-voice-missing={miss ? '1' : undefined}
              data-voice-pending={pending ? '1' : undefined}
            >
              <div className="voice-row-main">
                <span className="voice-word">{w.word}</span>
                <span className="voice-pos">{w.pos}</span>
                <span className="voice-cn">{w.cn}</span>
                {pending && !review && w.note ? <span className="voice-pending-note">{w.note}</span> : null}
                {review && w.note ? <span className="voice-review-note">{w.note}</span> : null}
              </div>
              <div className="voice-row-side">
                {miss ? <span className="voice-missing-tag">缺音频</span> : null}
                {pending && !miss && !review ? <span className="voice-pending-tag">待补录</span> : null}
                {review && !miss ? <span className="voice-review-tag">存疑待复核</span> : null}
                {active && clipLen != null ? (
                  <span className="voice-progress">
                    {fmt(player.currentTime - (w.start ?? 0))} / {fmt(clipLen)}s
                  </span>
                ) : null}
                <button
                  type="button"
                  className="voice-btn"
                  disabled={off}
                  aria-label={off ? (miss ? `缺音频 ${w.word}` : review ? `存疑复核 ${w.word}` : `待补录 ${w.word}`) : active ? `停止播放 ${w.word}` : `播放 ${w.word}`}
                  onClick={() => {
                    if (!off) player.play(target);
                  }}
                >
                  {active ? <SpeakerFill size={18} aria-hidden="true" /> : <Speaker size={18} aria-hidden="true" />}
                </button>
                <FollowRead player={player} target={target} label={w.word} disabled={off} variant="row" />
              </div>
            </li>
          );
        })}
        {slice.length === 0 ? (
          <li className="voice-empty">
            <EmptyArt kind={sec.items.length === 0 ? 'voice' : 'search'} alt="" className="empty-art" />
            没有匹配的词汇
          </li>
        ) : null}
      </ul>
      <Pager page={safePage} totalPages={totalPages} onPage={setPage} />
    </section>
  );
}

/* ------------------------------ 3. 辨音题词汇 ------------------------------ */

function DiscriminationSection({
  index,
  player,
  isMissing,
}: {
  index: VoiceIndex;
  player: PlayerApi;
  isMissing: (folder: string, file: string) => boolean;
}) {
  const sec = index.sections.discrimination;
  const [query, setQuery] = useState(voiceCache.disc.query);
  const [page, setPage] = useState(voiceCache.disc.page);

  useEffect(() => {
    voiceCache.disc.query = query;
    voiceCache.disc.page = page;
  }, [query, page]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sec.items;
    return sec.items.filter((d) => d.word.toLowerCase().includes(q) || d.refs.toLowerCase().includes(q));
  }, [sec.items, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / DISC_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const slice = filtered.slice((safePage - 1) * DISC_PER_PAGE, safePage * DISC_PER_PAGE);

  return (
    <section className="voice-section" id="voice-discrimination" aria-label="辨音题词汇">
      <SectionHead
        icon={<Waveform size={20} aria-hidden="true" />}
        title="辨音题词汇"
        desc="合辑 WAV 内起止秒片段播放；source 与题号来源可展开查看。"
        count={sec.items.length}
      />
      <div className="voice-controls">
        <SearchBox query={query} onQuery={(v) => { setQuery(v); setPage(1); }} placeholder="搜索单词或题号" label="搜索辨音词汇" />
      </div>
      <ul className="voice-rows">
        {slice.map((d: DiscriminationItem) => {
          const active = player.isActive('discrimination', String(d.no));
          const miss = isMissing(sec.folder, d.file);
          const pending = isVoiceItemPending(d);
          const off = miss || pending;
          const target = targetOf('discrimination', sec.folder, d.file, d.word, d.no, d.start, d.end);
          const clipLen = d.start != null && d.end != null ? d.end - d.start : null;
          return (
            <li
              key={d.no}
              className={cx('voice-row', active && 'is-active', miss && 'is-missing', pending && 'is-pending')}
              data-voice-active={active ? target.key : undefined}
              data-voice-missing={miss ? '1' : undefined}
              data-voice-pending={pending ? '1' : undefined}
            >
              <div className="voice-row-main">
                <span className="voice-word">{d.word}</span>
                <span className="voice-pos">{d.source}</span>
                <details className="voice-refs">
                  <summary>题号来源</summary>
                  <span className="voice-refs-text">{d.refs}</span>
                </details>
              </div>
              <div className="voice-row-side">
                {miss ? <span className="voice-missing-tag">缺音频</span> : null}
                {pending && !miss ? <span className="voice-pending-tag">待补录</span> : null}
                {active && clipLen != null ? (
                  <span className="voice-progress">
                    {fmt(player.currentTime - (d.start ?? 0))} / {fmt(clipLen)}s
                  </span>
                ) : null}
                <button
                  type="button"
                  className="voice-btn"
                  disabled={off}
                  aria-label={off ? (miss ? `缺音频 ${d.word}` : `待补录 ${d.word}`) : active ? `停止播放 ${d.word}` : `播放 ${d.word}`}
                  onClick={() => {
                    if (!off) player.play(target);
                  }}
                >
                  {active ? <SpeakerFill size={18} aria-hidden="true" /> : <Speaker size={18} aria-hidden="true" />}
                </button>
                <FollowRead player={player} target={target} label={d.word} disabled={off} variant="row" />
              </div>
            </li>
          );
        })}
        {slice.length === 0 ? (
          <li className="voice-empty">
            <EmptyArt kind={sec.items.length === 0 ? 'voice' : 'search'} alt="" className="empty-art" />
            没有匹配的词汇
          </li>
        ) : null}
      </ul>
      <Pager page={safePage} totalPages={totalPages} onPage={setPage} />
    </section>
  );
}

/* ------------------------------ 4. 书面表达范文 ------------------------------ */

function WritingSection({
  index,
  player,
  isMissing,
}: {
  index: VoiceIndex;
  player: PlayerApi;
  isMissing: (folder: string, file: string) => boolean;
}) {
  const sec = index.sections.writing;
  const [selNo, setSelNo] = useState<number>(voiceCache.writing.selNo);
  const [listPage, setListPage] = useState(voiceCache.writing.listPage);

  useEffect(() => {
    voiceCache.writing.selNo = selNo;
    voiceCache.writing.listPage = listPage;
  }, [selNo, listPage]);

  const totalListPages = Math.max(1, Math.ceil(sec.items.length / WRITING_PER_PAGE));
  const safeListPage = Math.min(listPage, totalListPages);
  const listSlice = sec.items.slice((safeListPage - 1) * WRITING_PER_PAGE, safeListPage * WRITING_PER_PAGE);
  const active: WritingItem | undefined =
    sec.items.find((w) => w.no === selNo) ?? sec.items[0];

  if (!active) return null;
  const activeTarget = targetOf('writing', sec.folder, active.file, active.topic, active.no, null, null);
  const activePlay = player.isActive('writing', String(active.no));
  const activeMiss = isMissing(sec.folder, active.file);

  return (
    <section className="voice-section" id="voice-writing" aria-label="书面表达范文">
      <SectionHead
        icon={<Play size={20} aria-hidden="true" />}
        title="书面表达范文"
        desc="每篇独立 WAV 整篇播放；右侧保留范文原文换行。"
        count={sec.items.length}
      />
      <div className="voice-writing">
        <div className="voice-writing-list">
          <ul className="voice-writing-items">
            {listSlice.map((w: WritingItem) => {
              const isSel = w.no === active.no;
              const wMiss = isMissing(sec.folder, w.file);
              return (
                <li key={w.no}>
                  <button
                    type="button"
                    className={cx('voice-writing-item', isSel && 'is-active', wMiss && 'is-missing')}
                    data-voice-missing={wMiss ? '1' : undefined}
                    aria-current={isSel ? 'true' : undefined}
                    onClick={() => setSelNo(w.no)}
                  >
                    <span className="voice-writing-topic">{w.topic}</span>
                    <span className="voice-writing-meta">
                      {w.wordCount ? `${w.wordCount} 词` : '—'} · {w.seconds ? `${fmt(w.seconds)}s` : '—'}
                      {wMiss ? ' · 缺音频' : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <Pager page={safeListPage} totalPages={totalListPages} onPage={setListPage} />
        </div>

        <article className={cx('voice-writing-detail', activePlay && 'is-active')} data-voice-active={activePlay ? activeTarget.key : undefined}>
          <div className="voice-writing-detail-head">
            <div>
              <h3 className="voice-writing-topic">{active.topic}</h3>
              <p className="voice-writing-meta-line">
                {active.wordCount ? `${active.wordCount} 词` : '词数未知'} ·{' '}
                {active.seconds ? `${fmt(active.seconds)} 秒` : '时长未知'} · {active.segments}
              </p>
            </div>
            <button
              type="button"
              className="voice-btn-primary"
              disabled={activeMiss}
              aria-label={activeMiss ? `缺音频 范文 ${active.topic}` : activePlay ? `停止播放范文 ${active.topic}` : `播放范文 ${active.topic}`}
              onClick={() => {
                if (!activeMiss) player.play(activeTarget);
              }}
            >
              {activePlay ? <Stop size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
              {activeMiss ? '缺音频' : activePlay ? '停止' : '播放整篇'}
            </button>
            <FollowRead player={player} target={activeTarget} label={active.topic} disabled={activeMiss} variant="writing" />
          </div>
          <div className="voice-writing-text" dir="ltr">
            {active.text}
          </div>
        </article>
      </div>
    </section>
  );
}
