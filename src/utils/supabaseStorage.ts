import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { AppState, UserProfile, computeLifetimeConsistency } from './storage';
import { FocusLogEntry, computeFocusStats, loadFocusLog, saveFocusLog, saveBestFlameMins, bestSingleDayMinutes } from './focusLog';
import { withLockInCredit, splitRestoredLog } from './lockInCredit';
import { saveDistractionLog } from './distractionLog';

// ── Types for the user_data row ──────────────────────────────────────────────
interface UserDataRow {
  id: string;
  email: string;
  name: string;
  avatar: string;
  exams: string[];
  streak: number;
  longest_streak: number;
  last_active_date: string | null;
  total_tasks_completed: number;
  history: AppState['history'];
  today_tasks: unknown;
  today_tasks_date: string | null;
  daily_focus_goal_mins: number | null;
  focus_log?: FocusLogEntry[];
  focus_today_mins?: number;
  focus_week_mins?: number;
  focus_alltime_mins?: number;
  /** In a running 7 Day Lock In (leaderboard_view / friends_leaderboard, after 20261128_lockin_badge.sql). */
  lockin_active?: boolean;
  future_goal_text?: string | null;
  future_goal_date?: string | null;
  class_twelve_stream?: string | null;
}

// The database refuses a name over 40 characters and an email over 254 (see
// supabase/migrations/20261014_input_limits.sql). A refused save used to fail
// silently and leave the account with no profile, so cut to fit first.
export const MAX_NAME_LENGTH = 24; // what the Profile screen allows
const DB_NAME_LIMIT = 40;
export function clampName(name: string | null | undefined, max = MAX_NAME_LENGTH): string {
  return (name ?? '').trim().slice(0, max);
}

// ── Save a brand-new user to Supabase (upsert) ───────────────────────────────
// Called fire-and-forget right after onboarding completes, so a transient
// network blip at that exact moment used to leave the row permanently
// missing — every later sync (syncAppStateToSupabase) only UPDATEs an
// existing row, it never creates one, so the account would silently never
// appear on the leaderboard or be findable by email, with no obvious cause.
// A few retries with a short backoff covers the common transient case
// without blocking onboarding on a slow/flaky connection.
export async function saveNewUserToSupabase(
  userId: string,
  email: string,
  profile: Omit<UserProfile, 'email'>,
  attempt = 1
): Promise<{ success: boolean; error?: string }> {
  try {
    const row: Partial<UserDataRow> = {
      id: userId,
      email: (email ?? '').slice(0, 254),
      name: clampName(profile.name, DB_NAME_LIMIT),
      avatar: profile.avatar,
      exams: profile.examTypes,
      streak: 0,
      longest_streak: 0,
      last_active_date: null,
      total_tasks_completed: 0,
      history: [],
      today_tasks: null,
      today_tasks_date: null,
      daily_focus_goal_mins: profile.dailyFocusGoalMins,
      future_goal_text: profile.futureGoal?.text ?? null,
      future_goal_date: profile.futureGoal?.targetDate ?? null,
      class_twelve_stream: profile.classTwelveStream ?? null,
    };

    const { error } = await supabase
      .from('user_data')
      .upsert(row, { onConflict: 'id' });

    if (error) {
      console.error('[supabaseStorage] saveNewUserToSupabase error:', error.message);
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, 1500 * attempt));
        return saveNewUserToSupabase(userId, email, profile, attempt + 1);
      }
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    console.error('[supabaseStorage] saveNewUserToSupabase exception:', err);
    if (attempt < 3) {
      await new Promise(r => setTimeout(r, 1500 * attempt));
      return saveNewUserToSupabase(userId, email, profile, attempt + 1);
    }
    return { success: false, error: err?.message ?? 'Unknown error' };
  }
}

