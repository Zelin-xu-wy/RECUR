import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, CalendarDays, ChevronRight, Play, Plus, Target } from '../ui/icons';
import { useApp, kpDisplayName, kpChapterName, mistakesFor } from '../state/store';
import { SUBJECT_SHORT } from '../content/bank';
import {
  clearBuilderSeed,
  continueConfirm,
  continueMistake,
  dueMistakes,
  dueText,
  examCountdown,
  getMistake,
  getQuickSize,
  navigate,
  openCapture,
  openMistake,
  pendingMistakes,
  quickPracticeCapacity,
  quickSizeOptions,
  recordChainResult,
  recordFeynmanResult,
  resolveQuickSize,
  setInterleaveStrength,
  setQuickSize,
  setRuleSheet,
  startDueSession,
  startQuickPractice,
  today,
} from '../state/store';
import type { QuickSize } from '../state/store';
import { INTERLEAVE_LABEL, MASTERY_LABEL, MASTERY_TONE } from '../domain/types';
import type { InterleaveStrength, Mistake } from '../domain/types';
import { sqGateStatus } from '../domain/sq';
import { Button, Chip, Dialog, Note, Segmented, StatusChip, cx } from '../ui/components';
import { QuestionTitle } from '../ui/RichText';
import { EmptyArt } from '../ui/Artwork';
import { CaptureSheet } from './pages-capture';
import { StudyTodayCard } from './pages-study';
import { SubjectSwitch } from './subject-switch';
import type { LayoutMode } from '../app/layout';

function weekdayName(dayStr: string): string {
  const [y, m, d] = dayStr.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][w];
}

function lastResultText(m: Mistake): string {
  if (m.lastResult === 'independent') return '上次：独立做对';
  if (m.lastResult === 'assisted') return '上次：辅助完成';
  if (m.lastResult === 'incorrect') return '上次：答错了';
  if (m.lastResult === 'skipped') return '上次：跳过';
  return '还没有作答记录';
}

