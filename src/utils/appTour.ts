// The first-time tour of the four tabs (Today, Accessories, Rank, Settings). It runs once, only for a person who has
// just signed up for the first time (never on a log in or an account that already exists), and the schedule's own
// tutorial waits until it is over. Saved on the phone, so closing TINT halfway carries on where it stopped.
// "Show the tutorial again" in Settings runs it again, then the schedule tutorial.

import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'tint_tour_step_v1';
/** 0 Today, 1 Accessories, 2 Rank, 3 Settings, 4 "back to Today". */
export const TOUR_LAST = 4;

let step: number | null = null;   // null = no tour running
const subs = new Set<(s: number | null) => void>();
const emit = () => subs.forEach(fn => fn(step));

export function getTourStep(): number | null { return step; }
export function subscribeTour(fn: (s: number | null) => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

function save(): void {
  if (step === null) AsyncStorage.removeItem(KEY).catch(() => {});
  else AsyncStorage.setItem(KEY, String(step)).catch(() => {});
}

/** A brand-new sign-up (or "Show the tutorial again"): start from Today. */
export function startTour(): void { step = 0; save(); emit(); }

/** On app open: carry on a tour that was not finished. */
export async function resumeTour(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const n = raw === null ? NaN : Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= TOUR_LAST) { step = n; emit(); }
  } catch {}
}

/** Move on, but only from the step the caller is answering (a late tap cannot skip two). */
export function nextTour(from: number): void {
  if (step !== from) return;
  step = from >= TOUR_LAST ? null : from + 1;
  save(); emit();
}

export function endTour(): void { step = null; save(); emit(); }

/** Logging out: a half-done tour does not follow to the next account on this phone. */
export function clearTour(): void { endTour(); }
