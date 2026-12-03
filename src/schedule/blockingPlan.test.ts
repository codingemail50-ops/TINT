// Run with: node --experimental-strip-types --test src/schedule/blockingPlan.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBlockingPlan, planToJson } from './blockingPlan.ts';
import type { ScheduleBlock } from './engine.ts';

const base: ScheduleBlock = { id: 'a', title: 'Physics', days: [1, 2], startMin: 540, endMin: 600, apps: [], enabled: true, skipDates: ['2026-11-11'] };

test('no enabled block means no plan (the phone stops running it)', () => {
  assert.equal(buildBlockingPlan([], [], ['com.x']), null);
  assert.equal(buildBlockingPlan([{ ...base, enabled: false }], [], ['com.x']), null);
  assert.equal(planToJson(null), '');
});

test('work is the default kind, break stays break', () => {
  const plan = buildBlockingPlan([base, { ...base, id: 'b', kind: 'break' }, { ...base, id: 'c', kind: 'work' }], [], [])!;
  assert.deepEqual(plan.blocks.map(b => [b.id, b.kind]), [['a', 'work'], ['b', 'break'], ['c', 'work']]);
});

test('apps are de-duplicated and sorted; no apps still gives a plan (notification only)', () => {
  const plan = buildBlockingPlan([base], [], ['com.whatsapp', 'com.instagram.android', 'com.whatsapp', ''])!;
  assert.deepEqual(plan.apps, ['com.instagram.android', 'com.whatsapp']);
  assert.deepEqual(buildBlockingPlan([base], [], [])!.apps, []);
});

test('one-off date, repeat days, skipped days and days off are carried over; disabled blocks are left out', () => {
  const oneOff: ScheduleBlock = { ...base, id: 'o', days: [], date: '2026-11-26' };
  const plan = buildBlockingPlan([base, oneOff, { ...base, id: 'x', enabled: false }],
    [{ id: 'h', title: 'Diwali', startDate: '2026-11-08', endDate: '2026-11-10' }], ['p'])!;
  assert.equal(plan.blocks.length, 2);
  assert.deepEqual(plan.blocks[0].days, [1, 2]);
  assert.deepEqual(plan.blocks[0].skipDates, ['2026-11-11']);
  assert.equal(plan.blocks[0].date, undefined);
  assert.equal(plan.blocks[1].date, '2026-11-26');
  assert.deepEqual(plan.holidays, [{ id: 'h', title: 'Diwali', startDate: '2026-11-08', endDate: '2026-11-10' }]);
  const round = JSON.parse(planToJson(plan));
  assert.deepEqual(round, JSON.parse(JSON.stringify(plan)));
});

test('sleep: one night block per night, only when "block apps while I sleep" is on', () => {
  const now = new Date(2026, 10, 26, 12, 0).getTime();            // Thu 26 Nov
  const sleep = { bed: -60, wake: 420, nights: {} };                // 11 PM - 7 AM
  const plan = buildBlockingPlan([base], [], ['p'], sleep, now)!;
  const nights = plan.blocks.filter(b => b.kind === 'sleep');
  assert.equal(nights.length, 15);                                  // today + 14 mornings
  assert.deepEqual(nights[0], { id: 'sleep-2026-11-26', title: 'Sleep', days: [], date: '2026-11-25', startMin: 1380, endMin: 420, kind: 'sleep', enabled: true, skipDates: [] });
  assert.equal(buildBlockingPlan([base], [], ['p'], { ...sleep, blockApps: false }, now)!.blocks.some(b => b.kind === 'sleep'), false);
  assert.equal(buildBlockingPlan([base], [], ['p'], null, now)!.blocks.some(b => b.kind === 'sleep'), false);
  // sleep alone is still a plan (so the phone runs it)
  assert.ok(buildBlockingPlan([], [], ['p'], sleep, now));
});

test('sleep: a night that starts after midnight, and a changed night', () => {
  const now = new Date(2026, 10, 26, 12, 0).getTime();
  const sleep = { bed: -60, wake: 420, nights: { '2026-11-27': { bed: 30, wake: 480 } } };
  const nights = buildBlockingPlan([], [], [], sleep, now)!.blocks.filter(b => b.kind === 'sleep');
  const n27 = nights.find(b => b.id === 'sleep-2026-11-27')!;
  assert.deepEqual([n27.date, n27.startMin, n27.endMin], ['2026-11-27', 30, 480]);
});

test('each block carries its colour so the phone card matches it; a bad colour is left out', () => {
  const plan = buildBlockingPlan([{ ...base, color: '#FF6A00' } as ScheduleBlock, { ...base, id: 'b', color: 'red' } as ScheduleBlock], [], [])!;
  assert.equal(plan.blocks[0].color, '#FF6A00');
  assert.equal(plan.blocks[1].color, undefined);
});
