// Run with: node --experimental-strip-types --test src/schedule/focusImport.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeScheduleFocus, isScheduleEntry } from './focusImport.ts';

const start = new Date(2026, 10, 26, 9, 0).getTime();

test('a block becomes one focus session, dated by when it started', () => {
  const r = mergeScheduleFocus([], { [`w@${start}`]: 90 * 60_000 + 30_000 });
  assert.equal(r.changed, true);
  assert.equal(r.log.length, 1);
  assert.equal(r.log[0].mins, 90.5);
  assert.equal(r.log[0].date, new Date(start).toDateString());
  assert.equal(r.log[0].timestamp, new Date(start).toISOString());
  assert.equal(r.log[0].sessionId, `sched-w@${start}`);
  assert.equal(isScheduleEntry(r.log[0]), true);
});

test('importing again never doubles it, and only ever goes up', () => {
  const a = mergeScheduleFocus([], { [`w@${start}`]: 60 * 60_000 });
  const same = mergeScheduleFocus(a.log, { [`w@${start}`]: 60 * 60_000 });
  assert.equal(same.changed, false);
  assert.equal(same.log, a.log);
  const less = mergeScheduleFocus(a.log, { [`w@${start}`]: 30 * 60_000 });
  assert.equal(less.changed, false);
  assert.equal(less.log[0].mins, 60);
  const more = mergeScheduleFocus(a.log, { [`w@${start}`]: 75 * 60_000 });
  assert.equal(more.changed, true);
  assert.equal(more.log.length, 1);
  assert.equal(more.log[0].mins, 75);
});

test('other sessions are left alone; two blocks are two sessions', () => {
  const own = { date: new Date(start).toDateString(), mins: 25, timestamp: new Date(start).toISOString(), sessionId: 'abc' };
  const r = mergeScheduleFocus([own], { [`a@${start}`]: 600_000, [`b@${start + 7_200_000}`]: 1_200_000 });
  assert.equal(r.log.length, 3);
  assert.equal(r.log[0], own);
  assert.deepEqual(r.log.slice(1).map(e => e.mins), [10, 20]);
});

test('damaged keys and numbers are skipped, and a block cannot count more than a day', () => {
  const r = mergeScheduleFocus([], { junk: 5, '@': 5, 'x@abc': 5, [`w@${start}`]: 0, [`v@${start}`]: -5, [`u@${start}`]: NaN, [`t@${start}`]: 100 * 3_600_000 });
  assert.equal(r.log.length, 1);
  assert.equal(r.log[0].mins, 24 * 60);
});
