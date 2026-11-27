// The schedule engine: pure rules, no React Native, no storage. Given the
// person's time blocks and a moment in time it answers "which blocks are on
// right now?", "when does that change next?" and "which alerts are due?".
//
// It is written twice, here and in Kotlin (modules/tint-app-blocker/.../
// ScheduleEngine.kt), because the blocking service must run it with the app
// closed. Both are checked against the SAME cases in src/schedule/
// schedule-vectors.json (see scripts/test-schedule.mjs), so they cannot drift.
//
// Times are the phone's LOCAL wall clock, stored as minutes after midnight, so
// "9:00 every weekday" stays 9:00 across daylight saving changes. A block whose
// end is not after its start runs past midnight into the next day. Blocks
// placed inside a daylight-saving gap (a local time that does not exist) are
// not specified.

export interface ScheduleBlock {
  id: string;
  title: string;
  /** Days it repeats on, JavaScript style: 0 = Sunday ... 6 = Saturday. */
  days: number[];
  /** A one-off block on this local date (YYYY-MM-DD). Then `days` is ignored. */
  date?: string;
  /** Start, minutes after local midnight (0..1439). */
  startMin: number;
  /** End, minutes after local midnight (1..1440). End <= start means "next day". */
  endMin: number;
  /** Apps to cover while it runs (app ids in the app; package names natively). */
  apps: string[];
  enabled: boolean;
  /** Start dates (YYYY-MM-DD) on which a repeating block is skipped. */
  skipDates?: string[];
}

/** Days off: every REPEATING block whose start date falls in the range is skipped
 *  (both dates included). One-off blocks still run, because the person put them
 *  there on purpose. */
export interface DateRange {
  id: string;
  title: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD, not before startDate
}

export interface Occurrence {
  blockId: string;
  title: string;
  apps: string[];
  startMs: number;
  endMs: number;
  /** Local date the occurrence starts on (YYYY-MM-DD). */
  startDate: string;
}

export type AlertKind = 'pre-start' | 'start' | 'pre-end' | 'end';
export interface ScheduleAlert {
  atMs: number;
  kind: AlertKind;
  blockId: string;
  title: string;
  startMs: number;
  endMs: number;
}

const DAY_MS = 86_400_000;
/** How long before a block starts / ends its reminder goes out. */
export interface AlertLeads {
  preStartMs: number;
  preEndMs: number;
}
export const DEFAULT_LEADS: AlertLeads = { preStartMs: 10 * 60_000, preEndMs: 5 * 60_000 };

interface Ymd { y: number; m: number; d: number } // m is 1..12

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const ymdString = (t: Ymd) => `${pad(t.y, 4)}-${pad(t.m)}-${pad(t.d)}`;

function parseYmd(s: unknown): Ymd | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const t = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  const check = new Date(t.y, t.m - 1, t.d, 12);
  return check.getFullYear() === t.y && check.getMonth() === t.m - 1 && check.getDate() === t.d ? t : null;
}

function ymdOf(ms: number): Ymd {
  const dt = new Date(ms);
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}

// Noon, not midnight: a day that starts inside a daylight-saving change cannot
// shift the date.
function addDays(t: Ymd, n: number): Ymd {
  const dt = new Date(t.y, t.m - 1, t.d + n, 12);
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
}

const dayOfWeek = (t: Ymd) => new Date(t.y, t.m - 1, t.d, 12).getDay();

/** The instant of local wall-clock `minute` (0..1440) on date `t`. */
function atMinute(t: Ymd, minute: number): number {
  return new Date(t.y, t.m - 1, t.d, Math.floor(minute / 60), minute % 60, 0, 0).getTime();
}

const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Keeps only well-formed blocks (this is what native storage is fed from). */
export function normalizeBlock(raw: unknown): ScheduleBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.length === 0) return null;
  if (!isInt(r.startMin, 0, 1439) || !isInt(r.endMin, 1, 1440)) return null;
  if (r.endMin === r.startMin) return null; // zero-length
  let date: string | undefined;
  if (r.date !== undefined && r.date !== null) {
    if (!parseYmd(r.date)) return null;
    date = r.date as string;
  }
  const days = Array.isArray(r.days)
    ? Array.from(new Set(r.days.filter((d): d is number => isInt(d, 0, 6))))
    : [];
  const apps = Array.isArray(r.apps) ? r.apps.filter((a): a is string => typeof a === 'string' && a.length > 0) : [];
  const skipDates = Array.isArray(r.skipDates) ? r.skipDates.filter((s): s is string => !!parseYmd(s)) : [];
  return {
    id: r.id,
    title: typeof r.title === 'string' ? r.title : '',
    days,
    ...(date ? { date } : {}),
    startMin: r.startMin,
    endMin: r.endMin,
    apps,
    enabled: r.enabled === undefined ? true : r.enabled === true,
    skipDates,
  };
}

export function normalizeBlocks(raw: unknown): ScheduleBlock[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ScheduleBlock[] = [];
  for (const item of raw) {
    const b = normalizeBlock(item);
    if (b && !seen.has(b.id)) { seen.add(b.id); out.push(b); }
  }
  return out;
}

/** 0 = Sunday ... 6 = Saturday for a YYYY-MM-DD date, or null if it is not a real date. */
export function weekdayOf(date: string): number | null {
  const t = parseYmd(date);
  return t ? dayOfWeek(t) : null;
}

