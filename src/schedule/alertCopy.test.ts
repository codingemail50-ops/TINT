// Run with: node --experimental-strip-types --test src/schedule/alertCopy.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from './alertCopy.ts';

const at = (h: number, m = 0) => new Date(2026, 10, 26, h, m).getTime();

test('every pool has its lines (the owner’s, plus a few slight variations so it does not get boring), none empty, none too long for a card', () => {
  const pools = {
    WORK_SOON: [C.WORK_SOON_LINES, 10], BREAK_SOON: [C.BREAK_SOON_LINES, 9], LEFT_2: [C.LEFT_2MIN_LINES, 6], LEFT_10: [C.LEFT_10MIN_LINES, 6],
    SESSION_OVER: [C.SESSION_OVER_LINES, 8], LOCK_IN: [C.LOCK_IN_DONE_LINES, 7], MORNING: [C.MORNING_LINES, 10], NIGHT: [C.NIGHT_LINES, 10],
    PROGRESS: [C.PROGRESS_LINES, 10], STOPPED: [C.STOPPED_LINES, 6],
  } as const;
  for (const [name, [pool, n]] of Object.entries(pools)) {
    assert.equal(pool.length, n, `${name} count`);
    for (const line of pool) {
      assert.ok(line.trim().length > 0, name);
      assert.ok(line.length <= 62, `${name} too long: ${line}`);
      assert.equal(new Set(pool).size, pool.length, `${name} has a repeat`);
    }
  }
});

test('the same alert always gets the same line, and different alerts spread over the pool', () => {
  assert.equal(C.pickLine(C.MORNING_LINES, 'a'), C.pickLine(C.MORNING_LINES, 'a'));
  const used = new Set(Array.from({ length: 200 }, (_, i) => C.pickLine(C.MORNING_LINES, `m-${i}`)));
  assert.equal(used.size, C.MORNING_LINES.length);
});

test('work soon and break soon: bold title with the facts, the owner\'s line under it', () => {
  const w = C.workSoonCard('x', 'Deep work', at(9));
  assert.equal(w.title, 'Deep work starts at 9:00 AM');
  assert.ok((C.WORK_SOON_LINES as readonly string[]).includes(w.body));
  assert.equal(C.workSoonCard('x', '', at(9)).title, 'Work starts at 9:00 AM');
  assert.equal(C.breakSoonCard('x', 'Break', at(12)).title, 'Break at 12:00 PM');
  assert.equal(C.breakSoonCard('x', 'Lunch', at(12)).title, 'Lunch at 12:00 PM');
  assert.ok((C.BREAK_SOON_LINES as readonly string[]).includes(C.breakSoonCard('x', 'Break', at(12)).body));
});

test('left session: 2 and 10 minute pools', () => {
  const a = C.leftSessionCard('s', 1, '42 min left'), b = C.leftSessionCard('s', 2, '30 min left');
  assert.ok((C.LEFT_2MIN_LINES as readonly string[]).includes(a.body));
  assert.ok((C.LEFT_10MIN_LINES as readonly string[]).includes(b.body));
  assert.equal(a.title, 'Out of session · 42 min left');
});

test('session over: with and without progress', () => {
  assert.equal(C.sessionOverCard('s', 25).title, 'Focus session over');
  assert.ok(C.sessionOverCard('s', 25).body.endsWith('25 minutes of focus.'));
  assert.ok(C.sessionOverCard('s', 1).body.endsWith('1 minute of focus.'));
  assert.ok(C.sessionOverCard('s', 25, { doneMin: 80, goalMin: 120 }).body.endsWith('25 minutes of focus. Today: 1h 20m of 2h.'));
  assert.ok(C.sessionOverCard('s', 25, { doneMin: 130, goalMin: 120 }).body.endsWith('Daily goal reached: 2h 10m today.'));
});

test('lock in, morning, night, stopped', () => {
  assert.equal(C.lockInDoneCard('s').title, '7 Day Lock In complete');
  assert.equal(C.morningCard('s', 3, { title: 'Physics', startMs: at(9) }).title, 'Good morning · 3 blocks today');
  assert.ok(C.morningCard('s', 3, { title: 'Physics', startMs: at(9) }).body.includes('First: Physics at 9:00 AM.'));
  assert.equal(C.morningCard('s', 1, null).title, 'Good morning · 1 block today');
  assert.ok((C.MORNING_LINES as readonly string[]).includes(C.morningCard('s', 1, null).body));
  assert.equal(C.nightCard('s').title, 'Nothing planned for tomorrow');
  assert.equal(C.stoppedCard('s').title, 'TINT stopped');
  assert.ok((C.STOPPED_LINES as readonly string[]).includes(C.stoppedCard('s').body));
});

test('progress: numbers go into every line; reached / not started have their own words', () => {
  for (let i = 0; i < 40; i++) {
    const c = C.progressCard(`p${i}`, 80, 120)!;
    assert.equal(c.title, 'Today’s progress');
    assert.ok(!/[{}]/.test(c.body), c.body);
    assert.ok(/1h 20m|40m|67%/.test(c.body), c.body);
  }
  assert.equal(C.progressCard('p', 0, 120)!.title, 'Today’s goal: 2h');
  assert.equal(C.progressCard('p', 130, 120)!.title, 'Daily goal reached');
  assert.equal(C.progressCard('p', 10, 0), null);
});

