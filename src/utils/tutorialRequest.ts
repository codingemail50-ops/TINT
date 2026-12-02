// "Show the tutorial again" is pressed in Settings, but the tutorial lives on the schedule (Today). This carries the request across.
// If the schedule is not listening yet, the request waits for it.
let pending = false;
const subs = new Set<() => void>();

export function requestTutorial(): void {
  if (subs.size === 0) { pending = true; return; }
  subs.forEach(fn => fn());
}

export function subscribeTutorial(fn: () => void): () => void {
  subs.add(fn);
  if (pending) { pending = false; fn(); }
  return () => { subs.delete(fn); };
}
