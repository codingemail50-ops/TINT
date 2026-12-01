// Time the schedule really blocked, turned into focus sessions (plain logic, tested in focusImport.test.ts).
//
// The phone's blocking service counts, per Work block, the time its chosen apps were really being blocked (not
// emergency unblocks, not time after leaving the session). Each block becomes ONE entry in the focus log, so it counts
// everywhere a focus session does: Today, the flame, Insights and the leaderboard (the log is what is sent there).
// The entry's id is "sched-<blockId>@<startMs>": importing again only ever raises it, never doubles it.

import type { FocusLogEntry } from '../utils/focusLog.ts';

export const SCHED_PREFIX = 'sched-';
const MAX_MS_PER_BLOCK = 24 * 3_600_000;     // a block cannot run longer than a day

export const isScheduleEntry = (e: FocusLogEntry): boolean => !!e.sessionId && e.sessionId.startsWith(SCHED_PREFIX);

/** `blocks`: {"id@startMs": ms really blocked}. Returns the log with each block's session added or raised. */
export function mergeScheduleFocus(log: FocusLogEntry[], blocks: Record<string, number>): { log: FocusLogEntry[]; changed: boolean } {
  let out = log;
  let changed = false;
  for (const [key, rawMs] of Object.entries(blocks)) {
    const startMs = Number(key.slice(key.lastIndexOf('@') + 1));
    if (!key.includes('@') || !Number.isFinite(startMs) || startMs <= 0) continue;
    if (typeof rawMs !== 'number' || !Number.isFinite(rawMs) || rawMs <= 0) continue;
    const mins = Math.min(rawMs, MAX_MS_PER_BLOCK) / 60_000;
    const sessionId = SCHED_PREFIX + key;
    const i = out.findIndex(e => e.sessionId === sessionId);
    if (i >= 0 && out[i].mins >= mins) continue;
    const entry: FocusLogEntry = { date: new Date(startMs).toDateString(), mins, timestamp: new Date(startMs).toISOString(), sessionId };
    out = i >= 0 ? out.map((e, k) => (k === i ? entry : e)) : [...out, entry];
    changed = true;
  }
  return { log: out, changed };
}
