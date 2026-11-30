// node --experimental-strip-types --test src/schedule/doc.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptySchedule, normalizeSchedule, mergeSchedules, stampChanges, sameSchedule, sameBlock, stampAll, isBlankSchedule,
  type ScheduleData, type UiBlock,
} from './doc.ts';

const blk = (id: string, over: Partial<UiBlock> = {}): UiBlock => ({
  id, title: id, days: [], date: '2026-12-01', startMin: 540, endMin: 600, apps: [], enabled: true, skipDates: [], color: '#292929', ...over,
});
const doc = (over: Partial<ScheduleData> = {}): ScheduleData => ({ ...emptySchedule(), ...over });
const ids = (d: ScheduleData) => d.blocks.map(b => b.id).sort();
const NOW = 1_800_000_000_000;

test('reading a saved copy drops anything damaged and keeps the new fields', () => {
  const d = normalizeSchedule({
    blocks: [{ ...blk('a'), u: 123.9, kind: 'break' }, { id: '' }, 'x', blk('a'), { ...blk('b'), color: 'pink' }],
    gone: { z: 50, '': 5, y: 'no', w: -3 },
    stamps: { sleep: 7, colors: 'x' },
    tutorialDone: true,
  });
  assert.deepEqual(ids(d), ['a', 'b']);
  assert.equal(d.blocks[0].u, 123);
  assert.equal(d.blocks[0].kind, 'break');
  assert.equal(d.blocks[1].color, '#292929');
  assert.deepEqual(d.gone, { z: 50 });
  assert.deepEqual(d.stamps, { holidays: 0, sleep: 7, colors: 0 });
  assert.equal(d.tutorialDone, true);
  assert.deepEqual(normalizeSchedule(null), emptySchedule());
  assert.deepEqual(normalizeSchedule('junk'), emptySchedule());
});

test('stamping: new and changed blocks get the time, untouched ones keep theirs, removed ones leave a note', () => {
  const prev = doc({ blocks: [blk('a', { u: 10 }), blk('b', { u: 20 }), blk('c', { u: 30 })] });
  const { blocks, gone } = stampChanges(prev, [blk('a', { u: 10 }), blk('b', { title: 'renamed', u: 20 }), blk('d')], NOW);
  const byId = Object.fromEntries(blocks.map(b => [b.id, b]));
  assert.equal(byId.a.u, 10);
  assert.equal(byId.b.u, NOW);
  assert.equal(byId.d.u, NOW);
  assert.deepEqual(gone, { c: NOW });
});

test('stamping: a block that comes back (Undo) drops its deletion note', () => {
  const prev = doc({ blocks: [], gone: { a: 500 } });
  const { blocks, gone } = stampChanges(prev, [blk('a', { u: 100 })], NOW);
  assert.equal(blocks[0].u, NOW);
  assert.deepEqual(gone, {});
});

test('stamping: key order or a different u does not count as a change', () => {
  const a = blk('a', { u: 5 });
  const reordered = Object.fromEntries(Object.entries(a).reverse()) as UiBlock;
  assert.equal(sameBlock(a, reordered), true);
  const { blocks } = stampChanges(doc({ blocks: [a] }), [reordered], NOW);
  assert.equal(blocks[0].u, 5);
});

test('merge: a new phone gets everything from the account', () => {
  const cloud = doc({ blocks: [blk('a', { u: 5 }), blk('b', { u: 6 })], sleep: { bed: -60, wake: 420, nights: {} }, sleepAsked: true, tutorialDone: true, stamps: { holidays: 0, sleep: 9, colors: 0 } });
  const m = mergeSchedules(emptySchedule(), cloud, NOW);
  assert.ok(sameSchedule(m, cloud));
});

test('merge: blocks added on two devices are both kept', () => {
  const m = mergeSchedules(doc({ blocks: [blk('a', { u: 5 })] }), doc({ blocks: [blk('b', { u: 6 })] }), NOW);
  assert.deepEqual(ids(m), ['a', 'b']);
});

