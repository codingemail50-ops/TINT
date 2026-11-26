// Run with: node scripts/test-schedule.mjs
// Checks the edit functions (move / skip / copy / days off) and the level-based suggested week.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeOccurrences, normalizeBlock, normalizeHolidays, type ScheduleBlock } from './engine.ts';
import {
  skipOccurrence, unskipOccurrence, moveOccurrence, copyBlockToDays, setBlockEnabled, removeBlock, addHoliday, removeHoliday,
} from './edits.ts';
import { suggestSchedule, shareForWeek, weeklyReview, LEVELS, type SetupAnswers } from './suggest.ts';

const mk = (over: Partial<ScheduleBlock>): ScheduleBlock => ({
  id: 'a', title: 'Study', days: [1, 2, 3, 4, 5], startMin: 540, endMin: 660, apps: ['x'], enabled: true, skipDates: [], ...over,
});
const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const idsAt = (blocks: ScheduleBlock[], ms: number, holidays = [] as ReturnType<typeof normalizeHolidays>) =>
  activeOccurrences(blocks, ms, holidays).map(o => o.blockId);

// 2026-11-30 is a Monday, 2026-12-01 a Tuesday.
test('skip one day: only that day stops', () => {
  const out = skipOccurrence([mk({})], 'a', '2026-11-30');
  assert.deepEqual(idsAt(out, at(2026, 11, 30, 9, 30)), []);
  assert.deepEqual(idsAt(out, at(2026, 12, 1, 9, 30)), ['a']);
  assert.deepEqual(unskipOccurrence(out, 'a', '2026-11-30')[0].skipDates, []);
});

test('skip on a one-off block removes it; unknown id changes nothing', () => {
  const oneOff = mk({ id: 'o', days: [], date: '2026-12-02' });
  assert.deepEqual(skipOccurrence([oneOff], 'o', '2026-12-02'), []);
  const same = [mk({})];
  assert.equal(skipOccurrence(same, 'nope', '2026-11-30'), same);
});

test('move just this one: original skipped that day, a one-off appears at the new time', () => {
  const out = moveOccurrence([mk({})], 'a', '2026-11-30', { date: '2026-12-01', startMin: 1080, endMin: 1200 }, 'this', () => 'new1');
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].skipDates, ['2026-11-30']);
  assert.deepEqual(idsAt(out, at(2026, 11, 30, 9, 30)), [], 'Monday 09:30 no longer runs');
  assert.deepEqual(idsAt(out, at(2026, 12, 1, 18, 30)), ['new1'], 'Tuesday 18:30 runs the moved one');
  assert.deepEqual(idsAt(out, at(2026, 12, 1, 9, 30)), ['a'], 'Tuesday 09:30 still runs the normal one');
  assert.equal(out[1].date, '2026-12-01');
  assert.deepEqual(out[1].apps, ['x']);
});

test('a moved one-off survives a day off', () => {
  const out = moveOccurrence([mk({})], 'a', '2026-11-30', { date: '2026-12-01', startMin: 1080, endMin: 1200 }, 'this', () => 'new1');
  const off = normalizeHolidays([{ id: 'h', title: 'Break', startDate: '2026-12-01', endDate: '2026-12-03' }]);
  assert.deepEqual(idsAt(out, at(2026, 12, 1, 18, 30), off), ['new1']);
  assert.deepEqual(idsAt(out, at(2026, 12, 1, 9, 30), off), []);
});

test('move every one: time changes, and a weekday swap replaces that weekday', () => {
  const sameDay = moveOccurrence([mk({})], 'a', '2026-11-30', { date: '2026-11-30', startMin: 600, endMin: 720 }, 'all');
  assert.deepEqual([sameDay[0].startMin, sameDay[0].endMin, sameDay[0].days], [600, 720, [1, 2, 3, 4, 5]]);
  // Monday occurrence dragged onto Sunday: Sunday replaces Monday
  const swapped = moveOccurrence([mk({})], 'a', '2026-11-30', { date: '2026-11-29', startMin: 540, endMin: 660 }, 'all');
  assert.deepEqual(swapped[0].days, [0, 2, 3, 4, 5]);
  // dragged onto a day it already runs on: no duplicate
  const merge = moveOccurrence([mk({})], 'a', '2026-11-30', { date: '2026-12-01', startMin: 540, endMin: 660 }, 'all');
  assert.deepEqual(merge[0].days, [2, 3, 4, 5]);
});

