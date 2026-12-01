import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Colors, Spacing, BorderRadius, Fonts, T } from '../constants/theme';
import { challengeStyles as cs } from './ChallengeParts';
import {
  StopwatchState, EMPTY_STOPWATCH, stopwatchElapsedMs, startStopwatch, pauseStopwatch, formatStopwatch,
  loadStopwatch, saveStopwatch,
} from '../utils/stopwatch';

/** A plain stopwatch for studying during a 7 Day Lock In. It blocks nothing
 *  (everything is already blocked), logs nothing and does not touch the Lock In. */
export const LockInStopwatch: React.FC = () => {
  const [state, setState] = useState<StopwatchState>(EMPTY_STOPWATCH);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    void loadStopwatch().then(s => { if (alive) setState(s); });
    return () => { alive = false; };
  }, []);

  const running = state.runningSince !== null;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [running]);

  const apply = (next: StopwatchState) => { setState(next); void saveStopwatch(next); };
  const elapsed = stopwatchElapsedMs(state, running ? now : Date.now());

  return (
    <View style={[cs.card, styles.card]}>
      <Text style={cs.label}>STOPWATCH</Text>
      <Text style={styles.time} accessibilityLabel={`Stopwatch ${formatStopwatch(elapsed)}`}>{formatStopwatch(elapsed)}</Text>
      <View style={styles.row}>
        <TouchableOpacity
          style={[styles.btn, styles.main]}
          onPress={() => apply(running ? pauseStopwatch(state, Date.now()) : startStopwatch(state, Date.now()))}
          activeOpacity={0.85}
        >
          <Text style={styles.mainText}>{running ? 'Pause' : elapsed > 0 ? 'Resume' : 'Start'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, styles.reset, elapsed === 0 && !running && styles.disabled]}
          onPress={() => apply(EMPTY_STOPWATCH)}
          disabled={elapsed === 0 && !running}
          activeOpacity={0.75}
        >
          <Text style={styles.resetText}>Reset</Text>
        </TouchableOpacity>
      </View>
      <Text style={cs.sub}>Just a timer for studying. It blocks nothing and does not affect your Lock In.</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  card: { gap: Spacing.sm, alignItems: 'flex-start' },
  time: { fontFamily: Fonts.pixel, fontSize: 56, color: Colors.textPrimary, letterSpacing: 0.5 },
  row: { flexDirection: 'row', gap: Spacing.sm, alignSelf: 'stretch' },
  btn: { flex: 1, paddingVertical: 14, borderRadius: BorderRadius.md, alignItems: 'center', justifyContent: 'center' },
  main: { backgroundColor: Colors.pop },
  mainText: { fontFamily: Fonts.bold, fontSize: 15, color: T('#000') },
  reset: { borderWidth: 1, borderColor: Colors.border },
  resetText: { fontFamily: Fonts.semibold, fontSize: 15, color: Colors.textSecondary },
  disabled: { opacity: 0.4 },
});
