/**
 * RECUR· 复习调度纯函数（契约 docs/contracts/domain.md §2/§4）
 * 纯函数：无数据库、无 UI、无时区库依赖。时区固定按 Asia/Shanghai（UTC+8），学习日按北京时间自然日 00:00 切换。
 */
import type {
  AttemptContext,
  AttemptResult,
  ReviewCard,
  ScheduleResult,
  SelfRating,
  StudyDay,
} from './types';
import { sqInitialFields } from './types';

export const ALGORITHM_VERSION = 'recur-v1' as const;
export const TZ_OFFSET_HOURS = 8;
export const CUTOFF_HOUR = 0; // 学习日按北京时间自然日 00:00 换天

/** 学习日：Asia/Shanghai，每日 00:00 切换（自然日）。now 为毫秒时间戳。 */
export function learningDay(now: number, tzOffsetHours: number = TZ_OFFSET_HOURS, cutoffHour: number = CUTOFF_HOUR): StudyDay {
  const shifted = now + (tzOffsetHours - cutoffHour) * 3600_000;
  return new Date(shifted).toISOString().slice(0, 10);
}

export function addDays(day: StudyDay, n: number): StudyDay {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * 86400_000).toISOString().slice(0, 10);
}

/** 以 Asia/Shanghai 本地时间构造时间戳（用于测试/夹具） */
export function cstTimestamp(y: number, m: number, d: number, h = 12, min = 0): number {
  return Date.UTC(y, m - 1, d, h - 8, min, 0);
}

export function emptyCard(): ReviewCard {
  return {
    status: 'needs_confirmation',
    streak: 0,
    dueDate: null,
    lastStreakDay: null,
    confirmedDay: null,
    lapses: 0,
    skipCount: 0,
    lastReviewedAt: null,
    algorithmVersion: ALGORITHM_VERSION,
    // SQ v2 字段（云端新增）：老逻辑不看这些字段，主链路写排期时由 sq.ts 接管
    ...sqInitialFields(),
  };
}

export type ScheduleEvent =
  | { type: 'confirm' }
  | {
      type: 'attempt';
      correct: boolean;
      usedHint: boolean;
      selfRating: SelfRating;
      context: AttemptContext;
    }
  | { type: 'skip' }
  | { type: 'reopen' }
  | { type: 'edit_barrier' };

export function classifyAttempt(correct: boolean, usedHint: boolean, selfRating: SelfRating): AttemptResult {
  if (!correct) return 'incorrect';
  if (usedHint) return 'assisted';
  if (selfRating !== 'sure') return 'assisted';
  return 'independent';
}

function clone(card: ReviewCard): ReviewCard {
  return { ...card };
}

function unchanged(card: ReviewCard, reason: string, note: string): ScheduleResult {
  return { card: clone(card), changed: false, advanced: false, eliminated: false, reason, note };
}

