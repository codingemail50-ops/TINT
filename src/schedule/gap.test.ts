// Run with: node scripts/test-schedule.mjs   (once per time zone)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockingGap, gapMessage } from './gap.ts';
import type { ScheduleBlock } from './engine.ts';

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
const thu = (id: string, s: number, e: number, kind?: 'work' | 'break'): ScheduleBlock & { kind?: 'work' | 'break' } =>
  ({ id, title: id === 'w' ? 'Physics' : 'Break', days: [4], startMin: s, endMin: e, apps: [], enabled: true, skipDates: [], ...(kind ? { kind } : {}) });

test('a Work block inside the gap is a gap worth telling about', () => {
  const g = blockingGap([thu('w', 540, 660)], [], at(26, 8, 30), at(26, 12), at(26, 12, 5));
  assert.deepEqual(g, { fromMs: at(26, 8, 30), toMs: at(26, 12), title: 'Physics' });
});

test('no Work block in the gap, only a Break, a day off, or nothing: no message', () => {
  assert.equal(blockingGap([thu('w', 540, 660)], [], at(26, 12), at(26, 15), at(26, 15, 5)), null);
  assert.equal(blockingGap([thu('b', 540, 660, 'break')], [], at(26, 8), at(26, 12), at(26, 12, 5)), null);
  assert.equal(blockingGap([thu('w', 540, 660)], [{ id: 'h', title: '', startDate: '2026-11-26', endDate: '2026-11-26' }], at(26, 8), at(26, 12), at(26, 12, 5)), null);
  assert.equal(blockingGap([], [], at(26, 8), at(26, 12), at(26, 12, 5)), null);
});

test('no gap recorded, a backwards gap, or one older than three days: no message', () => {
  const b = [thu('w', 540, 660)];
  assert.equal(blockingGap(b, [], 0, 0, at(26, 12)), null);
  assert.equal(blockingGap(b, [], at(26, 12), at(26, 8), at(26, 12)), null);
  assert.equal(blockingGap(b, [], at(26, 8), at(26, 12), at(26, 12) + 4 * 86_400_000), null);
});

test('the message says when, which block, and what to do', () => {
  const m = gapMessage({ fromMs: at(26, 8, 30), toMs: at(26, 12), title: 'Physics' });
  assert.equal(m.title, 'Blocking was off');
  assert.match(m.message, /8:30 AM/);
  assert.match(m.message, /during Physics/);
  assert.match(m.message, /Unrestricted/);
  assert.match(gapMessage({ fromMs: at(26, 8), toMs: at(26, 9), title: ' ' }).message, /your Work block/);
});