export function normalizeHolidays(raw: unknown): DateRange[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DateRange[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id.length === 0 || seen.has(r.id)) continue;
    if (!parseYmd(r.startDate) || !parseYmd(r.endDate)) continue;
    if ((r.startDate as string) > (r.endDate as string)) continue;
    seen.add(r.id);
    out.push({ id: r.id, title: typeof r.title === 'string' ? r.title : '', startDate: r.startDate as string, endDate: r.endDate as string });
  }
  return out;
}

function inHoliday(key: string, holidays: DateRange[]): boolean {
  return holidays.some(h => h.startDate <= key && key <= h.endDate);
}

function appliesOn(b: ScheduleBlock, t: Ymd, holidays: DateRange[]): boolean {
  if (!b.enabled) return false;
  const key = ymdString(t);
  if (b.skipDates && b.skipDates.includes(key)) return false;
  if (b.date) return b.date === key;
  if (inHoliday(key, holidays)) return false;
  return b.days.includes(dayOfWeek(t));
}

function occurrenceOn(b: ScheduleBlock, t: Ymd): Occurrence {
  const startMs = atMinute(t, b.startMin);
  const endMs = b.endMin > b.startMin ? atMinute(t, b.endMin) : atMinute(addDays(t, 1), b.endMin);
  return { blockId: b.id, title: b.title, apps: b.apps, startMs, endMs, startDate: ymdString(t) };
}

/** Every occurrence that overlaps [fromMs, toMs), earliest start first. */
export function occurrencesOverlapping(blocks: ScheduleBlock[], fromMs: number, toMs: number, holidays: DateRange[] = []): Occurrence[] {
  const out: Occurrence[] = [];
  const last = ymdOf(toMs);
  // A block can run up to a day, so one that started yesterday may still be on.
  for (let t = addDays(ymdOf(fromMs), -1); ymdString(t) <= ymdString(last); t = addDays(t, 1)) {
    for (const b of blocks) {
      if (!appliesOn(b, t, holidays)) continue;
      const o = occurrenceOn(b, t);
      if (o.endMs > fromMs && o.startMs < toMs) out.push(o);
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.blockId.localeCompare(b.blockId));
}

/** Blocks that are on at `nowMs`, the one that started last first. A block is
 *  on from its start up to, but not including, its end. */
export function activeOccurrences(blocks: ScheduleBlock[], nowMs: number, holidays: DateRange[] = []): Occurrence[] {
  return occurrencesOverlapping(blocks, nowMs, nowMs + 1, holidays)
    .filter(o => o.startMs <= nowMs && nowMs < o.endMs)
    .sort((a, b) => b.startMs - a.startMs || a.blockId.localeCompare(b.blockId));
}

/** The next moment after `nowMs` when a block starts or ends, or null. */
export function nextBoundaryMs(blocks: ScheduleBlock[], nowMs: number, holidays: DateRange[] = [], horizonDays = 8): number | null {
  let best: number | null = null;
  for (const o of occurrencesOverlapping(blocks, nowMs, nowMs + horizonDays * DAY_MS, holidays)) {
    for (const t of [o.startMs, o.endMs]) {
      if (t > nowMs && (best === null || t < best)) best = t;
    }
  }
  return best;
}

/** The next block that starts after `nowMs` ("Next: Study 9:00"), or null. */
export function nextOccurrence(blocks: ScheduleBlock[], nowMs: number, holidays: DateRange[] = [], horizonDays = 8): Occurrence | null {
  const upcoming = occurrencesOverlapping(blocks, nowMs, nowMs + horizonDays * DAY_MS, holidays).filter(o => o.startMs > nowMs);
  return upcoming.length > 0 ? upcoming[0] : null;
}

/** Apps to cover for these occurrences (the union, sorted). */
export function blockedApps(active: Occurrence[]): string[] {
  const set = new Set<string>();
  for (const o of active) for (const a of o.apps) set.add(a);
  return Array.from(set).sort();
}

/** Alerts due in (fromMs, toMs]: `preStartMs` before a block starts (10 minutes by
 *  default), when it starts, `preEndMs` before it ends (5 minutes by default), and
 *  when it ends. The "before the end" alert is left out for a block that is not
 *  longer than its lead time. */
export function alertsBetween(
  blocks: ScheduleBlock[], fromMs: number, toMs: number, leads: AlertLeads = DEFAULT_LEADS, holidays: DateRange[] = [],
): ScheduleAlert[] {
  const out: ScheduleAlert[] = [];
  const pad = Math.max(leads.preStartMs, leads.preEndMs);
  for (const o of occurrencesOverlapping(blocks, fromMs - pad, toMs + pad, holidays)) {
    const base = { blockId: o.blockId, title: o.title, startMs: o.startMs, endMs: o.endMs };
    const candidates: ScheduleAlert[] = [
      { ...base, atMs: o.startMs - leads.preStartMs, kind: 'pre-start' },
      { ...base, atMs: o.startMs, kind: 'start' },
    ];
    if (o.endMs - o.startMs > leads.preEndMs) candidates.push({ ...base, atMs: o.endMs - leads.preEndMs, kind: 'pre-end' });
    candidates.push({ ...base, atMs: o.endMs, kind: 'end' });
    for (const c of candidates) if (c.atMs > fromMs && c.atMs <= toMs) out.push(c);
  }
  const order: Record<AlertKind, number> = { 'pre-start': 0, start: 1, 'pre-end': 2, end: 3 };
  return out.sort((a, b) => a.atMs - b.atMs || order[a.kind] - order[b.kind] || a.blockId.localeCompare(b.blockId));
}
