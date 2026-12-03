// The first-time tour bubble: points at a tab and says what that page is for, in the same bubble as the schedule
// tutorial. Steps (see utils/appTour.ts):
//   0 Today       "your dashboard"                      Next
//   1 Accessories "tap it": moves on when you open it   (Next also works)
//   2 Rank        same
//   3 Settings    same
//   4 Today       "back to Today": opening Today ends the tour, then the schedule tutorial starts
// It sits just above the tab bar with its arrow on the tab it is about, clear of the thumb.

import React from 'react';
import { View, Text, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Colors, Fonts, T } from '../constants/theme';
import { TOUR_LAST } from '../utils/appTour';

/** Which tab each step points at (index in the tab bar: Today, Accessories, Rank, Settings). */
export const TOUR_TAB = [0, 1, 2, 3, 0];

const STEPS: { title: string; body: string }[] = [
  { title: 'Welcome to TINT :)', body: 'This is Today, your dashboard: your flame, your exam countdowns and your schedule. Let’s look around first.' },
  { title: 'Accessories', body: 'Your stopwatch, a timer, the 7 Day Lock In and your widgets. Tap it to have a look.' },
  { title: 'Rank', body: 'See where you stand, with friends or everyone, today or this week. Tap it.' },
  { title: 'Settings', body: 'Pick the apps TINT blocks, switch on what it needs, and back up your schedule. Tap it.' },
  { title: 'Now, your schedule', body: 'That’s the tour. Tap Today and we’ll plan your first day together.' },
];

const TAB_BAR_SIDE = 16;   // AppNavigator styles.tabBar: left / right
const TAB_BAR_PAD = 16;    // its paddingHorizontal
const BUBBLE_W = 290;

export const AppTour: React.FC<{ step: number; onNext: () => void; onSkip: () => void }> = ({ step, onNext, onSkip }) => {
  const { width: W } = useWindowDimensions();
  const s = STEPS[step] ?? STEPS[0];
  const inner = W - 2 * TAB_BAR_SIDE - 2 * TAB_BAR_PAD;
  const tabX = TAB_BAR_SIDE + TAB_BAR_PAD + inner * ((TOUR_TAB[step] ?? 0) + 0.5) / 4;
  const width = Math.min(BUBBLE_W, W - 24);
  const left = Math.min(Math.max(12, tabX - width / 2), W - 12 - width);
  const tipLeft = Math.min(Math.max(14, tabX - left - 9), width - 32);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none" testID="app-tour">
      <Animated.View key={step} entering={FadeIn.duration(220)} style={[styles.wrap, { left, width }]}>
        <View style={styles.bubble}>
          <View style={styles.head}>
            <Text style={styles.count} testID="tour-count">{step + 1} of {TOUR_LAST + 1}</Text>
            <Pressable onPress={onSkip} hitSlop={10} testID="tour-skip" accessibilityRole="button"><Text style={styles.skip}>Skip</Text></Pressable>
          </View>
          <Text style={styles.title} testID="tour-title">{s.title}</Text>
          <Text style={styles.body}>{s.body}</Text>
          {step === 0 && (
            <Pressable onPress={onNext} hitSlop={8} style={styles.next} testID="tour-next" accessibilityRole="button">
              <Text style={styles.nextText}>Next</Text>
            </Pressable>
          )}
        </View>
        <View style={[styles.tip, { marginLeft: tipLeft }]} />
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  // just above the tab bar (bottom 24 + about 74 tall)
  wrap: { position: 'absolute', bottom: 104 },
  bubble: {
    backgroundColor: T('#17171b'), borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, borderWidth: 1.5, borderColor: Colors.pop,
    shadowColor: T('#000'), shadowOpacity: 0.6, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 20,
  },
  tip: {
    width: 0, height: 0, borderLeftWidth: 9, borderRightWidth: 9, borderLeftColor: 'transparent', borderRightColor: 'transparent',
    borderTopWidth: 10, borderTopColor: Colors.pop,
  },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { color: Colors.pop, fontSize: 11, letterSpacing: 1, fontFamily: Fonts.bold },
  title: { color: T('#fff'), fontSize: 16, fontFamily: Fonts.bold, marginTop: 4 },
  body: { color: T('#b4b4be'), fontSize: 13, lineHeight: 18, fontFamily: Fonts.regular, marginTop: 3 },
  skip: { color: T('#8d8d99'), fontSize: 13, fontFamily: Fonts.semibold },
  next: { alignSelf: 'flex-end', backgroundColor: Colors.pop, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 16, marginTop: 10 },
  nextText: { color: T('#000'), fontSize: 14, fontFamily: Fonts.bold },
});
