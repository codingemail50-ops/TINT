// node --experimental-strip-types --test src/schedule/store.test.ts
// The schedule belongs to the account: a fake phone (storage) and a fake online table (adapter), no real network.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  __configureScheduleStore, __resetScheduleStore, __isDirty, getSyncStatus, classifySyncError, getSchedule, setBlocks, setSleep, setColorNames, setTutorialDone,
  bindScheduleAccount, bindScheduleDevice, unbindSchedule, discardSchedule, syncNow, flushScheduleSync,
  type KeyValueStorage, type CloudAdapter, type UiBlock,
} from './store.ts';

const phone = (): KeyValueStorage & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: async k => map.get(k) ?? null, setItem: async (k, v) => { map.set(k, v); }, removeItem: async k => { map.delete(k); } };
};
const cloud = () => {
  const rows = new Map<string, { data: unknown; rev: number }>();
  const state = { down: false, conflictOnce: false, calls: 0 };
  const adapter: CloudAdapter = {
    async fetch(uid) { state.calls++; if (state.down) throw new Error('offline'); const r = rows.get(uid); return r ? JSON.parse(JSON.stringify(r)) : null; },
    async insert(uid, data) { if (state.down) throw new Error('offline'); if (rows.has(uid)) return false; rows.set(uid, { data: JSON.parse(JSON.stringify(data)), rev: 1 }); return true; },
    async update(uid, data, rev) {
      if (state.down) throw new Error('offline');
      const r = rows.get(uid);
      if (state.conflictOnce) { state.conflictOnce = false; if (r) r.rev += 1; return false; }
      if (!r || r.rev !== rev) return false;
      rows.set(uid, { data: JSON.parse(JSON.stringify(data)), rev: rev + 1 });
      return true;
    },
  };
  return { rows, state, adapter };
};
const blk = (id: string, over: Partial<UiBlock> = {}): UiBlock => ({
  id, title: id, days: [], date: '2026-12-01', startMin: 540, endMin: 600, apps: [], enabled: true, skipDates: [], color: '#292929', ...over,
});
const ids = () => getSchedule().blocks.map(b => b.id).sort();
const sleepPlan = { bed: -60, wake: 420, nights: {} };
const noReminders = async () => {};

/** Switch the store over to another physical device (its own storage), keeping the same online table. */
async function useDevice(storage: KeyValueStorage, c: ReturnType<typeof cloud>) {
  await __resetScheduleStore();
  __configureScheduleStore({ storage, adapter: c.adapter, reminders: noReminders });
}
afterEach(async () => { await __resetScheduleStore(); });

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
const B = 'bbbbbbbb-0000-0000-0000-000000000002';

test('log out and back in: the account\'s schedule comes back, another account sees nothing', async () => {
  const p = phone(), c = cloud();
  await useDevice(p, c);
  await bindScheduleAccount(A);
  await setBlocks([blk('chem')]);
  await setSleep(sleepPlan);
  await setColorNames({ orange: 'Fitness' });
  await flushScheduleSync();
  assert.equal(c.rows.get(A)?.rev, 1);
  assert.deepEqual((c.rows.get(A)!.data as { blocks: { id: string }[] }).blocks.map(b => b.id), ['chem']);

  await unbindSchedule();                                   // log out
  assert.deepEqual(ids(), []);                              // nothing of A in view
  assert.equal([...p.map.keys()].some(k => k.includes(A)), false);   // and nothing of A left on the phone
  assert.equal(p.map.has('tint_schedule_v1'), false);

  await bindScheduleAccount(B);                             // someone else logs in on the same phone
  assert.deepEqual(ids(), []);
  assert.equal(getSchedule().sleep, null);
  assert.equal(getSchedule().sleepAsked, false);
  assert.deepEqual(getSchedule().colorNames, {});
  await unbindSchedule();

  await bindScheduleAccount(A);                             // A comes back
  assert.deepEqual(ids(), ['chem']);
  assert.equal(getSchedule().sleep?.wake, 420);
  assert.equal(getSchedule().colorNames.orange, 'Fitness');
});

test('a second phone with the same account gets the schedule', async () => {
  const p1 = phone(), p2 = phone(), c = cloud();
  await useDevice(p1, c);
  await bindScheduleAccount(A);
  await setBlocks([blk('maths'), blk('physics')]);
  await setTutorialDone(true);
  await flushScheduleSync();

  await useDevice(p2, c);
  await bindScheduleAccount(A);
  assert.deepEqual(ids(), ['maths', 'physics']);
  assert.equal(getSchedule().tutorialDone, true);          // a finished guide is finished on every device
});

