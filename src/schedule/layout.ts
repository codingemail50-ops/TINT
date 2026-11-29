// Pure maths for the schedule screen: where a time sits on the page, snapping while a block is
// drawn or moved, blocks that overlap, the six block colours (and which text colour each needs),
// and the week and month grids. No React in here, so it is tested on its own (layout.test.ts).

export const HOUR_PX = 64;
export const MIN_PX = HOUR_PX / 60;
export const SNAP_MIN = 15;
export const MIN_BLOCK_MIN = 15;
export const DAY_MIN = 1440;
export const DAY_HEIGHT = 24 * HOUR_PX;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** y on the day page (px from midnight) to minutes, snapped to 15. */
export const yToMin = (y: number, snap = SNAP_MIN) => clamp(Math.round(y / MIN_PX / snap) * snap, 0, DAY_MIN);
export const minToY = (min: number) => min * MIN_PX;

export interface MinuteSpan { startMin: number; endMin: number }

/** A block drawn by pressing at one y and dragging to another (either direction). At least 15 minutes. */
export function spanFromDrag(startY: number, currentY: number): MinuteSpan {
  const a = yToMin(Math.min(startY, currentY));
  let b = yToMin(Math.max(startY, currentY));
  let start = a;
  if (b - start < MIN_BLOCK_MIN) b = start + MIN_BLOCK_MIN;
  if (b > DAY_MIN) { b = DAY_MIN; start = Math.max(0, DAY_MIN - MIN_BLOCK_MIN); }
  return { startMin: start, endMin: b };
}

/** A block carried to a new place: same length, new start (snapped), kept inside the day. */
export function movedSpan(span: MinuteSpan, deltaY: number): MinuteSpan {
  const len = span.endMin - span.startMin;
  const start = clamp(Math.round((span.startMin + deltaY / MIN_PX) / SNAP_MIN) * SNAP_MIN, 0, DAY_MIN - len);
  return { startMin: start, endMin: start + len };
}

export interface Placed { id: string; startMin: number; endMin: number; col: number; cols: number }

/** Blocks that overlap in time are put side by side. Each group of overlapping blocks shares its columns. */
export function layoutDay(items: { id: string; startMin: number; endMin: number }[]): Placed[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || a.id.localeCompare(b.id));
  const out: Placed[] = [];
  let group: Placed[] = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...group.map(p => p.col + 1));
    for (const p of group) out.push({ ...p, cols });
    group = [];
  };
  for (const it of sorted) {
    if (group.length > 0 && it.startMin >= groupEnd) { flush(); groupEnd = -1; }
    const taken = new Set(group.filter(p => p.endMin > it.startMin).map(p => p.col));
    let col = 0;
    while (taken.has(col)) col++;
    group.push({ id: it.id, startMin: it.startMin, endMin: it.endMin, col, cols: 1 });
    groupEnd = Math.max(groupEnd, it.endMin);
  }
  if (group.length > 0) flush();
  return out;
}

// ── colours: black, white, orange and greys only; the text colour is decided by the background ──
export interface BlockColor { id: string; bg: string; fg: string; label: string }
export const BLOCK_COLORS: BlockColor[] = [
  { id: 'black', bg: '#000000', fg: '#FFFFFF', label: 'Black' },
  { id: 'charcoal', bg: '#292929', fg: '#FFFFFF', label: 'Charcoal' },
  { id: 'graphite', bg: '#434343', fg: '#FFFFFF', label: 'Graphite' },
  { id: 'grey', bg: '#767676', fg: '#FFFFFF', label: 'Grey' },
  { id: 'white', bg: '#F5F5F5', fg: '#000000', label: 'White' },
  { id: 'orange', bg: '#FF6A00', fg: '#000000', label: 'Orange' },
];
export const DEFAULT_BLOCK_COLOR = '#292929';
export const isBlockColor = (c: unknown): c is string => typeof c === 'string' && BLOCK_COLORS.some(x => x.bg === c);
export const colorOrDefault = (c: unknown): string => (isBlockColor(c) ? c : DEFAULT_BLOCK_COLOR);
/** What each colour is for, set by the person ("orange" -> "Fitness"). Keys are colour ids; damaged entries are dropped. */
export const MEANING_MAX = 24;
export function normalizeColorNames(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const c of BLOCK_COLORS) {
    const v = (raw as Record<string, unknown>)[c.id];
    if (typeof v === 'string' && v.trim()) out[c.id] = v.trim().slice(0, MEANING_MAX);
  }
  return out;
}
/** The meaning of a block colour (by its hex), or '' when none was set. */
export const meaningOf = (names: Record<string, string>, bg: string): string => names[BLOCK_COLORS.find(c => c.bg === bg)?.id ?? ''] ?? '';
/** White text on black and greys; black text on white and orange. */
export const textOn = (bg: string): string => (BLOCK_COLORS.find(x => x.bg === bg)?.fg ?? '#FFFFFF');

