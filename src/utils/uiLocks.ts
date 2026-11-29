// Small switches one screen sets so another part of the app behaves. Today: while the schedule is open full
// screen, the left/right swipe between tabs is off, so it never fights the schedule's own gestures.
import { useEffect, useState } from 'react';

let tabSwipeLocked = false;
const listeners = new Set<(v: boolean) => void>();

export function setTabSwipeLocked(v: boolean): void {
  if (v === tabSwipeLocked) return;
  tabSwipeLocked = v;
  listeners.forEach(fn => fn(v));
}

export function useTabSwipeLocked(): boolean {
  const [v, setV] = useState(tabSwipeLocked);
  useEffect(() => { listeners.add(setV); return () => { listeners.delete(setV); }; }, []);
  return v;
}
