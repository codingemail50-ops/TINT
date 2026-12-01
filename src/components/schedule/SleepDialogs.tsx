import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, useWindowDimensions } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS, Easing, interpolate } from 'react-native-reanimated';
import { Colors, Fonts, T } from '../../constants/theme';
import {
  fixNight, sleepLength, isUnhealthy, hoursLabel, BED_MIN, BED_MAX, WAKE_MIN, WAKE_MAX, SLEEP_STEP, type Night,
} from '../../schedule/sleep.ts';
import { shortTime } from '../../schedule/layout.ts';
import type { WindowRect } from './Calendar';
import { Portal, useBackClose } from '../../utils/overlayPortal';

// The schedule's small pop-ups:
//   Ask         a question with two answers (the orange one is the main one)
//   SleepEditor when you go to bed and wake up ("When do you sleep?" the first time)

export interface AskState {
  title: string;
  body: string;
  yes: string;
  no?: string;
  warn?: boolean;     // the orange answer is a warning (unhealthy sleep)
  resolve: (yes: boolean) => void;
}

export const Ask: React.FC<{ state: AskState | null; onClose: () => void }> = ({ state, onClose }) => {
  if (!state) return null;
  const answer = (v: boolean) => { onClose(); state.resolve(v); };
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => answer(false)}>
      <View style={styles.dim}>
        <View style={styles.card} testID="ask-card">
          <Text style={[styles.title, state.warn && { color: Colors.pop }]} testID="ask-title">{state.title}</Text>
          <Text style={styles.body}>{state.body}</Text>
          <View style={styles.actions}>
            {state.no && (
              <Pressable onPress={() => answer(false)} style={styles.secondary} testID="ask-no" accessibilityRole="button">
                <Text style={styles.secondaryText}>{state.no}</Text>
              </Pressable>
            )}
            <Pressable onPress={() => answer(true)} style={styles.primary} testID="ask-yes" accessibilityRole="button">
              <Text style={styles.primaryText}>{state.yes}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

export interface SleepEdit {
  key: string;
  wakeDate: string;     // the morning this night ends on
  night: Night;
  everyNight: boolean;
  first: boolean;       // the first time: "When do you sleep?"
  from?: WindowRect;    // where the sleep block is on screen: the picker grows out of it
}

const timeOf = (m: number) => shortTime(((m % 1440) + 1440) % 1440);

export const SleepEditor: React.FC<{
  state: SleepEdit | null;
  onSave: (night: Night, everyNight: boolean) => void;
  onCancel: () => void;
}> = props => {
  if (!props.state) return null;
  return <Portal id="sleep"><SleepCard key={props.state.key} {...props} state={props.state} /></Portal>;
};

