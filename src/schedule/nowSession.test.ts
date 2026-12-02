// Run with: node --experimental-strip-types --test src/schedule/nowSession.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSession, NO_SESSION, countdownText, leftText, progress, emergencyLeftText, focusText, healthText } from './nowSession.ts';

test('parse: damaged or empty snapshots give "no schedule"', () => {
  for (const bad of ['', null, undefined, 'nope', '[1]', '5', '{"on":false,"phase":"off"}']) assert.deepEqual(parseSession(bad as string), NO_SESSION);
  assert.equal(parseSession('{"on":true,"phase":"weird"}').phase, 'off');
  assert.equal(parseSession('{"on":true,"phase":"sleep"}').phase, 'free');   // sleep blocking has no Now bar
});

test('parse: a Work block', () => {
  const s = parseSession(JSON.stringify({
    on: true, phase: 'work', title: 'Deep work', startMs: 10, endMs: 20, key: 'a@10', left: false, emergencyUsed: 1, emergencyLimit: 2,
    hasApps: true, blocking: true, focusMsToday: 120000, beatMs: 5, nextTitle: 'Break', nextStartMs: 20, nextIsBreak: true,
  }));
  assert.equal(s.phase, 'work');
  assert.equal(s.title, 'Deep work');
  assert.equal(s.blocking, true);
  assert.deepEqual(s.next, { title: 'Break', startMs: 20, isBreak: true });
  assert.equal(parseSession('{"on":true,"phase":"free"}').next, null);
});

test('countdown rounds up and switches to hours', () => {
  assert.equal(countdownText(0), '00:00');
  assert.equal(countdownText(1), '00:01');
  assert.equal(countdownText(42 * 60_000 + 7_000), '42:07');
  assert.equal(countdownText(3_600_000), '1:00:00');
  assert.equal(countdownText(102 * 60_000), '1:42:00');
  assert.equal(countdownText(-5), '00:00');
});

test('left text matches the notification words', () => {
  assert.equal(leftText(42 * 60_000), '42 min left');
  assert.equal(leftText(41 * 60_000 + 1), '42 min left');
  assert.equal(leftText(65 * 60_000), '1h 05m left');
  assert.equal(leftText(120 * 60_000), '2h 00m left');
  assert.equal(leftText(30_000), 'under 1 min left');
});

test('progress stays between 0 and 1', () => {
  assert.equal(progress(0, 100, 50), 0.5);
  assert.equal(progress(0, 100, -10), 0);
  assert.equal(progress(0, 100, 500), 1);
  assert.equal(progress(100, 100, 100), 0);
});

test('emergency and focus words', () => {
  assert.equal(emergencyLeftText({ emergencyUsed: 0, emergencyLimit: 2 }), '2 left today');
  assert.equal(emergencyLeftText({ emergencyUsed: 1, emergencyLimit: 2 }), '1 left today');
  assert.equal(emergencyLeftText({ emergencyUsed: 3, emergencyLimit: 2 }), 'None left today');
  assert.deepEqual([0, 59_999, 42 * 60_000, 3_600_000, 80 * 60_000].map(focusText), ['0 min', '0 min', '42 min', '1h', '1h 20m']);
});

test('health line: fresh, stale, never, no schedule', () => {
  const now = 1_000_000_000;
  assert.deepEqual(healthText({ on: false, beatMs: 0 }, now), { ok: true, text: 'No schedule to run yet' });
  assert.equal(healthText({ on: true, beatMs: 0 }, now).ok, false);
  assert.deepEqual(healthText({ on: true, beatMs: now - 30_000 }, now), { ok: true, text: 'Running. Checked just now' });
  assert.deepEqual(healthText({ on: true, beatMs: now - 150_000 }, now), { ok: true, text: 'Running. Checked 3 min ago' });
  const stale = healthText({ on: true, beatMs: now - 30 * 60_000 }, now);
  assert.equal(stale.ok, false);
  assert.match(stale.text, /Stopped\. Last checked 30 min ago/);
  assert.match(healthText({ on: true, beatMs: now - 5 * 3_600_000 }, now).text, /5 h ago/);
});
