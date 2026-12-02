import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, BorderRadius, Fonts, Typography } from '../constants/theme';
import { IS_LIGHT } from '../constants/themeMode';
import { useLockInRunning } from '../hooks/useLockInRunning';

// The little extras: Stopwatch and Timer as two small squares, then the 7 Day Lock In. Things people try now and then,
// so they take little room (the things used every day live on Today).
export const Accessories: React.FC<{ onOpenTimer: () => void; onOpenStopwatch: () => void; onOpenLockIn: () => void }> = ({ onOpenTimer, onOpenStopwatch, onOpenLockIn }) => {
  const running = useLockInRunning();
  return (
    <View>
      <View style={styles.squares}>
        <TouchableOpacity style={styles.square} onPress={onOpenStopwatch} activeOpacity={0.8} testID="open-stopwatch" accessibilityRole="button" accessibilityLabel="Stopwatch">
          <Ionicons name="stopwatch-outline" size={30} color={Colors.pop} />
          <Text style={styles.squareText}>Stopwatch</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.square} onPress={onOpenTimer} activeOpacity={0.8} testID="open-timer" accessibilityRole="button" accessibilityLabel="Timer">
          <Ionicons name="hourglass-outline" size={30} color={Colors.pop} />
          <Text style={styles.squareText}>Timer</Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity style={styles.lockIn} onPress={onOpenLockIn} activeOpacity={0.85} testID="open-lockin">
        <Text style={styles.lockInTitle}>{running ? 'Your 7 Day Lock In is running' : 'Try the 7 Day Lock In'}</Text>
        <Text style={styles.lockInSub}>{running ? 'Tap to see how it is going.' : 'No reels. No shorts. 7 days.'}</Text>
      </TouchableOpacity>
    </View>
  );
};

// near-white with dark words in dark mode, dark grey with light words in light mode (the same pair the old Focus tab used)
const LOCK_BG = IS_LIGHT ? '#292929' : '#F5F5F5';
const LOCK_TEXT = IS_LIGHT ? '#F5F5F5' : '#1A1A1A';
const LOCK_SUB = IS_LIGHT ? '#A5A5A5' : '#767676';

const styles = StyleSheet.create({
  squares: { flexDirection: 'row', gap: Spacing.md, marginBottom: Spacing.md },
  square: {
    flex: 1, aspectRatio: 1.35, maxHeight: 130, alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.surfaceElevated, borderRadius: BorderRadius.lg, borderWidth: 1, borderColor: Colors.gray[700],
  },
  squareText: { fontSize: 15, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  lockIn: { backgroundColor: LOCK_BG, borderRadius: BorderRadius.lg, paddingVertical: Spacing.md, paddingHorizontal: Spacing.lg, alignItems: 'center', gap: 2 },
  lockInTitle: { ...Typography.headlineSmall, color: LOCK_TEXT, fontSize: 16, textAlign: 'center' },
  lockInSub: { fontFamily: Fonts.medium, fontSize: 12, color: LOCK_SUB, textAlign: 'center' },
});