test('two devices edit apart, then meet: nothing is lost, a deletion sticks', async () => {
  const p1 = phone(), p2 = phone(), c = cloud();
  await useDevice(p1, c); await bindScheduleAccount(A); await setBlocks([blk('shared')]); await flushScheduleSync();
  await useDevice(p2, c); await bindScheduleAccount(A);
  assert.deepEqual(ids(), ['shared']);
  c.state.down = true;                                      // phone 2 goes offline and adds a block
  await setBlocks(cur => [...cur, blk('from-phone-2')]);
  await flushScheduleSync(50);
  assert.equal(__isDirty(), true);
  await unbindSchedule();                                   // (logs out offline: the unsent change stays on the phone)
  assert.ok([...p2.map.keys()].some(k => k.includes(A)));
  c.state.down = false;                                     // (only phone 2 was offline)

  await useDevice(p1, c);                                   // phone 1: adds one and deletes 'shared'
  await bindScheduleAccount(A);
  await setBlocks(cur => [...cur.filter(b => b.id !== 'shared'), blk('from-phone-1')]);
  await flushScheduleSync();
  assert.deepEqual(ids(), ['from-phone-1']);

  await useDevice(p2, c);                                   // phone 2 is back online
  await bindScheduleAccount(A);                             // finds its own unsent copy, merges with the account
  await syncNow();
  assert.deepEqual(ids(), ['from-phone-1', 'from-phone-2']);   // both new blocks, 'shared' stays deleted
  assert.equal(__isDirty(), false);

  await useDevice(p1, c);                                   // phone 1 sees phone 2's block after it looks again
  await bindScheduleAccount(A);
  await syncNow();
  assert.deepEqual(ids(), ['from-phone-1', 'from-phone-2']);
});

test('offline: it keeps working and everything is sent once there is a connection', async () => {
  const p = phone(), c = cloud();
  await useDevice(p, c);
  c.state.down = true;
  await bindScheduleAccount(A);
  assert.equal(getSchedule().blocks.length, 0);
  await setBlocks([blk('a')]);
  assert.equal(await syncNow(), false);
  assert.equal(__isDirty(), true);
  assert.deepEqual(ids(), ['a']);
  c.state.down = false;
  assert.equal(await syncNow(), true);
  assert.equal(__isDirty(), false);
  assert.ok(c.rows.has(A));
});

test('another device saved in between: it reads again, merges and saves (no overwrite)', async () => {
  const p = phone(), c = cloud();
  await useDevice(p, c);
  await bindScheduleAccount(A);
  await setBlocks([blk('first')]);
  await syncNow();
  const other = c.rows.get(A)!;
  const d = JSON.parse(JSON.stringify(other.data));
  d.blocks.push({ ...blk('from-other-device'), u: Date.now() + 5 });
  c.rows.set(A, { data: d, rev: other.rev + 1 });          // the other device's save lands first
  await setBlocks(cur => [...cur, blk('mine')]);
  c.state.conflictOnce = true;                              // and our first try is refused
  assert.equal(await syncNow(), true);
  assert.deepEqual(ids(), ['first', 'from-other-device', 'mine']);
  const saved = (c.rows.get(A)!.data as { blocks: { id: string }[] }).blocks.map(b => b.id).sort();
  assert.deepEqual(saved, ['first', 'from-other-device', 'mine']);
});

test('an old copy from before accounts goes to the FIRST account only, and only if it has nothing online', async () => {
  const p = phone(), c = cloud();
  p.map.set('tint_schedule_v1', JSON.stringify({ blocks: [blk('old-1'), blk('old-2')], sleep: sleepPlan }));
  await useDevice(p, c);
  await bindScheduleAccount(A);
  assert.deepEqual(ids(), ['old-1', 'old-2']);
  assert.equal(p.map.has('tint_schedule_v1'), false);       // taken: gone from the shared spot
  await syncNow();
  assert.ok(c.rows.has(A));                                 // and saved to A's account
  await unbindSchedule();
  await bindScheduleAccount(B);
  assert.deepEqual(ids(), []);                              // B does not inherit it

  // an account that already has a schedule online ignores the old copy
  const p2 = phone(), c2 = cloud();
  c2.rows.set(A, { data: { blocks: [blk('online')] }, rev: 3 });
  p2.map.set('tint_schedule_v1', JSON.stringify({ blocks: [blk('old-3')] }));
  await useDevice(p2, c2);
  await bindScheduleAccount(A);
  assert.deepEqual(ids(), ['online']);
  assert.equal(p2.map.has('tint_schedule_v1'), false);
});

test('signing in as one account right after another never mixes them up', async () => {
  const p = phone(), c = cloud();
  c.rows.set(A, { data: { blocks: [blk('a-block')] }, rev: 1 });
  c.rows.set(B, { data: { blocks: [blk('b-block')] }, rev: 1 });
  await useDevice(p, c);
  const first = bindScheduleAccount(A);
  const second = bindScheduleAccount(B);
  await Promise.all([first, second]);
  assert.deepEqual(ids(), ['b-block']);
});

test('not signed in at all (the website preview): one plain copy on the device, nothing sent', async () => {
  const p = phone(), c = cloud();
  await useDevice(p, c);
  await bindScheduleDevice();
  await setBlocks([blk('preview')]);
  await flushScheduleSync();
  assert.equal(c.state.calls, 0);
  assert.ok(JSON.parse(p.map.get('tint_schedule_v1')!).blocks.length === 1);
  await useDevice(p, c);
  await bindScheduleDevice();
  assert.deepEqual(ids(), ['preview']);
});

