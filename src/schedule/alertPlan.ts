// The words and timing of every TINT alert, as plain functions with no phone code in
// them, so they can be tested and so the same texts work on the laptop version.
//
//  - session over            (a focus timer reached its end)
//  - Lock In over            (the 7 Day Lock In finished: start a session or another Lock In)
//  - daily progress          (hours done today and how close the goal is)
//  - study block reminders   (10 min before a block starts, 5 min before it ends, when it ends)
//  - schedule reminders      (planScheduleAlerts: 10 min before a Work block, 5 min before a Break)

import { alertsBetween, DEFAULT_LEADS, type AlertKind, type AlertLeads, type DateRange, type ScheduleBlock } from './engine.ts';
import type { BlockKind } from './blockingPlan.ts';

/** Where tapping an alert takes the person. */
export type AlertTarget = 'focus' | 'lockin' | 'today' | 'schedule';

export interface AlertText {
  title: string;
  body: string;
}

export interface PlannedAlert extends AlertText {
  /** Stable id: scheduling it again replaces it instead of doubling it. */
  id: string;
  atMs: number;
  kind: AlertKind;
  target: AlertTarget;
}

/** 0 -> "0 min", 40 -> "40 min", 60 -> "1h", 80 -> "1h 20m". */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? `${h}h` : `${h}h ${rest}m`;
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

/** "Today: 1h 20m of 2h. 40 min to go." for after a session and for the evening check-in. */
export function progressText(p: Progress): AlertText | null {
  if (!(p.goalMin > 0)) return null;
  const done = Math.max(0, p.doneMin);
  if (done >= p.goalMin) {
    return { title: 'Daily goal reached', body: `${formatMinutes(done)} of focus today. Nice work.` };
  }
  if (done <= 0) {
    return { title: `Today's goal: ${formatMinutes(p.goalMin)}`, body: "You haven't started yet. One focus session gets you going." };
  }
  return {
    title: `${formatMinutes(done)} of ${formatMinutes(p.goalMin)} today`,
    body: `${formatMinutes(p.goalMin - done)} to go. One more session?`,
  };
}

/** A focus timer ended. With progress, the body also says how close the day's goal is. */
export function sessionOverText(durationMins: number, progress?: Progress | null): AlertText {
  const mins = Math.max(1, Math.round(durationMins));
  const base = `${mins} minute${mins === 1 ? '' : 's'} of focus done.`;
  const p = progress && progress.goalMin > 0 ? progress : null;
  if (!p) return { title: 'Focus session over', body: `${base} Start another or take a break.` };
  if (p.doneMin >= p.goalMin) {
    return { title: 'Focus session over', body: `${base} Daily goal reached: ${formatMinutes(p.doneMin)} today.` };
  }
  return {
    title: 'Focus session over',
    body: `${base} Today: ${formatMinutes(p.doneMin)} of ${formatMinutes(p.goalMin)}, ${formatMinutes(p.goalMin - p.doneMin)} to go.`,
  };
}

/** The 7 Day Lock In ended: nudge them into what comes next. */
export function lockInOverText(): AlertText {
  return {
    title: '7 Day Lock In complete',
    body: 'You did it. Start a focus session, or begin another 7 Day Lock In.',
  };
}

const blockName = (title: string) => title.trim() || 'Study';

/** Text for a schedule alert. `leadMin` is how many minutes before the start/end it fires. */
export function blockAlertText(kind: AlertKind, title: string, startMs: number, endMs: number, leadMin: number): AlertText {
  const name = blockName(title);
  switch (kind) {
    case 'pre-start':
      return { title: `${name} in ${leadMin} min`, body: `Starts at ${formatClock(startMs)}. Your apps get blocked then.` };
    case 'start':
      return { title: `${name} starting`, body: `Apps are blocked until ${formatClock(endMs)}.` };
    case 'pre-end':
      return { title: `${leadMin} min left`, body: `${name} ends at ${formatClock(endMs)}. Finish strong.` };
    default:
      return { title: `${name} is over`, body: 'Nice work. Take a break or start another session.' };
  }
}

/** Which kinds are sent. "start" is left out by default: the person asked for the
 *  10-minute and 5-minute reminders, plus the end. */