// ── Create the profile row ONLY if there is none ────────────────────────────
// Used when the phone already has this account's data but the cloud has no
// row. Unlike saveNewUserToSupabase (an upsert that resets streak/history and
// is meant for brand-new signups) this never overwrites an existing row, and
// it carries the phone's real streak, history and email up with it.
export async function createProfileIfMissing(
  userId: string,
  profile: UserProfile,
  state: AppState,
): Promise<{ success: boolean; error?: string }> {
  try {
    const row: Partial<UserDataRow> = {
      id: userId,
      email: (profile.email ?? '').slice(0, 254),
      name: clampName(profile.name, DB_NAME_LIMIT),
      avatar: profile.avatar,
      exams: profile.examTypes,
      streak: state.streak ?? 0,
      longest_streak: state.longestStreak ?? 0,
      last_active_date: state.lastActiveDate ?? null,
      total_tasks_completed: state.totalTasksCompleted ?? 0,
      history: state.history ?? [],
      daily_focus_goal_mins: profile.dailyFocusGoalMins,
      future_goal_text: profile.futureGoal?.text ?? null,
      future_goal_date: profile.futureGoal?.targetDate ?? null,
      class_twelve_stream: profile.classTwelveStream ?? null,
    };
    const { error } = await supabase
      .from('user_data')
      .upsert(row, { onConflict: 'id', ignoreDuplicates: true });
    if (error) {
      console.error('[supabaseStorage] createProfileIfMissing error:', error.message);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    console.error('[supabaseStorage] createProfileIfMissing exception:', err);
    return { success: false, error: err?.message ?? 'Unknown error' };
  }
}

// ── Load a user's AppState from Supabase, also cache to AsyncStorage ─────────
// lastLoadError is set only on a genuine failure (network, RLS, etc.) — never
// for "no such row", so callers can tell "this account really has no
// profile yet" apart from "the read itself broke," which otherwise look
// identical (both just resolve to null) and were impossible to tell apart
// from a release build with no visible logs.
export let lastLoadUserError: string | null = null;

// The three answers a profile load can give. "none" is ONLY a definite "this
// account has no profile row". Everything that went wrong (network, timeout,
// permissions, server) is "error" -- callers must never treat it like "none",
// because that sent real returning users back through onboarding and let the
// app overwrite their saved profile.
export type LoadUserOutcome =
  | { kind: 'found'; state: AppState }
  | { kind: 'none' }
  | { kind: 'error'; message: string };

// Old-style wrapper kept for callers that only want the state or null.
export async function loadUserFromSupabase(userId: string, resetLocalLogs = false): Promise<AppState | null> {
  const outcome = await loadUserOutcome(userId, resetLocalLogs);
  lastLoadUserError = outcome.kind === 'error' ? outcome.message : null;
  return outcome.kind === 'found' ? outcome.state : null;
}

// resetLocalLogs: true for an explicit login into an (possibly different)
// existing account — local storage isn't namespaced per-account, so
// whatever another account left in tint_focus_log/tint_distraction_log on
// this device would otherwise silently blend into this account's numbers
// the next time a session completes (loadFocusLog() just reads local
// storage unconditionally). false for the boot-time "resume the same
// already-logged-in account" path, where local can legitimately be a
// session or two ahead of the last successful (fire-and-forget) sync and
// overwriting it with the older remote copy would lose real data.
export async function loadUserOutcome(userId: string, resetLocalLogs = false, attempt = 1): Promise<LoadUserOutcome> {
  try {
    const { data, error } = await supabase
      .from('user_data')
      .select('*')
      .eq('id', userId)
      .single();

    if (error || !data) {
      if (error?.code === 'PGRST116') {
        // No rows found — a real, immediate answer ("this account has no
        // profile"), not a failure. Never worth retrying.
        return { kind: 'none' };
      }
      // Every write in this file retries a couple of times on a transient
      // failure (saveNewUserToSupabase, syncFocusLog below) — this read
      // never did, despite deciding something far more consequential: boot
      // treats "couldn't load this account's data" identically to "this
      // account genuinely has none," and silently sends a real returning
      // user through onboarding again over what might be one dropped
      // request. Same retry pattern as the writes below.
      console.error('[supabaseStorage] loadUserOutcome error:', error?.message);
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, 1500 * attempt));
        return loadUserOutcome(userId, resetLocalLogs, attempt + 1);
      }
      return { kind: 'error', message: error?.message ?? 'Unknown error' };
    }

    const row = data as UserDataRow;

    const userProfile: UserProfile = {
      name: row.name ?? '',
      email: row.email ?? '',
      examTypes: Array.isArray(row.exams) ? row.exams : [],
      avatar: row.avatar ?? 'star',
      createdAt: new Date().toISOString(),
      dailyFocusGoalMins: row.daily_focus_goal_mins ?? 60,
      futureGoal: row.future_goal_text && row.future_goal_date
        ? { text: row.future_goal_text, targetDate: row.future_goal_date }
        : null,
      classTwelveStream: (row.class_twelve_stream as UserProfile['classTwelveStream']) ?? undefined,
    };

    const appState: AppState = {
      user: userProfile,
      streak: row.streak ?? 0,
      longestStreak: row.longest_streak ?? 0,
      lastActiveDate: row.last_active_date ?? null,
      history: Array.isArray(row.history) ? row.history : [],
      totalTasksCompleted: row.total_tasks_completed ?? 0,
    };

    // Cache to AsyncStorage for offline fallback
    try {
      await AsyncStorage.setItem('tint_user', JSON.stringify(userProfile));
      await AsyncStorage.setItem('tint_app_state', JSON.stringify(appState));
    } catch (cacheErr) {
      console.warn('[supabaseStorage] Failed to cache to AsyncStorage:', cacheErr);
    }

    if (resetLocalLogs) {
      // This account's own synced history replaces whatever's local —
      // never merged/appended, since a previous account's leftover entries
      // must not survive into this login. No remote copy of the
      // distraction log exists (it's on-device only), so it just resets.
      // The 7 Day Lock In credit inside it is kept apart (see lockInCredit.ts).
      const restoredLog = await splitRestoredLog(Array.isArray(row.focus_log) ? row.focus_log : []);
      await saveFocusLog(restoredLog);
      await saveDistractionLog([]);
      // Re-derived from the account's own restored history rather than
      // zeroed -- zeroing would undo the home flame's carry-over floor the
      // moment someone logs into an existing account on a new/cleared
      // device, which is exactly the case this is meant to still work for.
      await saveBestFlameMins(bestSingleDayMinutes(restoredLog));
    }

    return { kind: 'found', state: appState };
  } catch (err: any) {
    console.error('[supabaseStorage] loadUserOutcome exception:', err);
    if (attempt < 3) {
      await new Promise(r => setTimeout(r, 1500 * attempt));
      return loadUserOutcome(userId, resetLocalLogs, attempt + 1);
    }
    return { kind: 'error', message: err?.message ?? 'Unknown error' };
  }
}

