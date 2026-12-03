// "Show the tutorial again" is pressed in Settings, but the tutorial lives on the schedule (Today). This carries the request across.
// If the schedule is not listening yet, the request waits for it.
import { startTour } from './appTour';

let pending = false;
const subs = new Set<() => void>();

export function requestTutorial(): void {
  startTour();   // the tour of the tabs first, then the schedule tutorial (it waits for the tour)
  if (subs.size === 0) { pending = true; return; }
  subs.forEach(fn => fn());
}

export function subscribeTutorial(fn: () => void): () => void {
  subs.add(fn);
  if (pending) { pending = false; fn(); }
  return () => { subs.delete(fn); };
}
