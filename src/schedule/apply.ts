// What the schedule screen does to the blocks, as pure functions (so they are tested without a screen):
// create, repeat on/off, and "carry it somewhere and edit it" with the This day / Every day choice.

import type { ScheduleBlock } from './engine.ts';
import { moveOccurrence, removeBlock, skipOccurrence } from './edits.ts';
import type { EditScope } from './edits.ts';
import { DEFAULT_BLOCK_COLOR, colorOrDefault } from './layout.ts';
import type { UiBlock, BlockKind } from './store.ts';

const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const isDaily = (b: ScheduleBlock) => !b.date && b.days.length === 7;
export const isRepeating = (b: ScheduleBlock) => !b.date && b.days.length > 0;

/** A new block on one date (one day only until it is double-tapped). */
export function createBlock(date: string, startMin: number, endMin: number, title: string, color = DEFAULT_BLOCK_COLOR, id = newId(), kind: BlockKind = 'work'): UiBlock {
  return { id, title: title.trim() || (kind === 'break' ? 'Break' : 'Study'), days: [], date, startMin, endMin, apps: [], enabled: true, skipDates: [], color: colorOrDefault(color), ...(kind === 'break' ? { kind } : {}) };
}

/** Double-tap: a one-day block repeats every day; a daily block goes back to one day (the day it is viewed on). */
export function toggleDaily(blocks: UiBlock[], id: string, viewedDate: string): UiBlock[] {
  return blocks.map(b => {
    if (b.id !== id) return b;
    if (isDaily(b)) return { ...b, days: [], date: viewedDate, skipDates: [] };
    const { date: _drop, ...rest } = b;
    return { ...rest, days: EVERY_DAY, skipDates: [] };
  });
}

export interface BlockEdit { startMin: number; endMin: number; title: string; color: string; scope: EditScope }

/** The edit card's Done: new time, name and colour for the block shown on `date`.
 *  A repeating block with scope 'this' changes only that day (it becomes its own one-day block). */
export function applyEdit(blocks: UiBlock[], id: string, date: string, edit: BlockEdit): UiBlock[] {
  const b = blocks.find(x => x.id === id);
  if (!b) return blocks;
  const title = edit.title.trim() || b.title || 'Study';
  const color = colorOrDefault(edit.color);
  const before = new Set(blocks.map(x => x.id));
  const moved = moveOccurrence(blocks, id, date, { date, startMin: edit.startMin, endMin: edit.endMin }, edit.scope, newId) as UiBlock[];
  // Anything the move created or changed gets the new name and colour (a split-off one-day block has a new id).
  const targetId = edit.scope === 'this' && isRepeating(b) ? moved.find(x => !before.has(x.id))?.id ?? id : id;
  return moved.map(x => (x.id === targetId ? { ...x, title, color } : x));
}

/** Delete from the edit card: every day for a repeating block with scope 'all', just that day with 'this'. */
export function deleteBlock(blocks: UiBlock[], id: string, date: string, scope: EditScope): UiBlock[] {
  const b = blocks.find(x => x.id === id);
  if (!b) return blocks;
  return (scope === 'this' && isRepeating(b) ? skipOccurrence(blocks, id, date) : removeBlock(blocks, id)) as UiBlock[];
}

/** What edit mode's Done saves: a new block (blockId null) or new name / colour / repeat for an existing one.
 *  Repeat on = every day; off = just the day it is shown on. */
export function saveEdit(
  blocks: UiBlock[],
  s: { blockId: string | null; date: string; startMin: number; endMin: number; title: string; color: string; repeat: boolean; kind?: BlockKind },
  id?: string,
): UiBlock[] {
  if (!s.blockId) {
    const b = createBlock(s.date, s.startMin, s.endMin, s.title, s.color, id, s.kind ?? 'work');
    return s.repeat ? toggleDaily([...blocks, b], b.id, s.date) : [...blocks, b];
  }
  const cur = blocks.find(b => b.id === s.blockId);
  if (!cur) return blocks;
  let next = blocks.map(b => {
    if (b.id !== s.blockId) return b;
    const { kind: _old, ...rest } = b;
    return { ...rest, title: s.title.trim() || b.title || 'Study', color: colorOrDefault(s.color), ...((s.kind ?? b.kind) === 'break' ? { kind: 'break' as BlockKind } : {}) };
  });
  if (s.repeat !== isDaily(cur)) next = toggleDaily(next, s.blockId, s.date);
  return next;
}
