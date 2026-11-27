// Today's focus total against the daily goal, for the alerts that say how close the
// day's goal is. Real focus only (the 7 Day Lock In credit is not counted here).

import { loadFocusLog, computeFocusStats, type FocusLogEntry } from './focusLog';
import { StorageService } from './storage';
import type { Progress } from '../schedule/alertPlan';

/** The person's daily focus goal in minutes (0 if there is none). */
export async function dailyGoalMinutes(): Promise<number> {
  try {
    const user = await StorageService.getUser();
    const goal = user?.dailyFocusGoalMins;
    return typeof goal === 'number' && goal > 0 ? goal : 0;
  } catch {
    return 0;
  }
}

/** Minutes focused today in this log, leaving out one session if given. */
export function todayMinutes(log: FocusLogEntry[], excludeSessionId?: string): number {
  return computeFocusStats(excludeSessionId ? log.filter(e => e.sessionId !== excludeSessionId) : log).today;
}

/** What today's total will be once a session of `durationMins` has finished: the
 *  rest of today plus the full session. Used for the alert scheduled at the start. */
export async function progressAfterSession(durationMins: number, sessionId?: string): Promise<Progress | null> {
  const goalMin = await dailyGoalMinutes();
  if (goalMin <= 0) return null;
  const log = await loadFocusLog();
  return { doneMin: todayMinutes(log, sessionId) + durationMins, goalMin };
}

/** Today's progress from a log as it stands. */
export async function currentProgress(log?: FocusLogEntry[]): Promise<Progress | null> {
  const goalMin = await dailyGoalMinutes();
  if (goalMin <= 0) return null;
  return { doneMin: todayMinutes(log ?? (await loadFocusLog())), goalMin };
}
