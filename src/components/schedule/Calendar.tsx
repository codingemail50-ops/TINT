import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import Animated, {
  useSharedValue, useAnimatedStyle, withTiming, withDecay, cancelAnimation, runOnJS, useFrameCallback,
  useAnimatedReaction, Easing, type SharedValue,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Colors, Fonts, T } from '../../constants/theme';
import type { DateRange } from '../../schedule/engine.ts';
import { occurrencesOverlapping } from '../../schedule/engine.ts';
import type { UiBlock } from '../../schedule/store.ts';
import { layoutDay, monthGrid, startOfDayMs, endOfDayMs, textOn, heatLevel, fromYmd, ymd, clockLabel, shortRange, shortTime } from '../../schedule/layout.ts';
import { sleepOnDate, nightOf, sleepLength, hoursLabel, type SleepPlan } from '../../schedule/sleep.ts';
import type { ExamMark } from '../../schedule/exams.ts';
import { isRepeating } from '../../schedule/apply.ts';
import {
  HOUR_DAY, HOLD_MS, MOVE_SLOP, EDGE, CELL_GAP, WEEKDAY_ROW, phases, hourH, gutter, column, weekTop, maxScroll,
  zFromPinch, settleZ, anchoredScroll, hitBlock, draftRect, rectToMinutes, movedMinutes, cellAt, monthRowH, clamp, lerp,
} from '../../schedule/zoom.ts';

// The schedule's calendar: one view that zooms smoothly between Day, Week and Month.
// Every touch goes through one set of rules so gestures never get mixed up:
//   one finger, moves within the first second   -> scroll (never creates or picks anything up)
//   one finger, held still for 1 second          -> a ring fills under the finger, then a buzz:
//        on empty time  : a small square appears; drag diagonally to size it; lift = edit mode
//        on a block     : it lifts; move = carry it to a new time (drops there); lift still = edit mode
//   a short tap on the day                        -> nothing
//   a tap on the week or month                    -> opens that day (zooms in on it)
//   two fingers                                   -> zoom, always; scrolling stops for that touch
//   pull down when already at the top             -> back to the home screen

export interface WindowRect { x: number; y: number; w: number; h: number }
export type ZoomLevel = 0 | 1 | 2;

interface Props {
  z: SharedValue<number>;
  sheetY: SharedValue<number>;
  collapsedY: number;
  date: string;
  onSelectDate: (d: string) => void;
  blocks: UiBlock[];
  holidays: DateRange[];
  focusMins: Record<string, number>;
  interactive: boolean;
  level: ZoomLevel;
  width: number;
  height: number;
  /** Space at the bottom covered by the tab bar: the month fits above it, the day can scroll past it. */
  bottomInset?: number;
  /** The block open in edit mode is hidden here (it is shown in the edit card). */
  hiddenBlockId?: string | null;
  onCreate: (r: { date: string; startMin: number; endMin: number; rect: WindowRect }) => void;
  onEdit: (r: { blockId: string; date: string; rect: WindowRect }) => void;
  onMove: (blockId: string, date: string, startMin: number, endMin: number) => void;
  onSettle: (level: ZoomLevel) => void;
  onPullEnd: (collapse: boolean) => void;
  /** Swiped sideways on the week or the month: 1 = next, -1 = previous. */
  onStepPeriod?: (dir: 1 | -1) => void;
  /** The nightly sleep block (held for a second: onEditSleep with the morning that night ends on). */
  sleep?: SleepPlan | null;
  /** Exam days (YYYY-MM-DD -> marks) shown on the month. */
  exams?: Record<string, ExamMark[]>;
  onEditSleep?: (wakeDate: string, rect: WindowRect) => void;
}

/** One task as a small coloured tag inside a day of the month. */
interface MonthChip { title: string; color: string; isBreak: boolean }
interface Item { key: number; block: UiBlock; date: string; dayIdx: number; startMin: number; endMin: number; sub: number; subs: number }

// the two grey levels turn over in light mode; the orange ones (and the text on them) keep their colours
const HEAT_BG = [T('#141416'), T('#262626'), '#4a3320', '#9a4d12', '#ff6a00'];
const HEAT_FG = [T('#6a6a6a'), T('#ffffff'), '#ffffff', '#ffffff', '#000000'];
const MODE_NONE = 0, MODE_CREATE = 1, MODE_HOLD = 2, MODE_MOVE = 3, MODE_SLEEP = 4;
const LIFT = 0.75;          // a held block shrinks to this while it is carried
const SLEEP_KEY = 100000;   // hit keys from here up are sleep, not blocks

const buzz = async () => {
  if (Platform.OS === 'web') return;
  try { const H = await import('expo-haptics'); await H.impactAsync(H.ImpactFeedbackStyle.Medium); } catch {}
};

