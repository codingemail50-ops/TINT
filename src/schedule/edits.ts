// Editing a schedule: skip, move, copy and days off. Pure functions that take the
// current blocks and return the new ones, so the UI (long-press and drag, a small
// edit sheet, "just today or every week?") only has to call these, and so undo is
// just keeping the previous list.

import type { ScheduleBlock, DateRange } from './engine.ts';
import { weekdayOf } from './engine.ts';

export type EditScope = 'this' | 'all';

const defaultNewId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Where a block should go: a date plus a start and end (minutes after midnight). */
export interface MoveTarget {
  date: string;     // YYYY-MM-DD
  startMin: number;
  endMin: number;
}

const replaceBlock = (blocks: ScheduleBlock[], id: string, next: ScheduleBlock | null): ScheduleBlock[] =>
  blocks.flatMap(b => (b.id !== id ? [b] : next ? [next] : []));

/** Skip ONE occurrence ("not today"). A one-off block is simply removed. */
export function skipOccurrence(blocks: ScheduleBlock[], blockId: string, date: string): ScheduleBlock[] {
  const b = blocks.find(x => x.id === blockId);
  if (!b) return blocks;
  if (b.date) return replaceBlock(blocks, blockId, null);
  const skipDates = Array.from(new Set([...(b.skipDates ?? []), date])).sort();
  return replaceBlock(blocks, blockId, { ...b, skipDates });
}

/** Undo a skip. */
export function unskipOccurrence(blocks: ScheduleBlock[], blockId: string, date: string): ScheduleBlock[] {
  const b = blocks.find(x => x.id === blockId);
  if (!b || !b.skipDates?.includes(date)) return blocks;
  return replaceBlock(blocks, blockId, { ...b, skipDates: b.skipDates.filter(d => d !== date) });
}

/**
 * Move an occurrence, as when it is long-pressed and dragged on the calendar.
 *  - scope 'this': only that day moves. The original is skipped on `fromDate` and a
 *    one-off block is created at the new place (a one-off still runs on a day off).
 *  - scope 'all': the whole repeating block changes time, and if it moved to a
 *    different weekday, that weekday replaces the old one in its days.
 * A one-off block just moves.
 */
export function moveOccurrence(
  blocks: ScheduleBlock[], blockId: string, fromDate: string, to: MoveTarget, scope: EditScope,
  newId: () => string = defaultNewId,
): ScheduleBlock[] {
  const b = blocks.find(x => x.id === blockId);
  if (!b) return blocks;
  if (b.date) {
    return replaceBlock(blocks, blockId, { ...b, date: to.date, startMin: to.startMin, endMin: to.endMin });
  }
  if (scope === 'this') {
    const skipped = { ...b, skipDates: Array.from(new Set([...(b.skipDates ?? []), fromDate])).sort() };
    const oneOff: ScheduleBlock = {
      id: newId(), title: b.title, days: [], date: to.date, startMin: to.startMin, endMin: to.endMin,
      apps: b.apps, enabled: true, skipDates: [],
    };
    return [...replaceBlock(blocks, blockId, skipped), oneOff];
  }
  const fromDay = weekdayOf(fromDate);
  const toDay = weekdayOf(to.date);
  let days = b.days;
  if (fromDay !== null && toDay !== null && fromDay !== toDay) {
    days = Array.from(new Set(b.days.map(d => (d === fromDay ? toDay : d)))).sort();
  }
  return replaceBlock(blocks, blockId, { ...b, days, startMin: to.startMin, endMin: to.endMin });
}

/** "Copy to other days": the block also repeats on these weekdays. */
export function copyBlockToDays(blocks: ScheduleBlock[], blockId: string, days: number[]): ScheduleBlock[] {
  const b = blocks.find(x => x.id === blockId);
  if (!b || b.date) return blocks;
  const merged = Array.from(new Set([...b.days, ...days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6)])).sort();
  return replaceBlock(blocks, blockId, { ...b, days: merged });
}

/** Turn a block on or off without losing it. */
export function setBlockEnabled(blocks: ScheduleBlock[], blockId: string, enabled: boolean): ScheduleBlock[] {
  const b = blocks.find(x => x.id === blockId);
  return b ? replaceBlock(blocks, blockId, { ...b, enabled }) : blocks;
}

export function removeBlock(blocks: ScheduleBlock[], blockId: string): ScheduleBlock[] {
  return replaceBlock(blocks, blockId, null);
}

/** Add days off (both dates included). Overlapping ranges are merged into one. */
export function addHoliday(
  holidays: DateRange[], range: { startDate: string; endDate: string; title?: string }, newId: () => string = defaultNewId,
): DateRange[] {
  let start = range.startDate;
  let end = range.endDate;
  if (start > end) [start, end] = [end, start];
  let title = range.title ?? '';
  const kept: DateRange[] = [];
  for (const h of holidays) {
    if (h.endDate < start || h.startDate > end) { kept.push(h); continue; }
    if (h.startDate < start) start = h.startDate;
    if (h.endDate > end) end = h.endDate;
    if (!title) title = h.title;
  }
  return [...kept, { id: newId(), title, startDate: start, endDate: end }].sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export function removeHoliday(holidays: DateRange[], id: string): DateRange[] {
  return holidays.filter(h => h.id !== id);
}
