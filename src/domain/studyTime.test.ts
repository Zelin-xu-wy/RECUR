import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cstTimestamp, learningDay } from './schedule';
import {
  STUDY_DAILY_GOAL_MS,
  STUDY_REMINDER_RETENTION_DAYS,
  activeSessionMs,
  activeStudySession,
  dayEndMs,
  dayStartMs,
  dueStudyReminderSlot,
  emptyStudyTime,
  finishStudy,
  formatClock,
  formatDayLabel,
  formatDuration,
  formatRemaining,
  formatTimeOfDay,
  hasStudyReminder,
  normalizeStudyTime,
  recordStudyReminder,
  sessionOverlapMs,
  startStudy,
  studyGoalStatus,
  studyHistory,
  studyMsForDay,
  studyReminderText,
  studyStreak,
  weekdayShort,
  type StudySession,
  type StudyTimeState,
} from './studyTime';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = cstTimestamp(2026, 12, 28, 9, 0); // 2026-12-28 09:00 CST（周一）

function session(id: string, startedAt: number, endedAt: number | null, day = learningDay(startedAt)): StudySession {
  return { id, startedAt, endedAt, day };
}

function stateWith(sessions: StudySession[], reminderLog: StudyTimeState['reminderLog'] = {}): StudyTimeState {
  const active = [...sessions].reverse().find((s) => s.endedAt === null);
  return { sessions, activeId: active?.id ?? null, reminderLog };
}

describe('学习计时 · 开始/退出/进行中', () => {
  it('01 空状态：无会话、无进行中、提醒日志为空', () => {
    expect(emptyStudyTime()).toEqual({ sessions: [], activeId: null, reminderLog: {} });
  });

  it('02 开始记录写一条进行中会话；重复开始幂等，不会重复计时', () => {
    const r1 = startStudy(emptyStudyTime(), T0, 's1');
    expect(r1.started).toBe(true);
    expect(r1.session).toEqual({ id: 's1', startedAt: T0, endedAt: null, day: '2026-12-28' });
    expect(activeStudySession(r1.study)?.id).toBe('s1');

    const r2 = startStudy(r1.study, T0 + 5 * MIN, 's2');
    expect(r2.started).toBe(false);
    expect(r2.study).toBe(r1.study);
    expect(r2.session.id).toBe('s1');
    expect(r2.study.sessions).toHaveLength(1);
  });

  it('03 退出记录：写 endedAt 并清空 activeId；时长按 wall-clock 计算', () => {
    const started = startStudy(emptyStudyTime(), T0, 's1').study;
    const now = T0 + 90 * MIN;
    expect(activeSessionMs(activeStudySession(started)!, now)).toBe(90 * MIN);

    const fin = finishStudy(started, now);
    expect(fin.recorded).toBe(true);
    expect(fin.session?.endedAt).toBe(now);
    expect(fin.study.activeId).toBeNull();
    expect(activeStudySession(fin.study)).toBeNull();
    expect(studyMsForDay(fin.study, '2026-12-28', now)).toBe(90 * MIN);
    expect(studyGoalStatus(fin.study, '2026-12-28', now).remainingMs).toBe(150 * MIN);
  });

  it('04 不足 1 秒的误触开始/退出不记入；没有进行中时退出无副作用', () => {
    const started = startStudy(emptyStudyTime(), T0, 's1').study;
    const fin = finishStudy(started, T0 + 500);
    expect(fin.recorded).toBe(false);
    expect(fin.session).toBeNull();
    expect(fin.study.sessions).toHaveLength(0);
    expect(fin.study.activeId).toBeNull();

    const noop = finishStudy(emptyStudyTime(), T0);
    expect(noop.recorded).toBe(false);
    expect(noop.study.sessions).toHaveLength(0);
  });

  it('05 退出时间早于开始时间（设备时钟回拨）按 0 时长处理，不产生负记录', () => {
    const started = startStudy(emptyStudyTime(), T0, 's1').study;
    const fin = finishStudy(started, T0 - 10 * MIN);
    expect(fin.recorded).toBe(false);
    expect(fin.study.sessions).toHaveLength(0);
  });
});

