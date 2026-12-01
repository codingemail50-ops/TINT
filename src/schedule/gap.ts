// "Blocking was off": the phone stopped TINT's blocking service (some phones do when you swipe the app away) and nothing
// could start it again until TINT was opened. The service notes from when to when; this works out whether a Work block fell
// in that gap, and what to tell the person. Plain logic, tested in gap.test.ts.

import { occurrencesOverlapping, type DateRange, type ScheduleBlock } from './engine.ts';
import type { BlockKind } from './blockingPlan.ts';
import { clockText } from './alertCopy.ts';

export interface BlockingGap { fromMs: number; toMs: number; title: string }

const SHOW_FOR_MS = 3 * 86_400_000;

/** The gap, if a Work block overlapped it and it is recent. A Break or free time in the gap needs no apology. */
export function blockingGap(
  blocks: (ScheduleBlock & { kind?: BlockKind })[], holidays: DateRange[], gapFromMs: number, gapToMs: number, nowMs: number,
): BlockingGap | null {
  if (!(gapFromMs > 0) || !(gapToMs > gapFromMs) || gapToMs < nowMs - SHOW_FOR_MS) return null;
  const hit = occurrencesOverlapping(blocks.filter(b => b.kind !== 'break'), gapFromMs, gapToMs, holidays)[0];
  return hit ? { fromMs: gapFromMs, toMs: gapToMs, title: hit.title } : null;
}

export function gapMessage(g: BlockingGap): { title: string; message: string } {
  const name = g.title.trim() || 'your Work block';
  return {
    title: 'Blocking was off',
    message: `Your phone stopped TINT at ${clockText(g.fromMs)}, so your apps were not blocked during ${name}. It is back on now. `
      + 'To stop this happening, set TINT to "Unrestricted" in the phone\'s battery settings.',
  };
}
