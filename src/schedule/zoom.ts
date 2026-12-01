// The schedule's one continuous zoom, as plain maths (it also runs on the phone's animation thread,
// hence the 'worklet' lines, which do nothing elsewhere). Tested in zoom.test.ts.
//
// One number, z, says how far out you are:  0 = Day, 1 = Week, 2 = Month, and anything in between.
//   Day -> Week : the chosen day's column narrows while the other six days open up beside it,
//                 and the hours get shorter (64 px -> 36 px an hour).
//   Week -> Month: the week folds into its own row of the month (all 24 hours squeezed into one row)
//                 while the other weeks of the month fade in around it.

export const HOUR_DAY = 112;      // 28 px per 15 minutes: the smallest block still fits a whole line of text
export const HOUR_WEEK = 36;
export const GUTTER_DAY = 58;
export const GUTTER_WEEK = 10;      // the week has no hour labels, so the left gutter is just a margin
export const RIGHT_PAD = 12;
export const WEEKDAY_ROW = 6;       // space above the first row of the month (the day letters sit in the header)
export const CELL_GAP = 4;
export const HOLD_MS = 700;         // press still this long to create or pick up (and for the sleep picker to open)
export const MOVE_SLOP = 8;         // after the hold: moved more than this = move, less = edit
export const START_SQUARE = 32;     // a new block starts as a square this size
export const SNAP_MIN = 15;
export const EDGE = 56;             // finger this close to the top/bottom of the day scrolls it
export const BOTTOM_ROOM = 32;      // a little empty space under 11 PM (the tab bar's own space is added by the caller)

export function clamp(v: number, lo: number, hi: number): number {
  'worklet';
  return v < lo ? lo : v > hi ? hi : v;
}
export function lerp(a: number, b: number, t: number): number {
  'worklet';
  return a + (b - a) * t;
}

/** How far along Day->Week (t) and Week->Month (t2) we are. */
export function phases(z: number): { t: number; t2: number } {
  'worklet';
  return { t: clamp(z, 0, 1), t2: clamp(z - 1, 0, 1) };
}

/** Height of one row of the month at a viewport height. */
export function monthRowH(viewH: number): number {
  'worklet';
  return Math.max(24, (viewH - WEEKDAY_ROW) / 6);
}

/** Pixels per hour at zoom z. */
export function hourH(z: number, viewH: number): number {
  'worklet';
  const { t, t2 } = phases(z);
  return t2 > 0 ? lerp(HOUR_WEEK, (monthRowH(viewH) - CELL_GAP) / 24, t2) : lerp(HOUR_DAY, HOUR_WEEK, t);
}

/** Width of the hour labels on the left. */
export function gutter(z: number): number {
  'worklet';
  const { t, t2 } = phases(z);
  return lerp(lerp(GUTTER_DAY, GUTTER_WEEK, t), 0, t2);
}

/** Left edge and width of day column i (0 = Monday) of the shown week; `sel` is the chosen day. */
export function column(i: number, sel: number, z: number, width: number): { x: number; w: number } {
  'worklet';
  const { t } = phases(z);
  const g = gutter(z);
  const area = Math.max(0, width - g - RIGHT_PAD * (1 - phases(z).t2));
  const other = (t * area) / 7;
  const selW = area - 6 * other;
  let x = g;
  if (i < sel) x += i * other;
  else if (i === sel) x += sel * other;
  else x += sel * other + selW + (i - sel - 1) * other;
  return { x, w: i === sel ? selW : other };
}

/** Where the shown week sits vertically (in the month it moves to its own row). */
export function weekTop(row: number, z: number, viewH: number): number {
  'worklet';
  return lerp(0, WEEKDAY_ROW + row * monthRowH(viewH), phases(z).t2);
}

/** How far the day can scroll at zoom z. */
export function maxScroll(z: number, viewH: number): number {
  'worklet';
  const { t2 } = phases(z);
  return Math.max(0, (24 * hourH(z, viewH) + BOTTOM_ROOM * (1 - t2)) - viewH) * (1 - t2);
}

/** Two fingers: spread to 2x = one step in (towards Day), pinch to half = one step out (towards Month). */
export function zFromPinch(z0: number, scale: number): number {
  'worklet';
  const s = scale > 0.01 ? scale : 0.01;
  return clamp(z0 - Math.log(s) / Math.LN2, 0, 2);
}

/** Where a zoom settles when the fingers lift. `z0` is where the pinch started.
 *  A pinch that clearly moved (0.2 of a step or more) finishes the step it was heading for, so a short,
 *  deliberate pinch is enough to go Day -> Week; going past a view by more than 0.2 carries on to the next.
 *  A tiny wobble goes back to where it was, unless the fingers were flicked. */
