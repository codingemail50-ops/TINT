// The person's schedule, kept on the phone (AsyncStorage) and shared by every screen that shows it.
// Blocks are the engine's ScheduleBlock plus a colour. A small subscribe/notify store, so the home
// screen's peek and the full schedule always show the same blocks.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import type { DateRange, ScheduleBlock } from './engine.ts';
import { normalizeBlock, normalizeHolidays } from './engine.ts';
import { colorOrDefault, normalizeColorNames } from './layout.ts';
import { normalizeSleep, type SleepPlan } from './sleep.ts';

export type BlockKind = 'work' | 'break';
/** `kind`: a break is time off, so nothing is blocked during it (missing = work). */
export interface UiBlock extends ScheduleBlock { color: string; kind?: BlockKind }
export interface ScheduleData {
  blocks: UiBlock[];
  holidays: DateRange[];
  /** The nightly sleep block (null = none). */
  sleep: SleepPlan | null;
  /** The "When do you sleep?" question was answered or skipped. */
  sleepAsked: boolean;
  /** What each colour is for, by colour id ("orange" -> "Fitness"). */
  colorNames: Record<string, string>;
  /** The first-time guide was finished or skipped. */
  tutorialDone: boolean;
}

const KEY = 'tint_schedule_v1';

/** Reads whatever was saved; a damaged or half-written entry is dropped, never thrown on. */
export function normalizeSchedule(raw: unknown): ScheduleData {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(r.blocks) ? r.blocks : [];
  const blocks: UiBlock[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const core = normalizeBlock(item);
    if (!core || seen.has(core.id)) continue;
    seen.add(core.id);
    const kind = (item as Record<string, unknown>).kind === 'break' ? 'break' : undefined;
    blocks.push({ ...core, color: colorOrDefault((item as Record<string, unknown>).color), ...(kind ? { kind } : {}) });
  }
  const sleep = normalizeSleep(r.sleep);
  return { blocks, holidays: normalizeHolidays(r.holidays), sleep, sleepAsked: r.sleepAsked === true || !!sleep, colorNames: normalizeColorNames(r.colorNames), tutorialDone: r.tutorialDone === true };
}

const EMPTY: ScheduleData = { blocks: [], holidays: [], sleep: null, sleepAsked: false, colorNames: {}, tutorialDone: false };
let data: ScheduleData = EMPTY;
let ready = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());

export function loadSchedule(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        data = normalizeSchedule(raw ? JSON.parse(raw) : null);
      } catch { data = EMPTY; }
      ready = true;
      emit();
    })();
  }
  return loading;
}

export const getSchedule = (): ScheduleData => data;

/** Replace the blocks (and keep them). Pass a function to change the current ones. */
export async function setBlocks(next: UiBlock[] | ((current: UiBlock[]) => UiBlock[])): Promise<void> {
  const blocks = typeof next === 'function' ? next(data.blocks) : next;
  data = { ...data, blocks };
  emit();
  try { await AsyncStorage.setItem(KEY, JSON.stringify(data)); } catch {}
  void remindersAfterChange();
}

/** Change the sleep block (null = no sleep block). Also marks the sleep question as answered. */
export async function setSleep(next: SleepPlan | null): Promise<void> {
  data = { ...data, sleep: next, sleepAsked: true };
  emit();
  try { await AsyncStorage.setItem(KEY, JSON.stringify(data)); } catch {}
}

/** The first-time guide is finished / skipped (true), or should be shown again (false). */
export async function setTutorialDone(done: boolean): Promise<void> {
  data = { ...data, tutorialDone: done };
  emit();
  try { await AsyncStorage.setItem(KEY, JSON.stringify(data)); } catch {}
}

/** What each colour is for. */
export async function setColorNames(next: Record<string, string>): Promise<void> {
  data = { ...data, colorNames: normalizeColorNames(next) };
  emit();
  try { await AsyncStorage.setItem(KEY, JSON.stringify(data)); } catch {}
}

/** Blocks and sleep changed together (a block that made room in sleep), saved in one go. */
export async function setBlocksAndSleep(blocks: UiBlock[], sleep: SleepPlan | null): Promise<void> {
  data = { ...data, blocks, sleep, sleepAsked: true };
  emit();
  try { await AsyncStorage.setItem(KEY, JSON.stringify(data)); } catch {}
  void remindersAfterChange();
}

/** Keeps the phone's reminders (10 min before a block starts, 5 before it ends) in step with the schedule. */
async function remindersAfterChange() {
  try {
    const { syncBlockAlerts } = await import('../utils/alerts');
    await syncBlockAlerts(data.blocks, data.holidays);
  } catch {}
}

export async function resetScheduleForTests(): Promise<void> { data = EMPTY; loading = null; ready = false; emit(); }

export function useSchedule(): ScheduleData & { ready: boolean } {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick(n => n + 1);
    listeners.add(fn);
    void loadSchedule();
    return () => { listeners.delete(fn); };
  }, []);
  return { ...data, ready };
}