test('while signed out nothing can be added, and a deleted account leaves nothing behind', async () => {
  const p = phone(), c = cloud();
  await useDevice(p, c);
  await setBlocks([blk('nobody')]);
  assert.deepEqual(ids(), []);
  await bindScheduleAccount(A);
  await setBlocks([blk('x')]);
  c.state.down = true;
  await setBlocks([blk('x'), blk('unsent')]);
  await discardSchedule();                                  // account deleted: even unsent changes are dropped
  assert.equal([...p.map.keys()].some(k => k.includes(A)), false);
  assert.deepEqual(ids(), []);
});

test('the first time on a phone, a schedule that is already online is there before the page shows', async () => {
  const p = phone(), c = cloud();
  c.rows.set(A, { data: { blocks: [blk('online')], sleep: sleepPlan, sleepAsked: true, tutorialDone: true }, rev: 2 });
  await useDevice(p, c);
  await bindScheduleAccount(A);
  assert.equal(getSchedule().sleepAsked, true);             // so the "When do you sleep?" question is not asked again
  assert.equal(getSchedule().tutorialDone, true);
  assert.deepEqual(ids(), ['online']);
  assert.equal(__isDirty(), false);
});

test('the schedule says whether it is saved online: saved, waiting for a connection, or not switched on yet', async () => {
  const p = phone(), c = cloud();
  await useDevice(p, c);
  await bindScheduleDevice();
  assert.equal(getSyncStatus().state, 'local');                  // not signed in: this device only
  await __resetScheduleStore();

  await useDevice(p, c);
  await bindScheduleAccount(A);
  await setBlocks([blk('a')]);
  assert.equal(await syncNow(), true);
  assert.equal(getSyncStatus().state, 'saved');
  assert.ok(getSyncStatus().at > 0);

  c.state.down = true;                                           // no connection
  await setBlocks(cur => [...cur, blk('b')]);
  await syncNow();
  assert.equal(getSyncStatus().state, 'offline');

  const missing: CloudAdapter = {                                // the table was never created (the SQL was not run)
    fetch: async () => { throw Object.assign(new Error("Could not find the table 'public.user_schedules' in the schema cache"), { code: 'PGRST205' }); },
    insert: async () => true, update: async () => true,
  };
  __configureScheduleStore({ adapter: missing });
  await setBlocks(cur => [...cur, blk('c')]);
  await syncNow();
  assert.equal(getSyncStatus().state, 'missing');
  assert.deepEqual(ids(), ['a', 'b', 'c']);                      // and nothing is lost: it all stays on the phone
});

test('sync errors are told apart', () => {
  assert.equal(classifySyncError({ code: 'PGRST205', message: 'x' }), 'missing');
  assert.equal(classifySyncError({ code: '42P01', message: 'relation does not exist' }), 'missing');
  assert.equal(classifySyncError(new Error('TypeError: Network request failed')), 'offline');
  assert.equal(classifySyncError(new Error('Failed to fetch')), 'offline');
  assert.equal(classifySyncError({ code: '42501', message: 'permission denied' }), 'error');
});

test('reminders: one send at a time, and a quick run of edits ends with the latest schedule (no old alerts left behind)', async () => {
  const p = phone(), c = cloud();
  await __resetScheduleStore();
  let running = 0, overlap = false;
  const sent: string[][] = [];
  const slow = async (blocks: UiBlock[]) => {
    running++; if (running > 1) overlap = true;
    await new Promise(r => setTimeout(r, 15));
    sent.push(blocks.map(b => b.id).sort());
    running--;
  };
  __configureScheduleStore({ storage: p, adapter: c.adapter, reminders: slow });
  await bindScheduleAccount(A);
  await setTutorialDone(true);                              // nothing runs from the schedule until the guide is finished
  await setBlocks([blk('one')]);
  await setBlocks([blk('one'), blk('two')]);
  await setBlocks([blk('one'), blk('two'), blk('three')]);
  await new Promise(r => setTimeout(r, 120));
  assert.equal(overlap, false);
  assert.deepEqual(sent[sent.length - 1], ['one', 'three', 'two']);
  assert.ok(sent.length <= 4);
});

test('nothing runs from the schedule until the first-time guide is done; finishing it sends everything', async () => {
  const p = phone(), c = cloud();
  await __resetScheduleStore();
  const sent: string[][] = [];
  __configureScheduleStore({ storage: p, adapter: c.adapter, reminders: async (blocks: UiBlock[]) => { sent.push(blocks.map(b => b.id).sort()); } });
  await bindScheduleAccount(A);
  await setBlocks([blk('practice')]);
  await new Promise(r => setTimeout(r, 30));
  assert.ok(sent.length > 0 && sent.every(s => s.length === 0), 'a block made during the guide starts nothing');
  await setTutorialDone(true);
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(sent[sent.length - 1], ['practice']);
});
