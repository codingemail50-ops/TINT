// The schedule as the phone's blocking service needs it (plain logic, no phone code, tested in blockingPlan.test.ts).
//
// Rules the service follows with it (modules/tint-app-blocker/.../ScheduleMode.kt, tested on a plain JVM):
//   a Work block blocks the apps the person picked (the same list a focus session and the 7 Day Lock In use),
//   a Break block blocks nothing (even when a Work block overlaps it), and between blocks nothing is blocked.

import type { DateRange, ScheduleBlock } from './engine.ts';

export type BlockKind = 'work' | 'break';
type KindedBlock = ScheduleBlock & { kind?: BlockKind };

export interface BlockingPlan {
  /** Android package names, blocked during Work blocks. */
  apps: string[];
  holidays: DateRange[];
  blocks: {
    id: string; title: string; days: number[]; date?: string; startMin: number; endMin: number;
    kind: BlockKind; enabled: boolean; skipDates: string[];
  }[];
}

/** The plan to send to the phone, or null when there is nothing to run (no enabled block). */
export function buildBlockingPlan(blocks: KindedBlock[], holidays: DateRange[], packageNames: string[]): BlockingPlan | null {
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
  }));
  if (list.length === 0) return null;
  return {
    apps: [...new Set(packageNames.filter(p => typeof p === 'string' && p.length > 0))].sort(),
    holidays: holidays.map(h => ({ id: h.id, title: h.title, startDate: h.startDate, endDate: h.endDate })),
    blocks: list,
  };
}

/** What is sent over the bridge: JSON, or "" to clear the plan. */
export const planToJson = (plan: BlockingPlan | null): string => (plan ? JSON.stringify(plan) : '');
