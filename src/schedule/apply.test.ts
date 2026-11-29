// Run: npm run test:apply   (Node 22.6+)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBlock, toggleDaily, applyEdit, deleteBlock, isDaily, isRepeating } from './apply.ts';
import { occurrencesOverlapping } from './engine.ts';
import { startOfDayMs, endOfDayMs } from './layout.ts';

const day = (blocks: any[], date: string) => occurrencesOverlapping(blocks, startOfDayMs(date), endOfDayMs(date), []);

test('a new block is one day only, named, and inside the day', () => {
  const b = createBlock('2026-11-28', 600, 675, '  Chemistry  ', '#FF6A00', 'x1');
  assert.equal(b.title, 'Chemistry');
  assert.deepEqual([b.date, b.days, b.color, b.enabled], ['2026-11-28', [], '#FF6A00', true]);
  assert.equal(day([b], '2026-11-28').length, 1);
  assert.equal(day([b], '2026-11-29').length, 0);
  assert.equal(createBlock('2026-11-28', 600, 660, '   ', undefined, 'x2').title, 'Study');   // empty name gets a default
  assert.equal(createBlock('2026-11-28', 600, 660, 'a', '#123456', 'x3').color, '#292929');   // a colour outside the six falls back
});

test('double-tap: one day -> every day -> one day again', () => {
  const one = [createBlock('2026-11-28', 600, 675, 'Chem', undefined, 'x1')];
  const daily = toggleDaily(one, 'x1', '2026-11-28');
  assert.ok(isDaily(daily[0]) && !daily[0].date);
  assert.equal(day(daily, '2026-11-28').length, 1);
  assert.equal(day(daily, '2026-12-05').length, 1);
  const back = toggleDaily(daily, 'x1', '2026-12-02');
  assert.equal(back[0].date, '2026-12-02');
  assert.equal(day(back, '2026-12-03').length, 0);
});

test('edit a one-day block: time, name, colour', () => {
  const blocks = [createBlock('2026-11-28', 600, 675, 'Chem', undefined, 'x1')];
  const out = applyEdit(blocks, 'x1', '2026-11-28', { startMin: 720, endMin: 780, title: 'Physics', color: '#F5F5F5', scope: 'all' });
  assert.deepEqual([out[0].startMin, out[0].endMin, out[0].title, out[0].color], [720, 780, 'Physics', '#F5F5F5']);
  assert.equal(out.length, 1);
});

test('edit a daily block: Every day changes all days, This day only splits one off', () => {
  const daily = toggleDaily([createBlock('2026-11-28', 600, 675, 'Chem', undefined, 'x1')], 'x1', '2026-11-28');
  const all = applyEdit(daily, 'x1', '2026-12-01', { startMin: 540, endMin: 600, title: 'Chem 2', color: '#FF6A00', scope: 'all' });
  assert.equal(all.length, 1);
  assert.equal(day(all, '2026-12-03')[0].title, 'Chem 2');
  assert.ok(isRepeating(all[0]));

  const one = applyEdit(daily, 'x1', '2026-12-01', { startMin: 900, endMin: 960, title: 'Special', color: '#FF6A00', scope: 'this' });
  assert.equal(one.length, 2);
  const d1 = day(one, '2026-12-01');
  assert.equal(d1.length, 1);                                // the daily one is skipped that day, the new one-day block runs
  assert.equal(d1[0].title, 'Special');
  const d2 = day(one, '2026-12-02');
  assert.equal(d2.length, 1);
  assert.equal(d2[0].title, 'Chem');                         // other days are untouched
  assert.equal(one.find(b => b.title === 'Special')!.color, '#FF6A00');
  assert.equal(one.find(b => b.title === 'Chem')!.color, '#292929');
});

test('delete: Every day removes it, This day only skips that day', () => {
  const daily = toggleDaily([createBlock('2026-11-28', 600, 675, 'Chem', undefined, 'x1')], 'x1', '2026-11-28');
  assert.equal(deleteBlock(daily, 'x1', '2026-12-01', 'all').length, 0);
  const skipped = deleteBlock(daily, 'x1', '2026-12-01', 'this');
  assert.equal(skipped.length, 1);
  assert.equal(day(skipped, '2026-12-01').length, 0);
  assert.equal(day(skipped, '2026-12-02').length, 1);
  const oneDay = [createBlock('2026-11-28', 600, 675, 'Chem', undefined, 'x2')];
  assert.equal(deleteBlock(oneDay, 'x2', '2026-11-28', 'this').length, 0);   // a one-day block is simply removed
});

test('editing a block that does not exist changes nothing', () => {
  const blocks = [createBlock('2026-11-28', 600, 675, 'Chem', undefined, 'x1')];
  assert.deepEqual(applyEdit(blocks, 'nope', '2026-11-28', { startMin: 1, endMin: 2, title: 'x', color: '#000000', scope: 'all' }), blocks);
});

import { saveEdit } from './apply.ts';

test('edit mode Done: a new block is saved, with repeat on it is every day', () => {
  const one = saveEdit([], { blockId: null, date: '2026-11-28', startMin: 540, endMin: 660, title: 'Maths', color: '#FF6A00', repeat: false }, 'n1');
  assert.equal(one.length, 1);
  assert.deepEqual([one[0].date, one[0].days.length, one[0].color, one[0].title], ['2026-11-28', 0, '#FF6A00', 'Maths']);
  const daily = saveEdit([], { blockId: null, date: '2026-11-28', startMin: 540, endMin: 660, title: 'Maths', color: '#FF6A00', repeat: true }, 'n2');
  assert.ok(isDaily(daily[0]));
  assert.equal(day(daily, '2026-12-10').length, 1);
});

test('edit mode Done on an existing block: name, colour and the repeat switch', () => {
  const start = saveEdit([], { blockId: null, date: '2026-11-28', startMin: 540, endMin: 660, title: 'Maths', color: '#292929', repeat: false }, 'e1');
  const renamed = saveEdit(start, { blockId: 'e1', date: '2026-11-28', startMin: 540, endMin: 660, title: 'Physics', color: '#F5F5F5', repeat: false });
  assert.deepEqual([renamed[0].title, renamed[0].color, renamed[0].date], ['Physics', '#F5F5F5', '2026-11-28']);
  const on = saveEdit(renamed, { blockId: 'e1', date: '2026-11-28', startMin: 540, endMin: 660, title: 'Physics', color: '#F5F5F5', repeat: true });
  assert.ok(isDaily(on[0]));
  const off = saveEdit(on, { blockId: 'e1', date: '2026-12-02', startMin: 540, endMin: 660, title: 'Physics', color: '#F5F5F5', repeat: false });
  assert.equal(off[0].date, '2026-12-02');          // back to one day: the day it was open on
  assert.equal(day(off, '2026-12-03').length, 0);
  const blank = saveEdit(off, { blockId: 'e1', date: '2026-12-02', startMin: 540, endMin: 660, title: '   ', color: '#F5F5F5', repeat: false });
  assert.equal(blank[0].title, 'Physics');          // an emptied name keeps the old one
});
