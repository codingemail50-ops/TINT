// Run with: node scripts/test-schedule.mjs   (runs this once per time zone)
// Checks the TypeScript schedule engine against src/schedule/schedule-vectors.json,
// the same cases the Kotlin engine is checked against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeBlocks, normalizeHolidays, activeOccurrences, nextBoundaryMs, nextOccurrence, blockedApps, alertsBetween,
} from './engine.ts';

const vectors = JSON.parse(readFileSync(new URL('./schedule-vectors.json', import.meta.url), 'utf8'));
const zone = process.env.SCHEDULE_TEST_TZ ?? 'UTC';
const ms = (iso: string) => Date.parse(iso);

for (const group of vectors.groups.filter((g: { tz: string }) => g.tz === zone)) {
  const blocks = normalizeBlocks(group.blocks);
  const holidays = normalizeHolidays(group.holidays ?? []);
  const label = group.name ? `${zone} (${group.name})` : zone;
  test(`${label}: every block and holiday in the vectors is valid`, () => {
    assert.equal(blocks.length, group.blocks.length);
    assert.equal(holidays.length, (group.holidays ?? []).length);
  });
  for (const c of group.active) {
    test(`${label}: ${c.name}`, () => {
      const now = ms(c.now);
      const active = activeOccurrences(blocks, now, holidays);
      assert.deepEqual(active.map(o => o.blockId), c.activeIds, 'active blocks');
      assert.deepEqual(blockedApps(active), c.blockedApps, 'apps covered');
      const boundary = nextBoundaryMs(blocks, now, holidays);
      assert.equal(boundary, c.nextBoundary ? ms(c.nextBoundary) : null, 'next boundary');
      const next = nextOccurrence(blocks, now, holidays);
      if (c.nextStart) {
        assert.equal(next?.blockId, c.nextStart.blockId, 'next block');
        assert.equal(next?.startMs, ms(c.nextStart.at), 'next block start');
      } else {
        assert.equal(next, null);
      }
    });
  }
  for (const a of group.alerts) {
    test(`${label}: alerts: ${a.name}`, () => {
      const got = alertsBetween(blocks, ms(a.from), ms(a.to), { preStartMs: a.preStartMin * 60_000, preEndMs: a.preEndMin * 60_000 }, holidays)
        .map(x => ({ atMs: x.atMs, kind: x.kind, blockId: x.blockId }));
      const want = a.expect.map((x: { at: string; kind: string; blockId: string }) => ({ atMs: ms(x.at), kind: x.kind, blockId: x.blockId }));
      assert.deepEqual(got, want);
    });
  }
}

if (zone === 'UTC') {
  test('normalizeBlocks keeps only well-formed blocks', () => {
    const n = vectors.normalize;
    const out = normalizeBlocks(n.input);
    assert.deepEqual(out.map(b => b.id), n.expectIds);
    const ok = out[0];
    assert.deepEqual({ days: ok.days, apps: ok.apps, title: ok.title, enabled: ok.enabled }, n.expectOk);
    const two = out[1];
    assert.deepEqual({ enabled: two.enabled, skipDates: two.skipDates }, n.expectTwo);
  });
  test('garbage input never throws', () => {
    for (const bad of [undefined, null, 5, 'x', {}, [[]], [{}]]) assert.deepEqual(normalizeBlocks(bad), []);
  });
}
