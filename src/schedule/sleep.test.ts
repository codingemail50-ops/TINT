// node --experimental-strip-types --test src/schedule/sleep.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SLEEP, normalizeSleep, nightOf, sleepLength, isUnhealthy, sleepOnDate, makeRoom, shortestAfter,
  outsideSleep, setNight, nightLabel, hoursLabel, fixNight, type SleepPlan,
} from './sleep.ts';

const P: SleepPlan = { bed: -60, wake: 420, nights: {} };   // 11 PM - 7 AM, 8 hours

test('a damaged or missing plan means no sleep block', () => {
  assert.equal(normalizeSleep(null), null);
  assert.equal(normalizeSleep({ bed: 'x', wake: 420 }), null);
  const n = normalizeSleep({ bed: -61, wake: 421, nights: { '2026-12-01': { bed: 0, wake: 360 }, bad: { bed: 1, wake: 2 }, '2026-12-02': 5 } });
  assert.deepEqual(n, { bed: -60, wake: 420, nights: { '2026-12-01': { bed: 0, wake: 360 } } });
});

test('times stay in order and at least half an hour apart', () => {
  assert.deepEqual(fixNight({ bed: 405, wake: 300 }), { bed: 405, wake: 435 });
  assert.deepEqual(fixNight({ bed: -60, wake: 9999 }), { bed: -60, wake: 840 });
});

test('a day shows the end of last night and the start of tonight', () => {
  assert.deepEqual(sleepOnDate(P, '2026-12-01'), [
    { startMin: 0, endMin: 420, wakeDate: '2026-12-01' },
    { startMin: 1380, endMin: 1440, wakeDate: '2026-12-02' },
  ]);
  // bedtime after midnight: nothing in the evening
  assert.deepEqual(sleepOnDate({ bed: 60, wake: 480, nights: {} }, '2026-12-01'), [{ startMin: 60, endMin: 480, wakeDate: '2026-12-01' }]);
  // a single night changed
  const one = { ...P, nights: { '2026-12-02': { bed: 0, wake: 360 } } };
  assert.deepEqual(sleepOnDate(one, '2026-12-01').map(p => [p.startMin, p.endMin]), [[0, 420]]);
  assert.deepEqual(sleepOnDate(one, '2026-12-02').map(p => [p.startMin, p.endMin]), [[0, 360], [1380, 1440]]);
});

test('lengths, labels and the 6 hour line', () => {
  assert.equal(sleepLength(nightOf(P, '2026-12-01')), 480);
  assert.equal(nightLabel(P), '11 PM – 7 AM');
  assert.equal(hoursLabel(480), '8 h');
  assert.equal(hoursLabel(390), '6 h 30 m');
  assert.equal(isUnhealthy(360), false);    // 6 hours is fine
  assert.equal(isUnhealthy(345), true);     // under 6 is not
});

test('a block clear of sleep needs nothing', () => {
  assert.equal(makeRoom(P, '2026-12-01', 540, 660, false), null);
  assert.equal(makeRoom(P, '2026-12-01', 420, 1380, false), null);   // 7 AM to 11 PM exactly
});

test('a morning block makes you wake up earlier, that day only', () => {
  const f = makeRoom(P, '2026-12-01', 360, 450, false)!;      // 6 - 7:30 AM
  assert.ok(f.possible);
  assert.deepEqual(f.cuts, [{ wakeDate: '2026-12-01', before: 480, after: 420 }]);
  assert.deepEqual(nightOf(f.plan, '2026-12-01'), { bed: -60, wake: 360 });
  assert.deepEqual(nightOf(f.plan, '2026-12-02'), { bed: -60, wake: 420 });   // other nights untouched
  assert.equal(shortestAfter(f), 420);
});

test('an evening block makes bedtime later', () => {
  const f = makeRoom(P, '2026-12-01', 1320, 1410, false)!;     // 10 - 11:30 PM
  assert.deepEqual(f.cuts, [{ wakeDate: '2026-12-02', before: 480, after: 450 }]);
  assert.deepEqual(nightOf(f.plan, '2026-12-02'), { bed: -30, wake: 420 });
  const late = makeRoom(P, '2026-12-01', 1380, 1440, false)!;  // 11 PM - midnight
  assert.deepEqual(nightOf(late.plan, '2026-12-02'), { bed: 0, wake: 420 });
});

test('just after midnight moves bedtime; deep in the night moves waking up', () => {
  const a = makeRoom(P, '2026-12-01', 0, 90, false)!;           // 12 - 1:30 AM
  assert.deepEqual(nightOf(a.plan, '2026-12-01'), { bed: 90, wake: 420 });
  const b = makeRoom(P, '2026-12-01', 180, 240, false)!;        // 3 - 4 AM
  assert.deepEqual(nightOf(b.plan, '2026-12-01'), { bed: -60, wake: 180 });
  assert.equal(shortestAfter(b), 240);
  assert.ok(isUnhealthy(shortestAfter(b)));
});

test('a block that repeats every day changes the usual times', () => {
  const withOne = { ...P, nights: { '2026-12-05': { bed: 0, wake: 480 } } };
  const f = makeRoom(withOne, '2026-12-01', 360, 450, true)!;
  assert.deepEqual(f.plan, { bed: -60, wake: 360, nights: {} });
  const g = makeRoom(P, '2026-12-01', 1320, 1410, true)!;
  assert.deepEqual(g.plan, { bed: -30, wake: 420, nights: {} });
});

test('a block over the whole night is not possible', () => {
  const f = makeRoom(P, '2026-12-01', 0, 420, false)!;
  assert.equal(f.possible, false);
  assert.deepEqual(f.plan, P);
});

test('keeping sleep: the block keeps only its free part', () => {
  assert.deepEqual(outsideSleep(P, '2026-12-01', 360, 540), { startMin: 420, endMin: 540 });
  assert.deepEqual(outsideSleep(P, '2026-12-01', 1320, 1440), { startMin: 1320, endMin: 1380 });
  assert.equal(outsideSleep(P, '2026-12-01', 60, 300), null);
  assert.deepEqual(outsideSleep(P, '2026-12-01', 540, 600), { startMin: 540, endMin: 600 });
});

test('changing sleep: one night or every night', () => {
  const one = setNight(P, '2026-12-03', { bed: 0, wake: 390 }, false);
  assert.deepEqual(one.nights, { '2026-12-03': { bed: 0, wake: 390 } });
  assert.equal(one.bed, -60);
  const all = setNight(one, '2026-12-03', { bed: -90, wake: 405 }, true);
  assert.deepEqual(all, { bed: -90, wake: 405, nights: {} });
  assert.deepEqual(setNight(null, '2026-12-03', { bed: -60, wake: 420 }, true), DEFAULT_SLEEP);
});
