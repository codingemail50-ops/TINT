// The person's schedule. One account has one schedule: it is kept on the phone under that account's own name and
// saved online, so it follows the account to another phone or laptop and never shows under another account.
// A small subscribe/notify store, so the home screen's peek and the full schedule always show the same blocks.
//
// Where it lives (see doc.ts for how two copies merge):
//   phone    AsyncStorage key "tint_schedule_v2:<account id>"  (removed at log out once everything is saved online)
//   online   table user_schedules, one row per account (supabase/migrations/20261201_user_schedules.sql)
// Signed in: the account's copy. No account at all (the website preview): one plain copy on the device, never sent.
// Everything works offline; changes are sent as soon as there is a connection.

import { useEffect, useState } from 'react';
import {
  emptySchedule, normalizeSchedule, mergeSchedules, stampChanges, stampAll, sameSchedule, isBlankSchedule,
  type ScheduleData, type UiBlock,
} from './doc.ts';
import { normalizeColorNames } from './layout.ts';
import type { SleepPlan } from './sleep.ts';

export type { UiBlock, ScheduleData, BlockKind } from './doc.ts';
export { normalizeSchedule } from './doc.ts';

// ── the two places it is kept ──
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
export interface CloudRow { data: unknown; rev: number }
export interface CloudAdapter {
  /** The account's saved schedule, or null if there is none yet. Throws when it can't be reached. */
  fetch(userId: string): Promise<CloudRow | null>;
  /** First save. false = a copy already exists (another device saved first). */
  insert(userId: string, data: unknown): Promise<boolean>;
  /** Save over revision `rev`. false = it is no longer that revision (another device saved first). */
  update(userId: string, data: unknown, rev: number): Promise<boolean>;
}

const LEGACY_KEY = 'tint_schedule_v1';     // before accounts: one copy for the whole device
const accountKey = (uid: string) => `tint_schedule_v2:${uid}`;

let storage: KeyValueStorage | null = null;
async function disk(): Promise<KeyValueStorage> {
  if (!storage) storage = (await import('@react-native-async-storage/async-storage')).default as unknown as KeyValueStorage;
  return storage;
}
let adapter: CloudAdapter | null = null;
let reminders: ((blocks: ScheduleData['blocks'], holidays: ScheduleData['holidays'], sleep: ScheduleData['sleep']) => Promise<unknown>) | null = null;

export const setCloudAdapter = (a: CloudAdapter | null) => { adapter = a; };

/** One send at a time: a quick run of edits (dragging a block) must not leave an older, slower send finishing AFTER a
 *  newer one and putting old alerts back. While one is running, only the latest request waits its turn. */
let remindersRunning = false;
let remindersNext: (() => Promise<void>) | null = null;

/** Keeps the phone's heads-ups (5 min before Work and before a Break, good morning, plan tomorrow) and the blocking service (Work blocks apps, Break unblocks) in step with the schedule. */
async function remindersFor(blocks: ScheduleData['blocks'], holidays: ScheduleData['holidays'], sleep: ScheduleData['sleep'] = null) {
  const job = async () => {
    try {
      if (reminders) { await reminders(blocks, holidays, sleep); return; }
      const { syncScheduleBlocking } = await import('../utils/scheduleBlocking');
      await syncScheduleBlocking(blocks, holidays, sleep);          // blocking first: it matters most and is quick
      const { syncBlockAlerts } = await import('../utils/alerts');
      await syncBlockAlerts(blocks, holidays, Date.now(), 14, sleep);
    } catch {}
  };
  if (remindersRunning) { remindersNext = job; return; }
  remindersRunning = true;
  try {
    await job();
    while (remindersNext) { const next = remindersNext; remindersNext = null; await next(); }
  } finally {
    remindersRunning = false;
  }
}
// While the first-time guide has not been finished (or skipped) nothing runs from the schedule: no blocking, no timer
// bar, no alerts. A block drawn for practice at the time that is on right now must not start a session in the middle of
// the guide: too much would be happening at once. Finishing the guide sends everything (see setTutorialDone).
const remindersAfterChange = () => (data.tutorialDone ? remindersFor(data.blocks, data.holidays, data.sleep) : remindersFor([], [], null));
/** Sends the heads-ups and the blocking plan again from what is saved (once the schedule has loaded). Called when the
 *  app opens or comes back to the front: it restarts the blocking service if the phone stopped it, and pushes the
 *  heads-ups another stretch into the future, so nothing runs out when TINT is not opened for days. */
