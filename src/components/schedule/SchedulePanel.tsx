import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, AppState } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS, interpolate, Extrapolation, Easing, type SharedValue } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Colors, Fonts, T } from '../../constants/theme';
import { occurrencesOverlapping } from '../../schedule/engine.ts';
import { moveOccurrence, removeBlock } from '../../schedule/edits.ts';
import { getSchedule, setBlocks, setSleep, setBlocksAndSleep, setColorNames, setTutorialDone, syncSoon, useSchedule, type UiBlock } from '../../schedule/store.ts';
import { makeRoom, shortestAfter, outsideSleep, setNight, nightOf, sleepLength, isUnhealthy, hoursLabel, nightLabel, sleepBlocks, DEFAULT_SLEEP, type Night, type SleepPlan } from '../../schedule/sleep.ts';
import { DEFAULT_BLOCK_COLOR, meaningOf, ymd, fromYmd, addDays, addMonths, weekDates, startOfDayMs, endOfDayMs, durationLabel } from '../../schedule/layout.ts';
import { isDaily, isRepeating, saveEdit } from '../../schedule/apply.ts';
import { phases, gutter, clamp, RIGHT_PAD } from '../../schedule/zoom.ts';
import { loadFocusLog, subscribeFocusLog } from '../../utils/focusLog';
import { setTabSwipeLocked } from '../../utils/uiLocks';
import { Calendar, type ZoomLevel, type WindowRect } from './Calendar';
import { EditBlock, UndoToast, type EditState } from './EditBlock';
import type { ExamMark } from '../../schedule/exams.ts';
import { Ask, SleepEditor, type AskState, type SleepEdit } from './SleepDialogs';
import { ScheduleSettings, SettingsButton } from './ScheduleSettings';
import { Tutorial, EDIT_HINT, TUTORIAL_STEPS } from './Tutorial';
import { Portal } from '../../utils/overlayPortal';
import { subscribeTutorial } from '../../utils/tutorialRequest';
import { getTourStep, subscribeTour } from '../../utils/appTour';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// The schedule as a sheet on the home screen.
//   peek : the top of today, above the tab bar, where the task list used to be (tap or swipe up to open)
//   full : the date, the week strip and the calendar (Day / Week / Month, one smooth zoom)
// Pull down at the top of the day, or drag the date area down, and the home screen comes back.

export const PEEK_HEIGHT = 150;   // a little lower than before, so a second exam card peeks out above it
const STRIP_H = 78;           // the week's day names and numbers, with room under them for the "Today" tag
const TITLE_H = 70;
const PEEK_BODY_TOP = 72;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface Props {
  containerHeight: number;
  containerWidth?: number;
  bottomInset: number;
  startOpen?: boolean;
  /** The Today tab is the one on screen. Coming back to it always shows today. */
  visible?: boolean;
  /** Exam days to mark on the month (from the exams the person picked). */
  exams?: Record<string, ExamMark[]>;
  onModeChange?: (mode: 'peek' | 'full') => void;
}

const dayTitle = (d: string) => { const x = fromYmd(d); return `${WEEKDAYS[x.getDay()]} ${x.getDate()}`; };

