// Run with: node scripts/test-schedule.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMinutes, formatClock, progressText, sessionOverText, lockInOverText, blockAlertText, planBlockAlerts,
  planEveningCheckIns, atLocalHour,
} from './alertPlan.ts';
import type { ScheduleBlock } from './engine.ts';

test('formatMinutes', () => {
  assert.deepEqual([0, 1, 40, 59, 60, 80, 120, 125, -5, NaN].map(formatMinutes),
    ['0 min', '1 min', '40 min', '59 min', '1h', '1h 20m', '2h', '2h 5m', '0 min', '0 min']);
});

test('formatClock is a 12-hour local time', () => {
  const at = (h: number, m: number) => new Date(2026, 10, 26, h, m).getTime();
  assert.deepEqual([at(0, 5), at(9, 0), at(12, 0), at(13, 30), at(23, 59)].map(formatClock),
    ['12:05 AM', '9:00 AM', '12:00 PM', '1:30 PM', '11:59 PM']);
});

test('progress text: not started, partway, goal reached, no goal', () => {
  assert.deepEqual(progressText({ doneMin: 0, goalMin: 120 }), { title: "Today's goal: 2h", body: "You haven't started yet. One focus session gets you going." });
  assert.deepEqual(progressText({ doneMin: 80, goalMin: 120 }), { title: '1h 20m of 2h today', body: '40 min to go. One more session?' });
  assert.deepEqual(progressText({ doneMin: 125, goalMin: 120 }), { title: 'Daily goal reached', body: '2h 5m of focus today. Nice work.' });
  assert.equal(progressText({ doneMin: 30, goalMin: 0 }), null);
});

test('session over text, with and without progress', () => {
  assert.deepEqual(sessionOverText(25), { title: 'Focus session over', body: '25 minutes of focus done. Start another or take a break.' });
  assert.equal(sessionOverText(1).body.startsWith('1 minute of focus done.'), true);
  assert.equal(sessionOverText(25, { doneMin: 80, goalMin: 120 }).body, '25 minutes of focus done. Today: 1h 20m of 2h, 40 min to go.');
  assert.equal(sessionOverText(25, { doneMin: 130, goalMin: 120 }).body, '25 minutes of focus done. Daily goal reached: 2h 10m today.');
  assert.equal(sessionOverText(25, { doneMin: 10, goalMin: 0 }).body, '25 minutes of focus done. Start another or take a break.');
});

test('Lock In over asks them to start a session or another Lock In', () => {
  const t = lockInOverText();
  assert.match(t.body, /focus session/);
  assert.match(t.body, /another 7 Day Lock In/);
});

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();   // November 2026
const study: ScheduleBlock = { id: 'study', title: 'Study', days: [4], startMin: 540, endMin: 660, apps: ['x'], enabled: true, skipDates: [] };

test('block reminders: 10 minutes before the start, 5 before the end, and the end', () => {
  // 2026-11-26 is a Thursday
  const plan = planBlockAlerts([study], [], at(26, 0), at(26, 23));
  assert.deepEqual(plan.map(p => [p.atMs, p.kind]), [[at(26, 8, 50), 'pre-start'], [at(26, 10, 55), 'pre-end'], [at(26, 11, 0), 'end']]);
  assert.equal(plan[0].title, 'Study in 10 min');
  assert.equal(plan[0].body, 'Starts at 9:00 AM. Your apps get blocked then.');
  assert.equal(plan[1].title, '5 min left');
  assert.equal(plan[1].body, 'Study ends at 11:00 AM. Finish strong.');
  assert.equal(plan[2].title, 'Study is over');
  assert.ok(plan.every(p => p.target === 'schedule' && p.id.startsWith('tint-sched-study-')));
  assert.equal(new Set(plan.map(p => p.id)).size, 3, 'ids are unique');
});