export function DueRow({ m, onPractice, onGate }: { m: Mistake; onPractice?: () => void; onGate?: (kind: 'feynman' | 'chain') => void }) {
  const s = useApp();
  const q = s.questions[m.questionId];
  // SQ v2：掌握等级徽标 + 费曼复述 / 知识串联关卡入口（达到基本掌握后解锁）
  const gate = sqGateStatus(m);
  const level = m.masteryLevel ?? 'unmastered';
  return (
    <div className="row" data-sq-due-row="1">
      <div className="row-main">
        <QuestionTitle q={q} className="row-title clamp-1" />
        <div className="row-sub">
          <StatusChip mistake={m} />
          <span className={cx('chip', `tone-${MASTERY_TONE[level]}`)} data-sq-mastery="1">
            {MASTERY_LABEL[level]}
          </span>
          <span>{kpDisplayName(q)}</span>
          <span aria-hidden="true">·</span>
          <span>{lastResultText(m)}</span>
          {gate.needsFeynman ? <Chip tone="pending">待费曼复测</Chip> : null}
          {gate.needsChain ? <Chip tone="pending">待串联校验</Chip> : null}
        </div>
      </div>
      <div className="row-side">
        {gate.needsFeynman && onGate ? (
          <button type="button" className="link-btn" data-sq-gate="feynman" onClick={() => onGate('feynman')}>
            费曼复测
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        ) : null}
        {gate.needsChain && onGate ? (
          <button type="button" className="link-btn" data-sq-gate="chain" onClick={() => onGate('chain')}>
            串联校验
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        ) : null}
        <span className="row-due">{dueText(m)}</span>
        <button type="button" className="link-btn" onClick={onPractice}>
          复习这道
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function TodayPage({ layout }: { layout: LayoutMode }) {
  const s = useApp();
  const L = today();
  const mine = mistakesFor(s.currentSubject, s);
  const due = dueMistakes(s);
  const pending = pendingMistakes(s);
  const cont = continueMistake(s);
  const pendingOthers = pending.filter((m) => m.id !== cont?.id);
  const total = due.length + pending.length;
  const [y, mo, da] = L.split('-').map(Number);
  void y;
  const cd = examCountdown(s);
  // 一键练习题量档位：按当前可选题量动态给档（≤ 容量；不足时给「全部 N 题」）
  const capacity = quickPracticeCapacity();
  const sizeOptions = quickSizeOptions(capacity);
  const [rawQuickN, setRawQuickN] = useState<QuickSize>(getQuickSize());
  const quickN = resolveQuickSize(rawQuickN, capacity);
  useEffect(() => {
    if (sizeOptions.length === 0) return;
    const normalized = resolveQuickSize(rawQuickN, capacity);
    if (normalized !== rawQuickN) {
      setRawQuickN(normalized);
      setQuickSize(normalized);
    }
  }, [capacity, sizeOptions.length, rawQuickN]);
  /** SQ v2：费曼复述 / 知识串联关卡弹层（口述自评；语音打分接口预留，本次不接麦克风） */
  const [gate, setGate] = useState<{ kind: 'feynman' | 'chain'; mistakeId: string } | null>(null);
  const interleave = (s.settings?.interleaveStrength === 'light' ? 'light' : 'strong') as InterleaveStrength;
  const examLabel =
    cd.days > 0 ? `距 2027 天津单招 还有 ${cd.days} 天` : cd.days === 0 ? '今天就是 2027 天津单招 考试日' : `2027 天津单招 已过 ${Math.abs(cd.days)} 天`;

  const headCount = total;
  const h1 = headCount > 0 ? `今天，先把这 ${headCount} 道拿下。` : '今天没有到期的错题。';
  const lead =
    due.length > 0
      ? `到期复习 ${due.length} 道${pending.length ? `，另有 ${pending.length} 道题等你确认卡点` : ''}。先做哪个都行，从小的开始。`
      : pending.length > 0
        ? `有 ${pending.length} 道题等你确认卡点。从小的开始。`
        : '错题本里暂时没有排期。可以收一道今天不会的题。';

  const recent = [...mine]
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .filter((m) => m.status !== 'needs_confirmation')
    .slice(0, 3);

  const weekAgo = Date.now() - 7 * 86400_000;
  const independentWeek = mine.reduce(
    (n, m) => n + m.attempts.filter((a) => a.result === 'independent' && new Date(a.at).getTime() >= weekAgo).length,
    0,
  );
  const eliminatedCount = mine.filter((m) => m.status === 'eliminated').length;

  const compactOrPhone = layout === 'phone' || layout === 'compact' || layout === 'tablet-v';

  // 手机：吸底次按钮（收题）；桌面/平板：标题区的次按钮
  const captureButton = (
    <Button variant="secondary" icon={<Plus size={18} aria-hidden="true" />} onClick={openCapture}>
      收一道不会的题
    </Button>
  );

  return (
    <div className="page page-today-inner">
      <header className="today-head">
        <div className="today-head-text">
          <h1 className="h1">{h1}</h1>
          <div className="exam-row">
            <button type="button" className="exam-pill" onClick={() => navigate('me')} title="点击去「我的」修改考试日">
              <CalendarDays size={16} aria-hidden="true" />
              <span>{examLabel}</span>
            </button>
            <span className="caption exam-date-note">考试日 {cd.date} · 可改</span>
          </div>
          <p className="lead today-lead">{lead}</p>
          <div className="meta-line">
            <span className="meta-date">
              <CalendarDays size={15} aria-hidden="true" />
              {mo}月{da}日 · {weekdayName(L)}
            </span>
            <span>天津单招 · {SUBJECT_SHORT[s.currentSubject]}</span>
            <Chip tone="active">五科真题库已接入</Chip>
          </div>
          <div className="today-subject-row">
            <SubjectSwitch />
          </div>
        </div>
        {!compactOrPhone ? <div className="today-head-action">{captureButton}</div> : null}
      </header>

      <StudyTodayCard />

      {s.bank.status === 'loading' ? (
        <Note tone="info">正在载入{SUBJECT_SHORT[s.currentSubject]}真实题库，题量与知识点来自本地题库文件…</Note>
      ) : null}
      {s.bank.status === 'error' ? <Note tone="warn">题库载入失败：{s.bank.message}</Note> : null}

      {/* 主任务表面：白底 18px 字，非玻璃、无阴影 */}
      <section className="card task-card" aria-labelledby="task-title">
        <div className="task-card-main">
          {due.length > 0 ? (
            <>
              <h2 className="h3" id="task-title">
                今日到期复习
              </h2>
              <p className="task-meta">
                {due.length} 道 · 约 {due.length * 3} 分钟
              </p>
              <p className="task-first">
                第一题：{kpDisplayName(s.questions[due[0].questionId])} · {kpChapterName(s.questions[due[0].questionId])}
              </p>
            </>
          ) : (
            <>
              <EmptyArt kind="due" alt="" size={72} />
              <h2 className="h3" id="task-title">
                今天没有到期复习
              </h2>
              <p className="task-meta">点「一键练习」自动组一组题，不用自己挑。</p>
            </>
          )}
        </div>
        <div className="task-card-side">
          <div className="task-card-cta">
            {due.length > 0 ? <Button onClick={() => startDueSession(due.map((m) => m.id))}>开始复习</Button> : null}
            <Button
              variant={due.length > 0 ? 'secondary' : undefined}
              icon={<Play size={16} aria-hidden="true" />}
              onClick={() => void startQuickPractice(quickN)}
            >
              一键练习
            </Button>
          </div>
          {sizeOptions.length > 0 ? (
            <div className="quick-size-row">
              <span className="caption">每组</span>
              <Segmented
                label="一键练习每组题数"
                value={String(quickN)}
                options={sizeOptions.map((o) => ({ value: String(o.value), label: o.label }))}
                onChange={(v) => {
                  const n = Number(v);
                  setRawQuickN(n);
                  setQuickSize(n);
                }}
              />
            </div>
          ) : null}
          <button
            type="button"
            className="today-builder-entry"
            data-builder-entry="1"
            onClick={() => {
              // 从今日进入组卷 = 全新按条件组卷：清掉上次「题库多选带入」遗留的预选，避免旧预选劫持表单
              clearBuilderSeed();
              navigate('builder');
            }}
          >
            <Target size={16} aria-hidden="true" />
            自定义组卷
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </section>

      <div className="today-grid">
        <div className="today-primary">
          {cont ? (
            <section className="section" aria-labelledby="sec-continue">
              <h2 className="section-title" id="sec-continue">
                继续上次
                {pending.length > 0 ? <Chip tone="pending">待确认 {pending.length}</Chip> : null}
              </h2>
              <div className="list">
                <div className="row">
                  <div className="row-main">
                    <QuestionTitle q={s.questions[cont.questionId]} className="row-title" />
                    <div className="row-sub">
                      <Chip tone="pending">待确认草稿</Chip>
                      <span>约 1–2 分钟</span>
                    </div>
                  </div>
                  <div className="row-side">
                    <Button variant="secondary" size="sm" onClick={() => continueConfirm(cont.id)}>
                      继续确认
                    </Button>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {pendingOthers.length > 0 ? (
            <section className="section" aria-labelledby="sec-pending">
              <h2 className="section-title" id="sec-pending">
                还需要确认
                <span className="count">{pendingOthers.length}</span>
              </h2>
              <div className="list">
                {pendingOthers.map((m) => (
                  <div className="row" key={m.id}>
                    <div className="row-main">
                      <QuestionTitle q={s.questions[m.questionId]} className="row-title" />
                      <div className="row-sub">
                        <StatusChip mistake={m} />
                        <span>题面已确认，卡点待确认</span>
                      </div>
                    </div>
                    <div className="row-side">
                      <Button variant="secondary" size="sm" onClick={() => continueConfirm(m.id)}>
                        继续确认
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {due.length > 0 ? (
            <section className="section" aria-labelledby="sec-due">
              <h2 className="section-title" id="sec-due">
                今日到期
                <span className="count">{due.length}</span>
              </h2>
              {/* SQ v2：到期队列已按交错调度器排好（跨章节 / 跨题型）；这里配置交错强度 */}
              <div className="quick-size-row" data-sq-interleave="1">
                <span className="caption">交错强度：{INTERLEAVE_LABEL[interleave]}</span>
                <Segmented
                  label="交错强度"
                  value={interleave}
                  options={[
                    { value: 'light' as InterleaveStrength, label: '轻度交错' },
                    { value: 'strong' as InterleaveStrength, label: '强交错' },
                  ]}
                  onChange={(v) => setInterleaveStrength(v)}
                />
              </div>
              <div className="list">
                {due.map((m) => (
                  <DueRow
                    key={m.id}
                    m={m}
                    onPractice={() => startDueSession([m.id])}
                    onGate={(kind) => setGate({ kind, mistakeId: m.id })}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {recent.length > 0 ? (
            <section className="section" aria-labelledby="sec-recent">
              <h2 className="section-title" id="sec-recent">
                最近错题
              </h2>
              <div className="list">
                {recent.map((m) => (
                  <button type="button" className="row row-btn" key={m.id} onClick={() => openMistake(m.id)}>
                    <div className="row-main">
                      <QuestionTitle q={s.questions[m.questionId]} className="row-title clamp-1" />
                      <div className="row-sub">
                        <StatusChip mistake={m} />
                        <span>{kpDisplayName(s.questions[m.questionId])}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.status === 'eliminated' ? '已消灭' : `下次复习：${dueText(m)}`}</span>
                      </div>
                    </div>
                    <ChevronRight size={18} className="row-chev" aria-hidden="true" />
                  </button>
                ))}
              </div>
              <button type="button" className="link-btn section-more" onClick={() => navigate('mistakes')}>
                查看全部错题
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </section>
          ) : null}

          {compactOrPhone ? (
            <section className="section" aria-labelledby="sec-mastery-mini">
              <h2 className="section-title" id="sec-mastery-mini">
                掌握度
              </h2>
              <MasteryMini />
            </section>
          ) : null}

          <section className="section" aria-labelledby="sec-week">
            <h2 className="section-title" id="sec-week">
              本周节奏
            </h2>
            <div className="weekly-row">
              <div className="weekly-stat">
                <span className="weekly-num">{independentWeek}</span>
                <span className="weekly-label">近 7 天独立做对（道）</span>
              </div>
              <div className="weekly-stat">
                <span className="weekly-num">{eliminatedCount}</span>
                <span className="weekly-label">已消灭（个）</span>
              </div>
              <Chip>真实错题数据</Chip>
            </div>
          </section>
        </div>
      </div>

      {compactOrPhone ? (
        <div className="actionbar glass" role="region" aria-label="收题">
          {captureButton}
        </div>
      ) : null}
      <CaptureSheet />
      <SqGateDialog gate={gate} onClose={() => setGate(null)} />
    </div>
  );
}

/** SQ v2：费曼复述关卡 / 知识串联校验（最小闭环，口述自评；失败降级回队列由 store 写入） */
export function SqGateDialog({ gate, onClose }: { gate: { kind: 'feynman' | 'chain'; mistakeId: string } | null; onClose: () => void }) {
  const s = useApp();
  if (!gate) return null;
  const m = getMistake(gate.mistakeId);
  if (!m) return null;
  const q = s.questions[m.questionId];
  const topic = kpDisplayName(q);
  const chain = m.relatedNodes && m.relatedNodes.length >= 2 ? m.relatedNodes : [topic];
  const isFeynman = gate.kind === 'feynman';
  const done = (recallResult: 'full' | 'partial' | 'forgotten', gapScore: number) => {
    if (isFeynman) recordFeynmanResult(gate.mistakeId, { recallResult, gapScore });
    else recordChainResult(gate.mistakeId, { recallResult, gapScore });
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={isFeynman ? '费曼复测 · 用大白话讲一遍' : '知识串联 · 把关联知识点串成主线'}
      actions={
        isFeynman ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => done('partial', 0.3)}>
              有一两处卡壳
            </Button>
            <Button size="sm" onClick={() => done('full', 0)}>
              讲清了，没卡壳
            </Button>
            <Button variant="quiet" size="sm" onClick={() => done('forgotten', 1)}>
              讲不出来
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" size="sm" onClick={() => done('partial', 0.5)}>
              能串一半
            </Button>
            <Button size="sm" onClick={() => done('full', 0)}>
              能串成主线
            </Button>
            <Button variant="quiet" size="sm" onClick={() => done('forgotten', 1)}>
              只能背单点
            </Button>
          </>
        )
      }
    >
      {isFeynman ? (
        <>
          <p>
            知识点：<strong>{topic}</strong>
          </p>
          <p>合上资料，想象在给同学讲这道题的考点：它是干什么的、为什么这么做、最容易错在哪。卡在哪一步，就如实选。</p>
          <p className="caption">卡壳则回队列；讲清则过关。</p>
        </>
      ) : (
        <>
          <p>串联主线（{MASTERY_LABEL[m.masteryLevel ?? 'unmastered']}）：</p>
          <p>
            <strong>{chain.join(' → ')}</strong>
          </p>
          <p>不看资料，把这几个知识点讲成一条逻辑主线：谁引出谁、各自解决什么问题。</p>
          <p className="caption">串不起来则暂不能「熟练」。</p>
        </>
      )}
    </Dialog>
  );
}

/** 掌握度迷你概览（手机/平板竖屏入口 + 右栏共用） */
export function MasteryMini({ compact }: { compact?: boolean }) {
  const s = useApp();
  const groups = new Map<
    string,
    { pending: number; active: number; observing: number; eliminated: number; name: string; chapter: string }
  >();
  for (const m of mistakesFor(s.currentSubject, s)) {
    const q = s.questions[m.questionId];
    const g = groups.get(m.primaryKpId) ?? {
      pending: 0,
      active: 0,
      observing: 0,
      eliminated: 0,
      name: kpDisplayName(q),
      chapter: kpChapterName(q),
    };
    if (m.status === 'needs_confirmation') g.pending += 1;
    else if (m.status === 'eliminated') g.eliminated += 1;
    else if (m.streak === 2) g.observing += 1;
    else g.active += 1;
    groups.set(m.primaryKpId, g);
  }
  const list = [...groups.entries()];
  if (list.length === 0) {
    return <p className="caption">还没有错题。</p>;
  }
  return (
    <div className={cx('mastery-mini', compact && 'is-compact')}>
      <ul className="mastery-mini-list">
        {list.map(([id, g]) => (
          <li key={id}>
            <span className="mm-name">{g.name}</span>
            <span className="mm-counts">
              {g.pending > 0 ? <span className="mm-pending">待确认 {g.pending}</span> : null}
              {g.active > 0 ? <span>待消灭 {g.active}</span> : null}
              {g.observing > 0 ? <span className="mm-observing">观察中 {g.observing}</span> : null}
              {g.eliminated > 0 ? <span className="mm-eliminated">已消灭 {g.eliminated}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="link-btn section-more" onClick={() => navigate('mastery')}>
        <Target size={15} aria-hidden="true" />
        查看全部掌握度
        <ArrowRight size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

export function TodayRail() {
  return (
    <div className="rail-inner">
      <section aria-labelledby="rail-mastery">
        <h2 className="rail-title" id="rail-mastery">
          学习概览
        </h2>
        <MasteryMini compact />
      </section>
      <section aria-labelledby="rail-rule" className="rail-rule">
        <h2 className="rail-title" id="rail-rule">
          规则速览
        </h2>
        <ul className="rail-rule-list">
          <li>独立做对：没看提示，且自评“真会了”。</li>
          <li>同一道题每天只计 1 次进度：连续 3 个学习日各独立做对 1 次 → 已消灭。</li>
          <li>学习日按北京时间自然日 00:00 切换。</li>
        </ul>
        <button type="button" className="link-btn" onClick={() => setRuleSheet(true)}>
          <BookOpen size={15} aria-hidden="true" />
          查看完整规则
        </button>
      </section>
    </div>
  );
}