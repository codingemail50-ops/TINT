// The "Focus session over" alert. It is SCHEDULED for the session's end time when the
// session starts (and re-scheduled on resume, cancelled on pause or early end), so it
// still arrives when Android has frozen or killed the app. It is a loud "Study alerts"
// notification and is shown even while the app is open. When the app itself notices
// the end while it is in the background it sends the same alert straight away, unless
// the scheduled one has already been shown (no duplicate).
//
// The words, including "Today: 1h 20m of 2h, 40 min to go", come from
// src/schedule/alertPlan.ts.

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { sessionOverText, type Progress } from '../schedule/alertPlan';
import { CHANNEL_ALERTS, setupAlerts, postAlertNow } from './alerts';

const END_ID = 'tint-session-end';
let endScheduled = false;

let permissionRequested = false;

/** Requests notification permission once per app run — call on first
 *  focus-session start (not app launch), so the OS prompt appears with
 *  clear context for why TINT wants it. Also sets up the alert channels. */
export async function ensureNotificationPermission(): Promise<void> {
  if (Platform.OS === 'web') return;
  await setupAlerts();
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

/** Schedules "Focus session over" for the moment the timer ends. Replaces any earlier
 *  one. `progress` is what today's total will be once this session is done. */
export async function scheduleSessionEndNotification(
  endAtMs: number, durationMins: number, progress?: Progress | null,
): Promise<void> {
  if (Platform.OS === 'web') return;
  endScheduled = false;
  try {
    await setupAlerts();
    await Notifications.cancelScheduledNotificationAsync(END_ID).catch(() => {});
    if (endAtMs <= Date.now() + 1000) return;
    const text = sessionOverText(durationMins, progress);
    await Notifications.scheduleNotificationAsync({
      identifier: END_ID,
      content: { title: text.title, body: text.body, sound: true, data: { target: 'focus', quiet: false } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(endAtMs), channelId: CHANNEL_ALERTS },
    });
    endScheduled = true;
  } catch {
    // Best-effort: the in-app path below still covers a running app.
  }
}

/** Call on pause, early end and when the session finishes. */
export async function cancelSessionEndNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  endScheduled = false;
  try { await Notifications.cancelScheduledNotificationAsync(END_ID); } catch {}
}

/** Called when the app notices a session finished while it was backgrounded.
 *  If the scheduled notification is still waiting it is replaced by an
 *  immediate one; if it already fired, nothing more is sent (no duplicate). */
export async function notifySessionComplete(durationMins: number, progress?: Progress | null): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const pending = (await Notifications.getAllScheduledNotificationsAsync()).some(n => n.identifier === END_ID);
    if (pending) {
      await Notifications.cancelScheduledNotificationAsync(END_ID);
    } else if (endScheduled) {
      endScheduled = false;
      return; // already shown at the end time
    }
    await postAlertNow(sessionOverText(durationMins, progress), { channelId: CHANNEL_ALERTS, target: 'focus' });
  } catch {
    // Best-effort — never let a notification failure affect session logging.
  }
}