// ── Sync the current AppState to Supabase (update existing row) ──────────────
export async function syncAppStateToSupabase(
  userId: string,
  appState: AppState
): Promise<void> {
  try {
    const updates: Partial<UserDataRow> = {
      streak: appState.streak,
      longest_streak: appState.longestStreak,
      last_active_date: appState.lastActiveDate,
      total_tasks_completed: appState.totalTasksCompleted,
      history: appState.history,
    };

    if (appState.user) {
      updates.name = clampName(appState.user.name, DB_NAME_LIMIT);
      updates.avatar = appState.user.avatar;
      updates.exams = appState.user.examTypes;
      updates.daily_focus_goal_mins = appState.user.dailyFocusGoalMins;
      if (appState.user.futureGoal !== undefined) {
        updates.future_goal_text = appState.user.futureGoal?.text ?? null;
        updates.future_goal_date = appState.user.futureGoal?.targetDate ?? null;
      }
      updates.class_twelve_stream = appState.user.classTwelveStream ?? null;
    }

    const { error } = await supabase
      .from('user_data')
      .update(updates)
      .eq('id', userId);

    if (error) {
      console.error('[supabaseStorage] syncAppStateToSupabase error:', error.message);
    }
  } catch (err) {
    console.error('[supabaseStorage] syncAppStateToSupabase exception:', err);
  }
}

