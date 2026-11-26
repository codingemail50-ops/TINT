// A plain stopwatch for use during a 7 Day Lock In. It only counts time: it
// blocks nothing, logs nothing, and never touches the Lock In itself. State is
// kept as wall-clock timestamps so it keeps counting while the app is in the
// background and survives the app being closed.

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'tint_lockin_stopwatch_v1';

export interface StopwatchState {
  /** Wall-clock ms when it was last started, or null while stopped. */
  runningSince: number | null;
  /** Time counted before the current run. */
  accumulatedMs: number;
}

export const EMPTY_STOPWATCH: StopwatchState = { runningSince: null, accumulatedMs: 0 };

export function stopwatchElapsedMs(s: StopwatchState, now: number): number {
  const running = s.runningSince === null ? 0 : Math.max(0, now - s.runningSince);
  return Math.max(0, s.accumulatedMs) + running;
}

export function startStopwatch(s: StopwatchState, now: number): StopwatchState {
  return s.runningSince === null ? { ...s, runningSince: now } : s;
}

export function pauseStopwatch(s: StopwatchState, now: number): StopwatchState {
  return s.runningSince === null ? s : { runningSince: null, accumulatedMs: stopwatchElapsedMs(s, now) };
}

/** 4:07 or 1:04:07 */
export function formatStopwatch(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export async function loadStopwatch(): Promise<StopwatchState> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return EMPTY_STOPWATCH;
    const p = JSON.parse(raw);
    const acc = typeof p?.accumulatedMs === 'number' && p.accumulatedMs >= 0 ? p.accumulatedMs : 0;
    const since = typeof p?.runningSince === 'number' ? p.runningSince : null;
    return { runningSince: since, accumulatedMs: acc };
  } catch { return EMPTY_STOPWATCH; }
}

export async function saveStopwatch(s: StopwatchState): Promise<void> {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}

export async function clearStopwatch(): Promise<void> {
  try { await AsyncStorage.removeItem(KEY); } catch {}
}