test('moving a one-off block just moves it', () => {
  const out = moveOccurrence([mk({ id: 'o', days: [], date: '2026-12-02' })], 'o', '2026-12-02', { date: '2026-12-05', startMin: 60, endMin: 120 }, 'this');
  assert.deepEqual([out[0].date, out[0].startMin, out[0].endMin], ['2026-12-05', 60, 120]);
});

test('copy to other days, enable/disable and remove', () => {
  const out = copyBlockToDays([mk({ days: [1] })], 'a', [3, 5, 5, 9, -1]);
  assert.deepEqual(out[0].days, [1, 3, 5]);
  assert.equal(copyBlockToDays([mk({ date: '2026-12-02', days: [] })], 'a', [1])[0].days.length, 0);
  assert.equal(setBlockEnabled(out, 'a', false)[0].enabled, false);
  assert.deepEqual(removeBlock(out, 'a'), []);
});

test('days off: added, merged when they overlap, removed', () => {
  let ids = 0;
  const nid = () => `h${++ids}`;
  let h = addHoliday([], { startDate: '2026-12-10', endDate: '2026-12-12', title: 'Diwali' }, nid);
  h = addHoliday(h, { startDate: '2026-12-20', endDate: '2026-12-22' }, nid);
  assert.equal(h.length, 2);
  h = addHoliday(h, { startDate: '2026-12-12', endDate: '2026-12-15' }, nid); // overlaps the first
  assert.equal(h.length, 2);
  assert.deepEqual([h[0].startDate, h[0].endDate, h[0].title], ['2026-12-10', '2026-12-15', 'Diwali']);
  h = addHoliday(h, { startDate: '2026-12-25', endDate: '2026-12-24' }, nid); // given backwards
  assert.deepEqual([h[2].startDate, h[2].endDate], ['2026-12-24', '2026-12-25']);
  assert.equal(removeHoliday(h, h[2].id).length, 2);
  assert.deepEqual(normalizeHolidays([{ id: 'x', startDate: '2026-12-05', endDate: '2026-12-01' }, { id: 'y', startDate: '2026-02-30', endDate: '2026-03-01' }]), []);
});

// ---------- suggested week ----------
const schoolDay: SetupAnswers = {
  level: 'beginner', dailyGoalMin: 120, wakeMin: 7 * 60, sleepMin: 23 * 60,
  busy: [{ days: [1, 2, 3, 4, 5], startMin: 8 * 60, endMin: 15 * 60 }], apps: ['instagram'],
};

const overlaps = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1];

function assertSane(a: SetupAnswers, week: number) {
  const out = suggestSchedule(a, week);
  const p = LEVELS[a.level];
  for (const b of out.blocks) {
    assert.ok(normalizeBlock(b), `block ${b.id} is valid`);
    assert.ok(b.endMin <= 1440 && b.endMin > b.startMin, 'inside one day');
    assert.ok(b.endMin - b.startMin <= p.maxBlockMin && b.endMin - b.startMin >= p.minBlockMin, 'block length within the level limits');
    for (const busy of a.busy) {
      for (const d of b.days) {
        if (busy.days.includes(d)) assert.ok(!overlaps([b.startMin, b.endMin], [busy.startMin, busy.endMin]), `${b.id} clashes with class on day ${d}`);
      }
    }
    assert.ok(b.startMin >= a.wakeMin, 'not before waking');
  }
  return out;
}

test('beginner on a school day: half the goal, short blocks, only in free time', () => {
  const out = assertSane(schoolDay, 0);
  assert.equal(out.share, 0.5);
  assert.equal(out.targetMin, 60);
  assert.deepEqual(out.shortfallMin, {});
  const week = out.blocks.flatMap(b => b.days.map(d => [d, b.endMin - b.startMin] as const));
  const perDay: Record<number, number> = {};
  for (const [d, len] of week) perDay[d] = (perDay[d] ?? 0) + len;
  assert.deepEqual(Object.keys(perDay).map(Number).sort(), [1, 2, 3, 4, 5], 'Mon-Fri only by default');
  for (const d of [1, 2, 3, 4, 5]) assert.equal(perDay[d], 60);
  assert.equal(out.blocks.length, 2, 'identical days are merged into 2 repeating blocks');
  assert.deepEqual(out.blocks[0].days, [1, 2, 3, 4, 5]);
  assert.deepEqual(out.blocks[0].apps, ['instagram']);
});

