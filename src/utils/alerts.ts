// TINT's alerts on the phone: the channels they use, how they show up, and the
// functions that post or schedule them. The words and timing live in
// src/schedule/alertPlan.ts (plain logic, tested); this file only talks to Android.
//
// Channels (Android groups notifications into channels, and the person can change a
// channel's sound in Settings, so each kind of alert gets its own):
//  - "Study alerts"   loud: timer over, Lock In over, study block reminders
//  - "Daily progress" normal: how far today's goal is
//  - "7 Day Lock In"  normal: the Lock In's morning and evening messages
//  - "Daily plan"     normal: good morning (your plan is ready) and good night (plan tomorrow)
//
// Alerts are shown (and play their sound) even while the app is open.

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import {
  planScheduleAlerts, planDailyNudges, planEveningCheckIns, type AlertTarget, type AlertText, type Progress,
} from '../schedule/alertPlan';
import type { SleepPlan } from '../schedule/sleep';
import type { BlockKind } from '../schedule/blockingPlan';
import * as TintAppBlocker from 'tint-app-blocker';
import type { DateRange, ScheduleBlock } from '../schedule/engine';

export const CHANNEL_ALERTS = 'tint-alerts';
export const CHANNEL_PROGRESS = 'tint-progress';
export const CHANNEL_LOCKIN = 'tint-lockin';
export const CHANNEL_PLAN = 'tint-plan';

export const SCHEDULE_ID_PREFIX = 'tint-sched-';
export const PROGRESS_ID_PREFIX = 'tint-progress-';

const ORANGE = '#FF6A00';
const isWeb = Platform.OS === 'web';

/** The notification the person last tapped. expo-notifications has no such thing on the web and
 *  throws there (a blank "Something crashed" page), and a browser has no alert taps to handle. */
export const useLastAlertResponse: () => Notifications.NotificationResponse | null | undefined =
  isWeb ? () => null : Notifications.useLastNotificationResponse;

let channelsReady: Promise<void> | null = null;

/** Creates the three channels (Android 8+). Safe to call many times. */
export function ensureAlertChannels(): Promise<void> {
  if (isWeb || Platform.OS !== 'android') return Promise.resolve();
  if (!channelsReady) {
    channelsReady = (async () => {
      try {
        await Notifications.setNotificationChannelAsync(CHANNEL_ALERTS, {
          name: 'Study alerts',
          description: 'Timer over, 7 Day Lock In over and study block reminders',
          importance: Notifications.AndroidImportance.HIGH,
          sound: 'default',
          enableVibrate: true,
          vibrationPattern: [0, 250, 200, 250],
          lightColor: ORANGE,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          showBadge: false,
        });
        await Notifications.setNotificationChannelAsync(CHANNEL_PROGRESS, {
          name: 'Daily progress',
          description: "How much focus you have done today and how close you are to your goal",
          importance: Notifications.AndroidImportance.DEFAULT,
          sound: 'default',
          lightColor: ORANGE,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          showBadge: false,
        });
        await Notifications.setNotificationChannelAsync(CHANNEL_LOCKIN, {
          name: '7 Day Lock In',
          description: 'Morning and evening messages during a 7 Day Lock In',
          importance: Notifications.AndroidImportance.DEFAULT,
          sound: 'default',
          lightColor: ORANGE,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          showBadge: false,
        });
        await Notifications.setNotificationChannelAsync(CHANNEL_PLAN, {
          name: 'Daily plan',
          description: 'Good morning with your plan for the day, and a nudge to plan tomorrow',
          importance: Notifications.AndroidImportance.DEFAULT,
          sound: 'default',
          lightColor: ORANGE,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          showBadge: false,
        });
      } catch {
        channelsReady = null; // try again next time
      }
    })();
  }
  return channelsReady;
}

let handlerSet = false;

/** Shows every alert, also while TINT is open on screen. A notification marked
 *  `quiet` (progress and Lock In messages) shows without a sound while the app is open. */
export function ensureAlertHandler(): void {
  if (isWeb || handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async notification => {
      const data = notification.request.content.data as Record<string, unknown> | null | undefined;
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: data?.quiet !== true,
        shouldSetBadge: false,
      };
    },
  });
}

let permissionAsked = false;
/** Asks for notification permission once per app run (the phone shows its own question only if it is still undecided).
 *  Called when the first Work block is made and when a focus session starts, so the question has its reason with it. */
export async function ensureAlertPermission(): Promise<void> {
  if (isWeb) return;
  await setupAlerts();
  if (permissionAsked) return;
  permissionAsked = true;
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') await Notifications.requestPermissionsAsync();
  } catch {
    // Not available here: alerts just stay off.
  }
}

/** Handler plus channels. Call once when the app starts, and before any alert is posted. */
export async function setupAlerts(): Promise<void> {
  if (isWeb) return;
  ensureAlertHandler();
  await ensureAlertChannels();
}

export interface AlertOptions {
  channelId: string;
  target: AlertTarget;
  /** No sound while the app is open (progress and Lock In messages). */
  quiet?: boolean;
}

const contentFor = (text: AlertText, opts: AlertOptions) => ({
  title: text.title,
  body: text.body,
  sound: opts.quiet ? false : true,
  data: { target: opts.target, quiet: opts.quiet === true },
});