describe('学习计时 · 跨零点与每日累计', () => {
  it('06 跨零点会话按两天拆分：23:30–00:30 各算 30 分钟', () => {
    const start = cstTimestamp(2026, 12, 27, 23, 30);
    const end = cstTimestamp(2026, 12, 28, 0, 30);
    const s = session('cross', start, end);
    const st = stateWith([s]);
    expect(sessionOverlapMs(s, '2026-12-27', end)).toBe(30 * MIN);
    expect(sessionOverlapMs(s, '2026-12-28', end)).toBe(30 * MIN);
    expect(studyMsForDay(st, '2026-12-27', end)).toBe(30 * MIN);
    expect(studyMsForDay(st, '2026-12-28', end)).toBe(30 * MIN);
    expect(studyMsForDay(st, '2026-12-26', end)).toBe(0);
  });

  it('07 进行中会话实时累计：now 推进多少，今日累计涨多少；跨天后只计新一天的部分', () => {
    const start = cstTimestamp(2026, 12, 27, 23, 0);
    const st = stateWith([session('run', start, null)]);
    expect(studyMsForDay(st, '2026-12-27', start + 30 * MIN)).toBe(30 * MIN);
    expect(studyMsForDay(st, '2026-12-27', start + 2 * HOUR)).toBe(1 * HOUR);
    expect(studyMsForDay(st, '2026-12-28', start + 2 * HOUR)).toBe(1 * HOUR);
    expect(studyMsForDay(st, '2026-12-28', start + 25 * HOUR)).toBe(24 * HOUR);
  });

  it('08 学习日边界按 Asia/Shanghai 00:00：dayStartMs / dayEndMs 相差 24 小时', () => {
    const a = dayStartMs('2026-12-28');
    const b = dayEndMs('2026-12-28');
    expect(a).toBe(Date.UTC(2026, 11, 27, 16, 0, 0));
    expect(b - a).toBe(DAY);
    expect(learningDay(a)).toBe('2026-12-28');
    expect(learningDay(a - 1)).toBe('2026-12-27');
  });
});

describe('学习计时 · 每日 4 小时目标', () => {
  it('09 目标固定 240 分钟：不足时算差额，刚好 4 小时达标，超出封顶 100%', () => {
    const st1 = stateWith([session('a', T0, T0 + 2 * HOUR)]);
    const g1 = studyGoalStatus(st1, '2026-12-28', T0 + 3 * HOUR);
    expect(g1.totalMs).toBe(2 * HOUR);
    expect(g1.goalMs).toBe(STUDY_DAILY_GOAL_MS);
    expect(g1.remainingMs).toBe(2 * HOUR);
    expect(g1.reached).toBe(false);
    expect(g1.percent).toBe(50);

    const st2 = stateWith([session('a', T0, T0 + 4 * HOUR)]);
    const g2 = studyGoalStatus(st2, '2026-12-28', T0 + 5 * HOUR);
    expect(g2.reached).toBe(true);
    expect(g2.remainingMs).toBe(0);
    expect(g2.percent).toBe(100);

    const st3 = stateWith([session('a', T0, T0 + 5 * HOUR)]);
    const g3 = studyGoalStatus(st3, '2026-12-28', T0 + 6 * HOUR);
    expect(g3.percent).toBe(100);
    expect(g3.reached).toBe(true);
  });

  it('10 多段会话累计；近 7 天从旧到新、含今天', () => {
    const d27 = cstTimestamp(2026, 12, 27, 9, 0);
    const d26 = cstTimestamp(2026, 12, 26, 9, 0);
    const st = stateWith([
      session('a', d26, d26 + 4 * HOUR),
      session('b', d27, d27 + 1 * HOUR),
      session('c', T0, T0 + 2 * HOUR),
      session('d', T0 + 3 * HOUR, T0 + 4 * HOUR),
    ]);
    expect(studyMsForDay(st, '2026-12-28', T0 + 5 * HOUR)).toBe(3 * HOUR);
    const hist = studyHistory(st, '2026-12-28', T0 + 5 * HOUR, 7);
    expect(hist).toHaveLength(7);
    expect(hist[6].day).toBe('2026-12-28');
    expect(hist[5].day).toBe('2026-12-27');
    expect(hist[0].day).toBe('2026-12-22');
    expect(hist[4].reached).toBe(true); // 12-26
    expect(hist[5].reached).toBe(false); // 12-27 1h
    expect(hist[6].reached).toBe(false); // 12-28 3h
    expect(hist.filter((h) => h.reached)).toHaveLength(1);
  });

  it('11 连续达标：今天未达标时从昨天起算；中间断一天即清零；今天达标后 +1', () => {
    const d25 = cstTimestamp(2026, 12, 25, 9, 0);
    const d26 = cstTimestamp(2026, 12, 26, 9, 0);
    const d27 = cstTimestamp(2026, 12, 27, 9, 0);
    const st = stateWith([
      session('a', d25, d25 + 4 * HOUR),
      session('b', d26, d26 + 4 * HOUR),
      session('c', d27, d27 + 4 * HOUR),
    ]);
    const now = T0 + 1 * HOUR; // 今天 10:00 还没达标
    expect(studyStreak(st, '2026-12-28', now)).toBe(3);

    const stWithToday = stateWith([
      ...st.sessions,
      session('d', T0, T0 + 4 * HOUR),
    ]);
    expect(studyStreak(stWithToday, '2026-12-28', now)).toBe(4);

    const stGap = stateWith([
      session('a', d25, d25 + 4 * HOUR),
      // 12-26 缺失
      session('c', d27, d27 + 4 * HOUR),
    ]);
    expect(studyStreak(stGap, '2026-12-28', now)).toBe(1);
  });
});