export const refreshScheduleReminders = (): void => { if (ready) void remindersAfterChange(); };

// ── state ──
type Mode = 'none' | 'device' | 'account';
let mode: Mode = 'none';          // none = signed out; device = no account at all (preview); account = signed in
let user: string | null = null;
let data: ScheduleData = emptySchedule();
let ready = false;
let rev = 0;                      // goes up on every change on this device
let pushedRev = 0;                // the rev that is saved online
let token = 0;                    // goes up on every sign-in / sign-out: a late answer for an old account is ignored
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());

// ── is it saved online? (shown in the schedule settings so nobody has to wonder) ──
//   local    this device only (not signed in)         saved    in step with the account
//   saving   a change is on its way                   offline  no connection, will save when it is back
//   missing  the online table is not switched on yet  error    something else went wrong, will try again
export type SyncState = 'local' | 'saving' | 'saved' | 'offline' | 'missing' | 'error';
let syncState: SyncState = 'local';
let syncedAt = 0;
function setSync(state: SyncState, at?: number): void {
  if (state === syncState && (at === undefined || at === syncedAt)) return;
  syncState = state;
  if (at !== undefined) syncedAt = at;
  emit();
}
/** Turns whatever the online call threw into one of the states above. */
export function classifySyncError(e: unknown): SyncState {
  const err = (e && typeof e === 'object' ? e : {}) as { code?: string; message?: string; status?: number };
  const msg = String(err.message ?? e ?? '');
  if (err.code === 'PGRST205' || err.code === '42P01' || err.status === 404 || /schema cache|does not exist|could not find the table/i.test(msg)) return 'missing';
  if (/network request failed|failed to fetch|networkerror|network error|timed? ?out|offline|load failed/i.test(msg)) return 'offline';
  return 'error';
}

const keyOf = (): string | null => (mode === 'account' && user ? accountKey(user) : mode === 'device' ? LEGACY_KEY : null);
const isDirty = (): boolean => mode === 'account' && rev !== pushedRev;

let writing: Promise<void> = Promise.resolve();
function persist(): Promise<void> {
  const key = keyOf();
  if (!key) return writing;
  const body = JSON.stringify({ ...data, rev, pushed: pushedRev });
  writing = writing.then(async () => { try { await (await disk()).setItem(key, body); } catch {} });
  return writing;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
function parseLocal(raw: string | null): { data: ScheduleData; rev: number; pushed: number } | null {
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (!j || typeof j !== 'object') return null;
    return { data: normalizeSchedule(j), rev: num(j.rev), pushed: num(j.pushed) };
  } catch { return null; }
}
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => { const t = setTimeout(() => reject(new Error('timeout')), ms); p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); }); });

// ── reading ──
export const getSchedule = (): ScheduleData => data;
/** The schedule has been loaded for the signed-in account (or this device). Before that, `getSchedule()` is empty. */
export const isScheduleReady = (): boolean => ready;

