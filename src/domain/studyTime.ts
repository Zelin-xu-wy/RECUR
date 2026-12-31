/**
 * RECUR · 学习计时（纯函数，无 React / DOM 依赖）
 *
 * 规则：
 * - 每次学习前点「开始记录」，退出时结束本次记录；学习时长按 Asia/Shanghai 自然日归属。
 * - 跨零点自动按两天分别累计（不把整段算给开始那天）。
 * - 每日目标固定 4 小时（240 分钟）；未达标时：
 *   1) 今日页 / 学习记录页常驻差额提示；
 *   2) 当天 20:00 / 21:30 / 22:30 三个提醒点各提醒一次（应用在前台时由 App 定时检查触发）。
 * - 进行中的记录持久化在 store 中：刷新/重开应用不会丢，仍按开始时间累计，直到点「退出」。
 */
import type { StudyDay } from './types';
import { addDays, learningDay, TZ_OFFSET_HOURS } from './schedule';

export const STUDY_DAILY_GOAL_MINUTES = 240;
export const STUDY_DAILY_GOAL_MS = STUDY_DAILY_GOAL_MINUTES * 60_000;
/** 小于 1 秒的误触开始/退出不记入，避免脏记录 */
export const STUDY_MIN_SESSION_MS = 1000;
export const STUDY_REMINDER_RETENTION_DAYS = 14;

export const STUDY_REMINDER_SLOTS = [
  { slot: 'evening', atMinute: 20 * 60, label: '20:00' },
  { slot: 'late', atMinute: 21 * 60 + 30, label: '21:30' },
  { slot: 'final', atMinute: 22 * 60 + 30, label: '22:30' },
] as const;

export type StudyReminderSlot = (typeof STUDY_REMINDER_SLOTS)[number]['slot'];

export interface StudySession {
  id: string;
  /** 开始时间（毫秒时间戳） */
  startedAt: number;
  /** 结束时间；null 表示正在进行 */
  endedAt: number | null;
  /** 开始当天的学习日（Asia/Shanghai） */
  day: StudyDay;
}

export interface StudyTimeState {
  sessions: StudySession[];
  /** 当前进行中的会话 id；同一时刻最多一个 */
  activeId: string | null;
  /** 每日已发过的提醒槽位：day -> ['evening', ...] */
  reminderLog: Record<string, StudyReminderSlot[]>;
}

/** 专注模式状态：
 * off=未开始；pending=正在请求；native=系统勿扰已开启；web=仅网页内专注（未屏蔽系统通知）；
 * needs_permission=缺「勿扰权限」；failed=系统勿扰调用失败 */
export type StudyFocusMode = 'off' | 'pending' | 'native' | 'web' | 'needs_permission' | 'failed';

export interface StudyGoalStatus {
  day: StudyDay;
  totalMs: number;
  goalMs: number;
  remainingMs: number;
  reached: boolean;
  /** 0..100（超过目标封顶 100） */
  percent: number;
}

export function emptyStudyTime(): StudyTimeState {
  return { sessions: [], activeId: null, reminderLog: {} };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_SET = new Set<string>(STUDY_REMINDER_SLOTS.map((s) => s.slot));

/** 旧数据 / 损坏数据迁移：可重复执行，结果稳定；保留合法进行中会话，清掉重复 active 与过期提醒 */
export function normalizeStudyTime(raw: unknown, now: number = Date.now()): StudyTimeState {
  if (!raw || typeof raw !== 'object') return emptyStudyTime();
  const r = raw as Partial<StudyTimeState>;
  const rawSessions = Array.isArray(r.sessions) ? r.sessions : [];
  const kept: StudySession[] = [];
  let latestActive: StudySession | null = null;

  for (const item of rawSessions) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Partial<StudySession>;
    if (typeof s.id !== 'string' || !s.id) continue;
    if (typeof s.startedAt !== 'number' || !Number.isFinite(s.startedAt)) continue;
    let endedAt: number | null;
    if (s.endedAt === null || s.endedAt === undefined) endedAt = null;
    else if (typeof s.endedAt === 'number' && Number.isFinite(s.endedAt) && s.endedAt >= s.startedAt) endedAt = s.endedAt;
    else continue; // 结束时间早于开始时间 / 非法值：整条丢弃
    const day = typeof s.day === 'string' && DAY_RE.test(s.day) ? s.day : learningDay(s.startedAt);
    const session: StudySession = { id: s.id, startedAt: s.startedAt, endedAt, day };
    if (endedAt === null) {
      // 只保留最近开始的一个进行中会话；其余异常 active 以 0 时长收起，不污染统计
      if (!latestActive || session.startedAt > latestActive.startedAt) {
        if (latestActive) kept.push({ ...latestActive, endedAt: latestActive.startedAt });
        latestActive = session;
      } else {
        kept.push({ ...session, endedAt: session.startedAt });
      }
    } else {
      kept.push(session);
    }
  }

  if (latestActive) kept.push(latestActive);
  const sessions = kept.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
  const activeId = latestActive?.id ?? null;

  const reminderLog: Record<string, StudyReminderSlot[]> = {};
  const oldest = addDays(learningDay(now), -(STUDY_REMINDER_RETENTION_DAYS - 1));
  const rawLog = r.reminderLog && typeof r.reminderLog === 'object' ? r.reminderLog : {};
  for (const [day, slots] of Object.entries(rawLog)) {
    if (!DAY_RE.test(day) || day < oldest) continue;
    if (!Array.isArray(slots)) continue;
    const clean = Array.from(new Set(slots.filter((x): x is StudyReminderSlot => typeof x === 'string' && SLOT_SET.has(x))));
    if (clean.length > 0) reminderLog[day] = clean;
  }

  return { sessions, activeId, reminderLog };
}