export function settleZ(z: number, velocity: number, z0: number = -1): number {
  'worklet';
  const d = z0 < 0 ? 0 : z - z0;   // no start given: just the nearest view
  if (d >= 0.2) return clamp(Math.ceil(z - 0.2), 0, 2);
  if (d <= -0.2) return clamp(Math.floor(z + 0.2), 0, 2);
  const nudge = velocity > 1.2 ? -0.35 : velocity < -1.2 ? 0.35 : 0;   // velocity is in scale units per second
  return clamp(Math.round(z + nudge), 0, 2);
}

/** Keep the time under the fingers in place while the hours get shorter or longer. */
export function anchoredScroll(scroll: number, focalY: number, hOld: number, hNew: number, maxS: number): number {
  'worklet';
  if (hOld <= 0) return clamp(scroll, 0, maxS);
  const minutesAtFocal = (scroll + focalY) / hOld;
  return clamp(minutesAtFocal * hNew - focalY, 0, maxS);
}

/** Which block is under a point. `rects` is flat: [key, x, y, w, h, key, x, y, w, h, ...] in page coordinates. */
export function hitBlock(rects: number[], px: number, py: number): number {
  'worklet';
  for (let i = rects.length - 5; i >= 0; i -= 5) {
    const x = rects[i + 1], y = rects[i + 2], w = rects[i + 3], h = rects[i + 4];
    if (px >= x && px <= x + w && py >= y && py <= y + h) return rects[i];
  }
  return -1;
}

/** The rectangle being drawn: from where the finger was held (a small square there) to where it is now,
 *  in either direction, kept inside the day column. */
export function draftRect(x0: number, y0: number, x: number, y: number, colLeft: number, colRight: number, dayH: number):
  { left: number; top: number; width: number; height: number } {
  'worklet';
  const ax = clamp(x0, colLeft, colRight - START_SQUARE);
  const bx = clamp(Math.abs(x - x0) < START_SQUARE ? ax + START_SQUARE : x, colLeft, colRight);
  const by0 = clamp(y0, 0, dayH - START_SQUARE);
  const by = clamp(Math.abs(y - y0) < START_SQUARE ? by0 + START_SQUARE : y, 0, dayH);
  const left = Math.min(ax, bx), right = Math.max(ax, bx, left + START_SQUARE);
  const top = Math.min(by0, by), bottom = Math.max(by0, by, top + START_SQUARE);
  return { left, top, width: Math.min(right, colRight) - left, height: Math.min(bottom, dayH) - top };
}

/** A drawn rectangle as start and end minutes, snapped to 15. The start is the nearest quarter hour to the top;
 *  the LENGTH comes from the height (not from rounding the bottom on its own), so a small square is exactly one
 *  15-minute block wherever it is drawn, and every step you drag adds 15 minutes. */
export function rectToMinutes(top: number, height: number): { startMin: number; endMin: number } {
  'worklet';
  const perMin = HOUR_DAY / 60;
  const s = clamp(Math.round(top / perMin / SNAP_MIN) * SNAP_MIN, 0, 1440 - SNAP_MIN);
  const len = Math.max(SNAP_MIN, Math.round(height / perMin / SNAP_MIN) * SNAP_MIN);
  return { startMin: s, endMin: Math.min(1440, s + len) };
}

/** A block carried by dy pixels at Day zoom: same length, new start snapped to 15, kept in the day. */
export function movedMinutes(startMin: number, endMin: number, dy: number): { startMin: number; endMin: number } {
  'worklet';
  const len = endMin - startMin;
  const s = clamp(Math.round((startMin + dy / (HOUR_DAY / 60)) / SNAP_MIN) * SNAP_MIN, 0, 1440 - len);
  return { startMin: s, endMin: s + len };
}

/** Which week row and day column of the month a point is in (Month zoom), or column only (Week zoom). */
export function cellAt(px: number, py: number, z: number, width: number, viewH: number, sel: number): { row: number; col: number } {
  'worklet';
  let col = 0;
  for (let i = 0; i < 7; i++) {
    const c = column(i, sel, z, width);
    if (px >= c.x && px < c.x + c.w) { col = i; break; }
    if (i === 6 && px >= c.x + c.w) col = 6;
  }
  const row = clamp(Math.floor((py - WEEKDAY_ROW) / monthRowH(viewH)), 0, 5);
  return { row, col };
}