export const Calendar: React.FC<Props> = props => {
  const { z, sheetY, collapsedY, date, blocks, holidays, focusMins, interactive, level, width, height: fullH, hiddenBlockId } = props;
  const height = Math.max(0, fullH - (props.bottomInset ?? 0));   // the part you can see
  const today = ymd(new Date());
  const grid = useMemo(() => monthGrid(date), [date]);
  const rowIdx = Math.max(0, grid.dates.findIndex(w => w.includes(date)));
  const selIdx = (fromYmd(date).getDay() + 6) % 7;
  const week = grid.dates[rowIdx];

  // ── what is on the shown week (bars) and on every day of the month (heat) ──
  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    const byId = new Map(blocks.map(b => [b.id, b]));
    week.forEach((d, dayIdx) => {
      const from = startOfDayMs(d), to = endOfDayMs(d);
      const occ = occurrencesOverlapping(blocks, from - 86_400_000, to, holidays).flatMap(o => {
        const block = byId.get(o.blockId);
        if (!block || o.endMs <= from || o.startMs >= to) return [];
        return [{ block, startMin: Math.max(0, Math.round((o.startMs - from) / 60000)), endMin: Math.min(1440, Math.round((o.endMs - from) / 60000)) }];
      });
      const placed = layoutDay(occ.map((o, i) => ({ id: String(i), startMin: o.startMin, endMin: o.endMin })));
      placed.forEach(p => {
        const o = occ[Number(p.id)];
        out.push({ key: out.length, block: o.block, date: d, dayIdx, startMin: o.startMin, endMin: o.endMin, sub: p.col, subs: p.cols });
      });
    });
    return out;
  }, [blocks, holidays, week]);

  // sleep on each day of the shown week (the morning end of last night, the evening start of tonight)
  const sleepItems = useMemo(() => {
    const sl = props.sleep;
    if (!sl) return [];
    return week.flatMap((d, dayIdx) => sleepOnDate(sl, d).map(p => ({ ...p, dayIdx, date: d, mins: sleepLength(nightOf(sl, p.wakeDate)) })))
      .map((p, i) => ({ ...p, key: SLEEP_KEY + i }));
  }, [props.sleep, week]);

  const heat = useMemo(() => {
    const first = grid.dates[0][0], last = grid.dates[5][6];
    const planned: Record<string, number> = {};
    const chipsBy: Record<string, MonthChip[]> = {};
    const byId = new Map(blocks.map(b => [b.id, b]));
    const occ = occurrencesOverlapping(blocks, startOfDayMs(first) - 86_400_000, endOfDayMs(last), holidays).sort((a, b) => a.startMs - b.startMs);
    for (const o of occ) {
      planned[o.startDate] = (planned[o.startDate] ?? 0) + (o.endMs - o.startMs) / 60000;
      const b = byId.get(o.blockId);
      if (b) (chipsBy[o.startDate] ??= []).push({ title: b.title, color: b.color, isBreak: b.kind === 'break' });
    }
    return grid.dates.map(row => row.map(d => {
      const mins = d < today ? focusMins[d] ?? 0 : planned[d] ?? 0;
      return { d, mins, lvl: heatLevel(mins / 60), out: fromYmd(d).getMonth() !== grid.month, exam: props.exams?.[d] ?? [], chips: chipsBy[d] ?? [] };
    }));
  }, [blocks, holidays, grid, focusMins, today, props.exams]);

  // ── shared values (the animation thread reads these) ──
  const sel = useSharedValue(selIdx);
  const row = useSharedValue(rowIdx);
  useEffect(() => { sel.value = selIdx; row.value = rowIdx; }, [selIdx, rowIdx, sel, row]);

  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const scrollY = useSharedValue(Math.max(0, ((date === today ? nowMin - 90 : 7 * 60) * HOUR_DAY) / 60));
  const s0 = useSharedValue(0);
  const pulling = useSharedValue(0);
  const pinching = useSharedValue(0);
  const z0 = useSharedValue(0);
  const mode = useSharedValue(MODE_NONE);
  const fx = useSharedValue(0), fy = useSharedValue(0), fy0 = useSharedValue(0), scroll0 = useSharedValue(0);
  const fx0 = useSharedValue(0);
  const dx0 = useSharedValue(0), dy0 = useSharedValue(0);
  const draftOn = useSharedValue(0);
  const liftKey = useSharedValue(-1);
  const liftScale = useSharedValue(1);
  const ringX = useSharedValue(0), ringY = useSharedValue(0), ringP = useSharedValue(0), ringOn = useSharedValue(0);
  const rects = useSharedValue<number[]>([]);
  const axis = useSharedValue(0);          // one finger on the week/month: 0 not decided, 1 up/down, 2 sideways
  const slide = useSharedValue(0);         // the week/month slides in from the side after a swipe
  const spans = useSharedValue<number[]>([]);   // [key, startMin, endMin, ...] of the same blocks

  // blocks you can touch at Day zoom: the chosen day's, in page coordinates (scroll included later)
  useEffect(() => {
    const flat: number[] = [];
    const sp: number[] = [];
    const c = column(selIdx, selIdx, 0, width);
    for (const sl of sleepItems) {
      if (sl.dayIdx === selIdx) flat.push(sl.key, c.x, (sl.startMin * HOUR_DAY) / 60, c.w, ((sl.endMin - sl.startMin) * HOUR_DAY) / 60);
    }
    for (const it of items) {
      if (it.dayIdx !== selIdx) continue;
      const sw = c.w / it.subs;
      flat.push(it.key, c.x + sw * it.sub, (it.startMin * HOUR_DAY) / 60, sw, Math.max(24, ((it.endMin - it.startMin) * HOUR_DAY) / 60));
      sp.push(it.key, it.startMin, it.endMin);
    }
    rects.value = flat;
    spans.value = sp;
  }, [items, sleepItems, selIdx, width, rects, spans]);

  // where the calendar is on the screen (for the edit card's grow-from animation)
  const wrapRef = useRef<View>(null);
  const win = useRef({ x: 0, y: 0 });
  const measure = useCallback(() => { wrapRef.current?.measureInWindow?.((x, y) => { win.current = { x, y }; }); }, []);

  // the time shown on the square while it is being drawn
  const [draftLabel, setDraftLabel] = useState('');
  useAnimatedReaction(() => {
    if (!draftOn.value) return '';
    const c = column(sel.value, sel.value, 0, width);
    const r = draftRect(dx0.value, dy0.value, fx.value, fy.value + scrollY.value, c.x + 2, c.x + c.w - 2, 24 * HOUR_DAY);
    const m = rectToMinutes(r.top, r.height);
    return `${m.startMin}-${m.endMin}`;
  }, (cur, prev) => { if (cur !== prev) runOnJS(setDraftLabel)(cur); }, [width]);

  // the new start of a carried block (snapped to 15 minutes), shown while it moves.
  // (the shared values are read right here, not inside a helper, so the web build tracks them too)
  const movedStartOf = (m: number, key: number, sp: number[], dy: number) => {
    'worklet';
    if (m !== MODE_MOVE) return -1;
    for (let i = 0; i < sp.length; i += 3) if (sp[i] === key) return movedMinutes(sp[i + 1], sp[i + 2], dy).startMin;
    return -1;
  };
  const [moveLabel, setMoveLabel] = useState('');
  useAnimatedReaction(() => {
    const m = movedStartOf(mode.value, liftKey.value, spans.value, (fy.value + scrollY.value) - (fy0.value + scroll0.value));
    return m < 0 ? '' : String(m);
  }, (cur, prev) => { if (cur !== prev) runOnJS(setMoveLabel)(cur); });
  const moveStyle = useAnimatedStyle(() => {
    const m = movedStartOf(mode.value, liftKey.value, spans.value, (fy.value + scrollY.value) - (fy0.value + scroll0.value));
    return m < 0 ? { opacity: 0, top: 0 } : { opacity: 1, top: (m * HOUR_DAY) / 60 - 10 };
  });

  // keep scrolling while the finger rests near the top or bottom edge during a draw or a carry -- but only once the
  // finger has really moved: just holding near an edge must not scroll the day (that stretched the new block)
  useFrameCallback(() => {
    const m = mode.value;
    if (m !== MODE_CREATE && m !== MODE_MOVE) return;
    if (Math.abs(fy.value - fy0.value) < MOVE_SLOP * 2 && Math.abs(fx.value - fx0.value) < MOVE_SLOP * 2) return;
    const max = maxScroll(z.value, height);
    if (fy.value < EDGE) scrollY.value = Math.max(0, scrollY.value - 7);
    else if (fy.value > height - EDGE) scrollY.value = Math.min(max, scrollY.value + 7);
  });

  // ── JS side of the gestures ──
  const finishCreate = useCallback((left: number, top: number, w: number, h: number, scroll: number) => {
    const { startMin, endMin } = rectToMinutes(top, h);
    props.onCreate({ date, startMin, endMin, rect: { x: win.current.x + left, y: win.current.y + top - scroll, w, h } });
    draftOn.value = 0;
    mode.value = MODE_NONE;
  }, [date, props, draftOn, mode]);

  const openEditKey = useCallback((key: number, scroll: number) => {
    const it = items.find(i => i.key === key);
    mode.value = MODE_NONE;
    liftKey.value = -1;
    liftScale.value = withTiming(1, { duration: 120 });
    if (!it) return;
    const c = column(selIdx, selIdx, 0, width);
    const sw = c.w / it.subs;
    const top = (it.startMin * HOUR_DAY) / 60;
    // the held block is drawn shrunk (LIFT): the edit card grows from exactly what is on screen
    const w0 = sw, h0 = Math.max(24, ((it.endMin - it.startMin) * HOUR_DAY) / 60);
    props.onEdit({ blockId: it.block.id, date: it.date, rect: { x: win.current.x + c.x + sw * it.sub + (w0 * (1 - LIFT)) / 2, y: win.current.y + top - scroll + (h0 * (1 - LIFT)) / 2, w: w0 * LIFT, h: h0 * LIFT } });
  }, [items, selIdx, width, props, mode, liftKey, liftScale]);

  const finishMove = useCallback((key: number, dy: number) => {
    const it = items.find(i => i.key === key);
    if (it) {
      const m = movedMinutes(it.startMin, it.endMin, dy);
      if (m.startMin !== it.startMin) props.onMove(it.block.id, it.date, m.startMin, m.endMin);
    }
    // let the saved block take its new place before the lifted copy lets go
    setTimeout(() => { mode.value = MODE_NONE; liftKey.value = -1; liftScale.value = 1; }, 30);
  }, [items, props, mode, liftKey, liftScale]);

  const openSleepKey = useCallback((key: number, scroll: number) => {
    mode.value = MODE_NONE;
    liftKey.value = -1;
    const sl = sleepItems.find(x => x.key === key);
    if (!sl) return;
    const c = column(selIdx, selIdx, 0, width);
    props.onEditSleep?.(sl.wakeDate, { x: win.current.x + c.x, y: win.current.y + (sl.startMin * HOUR_DAY) / 60 - scroll, w: c.w, h: ((sl.endMin - sl.startMin) * HOUR_DAY) / 60 });
  }, [sleepItems, props, mode, liftKey, selIdx, width]);

  const settle = useCallback((l: ZoomLevel) => props.onSettle(l), [props]);

  const zoomTo = useCallback((target: ZoomLevel) => {
    z.value = withTiming(target, { duration: 300, easing: Easing.out(Easing.cubic) }, fin => { if (fin) runOnJS(settle)(target); });
  }, [z, settle]);

  // fingers on the week or month: that column (and row) becomes the chosen day, so zooming in opens it
  const focusAt = useCallback((px: number, py: number, zNow: number) => {
    const c = cellAt(px, py, zNow, width, height, selIdx);
    const d = zNow > 1.5 ? grid.dates[c.row][c.col] : week[c.col];
    if (d && d !== date) props.onSelectDate(d);
  }, [width, height, selIdx, grid, week, date, props]);

  const tapAt = useCallback((px: number, py: number) => {
    if (level === 0) return;
    focusAt(px, py, level);
    zoomTo(0);
  }, [level, focusAt, zoomTo]);

  // ── the gestures ──
  const pinch = Gesture.Pinch().enabled(interactive)
    .onStart(e => {
      pinching.value = 1;
      cancelAnimation(z);
      cancelAnimation(scrollY);
      z0.value = z.value;
      if (z.value > 0.5) runOnJS(focusAt)(e.focalX, e.focalY, z.value);
    })
    .onUpdate(e => {
      const hOld = hourH(z.value, height);
      const nz = zFromPinch(z0.value, e.scale);
      z.value = nz;
      scrollY.value = anchoredScroll(scrollY.value, e.focalY, hOld, hourH(nz, height), maxScroll(nz, height));
    })
    .onEnd(e => {
      const target = settleZ(z.value, e.velocity, z0.value);
      scrollY.value = withTiming(clamp(scrollY.value, 0, maxScroll(target, height)), { duration: 300 });
      z.value = withTiming(target, { duration: 300, easing: Easing.out(Easing.cubic) }, fin => { if (fin) runOnJS(settle)(target as ZoomLevel); });
    })
    .onFinalize(() => { pinching.value = 0; });

  // The hold. A real long-press detector: it fails the moment the finger travels more than MOVE_SLOP
  // before the second is up (that touch is a scroll), and it never fires for a tap or a short press.
  const finished = useSharedValue(0);
  const panScroll = useSharedValue(0);

  // What lifting the finger does once the hold has happened. Both the hold and the drag call it; it runs once.
  const release = () => {
    'worklet';
    if (finished.value) return;
    const m = mode.value;
    if (m === MODE_CREATE) {
      const c = column(sel.value, sel.value, 0, width);
      const r = draftRect(dx0.value, dy0.value, fx.value, fy.value + scrollY.value, c.x + 2, c.x + c.w - 2, 24 * HOUR_DAY);
      runOnJS(finishCreate)(r.left, r.top, r.width, r.height, scrollY.value);
    } else if (m === MODE_HOLD) {
      runOnJS(openEditKey)(liftKey.value, scrollY.value);
    } else if (m === MODE_MOVE) {
      runOnJS(finishMove)(liftKey.value, (fy.value + scrollY.value) - (fy0.value + scroll0.value));
    } else if (m === MODE_SLEEP) {
      runOnJS(openSleepKey)(liftKey.value, scrollY.value);   // sleep can't be drawn over or carried: holding it asks about sleep
    } else return;
    finished.value = 1;
  };

  const press = Gesture.LongPress().enabled(interactive && level === 0).minDuration(HOLD_MS).maxDistance(MOVE_SLOP)
    .onBegin(e => {
      if (pinching.value) return;
      finished.value = 0;
      // a new touch always starts clean: nothing left over from an earlier hold may swallow it
      if (mode.value !== MODE_NONE) { mode.value = MODE_NONE; draftOn.value = 0; liftKey.value = -1; liftScale.value = 1; }
      runOnJS(measure)();
      ringX.value = e.x;
      ringY.value = e.y;
      ringOn.value = 1;
      ringP.value = 0;
      ringP.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear });
    })
    .onStart(e => {
      ringOn.value = 0;
      if (pinching.value) return;
      runOnJS(buzz)();
      cancelAnimation(scrollY);
      fx.value = e.x; fy.value = e.y; fx0.value = e.x; fy0.value = e.y; scroll0.value = scrollY.value;
      const key = hitBlock(rects.value, e.x, e.y + scrollY.value);
      if (key >= SLEEP_KEY) {
        // sleep can't be drawn over or carried: the hold opens the sleep picker right away (no need to lift the finger),
        // so it is clear that holding does something
        liftKey.value = key;
        mode.value = MODE_SLEEP;
        finished.value = 1;
        runOnJS(openSleepKey)(key, scrollY.value);
      } else if (key >= 0) {
        liftKey.value = key;
        mode.value = MODE_HOLD;
        liftScale.value = withTiming(LIFT, { duration: 140, easing: Easing.out(Easing.quad) });
      } else {
        dx0.value = e.x;
        dy0.value = e.y + scrollY.value;
        draftOn.value = 1;
        mode.value = MODE_CREATE;
      }
    })
    // moving after the hold cancels this detector (the drag takes over), so only a clean lift counts here
    .onEnd((_, ok) => { if (ok) release(); })
    .onFinalize(() => { ringOn.value = 0; ringP.value = 0; });

  // One drag for one finger. Before the hold it scrolls the day (and pulls the sheet down at the top);
  // after the hold it sizes the new square or carries the block. It needs a little more movement to start
  // (10 px) than the hold allows (8 px), so a touch is always one or the other, never both.
  const pan = Gesture.Pan().enabled(interactive).maxPointers(1).minDistance(10)
    .onStart(() => {
      axis.value = 0;
      if (mode.value !== MODE_NONE) { panScroll.value = 0; return; }
      panScroll.value = 1;
      cancelAnimation(scrollY);
      s0.value = scrollY.value;
      pulling.value = 0;
    })
    .onUpdate(e => {
      if (pinching.value) return;
      if (!panScroll.value) {
        fx.value = e.x;
        fy.value = e.y;
        if (mode.value === MODE_HOLD && (Math.abs(e.x - fx0.value) > MOVE_SLOP || Math.abs(e.y - fy0.value) > MOVE_SLOP)) mode.value = MODE_MOVE;
        return;
      }
      // On the week and the month a sideways drag changes the week / month; up/down still scrolls or pulls home.
      // The direction is decided once, from the first real movement, so the two never get mixed up.
      if (axis.value === 0) {
        const ax = Math.abs(e.translationX), ay = Math.abs(e.translationY);
        if (ax > 10 || ay > 10) axis.value = z.value > 0.5 && ax > ay * 1.4 ? 2 : 1;
      }
      if (axis.value === 2) { slide.value = e.translationX * 0.3; return; }
      const next = s0.value - e.translationY;
      if (next < 0) {
        scrollY.value = 0;
        pulling.value = 1;
        sheetY.value = Math.min(collapsedY, -next * 0.9);
      } else {
        if (pulling.value) sheetY.value = 0;
        scrollY.value = Math.min(next, maxScroll(z.value, height));
      }
    })
    .onEnd(e => {
      if (!panScroll.value) { release(); return; }
      if (axis.value === 2) {
        const dir = e.translationX < -50 || e.velocityX < -700 ? 1 : e.translationX > 50 || e.velocityX > 700 ? -1 : 0;
        if (dir) {
          // the new week / month appears from the side the finger was heading
          slide.value = dir * width * 0.5;
          slide.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) });
          if (props.onStepPeriod) runOnJS(props.onStepPeriod)(dir as 1 | -1);
        } else slide.value = withTiming(0, { duration: 160 });
        return;
      }
      if (pulling.value && sheetY.value > 0) {
        pulling.value = 0;
        runOnJS(props.onPullEnd)(sheetY.value > 110 || e.velocityY > 900);
        return;
      }
      if (pinching.value) return;
      scrollY.value = withDecay({ velocity: -e.velocityY, clamp: [0, maxScroll(z.value, height)] });
    })
    // the finger is up: if a hold happened and nothing has finished it yet (it moved a hair, too little
    // to start this drag), finish it now
    .onFinalize(() => { panScroll.value = 0; axis.value = 0; release(); });

  const tap = Gesture.Tap().enabled(interactive && level >= 1).maxDuration(300).maxDistance(10)
    .onEnd((e, ok) => { if (ok) runOnJS(tapAt)(e.x, e.y); });

  const gesture = Gesture.Simultaneous(pinch, press, pan, tap);

  // computers: the mouse wheel scrolls, ctrl + wheel (a trackpad pinch) zooms
  const zoomEl = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || !interactive) return;
    const el = zoomEl.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey) {
        const rect = el.getBoundingClientRect();
        const focal = e.clientY - rect.top;
        cancelAnimation(z);
        const hOld = hourH(z.value, height);
        const nz = clamp(z.value + e.deltaY * 0.01, 0, 2);
        z.value = nz;
        scrollY.value = anchoredScroll(scrollY.value, focal, hOld, hourH(nz, height), maxScroll(nz, height));
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          if (z.value > 0.5) focusAt(e.clientX - rect.left, focal, z.value);
          zoomTo(Math.round(z.value) as ZoomLevel);
        }, 180);
      } else {
        cancelAnimation(scrollY);
        scrollY.value = clamp(scrollY.value + e.deltaY, 0, maxScroll(z.value, height));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); if (timer) clearTimeout(timer); };
  }, [interactive, z, scrollY, height, focusAt, zoomTo]);

  // ── styles that follow the zoom ──
  const contentStyle = useAnimatedStyle(() => {
    const { t2 } = phases(z.value);
    const s = Math.min(scrollY.value, maxScroll(z.value, height));
    return { transform: [{ translateX: slide.value }, { translateY: -s * (1 - t2) }], opacity: 1 - Math.min(0.6, Math.abs(slide.value) / (width * 0.9)) };
  });

  const draftStyle = useAnimatedStyle(() => {
    if (!draftOn.value) return { opacity: 0, left: 0, top: 0, width: 0, height: 0 };
    const c = column(sel.value, sel.value, 0, width);
    const r = draftRect(dx0.value, dy0.value, fx.value, fy.value + scrollY.value, c.x + 2, c.x + c.w - 2, 24 * HOUR_DAY);
    return { opacity: 1, left: r.left, top: r.top, width: r.width, height: r.height };
  });

  const ringStyle = useAnimatedStyle(() => ({
    opacity: ringOn.value ? 0.25 + 0.6 * ringP.value : 0,
    transform: [{ translateX: ringX.value - 28 }, { translateY: ringY.value - 28 }, { scale: 0.35 + 0.65 * ringP.value }],
  }));

  const todayIdx = week.indexOf(today);
  const nowStyle = useAnimatedStyle(() => {
    if (todayIdx < 0) return { opacity: 0 };
    const c = column(todayIdx, sel.value, z.value, width);
    const { t2 } = phases(z.value);
    return { opacity: c.w < 2 ? 0 : 1 - t2, left: c.x, width: c.w, top: weekTop(row.value, z.value, height) + (nowMin * hourH(z.value, height)) / 60 };
  });

  const draftMins = draftLabel ? draftLabel.split('-').map(Number) : null;
  const moveMin = moveLabel === '' ? null : Number(moveLabel);

  return (
    <View ref={wrapRef} onLayout={measure} style={{ width, height: fullH, overflow: 'hidden' }} testID="calendar">
      <GestureDetector gesture={gesture}>
        <View ref={zoomEl} style={StyleSheet.absoluteFill} testID="calendar-touch">
          {/* the month's heat map (fades in as the week folds into its row) */}
          {heat.map((r, ri) => r.map((c, ci) => (
            <HeatCell key={c.d} z={z} sel={sel} row={ri} col={ci} width={width} height={height} slide={slide} cell={c} today={c.d === today} chosen={c.d === date} />
          )))}

          <Animated.View style={[StyleSheet.absoluteFill, contentStyle]} pointerEvents="none">
            {Array.from({ length: 24 }, (_, h) => <HourMark key={h} h={h} z={z} row={row} width={width} height={height} />)}
            {sleepItems.map(sl => <SleepBar key={`s${sl.date}:${sl.startMin}`} part={sl} z={z} sel={sel} row={row} width={width} height={height} />)}
            {items.map(it => (
              <Bar key={`${it.block.id}:${it.date}:${it.startMin}`} item={it} z={z} sel={sel} row={row} width={width} height={height}
                hidden={hiddenBlockId === it.block.id} mode={mode} liftKey={liftKey} liftScale={liftScale}
                fy={fy} fy0={fy0} scrollY={scrollY} scroll0={scroll0} />
            ))}
            {/* the orange "now" line is drawn after the blocks and above them (a block that is on now never hides it) */}
            <Animated.View style={[styles.now, nowStyle]} testID="now-line"><View style={styles.nowDot} /></Animated.View>
            {/* while a block is carried: its new start time, in orange, on the hour column */}
            <Animated.View style={[styles.movePill, moveStyle]} testID="move-time">
              {moveMin !== null && <Text numberOfLines={1} style={styles.movePillText}>{shortTime(moveMin)}</Text>}
            </Animated.View>
            <Animated.View style={[styles.draft, draftStyle]} testID="draft-block">
              {draftMins && (
                <Text numberOfLines={1} style={styles.draftText}>{shortRange(draftMins[0], draftMins[1])}</Text>
              )}
            </Animated.View>
          </Animated.View>

          <Animated.View pointerEvents="none" style={[styles.ring, ringStyle]} />
        </View>
      </GestureDetector>
    </View>
  );
};

