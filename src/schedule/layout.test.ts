// Run: npm run test:layout   (Node 22.6+, no dependencies)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  yToMin, minToY, spanFromDrag, movedSpan, layoutDay, textOn, colorOrDefault, BLOCK_COLORS, clockLabel, rangeLabel,
  durationLabel, shortRange, shortTime, normalizeColorNames, meaningOf, weekDates, monthGrid, addDays, addMonths, heatLevel, zoomTarget, startOfDayMs, endOfDayMs, MIN_PX,
} from './layout.ts';

test('time and position convert both ways and snap to 15 minutes', () => {
  assert.equal(yToMin(minToY(600)), 600);
  assert.equal(yToMin(minToY(607)), 600);       // 7 min snaps down
  assert.equal(yToMin(minToY(608)), 615);       // 8 min snaps up
  assert.equal(yToMin(-50), 0);
  assert.equal(yToMin(99999), 1440);
});

test('drawing a block: either direction, at least 15 minutes, kept inside the day', () => {
  assert.deepEqual(spanFromDrag(minToY(600), minToY(675)), { startMin: 600, endMin: 675 });
  assert.deepEqual(spanFromDrag(minToY(675), minToY(600)), { startMin: 600, endMin: 675 });   // dragged upward
  assert.deepEqual(spanFromDrag(minToY(600), minToY(600)), { startMin: 600, endMin: 615 });   // just a press
  assert.deepEqual(spanFromDrag(minToY(1435), minToY(1440)), { startMin: 1425, endMin: 1440 }); // at the end of the day
});

test('moving a block keeps its length and stays inside the day', () => {
  assert.deepEqual(movedSpan({ startMin: 600, endMin: 660 }, 60 * MIN_PX), { startMin: 660, endMin: 720 });
  assert.deepEqual(movedSpan({ startMin: 600, endMin: 660 }, -99999), { startMin: 0, endMin: 60 });
  assert.deepEqual(movedSpan({ startMin: 600, endMin: 660 }, 99999), { startMin: 1380, endMin: 1440 });
  assert.deepEqual(movedSpan({ startMin: 600, endMin: 660 }, 3 * MIN_PX), { startMin: 600, endMin: 660 }); // 3 min is under half a step
});

test('overlapping blocks sit side by side, separate ones keep the full width', () => {
  const p = layoutDay([
    { id: 'a', startMin: 480, endMin: 600 },
    { id: 'b', startMin: 540, endMin: 660 },
    { id: 'c', startMin: 600, endMin: 700 },   // starts when a ends: reuses a's column
    { id: 'd', startMin: 900, endMin: 960 },   // alone
  ]);
  const by = Object.fromEntries(p.map(x => [x.id, x]));
  assert.deepEqual([by.a.col, by.b.col, by.c.col], [0, 1, 0]);
  assert.equal(by.a.cols, 2); assert.equal(by.b.cols, 2); assert.equal(by.c.cols, 2);
  assert.deepEqual([by.d.col, by.d.cols], [0, 1]);
});

test('three at once get three columns', () => {
  const p = layoutDay([{ id: 'a', startMin: 0, endMin: 100 }, { id: 'b', startMin: 10, endMin: 90 }, { id: 'c', startMin: 20, endMin: 80 }]);
  assert.deepEqual(p.map(x => x.cols), [3, 3, 3]);
  assert.deepEqual(p.map(x => x.col).sort(), [0, 1, 2]);
});

test('text colour: white on black and greys, black on white and orange', () => {
  for (const c of BLOCK_COLORS) {
    const dark = c.id === 'black' || c.id === 'charcoal' || c.id === 'graphite' || c.id === 'grey';
    assert.equal(textOn(c.bg), dark ? '#FFFFFF' : '#000000', c.id);
  }
  assert.equal(colorOrDefault('#123456'), '#292929');   // not one of the six: back to the default
  assert.equal(colorOrDefault('#FF6A00'), '#FF6A00');
});

test('labels', () => {
  assert.equal(clockLabel(0), '12:00 AM');
  assert.equal(clockLabel(725), '12:05 PM');
  assert.equal(clockLabel(13 * 60 + 30), '1:30 PM');
  assert.equal(rangeLabel(23 * 60, 1440), '11:00 PM – 12:00 AM');
  assert.equal(durationLabel(75), '1h 15m');
  assert.equal(durationLabel(120), '2h');
  assert.equal(durationLabel(45), '45m');
});

test('week starts on Monday', () => {
  assert.deepEqual(weekDates('2026-11-28'), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(weekDates('2026-11-23')[0], '2026-11-23');   // a Monday
  assert.equal(weekDates('2026-11-29')[0], '2026-11-23');   // a Sunday belongs to the week before
});

test('month grid: 6 rows of 7, Monday first, neighbouring months filled in', () => {
  const g = monthGrid('2026-11-28');
  assert.equal(g.dates.length, 6);
  assert.ok(g.dates.every(r => r.length === 7));
  assert.equal(g.dates[0][6], '2026-11-01');          // 1 Nov 2026 is a Sunday
  assert.equal(g.dates[0][0], '2026-10-26');
  assert.equal(g.month, 10);
  assert.equal(g.dates[5][0], '2026-11-30');
});

test('day maths across a month end and a daylight change are on whole local days', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addMonths('2026-11-28', 1), '2026-12-01');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-01');
  assert.ok(endOfDayMs('2026-11-28') - startOfDayMs('2026-11-28') >= 23 * 3600_000);
});

test('heat levels', () => {
  assert.deepEqual([0, 1, 2, 4, 8].map(heatLevel), [0, 1, 2, 3, 4]);
});

test('zoom: fingers apart goes towards Day, together towards Week then Month, never past the ends', () => {
  assert.equal(zoomTarget(0, 0.7), 1);
  assert.equal(zoomTarget(1, 0.7), 2);
  assert.equal(zoomTarget(2, 0.7), 2);
  assert.equal(zoomTarget(2, 1.4), 1);
  assert.equal(zoomTarget(1, 1.4), 0);
  assert.equal(zoomTarget(0, 1.4), 0);
  assert.equal(zoomTarget(1, 1.0), 1);
  assert.equal(zoomTarget(1, 0.9), 1);    // a small pinch does nothing
});

test('short time labels for small spaces', () => {
  assert.equal(shortRange(540, 660), '9–11 AM');
  assert.equal(shortRange(1170, 1260), '7:30–9 PM');
  assert.equal(shortRange(660, 780), '11 AM–1 PM');
  assert.equal(shortRange(1320, 1440), '10 PM–12 AM');
  assert.equal(shortRange(0, 60), '12–1 AM');
  assert.equal(shortTime(1275), '9:15 PM');
  assert.equal(shortTime(720), '12 PM');
});

test('colour meanings: only known colours, trimmed and short', () => {
  const n = normalizeColorNames({ orange: '  Fitness ', grey: 'Study', pink: 'x', white: '   ', black: 5, charcoal: 'A very long meaning that keeps going on' });
  assert.deepEqual(n, { orange: 'Fitness', grey: 'Study', charcoal: 'A very long meaning that' });
  assert.equal(meaningOf(n, '#FF6A00'), 'Fitness');
  assert.equal(meaningOf(n, '#000000'), '');
  assert.deepEqual(normalizeColorNames(null), {});
});
