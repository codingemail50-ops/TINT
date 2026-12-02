// Sleep: one block that is there every night, so nothing gets planned over it by accident.
// Plain logic, tested in sleep.test.ts.
//
// A night is named by the day you wake up on. Its times are minutes from that day's midnight:
//   bed   e.g. -60 = 11 PM the evening before, 30 = 12:30 AM
//   wake  e.g. 420 = 7 AM
// (the bed/wake pickers offer 6 PM .. 4 AM and 3 AM .. 2 PM; making room for a block can go a bit wider)
// The plan has the usual bed and wake time, plus changes for single nights.
// Under 6 hours a night counts as unhealthy (6 hours and more is fine).

import { addDays, DAY_MIN, shortTime } from './layout.ts';

export interface Night { bed: number; wake: number }
export interface SleepPlan extends Night {
  nights: Record<string, Night>;
  /** "Block apps while I sleep" (the Work-block apps are blocked at night; the time never counts as focus). Missing = on. */
  blockApps?: boolean;
}
/** Is the apps blocking at night switched on? (On unless it was switched off.) */
export const sleepBlocks = (plan: SleepPlan | null | undefined): boolean => !!plan && plan.blockApps !== false;
const keepFlag = (plan: SleepPlan | null | undefined): { blockApps?: boolean } => (plan && plan.blockApps !== undefined ? { blockApps: plan.blockApps } : {});

export const DEFAULT_SLEEP: SleepPlan = { bed: -60, wake: 420, nights: {} };
export const HEALTHY_SLEEP_MIN = 360;
export const BED_MIN = -360, BED_MAX = 240, WAKE_MIN = 180, WAKE_MAX = 840;   // what the pickers offer
export const SLEEP_STEP = 15;
const LEAST = 30;   // a night can't be squeezed below half an hour

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const snap = (v: number) => Math.round(v / SLEEP_STEP) * SLEEP_STEP;

/** A night with its times kept in range and in order. */
export function fixNight(n: Night): Night {
  const bed = clampN(snap(n.bed), -720, 840 - LEAST);
  const wake = clampN(snap(n.wake), bed + LEAST, 840);
  return { bed, wake };
}

/** Reads a saved plan; anything damaged gives null (no sleep block), never an error. */
export function normalizeSleep(raw: unknown): SleepPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isNum(r.bed) || !isNum(r.wake)) return null;
  const base = fixNight({ bed: r.bed, wake: r.wake });
  const nights: Record<string, Night> = {};
  if (r.nights && typeof r.nights === 'object') {
    for (const [k, v] of Object.entries(r.nights as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v || typeof v !== 'object') continue;
      const n = v as Record<string, unknown>;
      if (isNum(n.bed) && isNum(n.wake)) nights[k] = fixNight({ bed: n.bed, wake: n.wake });
    }
  }
  return { ...base, nights, ...(typeof r.blockApps === 'boolean' ? { blockApps: r.blockApps } : {}) };
}

/** The night that ends on the morning of `wakeDate`. */
export function nightOf(plan: SleepPlan, wakeDate: string): Night {
  return plan.nights[wakeDate] ?? { bed: plan.bed, wake: plan.wake };
}

export const sleepLength = (n: Night): number => n.wake - n.bed;
export const isUnhealthy = (mins: number): boolean => mins < HEALTHY_SLEEP_MIN;

