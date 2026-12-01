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
