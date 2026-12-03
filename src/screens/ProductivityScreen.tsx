import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, BorderRadius, Typography, Fonts, TAB_BAR_CLEARANCE, STATUS_BAR_STYLE } from '../constants/theme';
import { AppState } from '../utils/storage';
import { useLockInCreditMins } from '../hooks/useLockInCreditMins';
import { FocusLogEntry, loadFocusLog, FocusTimeframe, FocusBucket, getFocusSummary, getFocusHeatmap } from '../utils/focusLog';
import { subscribeDevClock, now as devNow } from '../utils/devClock';
import { ExamCountdowns } from '../components/ExamCountdowns';
import { StatusBarShield } from '../components/StatusBarShield';
import { Accessories } from '../components/Accessories';

interface Props {
  appState: AppState;
  onOpenTimer: () => void;
  onOpenStopwatch: () => void;
  onOpenLockIn: () => void;
}

function formatHours(mins: number): string {
  const h = mins / 60;
  return h >= 10 || Number.isInteger(h) ? `${Math.round(h)}h` : `${h.toFixed(1)}h`;
}

function formatMinsShort(mins: number): string {
  if (mins < 60) return `${Math.round(mins)}m`;
  const h = Math.floor(mins / 60), m = Math.round(mins % 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

// ── Focus bar chart ──────────────────────────────────────────────────────────
const CHART_H = 190;
const YAXIS_W = 30;
const TOOLTIP_W = 132;
// Fixed width per bucket — generous enough that ~4-5 fit on screen at once
// with a real, readable date under each, rather than squeezing every bucket
// for a timeframe into one fixed width (illegible bars, sparse labels, and
// touch-to-bucket mapping that only worked by coincidence). More buckets
// than fit on screen just scroll instead.
const BAR_COL_WIDTH = 68;

const DualBarChart: React.FC<{ buckets: FocusBucket[]; initialScrollIndex?: number }> = ({ buckets, initialScrollIndex }) => {
  const [touchIdx, setTouchIdx] = useState<number | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  // The tooltip's left position was being clamped against the full
  // scrollable content width, not the currently visible slice of it — so a
  // bar near the edge of whatever's scrolled into view (but not near the
  // edge of ALL history) could still get a tooltip that ran off the
  // viewport and was clipped by the ScrollView's own bounds. Clamping
  // against the actual visible window (scrollX..scrollX+viewportWidth)
  // fixes that regardless of scroll position.
  const [scrollX, setScrollX] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);

  const maxMins = Math.max(...buckets.map(b => b.mins), 60);
  const maxHours = Math.max(1, Math.ceil(maxMins / 60));
  const step = maxHours <= 4 ? 1 : Math.ceil(maxHours / 4);
  const topHours = Math.ceil(maxHours / step) * step;
  const scaleMins = topHours * 60;
  const hourMarks: number[] = [];
  for (let h = step; h <= topHours; h += step) hourMarks.push(h);

  const barW = 22;
  const contentWidth = buckets.length * BAR_COL_WIDTH;

  // Most recent bucket (today / this month) is what people check by
  // default — land there instead of at the start of history. Day view is
  // the one exception: its buckets run through the *whole* day (00:00 to
  // 23:00), so scrolling to the end lands on the last hour of the day —
  // almost always empty future hours — instead of anywhere near the
  // current hour where today's actual data is. Landing on the current
  // hour there instead (centered where possible) fixes that.
  useEffect(() => {
    requestAnimationFrame(() => {
      if (initialScrollIndex == null) {
        scrollRef.current?.scrollToEnd({ animated: false });
        return;
      }
      const targetX = Math.max(0, initialScrollIndex * BAR_COL_WIDTH - BAR_COL_WIDTH * 1.5);
      scrollRef.current?.scrollTo({ x: targetX, animated: false });
    });
  }, [buckets.length, initialScrollIndex]);

  const touched = touchIdx !== null ? buckets[touchIdx] : null;
  const viewMin = scrollX;
  const viewMax = Math.max(viewMin, scrollX + viewportWidth - TOOLTIP_W);
  const tooltipLeft = touchIdx !== null
    ? Math.max(viewMin, Math.min(viewMax, touchIdx * BAR_COL_WIDTH + BAR_COL_WIDTH / 2 - TOOLTIP_W / 2))
    : 0;

  return (
    <View style={chartSt.row}>
      <View style={[chartSt.yAxis, { height: CHART_H }]}>
        {hourMarks.map(h => (
          <Text key={h} style={[chartSt.yLabel, { bottom: (h * 60 / scaleMins) * CHART_H - 6 }]}>{h}h</Text>
        ))}
      </View>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={chartSt.scroller}
        onLayout={e => setViewportWidth(e.nativeEvent.layout.width)}
        onScroll={e => setScrollX(e.nativeEvent.contentOffset.x)}
        scrollEventThrottle={16}
      >
        <View style={{ width: contentWidth }}>
          <View style={[chartSt.chartArea, { height: CHART_H }]}>
            {hourMarks.map(h => (
              <View key={h} style={[chartSt.gridline, { bottom: (h * 60 / scaleMins) * CHART_H }]} />
            ))}
            <View style={chartSt.barRow}>
              {buckets.map((b, i) => {
                const focusH = Math.max(b.mins > 0 ? 2 : 0, (b.mins / scaleMins) * CHART_H);
                return (
                  <TouchableOpacity
                    key={i}
                    style={[chartSt.barCol, { width: BAR_COL_WIDTH }]}
                    activeOpacity={1}
                    onPressIn={() => setTouchIdx(i)}
                    onPressOut={() => setTouchIdx(null)}
                  >
                    <View style={[chartSt.bar, chartSt.barBack, { height: focusH, width: barW, backgroundColor: Colors.pop }]} />
                  </TouchableOpacity>
                );
              })}
            </View>
            {touched && (
              <View style={[chartSt.tooltip, { left: tooltipLeft, width: TOOLTIP_W }]}>
                <Text style={chartSt.tooltipDate}>{touched.dateLabel}</Text>
                <View style={chartSt.tooltipRow}>
                  <View style={[chartSt.tooltipDot, { backgroundColor: Colors.pop }]} />
                  <Text style={chartSt.tooltipText}>Focus {formatMinsShort(touched.mins)}</Text>
                </View>
              </View>
            )}
          </View>
          <View style={chartSt.dayRow}>
            {buckets.map((b, i) => (
              <Text key={i} style={[chartSt.dayLabel, { width: BAR_COL_WIDTH }]} numberOfLines={1}>{b.label}</Text>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const chartSt = StyleSheet.create({
  row: { flexDirection: 'row' },
  yAxis: { width: YAXIS_W, justifyContent: 'flex-end' },
  yLabel: { position: 'absolute', right: 6, fontSize: 9, color: Colors.textMuted, fontFamily: Fonts.regular },
  scroller: { flex: 1 },
  chartArea: { justifyContent: 'flex-end', position: 'relative' },
  gridline: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: Colors.border },
  // Fixed-width columns (BAR_COL_WIDTH) now, not flex — the chart scrolls
  // horizontally instead of squeezing every bucket into the screen width.
  barRow: { flexDirection: 'row', alignItems: 'flex-end', height: '100%' },
  barCol: { height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  bar: { position: 'absolute', bottom: 0, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barBack: { zIndex: 1 },
  dayRow: { flexDirection: 'row', marginTop: Spacing.sm },
  dayLabel: { textAlign: 'center', fontSize: 11, color: Colors.textMuted, fontFamily: Fonts.regular },
  tooltip: {
    position: 'absolute', top: -8, backgroundColor: Colors.gray[900], borderRadius: BorderRadius.md,
    padding: Spacing.sm, borderWidth: 1, borderColor: Colors.border, zIndex: 10, gap: 3,
  },
  tooltipDate: { fontSize: 10, color: Colors.textMuted, fontFamily: Fonts.semibold, marginBottom: 2, textTransform: 'uppercase' },
  tooltipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tooltipDot: { width: 7, height: 7, borderRadius: 4 },
  tooltipText: { fontSize: 11, color: Colors.textPrimary, fontFamily: Fonts.medium },
});

// ── Focus heatmap, binary orange (focused) / grey (no show) ──────────────────
const HEAT_CELL = 14;
const HEAT_GAP = 3;

const StreakHeatmap: React.FC<{ focusLog: FocusLogEntry[] }> = ({ focusLog }) => {
  const heatVals = useMemo(() => getFocusHeatmap(focusLog), [focusLog]);

  const d0 = new Date();
  d0.setDate(d0.getDate() - (heatVals.length - 1));
  const startDow = d0.getDay();
  const numCols = Math.ceil((startDow + heatVals.length) / 7);

  const grid: (number | null)[][] = [];
  for (let col = 0; col < numCols; col++) {
    const cells: (number | null)[] = [];
    for (let row = 0; row < 7; row++) {
      const linear = col * 7 + row;
      const di = linear - startDow;
      cells.push(di >= 0 && di < heatVals.length ? di : null);
    }
    grid.push(cells);
  }

  return (
    <View style={heatSt.wrapper}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={[heatSt.grid, { gap: HEAT_GAP }]}>
          {grid.map((col, ci) => (
            <View key={ci} style={[heatSt.col, { gap: HEAT_GAP }]}>
              {col.map((di, row) => {
                if (di === null) return <View key={row} style={{ width: HEAT_CELL, height: HEAT_CELL }} />;
                const bg = heatVals[di].focused ? Colors.pop : Colors.gray[600];
                return (
                  <View key={row} style={[heatSt.cell, { width: HEAT_CELL, height: HEAT_CELL, backgroundColor: bg }]} />
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
};

const heatSt = StyleSheet.create({
  wrapper: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  grid: { flexDirection: 'row' },
  col: { flexDirection: 'column' },
  cell: { borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
});

const TIMEFRAMES: { id: FocusTimeframe; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'allTime', label: 'Overall' },
];

function formatCount(n: number): string {
  return n >= 10 ? String(Math.round(n)) : n.toFixed(1);
}

// ── Main screen ───────────────────────────────────────────────────────────────
export const ProductivityScreen: React.FC<Props> = ({ appState, onOpenTimer, onOpenStopwatch, onOpenLockIn }) => {
  const [focusLog, setFocusLog] = useState<FocusLogEntry[]>([]);
  const [timeframe, setTimeframe] = useState<FocusTimeframe>('day');

  useEffect(() => {
    loadFocusLog().then(setFocusLog);
  }, []);

  // Screens stay mounted across tab switches now, so the dev-mode day-skip
  // tool needs an explicit nudge to refetch — otherwise this screen would
  // keep showing data loaded before the day advanced.
  useEffect(() => subscribeDevClock(() => {
    loadFocusLog().then(setFocusLog);
  }), []);

  const summary = useMemo(() => getFocusSummary(focusLog, timeframe), [focusLog, timeframe]);
  // 7 Day Lock In credit counts toward the lifetime total, as on the Hall of Fame.
  const creditMins = useLockInCreditMins(focusLog);

  return (
    <View style={styles.container}>
      <StatusBar style={STATUS_BAR_STYLE} />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

        <Text style={styles.title}>Accessories</Text>
        <Accessories onOpenTimer={onOpenTimer} onOpenStopwatch={onOpenStopwatch} onOpenLockIn={onOpenLockIn} />

        <Text style={styles.progressTitle}>Widgets loading</Text>
        <Text style={styles.subtitle}>{summary.periodLabel}</Text>

        <View style={styles.tabRow}>
          {TIMEFRAMES.map(tf => (
            <TouchableOpacity
              key={tf.id}
              style={[styles.tab, timeframe === tf.id && styles.tabActive]}
              onPress={() => setTimeframe(tf.id)}
              activeOpacity={0.7}
            >
              <Text style={[styles.tabText, timeframe === tf.id && styles.tabTextActive]}>{tf.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.sectionLabel}>Summary</Text>
        <View style={styles.summaryGrid}>
          <View style={styles.statCard}>
            <Ionicons name="time-outline" size={18} color={Colors.textPrimary} />
            <Text style={styles.statValue}>{formatHours(summary.totalMins + (timeframe === 'allTime' ? creditMins : 0))}</Text>
            <Text style={styles.statLabel}>Time focused</Text>
          </View>
          <View style={styles.statCard}>
            <Ionicons name="layers-outline" size={18} color={Colors.textPrimary} />
            <Text style={styles.statValue}>{summary.sessionCount}</Text>
            <Text style={styles.statLabel}>Focus Sessions</Text>
          </View>
          <View style={styles.statCard}>
            <Ionicons name="hourglass-outline" size={18} color={Colors.textPrimary} />
            <Text style={styles.statValue}>{formatHours(summary.avgMinsPerDay)}</Text>
            <Text style={styles.statLabel}>Avg Duration / Day</Text>
          </View>
          <View style={styles.statCard}>
            <Ionicons name="stats-chart-outline" size={18} color={Colors.textPrimary} />
            <Text style={styles.statValue}>{formatCount(summary.avgSessionsPerDay)}</Text>
            <Text style={styles.statLabel}>Avg Sessions / Day</Text>
          </View>
        </View>

        {timeframe !== 'allTime' && (
          <>
            <Text style={styles.sectionLabel}>Time Spent</Text>
            <View style={styles.sectionCard}>
              <DualBarChart buckets={summary.buckets} initialScrollIndex={timeframe === 'day' ? devNow().getHours() : undefined} />
            </View>
          </>
        )}

        <Text style={styles.sectionLabel}>Days you focused</Text>
        <View style={styles.sectionCard}>
          <StreakHeatmap focusLog={focusLog} />
        </View>

        {appState.user && (appState.user.examTypes?.length ?? 0) > 0 && (
          <>
            <Text style={styles.sectionLabel}>Exam countdown</Text>
            <ExamCountdowns examTypes={appState.user.examTypes} />
          </>
        )}

        <View style={{ height: 100 }} />
      </ScrollView>
      <StatusBarShield />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: Spacing.xl, paddingTop: 56, paddingBottom: TAB_BAR_CLEARANCE },

  title: { ...Typography.displayMedium, color: Colors.pop, marginBottom: Spacing.md },
  progressTitle: { ...Typography.headlineMedium, color: Colors.textPrimary, marginTop: Spacing.xl },
  subtitle: { ...Typography.bodyMedium, color: Colors.textSecondary, marginTop: 4, marginBottom: Spacing.lg },

  tabRow: {
    flexDirection: 'row', backgroundColor: Colors.surface, borderRadius: BorderRadius.full,
    padding: 3, marginBottom: Spacing.lg, borderWidth: 1, borderColor: Colors.border,
  },
  tab: { flex: 1, paddingVertical: 8, borderRadius: BorderRadius.full, alignItems: 'center' },
  tabActive: { backgroundColor: Colors.gray[100] },
  tabText: { ...Typography.bodySmall, fontFamily: Fonts.semibold, color: Colors.textSecondary },
  tabTextActive: { color: Colors.background },

  sectionLabel: { ...Typography.labelSmall, color: Colors.textSecondary, marginBottom: Spacing.sm },

  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm, marginBottom: Spacing.lg },
  statCard: {
    flexBasis: '48%', flexGrow: 1,
    backgroundColor: Colors.surfaceElevated,
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1, borderColor: Colors.border,
    gap: 4,
  },
  statValue: { fontSize: 22, fontFamily: Fonts.bold, color: Colors.textPrimary, letterSpacing: -0.5 },
  statLabel: { ...Typography.bodySmall, color: Colors.textSecondary },

  sectionCard: {
    backgroundColor: Colors.surfaceElevated,
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    borderWidth: 1, borderColor: Colors.border,
    marginBottom: Spacing.lg,
  },
});
