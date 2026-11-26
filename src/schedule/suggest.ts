// Building a first schedule for someone: three habit levels, the setup answers, and
// a suggested week they can accept and then edit. Also the weekly check that nudges
// the load up or down. Pure logic; the screens only collect answers and show results.
//
// The idea behind the levels: a beginner is asked to do LESS at first and builds up,
// so the first weeks are easy to keep; someone advanced starts at their full goal.
// All numbers are in LEVELS so they are easy to change.

import type { ScheduleBlock } from './engine.ts';

export type LevelId = 'beginner' | 'intermediate' | 'advanced';
export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

export interface LevelPlan {
  /** Share of the daily goal asked for in week 0. */
  startShare: number;
  /** Weeks until the full goal (0 = straight away). */
  rampWeeks: number;
  /** Longest single block, minutes. */
  maxBlockMin: number;
  /** Shortest block worth scheduling, minutes. */
  minBlockMin: number;
  /** Rest between two blocks on the same day, minutes. */
  breakMin: number;
  /** Study days to suggest (0 = Sunday ... 6 = Saturday). */
  defaultDays: number[];
  /** Weekly review: how much the share moves up when the week went well. */
  stepUp: number;
}

export const LEVELS: Record<LevelId, LevelPlan> = {
  beginner:     { startShare: 0.5,  rampWeeks: 4, maxBlockMin: 45,  minBlockMin: 25, breakMin: 15, defaultDays: [1, 2, 3, 4, 5],    stepUp: 0.125 },
  intermediate: { startShare: 0.75, rampWeeks: 2, maxBlockMin: 90,  minBlockMin: 25, breakMin: 10, defaultDays: [1, 2, 3, 4, 5, 6], stepUp: 0.125 },
  advanced:     { startShare: 1,    rampWeeks: 0, maxBlockMin: 120, minBlockMin: 30, breakMin: 10, defaultDays: [0, 1, 2, 3, 4, 5, 6], stepUp: 0.1 },
};

/** Fixed busy time (school, college, tuition) on some days. */
export interface BusyRange {
  days: number[];
  startMin: number;
  endMin: number;
}

export interface SetupAnswers {
  level: LevelId;
  /** Daily focus goal in minutes (from sign-up). */
  dailyGoalMin: number;
  /** When they get up and go to sleep, minutes after midnight. Sleep may be after midnight (e.g. 60 = 01:00). */
  wakeMin: number;
  sleepMin: number;
  busy: BusyRange[];
  /** Days to study on; defaults to the level's. */
  studyDays?: number[];
  preferred?: TimeOfDay;
  /** Apps to cover during every suggested block. */
  apps: string[];
}

export interface Suggestion {
  blocks: ScheduleBlock[];
  /** Day -> minutes of the goal that did not fit in that day's free time. */
  shortfallMin: Record<number, number>;
  /** The share of the daily goal this week asks for (after the ramp). */
  share: number;
  targetMin: number;
}

const GRID = 5;
const WAKE_BUFFER = 30;
const WIND_DOWN = 60;
const PREFERRED_CENTRE: Record<TimeOfDay, number> = { morning: 9 * 60, afternoon: 14 * 60, evening: 19 * 60, night: 22 * 60 };

const roundGrid = (n: number) => Math.round(n / GRID) * GRID;

/** Share of the goal for a given week of the plan (week 0 = the first). */
export function shareForWeek(level: LevelId, week: number): number {
  const p = LEVELS[level];
  if (p.rampWeeks <= 0) return 1;
  const w = Math.max(0, week);
  return Math.min(1, p.startShare + (1 - p.startShare) * (w / p.rampWeeks));
}

function freeWindows(a: SetupAnswers, day: number, minBlock: number): Array<[number, number]> {
  const sleep = a.sleepMin <= a.wakeMin ? a.sleepMin + 1440 : a.sleepMin;
  const from = a.wakeMin + WAKE_BUFFER;
  const to = Math.min(sleep - WIND_DOWN, 1440);
  let windows: Array<[number, number]> = to - from >= minBlock ? [[from, to]] : [];
  for (const busy of a.busy) {
    if (!busy.days.includes(day)) continue;
    const next: Array<[number, number]> = [];
    for (const [s, e] of windows) {
      if (busy.endMin <= s || busy.startMin >= e) { next.push([s, e]); continue; }
      if (busy.startMin > s) next.push([s, busy.startMin]);
      if (busy.endMin < e) next.push([busy.endMin, e]);
    }
    windows = next;
  }
  return windows.filter(([s, e]) => e - s >= minBlock);
}