test('short minutes and clock', () => {
  assert.deepEqual([0, 40, 60, 80, 120, -3, NaN].map(C.shortMinutes), ['0m', '40m', '1h', '1h 20m', '2h', '0m', '0m']);
  assert.deepEqual([at(0, 5), at(12), at(13, 30)].map(C.clockText), ['12:05 AM', '12:00 PM', '1:30 PM']);
});

test('the lines the phone posts by itself (AlertLines.kt) are the same as here', async () => {
  const { readFileSync } = await import('node:fs');
  const kt = readFileSync(new URL('../../modules/tint-app-blocker/android/src/main/java/expo/modules/tintappblocker/AlertLines.kt', import.meta.url), 'utf8');
  const poolOf = (name: string) => {
    const m = new RegExp(`val ${name} = listOf\\(([\\s\\S]*?)\\n  \\)`).exec(kt);
    assert.ok(m, name);
    return [...m![1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => x[1]);
  };
  assert.deepEqual(poolOf('LEFT_2MIN'), [...C.LEFT_2MIN_LINES]);
  assert.deepEqual(poolOf('LEFT_10MIN'), [...C.LEFT_10MIN_LINES]);
  assert.deepEqual(poolOf('STOPPED'), [...C.STOPPED_LINES]);
  // and the same hash numbers the Kotlin test checks
  assert.deepEqual(['a', 'abc|1', 'work@1790000000000|2', '20261201', 'Z'].map(C.hashSeed), [177604, 169733704, 3947792373, 4087317537, 177663]);
});

test('every alert has a card colour from the palette, and the colours mean what the comment says', () => {
  const ok = ['black', 'white', 'orange', 'grey'];
  const cards = [
    C.workSoonCard('s', 'x', at(9)), C.breakSoonCard('s', 'Break', at(12)), C.leftSessionCard('s', 1, '1 min left'), C.sessionOverCard('s', 25),
    C.lockInDoneCard('s'), C.morningCard('s', 1, null), C.nightCard('s'), C.progressCard('s', 80, 120)!, C.progressCard('s', 0, 120)!, C.progressCard('s', 130, 120)!, C.stoppedCard('s'),
  ];
  for (const c of cards) assert.ok(ok.includes(c.look), `${c.title} -> ${c.look}`);
  assert.equal(C.workSoonCard('s', 'x', at(9)).look, 'black');
  assert.equal(C.breakSoonCard('s', 'Break', at(12)).look, 'white');
  assert.equal(C.leftSessionCard('s', 2, 'x').look, 'orange');
  assert.equal(C.nightCard('s').look, 'grey');
});

test('faces: at most one per line, always last; only some lines have one (about a third); joined messages keep it at the very end', () => {
  const FACE = /(:\)|:D|;\)|:O|:P|:\||:\()/g;
  const pools = { WORK_SOON_LINES: C.WORK_SOON_LINES, BREAK_SOON_LINES: C.BREAK_SOON_LINES, LEFT_2MIN_LINES: C.LEFT_2MIN_LINES, LEFT_10MIN_LINES: C.LEFT_10MIN_LINES,
    SESSION_OVER_LINES: C.SESSION_OVER_LINES, LOCK_IN_DONE_LINES: C.LOCK_IN_DONE_LINES, MORNING_LINES: C.MORNING_LINES, NIGHT_LINES: C.NIGHT_LINES,
    PROGRESS_LINES: C.PROGRESS_LINES, STOPPED_LINES: C.STOPPED_LINES };
  let withFace = 0, all = 0;
  for (const [name, pool] of Object.entries(pools)) for (const line of pool) {
    const faces = line.match(FACE) ?? [];
    assert.ok(faces.length <= 1, `${name}: more than one face: ${line}`);
    if (faces.length === 1) assert.ok(new RegExp(`${faces[0].replace(/[|)(]/g, '\\$&')}$`).test(line), `${name}: face not last: ${line}`);
    all++; withFace += faces.length;
  }
  assert.ok(withFace / all > 0.2 && withFace / all < 0.45, `faces on ${withFace} of ${all} lines`);
  for (let i = 0; i < 40; i++) {
    const b = C.sessionOverCard(`x${i}`, 45, { doneMin: 80, goalMin: 120 }).body;
    assert.ok(b.includes('45 minutes of focus.'), b);
    assert.ok((b.match(FACE) ?? []).length <= 1 && !/(:\)|:D|;\)|:O|:P|:\||:\()\s\S/.test(b), `face in the middle: ${b}`);
  }
  assert.deepEqual(C.splitFace('Nice work :D'), { text: 'Nice work.', face: ' :D' });
  assert.deepEqual(C.splitFace('Ready? :|'), { text: 'Ready?', face: ' :|' });
  assert.deepEqual(C.splitFace('No face here.'), { text: 'No face here.', face: '' });
});