test('the ramp: beginner climbs to the full goal, advanced starts there', () => {
  assert.deepEqual([0, 1, 2, 4, 9].map(w => shareForWeek('beginner', w)), [0.5, 0.625, 0.75, 1, 1]);
  assert.deepEqual([0, 1, 2].map(w => shareForWeek('intermediate', w)), [0.75, 0.875, 1]);
  assert.equal(shareForWeek('advanced', 0), 1);
  assert.equal(suggestSchedule(schoolDay, 4).targetMin, 120);
  assert.ok(suggestSchedule(schoolDay, 4).blocks.length >= suggestSchedule(schoolDay, 0).blocks.length);
});

test('intermediate and advanced: longer blocks, more days, valid across many inputs', () => {
  const mid = assertSane({ ...schoolDay, level: 'intermediate', dailyGoalMin: 180 }, 0);
  assert.ok(mid.blocks.some(b => b.days.includes(6)), 'Saturday included by default for intermediate');
  assert.ok(!mid.blocks.some(b => b.days.includes(0)), 'Sunday is a rest day for intermediate');
  const adv = assertSane({ ...schoolDay, level: 'advanced', dailyGoalMin: 240 }, 0);
  assert.ok(adv.blocks.some(b => b.days.includes(0)), 'every day for advanced');
  for (const level of ['beginner', 'intermediate', 'advanced'] as const) {
    for (const goal of [0, 20, 60, 150, 300, 600]) {
      for (const week of [0, 1, 3, 8]) {
        for (const preferred of ['morning', 'afternoon', 'evening', 'night'] as const) {
          assertSane({ ...schoolDay, level, dailyGoalMin: goal, preferred }, week);
        }
      }
    }
  }
});

test('sleeping after midnight never produces a block past midnight; too little free time is reported', () => {
  const late = assertSane({ ...schoolDay, sleepMin: 60, level: 'advanced', dailyGoalMin: 120, busy: [] }, 0);
  assert.ok(late.blocks.every(b => b.endMin <= 1440));
  const packed = suggestSchedule({ ...schoolDay, level: 'advanced', dailyGoalMin: 600, busy: [{ days: [1], startMin: 480, endMin: 1320 }] }, 0);
  assert.ok((packed.shortfallMin[1] ?? 0) > 0, 'Monday cannot fit the goal and says so');
});

test('preferred time of day moves the blocks', () => {
  const none = { ...schoolDay, busy: [], dailyGoalMin: 60, level: 'intermediate' as const, studyDays: [1] };
  const morning = suggestSchedule({ ...none, preferred: 'morning' }, 0).blocks[0];
  const night = suggestSchedule({ ...none, preferred: 'night' }, 0).blocks[0];
  assert.ok(morning.startMin < night.startMin, 'morning before night');
});

test('output is deterministic and ignores bad study days', () => {
  const a = suggestSchedule({ ...schoolDay, studyDays: [1, 1, 9, -2, 3] }, 0);
  assert.deepEqual(a, suggestSchedule({ ...schoolDay, studyDays: [1, 1, 9, -2, 3] }, 0));
  assert.deepEqual([...new Set(a.blocks.flatMap(b => b.days))].sort(), [1, 3]);
  assert.deepEqual(suggestSchedule({ ...schoolDay, dailyGoalMin: 0 }, 0).blocks, []);
  assert.deepEqual(suggestSchedule({ ...schoolDay, dailyGoalMin: NaN }, 0).blocks, []);
});

test('weekly review: good week asks for more, bad week asks for less, middling holds', () => {
  assert.deepEqual(weeklyReview('beginner', 0.5, 0.9), { action: 'increase', nextShare: 0.625 });
  assert.deepEqual(weeklyReview('advanced', 0.9, 1), { action: 'increase', nextShare: 1 });
  assert.deepEqual(weeklyReview('beginner', 1, 1), { action: 'hold', nextShare: 1 });
  assert.deepEqual(weeklyReview('beginner', 0.5, 0.4), { action: 'reduce', nextShare: 0.3 });
  assert.deepEqual(weeklyReview('beginner', 0.3, 0.1), { action: 'hold', nextShare: 0.3 });
  assert.deepEqual(weeklyReview('intermediate', 0.75, 0.7), { action: 'hold', nextShare: 0.75 });
  assert.deepEqual(weeklyReview('intermediate', 0.75, NaN), { action: 'reduce', nextShare: 0.55 });
});
