import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, AppState, TextInput, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Fonts } from '../constants/theme';
import { Portal, useBackClose } from '../utils/overlayPortal';
import { formatStopwatch } from '../utils/stopwatchFormat';
import {
  EMPTY_DATA, loadWatch, saveWatch, swElapsed, swReset, swStart, swStop, type StopwatchData,
  loadResults, saveResults, addResult, removeResult, RESULT_NAME_MAX, type StopwatchResult,
} from '../utils/generalStopwatch';

// The stopwatch (Accessories): the layout of a phone's stopwatch (big time, then Start / Stop and Reset) in TINT's own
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

  const [results, setResults] = useState<StopwatchResult[]>([]);
  const [name, setName] = useState('');
  useEffect(() => { void loadWatch().then(d => { setData(d); setLoaded(true); }); void loadResults().then(setResults); }, []);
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
  const fresh = !running && data.accumulatedMs === 0;
  // Stopped with time on it: it can be named and kept (then the stopwatch starts from zero again).
  const canSave = !running && data.accumulatedMs > 0;
  const save = () => {
    const list = addResult(results, name, data.accumulatedMs, Date.now());
    setResults(list); void saveResults(list); setName('');
    change(swReset);
  };
  const remove = (id: string) => { const list = removeResult(results, id); setResults(list); void saveResults(list); };

  return (
    <Portal id="stopwatch">
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} testID="stopwatch-screen">
        <View style={styles.head}>
          <Pressable onPress={onClose} hitSlop={14} style={styles.back} testID="stopwatch-close" accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={26} color={C.head} />
          </Pressable>
          <Text style={styles.title}>Stopwatch</Text>
        </View>

        <Text style={styles.time} testID="stopwatch-time" numberOfLines={1} adjustsFontSizeToFit>{formatStopwatch(elapsed)}</Text>

        {canSave && (
          <View style={styles.saveRow}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Name this time (10 maths questions)"
              placeholderTextColor={C.sub}
              maxLength={RESULT_NAME_MAX}
              style={styles.nameInput}
              returnKeyType="done"
              onSubmitEditing={save}
              testID="sw-name"
            />
            <Pressable onPress={save} style={styles.saveBtn} testID="sw-save" accessibilityRole="button">
              <Text style={styles.saveText}>Save</Text>
            </Pressable>
          </View>
        )}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
          {results.map(r => (
            <View key={r.id} style={styles.resultRow} testID="sw-result">
              <View style={{ flex: 1 }}>
                <Text style={styles.resultName} numberOfLines={1}>{r.name}</Text>
                <Text style={styles.resultDate}>{new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</Text>
              </View>
              <Text style={styles.resultTime}>{formatStopwatch(r.ms)}</Text>
              <Pressable onPress={() => remove(r.id)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Delete ${r.name}`} testID="sw-result-delete">
                <Ionicons name="close" size={18} color={C.sub} />
              </Pressable>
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
        </View>
      </KeyboardAvoidingView>
    </Portal>
  );
};

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: C.bg, paddingTop: 54, paddingBottom: 36 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, height: 56 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 26, fontFamily: Fonts.pixel, color: C.head, marginLeft: 4, letterSpacing: 0.5 },
  time: { fontSize: 72, lineHeight: 84, fontFamily: Fonts.pixel, color: C.text, textAlign: 'center', marginTop: 44, paddingHorizontal: 20, letterSpacing: 0 },
  buttons: { paddingHorizontal: 16, gap: 8 },
  big: { height: 84, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  bigText: { fontSize: 22, fontFamily: Fonts.bold },
  small: { height: 58, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  smallText: { fontSize: 18, fontFamily: Fonts.semibold, color: C.otherText },
  saveRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginTop: 20 },
  nameInput: {
    flex: 1, height: 50, borderRadius: 16, backgroundColor: C.other, color: C.text, paddingHorizontal: 14,
    fontFamily: Fonts.regular, fontSize: 15,
  },
  saveBtn: { height: 50, borderRadius: 16, backgroundColor: C.start, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontSize: 16, fontFamily: Fonts.bold, color: C.startText },
  list: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, gap: 2 },
  resultRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line,
  },
  resultName: { fontSize: 15, fontFamily: Fonts.semibold, color: C.text },
  resultDate: { fontSize: 12, fontFamily: Fonts.regular, color: C.sub, marginTop: 1 },
  resultTime: { fontSize: 22, fontFamily: Fonts.pixel, color: C.text },
});
