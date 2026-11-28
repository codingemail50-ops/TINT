// The person's schedule, kept on the phone (AsyncStorage) and shared by every screen that shows it.
// Blocks are the engine's ScheduleBlock plus a colour. A small subscribe/notify store, so the home
// screen's peek and the full schedule always show the same blocks.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import type { DateRange, ScheduleBlock } from './engine.ts';
import { normalizeBlock, normalizeHolidays } from './engine.ts';
import { colorOrDefault } from './layout.ts';

export interface UiBlock extends ScheduleBlock { color: string }
export interface ScheduleData { blocks: UiBlock[]; holidays: DateRange[] }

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
    blocks.push({ ...core, color: colorOrDefault((item as Record<string, unknown>).color) });
  }
  return { blocks, holidays: normalizeHolidays(r.holidays) };
}

let data: ScheduleData = { blocks: [], holidays: [] };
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
      } catch { data = { blocks: [], holidays: [] }; }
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

/** Keeps the phone's reminders (10 min before a block starts, 5 before it ends) in step with the schedule. */
async function remindersAfterChange() {
  try {
    const { syncBlockAlerts } = await import('../utils/alerts');
    await syncBlockAlerts(data.blocks, data.holidays);
  } catch {}
}

export async function resetScheduleForTests(): Promise<void> { data = { blocks: [], holidays: [] }; loading = null; ready = false; emit(); }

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
