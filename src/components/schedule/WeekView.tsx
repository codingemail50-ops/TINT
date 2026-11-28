import React, { useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { Colors, Fonts } from '../../constants/theme';
import type { DateRange } from '../../schedule/engine.ts';
import { occurrencesOverlapping } from '../../schedule/engine.ts';
import type { UiBlock } from '../../schedule/store.ts';
import { weekDates, startOfDayMs, endOfDayMs, textOn, ymd, fromYmd } from '../../schedule/layout.ts';

// Seven days side by side (Monday first). Tap a day to open it.
const WEEK_HOUR_PX = 36;
const GUTTER = 34;
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

interface Props {
  date: string;
  blocks: UiBlock[];
  holidays: DateRange[];
  height: number;
  bottomInset?: number;
  onPickDay: (date: string) => void;
}

export const WeekView: React.FC<Props> = ({ date, blocks, holidays, height, bottomInset = 0, onPickDay }) => {
  const days = weekDates(date);
  const today = ymd(new Date());
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => { const t = setTimeout(() => scrollRef.current?.scrollTo({ y: 7 * WEEK_HOUR_PX, animated: false }), 0); return () => clearTimeout(t); }, []);

  const perDay = useMemo(() => {
    const byId = new Map(blocks.map(b => [b.id, b]));
    return days.map(d => {
      const from = startOfDayMs(d), to = endOfDayMs(d);
      return occurrencesOverlapping(blocks, from - 86_400_000, to, holidays).flatMap(o => {
        const b = byId.get(o.blockId);
        if (!b || o.endMs <= from || o.startMs >= to) return [];
        return [{ b, s: Math.max(0, (o.startMs - from) / 60000), e: Math.min(1440, (o.endMs - from) / 60000) }];
      });
    });
  }, [blocks, holidays, date]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ height }} testID="week-view">
      <View style={styles.headRow}>
        <View style={{ width: GUTTER }} />
        {days.map((d, i) => (
          <Pressable key={d} style={styles.headCell} onPress={() => onPickDay(d)} accessibilityRole="button" accessibilityLabel={`Open ${d}`} testID={`week-day-${d}`}>
            <Text style={styles.letter}>{LETTERS[i]}</Text>
            <View style={[styles.num, d === today && styles.numToday]}><Text style={[styles.numText, d === today && { color: '#000' }]}>{fromYmd(d).getDate()}</Text></View>
          </Pressable>
        ))}
      </View>
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={{ height: 24 * WEEK_HOUR_PX + bottomInset }}>
        <View style={{ height: 24 * WEEK_HOUR_PX }}>
          {Array.from({ length: 24 }, (_, h) => (
            <View key={h} pointerEvents="none" style={[styles.row, { top: h * WEEK_HOUR_PX }]}>
              <Text style={styles.hourText}>{h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`}</Text>
              <View style={styles.rowLine} />
            </View>
          ))}
          <View style={[StyleSheet.absoluteFill, { left: GUTTER + 12, right: 12, flexDirection: 'row' }]}>
            {days.map((d, i) => (
              <Pressable key={d} style={styles.col} onPress={() => onPickDay(d)} accessibilityLabel={`Open ${d}`}>
                {perDay[i].map((x, j) => (
                  <View key={x.b.id + j} style={[styles.bar, { top: x.s * (WEEK_HOUR_PX / 60) + 1, height: Math.max(8, (x.e - x.s) * (WEEK_HOUR_PX / 60) - 2), backgroundColor: x.b.color }, x.b.color === '#000000' && styles.barEdge]}>
                    {(x.e - x.s) * (WEEK_HOUR_PX / 60) >= 26 && <Text numberOfLines={1} style={[styles.barText, { color: textOn(x.b.color) }]}>{x.b.title}</Text>}
                  </View>
                ))}
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', paddingHorizontal: 12, paddingBottom: 6 },
  headCell: { flex: 1, alignItems: 'center' },
  letter: { fontSize: 10, fontFamily: Fonts.regular, color: Colors.textMuted },
  num: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginTop: 3 },
  numToday: { backgroundColor: Colors.pop },
  numText: { fontSize: 14, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  row: { position: 'absolute', left: 0, right: 0, height: WEEK_HOUR_PX },
  hourText: { position: 'absolute', left: 12, top: -6, fontSize: 9, fontFamily: Fonts.regular, color: Colors.textMuted },
  rowLine: { position: 'absolute', left: GUTTER + 12, right: 12, top: 0, height: 1, backgroundColor: '#1c1c20' },
  col: { flex: 1, marginRight: 0 },
  bar: { position: 'absolute', left: 2, right: 2, borderRadius: 7, overflow: 'hidden', padding: 3 },
  barEdge: { borderWidth: 1, borderColor: '#434343' },
  barText: { fontSize: 9, fontFamily: Fonts.semibold, lineHeight: 11 },
});
