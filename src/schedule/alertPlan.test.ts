// Run with: node scripts/test-schedule.mjs   (once per time zone)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClock, sessionOverText, lockInOverText, planScheduleAlerts, planDailyNudges, planEveningCheckIns, atLocalHour,
} from './alertPlan.ts';
import * as C from './alertCopy.ts';
import type { ScheduleBlock } from './engine.ts';

test('formatClock is a 12-hour local time', () => {
  const t = (h: number, m: number) => new Date(2026, 10, 26, h, m).getTime();
  assert.deepEqual([t(0, 5), t(9, 0), t(12, 0), t(13, 30), t(23, 59)].map(formatClock),
    ['12:05 AM', '9:00 AM', '12:00 PM', '1:30 PM', '11:59 PM']);
});

test('session over: "Focus session over" and one of the owner\'s lines, with the facts', () => {
  const t = sessionOverText(25, { doneMin: 80, goalMin: 120 }, 'seed');
  assert.equal(t.title, 'Focus session over');
  assert.ok(t.body.endsWith('25 minutes of focus. Today: 1h 20m of 2h.'));
  assert.ok(C.SESSION_OVER_LINES.some(l => t.body.startsWith(l)));
  assert.equal(sessionOverText(1, null, 'seed').body.endsWith('1 minute of focus.'), true);
});

test('Lock In over', () => {
  const t = lockInOverText('seed');
  assert.equal(t.title, '7 Day Lock In complete');
  assert.ok((C.LOCK_IN_DONE_LINES as readonly string[]).includes(t.body));
});

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();   // November 2026; the 26th is a Thursday
const thu = (id: string, s: number, e: number, kind?: 'work' | 'break', days = [4]): ScheduleBlock & { kind?: 'work' | 'break' } =>
  ({ id, title: kind === 'break' ? 'Break' : 'Physics', days, startMin: s, endMin: e, apps: [], enabled: true, skipDates: [], ...(kind ? { kind } : {}) });

test('schedule heads-ups: 5 minutes before a Work block and before a Break, nothing at the ends', () => {
  const plan = planScheduleAlerts([thu('w', 540, 720), thu('b', 720, 780, 'break'), thu('w2', 780, 900, 'work')], [], at(26, 0), at(26, 23));
  assert.deepEqual(plan.map(p => [p.atMs, p.id.split('-').pop()]), [
    [at(26, 8, 55), 'work'], [at(26, 11, 55), 'break'], [at(26, 12, 55), 'work'],
  ]);
  assert.equal(plan[0].title, 'Physics starts at 9:00 AM');
  assert.ok((C.WORK_SOON_LINES as readonly string[]).includes(plan[0].body));
  assert.equal(plan[1].title, 'Break at 12:00 PM');
  assert.ok((C.BREAK_SOON_LINES as readonly string[]).includes(plan[1].body));
  assert.ok(plan.every(p => p.kind === 'pre-start' && p.target === 'schedule' && p.id.startsWith('tint-sched-')));
  assert.equal(new Set(plan.map(p => p.id)).size, 3);
  // the same alert always gets the same line, however often it is planned again
  const again = planScheduleAlerts([thu('w', 540, 720), thu('b', 720, 780, 'break'), thu('w2', 780, 900, 'work')], [], at(26, 0), at(26, 23));
  assert.deepEqual(again.map(p => p.body), plan.map(p => p.body));
});

