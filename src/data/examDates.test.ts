// Run with: node --experimental-strip-types --test src/data/examDates.test.ts
// Picking several exams must show every one of them, never just one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAM_EVENTS, eventsFor, examCountdownItems } from './examDates.ts';

const ALL = Object.keys(EXAM_EVENTS);
const NOW = new Date('2026-12-02T10:00:00+05:30').getTime();

test('every exam picked shows all its open events, in every combination', () => {
  for (let mask = 1; mask < 1 << ALL.length; mask++) {
    const picked = ALL.filter((_, i) => mask & (1 << i));
    const ids = eventsFor(picked, NOW).map(e => e.id);
    const expected = picked.flatMap(p => EXAM_EVENTS[p]).filter(e => !e.start || NOW < (e.end ?? e.start).getTime() + 86_400_000).map(e => e.id);
    assert.deepEqual([...ids].sort(), [...expected].sort(), `combination ${picked.join('+')}`);
    assert.equal(new Set(ids).size, ids.length, `no repeats in ${picked.join('+')}`);
  }
});
test('NID and UCEED together: both exams are there, nearest first, undated last', () => {
  assert.deepEqual(eventsFor(['NID', 'UCEED'], NOW).map(e => e.id), ['nid-prelims', 'uceed', 'nid-mains']);
  assert.deepEqual(eventsFor(['UCEED', 'NID'], NOW).map(e => e.id), ['nid-prelims', 'uceed', 'nid-mains']);
});
test('after the NID prelims, NID still shows (mains) next to UCEED', () => {
  const later = new Date('2026-12-25T10:00:00+05:30').getTime();
  assert.deepEqual(eventsFor(['NID', 'UCEED'], later).map(e => e.id), ['uceed', 'nid-mains']);
});
test('the block screen gets one card per picked exam, so none is crowded out', () => {
  assert.deepEqual(examCountdownItems(['NID', 'UCEED'], undefined, NOW).map(i => i.name), ['NID DAT Prelims', 'UCEED']);
  // JEE alone has three events but is one exam: one card.
  assert.deepEqual(examCountdownItems(['JEE'], undefined, NOW).map(i => i.name), ['JEE Main (Session 1)']);
  // Four exams, four cards: the one with no date yet (NEET) is not pushed out by JEE's sessions.
  const four = examCountdownItems(['JEE', 'NEET', 'UCEED', 'CLASS12'], undefined, NOW).map(i => i.name);
  assert.equal(four.length, 4);
  assert.ok(four.includes('NEET UG') && four.includes('UCEED') && four.includes('JEE Main (Session 1)'));
  // Every combination: exactly one card per picked exam.
  for (let mask = 1; mask < 1 << ALL.length; mask++) {
    const picked = ALL.filter((_, i) => mask & (1 << i));
    assert.equal(examCountdownItems(picked, undefined, NOW).length, picked.length, picked.join('+'));
  }
});
