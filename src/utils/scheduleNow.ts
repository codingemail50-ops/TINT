// The schedule's live state on the phone: what block is on, how long is left, whether the person left the
// session. The blocking service keeps the truth; this reads it and sends the person's buttons back to it.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as TintAppBlocker from 'tint-app-blocker';
import { isNativeBlockingAvailable } from './appBlocking';
import { NO_SESSION, parseSession, type ScheduleSession } from '../schedule/nowSession';

export function readScheduleSession(): ScheduleSession {
  if (!isNativeBlockingAvailable()) return NO_SESSION;
  return parseSession(TintAppBlocker.getScheduleSession());
}
export const leaveScheduleSession = (): boolean => isNativeBlockingAvailable() && TintAppBlocker.leaveScheduleSession();
export const skipBreakNow = (): boolean => isNativeBlockingAvailable() && TintAppBlocker.skipBreak();
export const resumeScheduleSession = (): void => { if (isNativeBlockingAvailable()) TintAppBlocker.resumeScheduleSession(); };
export const scheduleEmergencyUnblock = (): boolean => isNativeBlockingAvailable() && TintAppBlocker.scheduleEmergencyUnblock();
export const getScheduleFocusStats = (): Record<string, number> => (isNativeBlockingAvailable() ? TintAppBlocker.getScheduleFocusStats() : {});

/**
 * The live schedule state. Re-read every few seconds and each time the app comes to the front; `refresh()` reads
 * it at once (after a button). `justOpened` is true for the first read after TINT starts or comes back to the
 * front, which is when "you left your session" should put the person straight back on the Now screen.
 */
export function useScheduleSession(): { session: ScheduleSession; refresh: () => void; justOpened: boolean; clearJustOpened: () => void } {
  const [session, setSession] = useState<ScheduleSession>(NO_SESSION);
  const [justOpened, setJustOpened] = useState(true);
  const last = useRef('');
  const refresh = useCallback(() => {
    const next = readScheduleSession();
    const sig = JSON.stringify(next);
    if (sig !== last.current) { last.current = sig; setSession(next); }
  }, []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 4000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') { setJustOpened(true); refresh(); }
    });
    return () => { clearInterval(id); sub.remove(); };
  }, [refresh]);
  return { session, refresh, justOpened, clearJustOpened: () => setJustOpened(false) };
}

/** Now in ms, redrawn every second while `active` (for the countdown). */
export function useNowMs(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}
