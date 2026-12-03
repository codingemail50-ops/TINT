// The schedule as the phone's blocking service needs it (plain logic, no phone code, tested in blockingPlan.test.ts).
//
// Rules the service follows with it (modules/tint-app-blocker/.../ScheduleMode.kt, tested on a plain JVM):
//   sleep (when switched on) blocks the same apps but is never counted as focus,
//   a Work block blocks the apps the person picked (the same list a focus session and the 7 Day Lock In use),
//   a Break block blocks nothing (even when a Work block overlaps it), and between blocks nothing is blocked.

import type { DateRange, ScheduleBlock } from './engine.ts';
import { sleepBlockSpecs, type SleepPlan } from './sleep.ts';
import { ymd } from './layout.ts';

export type BlockKind = 'work' | 'break' | 'sleep';
type KindedBlock = ScheduleBlock & { kind?: 'work' | 'break'; color?: string };

export interface BlockingPlan {
  /** Android package names, blocked during Work blocks. */
  apps: string[];
  holidays: DateRange[];
  blocks: {
    id: string; title: string; days: number[]; date?: string; startMin: number; endMin: number;
    kind: BlockKind; enabled: boolean; skipDates: string[];
    /** The block's colour ("#FF6A00"), so the phone's Work / Break card matches it. */
    color?: string;
  }[];
}

/** The plan to send to the phone, or null when there is nothing to run (no enabled block). */
export function buildBlockingPlan(
  blocks: KindedBlock[], holidays: DateRange[], packageNames: string[], sleep: SleepPlan | null = null, nowMs: number = Date.now(),
): BlockingPlan | null {
  const list = blocks.filter(b => b.enabled).map(b => ({
    id: b.id,
    title: b.title,
    days: [...b.days],
    ...(b.date ? { date: b.date } : {}),
    startMin: b.startMin,
    endMin: b.endMin,
    kind: (b.kind === 'break' ? 'break' : 'work') as BlockKind,
    enabled: true,
    skipDates: [...(b.skipDates ?? [])],
    ...(typeof b.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(b.color) ? { color: b.color } : {}),
  }));
  // Sleep: one concrete night per block, 14 days ahead (the app sends the plan again whenever it opens), only when
  // "block apps while I sleep" is on. It blocks the same apps as Work but is never counted as focus (phone side: SLEEP).
  for (const n of sleepBlockSpecs(sleep, ymd(new Date(nowMs)))) {
    list.push({ id: n.id, title: 'Sleep', days: [], date: n.date, startMin: n.startMin, endMin: n.endMin, kind: 'sleep', enabled: true, skipDates: [] });
  }
  if (list.length === 0) return null;
  return {
    apps: [...new Set(packageNames.filter(p => typeof p === 'string' && p.length > 0))].sort(),
    holidays: holidays.map(h => ({ id: h.id, title: h.title, startDate: h.startDate, endDate: h.endDate })),
    blocks: list,
  };
}

/** What is sent over the bridge: JSON, or "" to clear the plan. */
export const planToJson = (plan: BlockingPlan | null): string => (plan ? JSON.stringify(plan) : '');
