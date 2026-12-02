// Keeps the phone's blocking service in step with the schedule: during a Work block the apps the person picked
// are blocked (the same list a focus session uses), a Break unblocks everything. Runs the same way with TINT
// closed, because the service saves the plan on the phone (modules/tint-app-blocker, SchedulePlan.kt).
//
// Call after anything that changes the plan: the schedule (src/schedule/store.ts does), the picked apps
// (the app picker screens do) and when the app opens.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { BLOCKED_APPS_STORAGE_KEY, packageNamesFor } from '../data/blockableApps';
import { buildBlockingPlan, planToJson } from '../schedule/blockingPlan';
import { getSchedule, isScheduleReady } from '../schedule/store';
import { isNativeBlockingAvailable, setSchedulePlanBlocking } from './appBlocking';
import type { DateRange } from '../schedule/engine';
import type { UiBlock } from '../schedule/doc';
import type { SleepPlan } from '../schedule/sleep';

async function pickedApps(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(BLOCKED_APPS_STORAGE_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    return packageNamesFor(Array.isArray(ids) ? ids.filter((x: unknown): x is string => typeof x === 'string') : []);
  } catch {
    return [];
  }
}

/** Sends the plan for these blocks (or, with no arguments, the saved schedule). Never throws. */
export async function syncScheduleBlocking(blocks?: UiBlock[], holidays?: DateRange[], sleep?: SleepPlan | null): Promise<void> {
  if (!isNativeBlockingAvailable()) return;
  // Asked for from a screen before the schedule has loaded: the store is empty then, and sending that would clear the
  // plan the phone is running. The store sends the real one as soon as it has loaded.
  if (!(blocks && holidays) && !isScheduleReady()) return;
  try {
    const cur = blocks && holidays ? { blocks, holidays } : getSchedule();
    const sleepPlan = blocks && holidays ? (sleep ?? null) : getSchedule().sleep;
    const plan = buildBlockingPlan(cur.blocks, cur.holidays, await pickedApps(), sleepPlan);
    setSchedulePlanBlocking(planToJson(plan));
  } catch {
    // The schedule must never break because the phone refused a message.
  }
}