export const SchedulePanel: React.FC<Props> = ({ containerHeight, containerWidth, bottomInset, startOpen, visible = true, exams, onModeChange }) => {
  const { blocks, holidays, sleep, sleepAsked, ready, colorNames, tutorialDone } = useSchedule();
  const today = ymd(new Date());
  const insets = useSafeAreaInsets();
  const topPad = Math.max(insets.top, 24) + 8;                 // the day's name starts below the phone's status bar
  const headerH = topPad + TITLE_H + 2 + STRIP_H;
  const [sleepUndo, setSleepUndo] = useState<SleepPlan | null>(null);   // "Sleep block turned off · Undo"
  const sleepUndoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [date, setDate] = useState(today);
  const [level, setLevel] = useState<ZoomLevel>(0);
  const [mode, setMode] = useState<'peek' | 'full'>(startOpen ? 'full' : 'peek');
  const [width, setWidth] = useState(containerWidth ?? 390);
  const [focusMins, setFocusMins] = useState<Record<string, number>>({});
  const [edit, setEdit] = useState<EditState | null>(null);
  const [undo, setUndo] = useState<{ edit: EditState; block: UiBlock | null } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [ask, setAsk] = useState<AskState | null>(null);
  const [sleepEdit, setSleepEdit] = useState<SleepEdit | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [tStep, setTStep] = useState(0);            // the first-time guide: which step
  const [replay, setReplay] = useState(false);       // the guide shown again on request (not saved: only this time)
  const zoomedOut = useRef(false);

  const collapsedY = Math.max(0, containerHeight - bottomInset - PEEK_HEIGHT);
  const sheetY = useSharedValue(startOpen ? 0 : collapsedY);
  const z = useSharedValue(0);
  const full = mode === 'full';

  useEffect(() => { if (containerHeight > 0 && mode === 'peek') sheetY.value = collapsedY; }, [collapsedY]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTabSwipeLocked(full); return () => setTabSwipeLocked(false); }, [full]);

  // ── sleep ──
  const askUser = useCallback((a: Omit<AskState, 'resolve'>) => new Promise<boolean>(resolve => setAsk({ ...a, resolve })), []);
  const showNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  }, []);
  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); }, []);

  /** "Reduce your sleep to X?" and, under 6 hours, "that's unhealthy, keep it?". True = go ahead. */
  const confirmLessSleep = useCallback(async (after: number, before: number, when: string) => {
    const yes = await askUser({
      title: `Reduce your sleep to ${hoursLabel(after)}?`,
      body: `This cuts your sleep ${when} from ${hoursLabel(before)} to ${hoursLabel(after)}.`,
      yes: 'Reduce sleep', no: 'Keep sleep',
    });
    if (!yes || !isUnhealthy(after)) return yes;
    return askUser({
      title: `Your sleep is now ${hoursLabel(after)}`,
      body: 'Under 6 hours of sleep is unhealthy. Keep it anyway?',
      yes: `Keep ${hoursLabel(after)}`, no: 'Go back', warn: true,
    });
  }, [askUser]);

  // opened: look at what the account has saved online (another phone or laptop may have changed it)
  useEffect(() => { if (full) syncSoon(); }, [full]);
  // the account already answered the sleep question (on another device) while it was open: close it
  useEffect(() => { if (sleepAsked && sleepEdit?.first) setSleepEdit(null); }, [sleepAsked]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the first time the full schedule opens: when do you sleep?
  const askedSleep = useRef(false);
  useEffect(() => {
    if (!full || !ready || sleepAsked || askedSleep.current) return;
    askedSleep.current = true;
    setSleepEdit({ key: `f${Date.now()}`, wakeDate: addDays(ymd(new Date()), 1), night: { bed: DEFAULT_SLEEP.bed, wake: DEFAULT_SLEEP.wake }, everyNight: true, first: true });
  }, [full, ready, sleepAsked]);

  const openSleep = useCallback((wakeDate: string, from?: WindowRect) => {
    const sl = getSchedule().sleep;
    if (!sl) { setSleepEdit({ key: `s${Date.now()}`, wakeDate, night: { bed: DEFAULT_SLEEP.bed, wake: DEFAULT_SLEEP.wake }, everyNight: true, first: true, from }); return; }
    setSleepEdit({ key: `s${Date.now()}`, wakeDate, night: nightOf(sl, wakeDate), everyNight: !sl.nights[wakeDate], first: false, from });
  }, []);

  const onSleepSave = useCallback(async (n: Night, everyNight: boolean) => {
    const st = sleepEdit;
    if (!st) return;
    setSleepEdit(null);
    const cur = getSchedule().sleep;
    const after = sleepLength(n);
    if (cur && !st.first) {
      const before = sleepLength(everyNight ? { bed: cur.bed, wake: cur.wake } : nightOf(cur, st.wakeDate));
      if (after < before && !(await confirmLessSleep(after, before, everyNight ? 'every night' : 'that night'))) {
        setSleepEdit({ ...st, key: `r${Date.now()}`, night: n, everyNight });   // back to the picker
        return;
      }
    } else if (isUnhealthy(after)) {
      const keep = await askUser({ title: `Only ${hoursLabel(after)} of sleep?`, body: 'Under 6 hours of sleep is unhealthy. Keep it anyway?', yes: `Keep ${hoursLabel(after)}`, no: 'Go back', warn: true });
      if (!keep) { setSleepEdit({ ...st, key: `r${Date.now()}`, night: n }); return; }
    }
    void setSleep(setNight(cur, st.wakeDate, n, everyNight || !cur));
  }, [sleepEdit, confirmLessSleep, askUser]);

  const onSleepCancel = useCallback(() => {
    const st = sleepEdit;
    setSleepEdit(null);
    if (st?.first && !getSchedule().sleep) void setSleep(null);   // "Not now": don't ask again (Schedule settings has it)
  }, [sleepEdit]);

  // past days of the month heat map show what was really focused
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const by: Record<string, number> = {};
      for (const e of await loadFocusLog()) {
        const t = new Date(e.date);
        if (Number.isNaN(t.getTime())) continue;
        const k = ymd(t);
        by[k] = (by[k] ?? 0) + (Number.isFinite(e.mins) ? e.mins : 0);
      }
      if (alive) setFocusMins(by);
    };
    void load();
    const off = subscribeFocusLog(() => { void load(); });
    return () => { alive = false; off(); };
  }, []);

  // The schedule always opens on today, on the day view: when it is opened, when you come back to the Today tab or to
  // the app, and when midnight passes. (It used to stay on whatever day you last swiped to, even weeks away.)
  const goToday = useCallback(() => { setDate(ymd(new Date())); setLevel(0); z.value = 0; }, [z]);
  useEffect(() => { if (visible) goToday(); }, [visible, goToday]);
  useEffect(() => { goToday(); }, [today, goToday]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s === 'active') goToday(); });
    return () => sub.remove();
  }, [goToday]);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const applyMode = useCallback((m: 'peek' | 'full') => {
    const changed = m !== modeRef.current;
    setMode(m);
    onModeChange?.(m);
    if (changed) goToday();          // opening or closing the sheet: today. (A small drag that ends where it started keeps the day.)
  }, [onModeChange, goToday]);

  const snapTo = useCallback((m: 'peek' | 'full') => {
    sheetY.value = withTiming(m === 'full' ? 0 : collapsedY, { duration: 260, easing: Easing.out(Easing.cubic) });
    applyMode(m);
  }, [sheetY, collapsedY, applyMode]);

  // drag the sheet by its top part (in the peek that is everything you can see)
  const dragStart = useSharedValue(0);
  const stripX = useSharedValue(0);
  const drag = Gesture.Pan().activeOffsetY([-8, 8])
    .onStart(() => { dragStart.value = sheetY.value; })
    .onUpdate(e => { sheetY.value = Math.min(collapsedY, Math.max(0, dragStart.value + e.translationY)); })
    .onEnd(e => {
      const v = e.velocityY;
      const toFull = v < -500 ? true : v > 500 ? false : sheetY.value < collapsedY / 2;
      sheetY.value = withTiming(toFull ? 0 : collapsedY, { duration: 240, easing: Easing.out(Easing.cubic) });
      runOnJS(applyMode)(toFull ? 'full' : 'peek');
    });
  const openTap = Gesture.Tap().enabled(!full).onEnd((_e, ok) => { if (ok) runOnJS(snapTo)('full'); });
  const topGesture = Gesture.Race(drag, openTap);

  const zoomTo = useCallback((l: ZoomLevel) => {
    z.value = withTiming(l, { duration: 300, easing: Easing.out(Easing.cubic) }, fin => { if (fin) runOnJS(setLevel)(l); });
  }, [z]);

  // ── the first-time guide ── (waits while the tour of the tabs is on, see utils/appTour.ts)
  const [touring, setTouring] = useState(getTourStep() !== null);
  useEffect(() => subscribeTour(s => setTouring(s !== null)), []);
  const tutorialOn = full && ready && sleepAsked && !touring && (!tutorialDone || replay);
  // step 0 is shown over the home screen while the sheet is still closed: "swipe the orange bar up"
  const openStepOn = !full && ready && !touring && (!tutorialDone || replay) && tStep === 0;
  const handleRef = useRef<View>(null);
  const [handleY, setHandleY] = useState<number | null>(null);
  const measureHandle = useCallback(() => { handleRef.current?.measureInWindow?.((_x, y) => { if (Number.isFinite(y) && y > 0) setHandleY(y); }); }, []);
  useEffect(() => { if (!openStepOn) return; const t = setTimeout(measureHandle, 350); return () => clearTimeout(t); }, [openStepOn, measureHandle, containerHeight]);
  // the schedule was opened: the first step is done
  useEffect(() => { if (full && !touring && (!tutorialDone || replay) && tStep === 0) setTStep(1); }, [full]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tutorialOnRef = useRef(false);
  tutorialOnRef.current = tutorialOn;
  const nextStep = useCallback((from?: number) => setTStep(cur => {
    if (!tutorialOnRef.current) return cur;
    if (from !== undefined && cur !== from) return cur;          // an action for a step we are not on does nothing
    if (cur >= TUTORIAL_STEPS - 1) { void setTutorialDone(true); setReplay(false); return 0; }
    return cur + 1;
  }), []);
  const skipTutorial = useCallback(() => { void setTutorialDone(true); setReplay(false); setTStep(0); }, []);
  // "Show the tutorial again": back to the closed schedule, and from the very first step
  const restartTutorial = useCallback(() => { setTStep(0); zoomedOut.current = false; setReplay(true); snapTo('peek'); }, [snapTo]);
  // "Show the tutorial again" in Settings
  const restartRef = useRef(restartTutorial);
  restartRef.current = restartTutorial;
  useEffect(() => subscribeTutorial(() => restartRef.current()), []);
  // zoomed out and back to the day: the zoom step is done
  useEffect(() => {
    if (!tutorialOn || tStep !== 4) return;
    if (level > 0) zoomedOut.current = true;
    else if (zoomedOut.current) { zoomedOut.current = false; nextStep(4); }
  }, [level, tStep, tutorialOn, nextStep]);
  // opening the settings finishes the last step
  useEffect(() => { if (tutorialOn && tStep === 5 && settingsOpen) { nextStep(5); showNotice("That's it, you're a pro. Hold a time to add your first block."); } }, [settingsOpen]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── edit mode ──
  const openNew = useCallback((r: { date: string; startMin: number; endMin: number; rect: WindowRect }) => {
    nextStep(1);
    setEdit({ key: `n${Date.now()}`, blockId: null, date: r.date, startMin: r.startMin, endMin: r.endMin, title: '', color: DEFAULT_BLOCK_COLOR, repeat: false, kind: 'work', from: r.rect });
  }, [nextStep]);
  const openExisting = useCallback((r: { blockId: string; date: string; rect: WindowRect }) => {
    const b = getSchedule().blocks.find(x => x.id === r.blockId);
    if (!b) return;
    setEdit({ key: `e${Date.now()}`, blockId: b.id, date: r.date, startMin: b.startMin, endMin: b.endMin, title: b.title, color: b.color, repeat: isDaily(b), kind: b.kind ?? 'work', from: r.rect });
  }, []);
  const onDone = useCallback(async (raw: EditState) => {
    setEdit(null);
    nextStep(2);
    // no name typed: the colour's meaning becomes the name (orange -> "Fitness")
    const meaning = meaningOf(getSchedule().colorNames, raw.color);
    const s = !raw.title.trim() && meaning ? { ...raw, title: meaning } : raw;
    const sl = getSchedule().sleep;
    const fix = sl && !s.blockId ? makeRoom(sl, s.date, s.startMin, s.endMin, s.repeat) : null;
    if (!sl || !fix) { void setBlocks(cur => saveEdit(cur, s)); return; }
    const first = fix.cuts[0];
    if (fix.possible && await confirmLessSleep(shortestAfter(fix), first.before, s.repeat ? 'every night' : 'that night')) {
      void setBlocksAndSleep(saveEdit(getSchedule().blocks, s), fix.plan);
      return;
    }
    // sleep stays: the block keeps only its time outside sleep
    const free = outsideSleep(sl, s.date, s.startMin, s.endMin);
    if (free) { void setBlocks(cur => saveEdit(cur, { ...s, ...free })); showNotice('Sleep kept · the block was shortened'); }
    else showNotice('Sleep kept · that time is all sleep, so nothing was added');
  }, [confirmLessSleep, showNotice, nextStep]);
  const onDelete = useCallback((s: EditState) => {
    const existing = s.blockId ? getSchedule().blocks.find(b => b.id === s.blockId) ?? null : null;
    if (existing) void setBlocks(cur => removeBlock(cur, existing.id) as UiBlock[]);
    if (tutorialOnRef.current && tStep === 2) setTStep(1);     // nothing to move yet: back to adding one
    setEdit(null);
    setUndo({ edit: s, block: existing });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndo(null), 5000);
  }, []);
  const onUndo = useCallback(() => {
    const u = undo;
    if (!u) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo(null);
    if (u.block) void setBlocks(cur => (cur.some(b => b.id === u.block!.id) ? cur : [...cur, u.block!]));
    setEdit({ ...u.edit, key: `u${Date.now()}` });
  }, [undo]);
  const onMove = useCallback(async (id: string, d: string, s: number, e: number) => {
    nextStep(3);
    const { sleep: sl, blocks: cur } = getSchedule();
    const b = cur.find(x => x.id === id);
    const fix = sl && b ? makeRoom(sl, d, s, e, isRepeating(b)) : null;
    const moved = (list: UiBlock[]) => moveOccurrence(list, id, d, { date: d, startMin: s, endMin: e }, 'all') as UiBlock[];
    if (!fix) { void setBlocks(moved); return; }
    if (!fix.possible) { showNotice("That's your sleep · the block stayed where it was"); return; }
    if (await confirmLessSleep(shortestAfter(fix), fix.cuts[0].before, b && isRepeating(b) ? 'every night' : 'that night')) {
      void setBlocksAndSleep(moved(getSchedule().blocks), fix.plan);
    }
  }, [confirmLessSleep, showNotice, nextStep]);
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); if (sleepUndoTimer.current) clearTimeout(sleepUndoTimer.current); }, []);
  const turnSleepOff = useCallback(() => {
    const prev = getSchedule().sleep;
    if (!prev) return;
    void setSleep(null);
    setSleepUndo(prev);
    if (sleepUndoTimer.current) clearTimeout(sleepUndoTimer.current);
    sleepUndoTimer.current = setTimeout(() => setSleepUndo(null), 5000);
  }, []);
  const undoSleepOff = useCallback(() => {
    const prev = sleepUndo;
    if (sleepUndoTimer.current) clearTimeout(sleepUndoTimer.current);
    setSleepUndo(null);
    if (prev) void setSleep(prev);
  }, [sleepUndo]);

  // ── header text ──
  const week = weekDates(date);
  const stats = useMemo(() => {
    const day = (d: string) => occurrencesOverlapping(blocks, startOfDayMs(d), endOfDayMs(d), holidays);
    const a = day(date), b = day(today);
    const mins = (o: typeof a) => o.reduce((s, x) => s + (x.endMs - x.startMs) / 60000, 0);
    return { count: a.length, mins: mins(a), todayCount: b.length, todayMins: mins(b) };
  }, [blocks, holidays, date, today]);
  const weekTitle = `${fromYmd(week[0]).getDate()} – ${fromYmd(week[6]).getDate()} ${MONTHS_SHORT[fromYmd(week[6]).getMonth()]}`;
  const monthTitle = fromYmd(date).toLocaleDateString(undefined, { month: 'long' });
  const daySub = `${date === today ? 'Today' : fromYmd(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${stats.count} block${stats.count === 1 ? '' : 's'} · ${durationLabel(stats.mins)} planned`;

  // titles hand over one after the other (never two titles on top of each other)
  const fadeOut = (p: number) => { 'worklet'; return clamp(1 - p / 0.55, 0, 1); };
  const fadeIn = (p: number) => { 'worklet'; return clamp((p - 0.45) / 0.55, 0, 1); };
  const dayT = useAnimatedStyle(() => ({ opacity: fadeOut(phases(z.value).t) }));
  const weekT = useAnimatedStyle(() => ({ opacity: Math.min(fadeIn(phases(z.value).t), fadeOut(phases(z.value).t2)) }));
  const monthT = useAnimatedStyle(() => ({ opacity: fadeIn(phases(z.value).t2) }));
  const gear = useAnimatedStyle(() => ({ opacity: 1 - phases(z.value).t }));

  // (a hook: it must stay ABOVE the `containerHeight <= 0` early return below, or the number of hooks changes between renders and the app crashes)
  const stripStyle = useAnimatedStyle(() => ({ transform: [{ translateX: stripX.value }], opacity: 1 - Math.min(0.5, Math.abs(stripX.value) / (width * 0.8)) }));

  const bodyH = Math.max(0, containerHeight - headerH);

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetY.value }],
    borderTopLeftRadius: interpolate(sheetY.value, [0, 80], [0, 26], Extrapolation.CLAMP),
    borderTopRightRadius: interpolate(sheetY.value, [0, 80], [0, 26], Extrapolation.CLAMP),
    borderTopWidth: interpolate(sheetY.value, [0, 60], [0, 2.5], Extrapolation.CLAMP),
  }));
  const bodyStyle = useAnimatedStyle(() => ({ top: interpolate(sheetY.value, [0, collapsedY || 1], [headerH, PEEK_BODY_TOP], Extrapolation.CLAMP) }));
  const fullHead = useAnimatedStyle(() => ({ opacity: interpolate(sheetY.value, [0, (collapsedY || 1) * 0.5], [1, 0], Extrapolation.CLAMP) }));
  const peekHead = useAnimatedStyle(() => ({ opacity: interpolate(sheetY.value, [(collapsedY || 1) * 0.5, collapsedY || 1], [0, 1], Extrapolation.CLAMP) }));

  if (containerHeight <= 0) return null;

  const step = (dir: 1 | -1) => setDate(d => (level === 2 ? addMonths(d, dir) : addDays(d, 7 * dir)));
  // Swipe the date strip sideways to move a week (or a month, when zoomed out to the month). It follows the finger and the
  // new week slides in from the side (it used to jump after the finger was lifted, which felt stuck).
  const stripSwipe = Gesture.Pan().activeOffsetX([-8, 8]).failOffsetY([-40, 40])
    .onUpdate(e => { stripX.value = e.translationX * 0.6; })
    .onEnd(e => {
      const dir = e.translationX < -40 || e.velocityX < -600 ? 1 : e.translationX > 40 || e.velocityX > 600 ? -1 : 0;
      if (dir) {
        stripX.value = dir * width * 0.35;
        stripX.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) });
        runOnJS(step)(dir as 1 | -1);
      } else stripX.value = withTiming(0, { duration: 160 });
    });
  const pickStrip = (d: string) => { setDate(d); if (level > 0) zoomTo(0); };

  return (
    <Animated.View testID="schedule-sheet" onLayout={e => setWidth(e.nativeEvent.layout.width)} style={[styles.sheet, { height: containerHeight }, sheetStyle]}>
      <GestureDetector gesture={topGesture}>
        <View ref={handleRef} onLayout={measureHandle} style={[styles.top, { height: full ? headerH : PEEK_HEIGHT + bottomInset }]} testID="schedule-handle" accessibilityLabel={full ? 'Schedule' : 'Open the schedule'}>
          <Animated.View style={[styles.grab, peekHead]} pointerEvents="none" />

          {/* The closed schedule is the orange bar of the home screen: orange title, a grey "swipe up", then today's blocks. */}
          <Animated.View style={[styles.peekRow, peekHead]} pointerEvents="none">
            <Text style={styles.peekTitle} testID="peek-title">TODAY'S SCHEDULE</Text>
            <Text style={styles.peekCue} testID="peek-cue">Swipe up  ⌃</Text>
          </Animated.View>
          <Animated.Text style={[styles.peekSubRow, peekHead]} pointerEvents="none">{stats.todayCount} block{stats.todayCount === 1 ? '' : 's'} · {durationLabel(stats.todayMins)}</Animated.Text>
          {stats.todayCount === 0 && (
            <Animated.Text style={[styles.peekHint, peekHead]} pointerEvents="none">Nothing planned yet. Swipe up, then hold a time to add your first block. Go on.</Animated.Text>
          )}

          <Animated.View style={[styles.header, { top: topPad }, fullHead]} pointerEvents={full ? 'box-none' : 'none'}>
            <View style={styles.titleRow}>
              <View style={styles.titles}>
                <Animated.View style={[styles.titleLayer, dayT]}><Text style={styles.title} testID="schedule-title">{dayTitle(date)}</Text><Text style={styles.sub}>{daySub}</Text></Animated.View>
                <Animated.View style={[styles.titleLayer, weekT]}><Text style={styles.title}>{weekTitle}</Text><Text style={styles.sub}>Swipe for other weeks · tap a day to open it</Text></Animated.View>
                <Animated.View style={[styles.titleLayer, monthT]}><Text style={styles.title}>{monthTitle}</Text><Text style={styles.sub}>{fromYmd(date).getFullYear()} · swipe for other months</Text></Animated.View>
              </View>
              <Animated.View style={[styles.gear, gear]} pointerEvents={level === 0 ? 'auto' : 'none'}>
                <SettingsButton onPress={() => setSettingsOpen(true)} />
              </Animated.View>
            </View>
            <GestureDetector gesture={stripSwipe}>
              <Animated.View style={[styles.strip, stripStyle]} testID="date-strip">
                {week.map((d, i) => <StripCell key={d} i={i} d={d} z={z} width={width} chosen={d === date} today={d === today} showTag={d === today && date !== today} onPress={() => pickStrip(d)} onToday={goToday} />)}
                {date !== today && !week.includes(today) && level < 2 && (
                  <TodayEdge side={today < week[0] ? 'left' : 'right'} onPress={goToday} />
                )}
              </Animated.View>
            </GestureDetector>
          </Animated.View>
        </View>
      </GestureDetector>

      <Animated.View style={[styles.body, { height: bodyH }, bodyStyle]}>
        <Calendar
          z={z} sheetY={sheetY} collapsedY={collapsedY}
          date={mode === 'peek' ? today : date} onSelectDate={setDate}
          blocks={blocks} holidays={holidays} focusMins={focusMins}
          interactive={full && !edit && !ask && !sleepEdit && !settingsOpen} level={level}
          width={width} height={bodyH} bottomInset={bottomInset}
          hiddenBlockId={edit?.blockId ?? null}
          onCreate={openNew} onEdit={openExisting} onMove={onMove}
          sleep={sleep} onEditSleep={openSleep} exams={exams}
          onSettle={setLevel}
          onPullEnd={collapse => snapTo(collapse ? 'peek' : 'full')}
          onStepPeriod={step}
        />
      </Animated.View>

      {tutorialOn && !edit && !ask && !sleepEdit && !settingsOpen && (
        <Tutorial step={tStep} onNext={() => nextStep()} onSkip={skipTutorial} />
      )}
      {openStepOn && handleY !== null && (
        <Portal id="tutorial-open">
          <Tutorial step={0} anchorY={handleY} onNext={() => snapTo('full')} onSkip={skipTutorial} />
        </Portal>
      )}
      {full && <UndoToast visible={!!undo} onUndo={onUndo} bottom={bottomInset + 8} />}
      {full && <UndoToast visible={!!sleepUndo && !undo} text="Sleep block turned off" onUndo={undoSleepOff} bottom={bottomInset + 8} />}
      {full && <UndoToast visible={!!notice && !undo && !sleepUndo} text={notice ?? ''} action={null} bottom={bottomInset + 8} />}
      <EditBlock state={edit} colorNames={colorNames} hint={tutorialOn && tStep === 2 ? EDIT_HINT : null} onDone={s => { void onDone(s); }} onDelete={onDelete} />
      <SleepEditor state={sleepEdit} onSave={(n, every) => { void onSleepSave(n, every); }} onCancel={onSleepCancel} />
      <ScheduleSettings open={settingsOpen} onClose={() => setSettingsOpen(false)}
        sleepText={sleep ? `${nightLabel(sleep)} · ${hoursLabel(sleepLength(sleep)).replace(/ h/g, 'h').replace(/ m/g, 'm')}` : 'Off'}
        onSleep={() => { setSettingsOpen(false); openSleep(addDays(ymd(new Date()), 1)); }}
        onSleepOff={sleep ? () => { setSettingsOpen(false); turnSleepOff(); } : undefined}
        sleepBlocks={sleep ? sleepBlocks(sleep) : undefined}
        onSleepBlocks={sleep ? on => { void setSleep({ ...sleep, blockApps: on }); } : undefined}
        colorNames={colorNames} onColorNames={n => { void setColorNames(n); }} />
      <Ask state={ask} onClose={() => setAsk(null)} />
    </Animated.View>
  );
};

