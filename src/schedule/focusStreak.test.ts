// Run with: node --experimental-strip-types --test src/schedule/focusStreak.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { focusStreakDays } from './focusStreak.ts';

const today = new Date(2026, 11, 2, 15, 0);                       // Wed 2 Dec 2026
const day = (back: number, mins: number) => { const d = new Date(today); d.setDate(d.getDate() - back); return { date: d.toDateString(), mins }; };

test('consecutive days of 30 minutes or more', () => {
  assert.equal(focusStreakDays([], today), 0);
  assert.equal(focusStreakDays([day(0, 45), day(1, 30), day(2, 120)], today), 3);
});
test('today does not break the run before it is counted', () => {
  assert.equal(focusStreakDays([day(1, 60), day(2, 60)], today), 2);
  assert.equal(focusStreakDays([day(0, 10), day(1, 60), day(2, 60)], today), 2);
});
test('a missed day ends the run; short days do not count; entries of one day add up', () => {
  assert.equal(focusStreakDays([day(0, 60), day(1, 20), day(2, 60)], today), 1);
  assert.equal(focusStreakDays([day(1, 60), day(3, 60)], today), 1);
  assert.equal(focusStreakDays([day(0, 15), day(0, 20), day(1, 40)], today), 2);
});
test('damaged entries are ignored', () => {
  assert.equal(focusStreakDays([{ date: today.toDateString(), mins: NaN }, day(1, 50)], today), 1);
});
