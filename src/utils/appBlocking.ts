// Permission-request/redirect plumbing, plus the bridge into the native
// Android module (modules/tint-app-blocker) that runs the real blocker:
// a foreground service polling UsageStatsManager, showing a block overlay
// over selected apps while a focus session is active.
//
// V1 architecture (approved): UsageStatsManager + foreground service +
// WindowManager overlay. Deliberately NOT AccessibilityService, Device
// Admin, or a VPN — see modules/tint-app-blocker's own comments for why
// (Play policy risk for the former, UX mismatch for the latter two).

import { Platform, ToastAndroid } from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import * as TintAppBlocker from 'tint-app-blocker';

// Matches app.json's android.package — used for the overlay-permission
// intent, which needs a package-specific URI to jump straight to this
// app's toggle instead of a generic settings list.
const ANDROID_PACKAGE_NAME = 'com.tint.focus';


export type BlockingPermission = 'usageAccess' | 'overlay';

// While Android Settings is open for a permission, TINT watches for the moment
// it is switched on and brings itself back to the front, so the person lands
// on the screen with the tick showing instead of having to press Back. Best
// effort: if Android refuses to bring the app forward, or the person leaves
// Settings without allowing it, nothing happens and Back still works. One
// watcher per permission; it gives up after two minutes.
const RETURN_WATCH_MS = 120_000;
const returnWatchers: Partial<Record<BlockingPermission, ReturnType<typeof setInterval>>> = {};

function returnToAppWhenGranted(permission: BlockingPermission): void {
  if (!isNativeBlockingAvailable()) return;
  const old = returnWatchers[permission];
  if (old) clearInterval(old);
  const startedAt = Date.now();
  const id = setInterval(() => {
    if (Date.now() - startedAt > RETURN_WATCH_MS) {
      clearInterval(id);
      delete returnWatchers[permission];
      return;
    }
    if (checkPermission(permission) === true) {
      clearInterval(id);
      delete returnWatchers[permission];
      try { IntentLauncher.openApplication(ANDROID_PACKAGE_NAME); } catch {}
    }
  }, 700);
  returnWatchers[permission] = id;
}

export async function openPermissionSettings(permission: BlockingPermission): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('App-blocking permissions are Android-only — iOS uses the separate Screen Time / FamilyControls API.');
  }
  // Start watching before Settings opens (the call below only finishes when Settings closes).
  returnToAppWhenGranted(permission);
  // Some phones (Realme / Oppo / Xiaomi ...) ignore "open TINT's own page" and show the long list of apps instead.
  // A toast stays on top of Settings, so the person is told what to look for either way.
  const where = permission === 'overlay' ? 'Display over other apps' : 'Usage access';
  try { ToastAndroid.show(`Find TINT in the list, tap it and switch on "${where}"`, ToastAndroid.LONG); } catch {}
  const pkg = { data: `package:${ANDROID_PACKAGE_NAME}` };
  if (permission === 'overlay') {
    // Android 11 and newer ignore the package address on the ordinary overlay screen and show the long list of apps
    // (seen on a CMF Phone 1). The per-app overlay page has its own address that still opens TINT's switch directly.
    for (const action of ['android.settings.MANAGE_APP_OVERLAY_PERMISSION', IntentLauncher.ActivityAction.MANAGE_OVERLAY_PERMISSION]) {
      try { await IntentLauncher.startActivityAsync(action, pkg); return; } catch { /* try the next one */ }
    }
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.MANAGE_OVERLAY_PERMISSION);
    return;
  }
  try {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.USAGE_ACCESS_SETTINGS, pkg);
  } catch {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.USAGE_ACCESS_SETTINGS);
  }
}

export function isNativeBlockingAvailable(): boolean {
  return Platform.OS === 'android' && TintAppBlocker.isAvailable();
}

/** Real, OS-reported grant state. Returns null when the native module isn't
 *  linked, so callers know to fall back to the self-reported flag instead
 *  of just reporting "not granted" for a permission that doesn't apply here. */
export function checkPermission(permission: BlockingPermission): boolean | null {
  if (!isNativeBlockingAvailable()) return null;
  return permission === 'usageAccess' ? TintAppBlocker.hasUsageAccess() : TintAppBlocker.hasOverlayPermission();
}

/** The blocking permissions still switched off, asked of Android right now.
 *  Empty when both are on, and also empty where there is nothing to grant
 *  (web preview, Expo Go, iOS), so a focus session is never held back there. */
