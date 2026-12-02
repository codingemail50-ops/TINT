// Run with: node --experimental-strip-types --test src/utils/stopwatchFormat.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatStopwatch, lapSplits } from './stopwatchFormat.ts';

test('time text', () => {
  assert.equal(formatStopwatch(0), '00:00.00');
  assert.equal(formatStopwatch(11 * 60_000 + 42_160), '11:42.16');
  assert.equal(formatStopwatch(59_999), '00:59.99');
  assert.equal(formatStopwatch(3_723_500), '1:02:03.50');
  assert.equal(formatStopwatch(-5), '00:00.00');
});

test('laps: each lap is its own length, newest first', () => {
  assert.deepEqual(lapSplits([]), []);
  assert.deepEqual(lapSplits([30_000, 75_000]), [{ n: 2, lapMs: 45_000, totalMs: 75_000 }, { n: 1, lapMs: 30_000, totalMs: 30_000 }]);
});
