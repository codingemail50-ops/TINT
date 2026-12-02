// The Accessories stopwatch: start, stop, reset, laps. It only counts time (blocks nothing, logs nothing). The time is kept
// as wall-clock stamps, so it keeps counting while TINT is in the background and survives the app being closed.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { EMPTY_STOPWATCH, startStopwatch, pauseStopwatch, stopwatchElapsedMs, type StopwatchState } from './stopwatch';

const KEY = 'tint_stopwatch_v1';

export interface StopwatchData extends StopwatchState { laps: number[] }
export const EMPTY_DATA: StopwatchData = { ...EMPTY_STOPWATCH, laps: [] };

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export async function loadWatch(): Promise<StopwatchData> {
  try {
    const raw = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');
    if (!raw || typeof raw !== 'object') return EMPTY_DATA;
    return {
      runningSince: num(raw.runningSince) ? raw.runningSince : null,
      accumulatedMs: num(raw.accumulatedMs) && raw.accumulatedMs >= 0 ? raw.accumulatedMs : 0,
      laps: Array.isArray(raw.laps) ? raw.laps.filter(num).slice(-200) : [],
    };
  } catch { return EMPTY_DATA; }
}
export async function saveWatch(d: StopwatchData): Promise<void> {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(d)); } catch { /* the stopwatch just starts again */ }
}

export async function clearWatch(): Promise<void> { try { await AsyncStorage.removeItem(KEY); } catch { /* nothing to clear */ } }

export const swStart = (d: StopwatchData, now: number): StopwatchData => ({ ...d, ...startStopwatch(d, now) });
export const swStop = (d: StopwatchData, now: number): StopwatchData => ({ ...d, ...pauseStopwatch(d, now) });
export const swReset = (): StopwatchData => EMPTY_DATA;
export const swLap = (d: StopwatchData, now: number): StopwatchData => (d.runningSince === null ? d : { ...d, laps: [...d.laps, stopwatchElapsedMs(d, now)].slice(-200) });
export const swElapsed = (d: StopwatchData, now: number): number => stopwatchElapsedMs(d, now);
