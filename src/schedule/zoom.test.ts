// Run: npm run test:zoom   (Node 22.6+)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hourH, gutter, column, weekTop, maxScroll, zFromPinch, settleZ, anchoredScroll, hitBlock, draftRect, rectToMinutes,
  movedMinutes, cellAt, monthRowH, HOUR_DAY, HOUR_WEEK, GUTTER_DAY, GUTTER_WEEK, RIGHT_PAD, START_SQUARE, WEEKDAY_ROW,
} from './zoom.ts';

const W = 390, H = 640;
const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) <= eps;

test('Day: the chosen day fills the width, the other six are hidden', () => {
  for (let sel = 0; sel < 7; sel++) {
    for (let i = 0; i < 7; i++) {
      const c = column(i, sel, 0, W);
      if (i === sel) { assert.ok(near(c.x, GUTTER_DAY)); assert.ok(near(c.w, W - GUTTER_DAY - RIGHT_PAD)); }
      else assert.ok(near(c.w, 0));
    }
  }
  assert.equal(hourH(0, H), HOUR_DAY);
  assert.equal(gutter(0), GUTTER_DAY);
});

test('Week: seven equal columns side by side, whatever day was chosen', () => {
  const widths = [0, 3, 6].map(sel => Array.from({ length: 7 }, (_, i) => column(i, sel, 1, W)));
  for (const cols of widths) {
    const w = cols[0].w;
    cols.forEach((c, i) => { assert.ok(near(c.w, w)); assert.ok(near(c.x, GUTTER_WEEK + i * w)); });
  }
  assert.ok(near(widths[0][3].x, widths[2][3].x));    // the chosen day does not move anything once fully zoomed out
  assert.equal(hourH(1, H), HOUR_WEEK);
});

test('Day -> Week is continuous: every column moves a little for a little zoom, nothing jumps', () => {
  for (let i = 0; i < 7; i++) {
    let prev = column(i, 2, 0, W);
    for (let z = 0.01; z <= 1.0001; z += 0.01) {
      const c = column(i, 2, z, W);
      assert.ok(Math.abs(c.x - prev.x) < 6 && Math.abs(c.w - prev.w) < 6, `col ${i} jumped at z=${z.toFixed(2)}`);
      prev = c;
    }
  }
  // the columns always tile the area exactly
  for (const z of [0, 0.25, 0.5, 0.9, 1]) {
    const cols = Array.from({ length: 7 }, (_, i) => column(i, 4, z, W));
    const total = cols.reduce((s, c) => s + c.w, 0);
    assert.ok(near(total, W - gutter(z) - RIGHT_PAD, 0.001), `z=${z}`);
    for (let i = 1; i < 7; i++) assert.ok(near(cols[i].x, cols[i - 1].x + cols[i - 1].w, 0.001));
  }
});

test('Week -> Month: the hours squeeze into one row, the week moves to its own row, also continuously', () => {
  const rowH = monthRowH(H);
  assert.ok(near(24 * hourH(2, H), rowH - 4, 0.01));        // 24 hours fill one month row (less the gap)
  assert.ok(near(weekTop(3, 2, H), WEEKDAY_ROW + 3 * rowH));
  assert.equal(weekTop(3, 1, H), 0);
  assert.equal(gutter(2), 0);
  let prevH = hourH(1, H), prevTop = weekTop(4, 1, H);
  for (let z = 1.01; z <= 2.0001; z += 0.01) {
    assert.ok(Math.abs(hourH(z, H) - prevH) < 1, `hour height jumped at ${z}`);
    assert.ok(Math.abs(weekTop(4, z, H) - prevTop) < 6, `week row jumped at ${z}`);
    prevH = hourH(z, H); prevTop = weekTop(4, z, H);
  }
});

test('scrolling: the day scrolls, the month does not', () => {
  assert.ok(maxScroll(0, H) > 24 * HOUR_DAY - H);
  assert.ok(maxScroll(1, H) > 0);
  assert.equal(maxScroll(2, H), 0);
});

test('pinch: spread 2x = one step in, pinch to half = one step out, clamped at the ends', () => {
  assert.ok(near(zFromPinch(1, 2), 0));
  assert.ok(near(zFromPinch(1, 0.5), 2));
  assert.ok(near(zFromPinch(0, 0.5), 1));
  assert.equal(zFromPinch(0, 4), 0);
  assert.equal(zFromPinch(2, 0.1), 2);
  assert.ok(zFromPinch(1, 1.2) < 1 && zFromPinch(1, 1.2) > 0.6);   // small spread = small zoom, not a jump
});