export function useSchedule(): ScheduleData & { ready: boolean; sync: { state: SyncState; at: number } } {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick(n => n + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return { ...data, ready, sync: { state: syncState, at: syncedAt } };
}

// ── changing ──
async function commit(next: ScheduleData, andReminders: boolean): Promise<void> {
  data = next;
  rev++;
  if (mode === 'account' && adapter) syncState = 'saving';
  emit();
  const saved = persist();
  if (andReminders) void remindersAfterChange();
  schedulePush();
  await saved;
}

/** Replace the blocks (and keep them). Pass a function to change the current ones. */
export async function setBlocks(next: UiBlock[] | ((current: UiBlock[]) => UiBlock[])): Promise<void> {
  if (mode === 'none') return;
  const raw = typeof next === 'function' ? next(data.blocks) : next;
  const { blocks, gone } = stampChanges(data, raw, Date.now());
  await commit({ ...data, blocks, gone }, true);
}

/** Change the sleep block (null = no sleep block). Also marks the sleep question as answered. */
export async function setSleep(next: SleepPlan | null): Promise<void> {
  if (mode === 'none') return;
  await commit({ ...data, sleep: next, sleepAsked: true, stamps: { ...data.stamps, sleep: Date.now() } }, true);
}

/** The first-time guide is finished or skipped. */
export async function setTutorialDone(done: boolean): Promise<void> {
  if (mode === 'none') return;
  await commit({ ...data, tutorialDone: done }, true);
}

/** What each colour is for. */
export async function setColorNames(next: Record<string, string>): Promise<void> {
  if (mode === 'none') return;
  await commit({ ...data, colorNames: normalizeColorNames(next), stamps: { ...data.stamps, colors: Date.now() } }, false);
}

/** Blocks and sleep changed together (a block that made room in sleep), saved in one go. */
export async function setBlocksAndSleep(blocks: UiBlock[], sleep: SleepPlan | null): Promise<void> {
  if (mode === 'none') return;
  const now = Date.now();
  const s = stampChanges(data, blocks, now);
  await commit({ ...data, blocks: s.blocks, gone: s.gone, sleep, sleepAsked: true, stamps: { ...data.stamps, sleep: now } }, true);
}

// ── saving online ──
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryStep = 0;
let syncing: Promise<boolean> | null = null;
let again = false;
const RETRY_MS = [15_000, 60_000, 300_000];

function clearTimers() {
  if (pushTimer) clearTimeout(pushTimer);
  if (retryTimer) clearTimeout(retryTimer);
  pushTimer = retryTimer = undefined;
  retryStep = 0;
}
function schedulePush() {
  if (mode !== 'account' || !adapter) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { void syncNow(); }, 1500);
}
function scheduleRetry() {
  if (mode !== 'account' || retryStep >= RETRY_MS.length) return;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { void syncNow(); }, RETRY_MS[retryStep++]);
}

/** Look at the online copy soon (the app opened, the schedule was opened, the phone is back online). */
export function syncSoon(): void {
  if (mode !== 'account' || !adapter) return;
  retryStep = 0;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { void syncNow(); }, 200);
}

/** One round: read the online copy, merge it with this one, and save the result if it differs. true = in step. */
async function runSync(): Promise<boolean> {
  const uid = user, myToken = token, a = adapter;
  if (mode !== 'account' || !uid || !a) return true;
  if (rev !== pushedRev) setSync('saving');
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const row = await a.fetch(uid);
      if (myToken !== token) return false;
      const remote = row ? normalizeSchedule(row.data) : null;
      const merged = remote ? mergeSchedules(data, remote) : data;
      if (!sameSchedule(merged, data)) { data = merged; rev++; emit(); void persist(); void remindersAfterChange(); }
      const revNow = rev;
      if ((remote && sameSchedule(merged, remote)) || (!remote && isBlankSchedule(merged))) {
        pushedRev = revNow; void persist(); retryStep = 0;
        setSync('saved', Date.now());
        return true;                                    // nothing to save
      }
      const wrote = remote ? await a.update(uid, merged, row!.rev) : await a.insert(uid, merged);
      if (myToken !== token) return false;
      if (wrote) { pushedRev = revNow; void persist(); retryStep = 0; setSync('saved', Date.now()); return true; }
      // another device saved in between: read again and merge again
    }
    setSync('error');
    scheduleRetry();
    return false;
  } catch (e) {
    if (myToken === token) setSync(classifySyncError(e));
    scheduleRetry();                                    // offline, or the table is not there yet: stay quiet, try later
    return false;
  }
}

export function syncNow(): Promise<boolean> {
  if (mode !== 'account' || !adapter) return Promise.resolve(true);
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    let ok = true;
    do { again = false; ok = await runSync(); } while (again && ok);
    return ok;
  })().finally(() => { syncing = null; });
  return syncing;
}

/** Before signing out: send anything not saved online yet (waits a few seconds at most, never throws). */
export async function flushScheduleSync(timeoutMs = 3000): Promise<void> {
  if (!isDirty() || !adapter) return;
  if (pushTimer) clearTimeout(pushTimer);
  try { await Promise.race([syncNow(), new Promise(r => setTimeout(r, timeoutMs))]); } catch {}
}