test('schedule heads-ups: no kind is Work; days off, skipped, disabled send nothing; max cuts the list; untitled is "Work"', () => {
  assert.equal(planScheduleAlerts([thu('w', 540, 720)], [], at(26, 0), at(26, 23))[0].title, 'Physics starts at 9:00 AM');
  assert.equal(planScheduleAlerts([{ ...thu('w', 540, 720), title: '  ' }], [], at(26, 0), at(26, 23))[0].title, 'Work starts at 9:00 AM');
  assert.equal(planScheduleAlerts([{ ...thu('w', 540, 720), skipDates: ['2026-11-26'] }], [], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planScheduleAlerts([{ ...thu('w', 540, 720), enabled: false }], [], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planScheduleAlerts([thu('w', 540, 720)], [{ id: 'h', title: 'Off', startDate: '2026-11-26', endDate: '2026-11-26' }], at(26, 0), at(26, 23)).length, 0);
  assert.equal(planScheduleAlerts([thu('w', 540, 720), thu('w2', 780, 900)], [], at(26, 0), at(26, 23), { max: 1 }).length, 1);
});

test('schedule heads-ups over several days repeat daily, in order', () => {
  const daily = thu('w', 540, 720, undefined, [0, 1, 2, 3, 4, 5, 6]);
  const plan = planScheduleAlerts([daily], [], at(26, 0), at(29, 0));
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map(p => p.atMs), [...plan.map(p => p.atMs)].sort((a, b) => a - b));
});

test('morning: at wake-up time, only on days with a Work block', () => {
  // Thursday only: a plan on the 26th; the 27th has none
  const nudges = planDailyNudges([thu('w', 540, 720)], [], null, at(26, 0), at(28, 0));
  const mornings = nudges.filter(n => n.kind === 'morning');
  assert.deepEqual(mornings.map(n => n.atMs), [at(26, 7)]);                          // default wake-up 7 AM
  assert.equal(mornings[0].title, 'Good morning · 1 block today');
  assert.ok(mornings[0].body.endsWith('First: Physics at 9:00 AM.'));
  assert.equal(mornings[0].target, 'today');
});

test('morning follows the sleep plan; a Break alone does not make a plan', () => {
  const sleep = { bed: -60, wake: 390, nights: {} };                                   // wakes 6:30
  assert.deepEqual(planDailyNudges([thu('w', 540, 720)], [], sleep, at(26, 0), at(27, 0)).filter(n => n.kind === 'morning').map(n => n.atMs), [at(26, 6, 30)]);
  assert.equal(planDailyNudges([thu('b', 540, 720, 'break')], [], null, at(26, 0), at(27, 0)).filter(n => n.kind === 'morning').length, 0);
});

test('night: 45 minutes before bed, only when the next day has no Work block', () => {
  // Wednesday night (25th): Thursday has a block, so no nudge. Thursday night (26th): Friday has none, so a nudge at 10:15 PM.
  const nudges = planDailyNudges([thu('w', 540, 720)], [], null, at(25, 0), at(28, 0)).filter(n => n.kind === 'night');
  assert.deepEqual(nudges.map(n => n.atMs), [at(26, 22, 15), at(27, 22, 15)]);
  assert.equal(nudges[0].title, 'Nothing planned for tomorrow');
  assert.ok((C.NIGHT_LINES as readonly string[]).includes(nudges[0].body));
  assert.ok(nudges.every(n => n.id.startsWith('tint-sched-day-')));
  assert.equal(new Set(nudges.map(n => n.id)).size, nudges.length);
});

test('nothing in the past or beyond the window; no schedule still plans nights', () => {
  const none = planDailyNudges([], [], null, at(26, 12), at(27, 12));
  assert.ok(none.every(n => n.kind === 'night' && n.atMs > at(26, 12) && n.atMs <= at(27, 12)));
  assert.equal(none.length, 1);
});

test('evening progress check-ins', () => {
  const a = planEveningCheckIns(at(26, 15), 80, 120);
  assert.deepEqual(a.map(x => x.atMs), [at(26, 20), at(27, 20)]);
  assert.equal(a[0].title, 'Today’s progress');
  assert.ok(/1h 20m|40m|67%/.test(a[0].body), a[0].body);
  assert.equal(a[1].title, 'Today’s goal: 2h');
  assert.notEqual(a[0].id, a[1].id);
  assert.deepEqual(planEveningCheckIns(at(26, 15), 120, 120).map(x => x.atMs), [at(27, 20)]);
  assert.deepEqual(planEveningCheckIns(at(26, 21), 0, 120).map(x => x.atMs), [at(27, 20)]);
  assert.deepEqual(planEveningCheckIns(at(26, 15), 0, 0), []);
  assert.equal(atLocalHour(at(26, 15), 20, 1), at(27, 20));
});

test('a "starts soon" alert wears the colour of its block; no colour keeps the usual look', () => {
  const orange = { ...thu('w', 540, 720), color: '#FF6A00' };
  const greyBreak = { ...thu('b', 720, 780, 'break'), color: '#767676' };
  const plain = thu('w2', 780, 900, 'work');
  const plan = planScheduleAlerts([orange, greyBreak, plain], [], at(26, 0), at(26, 23));
  assert.deepEqual(plan.map(p => p.look), ['orange', 'stone', 'black']);
  assert.equal(C.lookOfBlockColor('#f5f5f5'), 'white');
  assert.equal(C.lookOfBlockColor('#123456'), undefined);
});
