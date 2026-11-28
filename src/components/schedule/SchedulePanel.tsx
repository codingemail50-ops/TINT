import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, Pressable, Platform } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Colors, Fonts } from '../../constants/theme';
import { occurrencesOverlapping } from '../../schedule/engine.ts';
import { setBlocks, useSchedule } from '../../schedule/store.ts';
import {
  ymd, fromYmd, addDays, addMonths, weekDates, startOfDayMs, endOfDayMs, durationLabel, zoomTarget, type ZoomLevel,
} from '../../schedule/layout.ts';
import { loadFocusLog, subscribeFocusLog } from '../../utils/focusLog';
import { DayView } from './DayView';
import { WeekView } from './WeekView';
import { MonthView } from './MonthView';

// The schedule as a sheet on the home screen.
//   peek  : the top of today's day, above the tab bar, in place of the old task list
//   full  : swipe it up (or tap it) and it fills the screen with the date, the week and the day
// Pull down at the top of the day (or drag the date area down) and the home screen comes back.
// Pinch two fingers together to zoom out Day -> Week -> Month; spread them to zoom back in.

export const PEEK_HEIGHT = 150;
const HEADER_H = 168;
const SNAP_MS = 260;
const LEVELS: ZoomLevel[] = [0, 1, 2];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Props {
  /** Height of the area the sheet lives in (the whole Today screen). */
  containerHeight: number;
  /** Space the floating tab bar takes at the bottom. */
  bottomInset: number;
  /** Start fully open (the computer layout has room for it). */
  startOpen?: boolean;
  onModeChange?: (mode: 'peek' | 'full') => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayTitle = (d: string) => { const x = fromYmd(d); return `${WEEKDAYS[x.getDay()]} ${x.getDate()}`; };

export const SchedulePanel: React.FC<Props> = ({ containerHeight, bottomInset, startOpen, onModeChange }) => {
  const { blocks, holidays } = useSchedule();
  const today = ymd(new Date());
  const [date, setDate] = useState(today);
  const [level, setLevel] = useState<ZoomLevel>(0);
  const [mode, setMode] = useState<'peek' | 'full'>(startOpen ? 'full' : 'peek');
  const [focusMins, setFocusMins] = useState<Record<string, number>>({});

  const collapsedY = Math.max(0, containerHeight - bottomInset - PEEK_HEIGHT);
  const y = useRef(new Animated.Value(startOpen ? 0 : collapsedY)).current;
  const yNow = useRef(startOpen ? 0 : collapsedY);
  const collapsedRef = useRef(collapsedY);
  collapsedRef.current = collapsedY;

  // keep the sheet where it was when the screen size becomes known or changes
  useEffect(() => {
    const id = y.addListener(({ value }) => { yNow.current = value; });
    return () => y.removeListener(id);
  }, [y]);
  useEffect(() => { if (containerHeight > 0 && mode === 'peek') { y.setValue(collapsedY); } }, [collapsedY]);   // eslint-disable-line react-hooks/exhaustive-deps

  // the focus log feeds the month heat map (past days show what was actually focused)
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const log = await loadFocusLog();
      const by: Record<string, number> = {};
      for (const e of log) {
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

  // ── pinch: Day <-> Week <-> Month, one smooth zoom ──
  const op = useRef(LEVELS.map(l => new Animated.Value(l === 0 ? 1 : 0))).current;
  const sc = useRef(LEVELS.map(() => new Animated.Value(1))).current;
  const live = useRef(new Animated.Value(1)).current;     // follows the fingers during a pinch
  const levelRef = useRef<ZoomLevel>(0);
  levelRef.current = level;

  const goLevel = useCallback((to: ZoomLevel) => {
    const from = levelRef.current;
    if (to === from) {
      Animated.timing(live, { toValue: 1, duration: 160, useNativeDriver: false }).start();
      return;
    }
    const zoomingOut = to > from;
    setLevel(to);
    levelRef.current = to;
    op[to].setValue(0);
    sc[to].setValue(zoomingOut ? 1.14 : 0.86);
    live.setValue(1);
    Animated.parallel([
      Animated.timing(op[from], { toValue: 0, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(sc[from], { toValue: zoomingOut ? 0.86 : 1.14, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(op[to], { toValue: 1, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(sc[to], { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]).start(() => { sc[from].setValue(1); });
  }, [live, op, sc]);

  const snapTo = useCallback((m: 'peek' | 'full', velocity = 0) => {
    const to = m === 'full' ? 0 : collapsedRef.current;
    setMode(m);
    onModeChange?.(m);
    if (m === 'peek') { setDate(ymd(new Date())); goLevel(0); }
    Animated.timing(y, { toValue: to, duration: SNAP_MS, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    void velocity;
  }, [y, onModeChange, goLevel]);

  // ── drag the sheet by its top part ──
  const startY = useRef(0);
  const drag = Gesture.Pan().runOnJS(true).activeOffsetY([-8, 8])
    .onStart(() => { y.stopAnimation(v => { startY.current = v; }); })
    .onUpdate(e => { y.setValue(Math.min(collapsedRef.current, Math.max(0, startY.current + e.translationY))); })
    .onEnd(e => {
      const v = e.velocityY, cur = yNow.current, mid = collapsedRef.current / 2;
      snapTo(v < -500 ? 'full' : v > 500 ? 'peek' : cur < mid ? 'full' : 'peek', v);
    });

  const pinch = Gesture.Pinch().runOnJS(true)
    .onUpdate(e => { live.setValue(Math.min(1.2, Math.max(0.82, e.scale))); })
    .onEnd(e => { goLevel(zoomTarget(levelRef.current, e.scale)); });

  // computers: ctrl + scroll wheel (a trackpad pinch) does the same
  const zoomBox = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = zoomBox.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    let acc = 0, last = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const t = Date.now();
      if (t - last > 400) acc = 0;
      last = t;
      acc += e.deltaY;
      if (Math.abs(acc) > 60) {
        goLevel(zoomTarget(levelRef.current, acc > 0 ? 0.7 : 1.4));
        acc = 0; last = t + 400;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [goLevel, mode]);

  const pickDay = (d: string) => { setDate(d); goLevel(0); };

  // ── numbers for the headers ──
  const todayStats = useMemo(() => {
    const day = (d: string) => occurrencesOverlapping(blocks, startOfDayMs(d), endOfDayMs(d), holidays);
    const occ = day(date);
    return { count: occ.length, mins: occ.reduce((s, o) => s + (o.endMs - o.startMs) / 60000, 0), todayCount: day(today).length, todayMins: day(today).reduce((s, o) => s + (o.endMs - o.startMs) / 60000, 0) };
  }, [blocks, holidays, date, today]);
  const week = weekDates(date);

  const title = level === 0 ? dayTitle(date)
    : level === 1 ? `${fromYmd(week[0]).getDate()} – ${fromYmd(week[6]).getDate()} ${MONTHS_SHORT[fromYmd(week[6]).getMonth()]}`
    : fromYmd(date).toLocaleDateString(undefined, { month: 'long' });
  const sub = level === 0 ? `${date === today ? 'Today' : fromYmd(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${todayStats.count} block${todayStats.count === 1 ? '' : 's'} · ${durationLabel(todayStats.mins)} planned`
    : level === 1 ? 'Week' : String(fromYmd(date).getFullYear());

  if (containerHeight <= 0) return null;

  const bodyTop = y.interpolate({ inputRange: [0, collapsedY || 1], outputRange: [HEADER_H, 56], extrapolate: 'clamp' });
  const fullOpacity = y.interpolate({ inputRange: [0, (collapsedY || 1) * 0.55], outputRange: [1, 0], extrapolate: 'clamp' });
  const peekOpacity = y.interpolate({ inputRange: [(collapsedY || 1) * 0.45, collapsedY || 1], outputRange: [0, 1], extrapolate: 'clamp' });
  const radius = y.interpolate({ inputRange: [0, 80], outputRange: [0, 26], extrapolate: 'clamp' });
  const full = mode === 'full';
  const bodyH = containerHeight - HEADER_H;

  const viewStyle = (l: ZoomLevel) => ({
    opacity: op[l],
    transform: [{ scale: Animated.multiply(sc[l], l === level ? live : 1) }],
  });

  return (
    <Animated.View
      testID="schedule-sheet"
      style={[styles.sheet, { height: containerHeight, transform: [{ translateY: y }], borderTopLeftRadius: radius, borderTopRightRadius: radius }]}
    >
      {/* the top part drags the sheet; in the peek it is the whole visible sheet */}
      <GestureDetector gesture={drag}>
        <View style={[styles.top, { height: full ? HEADER_H : PEEK_HEIGHT + 100 }]} testID="schedule-handle">
          <Pressable onPress={() => { if (!full) snapTo('full'); }} style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={full ? 'Schedule' : 'Open the schedule'} />
          <View style={styles.grab} pointerEvents="none" />

          <Animated.View style={[styles.peekRow, { opacity: peekOpacity }]} pointerEvents="none">
            <Text style={styles.peekTitle}>TODAY'S SCHEDULE</Text>
            <Text style={styles.peekSub}>{todayStats.todayCount} block{todayStats.todayCount === 1 ? '' : 's'} · {durationLabel(todayStats.todayMins)}</Text>
          </Animated.View>
          {todayStats.todayCount === 0 && (
            <Animated.Text style={[styles.peekHint, { opacity: peekOpacity }]} pointerEvents="none">Nothing planned yet. Swipe up, then press and hold a time to add a block.</Animated.Text>
          )}

          <Animated.View style={[styles.header, { opacity: fullOpacity }]} pointerEvents={full ? 'box-none' : 'none'}>
            <View style={styles.titleRow}>
              <View>
                <Text style={styles.title} testID="schedule-title">{title}</Text>
                <Text style={styles.sub}>{sub}</Text>
              </View>
              <View style={styles.dots}>
                {LEVELS.map(l => (
                  <Pressable key={l} onPress={() => goLevel(l)} hitSlop={8} accessibilityRole="button" accessibilityLabel={['Day', 'Week', 'Month'][l]} testID={`level-${l}`}>
                    <View style={[styles.dot, level === l && styles.dotOn]} />
                  </Pressable>
                ))}
              </View>
            </View>
            {level === 0 ? (
              <View style={styles.strip}>
                {week.map((d, i) => (
                  <Pressable key={d} onPress={() => setDate(d)} style={styles.stripCell} accessibilityRole="button" testID={`strip-${d}`}>
                    <Text style={styles.stripLetter}>{['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}</Text>
                    <View style={[styles.stripNum, d === date && styles.stripNumOn]}><Text style={[styles.stripNumText, d === date && { color: '#000' }]}>{fromYmd(d).getDate()}</Text></View>
                    <View style={[styles.stripDot, d === today && { backgroundColor: Colors.pop }]} />
                  </Pressable>
                ))}
              </View>
            ) : (
              <View style={styles.stepRow}>
                <Pressable onPress={() => setDate(level === 1 ? addDays(date, -7) : addMonths(date, -1))} hitSlop={10} accessibilityRole="button" testID="step-prev"><Text style={styles.step}>‹</Text></Pressable>
                <Text style={styles.stepText}>Tap a day to open it</Text>
                <Pressable onPress={() => setDate(level === 1 ? addDays(date, 7) : addMonths(date, 1))} hitSlop={10} accessibilityRole="button" testID="step-next"><Text style={styles.step}>›</Text></Pressable>
              </View>
            )}
          </Animated.View>
        </View>
      </GestureDetector>

      {/* the day / week / month, zoomed with a pinch */}
      <Animated.View style={[styles.body, { top: bodyTop, height: bodyH }]}>
        <GestureDetector gesture={pinch}>
          <View ref={zoomBox} style={{ flex: 1 }} testID="schedule-zoom">
            <Animated.View style={[StyleSheet.absoluteFill, viewStyle(0)]} pointerEvents={level === 0 ? 'auto' : 'none'}>
              <DayView
                date={mode === 'peek' ? today : date}
                blocks={blocks}
                holidays={holidays}
                setBlocks={fn => { void setBlocks(fn); }}
                interactive={full && level === 0}
                height={bodyH}
                bottomInset={bottomInset}
                onPullDown={() => snapTo('peek')}
              />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, viewStyle(1)]} pointerEvents={level === 1 && full ? 'auto' : 'none'}>
              <WeekView date={date} blocks={blocks} holidays={holidays} height={bodyH} bottomInset={bottomInset} onPickDay={pickDay} />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, viewStyle(2)]} pointerEvents={level === 2 && full ? 'auto' : 'none'}>
              <MonthView date={date} blocks={blocks} holidays={holidays} focusMins={focusMins} height={bodyH} onPickDay={pickDay} />
            </Animated.View>
          </View>
        </GestureDetector>
      </Animated.View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, top: 0, backgroundColor: '#0b0b0d', borderTopWidth: 1, borderTopColor: '#2f2f33', overflow: 'hidden', zIndex: 5, shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 24, shadowOffset: { width: 0, height: -10 }, elevation: 16 },
  top: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 6 },
  grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: '#4a4a4a', marginTop: 9 },
  peekRow: { position: 'absolute', top: 24, left: 20, right: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  peekTitle: { fontSize: 12, letterSpacing: 1, fontFamily: Fonts.semibold, color: '#cfcfcf' },
  peekHint: { position: 'absolute', top: 52, left: 20, right: 20, fontSize: 13, fontFamily: Fonts.regular, color: Colors.textMuted },
  peekSub: { fontSize: 11, fontFamily: Fonts.semibold, color: Colors.pop },
  header: { position: 'absolute', top: 18, left: 0, right: 0, paddingHorizontal: 18 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  title: { fontFamily: Fonts.pixel, fontSize: 46, lineHeight: 48, color: Colors.textPrimary, letterSpacing: 1 },
  sub: { fontSize: 13, fontFamily: Fonts.regular, color: Colors.textMuted, marginTop: 2 },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 16 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4a4a4a' },
  dotOn: { width: 20, backgroundColor: Colors.pop },
  strip: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  stripCell: { width: 44, alignItems: 'center' },
  stripLetter: { fontSize: 11, fontFamily: Fonts.regular, color: Colors.textMuted },
  stripNum: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginTop: 3 },
  stripNumOn: { backgroundColor: Colors.pop },
  stripNumText: { fontSize: 15, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  stripDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: '#3a3a3a', marginTop: 3 },
  stepRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, paddingHorizontal: 6 },
  step: { fontSize: 30, color: Colors.textPrimary, paddingHorizontal: 12, lineHeight: 32 },
  stepText: { fontSize: 12, fontFamily: Fonts.regular, color: Colors.textMuted },
  body: { position: 'absolute', left: 0, right: 0, zIndex: 1 },
});
