// The words and timing of every TINT alert, as plain functions with no phone code in
// them, so they can be tested and so the same texts work on the laptop version.
//
//  - session over            (a focus timer reached its end)
//  - Lock In over            (the 7 Day Lock In finished: start a session or another Lock In)
//  - daily progress          (hours done today and how close the goal is)
//  - schedule heads-ups      (5 min before a Work block, 5 min before a Break)
//  - morning / night         (a plan for today is ready / nothing planned for tomorrow)
// The lines themselves are in alertCopy.ts.

import { alertsBetween, DEFAULT_LEADS, occurrencesOverlapping, type AlertKind, type DateRange, type ScheduleBlock } from './engine.ts';
import type { BlockKind } from './blockingPlan.ts';
import { DEFAULT_SLEEP, nightOf, type SleepPlan } from './sleep.ts';
import { breakSoonCard, lockInDoneCard, lookOfBlockColor, morningCard, nightCard, progressCard, sessionOverCard, workSoonCard, type AlertLook } from './alertCopy.ts';

/** Where tapping an alert takes the person. */
export type AlertTarget = 'focus' | 'lockin' | 'today' | 'schedule';

export interface AlertText {
  title: string;
  /** Under the title: the line in TINT's voice. */
  body: string;
  /** The colour of the card (see alertCopy.ts). */
  look?: AlertLook;
}

export interface PlannedAlert extends AlertText {
  /** Stable id: scheduling it again replaces it instead of doubling it. */
  id: string;
  atMs: number;
  kind: AlertKind | 'morning' | 'night';
  target: AlertTarget;
}

/** Local clock time as "9:00 AM". */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

export interface Progress {
  doneMin: number;
  goalMin: number;
}

/** A focus timer ended: "Focus session over" and one of several lines (see alertCopy.ts). */
export function sessionOverText(durationMins: number, progress?: Progress | null, seed = String(Date.now())): AlertText {
  const c = sessionOverCard(seed, durationMins, progress);
  return { title: c.title, body: c.body, look: c.look };
}

/** The 7 Day Lock In ended: nudge them into what comes next. */
export function lockInOverText(seed = String(Date.now())): AlertText {
  const c = lockInDoneCard(seed);
  return { title: c.title, body: c.body, look: c.look };
}

/** Work starts: warn this long before. Break starts: warn this long before. */
export const WORK_LEAD_MS = 5 * 60_000;
export const BREAK_LEAD_MS = 5 * 60_000;

/**
 * The heads-ups for the schedule, ready to schedule: 5 minutes before a Work block starts (its chosen apps are about
 * to be blocked) and 5 minutes before a Break starts. Nothing is sent when a block ends: the next block's
 * heads-up covers it. The words are in alertCopy.ts; the same occurrence always gets the same line.
 */