// ── Sync the focus log to Supabase (update existing row's focus_log jsonb) ──
// Fire-and-forget from every call site, so a transient failure here used to
// just get logged and dropped — the leaderboard would then keep showing
// whatever the last *successful* sync pushed, indefinitely, with nothing to
// ever retry it. That's indistinguishable from "the leaderboard doesn't
// work" for anyone whose connection hiccups right as a session ends. A few
// retries with backoff, same pattern as saveNewUserToSupabase, covers the
// common transient case.
// The person's time zone (e.g. "Asia/Kolkata"), so the server can work out
// "today" and "this week" on their own calendar. Needs the user_data.tz column
// from supabase/migrations/20261126_server_side_stats.sql; until that has been
// run, the update is retried without it so syncing keeps working.
const TZ_SYNCED_KEY = 'tint_tz_synced';
let tzColumnMissing = false;
function deviceTimeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}
function isMissingTzColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'PGRST204' || error.code === '42703'
    || (/\btz\b/.test(error.message ?? '') && /column/i.test(error.message ?? ''));
}

export async function syncTimezone(userId: string): Promise<void> {
  const tz = deviceTimeZone();
  if (!tz || tzColumnMissing) return;
  try {
    const stamp = `${userId}:${tz}`;
    if ((await AsyncStorage.getItem(TZ_SYNCED_KEY)) === stamp) return;
    const { error } = await supabase.from('user_data').update({ tz }).eq('id', userId);
    if (error) {
      if (isMissingTzColumn(error)) tzColumnMissing = true;
      return;
    }
    await AsyncStorage.setItem(TZ_SYNCED_KEY, stamp);
  } catch {}
}

// A focus-log sync that failed even after its retries is remembered here, so
// it is tried again the next time the app is open instead of staying wrong on
// everyone else's leaderboard until the next session happens to finish.
const FOCUS_SYNC_PENDING_KEY = 'tint_focus_sync_pending';
async function setFocusSyncPending(pending: boolean): Promise<void> {
  try {
    if (pending) await AsyncStorage.setItem(FOCUS_SYNC_PENDING_KEY, '1');
    else await AsyncStorage.removeItem(FOCUS_SYNC_PENDING_KEY);
  } catch {}
}
/** Says "the leaderboard is behind": the app sends the focus log again on its next check (every two minutes, and whenever it
 *  comes back or the screen changes). Used when a session ended but could not be sent right then (no account loaded yet). */
export async function markFocusSyncPending(): Promise<void> {
  await setFocusSyncPending(true);
}
export async function isFocusSyncPending(): Promise<boolean> {
  try { return (await AsyncStorage.getItem(FOCUS_SYNC_PENDING_KEY)) === '1'; } catch { return false; }
}
/** Sends the focus log again if the last sync failed. Returns true if it tried. */
export async function retryPendingFocusSync(userId: string): Promise<boolean> {
  if (!(await isFocusSyncPending())) return false;
  await syncFocusLog(userId);
  return true;
}

// One send at a time, always with the newest log on the phone. Two sends at once (the timer finishing and the
// two-minute check) could land in the wrong order and leave an older total on the leaderboard.
let sendQueue: Promise<void> = Promise.resolve();
export function syncFocusLog(userId: string, _log?: FocusLogEntry[]): Promise<void> {
  const run = sendQueue.then(async () => sendFocusLog(userId, await loadFocusLog()));
  sendQueue = run.catch(() => {});
  return run;
}

