import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, AppState } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Fonts } from '../constants/theme';
import { Portal, useBackClose } from '../utils/overlayPortal';
import { formatStopwatch, lapSplits } from '../utils/stopwatchFormat';
import { EMPTY_DATA, loadWatch, saveWatch, swElapsed, swLap, swReset, swStart, swStop, type StopwatchData } from '../utils/generalStopwatch';

// The stopwatch (Accessories): the layout of a phone's stopwatch (big time, then Start / Stop, Reset, Lap) in TINT's own
// look: black, orange, pixel numbers and the app's rounded rectangle buttons. It looks the same in light and dark mode.
const C = {
  bg: '#060608', text: '#FFFFFF', sub: '#8D8D99', head: '#FFFFFF', line: '#26262B',
  start: '#FF6A00', startText: '#000000', stop: '#F5F5F5', stopText: '#000000', other: '#292929', otherText: '#FFFFFF',
};

export const StopwatchScreen: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [data, setData] = useState<StopwatchData>(EMPTY_DATA);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(Date.now());
  const dataRef = useRef(data);
  dataRef.current = data;
  useBackClose(onClose);

  useEffect(() => { void loadWatch().then(d => { setData(d); setLoaded(true); }); }, []);
  const running = data.runningSince !== null;
  // redraw fast while it runs (hundredths); back in front again: catch up at once
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 40);
    const sub = AppState.addEventListener('change', s => { if (s === 'active') setNow(Date.now()); });
    return () => { clearInterval(id); sub.remove(); };
  }, [running]);

  const change = useCallback((fn: (d: StopwatchData, t: number) => StopwatchData) => {
    const t = Date.now();
    const next = fn(dataRef.current, t);
    dataRef.current = next;
    setData(next);
    setNow(t);
    void saveWatch(next);
  }, []);

  const elapsed = swElapsed(data, running ? now : Date.now());
  const laps = lapSplits(data.laps);
  const fresh = !running && data.accumulatedMs === 0 && data.laps.length === 0;

  return (
    <Portal id="stopwatch">
      <View style={styles.screen} testID="stopwatch-screen">
        <View style={styles.head}>
          <Pressable onPress={onClose} hitSlop={14} style={styles.back} testID="stopwatch-close" accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={26} color={C.head} />
          </Pressable>
          <Text style={styles.title}>Stopwatch</Text>
        </View>

        <Text style={styles.time} testID="stopwatch-time" numberOfLines={1} adjustsFontSizeToFit>{formatStopwatch(elapsed)}</Text>

        <ScrollView style={styles.laps} contentContainerStyle={{ paddingHorizontal: 28, paddingBottom: 8 }}>
          {laps.map(l => (
            <View key={l.n} style={styles.lapRow}>
              <Text style={styles.lapN}>Lap {l.n}</Text>
              <Text style={styles.lapT}>{formatStopwatch(l.lapMs)}</Text>
              <Text style={styles.lapTotal}>{formatStopwatch(l.totalMs)}</Text>
            </View>
          ))}
        </ScrollView>

        <View style={styles.buttons}>
          {running ? (
            <Pressable testID="sw-stop" onPress={() => change(swStop)} style={[styles.big, { backgroundColor: C.stop }]} accessibilityRole="button">
              <Text style={[styles.bigText, { color: C.stopText }]}>Stop</Text>
            </Pressable>
          ) : (
            <Pressable testID="sw-start" onPress={() => change(swStart)} disabled={!loaded} style={[styles.big, { backgroundColor: C.start }]} accessibilityRole="button">
              <Text style={[styles.bigText, { color: C.startText }]}>{fresh ? 'Start' : 'Resume'}</Text>
            </Pressable>
          )}
          <Pressable testID="sw-reset" onPress={() => change(swReset)} style={[styles.small, { backgroundColor: C.other }]} accessibilityRole="button">
            <Text style={styles.smallText}>Reset</Text>
          </Pressable>
          {running && (
            <Pressable testID="sw-lap" onPress={() => change(swLap)} style={[styles.small, { backgroundColor: C.other }]} accessibilityRole="button">
              <Text style={styles.smallText}>Lap</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: C.bg, paddingTop: 54, paddingBottom: 36 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, height: 56 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 26, fontFamily: Fonts.pixel, color: C.head, marginLeft: 4, letterSpacing: 0.5 },
  time: { fontSize: 72, lineHeight: 84, fontFamily: Fonts.pixel, color: C.text, textAlign: 'center', marginTop: 44, paddingHorizontal: 20, letterSpacing: 0 },
  laps: { flex: 1, marginTop: 10 },
  lapRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  lapN: { flex: 1, color: C.sub, fontSize: 15, fontFamily: Fonts.semibold },
  lapT: { color: C.text, fontSize: 20, fontFamily: Fonts.pixel, marginRight: 18 },
  lapTotal: { color: C.sub, fontSize: 16, fontFamily: Fonts.pixel, minWidth: 96, textAlign: 'right' },
  buttons: { paddingHorizontal: 16, gap: 8 },
  big: { height: 84, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  bigText: { fontSize: 22, fontFamily: Fonts.bold },
  small: { height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  smallText: { fontSize: 18, fontFamily: Fonts.semibold, color: C.otherText },
});