// one date of the week strip: spaced like the week's columns, so at Week zoom it sits right above its column
const StripCell: React.FC<{ i: number; d: string; z: SharedValue<number>; width: number; chosen: boolean; today: boolean; showTag: boolean; onPress: () => void; onToday: () => void }> = ({ i, d, z, width, chosen, today, showTag, onPress, onToday }) => {
  const style = useAnimatedStyle(() => {
    const g = gutter(z.value);
    const area = width - g - RIGHT_PAD * (1 - phases(z.value).t2);
    return { left: g + (i * area) / 7, width: area / 7 };
  });
  const num = useAnimatedStyle(() => ({ opacity: 1 - phases(z.value).t2 }));
  return (
    <Animated.View style={[styles.stripCell, style]}>
      <Pressable onPress={onPress} style={{ alignItems: 'center' }} testID={`strip-${d}`} accessibilityRole="button">
        <Text style={styles.stripLetter}>{DAY_NAMES[i]}</Text>
        <Animated.View style={num}>
          {/* The circle is its own layer UNDER the number, and the whole thing is rebuilt when the day is chosen or not
              (key), so the number can never end up hidden behind the orange circle. */}
          <View key={chosen ? 'on' : 'off'} collapsable={false} style={[styles.stripNum, !chosen && today && styles.stripToday]}>
            {chosen && <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.stripCircle]} />}
            <Text style={[styles.stripNumText, { color: chosen ? '#000000' : Colors.textPrimary, zIndex: 2 }]}>{fromYmd(d).getDate()}</Text>
          </View>
        </Animated.View>
      </Pressable>
      {showTag && (
        <Animated.View style={num}>
          <Pressable onPress={onToday} hitSlop={8} style={styles.tagWrap} testID="today-tag" accessibilityRole="button" accessibilityLabel="Back to today">
            <View style={styles.tagTip} />
            <Text style={styles.tagText} numberOfLines={1}>Today</Text>
          </Pressable>
        </Animated.View>
      )}
    </Animated.View>
  );
};