test('merge: the same block edited on both: the newer edit wins; a tie keeps this device\'s', () => {
  const l = doc({ blocks: [blk('a', { title: 'phone', u: 10 })] });
  const r = doc({ blocks: [blk('a', { title: 'laptop', u: 20 })] });
  assert.equal(mergeSchedules(l, r, NOW).blocks[0].title, 'laptop');
  assert.equal(mergeSchedules(r, l, NOW).blocks[0].title, 'laptop');
  const t = doc({ blocks: [blk('a', { title: 'laptop', u: 10 })] });
  assert.equal(mergeSchedules(l, t, NOW).blocks[0].title, 'phone');
});

test('merge: a block deleted on one device stays deleted on the other', () => {
  const phone = doc({ blocks: [], gone: { a: NOW - 1000 } });
  const laptop = doc({ blocks: [blk('a', { u: NOW - 5000 })] });
  assert.deepEqual(ids(mergeSchedules(laptop, phone, NOW)), []);
  assert.deepEqual(ids(mergeSchedules(phone, laptop, NOW)), []);
  assert.equal(mergeSchedules(laptop, phone, NOW).gone.a, NOW - 1000);
});

test('merge: a block edited AFTER it was deleted elsewhere survives (Undo / edit wins)', () => {
  const phone = doc({ blocks: [], gone: { a: 100 } });
  const laptop = doc({ blocks: [blk('a', { u: 150 })] });
  const m = mergeSchedules(laptop, phone, NOW);
  assert.deepEqual(ids(m), ['a']);
  assert.deepEqual(m.gone, {});
});

test('merge: old deletion notes are forgotten after 60 days', () => {
  const m = mergeSchedules(doc({ gone: { old: NOW - 61 * 86_400_000, fresh: NOW - 86_400_000 } }), emptySchedule(), NOW);
  assert.deepEqual(Object.keys(m.gone), ['fresh']);
});

test('merge: settings follow the newer stamp, flags only go to true', () => {
  const l = doc({ sleep: { bed: -60, wake: 420, nights: {} }, colorNames: { orange: 'Fitness' }, sleepAsked: true, stamps: { holidays: 0, sleep: 10, colors: 50 } });
  const r = doc({ sleep: { bed: -30, wake: 390, nights: {} }, colorNames: { orange: 'Gym' }, tutorialDone: true, stamps: { holidays: 0, sleep: 20, colors: 40 } });
  const m = mergeSchedules(l, r, NOW);
  assert.equal(m.sleep?.wake, 390);               // remote sleep is newer
  assert.equal(m.colorNames.orange, 'Fitness');   // local colours are newer
  assert.equal(m.sleepAsked, true);
  assert.equal(m.tutorialDone, true);
  assert.deepEqual(m.stamps, { holidays: 0, sleep: 20, colors: 50 });
});

test('merge: turning sleep off on one device (newer) beats an older sleep plan on the other', () => {
  const off = doc({ sleep: null, sleepAsked: true, stamps: { holidays: 0, sleep: 30, colors: 0 } });
  const on = doc({ sleep: { bed: -60, wake: 420, nights: {} }, stamps: { holidays: 0, sleep: 10, colors: 0 } });
  const m = mergeSchedules(on, off, NOW);
  assert.equal(m.sleep, null);
});

test('merge: merging a copy with itself or an older copy of itself changes nothing', () => {
  const d = doc({ blocks: [blk('a', { u: 9 })], gone: { x: NOW - 1000 }, colorNames: { grey: 'Study' }, stamps: { holidays: 0, sleep: 0, colors: 5 } });
  assert.ok(sameSchedule(mergeSchedules(d, d, NOW), d));
  const older = doc({ blocks: [blk('a', { u: 3 })] });
  assert.ok(sameSchedule(mergeSchedules(d, older, NOW), d));
});

test('an old copy from before accounts: every block counts as newest, so it is not undone by an empty account', () => {
  const old = normalizeSchedule({ blocks: [blk('a'), blk('b')], sleep: { bed: -60, wake: 420, nights: {} }, colorNames: { orange: 'Fitness' } });
  const stamped = stampAll(old, NOW);
  assert.ok(stamped.blocks.every(b => b.u === NOW));
  assert.equal(stamped.stamps.sleep, NOW);
  assert.equal(stamped.stamps.colors, NOW);
  const m = mergeSchedules(stamped, emptySchedule(), NOW);
  assert.deepEqual(ids(m), ['a', 'b']);
  assert.equal(isBlankSchedule(emptySchedule()), true);
  assert.equal(isBlankSchedule(m), false);
});
