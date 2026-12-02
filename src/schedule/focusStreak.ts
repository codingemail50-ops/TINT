// How many days in a row you focused. Not shown anywhere: it only decides how hot the flame on Today burns.
// A day counts when it has at least STREAK_MIN_MINS of focus (Work blocks, the timer and the 7 Day Lock In day all go in
// the focus log). Today does not break it before today's minutes are in: counting starts from yesterday until then.
// Plain logic, tested in focusStreak.test.ts.
import type { FocusLogEntry } from '../utils/focusLog.ts';

export const STREAK_MIN_MINS = 30;

export function focusStreakDays(log: FocusLogEntry[], today: Date, minMins = STREAK_MIN_MINS): number {
  const byDay = new Map<string, number>();
  for (const e of log) {
    if (!Number.isFinite(e.mins)) continue;
    byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.mins);
  }
  const counts = (d: Date) => (byDay.get(d.toDateString()) ?? 0) >= minMins;
  const d = new Date(today);
  d.setHours(12, 0, 0, 0);
  if (!counts(d)) d.setDate(d.getDate() - 1);        // today is not over: it cannot break the run yet
  let n = 0;
  while (counts(d) && n < 3650) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
