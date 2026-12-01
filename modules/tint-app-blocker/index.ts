import { requireOptionalNativeModule, EventSubscription } from 'expo-modules-core';

/** Payload for the "onFocusNotificationAction" event — fired when the user
 *  taps Pause/Resume/End on the persistent focus-session notification. */
export type FocusNotificationActionEvent = {
  action: 'pause' | 'resume' | 'end';
};

// Thin, typed wrapper over the native "TintAppBlocker" module (see
// android/src/main/java/expo/modules/tintappblocker/). Returns null instead
// of throwing when the module isn't linked — true in Expo Go, web, and iOS,
// where every function below just becomes a safe no-op.
type TintAppBlockerNativeModule = {
  startBlocking(packageNames: string[], endAtMs: number, title: string, durationMins: number): void;
  startChallengeBlocking(packageNames: string[], startAtMs: number, endAtMs: number, title: string): void;
  emergencyPause(durationMs: number): void;
  getChallengeBlockStats(): string;
  getUsageSummary(packageNames: string[], fromMs: number, toMs: number): string;
  stopBlocking(): void;
  // Optional: not present in a native build made before it was added.
  stopSessionBlocking?(): void;
  setPaused(paused: boolean, endAtMs: number): void;
  // Optional: not present in a native build made before it was added.
  setExamCountdowns?(json: string): void;
  // Optional: not present in a native build made before it was added.
  setSchedulePlan?(json: string): void;
  getScheduleSession?(): string;
  leaveScheduleSession?(): boolean;
  resumeScheduleSession?(): void;
  skipBreak?(): boolean;
  getThemeMode?(): string;
  setThemeMode?(mode: string): void;
  scheduleAlertCard?(id: string, atMs: number, title: string, body: string, look: string, channelId: string): boolean;
  postAlertCard?(id: string, title: string, body: string, look: string, channelId: string): void;
  isAlertCardPending?(id: string): boolean;
  cancelAlertCards?(idPrefix: string): void;
  scheduleEmergencyUnblock?(): boolean;
  getScheduleFocusStats?(): string;
  getScheduleFocusBlocks?(): string;
  clearScheduleFocus?(): void;
  hasUsageAccess(): boolean;
  hasOverlayPermission(): boolean;
  addListener(eventName: 'onFocusNotificationAction', listener: (event: FocusNotificationActionEvent) => void): EventSubscription;
};

const NativeModule = requireOptionalNativeModule<TintAppBlockerNativeModule>('TintAppBlocker');

export function isAvailable(): boolean {
  return NativeModule !== null;
}

/** Starts the foreground service — always shows a persistent, live-counting
 *  "focus session active" notification (visible from the notification
 *  shade while backgrounded) using `endAtMs` for the countdown, and
 *  additionally polls the foreground app + shows the block overlay for
 *  anything in `packageNames` (an empty array just means no blocking, the
 *  notification/timer still runs). `title` and `durationMins` are shown on
 *  the notification itself. No-op if unavailable. */
export function startBlocking(packageNames: string[], endAtMs: number, title: string, durationMins: number): void {
  NativeModule?.startBlocking(packageNames, endAtMs, title, durationMins);
}

/** 7-day challenge blocking: saved so it survives kills and reboots, shows a
 *  "6d 23h 59m" notification with no pause button, and blocks from
 *  `startAtMs` (0 = now) until `endAtMs`. */
export function startChallengeBlocking(packageNames: string[], startAtMs: number, endAtMs: number, title: string): void {
  NativeModule?.startChallengeBlocking(packageNames, startAtMs, endAtMs, title);
}

/** Lifts blocking for `durationMs`, then it resumes on its own. */
export function emergencyPause(durationMs: number): void {
  NativeModule?.emergencyPause(durationMs);
}

/** Per-day counts of blocked-app opens during a challenge, as
 *  {"yyyyMMdd": {"<package>": count}}. Empty object when unavailable. */
export function getChallengeBlockStats(): Record<string, Record<string, number>> {
  try {
    return JSON.parse(NativeModule?.getChallengeBlockStats() ?? '{}');
  } catch {
    return {};
  }
}

/** Real opens + foreground time of the given apps between two timestamps,
 *  from Android's usage log (only about a week is kept). */
export function getUsageSummary(
  packageNames: string[],
  fromMs: number,
  toMs: number
): Record<string, { opens: number; foregroundMs: number }> {
  try {
    return JSON.parse(NativeModule?.getUsageSummary(packageNames, fromMs, toMs) ?? '{}');
  } catch {
    return {};
  }
}

/** Stops polling, removes any visible overlay, and stops the service. */
export function stopBlocking(): void {
  NativeModule?.stopBlocking();
}

/** A focus session ended (finished, ended early, left). Unlike stopBlocking()
 *  this never ends a running 7 Day Lock In: the service only drops the
 *  session's own apps, and stops itself only when no challenge is running.
 *  An older native build without it falls back to stopBlocking(). */
export function stopSessionBlocking(): void {
  if (NativeModule?.stopSessionBlocking) NativeModule.stopSessionBlocking();
  else NativeModule?.stopBlocking();
}

/** Reflects a JS-side pause/resume into the notification (icon + label +
 *  chronometer state) — does not itself start/stop polling or overlays. */
export function setPaused(paused: boolean, endAtMs: number): void {
  NativeModule?.setPaused(paused, endAtMs);
}

