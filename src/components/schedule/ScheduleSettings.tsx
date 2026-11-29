import React from 'react';
import { View, Text, StyleSheet, Modal, Pressable } from 'react-native';
import { Colors, Fonts } from '../../constants/theme';

// Schedule settings: opened from the small round button at the top right of the Day view.
// Sleep for now; what each colour means comes next.

interface Props {
  open: boolean;
  onClose: () => void;
  sleepText: string;
  onSleep: () => void;
  onSleepOff?: () => void;
  children?: React.ReactNode;
}

export const ScheduleSettings: React.FC<Props> = ({ open, onClose, sleepText, onSleep, onSleepOff, children }) => {
  if (!open) return null;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.dim} onPress={onClose} testID="settings-backdrop">
        <Pressable style={styles.card} onPress={() => {}} testID="schedule-settings-card">
          <View style={styles.head}>
            <Text style={styles.title}>Schedule</Text>
            <Pressable onPress={onClose} hitSlop={12} testID="settings-done" accessibilityRole="button"><Text style={styles.done}>Done</Text></Pressable>
          </View>

          <Text style={styles.section}>SLEEP</Text>
          <Pressable onPress={onSleep} style={styles.row} testID="settings-sleep" accessibilityRole="button">
            <Text style={styles.rowLabel}>☾ Sleep</Text>
            <Text style={styles.rowValue}>{sleepText}  ›</Text>
          </Pressable>
          {onSleepOff && (
            <Pressable onPress={onSleepOff} hitSlop={8} testID="settings-sleep-off" accessibilityRole="button">
              <Text style={styles.off}>Turn off the sleep block</Text>
            </Pressable>
          )}
          {children}
        </Pressable>
      </Pressable>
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
  btn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: '#34343c', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: Colors.textPrimary },
});