const SleepCard: React.FC<{ state: SleepEdit; onSave: (night: Night, everyNight: boolean) => void; onCancel: () => void }> = ({ state, onSave, onCancel }) => {
  const [night, setNight] = useState<Night>(state.night);
  const [every, setEvery] = useState(state.everyNight);
  const { width: W, height: H } = useWindowDimensions();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const p = useSharedValue(0);
  const closing = useRef(false);
  useEffect(() => { p.value = withTiming(1, { duration: 480, easing: Easing.bezier(0.2, 0.8, 0.2, 1) }); }, [p]);

  // the card grows out of the sleep block you held (or just eases in the first time)
  const from = state.from;
  const cardStyle = useAnimatedStyle(() => {
    if (!from || size.w === 0) return { opacity: size.w === 0 ? 0 : interpolate(p.value, [0, 0.4], [0, 1], 'clamp'), transform: [{ scale: interpolate(p.value, [0, 1], [0.92, 1]) }] };
    const dx = from.x + from.w / 2 - W / 2, dy = from.y + from.h / 2 - H / 2;
    return {
      opacity: 1,
      transform: [
        { translateX: (1 - p.value) * dx }, { translateY: (1 - p.value) * dy },
        { scaleX: interpolate(p.value, [0, 1], [Math.max(0.1, from.w / size.w), 1]) },
        { scaleY: interpolate(p.value, [0, 1], [Math.max(0.05, from.h / size.h), 1]) },
      ],
    };
  });
  const bodyStyle = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.55, 1], [0, 0, 1]) }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: p.value }));
  const leaveWith = (fn: () => void) => {
    if (closing.current) return;
    closing.current = true;
    p.value = withTiming(0, { duration: 260, easing: Easing.bezier(0.4, 0, 0.2, 1) }, () => runOnJS(fn)());
  };
  useBackClose(() => leaveWith(onCancel));

  const bump = (which: 'bed' | 'wake', dir: 1 | -1) => setNight(n => {
    const v = n[which] + dir * SLEEP_STEP;
    const lo = which === 'bed' ? BED_MIN : WAKE_MIN, hi = which === 'bed' ? BED_MAX : WAKE_MAX;
    if (v < lo || v > hi) return n;
    const next = { ...n, [which]: v };
    return sleepLength(next) >= 60 ? next : n;   // at least an hour
  });
  const mins = sleepLength(night);
  const bad = isUnhealthy(mins);

  const Row = ({ which, label }: { which: 'bed' | 'wake'; label: string }) => (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.stepper}>
        <Pressable onPress={() => bump(which, -1)} hitSlop={8} style={styles.stepBtn} testID={`${which}-minus`} accessibilityLabel={`${label} earlier`}><Text style={styles.stepText}>−</Text></Pressable>
        <Text style={styles.time} testID={`${which}-time`}>{timeOf(night[which])}</Text>
        <Pressable onPress={() => bump(which, 1)} hitSlop={8} style={styles.stepBtn} testID={`${which}-plus`} accessibilityLabel={`${label} later`}><Text style={styles.stepText}>+</Text></Pressable>
      </View>
    </View>
  );

  return (
    <View style={styles.dimWrap} testID="sleep-overlay">
      <Animated.View style={[StyleSheet.absoluteFill, styles.dimBg, dimStyle]} pointerEvents="none" />
      <Animated.View collapsable={false} style={[styles.card, cardStyle]} onLayout={e => { const { width, height } = e.nativeEvent.layout; if (Math.abs(width - size.w) > 1 || Math.abs(height - size.h) > 1) setSize({ w: width, h: height }); }} testID="sleep-editor">
        <Animated.View collapsable={false} style={bodyStyle}>
          <Text style={styles.title}>{state.first ? 'When do you sleep?' : '☾ Sleep'}</Text>
          <Text style={styles.body}>{state.first
            ? 'Your sleep is kept free on the schedule every night. Hold it any time to change it.'
            : 'Nothing can be planned over your sleep.'}</Text>
          <Row which="bed" label="Bedtime" />
          <Row which="wake" label="Wake up" />
          <Text style={[styles.total, bad && { color: Colors.pop }]} testID="sleep-hours">
            {hoursLabel(mins)} of sleep{bad ? ' · under 6 hours is unhealthy' : ''}
          </Text>
          {!state.first && (
            <Pressable onPress={() => setEvery(v => !v)} style={styles.everyRow} testID="sleep-every" accessibilityRole="switch" accessibilityState={{ checked: every }}>
              <View style={[styles.switch, every && styles.switchOn]}><View style={[styles.knob, every && styles.knobOn]} /></View>
              <Text style={styles.everyText}>Every night</Text>
            </Pressable>
          )}
          <View style={styles.actions}>
            <Pressable onPress={() => leaveWith(onCancel)} style={styles.secondary} testID="sleep-cancel" accessibilityRole="button">
              <Text style={styles.secondaryText}>{state.first ? 'Not now' : 'Cancel'}</Text>
            </Pressable>
            <Pressable onPress={() => leaveWith(() => onSave(fixNight(night), state.first ? true : every))} style={styles.primary} testID="sleep-save" accessibilityRole="button">
              <Text style={styles.primaryText}>Save</Text>
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  dim: { flex: 1, backgroundColor: T('rgba(0,0,0,0.78)'), alignItems: 'center', justifyContent: 'center', padding: 22 },
  dimWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 22 },
  dimBg: { backgroundColor: T('rgba(0,0,0,0.78)') },
  card: { width: '100%', maxWidth: 380, backgroundColor: T('#17171b'), borderRadius: 20, padding: 20, borderWidth: 1, borderColor: T('#2c2c33') },
  title: { color: Colors.textPrimary, fontSize: 19, fontFamily: Fonts.bold },
  body: { color: T('#a2a2ad'), fontSize: 14, fontFamily: Fonts.regular, marginTop: 8, lineHeight: 20 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 20 },
  primary: { backgroundColor: Colors.pop, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 16 },
  primaryText: { color: T('#000'), fontSize: 15, fontFamily: Fonts.bold },
  secondary: { borderRadius: 12, paddingVertical: 11, paddingHorizontal: 14, borderWidth: 1, borderColor: T('#34343c') },
  secondaryText: { color: Colors.textPrimary, fontSize: 15, fontFamily: Fonts.semibold },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  rowLabel: { color: T('#cfcfd6'), fontSize: 15, fontFamily: Fonts.semibold },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: T('#26262c'), alignItems: 'center', justifyContent: 'center' },
  stepText: { color: Colors.textPrimary, fontSize: 20, lineHeight: 22, fontFamily: Fonts.semibold },
  time: { color: Colors.textPrimary, fontSize: 16, fontFamily: Fonts.bold, minWidth: 74, textAlign: 'center', fontVariant: ['tabular-nums'] },
  total: { color: T('#a2a2ad'), fontSize: 13, fontFamily: Fonts.semibold, marginTop: 14 },
  everyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  switch: { width: 34, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: T('#8d8d99'), padding: 2, justifyContent: 'center' },
  switchOn: { backgroundColor: Colors.pop, borderColor: Colors.pop },
  knob: { width: 13, height: 13, borderRadius: 7, backgroundColor: T('#8d8d99') },
  knobOn: { backgroundColor: T('#000'), alignSelf: 'flex-end' },
  everyText: { color: T('#cfcfd6'), fontSize: 14, fontFamily: Fonts.semibold },
});