// ── one hour line and its label ──
const HourMark: React.FC<{ h: number; z: SharedValue<number>; row: SharedValue<number>; width: number; height: number }> = ({ h, z, row, width, height }) => {
  const line = useAnimatedStyle(() => {
    const { t2 } = phases(z.value);
    return { opacity: 1 - t2, top: weekTop(row.value, z.value, height) + h * hourH(z.value, height), left: gutter(z.value), width: Math.max(0, width - gutter(z.value) - 12) };
  });
  const long = useAnimatedStyle(() => ({ opacity: (1 - phases(z.value).t) * (1 - phases(z.value).t2), top: weekTop(row.value, z.value, height) + h * hourH(z.value, height) - 7 }));
  const longText = h === 0 ? '12 AM' : clockLabel(h * 60).replace(':00', '');
  return (
    <>
      <Animated.View style={[styles.hourLine, line]} />
      <Animated.Text style={[styles.hourLabel, long]}>{longText}</Animated.Text>
    </>
  );
};

// ── one block ──
interface BarProps {
  item: Item; z: SharedValue<number>; sel: SharedValue<number>; row: SharedValue<number>; width: number; height: number; hidden: boolean;
  mode: SharedValue<number>; liftKey: SharedValue<number>; liftScale: SharedValue<number>;
  fy: SharedValue<number>; fy0: SharedValue<number>; scrollY: SharedValue<number>; scroll0: SharedValue<number>;
}
const Bar: React.FC<BarProps> = ({ item, z, sel, row, width, height, hidden, mode, liftKey, liftScale, fy, fy0, scrollY, scroll0 }) => {
  const bg = item.block.color, fg = textOn(bg);
  const breakKind = item.block.kind === 'break';
  const geom = () => {
    'worklet';
    const zz = z.value;
    const c = column(item.dayIdx, sel.value, zz, width);
    const hh = hourH(zz, height);
    const sw = c.w / item.subs;
    return {
      x: c.x + sw * item.sub + 1.5, w: Math.max(0, sw - 3),
      top: weekTop(row.value, zz, height) + (item.startMin * hh) / 60 + 1,
      h: Math.max(zz < 1 ? 6 : 1, ((item.endMin - item.startMin) * hh) / 60 - 2),
    };
  };
  const style = useAnimatedStyle(() => {
    const g = geom();
    const { t, t2 } = phases(z.value);
    const lifted = liftKey.value === item.key && mode.value >= MODE_HOLD;
    const ty = lifted && mode.value === MODE_MOVE ? (fy.value + scrollY.value) - (fy0.value + scroll0.value) : 0;
    return {
      left: g.x, top: g.top, width: g.w, height: Math.max(g.h, z.value < 0.05 ? 24 : g.h),
      opacity: hidden ? 0 : (g.w < 2 ? 0 : 1) * (1 - t2) * (breakKind && !lifted ? 0.6 : 1),
      borderRadius: lerp(14, 5, t),
      transform: [{ translateY: ty }, { scale: lifted ? liftScale.value : 1 }],
      zIndex: lifted ? 50 : 1,
      borderWidth: lifted ? 2 : breakKind ? 2 : bg === '#000000' ? 1 : 0,
      borderStyle: breakKind && !lifted ? 'dashed' : 'solid',
      borderColor: lifted ? Colors.pop : breakKind ? (fg === '#FFFFFF' ? '#a8a8b2' : '#555555') : '#434343',
    };
  });
  const ghost = useAnimatedStyle(() => {
    const g = geom();
    const show = liftKey.value === item.key && mode.value === MODE_MOVE;
    return { opacity: show ? 1 : 0, left: g.x, top: g.top, width: g.w, height: Math.max(g.h, 24) };
  });
  const textStyle = useAnimatedStyle(() => ({ opacity: clamp(1 - phases(z.value).t * 1.8, 0, 1) }));
  const dur = item.endMin - item.startMin;
  const compact = dur < 40;          // 15 to 35 minutes: one line, title on the left and the time on the right
  const tall = dur >= 40;
  const isBreak = item.block.kind === 'break';
  const rep = isRepeating(item.block) ? ' ↻' : '';
  return (
    <>
      <Animated.View style={[styles.ghost, ghost]} />
      <Animated.View style={[styles.bar, { backgroundColor: bg }, style]} testID={`block-${item.block.id}`} accessibilityLabel={`${isBreak ? 'Break, ' : ''}${item.block.title}, ${clockLabel(item.startMin)} to ${clockLabel(item.endMin % 1440)}`}>
        <Animated.View style={[compact ? styles.barRow : styles.barInner, textStyle]}>
          {compact ? (
            <>
              <Text numberOfLines={1} style={[styles.barTitle, styles.barTitleRow, { color: fg }]}>{item.block.title}{rep}</Text>
              <Text numberOfLines={1} style={[styles.barTime, styles.barTimeRow, { color: fg }]}>{shortTime(item.startMin)}</Text>
            </>
          ) : (
            <>
              <Text numberOfLines={1} style={[styles.barTitle, { color: fg }]}>{item.block.title}</Text>
              {tall && <Text numberOfLines={1} style={[styles.barTime, { color: fg }]}>{isBreak ? 'Break · ' : ''}{clockLabel(item.startMin)} – {item.endMin >= 1440 ? '12:00 AM' : clockLabel(item.endMin)}</Text>}
              {!!rep && <Text style={[styles.rep, { color: fg }]}>↻</Text>}
            </>
          )}
        </Animated.View>
      </Animated.View>
    </>
  );
};