export function planScheduleAlerts(
  blocks: (ScheduleBlock & { kind?: BlockKind; color?: string })[], holidays: DateRange[], fromMs: number, toMs: number, opts: { max?: number } = {},
): PlannedAlert[] {
  const out: PlannedAlert[] = [];
  // A heads-up wears the colour of the block it is about (owner, 3 Dec).
  const colorOf = new Map(blocks.map(b => [b.id, b.color]));
  for (const kind of ['work', 'break'] as BlockKind[]) {
    const lead = kind === 'break' ? BREAK_LEAD_MS : WORK_LEAD_MS;
    const mine = blocks.filter(b => (b.kind === 'break' ? 'break' : 'work') === kind);
    for (const a of alertsBetween(mine, fromMs, toMs, { preStartMs: lead, preEndMs: DEFAULT_LEADS.preEndMs }, holidays)) {
      if (a.kind !== 'pre-start') continue;
      const id = `tint-sched-${a.blockId}-${a.startMs}-${kind}`;
      const card = kind === 'break' ? breakSoonCard(id, a.title, a.startMs) : workSoonCard(id, a.title, a.startMs);
      out.push({ id, atMs: a.atMs, kind: a.kind, target: 'schedule', title: card.title, body: card.body, look: lookOfBlockColor(colorOf.get(a.blockId)) ?? card.look });
    }
  }
  out.sort((x, y) => x.atMs - y.atMs || (x.id < y.id ? -1 : 1));
  return opts.max !== undefined ? out.slice(0, opts.max) : out;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dayKeyOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
/** Minutes before bedtime that the "plan tomorrow" nudge comes. */
export const NIGHT_LEAD_MIN = 45;

/**
 * Good morning and good night, only when they mean something:
 *  - morning, at wake-up time, on days that have at least one Work block ("Your plan is ready")
 *  - night, 45 minutes before bedtime, when the NEXT day has no Work block yet ("Got a plan for tomorrow?")
 * `sleep` gives the wake-up and bed times (7 AM and 11 PM when there is no sleep plan).
 */
export function planDailyNudges(
  blocks: (ScheduleBlock & { kind?: BlockKind })[], holidays: DateRange[], sleep: SleepPlan | null, fromMs: number, toMs: number,
): PlannedAlert[] {
  const work = blocks.filter(b => b.kind !== 'break');
  const plan = sleep ?? DEFAULT_SLEEP;
  const out: PlannedAlert[] = [];
  const workOn = (day: Date) => {
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
    const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
    return occurrencesOverlapping(work, start, end, holidays).filter(o => o.startMs >= start && o.startMs < end);
  };
  const first = new Date(fromMs);
  for (let i = 0; i <= Math.ceil((toMs - fromMs) / 86_400_000) + 1; i++) {
    const day = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
    const key = dayKeyOf(day);
    const today = workOn(day);
    const wakeAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, nightOf(plan, key).wake).getTime();
    if (today.length > 0 && wakeAt > fromMs && wakeAt <= toMs) {
      const id = `tint-sched-day-${key}-morning`;
      const c = morningCard(id, today.length, { title: today[0].title, startMs: today[0].startMs });
      out.push({ id, atMs: wakeAt, kind: 'morning', target: 'today', title: c.title, body: c.body, look: c.look });
    }
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    const nextKey = dayKeyOf(next);
    const bedAt = new Date(next.getFullYear(), next.getMonth(), next.getDate(), 0, nightOf(plan, nextKey).bed - NIGHT_LEAD_MIN).getTime();
    if (workOn(next).length === 0 && bedAt > fromMs && bedAt <= toMs) {
      const id = `tint-sched-day-${key}-night`;
      const c = nightCard(id);
      out.push({ id, atMs: bedAt, kind: 'night', target: 'schedule', title: c.title, body: c.body, look: c.look });
    }
  }
  return out.sort((x, y) => x.atMs - y.atMs || (x.id < y.id ? -1 : 1));
}

/** Local time `hour`:00 on the day of `ms` (e.g. the 8 pm progress check-in). */
export function atLocalHour(ms: number, hour: number, dayOffset = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, hour, 0, 0, 0).getTime();
}

export interface EveningCheckIn extends AlertText {
  id: string;
  atMs: number;
  target: AlertTarget;
}

const dateKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * The evening progress check-ins to have scheduled: today's (with today's real numbers)
 * if it is still before `hour` and the goal is not reached, and tomorrow's (assuming
 * nothing done yet; it is replaced with real numbers the next time the app runs).
 */
export function planEveningCheckIns(nowMs: number, doneTodayMin: number, goalMin: number, hour = 20): EveningCheckIn[] {
  if (!(goalMin > 0)) return [];
  const out: EveningCheckIn[] = [];
  const today = atLocalHour(nowMs, hour, 0);
  if (today > nowMs && doneTodayMin < goalMin) {
    const id = `tint-progress-${dateKey(today)}`;
    const c = progressCard(id, doneTodayMin, goalMin);
    if (c) out.push({ id, atMs: today, target: 'focus', title: c.title, body: c.body, look: c.look });
  }
  const tomorrow = atLocalHour(nowMs, hour, 1);
  const id2 = `tint-progress-${dateKey(tomorrow)}`;
  const c2 = progressCard(id2, 0, goalMin);
  if (c2) out.push({ id: id2, atMs: tomorrow, target: 'focus', title: c2.title, body: c2.body, look: c2.look });
  return out;
}
