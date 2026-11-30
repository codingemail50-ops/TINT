import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, TextInput, Platform, ScrollView, KeyboardAvoidingView } from 'react-native';
import { Colors, Fonts } from '../../constants/theme';
import { BLOCK_COLORS, MEANING_MAX } from '../../schedule/layout.ts';

// Schedule settings: opened from the small round button at the top right of the Day view.
//   Sleep: when you sleep (or turn the sleep block off)
//   Colours: what each block colour is for (orange = Fitness, grey = Study ...), your choice

interface Props {
  open: boolean;
  onClose: () => void;
  sleepText: string;
  onSleep: () => void;
  onSleepOff?: () => void;
  onTutorial?: () => void;
  colorNames: Record<string, string>;
  onColorNames: (names: Record<string, string>) => void;
}

export const ScheduleSettings: React.FC<Props> = ({ open, onClose, sleepText, onSleep, onSleepOff, onTutorial, colorNames, onColorNames }) => {
  const [names, setNames] = useState<Record<string, string>>(colorNames);
  useEffect(() => { if (open) setNames(colorNames); }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  const close = () => { onColorNames(names); onClose(); };
  const leave = (next: () => void) => () => { onColorNames(names); next(); };
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={styles.dim} onPress={close} testID="settings-backdrop">
        <Pressable style={styles.card} onPress={() => {}} testID="schedule-settings-card">
          <View style={styles.head}>
            <Text style={styles.title}>Schedule</Text>
            <Pressable onPress={close} hitSlop={12} testID="settings-done" accessibilityRole="button"><Text style={styles.done}>Done</Text></Pressable>
          </View>

          <Text style={styles.section}>SLEEP</Text>
          <Pressable onPress={leave(onSleep)} style={styles.row} testID="settings-sleep" accessibilityRole="button">
            <Text style={styles.rowLabel}>☾ Sleep</Text>
            <Text style={styles.rowValue}>{sleepText}  ›</Text>
          </Pressable>
          {onSleepOff && (
            <Pressable onPress={leave(onSleepOff)} hitSlop={8} testID="settings-sleep-off" accessibilityRole="button">
              <Text style={styles.off}>Turn off the sleep block</Text>
            </Pressable>
          )}

          <Text style={styles.section}>COLOURS</Text>
          <Text style={styles.hint}>What is each colour for? A block with no name takes its colour's.</Text>
          <ScrollView style={{ maxHeight: 330 }} keyboardShouldPersistTaps="handled">
            {BLOCK_COLORS.map(c => (
              <View key={c.id} style={styles.colorRow}>
                <View style={[styles.swatch, { backgroundColor: c.bg }, c.id === 'black' && styles.swatchEdge]} />
                <TextInput
                  value={names[c.id] ?? ''}
                  onChangeText={t => setNames(n => ({ ...n, [c.id]: t.slice(0, MEANING_MAX) }))}
                  placeholder={`${c.label} is for…`}
                  placeholderTextColor="#5d5d68"
                  returnKeyType="done"
                  style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  testID={`meaning-${c.id}`}
                  accessibilityLabel={`What ${c.label} is for`}
                />
              </View>
            ))}
          </ScrollView>

          {onTutorial && (
            <>
              <Text style={styles.section}>HELP</Text>
              <Pressable onPress={leave(onTutorial)} style={styles.row} testID="settings-tutorial" accessibilityRole="button">
                <Text style={styles.rowLabel}>Show the tutorial again</Text>
                <Text style={styles.rowValue}>›</Text>
              </Pressable>
            </>
          )}
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
};

/** The small round button that opens the settings (three dots). */
export const SettingsButton: React.FC<{ onPress: () => void }> = ({ onPress }) => (
  <Pressable onPress={onPress} hitSlop={10} style={styles.btn} testID="schedule-settings" accessibilityRole="button" accessibilityLabel="Schedule settings">
    <View style={styles.dot} /><View style={styles.dot} /><View style={styles.dot} />
  </Pressable>
);

const styles = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', alignItems: 'center', justifyContent: 'center', padding: 22 },
  card: { width: '100%', maxWidth: 400, backgroundColor: '#17171b', borderRadius: 20, padding: 20, borderWidth: 1, borderColor: '#2c2c33' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: Colors.textPrimary, fontSize: 19, fontFamily: Fonts.bold },
  done: { color: Colors.pop, fontSize: 15, fontFamily: Fonts.bold },
  section: { color: '#7b7b86', fontSize: 11, letterSpacing: 1.2, fontFamily: Fonts.semibold, marginTop: 20, marginBottom: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#202026', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 14 },
  rowLabel: { color: Colors.textPrimary, fontSize: 15, fontFamily: Fonts.semibold },
  rowValue: { color: '#b4b4be', fontSize: 14, fontFamily: Fonts.semibold },
  off: { color: '#8d8d99', fontSize: 13, fontFamily: Fonts.semibold, marginTop: 10, marginLeft: 2 },
  hint: { color: '#8d8d99', fontSize: 12, fontFamily: Fonts.regular, marginBottom: 8 },
  colorRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#202026', borderRadius: 12, paddingHorizontal: 12, marginBottom: 6 },
  swatch: { width: 22, height: 22, borderRadius: 11 },
  swatchEdge: { borderWidth: 1, borderColor: '#55555f' },
  input: { flex: 1, color: Colors.textPrimary, fontSize: 15, fontFamily: Fonts.semibold, paddingVertical: 11 },
  btn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: '#34343c', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: Colors.textPrimary },
});