describe('学习计时 · 格式化', () => {
  it('12 已记录时长向下取整、剩余时长向上取整、计时器 HH:MM:SS', () => {
    expect(formatDuration(0)).toBe('0 分钟');
    expect(formatDuration(30_000)).toBe('不到 1 分钟');
    expect(formatDuration(59 * MIN + 59_000)).toBe('59 分钟');
    expect(formatDuration(1 * HOUR)).toBe('1 小时');
    expect(formatDuration(1 * HOUR + 30 * MIN)).toBe('1 小时 30 分');

    expect(formatRemaining(1)).toBe('1 分钟');
    expect(formatRemaining(59 * MIN + 1000)).toBe('1 小时');
    expect(formatRemaining(0)).toBe('0 分钟');

    expect(formatClock(0)).toBe('00:00:00');
    expect(formatClock(3661_000)).toBe('01:01:01');
    expect(formatClock(100 * HOUR)).toBe('100:00:00');
  });

  it('13 北京时间 HH:MM 与日期标签（今天 / 昨天 / 月日 + 周几）', () => {
    expect(formatTimeOfDay(cstTimestamp(2026, 12, 28, 8, 5))).toBe('08:05');
    expect(formatTimeOfDay(cstTimestamp(2026, 12, 28, 23, 59))).toBe('23:59');
    expect(formatDayLabel('2026-12-28', '2026-12-28')).toBe('今天');
    expect(formatDayLabel('2026-12-27', '2026-12-28')).toBe('昨天');
    expect(formatDayLabel('2026-12-25', '2026-12-28')).toBe('12月25日');
    expect(weekdayShort('2026-12-28')).toBe('周一');
    expect(weekdayShort('2026-12-27')).toBe('周日');
  });
});

describe('学习计时 · 数据清洗迁移', () => {
  it('14 老数据无 study / 非法结构 → 空账户', () => {
    expect(normalizeStudyTime(undefined)).toEqual(emptyStudyTime());
    expect(normalizeStudyTime(null)).toEqual(emptyStudyTime());
    expect(normalizeStudyTime({ sessions: 'bad' })).toEqual(emptyStudyTime());
  });

  it('15 清洗非法会话；多个 active 只保留最近开始的一个，其余收起为 0 时长；重复执行结果稳定', () => {
    const raw = {
      sessions: [
        { id: 'ok', startedAt: T0 - 3 * HOUR, endedAt: T0 - 2 * HOUR, day: '2026-12-28' },
        { id: 'bad1', startedAt: 'x', endedAt: null },
        { id: 'bad2', startedAt: T0, endedAt: T0 - 1000 },
        { id: 'oldActive', startedAt: T0 - 1 * HOUR, endedAt: null, day: '2026-12-28' },
        { id: 'newActive', startedAt: T0 - 10 * MIN, endedAt: null },
        { id: '', startedAt: T0, endedAt: T0 + 1000 },
      ],
      activeId: 'oldActive',
    };
    const out = normalizeStudyTime(raw, T0 + HOUR);
    expect(out.activeId).toBe('newActive');
    expect(activeStudySession(out)?.id).toBe('newActive');
    expect(out.sessions.map((s) => s.id)).toEqual(['ok', 'oldActive', 'newActive']);
    expect(out.sessions.find((s) => s.id === 'oldActive')?.endedAt).toBe(T0 - 1 * HOUR);
    expect(out.sessions.find((s) => s.id === 'newActive')?.day).toBe('2026-12-28');
    expect(normalizeStudyTime(out, T0 + HOUR)).toEqual(out);
  });

  it('16 提醒日志：去重、忽略非法槽位、清理超过保留期的旧日期', () => {
    const now = cstTimestamp(2026, 12, 28, 12, 0); // 2026-12-28
    const oldDay = '2026-12-01';
    const keepDay = '2026-12-20';
    const out = normalizeStudyTime(
      {
        sessions: [],
        activeId: null,
        reminderLog: {
          [oldDay]: ['evening'],
          [keepDay]: ['evening', 'bogus', 'evening'],
          '2026-12-28': ['late'],
          bad: ['evening'],
        },
      },
      now,
    );
    expect(out.reminderLog[oldDay]).toBeUndefined();
    expect(out.reminderLog[keepDay]).toEqual(['evening']);
    expect(out.reminderLog['2026-12-28']).toEqual(['late']);
    expect(out.reminderLog.bad).toBeUndefined();
    expect(STUDY_REMINDER_RETENTION_DAYS).toBe(14);
  });
});