/** Saves the person's exam dates on the phone so the block screen can say
 *  "UCEED in 83 days". The days are counted when the block screen appears, so
 *  they stay right through a 7 Day Lock In even if TINT is closed. Nothing
 *  leaves the phone. An older native build without it just ignores the call. */
export function setExamCountdowns(items: { name: string; atMs: number; note?: string }[]): void {
  NativeModule?.setExamCountdowns?.(JSON.stringify(items));
}

/** Saves the schedule on the phone so blocking follows it with TINT closed: during a Work block the apps in
 *  the plan are blocked, during a Break (and between blocks) nothing is, and one quiet notification shows
 *  "Work · 42 min left" (black) or "Break · 12 min left" (white). "" clears it. Returns false when the phone's
 *  build does not have it (an older build, Expo Go, web, iOS). */
export function setSchedulePlan(json: string): boolean {
  if (!NativeModule?.setSchedulePlan) return false;
  NativeModule.setSchedulePlan(json);
  return true;
}

/** What the Now screen needs, as JSON (see src/schedule/nowSession.ts). "" when this build can't say. */
export function getScheduleSession(): string {
  try { return NativeModule?.getScheduleSession?.() ?? ''; } catch { return ''; }
}

/** "Leave session": the Work block that is on stops blocking until resumeScheduleSession(). Unlimited. */
export function leaveScheduleSession(): boolean {
  try { return NativeModule?.leaveScheduleSession?.() ?? false; } catch { return false; }
}

/** Pop-up alerts as cards in the schedule's style (a coloured block, a bold heading, a line under it), scheduled and shown by
 *  TINT itself. `look` is "black", "white", "orange" or "grey". Each returns null / false when this build cannot (an older
 *  build, Expo Go, web, iOS), so the caller can fall back to an ordinary notification. */
export function canScheduleAlertCards(): boolean {
  return !!NativeModule?.scheduleAlertCard;
}
export function scheduleAlertCard(id: string, atMs: number, title: string, body: string, look: string, channelId: string): boolean {
  try { return NativeModule?.scheduleAlertCard?.(id, atMs, title, body, look, channelId) ?? false; } catch { return false; }
}
export function postAlertCard(id: string, title: string, body: string, look: string, channelId: string): boolean {
  if (!NativeModule?.postAlertCard) return false;
  try { NativeModule.postAlertCard(id, title, body, look, channelId); return true; } catch { return false; }
}
export function isAlertCardPending(id: string): boolean {
  try { return NativeModule?.isAlertCardPending?.(id) ?? false; } catch { return false; }
}
export function cancelAlertCards(idPrefix: string): void {
  try { NativeModule?.cancelAlertCards?.(idPrefix); } catch {}
}

/** "light" or "dark": what the person picked. Read at once, so the colours are right from the first screen. "dark" where
 *  this build cannot say (older build, Expo Go). */
export function getThemeMode(): 'light' | 'dark' {
  try { return NativeModule?.getThemeMode?.() === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
}
export function setThemeMode(mode: 'light' | 'dark'): void {
  try { NativeModule?.setThemeMode?.(mode); } catch {}
}

/** "Get back to work" during a Break: the rest of that Break becomes a Work block called "Back to work". */
export function skipBreak(): boolean {
  try { return NativeModule?.skipBreak?.() ?? false; } catch { return false; }
}

/** Back into the session: blocking comes back (also ends an emergency unblock). */
export function resumeScheduleSession(): void {
  try { NativeModule?.resumeScheduleSession?.(); } catch {}
}

/** 5 minutes of nothing blocked, 2 a day. False when none is left or no Work block is on. */
export function scheduleEmergencyUnblock(): boolean {
  try { return NativeModule?.scheduleEmergencyUnblock?.() ?? false; } catch { return false; }
}

/** {"yyyyMMdd": ms} - time the schedule's apps were really being blocked, per day. */
export function getScheduleFocusStats(): Record<string, number> {
  try { return JSON.parse(NativeModule?.getScheduleFocusStats?.() ?? '{}'); } catch { return {}; }
}

/** {"id@startMs": {ms, endMs, title}} - blocked time per Work block. After the block ends the person ticks "did you
 *  do it?" and only then does it become a focus session in the focus log (see src/schedule/ticks.ts). */
export function getScheduleFocusBlocks(): Record<string, { ms: number; endMs: number; title: string }> {
  try { return JSON.parse(NativeModule?.getScheduleFocusBlocks?.() ?? '{}'); } catch { return {}; }
}

/** Forgets the counted time on the phone (signing out: it belongs to the account that earned it). */
export function clearScheduleFocus(): void {
  try { NativeModule?.clearScheduleFocus?.(); } catch {}
}

/** Fires when the user taps Pause/Resume/End on the persistent notification.
 *  Returns a no-op unsubscribe if the native module isn't available. */
export function subscribeFocusNotificationAction(
  callback: (event: FocusNotificationActionEvent) => void
): () => void {
  const subscription = NativeModule?.addListener('onFocusNotificationAction', callback);
  return () => subscription?.remove();
}

/** Real OS-reported Usage Access grant state (not self-reported). */
export function hasUsageAccess(): boolean {
  return NativeModule?.hasUsageAccess() ?? false;
}

/** Real OS-reported "display over other apps" grant state. */
export function hasOverlayPermission(): boolean {
  return NativeModule?.hasOverlayPermission() ?? false;
}