async function sendFocusLog(
  userId: string,
  ownLog: FocusLogEntry[],
  attempt = 1
): Promise<void> {
  try {
    // The leaderboard also gets the 7 Day Lock In credit (12 hours a day while
    // one runs, for regular accounts). It is added here, at send time, so the
    // person's own log stays exactly what they focused.
    const focusLog = await withLockInCredit(ownLog);
    // Rollups for the public leaderboard (see focus_today/week/alltime_mins
    // in schema.sql) — recomputed here rather than trusted from elsewhere
    // since this is the one place the full log is already at hand.
    const stats = computeFocusStats(focusLog);
    const updates: Record<string, unknown> = {
      focus_log: focusLog,
      focus_today_mins: stats.today,
      focus_week_mins: stats.week,
      focus_alltime_mins: stats.allTime,
    };
    const tz = tzColumnMissing ? null : deviceTimeZone();
    if (tz) updates.tz = tz;
    let { error } = await supabase.from('user_data').update(updates).eq('id', userId);
    if (error && tz && isMissingTzColumn(error)) {
      tzColumnMissing = true;
      delete updates.tz;
      ({ error } = await supabase.from('user_data').update(updates).eq('id', userId));
    }

    if (error) {
      console.error('[supabaseStorage] syncFocusLog error:', error.message);
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, 1500 * attempt));
        return sendFocusLog(userId, ownLog, attempt + 1);
      }
      await setFocusSyncPending(true);
      return;
    }
    await setFocusSyncPending(false);
  } catch (err) {
    console.error('[supabaseStorage] syncFocusLog exception:', err);
    if (attempt < 3) {
      await new Promise(r => setTimeout(r, 1500 * attempt));
      return sendFocusLog(userId, ownLog, attempt + 1);
    }
    await setFocusSyncPending(true);
  }
}

// ── Leaderboard: every user's public-facing row ──────────────────────────────
export interface CloudLeaderboardRow {
  id: string;
  name: string;
  avatar: string;
  exams: string[];
  streak: number;
  consistency: number;
  tasksCompleted: number;
  focusTodayMins: number;
  focusWeekMins: number;
  focusAllTimeMins: number;
  /** In a running 7 Day Lock In right now (false until the SQL in 20261128_lockin_badge.sql is run). */
  lockinActive: boolean;
}

function toLeaderboardRow(row: UserDataRow): CloudLeaderboardRow {
  return {
    id: row.id,
    name: row.name || 'Anonymous',
    avatar: row.avatar || 'star',
    exams: Array.isArray(row.exams) ? row.exams : [],
    streak: row.streak ?? 0,
    consistency: computeLifetimeConsistency(Array.isArray(row.history) ? row.history : []),
    tasksCompleted: row.total_tasks_completed ?? 0,
    focusTodayMins: row.focus_today_mins ?? 0,
    focusWeekMins: row.focus_week_mins ?? 0,
    focusAllTimeMins: row.focus_alltime_mins ?? 0,
    lockinActive: row.lockin_active === true,
  };
}

// The top 100 by the time the person is looking at (today, this week or all
// time), optionally only people studying one exam. It used to be the top 100
// by streak, so someone with a low streak but lots of hours never showed up.
export async function loadLeaderboard(
  period: 'today' | 'week' | 'overall' = 'overall',
  exam?: string,
): Promise<CloudLeaderboardRow[]> {
  try {
    const sortColumn = period === 'today' ? 'focus_today_mins'
      : period === 'week' ? 'focus_week_mins' : 'focus_alltime_mins';
    // leaderboard_view (see supabase/schema.sql) exposes only public-safe
    // columns — never query user_data directly here, since RLS restricts
    // that table to the owning user's own row.
    const columns = 'id, name, avatar, exams, streak, history, total_tasks_completed, focus_today_mins, focus_week_mins, focus_alltime_mins';
    const base = (cols: string) => {
      let query = supabase.from('leaderboard_view').select(cols);
      if (exam) query = query.contains('exams', [exam]);
      return query;
    };
    // Ranked players: everyone NOT in a running 7 Day Lock In. People in one are
    // shown only in the Hall of Fame (below), as "LOCKED IN" instead of hours.
    let ranked = await base(`${columns}, lockin_active`)
      .eq('lockin_active', false)
      .order(sortColumn, { ascending: false })
      .order('streak', { ascending: false })
      .limit(100);
    let lockinColumn = true;
    if (ranked.error && isMissingLockinColumn(ranked.error)) {
      // The database has not had 20261128_lockin_badge.sql run yet: the old list, nobody flagged.
      lockinColumn = false;
      ranked = await base(columns)
        .order(sortColumn, { ascending: false })
        .order('streak', { ascending: false })
        .limit(100);
    }
    if (ranked.error || !ranked.data) {
      if (ranked.error) console.error('[supabaseStorage] loadLeaderboard error:', ranked.error.message);
      return [];
    }
    const rows = (ranked.data as unknown as UserDataRow[]).map(toLeaderboardRow);

    if (period === 'overall' && lockinColumn) {
      const locked = await base(`${columns}, lockin_active`)
        .eq('lockin_active', true)
        .order('name', { ascending: true })
        .limit(100);
      if (locked.error) console.error('[supabaseStorage] loadLeaderboard (Lock In) error:', locked.error.message);
      else rows.push(...((locked.data ?? []) as unknown as UserDataRow[]).map(toLeaderboardRow));
    }
    return rows;
  } catch (err) {
    console.error('[supabaseStorage] loadLeaderboard exception:', err);
    return [];
  }
}

