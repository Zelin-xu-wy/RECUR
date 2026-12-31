import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronRight, Clock, Play, ShieldCheck, Stop } from '../ui/icons';
import {
  activeSessionMs,
  activeStudySession,
  formatClock,
  formatDayLabel,
  formatDuration,
  formatRemaining,
  formatTimeOfDay,
  sessionOverlapMs,
  studyGoalStatus,
  studyHistory,
  studyStreak,
  weekdayShort,
} from '../domain/studyTime';
import type { StudySession } from '../domain/studyTime';
import { learningDay } from '../domain/schedule';
import {
  openStudyFocusPermission,
  resumeStudyFocus,
  startStudySession,
  stopStudySession,
  useApp,
} from '../state/store';
import { studyFocusMessage } from '../ui/study-focus';
import { Button, Chip, Note, cx } from '../ui/components';
import { EmptyArt } from '../ui/Artwork';
import { navigate } from '../state/store';

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs]);
  return now;
}

/** 今日页顶部的学习计时摘要条：未达标时常驻显示差额，可一键开始/退出 */
export function StudyTodayCard() {
  const s = useApp();
  const now = useNow(1000);
  const day = learningDay(now);
  const status = studyGoalStatus(s.study, day, now);
  const active = activeStudySession(s.study);
  const focusMode = s.studyFocus;

  return (
    <section
      className={cx('study-strip', active && 'is-active', status.reached && 'is-reached')}
      data-study-strip="1"
      data-study-goal-reached={String(status.reached)}
      aria-label="今日学习计时"
    >
      <div className="study-strip-main">
        <div className="study-strip-head">
          <span className="study-strip-title">
            <Clock size={17} aria-hidden="true" />
            今日学习
          </span>
          {active ? (
            <Chip tone="active">
              <span className="study-live-dot" aria-hidden="true" />
              正在记录 {formatClock(activeSessionMs(active, now))}
            </Chip>
          ) : status.reached ? (
            <Chip tone="eliminated">今日已满 4 小时</Chip>
          ) : (
            <Chip tone="pending">还差 {formatRemaining(status.remainingMs)}</Chip>
          )}
        </div>
        <div
          className="progress-track study-strip-track"
          role="progressbar"
          aria-label="今日学习 4 小时目标进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={status.percent}
        >
          <span className={cx('progress-fill', status.reached && 'is-ok')} style={{ width: '100%', transform: `scaleX(${status.percent / 100})` }} />
        </div>
        <div className="study-strip-meta">
          <span>
            {formatDuration(status.totalMs)} / 4 小时
          </span>
          <span aria-hidden="true">·</span>
          <span>{status.reached ? '目标达成' : `还差 ${formatRemaining(status.remainingMs)}`}</span>
          {active && focusMode === 'native' ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="study-strip-focus">
                <ShieldCheck size={14} aria-hidden="true" />
                系统勿扰中
              </span>
            </>
          ) : null}
          {active && (focusMode === 'needs_permission' || focusMode === 'web' || focusMode === 'failed') ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="study-strip-warn">
                {focusMode === 'needs_permission' ? '需授权勿扰权限' : focusMode === 'web' ? '当前未屏蔽通知' : '勿扰开启失败'}
              </span>
            </>
          ) : null}
        </div>
      </div>
      <div className="study-strip-side">
        {active ? (
          <Button variant="danger" size="sm" icon={<Stop size={14} aria-hidden="true" />} onClick={() => stopStudySession()} data-study-stop="today">
            退出学习
          </Button>
        ) : (
          <Button size="sm" icon={<Play size={14} aria-hidden="true" />} onClick={() => startStudySession()} data-study-start="today">
            {status.totalMs > 0 ? '继续记录' : '开始记录'}
          </Button>
        )}
        <button type="button" className="link-btn" onClick={() => navigate('study')}>
          学习记录
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function SessionRow({ session, day, now }: { session: StudySession; day: string; now: number }) {
  const ongoing = session.endedAt === null;
  const ms = sessionOverlapMs(session, day, now);
  return (
    <li className="study-session-row" data-study-session={session.id}>
      <span className="study-session-time">
        {formatTimeOfDay(session.startedAt)} – {ongoing ? '进行中' : formatTimeOfDay(session.endedAt ?? session.startedAt)}
      </span>
      <span className="study-session-dur">{formatDuration(ms)}</span>
    </li>
  );
}