// ── who is signed in ──
/** A person signed in (or the app opened with a saved sign-in): show and keep THEIR schedule. */
export async function bindScheduleAccount(uid: string): Promise<void> {
  if (mode === 'account' && user === uid) return;
  const mine = ++token;
  clearTimers();
  mode = 'account'; user = uid; ready = false; data = emptySchedule(); rev = 0; pushedRev = 0;
  syncState = adapter ? 'saving' : 'local'; syncedAt = 0;
  emit();
  const d = await disk();
  let local = null as ReturnType<typeof parseLocal>;
  try { local = parseLocal(await d.getItem(accountKey(uid))); } catch {}
  if (mine !== token) return;
  if (local) {
    data = local.data; rev = local.rev; pushedRev = Math.min(local.pushed, local.rev);
    ready = true; emit();
    void remindersAfterChange();
    syncSoon();
    return;
  }

  // First time this account is on this device.
  // 1) An old copy from before accounts: the first account to open the app after the update takes it, once.
  let legacy: ScheduleData | null = null;
  try { legacy = parseLocal(await d.getItem(LEGACY_KEY))?.data ?? null; } catch {}
  if (mine !== token) return;
  // 2) The account's own saved schedule (waits up to 4 seconds, so a phone that already has one online does not
  //    first show the "When do you sleep?" question).
  let remote: ScheduleData | null = null;
  let asked = false;
  if (adapter) {
    try {
      const row = await withTimeout(adapter.fetch(uid), 4000);
      asked = true;
      remote = row ? normalizeSchedule(row.data) : null;
    } catch {}
  }
  if (mine !== token) return;
  const takeLegacy = !!legacy && !isBlankSchedule(legacy) && !(asked && remote && !isBlankSchedule(remote));
  let start: ScheduleData = remote ?? emptySchedule();
  if (takeLegacy && legacy) start = remote ? mergeSchedules(stampAll(legacy, Date.now()), remote) : stampAll(legacy, Date.now());
  data = start;
  rev = isBlankSchedule(data) ? 0 : 1;
  pushedRev = remote && sameSchedule(data, remote) ? rev : 0;
  if (isBlankSchedule(data)) pushedRev = 0;
  ready = true; emit();
  void persist();
  if (legacy) { try { await d.removeItem(LEGACY_KEY); } catch {} }      // taken or dropped: the next account must not get it
  void remindersAfterChange();
  syncSoon();
}

/** No account at all (the website preview): one plain copy on this device, never sent anywhere. */
export async function bindScheduleDevice(): Promise<void> {
  if (mode === 'device') return;
  const mine = ++token;
  clearTimers();
  mode = 'device'; user = null; ready = false; data = emptySchedule(); rev = 0; pushedRev = 0;
  syncState = 'local'; syncedAt = 0;
  emit();
  let local = null as ReturnType<typeof parseLocal>;
  try { local = parseLocal(await (await disk()).getItem(LEGACY_KEY)); } catch {}
  if (mine !== token) return;
  if (local) { data = local.data; rev = local.rev; }
  ready = true; emit();
  void remindersAfterChange();
}

async function leave(removeLocal: boolean): Promise<void> {
  if (mode === 'none') return;
  const key = keyOf();
  const keep = isDirty() && !removeLocal;               // a change that never reached the account stays on the phone
  const wasAccount = mode === 'account';
  ++token;
  clearTimers();
  mode = 'none'; user = null; ready = false; data = emptySchedule(); rev = 0; pushedRev = 0;
  syncState = 'local'; syncedAt = 0;
  emit();
  try { await writing; } catch {}
  if (key && wasAccount && !keep) { try { await (await disk()).removeItem(key); } catch {} }
  void remindersFor([], []);                            // the old account's reminders must not keep firing
  void import('../utils/scheduleFocus').then(m => m.discardScheduleFocus()).catch(() => {});   // and its counted time stays with it
}

/** Signed out: nothing of the account stays in view (or on the phone, once it is all saved online). */
export const unbindSchedule = (): Promise<void> => leave(false);
/** Account deleted: nothing stays, saved or not. */
export const discardSchedule = (): Promise<void> => leave(true);

// ── for tests ──
export function __configureScheduleStore(h: { storage?: KeyValueStorage | null; adapter?: CloudAdapter | null; reminders?: typeof reminders }): void {
  if (h.storage !== undefined) storage = h.storage;
  if (h.adapter !== undefined) adapter = h.adapter;
  if (h.reminders !== undefined) reminders = h.reminders;
}
export async function __resetScheduleStore(): Promise<void> {
  ++token;
  clearTimers();
  mode = 'none'; user = null; data = emptySchedule(); ready = false; rev = 0; pushedRev = 0; syncing = null; again = false;
  try { await writing; } catch {}
  writing = Promise.resolve();
  emit();
}
export const __isDirty = isDirty;
export const getSyncStatus = (): { state: SyncState; at: number } => ({ state: syncState, at: syncedAt });