test('block reminders: options, days off, skipped days, untitled blocks', () => {
  assert.equal(planBlockAlerts([study], [], at(26, 0), at(26, 23), { kinds: ['pre-start'] }).length, 1);
  assert.equal(planBlockAlerts([study], [], at(26, 0), at(26, 23), { kinds: ['start', 'pre-start'] }).length, 2);
  assert.equal(planBlockAlerts([study], [], at(26, 0), at(26, 23), { max: 2 }).length, 2);
  assert.equal(planBlockAlerts([study], [{ id: 'h', title: '', startDate: '2026-11-26', endDate: '2026-11-26' }], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planBlockAlerts([{ ...study, skipDates: ['2026-11-26'] }], [], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planBlockAlerts([{ ...study, enabled: false }], [], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planBlockAlerts([{ ...study, title: '  ' }], [], at(26, 0), at(26, 23))[0].title, 'Study in 10 min');
  assert.equal(blockAlertText('start', 'Math', at(26, 9), at(26, 11), 10).body, 'Apps are blocked until 11:00 AM.');
});

test('block reminders over several days are repeated daily, in order', () => {
  const daily: ScheduleBlock = { ...study, days: [0, 1, 2, 3, 4, 5, 6] };
  const plan = planBlockAlerts([daily], [], at(26, 0), at(29, 0));
  assert.equal(plan.length, 9);
  assert.deepEqual(plan.map(p => p.atMs), [...plan.map(p => p.atMs)].sort((a, b) => a - b));
});

test('evening progress check-ins', () => {
  // 3 pm: today 8 pm uses real numbers, tomorrow's assumes nothing done
  const a = planEveningCheckIns(at(26, 15), 80, 120);
  assert.deepEqual(a.map(x => x.atMs), [at(26, 20), at(27, 20)]);
  assert.equal(a[0].title, '1h 20m of 2h today');
  assert.equal(a[1].title, "Today's goal: 2h");
  assert.notEqual(a[0].id, a[1].id);
  // goal already reached: no check-in tonight, tomorrow's stays
  assert.deepEqual(planEveningCheckIns(at(26, 15), 120, 120).map(x => x.atMs), [at(27, 20)]);
  // after 8 pm: only tomorrow's
  assert.deepEqual(planEveningCheckIns(at(26, 21), 0, 120).map(x => x.atMs), [at(27, 20)]);
  // no goal: nothing
  assert.deepEqual(planEveningCheckIns(at(26, 15), 0, 0), []);
  assert.equal(atLocalHour(at(26, 15), 20, 1), at(27, 20));
});

// ── schedule heads-ups: Work 10 min before, Break 5 min before ──
import { planScheduleAlerts, scheduleAlertText } from './alertPlan.ts';

const thu = (id: string, s: number, e: number, kind?: 'work' | 'break'): ScheduleBlock & { kind?: 'work' | 'break' } =>
  ({ id, title: kind === 'break' ? 'Break' : 'Physics', days: [4], startMin: s, endMin: e, apps: [], enabled: true, skipDates: [], ...(kind ? { kind } : {}) });

test('schedule alerts: 10 minutes before a Work block, 5 minutes before a Break, nothing at the ends', () => {
  const plan = planScheduleAlerts([thu('w', 540, 720), thu('b', 720, 780, 'break'), thu('w2', 780, 900, 'work')], [], at(26, 0), at(26, 23));
  assert.deepEqual(plan.map(p => [p.atMs, p.id.split('-').pop()]), [
    [at(26, 8, 50), 'work'], [at(26, 11, 55), 'break'], [at(26, 12, 50), 'work'],
  ]);
  assert.equal(plan[0].title, 'Physics starts in 10 minutes');
  assert.equal(plan[0].body, 'At 9:00 AM your chosen apps get blocked until it ends.');
  assert.equal(plan[1].title, 'Your break is approaching in 5 minutes');
  assert.equal(plan[1].body, 'It starts at 12:00 PM. Your apps are unblocked then.');
  assert.ok(plan.every(p => p.kind === 'pre-start' && p.target === 'schedule' && p.id.startsWith('tint-sched-')));
  assert.equal(new Set(plan.map(p => p.id)).size, 3);
});

test('schedule alerts: a block with no kind is Work; days off and skipped days send nothing; max cuts the list', () => {
  assert.equal(planScheduleAlerts([thu('w', 540, 720)], [], at(26, 0), at(26, 23))[0].title, 'Physics starts in 10 minutes');
  assert.equal(planScheduleAlerts([{ ...thu('w', 540, 720), skipDates: ['2026-11-26'] }], [], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planScheduleAlerts([thu('w', 540, 720)], [{ id: 'h', title: 'Off', startDate: '2026-11-26', endDate: '2026-11-26' }], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planScheduleAlerts([thu('w', 540, 720), thu('w2', 780, 900)], [], at(26, 0), at(26, 23), { max: 1 }).length, 1);
});

test('schedule alert text: a named break says its name, an untitled Work block is "Study"', () => {
  assert.equal(scheduleAlertText('break', 'Lunch', at(26, 13), 5).body, 'Lunch starts at 1:00 PM. Your apps are unblocked then.');
  assert.equal(scheduleAlertText('work', '', at(26, 13), 10).title, 'Study starts in 10 minutes');
});