function isMissingLockinColumn(error: { code?: string; message?: string }): boolean {
  return error.code === '42703' || /lockin_active/.test(error.message ?? '');
}

// ── Friends ───────────────────────────────────────────────────────────────
export interface FriendRequestRow {
  id: string;
  fromUser: string;
  toUser: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
  /** Only populated by loadIncomingRequests (needs a second lookup against
   *  leaderboard_view for the sender's public-safe info) — never set on
   *  outgoing requests, which don't need it. */
  fromName?: string;
  fromAvatar?: string;
}

interface RawFriendRequestRow {
  id: string;
  from_user: string;
  to_user: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
}

function toFriendRequest(row: RawFriendRequestRow): FriendRequestRow {
  return { id: row.id, fromUser: row.from_user, toUser: row.to_user, status: row.status, createdAt: row.created_at };
}

export async function sendFriendRequest(fromUserId: string, toUserId: string): Promise<{ error?: string }> {
  try {
    const { error } = await supabase
      .from('friend_requests')
      .insert({ from_user: fromUserId, to_user: toUserId });
    if (error) {
      console.error('[supabaseStorage] sendFriendRequest error:', error.message);
      return { error: error.message };
    }
    return {};
  } catch (err) {
    console.error('[supabaseStorage] sendFriendRequest exception:', err);
    return { error: 'Something went wrong.' };
  }
}

export async function respondToFriendRequest(requestId: string, accept: boolean): Promise<void> {
  try {
    const { error } = await supabase
      .from('friend_requests')
      .update({ status: accept ? 'accepted' : 'declined', responded_at: new Date().toISOString() })
      .eq('id', requestId);
    if (error) console.error('[supabaseStorage] respondToFriendRequest error:', error.message);
  } catch (err) {
    console.error('[supabaseStorage] respondToFriendRequest exception:', err);
  }
}

export async function cancelFriendRequest(requestId: string): Promise<void> {
  try {
    const { error } = await supabase.from('friend_requests').delete().eq('id', requestId);
    if (error) console.error('[supabaseStorage] cancelFriendRequest error:', error.message);
  } catch (err) {
    console.error('[supabaseStorage] cancelFriendRequest exception:', err);
  }
}

// Pending requests sent TO this user (need a response) — enriched with the
// sender's name/avatar via a second lookup against leaderboard_view (the
// same public-safe columns already exposed there), since friend_requests
// itself only stores the sender's id and RLS on user_data blocks reading
// anyone else's row directly.
export async function loadIncomingRequests(userId: string): Promise<FriendRequestRow[]> {
  try {
    const { data, error } = await supabase
      .from('friend_requests')
      .select('*')
      .eq('to_user', userId)
      .eq('status', 'pending');
    if (error || !data) {
      if (error) console.error('[supabaseStorage] loadIncomingRequests error:', error.message);
      return [];
    }
    const rows = (data as RawFriendRequestRow[]).map(toFriendRequest);
    if (rows.length === 0) return rows;

    const { data: senders } = await supabase
      .from('leaderboard_view')
      .select('id, name, avatar')
      .in('id', rows.map(r => r.fromUser));
    const senderMap = new Map((senders ?? []).map((s: any) => [s.id, s]));
    return rows.map(r => {
      const sender = senderMap.get(r.fromUser);
      return { ...r, fromName: sender?.name || 'Someone', fromAvatar: sender?.avatar || 'star' };
    });
  } catch (err) {
    console.error('[supabaseStorage] loadIncomingRequests exception:', err);
    return [];
  }
}

