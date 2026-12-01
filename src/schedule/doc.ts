// The schedule as a saved document, and how two copies of it merge. Plain logic with no phone or Supabase
// imports, so it is tested in plain node (doc.test.ts).
//
// One account has one schedule. It lives on every device the account is signed in on, and online. Two copies
// can differ (an edit on the phone while the laptop was shut), so copies are MERGED, never just replaced:
//   blocks    each block carries `u`, the time it was last changed. The same block in both copies: newer wins.
//             A deleted block leaves a note in `gone` (id -> when), so the other copy can't bring it back.
//   settings  sleep, colour names and days off each carry a time stamp; the newer copy wins.
//   flags     "asked about sleep" and "tutorial done" only ever go from false to true: either copy true = true.

import type { DateRange, ScheduleBlock } from './engine.ts';
import { normalizeBlock, normalizeHolidays } from './engine.ts';
import { colorOrDefault, normalizeColorNames } from './layout.ts';
import { normalizeSleep, type SleepPlan } from './sleep.ts';

export type BlockKind = 'work' | 'break';
/** `kind`: a break is time off, so nothing is blocked during it (missing = work). `u`: when it was last changed (ms). */
export interface UiBlock extends ScheduleBlock { color: string; kind?: BlockKind; u?: number }

export interface Stamps { holidays: number; sleep: number; colors: number }

export interface ScheduleData {
  blocks: UiBlock[];
  holidays: DateRange[];
  /** The nightly sleep block (null = none). */
  sleep: SleepPlan | null;
  /** The "When do you sleep?" question was answered or skipped. */
  sleepAsked: boolean;
  /** What each colour is for, by colour id ("orange" -> "Fitness"). */
  colorNames: Record<string, string>;
  /** The first-time guide was finished or skipped. */
  tutorialDone: boolean;
  /** Deleted block ids -> when they were deleted (ms). */
  gone: Record<string, number>;
  stamps: Stamps;
}

export const EMPTY_STAMPS: Stamps = { holidays: 0, sleep: 0, colors: 0 };
export const emptySchedule = (): ScheduleData => ({
  blocks: [], holidays: [], sleep: null, sleepAsked: false, colorNames: {}, tutorialDone: false, gone: {}, stamps: { ...EMPTY_STAMPS },
});

const DAY_MS = 86_400_000;
/** A deletion note is kept this long (long enough for every device to hear about it). */
export const GONE_KEEP_MS = 60 * DAY_MS;
const MAX_BLOCKS = 3000;

const stamp = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** Reads whatever was saved (on the phone or online); a damaged or half-written entry is dropped, never thrown on. */
export function normalizeSchedule(raw: unknown): ScheduleData {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(r.blocks) ? r.blocks : [];
  const blocks: UiBlock[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (blocks.length >= MAX_BLOCKS) break;
    const core = normalizeBlock(item);
    if (!core || seen.has(core.id)) continue;
    seen.add(core.id);
    const it = item as Record<string, unknown>;
    const u = stamp(it.u);
    blocks.push({ ...core, color: colorOrDefault(it.color), ...(it.kind === 'break' ? { kind: 'break' as const } : {}), ...(u ? { u } : {}) });
  }
  const gone: Record<string, number> = {};
  if (r.gone && typeof r.gone === 'object') {
    for (const [id, t] of Object.entries(r.gone as Record<string, unknown>).slice(0, MAX_BLOCKS)) {
      if (id && id.length <= 80 && stamp(t)) gone[id] = stamp(t);
    }
  }
  const st = r.stamps && typeof r.stamps === 'object' ? (r.stamps as Record<string, unknown>) : {};
  const sleep = normalizeSleep(r.sleep);
  return {
    blocks,
    holidays: normalizeHolidays(r.holidays),
    sleep,
    sleepAsked: r.sleepAsked === true || !!sleep,
    colorNames: normalizeColorNames(r.colorNames),
    tutorialDone: r.tutorialDone === true,
    gone,
    stamps: { holidays: stamp(st.holidays), sleep: stamp(st.sleep), colors: stamp(st.colors) },
  };
}

// ── comparing ──
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}
const withoutU = (b: UiBlock): Omit<UiBlock, 'u'> => { const { u: _u, ...rest } = b; return rest; };
/** Same block, ignoring when it was last changed. */
export const sameBlock = (a: UiBlock, b: UiBlock): boolean => stable(withoutU(a)) === stable(withoutU(b));