// Where the phone's own notification code is in this build, every alert is a card in the schedule's style (a coloured
// block, a bold heading, a line under it), scheduled and shown by TINT itself (AlertCards.kt). Anywhere else (Expo Go, an
// older build) they stay ordinary Android notifications with the same words.
const cardsAvailable = (): boolean => !isWeb && Platform.OS === 'android' && TintAppBlocker.canScheduleAlertCards();

/** Post an alert right now. */
export async function postAlertNow(text: AlertText, opts: AlertOptions): Promise<void> {
  if (isWeb) return;
  try {
    await setupAlerts();
    if (cardsAvailable() && TintAppBlocker.postAlertCard(`tint-now-${Date.now()}`, text.title, text.body, text.look ?? 'black', opts.channelId)) return;
    await Notifications.scheduleNotificationAsync({
      content: contentFor(text, opts),
      trigger: { channelId: opts.channelId },
    });
  } catch {
    // Best-effort: an alert must never break what the person is doing.
  }
}

/** Schedule an alert for a moment. The same id replaces the earlier one. */
export async function scheduleAlertAt(id: string, atMs: number, text: AlertText, opts: AlertOptions): Promise<boolean> {
  if (isWeb || atMs <= Date.now() + 1000) return false;
  try {
    await setupAlerts();
    if (cardsAvailable()) {
      await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});   // one an older build scheduled the plain way
      return TintAppBlocker.scheduleAlertCard(id, atMs, text.title, text.body, text.look ?? 'black', opts.channelId);
    }
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: contentFor(text, opts),
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(atMs), channelId: opts.channelId },
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelAlert(id: string): Promise<void> {
  if (isWeb) return;
  if (cardsAvailable()) TintAppBlocker.cancelAlertCards(id);
  try { await Notifications.cancelScheduledNotificationAsync(id); } catch {}
}

/** Is this alert saved and waiting for its time? */
export async function isAlertScheduled(id: string): Promise<boolean> {
  if (isWeb) return false;
  if (cardsAvailable() && TintAppBlocker.isAlertCardPending(id)) return true;
  try { return (await Notifications.getAllScheduledNotificationsAsync()).some(n => n.identifier === id); } catch { return false; }
}

export async function cancelAlertsWithPrefix(prefix: string): Promise<void> {
  if (isWeb) return;
  if (cardsAvailable()) TintAppBlocker.cancelAlertCards(prefix);
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled.filter(n => n.identifier.startsWith(prefix)).map(n => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
  } catch {}
}

const DAY_MS = 86_400_000;
/** Android keeps a limited number of alarms per app; this is far below it. */
const MAX_BLOCK_ALERTS = 300;

/**
 * Replace every scheduled schedule alert with the ones due in the next `daysAhead` days: 5 minutes before a Work
 * block and before a Break, good morning (on days with a plan) and the "plan tomorrow" nudge (when tomorrow has
 * none). Call whenever the schedule changes and whenever the app opens. Returns how many were scheduled.
 */
export async function syncBlockAlerts(
  blocks: (ScheduleBlock & { kind?: BlockKind })[], holidays: DateRange[], nowMs = Date.now(), daysAhead = 14,
  sleep: SleepPlan | null = null,
): Promise<number> {
  if (isWeb) return 0;
  if (blocks.some(b => b.enabled)) await ensureAlertPermission();
  await cancelAlertsWithPrefix(SCHEDULE_ID_PREFIX);
  const to = nowMs + daysAhead * DAY_MS;
  const headsUps = planScheduleAlerts(blocks, holidays, nowMs, to, { max: MAX_BLOCK_ALERTS });
  // Nothing to plan around (no blocks at all): no good-morning / good-night nudges either.
  const nudges = blocks.some(b => b.enabled) ? planDailyNudges(blocks, holidays, sleep, nowMs, to) : [];
  let n = 0;
  for (const p of headsUps) {
    if (await scheduleAlertAt(p.id, p.atMs, p, { channelId: CHANNEL_ALERTS, target: p.target })) n++;
  }
  for (const p of nudges) {
    if (await scheduleAlertAt(p.id, p.atMs, p, { channelId: CHANNEL_PLAN, target: p.target, quiet: true })) n++;
  }
  return n;
}

/**
 * Replace the evening progress check-ins (8 pm) with up-to-date ones: today's, with
 * today's real numbers, if the goal is not reached yet, and tomorrow's. Call when the
 * app opens and after each session.
 */
export async function syncProgressAlerts(doneTodayMin: number, goalMin: number, nowMs = Date.now()): Promise<void> {
  if (isWeb) return;
  await cancelAlertsWithPrefix(PROGRESS_ID_PREFIX);
  for (const c of planEveningCheckIns(nowMs, doneTodayMin, goalMin)) {
    await scheduleAlertAt(c.id, c.atMs, c, { channelId: CHANNEL_PROGRESS, target: c.target, quiet: true });
  }
}

export type { Progress };

/** Where a tapped alert wants to go, or null. */
export function targetFromResponse(response: Notifications.NotificationResponse | null | undefined): AlertTarget | null {
  const t = (response?.notification.request.content.data as Record<string, unknown> | null | undefined)?.target;
  return t === 'focus' || t === 'lockin' || t === 'today' || t === 'schedule' ? t : null;
}