// Cheap count-only version (no sender-name join) for a lightweight
// notification badge — polled periodically from Today, so it shouldn't
// carry the extra leaderboard_view lookup loadIncomingRequests needs.
export async function countIncomingRequests(userId: string): Promise<number> {
  try {
    const { count, error } = await supabase
      .from('friend_requests')
      .select('id', { count: 'exact', head: true })
      .eq('to_user', userId)
      .eq('status', 'pending');
    if (error) {
      console.error('[supabaseStorage] countIncomingRequests error:', error.message);
      return 0;
    }
    return count ?? 0;
  } catch (err) {
    console.error('[supabaseStorage] countIncomingRequests exception:', err);
    return 0;
  }
}

// Requests this user sent that are still pending (shown as "Requested").
export async function loadOutgoingRequests(userId: string): Promise<FriendRequestRow[]> {
  try {
    const { data, error } = await supabase
      .from('friend_requests')
      .select('*')
      .eq('from_user', userId)
      .eq('status', 'pending');
    if (error || !data) {
      if (error) console.error('[supabaseStorage] loadOutgoingRequests error:', error.message);
      return [];
    }
    return (data as RawFriendRequestRow[]).map(toFriendRequest);
  } catch (err) {
    console.error('[supabaseStorage] loadOutgoingRequests exception:', err);
    return [];
  }
}

// Friends-only leaderboard via the friends_leaderboard() SQL function —
// scoped to the caller's own accepted friendships, no userId param needed
// since it reads auth.uid() on the database side.
export async function loadFriendsLeaderboard(): Promise<CloudLeaderboardRow[]> {
  try {
    const { data, error } = await supabase.rpc('friends_leaderboard');
    if (error || !data) {
      if (error) console.error('[supabaseStorage] loadFriendsLeaderboard error:', error.message);
      return [];
    }
    return (data as UserDataRow[]).map(toLeaderboardRow);
  } catch (err) {
    console.error('[supabaseStorage] loadFriendsLeaderboard exception:', err);
    return [];
  }
}

// Exact-match "add a friend" lookup by email — display names aren't
// unique, so email is the only reliable way to find one specific person.
// Backed by a security-definer RPC (find_user_by_email in schema.sql) that
// never returns anyone's email back, including on a hit — only the same
// public-safe fields the leaderboard already exposes.
export async function findUserByEmail(email: string): Promise<CloudLeaderboardRow | null> {
  const trimmed = email.trim();
  if (!trimmed) return null;
  try {
    const { data, error } = await supabase.rpc('find_user_by_email', { p_email: trimmed });
    if (error || !data || data.length === 0) {
      if (error) console.error('[supabaseStorage] findUserByEmail error:', error.message);
      return null;
    }
    return toLeaderboardRow(data[0] as UserDataRow);
  } catch (err) {
    console.error('[supabaseStorage] findUserByEmail exception:', err);
    return null;
  }
}

// Unfriend — deletes the accepted request row in whichever direction it was
// originally sent. RLS's delete policy already permits either side of a
// friendship to do this (auth.uid() = from_user or to_user).
export async function removeFriend(userId: string, friendId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('friend_requests')
      .delete()
      .eq('status', 'accepted')
      .or(`and(from_user.eq.${userId},to_user.eq.${friendId}),and(from_user.eq.${friendId},to_user.eq.${userId})`);
    if (error) console.error('[supabaseStorage] removeFriend error:', error.message);
  } catch (err) {
    console.error('[supabaseStorage] removeFriend exception:', err);
  }
}
