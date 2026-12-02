// Run with: node --experimental-strip-types --test src/schedule/ticks.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBlocks, blocksMs } from './ticks.ts';

test('every block with counted time goes to the focus log, even one still running (no tick)', () => {
  const now = Date.now();
  const blocks = {
    [`a@${now - 3_600_000}`]: { ms: 55 * 60_000, endMs: now - 60_000, title: 'Done' },
    [`b@${now - 600_000}`]: { ms: 9 * 60_000, endMs: now + 3_600_000, title: 'Running' },
  };
  assert.deepEqual(blocksMs(blocks), { [`a@${now - 3_600_000}`]: 55 * 60_000, [`b@${now - 600_000}`]: 9 * 60_000 });
  assert.deepEqual(blocksMs({}), {});
});

test('parse: damaged entries are dropped', () => {
  assert.deepEqual(parseBlocks(null), {});
  assert.deepEqual(parseBlocks('x'), {});
  const r = parseBlocks({ 'a@1': { ms: 5, endMs: 9, title: 'T' }, junk: { ms: 5 }, 'b@2': { ms: 0 }, 'c@3': 7, 'd@4': { ms: 'x' }, 'e@5': { ms: 3 } });
  assert.deepEqual(r, { 'a@1': { ms: 5, endMs: 9, title: 'T' }, 'e@5': { ms: 3, endMs: 0, title: '' } });
});
