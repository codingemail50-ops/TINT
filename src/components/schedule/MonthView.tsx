import React, { useMemo } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Colors, Fonts } from '../../constants/theme';
import type { DateRange } from '../../schedule/engine.ts';
import { occurrencesOverlapping } from '../../schedule/engine.ts';
import type { UiBlock } from '../../schedule/store.ts';
import { monthGrid, heatLevel, ymd, fromYmd, startOfDayMs, endOfDayMs, durationLabel } from '../../schedule/layout.ts';

// The month as a heat map: the more hours, the more orange. Past days show the time actually focused
// (when there is any), coming days show what is planned. Tap a day to open it.
const HEAT_BG = ['#141416', '#262626', '#4a3320', '#9a4d12', '#ff6a00'];
const HEAT_FG = ['#6a6a6a', '#ffffff', '#ffffff', '#ffffff', '#000000'];
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

interface Props {
  date: string;
  blocks: UiBlock[];
  holidays: DateRange[];
  /** Minutes actually focused per date (YYYY-MM-DD), from the focus log. */
  focusMins: Record<string, number>;
  height: number;
  onPickDay: (date: string) => void;
}

export const MonthView: React.FC<Props> = ({ date, blocks, holidays, focusMins, height, onPickDay }) => {
  const grid = monthGrid(date);
  const today = ymd(new Date());
  const planned = useMemo(() => {
    const first = grid.dates[0][0], last = grid.dates[5][6];
    const out: Record<string, { mins: number; count: number }> = {};
    for (const o of occurrencesOverlapping(blocks, startOfDayMs(first) - 86_400_000, endOfDayMs(last), holidays)) {
      const d = o.startDate;
      const cur = out[d] ?? { mins: 0, count: 0 };
      out[d] = { mins: cur.mins + (o.endMs - o.startMs) / 60000, count: cur.count + 1 };
    }
    return out;
  }, [blocks, holidays, date]);   // eslint-disable-line react-hooks/exhaustive-deps

  const minsFor = (d: string) => (d < today && (focusMins[d] ?? 0) > 0 ? focusMins[d] : planned[d]?.mins ?? 0);
  const sel = planned[date];
  const cellH = Math.max(44, Math.min(62, Math.floor((height - 190) / 6)));

  return (
    <View style={{ height, paddingHorizontal: 14 }} testID="month-view">
      <View style={styles.wd}>{LETTERS.map((l, i) => <Text key={i} style={styles.wdText}>{l}</Text>)}</View>
      {grid.dates.map((week, r) => (
        <View key={r} style={styles.week}>
          {week.map(d => {
            const mins = minsFor(d);
            const lvl = heatLevel(mins / 60);
            const out = fromYmd(d).getMonth() !== grid.month;
            return (
              <Pressable
                key={d}
                onPress={() => onPickDay(d)}
                accessibilityRole="button"
                accessibilityLabel={`${d}, ${durationLabel(mins)}`}
                testID={`month-day-${d}`}
                style={[styles.cell, { height: cellH, backgroundColor: HEAT_BG[lvl], opacity: out ? 0.38 : 1 }, d === today && styles.today, d === date && styles.selected]}
              >
                <Text style={[styles.cellNum, { color: HEAT_FG[lvl] }]}>{fromYmd(d).getDate()}</Text>
                {mins > 0 && <Text style={[styles.cellMins, { color: HEAT_FG[lvl] }]}>{durationLabel(mins)}</Text>}
              </Pressable>
            );
          })}
        </View>
      ))}
      <View style={styles.legend}>
        <Text style={styles.legendText}>less</Text>
        {HEAT_BG.map((c, i) => <View key={i} style={[styles.legendBox, { backgroundColor: c }]} />)}
        <Text style={styles.legendText}>more</Text>
      </View>
      <View style={styles.prev}>
        <Text style={styles.prevText}><Text style={{ color: '#fff', fontFamily: Fonts.semibold }}>{fromYmd(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</Text> · {sel ? `${sel.count} block${sel.count === 1 ? '' : 's'} · ${durationLabel(sel.mins)} planned` : 'nothing planned'}</Text>
        <Text style={styles.prevHint}>Tap a day, or spread two fingers, to open it</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wd: { flexDirection: 'row', marginBottom: 8 },
  wdText: { flex: 1, textAlign: 'center', fontSize: 11, fontFamily: Fonts.regular, color: Colors.textMuted },
  week: { flexDirection: 'row', gap: 5, marginBottom: 5 },
  cell: { flex: 1, borderRadius: 13, padding: 6 },
  cellNum: { fontSize: 13, fontFamily: Fonts.semibold },
  cellMins: { position: 'absolute', left: 7, bottom: 5, fontSize: 10, fontFamily: Fonts.semibold, opacity: 0.85 },
  today: { borderWidth: 2, borderColor: '#fff' },
  selected: { borderWidth: 2, borderColor: Colors.pop },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 10 },
  legendText: { fontSize: 11, fontFamily: Fonts.regular, color: Colors.textMuted },
  legendBox: { width: 16, height: 16, borderRadius: 5 },
  prev: { marginTop: 12, backgroundColor: Colors.surface, borderRadius: 16, padding: 12, gap: 2 },
  prevText: { fontSize: 13, fontFamily: Fonts.regular, color: '#ddd' },
  prevHint: { fontSize: 12, fontFamily: Fonts.regular, color: Colors.textMuted },
});