/* ------------------------------------------------------------------ *
 * 时间边界与计时
 * ------------------------------------------------------------------ */

/** 某个学习日（Asia/Shanghai 自然日）00:00 的毫秒时间戳 */
export function dayStartMs(day: StudyDay): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d) - TZ_OFFSET_HOURS * 3600_000;
}

export function dayEndMs(day: StudyDay): number {
  return dayStartMs(day) + 86_400_000;
}

export function activeStudySession(study: StudyTimeState): StudySession | null {
  if (!study.activeId) return null;
  const s = study.sessions.find((x) => x.id === study.activeId && x.endedAt === null);
  return s ?? null;
}

/** 开始一段学习记录；已有进行中的记录时保持原样（幂等） */
export function startStudy(study: StudyTimeState, now: number, id: string): { study: StudyTimeState; session: StudySession; started: boolean } {
  const active = activeStudySession(study);
  if (active) return { study, session: active, started: false };
  const session: StudySession = { id, startedAt: now, endedAt: null, day: learningDay(now) };
  return {
    study: { ...study, sessions: [...study.sessions, session], activeId: id },
    session,
    started: true,
  };
}

/** 结束当前学习记录；不足 1 秒视为误触，丢弃该条 */
export function finishStudy(
  study: StudyTimeState,
  now: number,
): { study: StudyTimeState; session: StudySession | null; recorded: boolean } {
  const active = activeStudySession(study);
  if (!active) return { study, session: null, recorded: false };
  const end = Math.max(now, active.startedAt);
  if (end - active.startedAt < STUDY_MIN_SESSION_MS) {
    return {
      study: { ...study, sessions: study.sessions.filter((s) => s.id !== active.id), activeId: null },
      session: null,
      recorded: false,
    };
  }
  const ended: StudySession = { ...active, endedAt: end };
  return {
    study: { ...study, sessions: study.sessions.map((s) => (s.id === active.id ? ended : s)), activeId: null },
    session: ended,
    recorded: true,
  };
}

/** 进行中会话当前已持续时长 */
export function activeSessionMs(session: StudySession, now: number): number {
  const end = session.endedAt ?? Math.max(now, session.startedAt);
  return Math.max(0, end - session.startedAt);
}

/** 一段会话与某个学习日的重叠毫秒数（跨零点自动拆分） */
export function sessionOverlapMs(session: StudySession, day: StudyDay, now: number): number {
  const start = session.startedAt;
  const end = session.endedAt ?? Math.max(now, start);
  const a = Math.max(start, dayStartMs(day));
  const b = Math.min(end, dayEndMs(day));
  return Math.max(0, b - a);
}

/** 某个学习日已记录总时长（进行中会话算到 now） */
export function studyMsForDay(study: StudyTimeState, day: StudyDay, now: number): number {
  return study.sessions.reduce((sum, s) => sum + sessionOverlapMs(s, day, now), 0);
}

export function studyGoalStatus(study: StudyTimeState, day: StudyDay, now: number = Date.now()): StudyGoalStatus {
  const totalMs = studyMsForDay(study, day, now);
  const remainingMs = Math.max(0, STUDY_DAILY_GOAL_MS - totalMs);
  return {
    day,
    totalMs,
    goalMs: STUDY_DAILY_GOAL_MS,
    remainingMs,
    reached: remainingMs === 0,
    percent: Math.min(100, Math.round((totalMs / STUDY_DAILY_GOAL_MS) * 100)),
  };
}