export const DEFAULT_ALERT_KINDS: AlertKind[] = ['pre-start', 'pre-end', 'end'];

export interface PlanOptions {
  leads?: AlertLeads;
  kinds?: AlertKind[];
  /** Cap on how many are returned (the phone limits scheduled alarms). */
  max?: number;
}

/** Every study-block reminder due in (fromMs, toMs], ready to schedule. */
export function planBlockAlerts(
  blocks: ScheduleBlock[], holidays: DateRange[], fromMs: number, toMs: number, opts: PlanOptions = {},
): PlannedAlert[] {
  const leads = opts.leads ?? DEFAULT_LEADS;
  const kinds = opts.kinds ?? DEFAULT_ALERT_KINDS;
  const out: PlannedAlert[] = [];
  for (const a of alertsBetween(blocks, fromMs, toMs, leads, holidays)) {
    if (!kinds.includes(a.kind)) continue;
    const lead = a.kind === 'pre-start' ? leads.preStartMs : leads.preEndMs;
    const text = blockAlertText(a.kind, a.title, a.startMs, a.endMs, Math.round(lead / 60_000));
    out.push({ id: `tint-sched-${a.blockId}-${a.startMs}-${a.kind}`, atMs: a.atMs, kind: a.kind, target: 'schedule', ...text });
    if (opts.max !== undefined && out.length >= opts.max) break;
  }
  return out;
}

/** Work starts: warn this long before. Break starts: warn this long before. */
export const WORK_LEAD_MS = 10 * 60_000;
export const BREAK_LEAD_MS = 5 * 60_000;

/** Words for the heads-up before a block starts. */
export function scheduleAlertText(kind: BlockKind, title: string, startMs: number, leadMin: number): AlertText {
  if (kind === 'break') {
    return {
      title: `Your break is approaching in ${leadMin} minutes`,
      body: `${title.trim() && title.trim().toLowerCase() !== 'break' ? `${title.trim()} starts` : 'It starts'} at ${formatClock(startMs)}. Your apps are unblocked then.`,
    };
  }
  return {
    title: `${blockName(title)} starts in ${leadMin} minutes`,
    body: `At ${formatClock(startMs)} your chosen apps get blocked until it ends.`,
  };
}

/**
 * The heads-ups for the schedule, ready to schedule: a Work block warns 10 minutes before it starts
 * (its chosen apps are about to be blocked) and a Break warns 5 minutes before it starts (it is time to
 * rest). Nothing is sent when a block ends: the next block's heads-up covers it.
 */
export function planScheduleAlerts(
  blocks: (ScheduleBlock & { kind?: BlockKind })[], holidays: DateRange[], fromMs: number, toMs: number, opts: { max?: number } = {},
): PlannedAlert[] {
  const out: PlannedAlert[] = [];
  for (const kind of ['work', 'break'] as BlockKind[]) {
    const lead = kind === 'break' ? BREAK_LEAD_MS : WORK_LEAD_MS;
    const mine = blocks.filter(b => (b.kind === 'break' ? 'break' : 'work') === kind);
    for (const a of alertsBetween(mine, fromMs, toMs, { preStartMs: lead, preEndMs: DEFAULT_LEADS.preEndMs }, holidays)) {
      if (a.kind !== 'pre-start') continue;
      const text = scheduleAlertText(kind, a.title, a.startMs, Math.round(lead / 60_000));
      out.push({ id: `tint-sched-${a.blockId}-${a.startMs}-${kind}`, atMs: a.atMs, kind: a.kind, target: 'schedule', ...text });
    }
  }
  out.sort((x, y) => x.atMs - y.atMs || (x.id < y.id ? -1 : 1));
  return opts.max !== undefined ? out.slice(0, opts.max) : out;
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
    const t = progressText({ doneMin: doneTodayMin, goalMin });
    if (t) out.push({ id: `tint-progress-${dateKey(today)}`, atMs: today, target: 'focus', ...t });
  }
  const tomorrow = atLocalHour(nowMs, hour, 1);
  const t2 = progressText({ doneMin: 0, goalMin });
  if (t2) out.push({ id: `tint-progress-${dateKey(tomorrow)}`, atMs: tomorrow, target: 'focus', ...t2 });
  return out;
}
