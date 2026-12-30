import type { DailySessionActivityPoint, RecentSessionActivity } from '@izzy/shared';

export function formatLocalDayKey(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildLocalDayKeys(dayCount: number, endMs: number): string[] {
  const safeDays = Math.max(1, Math.min(31, Math.floor(dayCount)));
  const end = new Date(endMs);
  const keys: string[] = [];
  for (let i = safeDays - 1; i >= 0; i -= 1) {
    const day = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i, 0, 0, 0, 0);
    keys.push(formatLocalDayKey(day.getTime()));
  }
  return keys;
}

export function buildEmptyDailyActivity(
  dayCount = 7,
  nowMs = Date.now(),
): DailySessionActivityPoint[] {
  return buildLocalDayKeys(dayCount, nowMs).map((date) => ({ date, sessionCount: 0 }));
}

export function alignActivityToToday(
  activity: RecentSessionActivity | null,
  nowMs = Date.now(),
  dayCount = 7,
): readonly DailySessionActivityPoint[] {
  const countsByDate = new Map<string, number>();
  if (activity) {
    for (const point of activity.days) {
      countsByDate.set(point.date, point.sessionCount);
    }
  }
  return buildLocalDayKeys(dayCount, nowMs).map((date) => ({
    date,
    sessionCount: countsByDate.get(date) ?? 0,
  }));
}

export function recordSessionTurnActivity(
  activity: RecentSessionActivity | null,
  sessionId: string,
  createdAtMs: number,
  dayCount = 7,
): RecentSessionActivity {
  const eventDayKey = formatLocalDayKey(createdAtMs);
  if (!activity || activity.days.length === 0) {
    const days = buildLocalDayKeys(dayCount, createdAtMs).map((date) => ({
      date,
      sessionCount: date === eventDayKey ? 1 : 0,
    }));
    return { days, todaySessionIds: [sessionId] };
  }

  const lastIdx = activity.days.length - 1;
  const lastDay = activity.days[lastIdx]!;

  if (eventDayKey === lastDay.date) {
    if (activity.todaySessionIds.includes(sessionId)) {
      return activity;
    }
    const nextDays = [...activity.days];
    nextDays[lastIdx] = { date: lastDay.date, sessionCount: lastDay.sessionCount + 1 };
    return {
      days: nextDays,
      todaySessionIds: [...activity.todaySessionIds, sessionId],
    };
  }

  if (eventDayKey > lastDay.date) {
    const countsByDate = new Map<string, number>();
    for (const point of activity.days) {
      countsByDate.set(point.date, point.sessionCount);
    }
    const days = buildLocalDayKeys(activity.days.length, createdAtMs).map((date) => ({
      date,
      sessionCount: date === eventDayKey ? 1 : (countsByDate.get(date) ?? 0),
    }));
    return {
      days,
      todaySessionIds: [sessionId],
    };
  }

  return activity;
}

export function removeTodaySessionsFromActivity(
  activity: RecentSessionActivity | null,
  removedSessionIds: ReadonlySet<string>,
): RecentSessionActivity | null {
  if (!activity || removedSessionIds.size === 0 || activity.days.length === 0) {
    return activity;
  }
  const nextTodayIds = activity.todaySessionIds.filter((id) => !removedSessionIds.has(id));
  const removedCount = activity.todaySessionIds.length - nextTodayIds.length;
  if (removedCount === 0) {
    return activity;
  }
  const lastIdx = activity.days.length - 1;
  const lastDay = activity.days[lastIdx]!;
  const nextDays = [...activity.days];
  nextDays[lastIdx] = {
    date: lastDay.date,
    sessionCount: Math.max(0, lastDay.sessionCount - removedCount),
  };
  return {
    days: nextDays,
    todaySessionIds: nextTodayIds,
  };
}

export function withRecordedTurnActivity<
  T extends { readonly recentSessionActivity: RecentSessionActivity | null },
>(state: T, sessionId: string, createdAtMs: number): T {
  const next = recordSessionTurnActivity(state.recentSessionActivity, sessionId, createdAtMs);
  return next === state.recentSessionActivity ? state : { ...state, recentSessionActivity: next };
}