export function missingBlockingPermissions(): BlockingPermission[] {
  if (!isNativeBlockingAvailable()) return [];
  return (['usageAccess', 'overlay'] as BlockingPermission[]).filter(p => checkPermission(p) !== true);
}

/** Starts (or re-arms, e.g. after an app-kill mid-session) the foreground
 *  service for the given Android package names — always shows the
 *  persistent, live-counting-down "focus session active" notification
 *  (using `endAtMs`), even when `packageNames` is empty (no apps to block,
 *  but the timer notification is still useful on its own). `title` and
 *  `durationMins` are shown on the notification. No-op off Android or when
 *  the native module isn't linked (Expo Go/web). */
export function startAppBlocking(packageNames: string[], endAtMs: number, title: string, durationMins: number): void {
  if (!isNativeBlockingAvailable()) return;
  TintAppBlocker.startBlocking(packageNames, endAtMs, title, durationMins);
}

/** Starts always-on blocking for a 7-day challenge (see the native module). */
export function startChallengeAppBlocking(packageNames: string[], startAtMs: number, endAtMs: number, title: string): void {
  if (!isNativeBlockingAvailable()) return;
  TintAppBlocker.startChallengeBlocking(packageNames, startAtMs, endAtMs, title);
}

/** Per-day blocked-app open counts for the challenge report. */
export function getChallengeBlockStats(): Record<string, Record<string, number>> {
  if (!isNativeBlockingAvailable()) return {};
  return TintAppBlocker.getChallengeBlockStats();
}

/** Real usage of apps between two times (used for the before/after report). */
export function getUsageSummary(
  packageNames: string[],
  fromMs: number,
  toMs: number
): Record<string, { opens: number; foregroundMs: number }> {
  if (!isNativeBlockingAvailable()) return {};
  return TintAppBlocker.getUsageSummary(packageNames, fromMs, toMs);
}

/** The challenge's emergency button: lifts blocking for `durationMs`. */
export function emergencyPauseBlocking(durationMs: number): void {
  if (!isNativeBlockingAvailable()) return;
  TintAppBlocker.emergencyPause(durationMs);
}

/** Stops polling, removes any visible block overlay, and stops the
 *  foreground service. Safe to call even if blocking was never started. */
export function stopAppBlocking(): void {
  if (!isNativeBlockingAvailable()) return;
  TintAppBlocker.stopBlocking();
}

/** Tells the block screen which exams to count down to (see data/examDates). */
export function syncExamCountdowns(items: { name: string; atMs: number; note?: string }[]): void {
  try { TintAppBlocker.setExamCountdowns(items); } catch {}
}

/** A focus session ended (finished, ended early, left). Use this, not
 *  stopAppBlocking(), for anything to do with a focus session: it never ends a
 *  running 7 Day Lock In. stopAppBlocking() is for what really ends
 *  everything (leaving or finishing a challenge, logging out, deleting the
 *  account). */
export function stopSessionBlocking(): void {
  if (!isNativeBlockingAvailable()) return;
  TintAppBlocker.stopSessionBlocking();
}

/** Reflects a JS-driven pause/resume onto the persistent notification
 *  (icon, label, chronometer). Purely cosmetic — this doesn't itself pause
 *  polling or the block overlay. No-op off Android or when unlinked. */
export function setBlockingPaused(paused: boolean, endAtMs: number): void {
  if (!isNativeBlockingAvailable()) return;
  TintAppBlocker.setPaused(paused, endAtMs);
}

/** Subscribes to Pause/Resume/End taps on the persistent notification.
 *  Returns an unsubscribe function; a no-op one when unavailable. */
export function subscribeFocusNotificationAction(
  callback: (action: 'pause' | 'resume' | 'end') => void
): () => void {
  if (!isNativeBlockingAvailable()) return () => {};
  return TintAppBlocker.subscribeFocusNotificationAction((event) => callback(event.action));
}

/** Sends the schedule plan (see src/schedule/blockingPlan.ts) to the blocking service. "" clears it.
 *  Returns false when this build cannot (so the caller can fall back to alerts only). */
export function setSchedulePlanBlocking(json: string): boolean {
  if (!isNativeBlockingAvailable()) return false;
  try { return TintAppBlocker.setSchedulePlan(json); } catch { return false; }
}

/** Opens Android's battery list so the person can set TINT to "Don't optimise" / "Unrestricted". Phones that stop
 *  background apps are the main reason blocking could ever stop, and this needs no permission. Never throws. */
export async function openBatterySettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
  } catch {
    try { await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, { data: `package:${ANDROID_PACKAGE_NAME}` }); } catch {}
  }
}
