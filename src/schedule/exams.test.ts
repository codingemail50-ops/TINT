// node --experimental-strip-types --test src/schedule/exams.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { examMarks, istDay } from './exams.ts';

const NOW = Date.parse('2026-11-30T10:00:00Z');

test('an exam day is the day in India, not in the phone time zone', () => {
  assert.equal(istDay(new Date('2027-01-17T09:00:00+05:30')), '2027-01-17');
  assert.equal(istDay(new Date('2027-01-17T03:30:00Z')), '2027-01-17');
});

test('one-day exam is marked once (UCEED, 17 Jan)', () => {
  const m = examMarks(['UCEED'], null, NOW);
  assert.deepEqual(m['2027-01-17'], [{ tag: 'UCEED', name: 'UCEED', part: 'single' }]);
  assert.equal(Object.keys(m).length, 1);
});

test('a longer exam is marked on its first and last day', () => {
  const m = examMarks(['JEE'], null, NOW);
  assert.equal(m['2027-01-20'][0].part, 'start');
  assert.equal(m['2027-01-28'][0].part, 'end');
  assert.equal(m['2027-01-20'][0].tag, 'JEE');
  assert.equal(m['2027-04-02'][0].part, 'start');
});

test('exams with no date are left out; finished exams too', () => {
  assert.deepEqual(examMarks(['NEET'], null, NOW), {});
  assert.deepEqual(examMarks(['UCEED'], null, Date.parse('2027-02-01T00:00:00Z')), {});
});

test('the person\'s own exam is marked', () => {
  const m = examMarks([], { name: 'Physics unit test', date: '2026-12-05' }, NOW);
  assert.deepEqual(m['2026-12-05'], [{ tag: 'PHYSIC', name: 'Physics unit test', part: 'single' }]);
  assert.deepEqual(examMarks([], { name: 'x', date: 'soon' }, NOW), {});
});