// ── sleep: there every night, drawn quietly under the blocks ──
const SleepBar: React.FC<{ part: { dayIdx: number; startMin: number; endMin: number; mins: number; wakeDate: string; date: string }; z: SharedValue<number>; sel: SharedValue<number>; row: SharedValue<number>; width: number; height: number }> = ({ part, z, sel, row, width, height }) => {
  const style = useAnimatedStyle(() => {
    const zz = z.value;
    const c = column(part.dayIdx, sel.value, zz, width);
    const hh = hourH(zz, height);
    const { t, t2 } = phases(zz);
    return {
      left: c.x + 1.5, width: Math.max(0, c.w - 3),
      top: weekTop(row.value, zz, height) + (part.startMin * hh) / 60 + 1,
      height: Math.max(1, ((part.endMin - part.startMin) * hh) / 60 - 2),
      opacity: (c.w < 2 ? 0 : 1) * (1 - t2),
      borderRadius: lerp(14, 5, t),
    };
  });
  const textStyle = useAnimatedStyle(() => ({ opacity: clamp(1 - phases(z.value).t * 1.8, 0, 1) }));
  const show = part.endMin - part.startMin >= 45;
  return (
    <Animated.View style={[styles.sleep, part.startMin === 0 && part.endMin < 1440 ? { justifyContent: 'flex-end' } : null, style]} testID={`sleep-${part.date}-${part.startMin === 0 ? 'am' : 'pm'}`} accessibilityLabel={`Sleep, ${hoursLabel(part.mins)}`}>
      {show && (
        <Animated.View style={[styles.sleepInner, textStyle]}>
          <Text style={styles.sleepTitle}>☾ Sleep</Text>
          <Text style={styles.sleepSub}>{hoursLabel(part.mins)} · hold to change</Text>
        </Animated.View>
      )}
    </Animated.View>
  );
};