// today is in another week: a tag at the edge that points the way back
const TodayEdge: React.FC<{ side: 'left' | 'right'; onPress: () => void }> = ({ side, onPress }) => (
  <Pressable onPress={onPress} hitSlop={8} style={[styles.edgeTag, side === 'left' ? { left: 14 } : { right: 14 }]} testID="today-edge" accessibilityRole="button" accessibilityLabel="Back to today">
    <Text style={styles.tagText} numberOfLines={1}>{side === 'left' ? '‹ Today' : 'Today ›'}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, top: 0, backgroundColor: T('#0b0b0d'), borderTopColor: Colors.pop, overflow: 'hidden', zIndex: 5, elevation: 16 },
  top: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 6 },
  grab: { alignSelf: 'center', width: 52, height: 5, borderRadius: 3, backgroundColor: Colors.pop, marginTop: 9 },
  peekRow: { position: 'absolute', top: 24, left: 20, right: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  peekTitle: { fontSize: 16, letterSpacing: 1.2, fontFamily: Fonts.bold, color: Colors.pop },
  peekCue: { fontSize: 12, letterSpacing: 0.4, fontFamily: Fonts.semibold, color: T('#8d8d99') },
  peekSubRow: { position: 'absolute', top: 47, left: 20, fontSize: 12, fontFamily: Fonts.semibold, color: T('#cfcfcf') },
  // solid ground, so the hour lines under the peek never show through the words
  peekHint: { position: 'absolute', top: 68, left: 0, right: 0, paddingTop: 5, paddingBottom: 10, paddingHorizontal: 20, backgroundColor: T('#0b0b0d'), fontSize: 13, lineHeight: 18, fontFamily: Fonts.regular, color: Colors.textMuted },
  header: { position: 'absolute', left: 0, right: 0 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingHorizontal: 18, height: 70 },
  titles: { flex: 1, height: 70 },
  titleLayer: { position: 'absolute', left: 0, top: 0 },
  title: { fontFamily: Fonts.pixel, fontSize: 44, lineHeight: 46, color: Colors.textPrimary, letterSpacing: 1 },
  sub: { fontSize: 13, fontFamily: Fonts.regular, color: Colors.textMuted, marginTop: 2 },
  gear: { position: 'absolute', right: 18, top: 8 },
  strip: { height: STRIP_H, marginTop: 2 },
  stripCell: { position: 'absolute', top: 0, alignItems: 'center' },
  stripLetter: { fontSize: 11.5, fontFamily: Fonts.semibold, color: Colors.textMuted, letterSpacing: 0.4 },
  // wider than the day's column on purpose, so "Today" is always one word on one line (it used to wrap to "Toda / y")
  tagWrap: { alignItems: 'center', marginTop: 4, width: 90, marginHorizontal: -20 },
  tagTip: { width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderBottomWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: Colors.pop },
  tagText: { backgroundColor: Colors.pop, color: '#000000', fontSize: 11, fontFamily: Fonts.bold, paddingVertical: 3, paddingHorizontal: 9, borderRadius: 9, overflow: 'hidden' },
  edgeTag: { position: 'absolute', top: 58 },
  stripNum: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginTop: 3 },
  stripCircle: { backgroundColor: Colors.pop, borderRadius: 16 },
  stripToday: { borderWidth: 1.5, borderColor: T('#ffffff') },
  stripNumText: { fontSize: 15, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  body: { position: 'absolute', left: 0, right: 0, zIndex: 1 },
});
