// Run: npm run test:leaderboard   (Node 22.6+, no dependencies)
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitLockedIn, minsForPeriod } from './leaderboard.ts';
import type { LeaderboardEntry } from './leaderboard.ts';

const e = (id: string, name: string, mins: number, lockedIn = false, isCurrentUser = false): LeaderboardEntry => ({
  id, name, streak: 1, consistency: 0, tasksCompleted: 0, avatar: 'star',
  focusTodayMins: mins, focusWeekMins: mins, focusAllTimeMins: mins, lockedIn, isCurrentUser,
});

// already in ranking order, as the screen passes them
const entries = [e('a', 'Asha', 300), e('b', 'zed', 200, true), e('c', 'Chen', 100), e('d', 'Bela', 90, true), e('me', 'Me', 10, true, true)];

test('Hall of Fame: ranked players keep their order, Lock In people are listed apart', () => {
  const { ranked, lockedIn } = splitLockedIn(entries, 'overall');
  assert.deepEqual(ranked.map(x => x.id), ['a', 'c']);
  assert.deepEqual(lockedIn.map(x => x.name), ['Bela', 'Me', 'zed']);
});

test('Today and This Week: people in a Lock In are not listed at all', () => {
  for (const period of ['today', 'week'] as const) {
    const { ranked, lockedIn } = splitLockedIn(entries, period);
    assert.deepEqual(ranked.map(x => x.id), ['a', 'c']);
    assert.equal(lockedIn.length, 0);
  }
});

test('nobody in a Lock In: everyone is ranked, in the same order', () => {
  const plain = [e('a', 'A', 3), e('b', 'B', 2), e('c', 'C', 1)];
  const { ranked, lockedIn } = splitLockedIn(plain, 'overall');
  assert.deepEqual(ranked.map(x => x.id), ['a', 'b', 'c']);
  assert.equal(lockedIn.length, 0);
});

test('only Lock In people: the ranked list is empty, they are all in the group', () => {
  const only = [e('x', 'X', 5, true), e('y', 'Y', 1, true)];
  const { ranked, lockedIn } = splitLockedIn(only, 'overall');
  assert.equal(ranked.length, 0);
  assert.deepEqual(lockedIn.map(x => x.id), ['x', 'y']);
});

test('names that differ only in case sort together, ties fall back to the id (stable)', () => {
  const tie = [e('2', 'sam', 1, true), e('1', 'Sam', 1, true)];
  assert.deepEqual(splitLockedIn(tie, 'overall').lockedIn.map(x => x.id), ['1', '2']);
});

test('does not change the list it is given', () => {
  const copy = entries.map(x => ({ ...x }));
  splitLockedIn(entries, 'overall');
  assert.deepEqual(entries, copy);
});

test('minsForPeriod is unchanged', () => {
  assert.equal(minsForPeriod(e('a', 'A', 7), 'overall'), 7);
});