/** 近 N 天（含 endDay）每日目标汇总，从旧到新 */
export function studyHistory(study: StudyTimeState, endDay: StudyDay, now: number, days = 7): StudyGoalStatus[] {
  const out: StudyGoalStatus[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = addDays(endDay, -i);
    out.push(studyGoalStatus(study, day, now));
  }
  return out;
}

/** 连续达标天数：今天未达标时从昨天起算，避免早上打开就显示 0 打断连续记录 */
export function studyStreak(study: StudyTimeState, endDay: StudyDay, now: number): number {
  let cursor = endDay;
  if (!studyGoalStatus(study, cursor, now).reached) cursor = addDays(cursor, -1);
  let n = 0;
  while (n < 366 && studyGoalStatus(study, cursor, now).reached) {
    n += 1;
    cursor = addDays(cursor, -1);
  }
  return n;
}

/* ------------------------------------------------------------------ *
 * 格式化
 * ------------------------------------------------------------------ */

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function minutesText(totalMinutes: number): string {
  const min = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h > 0 && m > 0) return `${h} 小时 ${m} 分`;
  if (h > 0) return `${h} 小时`;
  return `${m} 分钟`;
}

/** 已记录时长（向下取整到分钟；不足 1 分钟且大于 0 显示「不到 1 分钟」） */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分钟';
  if (ms < 60_000) return '不到 1 分钟';
  return minutesText(Math.floor(ms / 60_000));
}

/** 还差多久（向上取整到分钟，避免「还差 1 分钟」实际已过 59 秒就消失） */
export function formatRemaining(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分钟';
  return minutesText(Math.ceil(ms / 60_000));
}

/** 计时器时钟：HH:MM:SS（超过 99 小时按实际小时数显示） */
export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

/** Asia/Shanghai 的 HH:MM */
export function formatTimeOfDay(ts: number): string {
  const d = new Date(ts + TZ_OFFSET_HOURS * 3600_000);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function weekdayShort(day: StudyDay): string {
  const [y, m, d] = day.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** 今天 / 昨天 / MM-DD */
export function formatDayLabel(day: StudyDay, refDay: StudyDay): string {
  if (day === refDay) return '今天';
  if (day === addDays(refDay, -1)) return '昨天';
  return `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
}

/* ------------------------------------------------------------------ *
 * 每日 4 小时提醒
 * ------------------------------------------------------------------ */

export function cstMinutesOfDay(now: number): number {
  const d = new Date(now + TZ_OFFSET_HOURS * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** 当前时间落在哪个提醒槽位；20:00 前返回 null（只保留页面常驻提示，不弹打扰） */
export function dueStudyReminderSlot(now: number): StudyReminderSlot | null {
  const mins = cstMinutesOfDay(now);
  let hit: StudyReminderSlot | null = null;
  for (const s of STUDY_REMINDER_SLOTS) {
    if (mins >= s.atMinute) hit = s.slot;
  }
  return hit;
}

export function hasStudyReminder(study: StudyTimeState, day: StudyDay, slot: StudyReminderSlot): boolean {
  return (study.reminderLog[day] ?? []).includes(slot);
}

/** 记下某天某槽位已提醒；同时清理超过保留期的日志 */
export function recordStudyReminder(
  study: StudyTimeState,
  day: StudyDay,
  slot: StudyReminderSlot,
  now: number = Date.now(),
): StudyTimeState {
  const existing = study.reminderLog[day] ?? [];
  if (existing.includes(slot)) return study;
  const oldest = addDays(learningDay(now), -(STUDY_REMINDER_RETENTION_DAYS - 1));
  const next: Record<string, StudyReminderSlot[]> = {};
  for (const [d, slots] of Object.entries(study.reminderLog)) {
    if (d >= oldest) next[d] = slots;
  }
  next[day] = [...existing, slot];
  return { ...study, reminderLog: next };
}

export function studyReminderText(status: StudyGoalStatus, slot: StudyReminderSlot): string {
  const rem = formatRemaining(status.remainingMs);
  if (slot === 'evening') {
    return `今天学习还没满 4 小时：已记录 ${formatDuration(status.totalMs)}，还差 ${rem}。去「学习记录」开始计时。`;
  }
  if (slot === 'late') {
    return `已经 21:30 了，今天还差 ${rem} 才满 4 小时。`;
  }
  return `已经 22:30 了，今天还差 ${rem} 满 4 小时，抓紧收尾。`;
}