/** Two schedules hold the same things (block order does not matter). */
export function sameSchedule(a: ScheduleData, b: ScheduleData): boolean {
  const byId = (x: ScheduleData) => [...x.blocks].sort((p, q) => (p.id < q.id ? -1 : 1));
  return stable({ ...a, blocks: byId(a) }) === stable({ ...b, blocks: byId(b) });
}

// ── changing blocks: say when ──
/**
 * The blocks after an edit, with `u` set on every block that is new or changed and a deletion note for every block
 * that is gone. A block that comes back (Undo) keeps its id, so its note is dropped.
 */
export function stampChanges(prev: ScheduleData, nextBlocks: UiBlock[], now: number): { blocks: UiBlock[]; gone: Record<string, number> } {
  const before = new Map(prev.blocks.map(b => [b.id, b]));
  const gone = { ...prev.gone };
  const ids = new Set<string>();
  const blocks = nextBlocks.map(b => {
    ids.add(b.id);
    const old = before.get(b.id);
    if (old && sameBlock(old, b)) return old.u ? { ...b, u: old.u } : withU(b, 0);
    delete gone[b.id];
    return withU(b, now);
  });
  for (const id of before.keys()) if (!ids.has(id)) gone[id] = now;
  return { blocks, gone };
}
function withU(b: UiBlock, u: number): UiBlock {
  const { u: _drop, ...rest } = b;
  return u > 0 ? { ...rest, u } : rest;
}

// ── merging ──
/**
 * Two copies of one account's schedule become one. `local` wins every tie, so merging a copy with itself (or
 * with an older copy of itself) changes nothing.
 */
export function mergeSchedules(local: ScheduleData, remote: ScheduleData, now = Date.now()): ScheduleData {
  const gone: Record<string, number> = {};
  for (const src of [local.gone, remote.gone]) for (const [id, t] of Object.entries(src)) gone[id] = Math.max(gone[id] ?? 0, t);

  const byId = new Map<string, UiBlock>();
  for (const b of [...local.blocks, ...remote.blocks]) {
    const cur = byId.get(b.id);
    if (!cur || (b.u ?? 0) > (cur.u ?? 0)) byId.set(b.id, b);
  }
  const blocks: UiBlock[] = [];
  for (const b of byId.values()) {
    if ((gone[b.id] ?? 0) >= (b.u ?? 0) && (gone[b.id] ?? 0) > 0) continue;   // deleted at or after its last change (a tie: the deletion wins)
    blocks.push(b);
    if ((gone[b.id] ?? 0) > 0 && (b.u ?? 0) > gone[b.id]) delete gone[b.id];   // it came back after the deletion
  }
  for (const [id, t] of Object.entries(gone)) if (t < now - GONE_KEEP_MS) delete gone[id];

  const newer = (a: number, b: number) => b > a;
  const holidays = newer(local.stamps.holidays, remote.stamps.holidays) ? remote.holidays : local.holidays;
  const sleep = newer(local.stamps.sleep, remote.stamps.sleep) ? remote.sleep : local.sleep;
  const colorNames = newer(local.stamps.colors, remote.stamps.colors) ? remote.colorNames : local.colorNames;
  return {
    blocks,
    holidays,
    sleep,
    sleepAsked: local.sleepAsked || remote.sleepAsked || !!sleep,
    colorNames,
    tutorialDone: local.tutorialDone || remote.tutorialDone,
    gone,
    stamps: {
      holidays: Math.max(local.stamps.holidays, remote.stamps.holidays),
      sleep: Math.max(local.stamps.sleep, remote.stamps.sleep),
      colors: Math.max(local.stamps.colors, remote.stamps.colors),
    },
  };
}

/** Everything in the schedule (nothing at all: a brand-new account or a new phone). */
export const isBlankSchedule = (d: ScheduleData): boolean =>
  d.blocks.length === 0 && d.holidays.length === 0 && !d.sleep && !d.sleepAsked && Object.keys(d.colorNames).length === 0 && !d.tutorialDone && Object.keys(d.gone).length === 0;

/** An old copy made before schedules were saved per account: stamp every block "now" so it counts as the newest. */
export function stampAll(d: ScheduleData, now: number): ScheduleData {
  return {
    ...d,
    blocks: d.blocks.map(b => withU(b, now)),
    stamps: {
      holidays: d.holidays.length ? now : d.stamps.holidays,
      sleep: d.sleep ? now : d.stamps.sleep,
      colors: Object.keys(d.colorNames).length ? now : d.stamps.colors,
    },
  };
}
