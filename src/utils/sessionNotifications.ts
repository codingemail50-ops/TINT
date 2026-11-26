// Local (device-only) "Focus session over" notification — no push infra, no
// server involvement. It is SCHEDULED for the session's end time when the
// session starts (and re-scheduled on resume, cancelled on pause or early
// end), so it still arrives when Android has frozen or killed the app. If the
// app is in the foreground at that moment the in-app "Session Complete"
// screen covers it and the system notification stays hidden.
// expo-notifications is an official Expo SDK package (unlike the Google
// Sign-In package) and is safe to import statically: it degrades itself
// gracefully on web/Expo Go rather than throwing at import time.

import { Platform, AppState as RNAppState } from 'react-native';
import * as Notifications from 'expo-notifications';

const END_ID = 'tint-session-end';
let endScheduled = false;

function endContent(durationMins: number) {
  const mins = Math.max(1, Math.round(durationMins));
  return {
    title: 'Focus session over',
    body: `${mins} minute${mins === 1 ? '' : 's'} of focus done. Start another or take a break.`,
    sound: true,
  };
}

let handlerConfigured = false;
function ensureHandler() {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      // The end-of-session notice is pointless while the person is looking at
      // the app's own "Session Complete" screen.
      const hide = notification.request.identifier === END_ID && RNAppState.currentState === 'active';
      return {
        shouldShowBanner: !hide,
        shouldShowList: !hide,
        shouldPlaySound: false,
        shouldSetBadge: false,
      };
    },
  });
}

let permissionRequested = false;

/** Requests notification permission once per app run — call on first
 *  focus-session start (not app launch), so the OS prompt appears with
 *  clear context for why TINT wants it. */
export async function ensureNotificationPermission(): Promise<void> {
  if (Platform.OS === 'web') return;
  ensureHandler();
  if (permissionRequested) return;
  permissionRequested = true;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await Notifications.requestPermissionsAsync();
    }
  } catch {
    // Not available in this environment — fail quiet, the session itself
    // doesn't depend on this.
  }
}

/** Schedules "Focus session over" for the moment the timer ends. Replaces any
 *  earlier one. Call on start, on resume and when a running session is picked
 *  up again after the app was closed. */
export async function scheduleSessionEndNotification(endAtMs: number, durationMins: number): Promise<void> {
  if (Platform.OS === 'web') return;
  endScheduled = false;
  try {
    ensureHandler();
    await Notifications.cancelScheduledNotificationAsync(END_ID).catch(() => {});
    if (endAtMs <= Date.now() + 1000) return;
    await Notifications.scheduleNotificationAsync({
      identifier: END_ID,
      content: endContent(durationMins),
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(endAtMs) },
    });
    endScheduled = true;
  } catch {
    // Best-effort: the in-app path below still covers a running app.
  }
}

/** Call on pause, early end and when the session finishes in the foreground. */
export async function cancelSessionEndNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  endScheduled = false;
  try { await Notifications.cancelScheduledNotificationAsync(END_ID); } catch {}
}

/** Called when the app notices a session finished while it was backgrounded.
 *  If the scheduled notification is still waiting it is replaced by an
 *  immediate one; if it already fired, nothing more is sent (no duplicate). */
export async function notifySessionComplete(durationMins: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const pending = (await Notifications.getAllScheduledNotificationsAsync()).some(n => n.identifier === END_ID);
    if (pending) {
      await Notifications.cancelScheduledNotificationAsync(END_ID);
    } else if (endScheduled) {
      endScheduled = false;
      return; // already shown at the end time
    }
    await Notifications.scheduleNotificationAsync({
      content: endContent(durationMins),
      trigger: null,
    });
  } catch {
    // Best-effort — never let a notification failure affect session logging.
  }
}
