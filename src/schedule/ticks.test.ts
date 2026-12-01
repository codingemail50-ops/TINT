// Run with: node --experimental-strip-types --test src/schedule/ticks.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBlocks, pendingTicks, tickedMs, canTick, pruneKeys, TICK_WINDOW_MS } from './ticks.ts';

const H = 3_600_000;
const now = new Date(2026, 10, 26, 12, 0).getTime();
const block = (startH: number, endH: number, ms: number, title = 'Deep work') => ({ ms, endMs: now + endH * H, title, start: now + startH * H });
const key = (id: string, startH: number) => `${id}@${now + startH * H}`;

test('the tick unlocks only when the block is over', () => {
  assert.equal(canTick(now + H, now), false);
  assert.equal(canTick(now, now), true);
  assert.equal(canTick(0, now), false);          // end not known: not yet
  const blocks = { [key('a', -2)]: block(-2, 1, 90 * 60_000) };   // still running (ends in an hour)
  assert.deepEqual(pendingTicks(blocks, new Set(), new Set(), now), []);
  assert.equal(pendingTicks(blocks, new Set(), new Set(), now + 2 * H).length, 1);
});

test('pending: over, worth asking about, recent, not answered; oldest first', () => {
  const blocks = {
    [key('new', -2)]: block(-2, -1, 50 * 60_000, 'Chem'),
    [key('old', -5)]: block(-5, -4, 50 * 60_000, 'Physics'),
    [key('tiny', -3)]: block(-3, -2.5, 30_000),
    [key('ancient', -100)]: block(-100, -99, 50 * 60_000),
    [key('done', -8)]: block(-8, -7, 50 * 60_000),
    [key('skip', -9)]: block(-9, -8, 50 * 60_000),
  };
  const p = pendingTicks(blocks, new Set([key('done', -8)]), new Set([key('skip', -9)]), now);
  assert.deepEqual(p.map(x => x.title), ['Physics', 'Chem']);
  assert.ok(TICK_WINDOW_MS === 48 * H);
});

test('only ticked blocks go to the focus log, with their blocked time', () => {
  const blocks = { [key('a', -3)]: block(-3, -2, 55 * 60_000), [key('b', -2)]: block(-2, -1, 40 * 60_000) };
  assert.deepEqual(tickedMs(blocks, new Set([key('b', -2)])), { [key('b', -2)]: 40 * 60_000 });
  assert.deepEqual(tickedMs(blocks, new Set()), {});
});

test('parse: damaged entries are dropped', () => {
  assert.deepEqual(parseBlocks(null), {});
  assert.deepEqual(parseBlocks('x'), {});
  const r = parseBlocks({ 'a@1': { ms: 5, endMs: 9, title: 'T' }, junk: { ms: 5 }, 'b@2': { ms: 0 }, 'c@3': 7, 'd@4': { ms: 'x' }, 'e@5': { ms: 3 } });
  assert.deepEqual(r, { 'a@1': { ms: 5, endMs: 9, title: 'T' }, 'e@5': { ms: 3, endMs: 0, title: '' } });
});

test('prune: old keys go', () => {
  assert.deepEqual(pruneKeys([key('a', -1), `b@${now - 61 * 86_400_000}`, 'junk'], now), [key('a', -1)]);
});
