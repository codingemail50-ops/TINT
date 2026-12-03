// The Accessories stopwatch: start, stop, reset. It only counts time (blocks nothing, logs nothing). The time is kept
// as wall-clock stamps, so it keeps counting while TINT is in the background and survives the app being closed.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { EMPTY_STOPWATCH, startStopwatch, pauseStopwatch, stopwatchElapsedMs, type StopwatchState } from './stopwatch';

const KEY = 'tint_stopwatch_v1';

export type StopwatchData = StopwatchState;
export const EMPTY_DATA: StopwatchData = EMPTY_STOPWATCH;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export async function loadWatch(): Promise<StopwatchData> {
  try {
    const raw = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');
    if (!raw || typeof raw !== 'object') return EMPTY_DATA;
    return {
      runningSince: num(raw.runningSince) ? raw.runningSince : null,
      accumulatedMs: num(raw.accumulatedMs) && raw.accumulatedMs >= 0 ? raw.accumulatedMs : 0,
    };
  } catch { return EMPTY_DATA; }
}
export async function saveWatch(d: StopwatchData): Promise<void> {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(d)); } catch { /* the stopwatch just starts again */ }
}

export async function clearWatch(): Promise<void> { try { await AsyncStorage.multiRemove([KEY, 'tint_stopwatch_results_v1']); } catch { /* nothing to clear */ } }

export const swStart = (d: StopwatchData, now: number): StopwatchData => ({ ...d, ...startStopwatch(d, now) });
export const swStop = (d: StopwatchData, now: number): StopwatchData => ({ ...d, ...pauseStopwatch(d, now) });
export const swReset = (): StopwatchData => EMPTY_DATA;
export const swElapsed = (d: StopwatchData, now: number): number => stopwatchElapsedMs(d, now);

// ── saved times: after Stop the person can name the time ("10 maths questions") and keep it, to test themselves ──
const RESULTS_KEY = 'tint_stopwatch_results_v1';
export const MAX_RESULTS = 50;
export const RESULT_NAME_MAX = 40;
export interface StopwatchResult { id: string; name: string; ms: number; at: number }

export async function loadResults(): Promise<StopwatchResult[]> {
  try {
    const raw = JSON.parse((await AsyncStorage.getItem(RESULTS_KEY)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((r): r is StopwatchResult =>
      !!r && typeof r.id === 'string' && typeof r.name === 'string' && num(r.ms) && r.ms >= 0 && num(r.at)).slice(0, MAX_RESULTS);
  } catch { return []; }
}
async function saveResults(list: StopwatchResult[]): Promise<void> {
  try { await AsyncStorage.setItem(RESULTS_KEY, JSON.stringify(list.slice(0, MAX_RESULTS))); } catch { /* kept in memory only */ }
}
/** Newest first. An empty name becomes "Untitled". */
export function addResult(list: StopwatchResult[], name: string, ms: number, at: number): StopwatchResult[] {
  const clean = name.trim().slice(0, RESULT_NAME_MAX) || 'Untitled';
  return [{ id: `r${at}`, name: clean, ms, at }, ...list].slice(0, MAX_RESULTS);
}
export const removeResult = (list: StopwatchResult[], id: string): StopwatchResult[] => list.filter(r => r.id !== id);
export { saveResults };
