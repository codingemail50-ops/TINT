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
import { sessionOverText, type Progress } from '../schedule/alertPlan';
import { CHANNEL_ALERTS, setupAlerts, postAlertNow, ensureAlertPermission, scheduleAlertAt, cancelAlert, isAlertScheduled } from './alerts';

const END_ID = 'tint-session-end';
let endScheduled = false;

/** Requests notification permission once per app run — call on first
 *  focus-session start (not app launch), so the OS prompt appears with
 *  clear context for why TINT wants it. Also sets up the alert channels. */
export async function ensureNotificationPermission(): Promise<void> {
  await ensureAlertPermission();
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
    await cancelAlert(END_ID);
    if (endAtMs <= Date.now() + 1000) return;
    endScheduled = await scheduleAlertAt(END_ID, endAtMs, sessionOverText(durationMins, progress), { channelId: CHANNEL_ALERTS, target: 'focus' });
  } catch {
    // Best-effort: the in-app path below still covers a running app.
  }
}

/** Call on pause, early end and when the session finishes. */
export async function cancelSessionEndNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  endScheduled = false;
  await cancelAlert(END_ID);
}

/** Called when the app notices a session finished while it was backgrounded.
 *  If the scheduled notification is still waiting it is replaced by an
 *  immediate one; if it already fired, nothing more is sent (no duplicate). */
export async function notifySessionComplete(durationMins: number, progress?: Progress | null): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const pending = await isAlertScheduled(END_ID);
    if (pending) {
      await cancelAlert(END_ID);
    } else if (endScheduled) {
      endScheduled = false;
      return; // already shown at the end time
    }
    await postAlertNow(sessionOverText(durationMins, progress), { channelId: CHANNEL_ALERTS, target: 'focus' });
  } catch {
    // Best-effort — never let a notification failure affect session logging.
  }
}