/** "11 PM – 7 AM" */
export function nightLabel(n: Night): string {
  return `${shortTime(((n.bed % DAY_MIN) + DAY_MIN) % DAY_MIN)} – ${shortTime(n.wake)}`;
}
/** "8 h", "6 h 30 m" */
export function hoursLabel(mins: number): string {
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} m` : `${h} h`;
}

export interface SleepPart { startMin: number; endMin: number; wakeDate: string }

/** The sleep shown on one calendar day: the end of last night (morning) and the start of tonight (evening). */
export function sleepOnDate(plan: SleepPlan, date: string): SleepPart[] {
  const parts: SleepPart[] = [];
  const morning = nightOf(plan, date);
  const ms = Math.max(0, morning.bed);
  if (morning.wake > ms) parts.push({ startMin: ms, endMin: morning.wake, wakeDate: date });
  const next = addDays(date, 1);
  const tonight = nightOf(plan, next);
  if (tonight.bed < 0) parts.push({ startMin: DAY_MIN + tonight.bed, endMin: DAY_MIN, wakeDate: next });
  return parts;
}

export interface SleepCut { wakeDate: string; before: number; after: number }
export interface SleepFix { plan: SleepPlan; cuts: SleepCut[]; possible: boolean }

/**
 * A block on `date` from startMin to endMin that runs into sleep: what sleep would be if it made room.
 * Starting at or before bedtime moves bedtime later; otherwise waking up moves earlier.
 * A block that repeats every day changes the usual times; a one-day block changes only that night.
 * Returns null when the block doesn't touch sleep. `possible` is false when no sleep would be left.
 */
export function makeRoom(plan: SleepPlan, date: string, startMin: number, endMin: number, everyDay: boolean): SleepFix | null {
  const changed: Record<string, Night> = {};
  const cuts: SleepCut[] = [];
  let possible = true;
  for (const part of sleepOnDate(plan, date)) {
    if (!(startMin < part.endMin && endMin > part.startMin)) continue;
    const n = nightOf(plan, part.wakeDate);
    let next: Night;
    if (part.wakeDate === date) next = startMin <= part.startMin ? { bed: endMin, wake: n.wake } : { bed: n.bed, wake: startMin };
    else next = { bed: endMin - DAY_MIN, wake: n.wake };
    if (sleepLength(next) < LEAST) possible = false;
    changed[part.wakeDate] = next;
    cuts.push({ wakeDate: part.wakeDate, before: sleepLength(n), after: Math.max(0, sleepLength(next)) });
  }
  if (!cuts.length) return null;
  let out: SleepPlan;
  if (everyDay) {
    // a block that repeats every day moves the usual bed / wake time, and single-night changes go
    let usual: Night = { bed: plan.bed, wake: plan.wake };
    for (const [k, v] of Object.entries(changed)) {
      if (k !== date) usual = { ...usual, bed: v.bed };
      else if (v.bed !== nightOf(plan, date).bed) usual = { ...usual, bed: v.bed };
      else usual = { ...usual, wake: v.wake };
    }
    out = { ...usual, nights: {}, ...keepFlag(plan) };
  } else {
    out = { ...plan, nights: { ...plan.nights, ...changed } };
  }
  return { plan: possible ? out : plan, cuts, possible };
}

/** The shortest night a change leaves (for the "reduce your sleep to …" question). */
export const shortestAfter = (f: SleepFix): number => Math.min(...f.cuts.map(c => c.after));

/** The part of a block that is outside sleep (the longest free stretch), or null if it's all sleep. */
export function outsideSleep(plan: SleepPlan, date: string, startMin: number, endMin: number): { startMin: number; endMin: number } | null {
  let free = [{ s: startMin, e: endMin }];
  for (const p of sleepOnDate(plan, date)) {
    free = free.flatMap(f => {
      if (!(f.s < p.endMin && f.e > p.startMin)) return [f];
      const out = [];
      if (f.s < p.startMin) out.push({ s: f.s, e: p.startMin });
      if (f.e > p.endMin) out.push({ s: p.endMin, e: f.e });
      return out;
    });
  }
  const best = free.filter(f => f.e - f.s >= 15).sort((a, b) => (b.e - b.s) - (a.e - a.s))[0];
  return best ? { startMin: best.s, endMin: best.e } : null;
}

/** New times for one night (everyNight=false) or for every night. */
export function setNight(plan: SleepPlan | null, wakeDate: string, n: Night, everyNight: boolean): SleepPlan {
  const f = fixNight(n);
  const base = plan ?? DEFAULT_SLEEP;
  if (everyNight) return { ...f, nights: {}, ...keepFlag(base) };
  return { ...base, nights: { ...base.nights, [wakeDate]: f } };
}

/** Drop single-night changes for mornings before `today` (they can't be seen any more). */
export function pruneNights(plan: SleepPlan, today: string): SleepPlan {
  const nights: Record<string, Night> = {};
  for (const [k, v] of Object.entries(plan.nights)) if (k >= addDays(today, -40)) nights[k] = v;
  return { ...plan, nights };
}

export interface SleepBlockSpec { id: string; date: string; startMin: number; endMin: number }

/** The nights to send to the phone as blocks (the night that ends on each wake-up date from `today` to `today + days`).
 *  Empty when there is no sleep or "block apps while I sleep" is off. A night that starts the evening before begins at
 *  (1440 + bed) on the day before; one that starts after midnight begins on the wake-up date. */
export function sleepBlockSpecs(plan: SleepPlan | null, today: string, days = 14): SleepBlockSpec[] {
  if (!plan || !sleepBlocks(plan)) return [];
  const out: SleepBlockSpec[] = [];
  for (let i = 0; i <= days; i++) {
    const wakeDate = addDays(today, i);
    const n = nightOf(plan, wakeDate);
    if (!(n.wake > n.bed) || n.wake <= 0 || n.wake > DAY_MIN) continue;
    const evening = n.bed < 0;
    out.push({ id: `sleep-${wakeDate}`, date: evening ? addDays(wakeDate, -1) : wakeDate, startMin: evening ? DAY_MIN + n.bed : n.bed, endMin: n.wake });
  }
  return out;
}