/** 调度纯函数：schedule(card, event, now) —— 返回新卡，不修改入参 */
export function schedule(card: ReviewCard, event: ScheduleEvent, now: number): ScheduleResult {
  const L = learningDay(now);
  const at = new Date(now).toISOString();

  switch (event.type) {
    case 'confirm': {
      const next: ReviewCard = {
        ...clone(card),
        status: 'active',
        streak: 0,
        dueDate: addDays(L, 1),
        lastStreakDay: null,
        confirmedDay: L,
        skipCount: 0,
        lastReviewedAt: card.lastReviewedAt,
      };
      return {
        card: next,
        changed: true,
        advanced: false,
        eliminated: false,
        reason: 'confirmed',
        note: `已确认卡点，排入下一个学习日（${next.dueDate}）`,
      };
    }

    case 'edit_barrier':
      // Q1=A：只改文案/错因/知识点，不动任何排期字段
      return unchanged(card, 'barrier_edited', '已修改卡点；复习进度和下次复习日保持不变');

    case 'reopen': {
      if (card.status !== 'eliminated') {
        return unchanged(card, 'not_eliminated', '只有已消灭的错题可以重新挑战');
      }
      const next: ReviewCard = {
        ...clone(card),
        status: 'active',
        streak: 0,
        dueDate: addDays(L, 1),
        lastStreakDay: null,
        confirmedDay: null,
        skipCount: 0,
      };
      return {
        card: next,
        changed: true,
        advanced: false,
        eliminated: false,
        reason: 'reopened',
        note: `已重新挑战：回到待消灭，下次复习日 ${next.dueDate}`,
      };
    }

    case 'skip': {
      if (card.status !== 'active') {
        return unchanged(card, 'skip_ignored', '当前状态无需跳过');
      }
      if (card.lastStreakDay === L) {
        return unchanged(card, 'same_day_extra', '今日进度已计入，跳过不影响它');
      }
      const skips = card.skipCount + 1;
      if (skips >= 2) {
        const base = card.dueDate ?? L;
        const nextDue = addDays(L, 1) > base ? addDays(L, 1) : base;
        const next: ReviewCard = { ...clone(card), dueDate: nextDue, skipCount: 0 };
        return {
          card: next,
          changed: true,
          advanced: false,
          eliminated: false,
          reason: 'skipped_twice_postponed',
          note: `连续跳过 2 次，已顺延到 ${nextDue}；进度不变`,
        };
      }
      const next: ReviewCard = { ...clone(card), skipCount: skips };
      return {
        card: next,
        changed: false,
        advanced: false,
        eliminated: false,
        reason: 'skipped',
        note: '已跳过，仍留在今日；连续跳过 2 次会顺延 1 天',
      };
    }

    case 'attempt': {
      const base = clone(card);
      base.lastReviewedAt = at;

      if (card.status !== 'active') {
        return { card: base, changed: false, advanced: false, eliminated: false, reason: 'not_active', note: '当前状态不计复习进度' };
      }
      // 同一学习日已推进过：额外练习全部不变
      if (card.lastStreakDay === L) {
        return {
          card: base,
          changed: false,
          advanced: false,
          eliminated: false,
          reason: 'same_day_extra',
          note: '今日掌握进度已计入；这道题只记为额外练习，不重复加分',
        };
      }
      // 是否“可推进”：到期复习，或确认当天的新学同类题练习；其余都是提前/额外练习
      const due = card.dueDate;
      const eligibleContext = event.context === 'due_review' || event.context === 'variant';
      const inWindow = (due !== null && due <= L) || card.confirmedDay === L;
      if (!eligibleContext || !inWindow) {
        return {
          card: base,
          changed: false,
          advanced: false,
          eliminated: false,
          reason: event.context === 'variant' || event.context === 'due_review' ? 'not_due_extra' : 'extra_practice',
          note: '还没到复习日，或这是额外重做：只记作答，不推进掌握进度',
        };
      }

      const result = classifyAttempt(event.correct, event.usedHint, event.selfRating);
      if (result === 'independent') {
        const newStreak = Math.min(card.streak + 1, 3);
        if (newStreak >= 3) {
          const next: ReviewCard = {
            ...base,
            status: 'eliminated',
            streak: 3,
            dueDate: null,
            lastStreakDay: L,
            skipCount: 0,
          };
          return {
            card: next,
            changed: true,
            advanced: true,
            eliminated: true,
            reason: 'eliminated',
            note: '第 3 个学习日独立做对：已消灭',
          };
        }
        const nextDue = newStreak === 2 ? addDays(L, 3) : addDays(L, 1);
        const next: ReviewCard = {
          ...base,
          status: 'active',
          streak: newStreak,
          dueDate: nextDue,
          lastStreakDay: L,
          skipCount: 0,
        };
        return {
          card: next,
          changed: true,
          advanced: true,
          eliminated: false,
          reason: newStreak === 2 ? 'advanced_to_2' : 'advanced_to_1',
          note:
            newStreak === 2
              ? `独立做对，进入观察中；下次复习日 ${nextDue}（+3 天）`
              : `独立做对，待消灭 +1；下次复习日 ${nextDue}（下一个学习日）`,
        };
      }

      // 非独立：若今日尚未推进，归 0 并排到下一个学习日
      const next: ReviewCard = {
        ...base,
        status: 'active',
        streak: 0,
        dueDate: addDays(L, 1),
        confirmedDay: card.confirmedDay === L ? L : card.confirmedDay,
        lapses: event.correct ? card.lapses : card.lapses + 1,
        skipCount: 0,
      };
      if (!event.correct) {
        return {
          card: next,
          changed: true,
          advanced: false,
          eliminated: false,
          reason: 'incorrect_lapse',
          note: '答错了：累计错次 +1，还是待消灭，下一个学习日再见',
        };
      }
      if (event.usedHint) {
        return {
          card: next,
          changed: true,
          advanced: false,
          eliminated: false,
          reason: 'assisted',
          note: '用了提示：本次记为辅助完成，不计独立；下一个学习日再独立做对才算',
        };
      }
      return {
        card: next,
        changed: true,
        advanced: false,
        eliminated: false,
        reason: 'self_unsure',
        note: '自评还不是“真会了”：按未稳处理，次日再练',
      };
    }

    default:
      return unchanged(card, 'unknown', '未知事件');
  }
}

/** 排序权重：待确认 → 已到期 → 其余待消灭 → 观察中 → 已消灭（契约 01 §5.7） */
export function bookSortWeight(m: { status: string; streak: number; dueDate: StudyDay | null }, L: StudyDay): number {
  if (m.status === 'needs_confirmation') return 0;
  if (m.status === 'active' && m.dueDate !== null && m.dueDate <= L) return 1;
  if (m.status === 'active' && m.streak !== 2) return 2;
  if (m.status === 'active' && m.streak === 2) return 3;
  if (m.status === 'eliminated') return 4;
  return 5;
}