/** One day's blocks as [startMin, endMin] pairs, plus what did not fit. */
function planDay(a: SetupAnswers, day: number, targetMin: number): { slots: Array<[number, number]>; shortfall: number } {
  const p = LEVELS[a.level];
  const windows = freeWindows(a, day, p.minBlockMin);
  const centre = PREFERRED_CENTRE[a.preferred ?? 'evening'];
  const distance = ([s, e]: [number, number]) => (centre >= s && centre <= e ? 0 : Math.min(Math.abs(s - centre), Math.abs(e - centre)));
  windows.sort((x, y) => distance(x) - distance(y) || x[0] - y[0]);

  const target = Math.max(p.minBlockMin, roundGrid(targetMin));
  const count = Math.ceil(target / p.maxBlockMin);
  const chunk = Math.max(p.minBlockMin, Math.min(p.maxBlockMin, roundGrid(target / count)));
  const slots: Array<[number, number]> = [];
  let placed = 0;
  for (const [s, e] of windows) {
    if (placed >= count) break;
    // How many blocks (with breaks between) fit in this free window, then put that
    // group as close to the preferred time of day as the window allows.
    const fit = Math.floor((e - s + p.breakMin) / (chunk + p.breakMin));
    const k = Math.min(count - placed, fit);
    if (k <= 0) continue;
    const length = k * chunk + (k - 1) * p.breakMin;
    let at = Math.min(Math.max(roundGrid(centre - length / 2), s), e - length);
    for (let i = 0; i < k; i++) {
      slots.push([at, at + chunk]);
      placed++;
      at += chunk + p.breakMin;
    }
  }
  slots.sort((x, y) => x[0] - y[0]);
  return { slots, shortfall: Math.max(0, (count - placed) * chunk) };
}

/**
 * A first week to accept and then edit. Days with the same slot are merged into one
 * block that repeats ("Study 18:00-18:30 on Mon-Fri"), so the result is short.
 * `week` is how far into the plan they are (0 = the first week), which sets the ramp.
 */
export function suggestSchedule(a: SetupAnswers, week = 0): Suggestion {
  const share = shareForWeek(a.level, week);
  const goal = Number.isFinite(a.dailyGoalMin) ? Math.max(0, a.dailyGoalMin) : 0;
  const targetMin = goal === 0 ? 0 : Math.round(goal * share);
  const days = (a.studyDays ?? LEVELS[a.level].defaultDays).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  const byKey = new Map<string, { days: number[]; startMin: number; endMin: number }>();
  const shortfallMin: Record<number, number> = {};
  if (targetMin > 0) {
    for (const day of Array.from(new Set(days)).sort()) {
      const { slots, shortfall } = planDay(a, day, targetMin);
      if (shortfall > 0) shortfallMin[day] = shortfall;
      for (const [startMin, endMin] of slots) {
        const key = `${startMin}-${endMin}`;
        const entry = byKey.get(key) ?? { days: [], startMin, endMin };
        entry.days.push(day);
        byKey.set(key, entry);
      }
    }
  }
  const blocks: ScheduleBlock[] = Array.from(byKey.values())
    .sort((x, y) => x.startMin - y.startMin || x.days[0] - y.days[0])
    .map((e, i) => ({
      id: `sug-${i + 1}`, title: 'Study', days: e.days, startMin: e.startMin, endMin: e.endMin,
      apps: [...a.apps], enabled: true, skipDates: [],
    }));
  return { blocks, shortfallMin, share, targetMin };
}

export type ReviewAction = 'increase' | 'hold' | 'reduce';
export interface WeeklyReview {
  action: ReviewAction;
  nextShare: number;
}

const REDUCE_STEP = 0.2;
const SHARE_FLOOR = 0.3;

/**
 * The weekly check: if the person kept (almost) all their blocks, ask for a little
 * more; if they kept fewer than half, ask for less, so the plan stays something
 * they can actually do. `completionRate` is 0..1 (blocks kept / blocks planned).
 */
export function weeklyReview(level: LevelId, currentShare: number, completionRate: number): WeeklyReview {
  const share = Math.min(1, Math.max(SHARE_FLOOR, currentShare));
  const rate = Number.isFinite(completionRate) ? Math.min(1, Math.max(0, completionRate)) : 0;
  if (rate >= 0.85 && share < 1) {
    return { action: 'increase', nextShare: Math.min(1, Math.round((share + LEVELS[level].stepUp) * 1000) / 1000) };
  }
  if (rate < 0.5) {
    const next = Math.max(SHARE_FLOOR, Math.round((share - REDUCE_STEP) * 1000) / 1000);
    return next < share ? { action: 'reduce', nextShare: next } : { action: 'hold', nextShare: share };
  }
  return { action: 'hold', nextShare: share };
}