// ── labels and dates (local time) ──
export function clockLabel(min: number): string {
  const m = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
export const rangeLabel = (s: number, e: number) => `${clockLabel(s)} – ${e >= DAY_MIN ? '12:00 AM' : clockLabel(e)}`;
/** Short time range for small spaces: "9–11 AM", "7:30–9 PM", "11 AM–1 PM", "10 PM–12 AM". */
export function shortRange(s: number, e: number): string {
  const part = (min: number) => { const m = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN; const h = Math.floor(m / 60) % 12 || 12; return m % 60 ? `${h}:${String(m % 60).padStart(2, '0')}` : `${h}`; };
  const ap = (min: number) => ((((min % DAY_MIN) + DAY_MIN) % DAY_MIN) < 720 ? 'AM' : 'PM');
  return ap(s) === ap(e) && e < DAY_MIN && e > s ? `${part(s)}–${part(e)} ${ap(e)}` : `${part(s)} ${ap(s)}–${part(e)} ${ap(e)}`;
}
/** Just the start, for the label that follows a carried block: "9 PM", "9:15 PM". */
export function shortTime(min: number): string {
  const m = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN; const h = Math.floor(m / 60) % 12 || 12;
  return `${m % 60 ? `${h}:${String(m % 60).padStart(2, '0')}` : h} ${m < 720 ? 'AM' : 'PM'}`;
}
export function durationLabel(mins: number): string {
  const h = Math.floor(mins / 60), m = Math.round(mins % 60);
  return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

export const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function fromYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0, 0);
}
export const addDays = (s: string, n: number): string => { const d = fromYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const startOfDayMs = (s: string): number => { const d = fromYmd(s); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const endOfDayMs = (s: string): number => startOfDayMs(addDays(s, 1));

/** The 7 dates of the week (Monday first) that contains `s`. */
export function weekDates(s: string): string[] {
  const d = fromYmd(s);
  const mondayOffset = (d.getDay() + 6) % 7;
  const first = addDays(s, -mondayOffset);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/** The month containing `s` as 6 rows of 7 dates (Monday first), with the dates that belong to the neighbouring months included. */
export function monthGrid(s: string): { dates: string[][]; month: number; year: number } {
  const d = fromYmd(s);
  const first = ymd(new Date(d.getFullYear(), d.getMonth(), 1, 12));
  const start = weekDates(first)[0];
  const dates = Array.from({ length: 6 }, (_, r) => Array.from({ length: 7 }, (_, c) => addDays(start, r * 7 + c)));
  return { dates, month: d.getMonth(), year: d.getFullYear() };
}
export const addMonths = (s: string, n: number): string => { const d = fromYmd(s); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1, 12)); };

/** Heat level 0..4 for a day's hours (the month view). */
export function heatLevel(hours: number): 0 | 1 | 2 | 3 | 4 {
  if (hours <= 0) return 0;
  if (hours <= 1.5) return 1;
  if (hours <= 3) return 2;
  if (hours <= 5) return 3;
  return 4;
}

// ── pinch: Day (0) <-> Week (1) <-> Month (2) ──
export type ZoomLevel = 0 | 1 | 2;
/** Spreading two fingers apart (zoom in, scale > 1) goes towards the Day; pinching them together
 *  (zoom out, scale < 1) goes towards the Week and then the Month. */
export function zoomTarget(level: ZoomLevel, scale: number): ZoomLevel {
  if (scale < 0.8) return Math.min(2, level + 1) as ZoomLevel;
  if (scale > 1.25) return Math.max(0, level - 1) as ZoomLevel;
  return level;
}