export function StudyPage() {
  const s = useApp();
  const now = useNow(1000);
  const day = learningDay(now);
  const status = studyGoalStatus(s.study, day, now);
  const active = activeStudySession(s.study);
  const focusMode = s.studyFocus;
  const history = studyHistory(s.study, day, now, 7);
  const streak = studyStreak(s.study, day, now);
  const metDays = history.filter((h) => h.reached).length;

  const todaySessions = s.study.sessions
    .filter((se) => sessionOverlapMs(se, day, now) > 0)
    .sort((a, b) => b.startedAt - a.startedAt);

  const activeFocusTone = focusMode === 'native' ? 'ok' : focusMode === 'pending' ? 'info' : 'warn';

  return (
    <div className="page page-study" data-study-page="1" data-study-day={day} data-study-total-ms={Math.round(status.totalMs)}>
      <header className="page-head">
        <div className="study-eyebrow">
          <Clock size={15} aria-hidden="true" />
          学习计时
        </div>
        <h1 className="h1 page-h1">每天学满 4 小时。</h1>
        <p className="lead">
          每次学习前点「开始记录」，期间进入专注模式并屏蔽通知；学完点「退出学习」恢复通知。当天记录不足 4 小时会一直提醒。
        </p>
      </header>

      <div className="study-grid">
        {/* ---------------- 专注计时 ---------------- */}
        <section
          className={cx('card study-timer-card', active && 'is-active', status.reached && 'is-reached')}
          aria-labelledby="study-timer-title"
        >
          <div className="study-card-head">
            <h2 className="section-title" id="study-timer-title">
              专注计时
            </h2>
            {active ? (
              <Chip tone="active">
                <span className="study-live-dot" aria-hidden="true" />
                正在记录
              </Chip>
            ) : status.reached ? (
              <Chip tone="eliminated">今日已达标</Chip>
            ) : (
              <Chip tone="pending">今日未达标</Chip>
            )}
          </div>

          <div className="study-clock-wrap">
            <div className="study-clock" data-study-clock="1" data-study-active={String(Boolean(active))}>
              {formatClock(active ? activeSessionMs(active, now) : status.totalMs)}
            </div>
            <p className="study-clock-sub">
              {active ? '本次已记录' : '今日已记录'}
              <span aria-hidden="true"> · </span>
              今日累计 {formatDuration(status.totalMs)} / 4 小时
            </p>
          </div>

          <div
            className="progress-track study-main-track"
            role="progressbar"
            aria-label="今日学习 4 小时目标进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={status.percent}
          >
            <span className={cx('progress-fill', status.reached && 'is-ok')} style={{ width: '100%', transform: `scaleX(${status.percent / 100})` }} />
          </div>
          <div className="study-goal-line">
            <span className="study-goal-pct">{status.percent}%</span>
            <span>{status.reached ? '今天已学满 4 小时，目标达成。' : `还差 ${formatRemaining(status.remainingMs)} 满 4 小时。`}</span>
          </div>

          {active ? (
            <div className="study-focus-box" data-study-focus-mode={focusMode}>
              <Note tone={activeFocusTone}>
                <div className="study-focus-body">
                  <span className="study-focus-text">{studyFocusMessage(focusMode)}</span>
                  {focusMode === 'needs_permission' ? (
                    <span className="study-focus-actions">
                      <Button variant="secondary" size="sm" onClick={() => openStudyFocusPermission()}>
                        去授权勿扰权限
                      </Button>
                      <Button variant="quiet" size="sm" onClick={() => resumeStudyFocus()}>
                        已授权，重新检测
                      </Button>
                    </span>
                  ) : focusMode === 'failed' ? (
                    <span className="study-focus-actions">
                      <Button variant="secondary" size="sm" onClick={() => resumeStudyFocus()}>
                        重试开启勿扰
                      </Button>
                    </span>
                  ) : null}
                </div>
              </Note>
            </div>
          ) : null}

          <div className="study-actions">
            {active ? (
              <Button
                variant="danger"
                block
                icon={<Stop size={17} aria-hidden="true" />}
                onClick={() => stopStudySession()}
                data-study-stop="page"
              >
                退出学习并恢复通知
              </Button>
            ) : (
              <Button
                block
                icon={<Play size={17} aria-hidden="true" />}
                onClick={() => startStudySession()}
                data-study-start="page"
              >
                开始记录学习
              </Button>
            )}
            <p className="caption study-action-note">
              {active
                ? '退出后结束本次计时，并恢复系统通知；本次时长自动记入今天。'
                : '开始后立即计时并请求系统勿扰；即使刷新或重开应用，进行中的记录也会保留。'}
            </p>
          </div>
        </section>

        {/* ---------------- 每日目标 ---------------- */}
        <section className="card study-goal-card" aria-labelledby="study-goal-title">
          <h2 className="section-title" id="study-goal-title">
            每日目标
          </h2>
          <div className="study-goal-hero">
            <span className="study-goal-num">4</span>
            <span className="study-goal-unit">小时 / 天</span>
          </div>
          <div className="study-goal-stats">
            <div className="study-stat">
              <span className="study-stat-val">{streak}</span>
              <span className="study-stat-label">连续达标天数</span>
            </div>
            <div className="study-stat">
              <span className="study-stat-val">{metDays} / 7</span>
              <span className="study-stat-label">近 7 天达标</span>
            </div>
          </div>
          <Note tone={status.reached ? 'ok' : 'warn'}>
            {status.reached ? (
              <span className="study-goal-note">
                <CheckCircle2 size={15} aria-hidden="true" />
                今天已学满 4 小时，继续保持。
              </span>
            ) : (
              <span className="study-goal-note">
                <AlertCircle size={15} aria-hidden="true" />
                今天还差 {formatRemaining(status.remainingMs)} 才满 4 小时。
              </span>
            )}
          </Note>
          <ul className="study-rules">
            <li>每日目标 4 小时（240 分钟），按北京时间自然日累计。</li>
            <li>未达标时：20:00、21:30、22:30 各提醒一次；今日页和学习记录页常驻差额提示。</li>
            <li>跨零点自动拆分到两天，不会把通宵时长全算给某一天。</li>
          </ul>
        </section>

        {/* ---------------- 近 7 天 ---------------- */}
        <section className="card study-history-card" aria-labelledby="study-history-title">
          <div className="study-card-head">
            <h2 className="section-title" id="study-history-title">
              近 7 天
            </h2>
            <span className="caption">每天 4 小时为达标</span>
          </div>
          <ul className="study-history-list">
            {history.map((h) => (
              <li key={h.day} className="study-day-row" data-study-day-row={h.day} data-study-day-reached={String(h.reached)}>
                <span className="study-day-label">
                  {formatDayLabel(h.day, day)}
                  <span className="study-day-week">{weekdayShort(h.day)}</span>
                </span>
                <div className="progress-track study-day-track" aria-hidden="true">
                  <span className={cx('progress-fill', h.reached && 'is-ok')} style={{ width: '100%', transform: `scaleX(${h.percent / 100})` }} />
                </div>
                <span className="study-day-dur">{formatDuration(h.totalMs)}</span>
                <span className={cx('study-day-state', h.reached ? 'is-ok' : 'is-miss')}>{h.reached ? '达标' : '未达标'}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- 今日明细 ---------------- */}
        <section className="card study-sessions-card" aria-labelledby="study-sessions-title">
          <div className="study-card-head">
            <h2 className="section-title" id="study-sessions-title">
              今日明细
            </h2>
            <span className="caption">{todaySessions.length} 段记录</span>
          </div>
          {todaySessions.length === 0 ? (
            <>
              <EmptyArt kind="study" alt="" className="empty-art" />
              <p className="caption study-empty">今天还没有记录。学习前点一下「开始记录学习」，时长会自动累计。</p>
            </>
          ) : (
            <ul className="study-session-list">
              {todaySessions.map((se) => (
                <SessionRow key={se.id} session={se} day={day} now={now} />
              ))}
            </ul>
          )}
          <p className="caption study-sessions-foot">
            累计 {formatDuration(status.totalMs)} / 4 小时{status.reached ? '' : ` · 还差 ${formatRemaining(status.remainingMs)}`}
          </p>
        </section>
      </div>
    </div>
  );
}