describe('学习计时 · 每日提醒', () => {
  it('17 提醒槽位：20:00 前不打扰；20:00 / 21:30 / 22:30 逐级升级', () => {
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 19, 59))).toBeNull();
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 20, 0))).toBe('evening');
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 21, 29))).toBe('evening');
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 21, 30))).toBe('late');
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 22, 29))).toBe('late');
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 22, 30))).toBe('final');
    expect(dueStudyReminderSlot(cstTimestamp(2026, 12, 28, 23, 59))).toBe('final');
  });

  it('18 提醒记录按天按槽位去重；清理过期日志；同一天可记多个槽位', () => {
    const now = cstTimestamp(2026, 12, 28, 20, 0);
    let st = emptyStudyTime();
    expect(hasStudyReminder(st, '2026-12-28', 'evening')).toBe(false);
    st = recordStudyReminder(st, '2026-12-28', 'evening', now);
    expect(hasStudyReminder(st, '2026-12-28', 'evening')).toBe(true);
    expect(recordStudyReminder(st, '2026-12-28', 'evening', now)).toBe(st);
    st = recordStudyReminder(st, '2026-12-28', 'late', now);
    expect(st.reminderLog['2026-12-28']).toEqual(['evening', 'late']);

    const old = recordStudyReminder(
      { ...emptyStudyTime(), reminderLog: { '2026-12-01': ['evening'], '2026-12-27': ['final'] } },
      '2026-12-28',
      'evening',
      now,
    );
    expect(old.reminderLog['2026-12-01']).toBeUndefined();
    expect(old.reminderLog['2026-12-27']).toEqual(['final']);
  });

  it('19 提醒文案：含今日已记录/还差时长；三个槽位各有明确提示', () => {
    const st = stateWith([session('a', T0, T0 + 100 * MIN)]);
    const now = cstTimestamp(2026, 12, 28, 20, 0);
    const g = studyGoalStatus(st, '2026-12-28', now);
    const evening = studyReminderText(g, 'evening');
    expect(evening).toContain('1 小时 40 分');
    expect(evening).toContain('还差 2 小时 20 分');
    expect(evening).toContain('学习记录');
    expect(studyReminderText(g, 'late')).toContain('21:30');
    expect(studyReminderText(g, 'late')).toContain('2 小时 20 分');
    expect(studyReminderText(g, 'final')).toContain('22:30');
  });
});

describe('学习计时 · 接线护栏', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  it('20 App 定时检查提醒；今日页有学习计时条；路由和导航含 study；studyFocus 不落盘', () => {
    const app = read('src/app/App.tsx');
    expect(app).toContain('checkStudyReminder');
    expect(app).toContain("case 'study':");
    expect(app).toContain("key: 'study'");
    expect(app).toContain('window.setInterval(check, 30_000)');

    const today = read('src/app/pages-today.tsx');
    expect(today).toContain('<StudyTodayCard />');

    const store = read('src/state/store.ts');
    expect(store).toContain('normalizeStudyTime(parsed.study)');
    expect(store).toContain("studyFocus: 'off'");
    expect(store).toContain('void exitStudyFocus();');
    expect(store).toContain('studyFocus: _f');

    const page = read('src/app/pages-study.tsx');
    for (const token of ['data-study-start', 'data-study-stop', 'data-study-focus-mode', 'data-study-day-row', 'data-study-strip']) {
      expect(page + today).toContain(token);
    }
    expect(read('src/main.tsx')).toContain("import './styles/study.css'");
  });
});