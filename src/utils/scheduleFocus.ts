// The time the schedule really blocked, and the "did you do it?" tick that turns it into focus time.
//
// The phone's blocking service counts, per Work block, the time its chosen apps were really being blocked. When the block
// is over the person ticks it, and only then it becomes ONE focus session in the focus log, so it counts everywhere a
// focus session does: Today, the flame, Insights and the leaderboard (the log is what is sent there).
// Rules: src/schedule/ticks.ts and src/schedule/focusImport.ts.

import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TintAppBlocker from 'tint-app-blocker';
import { isNativeBlockingAvailable } from './appBlocking';
import { loadFocusLog, saveFocusLog } from './focusLog';
import { mergeScheduleFocus } from '../schedule/focusImport';
import { parseBlocks, pendingTicks, pruneKeys, tickedMs, type PendingTick } from '../schedule/ticks';

const KEY = 'tint_sched_ticks_v1';
type Answers = { ticked: string[]; skipped: string[] };

async function loadAnswers(): Promise<Answers> {
  try {
    const raw = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}');
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    return { ticked: list(raw.ticked), skipped: list(raw.skipped) };
  } catch {
    return { ticked: [], skipped: [] };
  }
}
async function saveAnswers(a: Answers): Promise<void> {
  const now = Date.now();
  try { await AsyncStorage.setItem(KEY, JSON.stringify({ ticked: pruneKeys(a.ticked, now), skipped: pruneKeys(a.skipped, now) })); } catch {}
}

const listeners = new Set<() => void>();
const changed = () => listeners.forEach(fn => fn());

// Who wants to know that an answer was given (the app sends the focus log to the leaderboard at once).
const answerListeners = new Set<() => void>();
export function subscribeScheduleAnswers(fn: () => void): () => void {
  answerListeners.add(fn);
  return () => { answerListeners.delete(fn); };
}

function readBlocks() {
  return isNativeBlockingAvailable() ? parseBlocks(TintAppBlocker.getScheduleFocusBlocks()) : {};
}

/** Blocks waiting for "did you do it?". */
export async function loadPendingTicks(nowMs = Date.now()): Promise<PendingTick[]> {
  const a = await loadAnswers();
  return pendingTicks(readBlocks(), new Set(a.ticked), new Set(a.skipped), nowMs);
}

/** Adds the ticked blocks to the focus log (one session per block; importing again never doubles it). Returns true if
 *  the log grew. Never throws. */
export async function importScheduleFocus(): Promise<boolean> {
  if (!isNativeBlockingAvailable()) return false;
  try {
    const a = await loadAnswers();
    const blocks = tickedMs(readBlocks(), new Set(a.ticked));
    if (Object.keys(blocks).length === 0) return false;
    const { log, changed: grew } = mergeScheduleFocus(await loadFocusLog(), blocks);
    if (grew) await saveFocusLog(log);
    return grew;
  } catch {
    return false;
  }
}

/** "Yes, I did it": the block's blocked time counts. */
export async function tickBlock(key: string): Promise<void> {
  const a = await loadAnswers();
  if (!a.ticked.includes(key)) a.ticked.push(key);
  await saveAnswers(a);
  await importScheduleFocus();
  changed();
  answerListeners.forEach(fn => fn());      // send it to the leaderboard now, not at the next two-minute check
}

/** "No": it does not count, and is not asked about again. */
export async function skipBlock(key: string): Promise<void> {
  const a = await loadAnswers();
  if (!a.skipped.includes(key)) a.skipped.push(key);
  await saveAnswers(a);
  changed();
}

/** The block waiting for a tick (oldest first), re-read every few seconds and after each answer. */
export function usePendingTicks(): { pending: PendingTick[] } {
  const [pending, setPending] = useState<PendingTick[]>([]);
  const last = useRef('');
  const refresh = useCallback(() => {
    loadPendingTicks().then(p => {
      const sig = p.map(x => x.key).join('|');
      if (sig !== last.current) { last.current = sig; setPending(p); }
    }).catch(() => {});
  }, []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 5000);
    listeners.add(refresh);
    return () => { clearInterval(id); listeners.delete(refresh); };
  }, [refresh]);
  return { pending };
}

/** Signing out or deleting the account: counted time and the answers belong to the account that earned them. */
export function discardScheduleFocus(): void {
  if (isNativeBlockingAvailable()) TintAppBlocker.clearScheduleFocus();
  AsyncStorage.removeItem(KEY).catch(() => {});
  changed();
}
