// SWITCHED OFF on 28 Nov 2026 (owner's decision): a 7 Day Lock In no longer gives
// free hours anywhere. It is shown on the leaderboard as a badge instead (flame,
// "LOCKED IN", Hall of Fame only; see supabase/migrations/20261128_lockin_badge.sql
// and LeaderboardCard). The code below is kept, behind LOCK_IN_CREDIT_ENABLED, in
// case the rule changes back; credit already stored on a phone stays untouched
// and is simply not counted.
//
// Leaderboard time for a running 7 Day Lock In, for people who also use TINT's
// tasks and Focus tab (regular accounts).
//
// While a Lock In runs, every day of it counts as 12 hours of focus time on
// the leaderboard (84 hours for the full week), earned as the time passes.
// It stops adding the moment the Lock In is left or ends; what was already
// earned stays (a Lock In that was left still counts up to the moment it was
// left).
//
// It is worked out for every signed-in account, including one made through the
// Lock In button only (no exams, no tasks yet), and kept on the phone. Such an
// account is not on the leaderboard, so nothing is sent for it; the moment it
// becomes a regular TINT account, the time already earned goes to the
// leaderboard with it (see AppNavigator).
//
// The credit is kept apart from the person's own focus log (the Today screen,
// flame and Progress are not changed by it). It is added in only when the log
// is sent to the leaderboard (see syncFocusLog) and when the person's own row
// is shown on it. Entries are stored one per calendar day, and an entry never
// goes down, so repeating the calculation is always safe.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FocusLogEntry } from './focusLog';
import { loadLocalChallenge, serverNow } from './challenge';

/** Off: Lock In time is not counted as focus time anywhere (see the note on top). */
export const LOCK_IN_CREDIT_ENABLED = false;

const KEY = 'tint_lockin_credit_v1';
const PREFIX = 'lockin-';
/** 12 hours a day. */
export const CREDIT_MINS_PER_DAY = 12 * 60;

export function isCreditEntry(e: FocusLogEntry): boolean {
  return !!e.sessionId && e.sessionId.startsWith(PREFIX);
}

export async function loadLockInCredit(): Promise<FocusLogEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

async function saveCredit(list: FocusLogEntry[]): Promise<void> {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(list)); } catch {}
}

export async function clearLockInCredit(): Promise<void> {
  try { await AsyncStorage.removeItem(KEY); } catch {}
}

/** All Lock In credit earned so far, in minutes. Added to the lifetime totals so
 *  Progress, Focus and the Hall of Fame agree with each other. */
export async function lockInCreditTotalMins(): Promise<number> {
  if (!LOCK_IN_CREDIT_ENABLED) return 0;
  const credit = await loadLockInCredit();
  return credit.reduce((sum, e) => sum + (Number.isFinite(e.mins) ? e.mins : 0), 0);
}

/** The person's own log plus the Lock In credit (for the leaderboard only). */
export async function withLockInCredit(log: FocusLogEntry[]): Promise<FocusLogEntry[]> {
  if (!LOCK_IN_CREDIT_ENABLED) return log.filter(e => !isCreditEntry(e));
  const credit = await loadLockInCredit();
  if (credit.length === 0) return log.filter(e => !isCreditEntry(e));
  return [...log.filter(e => !isCreditEntry(e)), ...credit];
}

/** A log restored from the account on this or another phone: keeps the credit
 *  entries in the credit store (never lowering any) and returns the rest. */
export async function splitRestoredLog(log: FocusLogEntry[]): Promise<FocusLogEntry[]> {
  const fromServer = log.filter(isCreditEntry);
  if (fromServer.length > 0) await mergeCredit(fromServer);
  return log.filter(e => !isCreditEntry(e));
}

async function mergeCredit(entries: FocusLogEntry[]): Promise<boolean> {
  const current = await loadLockInCredit();
  const byId = new Map(current.map(e => [e.sessionId as string, e]));
  let changed = false;
  for (const e of entries) {
    const id = e.sessionId as string;
    const old = byId.get(id);
    if (!old || e.mins > old.mins + 1e-6) { byId.set(id, e); changed = true; }
  }
  if (changed) await saveCredit([...byId.values()]);
  return changed;
}

/** Works out the credit earned so far by the Lock In saved on this phone and
 *  stores it. Returns true when something new was added. */
export async function updateLockInCredit(): Promise<boolean> {
  if (!LOCK_IN_CREDIT_ENABLED) return false;
  const local = await loadLocalChallenge().catch(() => null);
  if (!local || local.startAtMs === null) return false;
  // Still in the lobby: nothing earned yet.
  if (local.status !== 'active' && local.status !== 'done' && local.status !== 'quit') return false;
  const now = serverNow();
  const end = local.endAtMs ?? local.startAtMs + local.days * 86_400_000;
  let bound = Math.min(now, end);
  if (local.status === 'quit') {
    // Counts up to the moment it was left. A Lock In left before that moment was
    // saved (or on another phone) falls back to the days fully completed.
    const leftAt = local.quitAtMs
      ?? (local.quitDay ? local.startAtMs + (local.quitDay - 1) * 86_400_000 : local.startAtMs);
    bound = Math.min(bound, leftAt);
  }
  if (bound <= local.startAtMs) return false;

  const perMs = CREDIT_MINS_PER_DAY / 86_400_000;
  const entries: FocusLogEntry[] = [];
  let cursor = local.startAtMs;
  while (cursor < bound && entries.length < 12) {
    const midnight = new Date(cursor);
    midnight.setHours(24, 0, 0, 0);
    const segEnd = Math.min(midnight.getTime(), bound);
    const day = new Date(cursor);
    const stamp = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
    entries.push({
      date: day.toDateString(),
      mins: (segEnd - cursor) * perMs,
      timestamp: new Date(cursor).toISOString(),
      sessionId: `${PREFIX}${local.id}-${stamp}`,
    });
    cursor = segEnd;
  }
  return mergeCredit(entries);
}