test('settling: nearest view, a quick flick goes on to the next one', () => {
  assert.equal(settleZ(0.4, 0), 0);
  assert.equal(settleZ(0.6, 0), 1);
  assert.equal(settleZ(1.45, 0), 1);
  assert.equal(settleZ(0.4, -2), 1);    // fast pinch-in-together flick (scale shrinking) carries on out
  assert.equal(settleZ(1.6, 2), 1);     // fast spread flick carries on in
  assert.equal(settleZ(1.9, -2), 2);
  // with where the pinch started: a clear move finishes the step, a wobble goes back
  assert.equal(settleZ(0.25, 0, 0), 1);   // Day, pinched a quarter of the way: Week
  assert.equal(settleZ(0.1, 0, 0), 0);    // a wobble: stays on Day
  assert.equal(settleZ(1.15, 0, 0), 1);   // Day all the way to just past Week: Week
  assert.equal(settleZ(1.3, 0, 0), 2);    // well past Week: Month
  assert.equal(settleZ(1.75, 0, 2), 1);   // Month, spread a quarter: Week
  assert.equal(settleZ(0.75, 0, 2), 0);   // Month, spread well past Week: Day
  assert.equal(settleZ(1.1, 0, 1), 1);
});

test('zooming keeps the time under the fingers in place', () => {
  const s0 = 600, focal = 200;                 // looking at minute (600+200)/64*60 = 750
  const s1 = anchoredScroll(s0, focal, HOUR_DAY, HOUR_WEEK, 99999);
  assert.ok(near((s1 + focal) / HOUR_WEEK, (s0 + focal) / HOUR_DAY, 1e-9));
  assert.equal(anchoredScroll(10, 300, HOUR_DAY, HOUR_WEEK, 99999), 0);   // never above midnight
});

test('hit testing finds the block under the finger (the top one when they overlap)', () => {
  const rects = [7, 60, 100, 300, 64, 9, 60, 120, 150, 64];
  assert.equal(hitBlock(rects, 100, 130), 9);
  assert.equal(hitBlock(rects, 300, 130), 7);
  assert.equal(hitBlock(rects, 300, 400), -1);
});

test('drawing: starts as a square at the finger, grows with it in both directions, stays in the column', () => {
  const r0 = draftRect(100, 300, 100, 300, 58, 378, 1536);
  assert.deepEqual([r0.left, r0.top, r0.width, r0.height], [100, 300, START_SQUARE, START_SQUARE]);
  const r1 = draftRect(100, 300, 220, 420, 58, 378, 1536);
  assert.deepEqual([r1.left, r1.top, r1.width, r1.height], [100, 300, 120, 120]);
  const r2 = draftRect(200, 300, 120, 200, 58, 378, 1536);    // dragged up and left
  assert.deepEqual([r2.left, r2.top, r2.width, r2.height], [120, 200, 80, 100]);
  const r3 = draftRect(100, 300, 999, 300, 58, 378, 1536);    // never wider than the column
  assert.equal(r3.left + r3.width, 378);
});

test('drawn rectangle to times: snapped to 15 minutes, at least 15 minutes', () => {
  assert.deepEqual(rectToMinutes(9 * HOUR_DAY, 2 * HOUR_DAY), { startMin: 540, endMin: 660 });   // 9 to 11
  assert.deepEqual(rectToMinutes(9 * HOUR_DAY + 5, 3), { startMin: 540, endMin: 555 });
  assert.deepEqual(rectToMinutes(23.9 * HOUR_DAY, 200), { startMin: 1425, endMin: 1440 });
});

test('15-minute blocks: a small square is 15 minutes wherever it is drawn (never 30)', () => {
  const perQuarter = HOUR_DAY / 4;
  for (let off = 0; off < perQuarter; off += 1) {                         // every pixel position inside one quarter hour
    const r = rectToMinutes(9 * HOUR_DAY + off, START_SQUARE);
    assert.equal(r.endMin - r.startMin, 15, `top +${off}px gave ${r.endMin - r.startMin} min`);
  }
  // every extra quarter hour dragged adds 15 minutes
  const lens = [1, 2, 3, 4].map(q => { const r = rectToMinutes(9 * HOUR_DAY + 3, q * perQuarter); return r.endMin - r.startMin; });
  assert.deepEqual(lens, [15, 30, 45, 60]);
});

test('moving keeps the length and snaps', () => {
  assert.deepEqual(movedMinutes(540, 660, HOUR_DAY), { startMin: 600, endMin: 720 });
  assert.deepEqual(movedMinutes(540, 660, -99999), { startMin: 0, endMin: 120 });
  assert.deepEqual(movedMinutes(540, 660, 99999), { startMin: 1320, endMin: 1440 });
});

test('tapping the week or the month finds the right day', () => {
  const c = column(3, 0, 1, W);
  assert.equal(cellAt(c.x + 2, 100, 1, W, H, 0).col, 3);
  const rowH = monthRowH(H);
  const m = column(5, 0, 2, W);
  assert.deepEqual(cellAt(m.x + 3, WEEKDAY_ROW + 2.5 * rowH, 2, W, H, 0), { row: 2, col: 5 });
});