// ── one day of the month heat map ──
interface CellProps {
  z: SharedValue<number>; sel: SharedValue<number>; row: number; col: number; width: number; height: number; slide: SharedValue<number>;
  cell: { d: string; mins: number; lvl: number; out: boolean; exam: ExamMark[]; chips: MonthChip[] }; today: boolean; chosen: boolean;
}
const HeatCell: React.FC<CellProps> = ({ z, sel, row, col, width, height, slide, cell, today, chosen }) => {
  const style = useAnimatedStyle(() => {
    const { t2 } = phases(z.value);
    if (t2 <= 0.001) return { opacity: 0, left: 0, top: 0, width: 0, height: 0 };
    const c = column(col, sel.value, z.value, width);
    const rh = monthRowH(height);
    return {
      opacity: t2 * (cell.out ? 0.4 : 1) * (1 - Math.min(0.6, Math.abs(slide.value) / (width * 0.9))),
      left: c.x + CELL_GAP / 2, width: Math.max(0, c.w - CELL_GAP),
      top: WEEKDAY_ROW + row * rh, height: rh - CELL_GAP,
      transform: [{ translateX: slide.value }],
    };
  });
  // how many task tags fit under the date (each 15 px), leaving room for an exam tag at the bottom
  const cellH = monthRowH(height) - CELL_GAP;
  const room = Math.floor((cellH - 26 - (cell.exam.length ? 20 : 4)) / 15);
  const shown = room >= cell.chips.length ? cell.chips : cell.chips.slice(0, Math.max(0, room - 1));
  const more = cell.chips.length - shown.length;
  return (
    <Animated.View pointerEvents="none" style={[styles.cell, { backgroundColor: HEAT_BG[cell.lvl] }, today && styles.cellToday, chosen && styles.cellChosen, style]} testID={`month-day-${cell.d}`}
      accessibilityLabel={cell.exam.length ? `${cell.d}, ${cell.exam.map(x => x.name).join(', ')}` : undefined}>
      <Text style={[styles.cellNum, { color: HEAT_FG[cell.lvl] }]}>{fromYmd(cell.d).getDate()}</Text>
      {shown.map((c, i) => (
        <View key={i} testID={`chip-${cell.d}-${i}`} style={[styles.chip, { backgroundColor: c.color }, c.color === '#000000' && styles.chipEdge, c.isBreak && styles.chipBreak]}>
          <Text numberOfLines={1} style={[styles.chipText, { color: textOn(c.color) }]}>{c.title}</Text>
        </View>
      ))}
      {more > 0 && <Text style={[styles.chipMore, { color: HEAT_FG[cell.lvl] }]} testID={`more-${cell.d}`}>+{more} more</Text>}
      {cell.exam.length > 0 && (
        <View style={styles.examTag} testID={`exam-${cell.d}`}>
          <Text numberOfLines={1} style={styles.examTagText}>{cell.exam[0].part === 'end' ? `${cell.exam[0].tag} ✓` : cell.exam[0].tag}</Text>
        </View>
      )}
      {cell.mins > 0 && <Text style={[styles.cellMins, { color: HEAT_FG[cell.lvl] }]}>{cell.mins >= 60 ? `${Math.floor(cell.mins / 60)}h${cell.mins % 60 ? String(Math.round(cell.mins % 60)).padStart(2, '0') : ''}` : `${Math.round(cell.mins)}m`}</Text>}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  hourLine: { position: 'absolute', height: 1, backgroundColor: T('#1c1c20') },
  hourLabel: { position: 'absolute', left: 14, width: 44, fontSize: 11, fontFamily: Fonts.regular, color: Colors.textMuted },
  hourLabelShort: { position: 'absolute', left: 10, width: 24, fontSize: 9, fontFamily: Fonts.regular, color: Colors.textMuted },
  now: { position: 'absolute', height: 2, backgroundColor: Colors.pop, zIndex: 20, elevation: 20 },
  nowDot: { position: 'absolute', left: -5, top: -4, width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.pop },
  bar: { position: 'absolute', overflow: 'hidden' },
  barInner: { flex: 1, paddingVertical: 7, paddingHorizontal: 10 },
  barRow: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 8 },
  barTitleRow: { flexShrink: 1 },
  barTimeRow: { marginTop: 0, marginLeft: 'auto', flexShrink: 0 },
  barTitle: { fontSize: 14, fontFamily: Fonts.semibold },
  barTime: { fontSize: 11, fontFamily: Fonts.regular, opacity: 0.75, marginTop: 2 },
  rep: { position: 'absolute', right: 9, top: 7, fontSize: 12, fontFamily: Fonts.semibold, opacity: 0.85 },
  sleep: { position: 'absolute', overflow: 'hidden', backgroundColor: T('#111116'), borderWidth: 1, borderStyle: 'dashed', borderColor: T('#2b2b33') },
  sleepInner: { paddingVertical: 7, paddingHorizontal: 10 },
  sleepTitle: { fontSize: 13, fontFamily: Fonts.semibold, color: T('#8d8d99') },
  sleepSub: { fontSize: 11, fontFamily: Fonts.regular, color: T('#5d5d68'), marginTop: 2 },
  ghost: { position: 'absolute', borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: T('#555') },
  draft: { position: 'absolute', backgroundColor: T('#292929'), borderRadius: 12, borderWidth: 2, borderColor: Colors.pop, overflow: 'hidden', justifyContent: 'flex-start' },
  draftText: { color: T('#fff'), fontSize: 11, fontFamily: Fonts.semibold, paddingHorizontal: 8, paddingTop: 6 },
  movePill: { position: 'absolute', left: 3, height: 20, borderRadius: 10, backgroundColor: Colors.pop, paddingHorizontal: 6, justifyContent: 'center' },
  movePillText: { color: T('#000'), fontSize: 11, fontFamily: Fonts.bold },
  ring: { position: 'absolute', left: 0, top: 0, width: 56, height: 56, borderRadius: 28, borderWidth: 3, borderColor: Colors.pop, backgroundColor: T('rgba(255,106,0,0.12)') },
  cell: { position: 'absolute', borderRadius: 12, padding: 6 },
  cellToday: { borderWidth: 2, borderColor: T('#ffffff') },
  cellChosen: { borderWidth: 2, borderColor: Colors.pop },
  cellNum: { fontSize: 13, fontFamily: Fonts.semibold },
  chip: { height: 13, marginTop: 2, borderRadius: 4, paddingHorizontal: 3, justifyContent: 'center', overflow: 'hidden' },
  chipEdge: { borderWidth: 1, borderColor: T('#434343') },
  chipBreak: { opacity: 0.6, borderWidth: 1, borderStyle: 'dashed', borderColor: T('#a8a8b2') },
  chipText: { fontSize: 8.5, lineHeight: 11, fontFamily: Fonts.semibold },
  chipMore: { fontSize: 8.5, marginTop: 2, fontFamily: Fonts.semibold, opacity: 0.8 },
  examTag: { position: 'absolute', left: 3, right: 3, bottom: 4, borderRadius: 8, backgroundColor: Colors.pop, paddingVertical: 2, alignItems: 'center' },
  examTagText: { fontSize: 9, fontFamily: Fonts.bold, color: T('#000') },
  cellMins: { position: 'absolute', right: 4, top: 8, fontSize: 8.5, fontFamily: Fonts.semibold, opacity: 0.85 },
});
