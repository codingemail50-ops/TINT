import React, { useEffect } from 'react';
import { View, Text, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withRepeat, withTiming, Easing, interpolate, cancelAnimation, FadeIn } from 'react-native-reanimated';
import { Colors, Fonts, T } from '../../constants/theme';

// The first-time guide, like a game's tutorial: a small looping animation shows what to do, and a small text bubble
// right next to it says it (with Next inside). It moves on by itself as soon as you do the thing, and the bubble goes
// with it. (The text used to sit in a card at the bottom, where the thumb doing the gesture covered it: friends' test, 2 Dec.)
//   0 swipe the orange Schedule bar up -> moves on when the schedule opens (this card sits over the home screen)
//   1 hold an empty time and drag   -> moves on when a block is created
//   2 name it (the hint sits inside edit mode)  -> moves on at Done
//   3 hold a block and slide it     -> moves on when a block is moved
//   4 pinch to zoom out and back    -> moves on when you are back on the day
//   5 the ⋯ button (sleep, colours) -> done when it opens
// While the guide is running no schedule session starts (no blocking, no timer, no alerts): too much would be
// happening at once. It starts when the guide is finished or skipped.

export const TUTORIAL_STEPS = 6;

interface StepText { title: string; body: string }
export const STEP_TEXT: StepText[] = [
  { title: 'Open your schedule', body: 'This orange bar is your schedule. Give it a swipe up (or a tap). It won’t bite.' },
  { title: 'Hold to add a block', body: 'Press and hold an empty time for a second. A square pops up: drag to size it, then lift your finger.' },
  { title: 'Name it', body: 'Type a name. Swipe the card sideways or tap a dot to pick a colour. Choose Work or Break, then tap Done. Easy.' },
  { title: 'Move it', body: 'Hold a block for a second, then slide it up or down. Lift your finger to drop it.' },
  { title: 'Zoom out and in', body: 'Pinch two fingers together to see the week, then the month. Spread them to come back to the day.' },
  { title: 'Sleep and colours', body: 'Tap the ⋯ button at the top right to set when you sleep and what each colour is for.' },
];
export const EDIT_HINT = 'Type a name · swipe or tap a dot for colour · Work or Break · then Done';

const DEMO_H = 230;
const FINGER = 34;

const useLoop = (ms: number, key: unknown) => {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = 0;
    t.value = withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(t);
  }, [key, ms, t]);
  return t;
};

const Finger: React.FC<{ style: object }> = ({ style }) => <Animated.View pointerEvents="none" style={[styles.finger, style]} />;

// 0: press, a square appears under the finger, drag diagonally and it grows
const HoldDemo: React.FC<{ cx: number }> = ({ cx }) => {
  const t = useLoop(3800, 'hold');
  const x0 = cx - 70, y0 = 28;
  const finger = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.04, 0.88, 0.96], [0, 1, 1, 0]),
    left: interpolate(t.value, [0, 0.3, 0.78], [x0 - FINGER / 2 + 14, x0 - FINGER / 2 + 14, x0 + 130 - FINGER / 2]),
    top: interpolate(t.value, [0, 0.3, 0.78], [y0 - FINGER / 2 + 14, y0 - FINGER / 2 + 14, y0 + 160 - FINGER / 2]),
    transform: [{ scale: interpolate(t.value, [0, 0.06, 0.3], [1.15, 0.9, 0.9]) }],
  }));
  const ring = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.04, 0.2, 0.24], [0, 1, 1, 0]),
    left: x0 + 14 - 28, top: y0 + 14 - 28,
    transform: [{ scale: interpolate(t.value, [0, 0.2], [0.35, 1], 'clamp') }],
  }));
  const square = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.2, 0.24, 0.9, 0.97], [0, 0, 1, 1, 0]),
    left: x0, top: y0,
    width: interpolate(t.value, [0.24, 0.3, 0.78], [28, 28, 144], 'clamp'),
    height: interpolate(t.value, [0.24, 0.3, 0.78], [28, 28, 164], 'clamp'),
  }));
  return (
    <View style={styles.demo} pointerEvents="none">
      <Animated.View style={[styles.ring, ring]} />
      <Animated.View style={[styles.square, square]} />
      <Finger style={finger} />
    </View>
  );
};

// 2: hold a block (it shrinks a little), slide it down
const MoveDemo: React.FC<{ cx: number }> = ({ cx }) => {
  const t = useLoop(3800, 'move');
  const bx = cx - 100, by = 26;
  const block = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.04, 0.9, 0.97], [0, 1, 1, 0]),
    transform: [
      { translateY: interpolate(t.value, [0.3, 0.75], [0, 120], 'clamp') },
      { scale: interpolate(t.value, [0.18, 0.28], [1, 0.8], 'clamp') },
    ],
    borderColor: t.value > 0.22 ? Colors.pop : T('#434343'),
  }));
  const ghost = useAnimatedStyle(() => ({ opacity: interpolate(t.value, [0.3, 0.36], [0, 1], 'clamp') * interpolate(t.value, [0.9, 0.97], [1, 0], 'clamp') }));
  const finger = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.04, 0.88, 0.96], [0, 1, 1, 0]),
    transform: [{ translateY: interpolate(t.value, [0.3, 0.75], [0, 120], 'clamp') }, { scale: interpolate(t.value, [0, 0.06], [1.15, 0.9], 'clamp') }],
  }));
  return (
    <View style={styles.demo} pointerEvents="none">
      <Animated.View style={[styles.ghost, { left: bx, top: by, width: 200, height: 64 }, ghost]} />
      <Animated.View style={[styles.demoBlock, { left: bx, top: by, width: 200, height: 64 }, block]}>
        <Text style={styles.demoBlockText}>Chemistry</Text>
      </Animated.View>
      <Finger style={[{ left: cx - FINGER / 2, top: by + 20 }, finger]} />
    </View>
  );
};

// 3: two fingers come together (then spread back)
const PinchDemo: React.FC<{ cx: number }> = ({ cx }) => {
  const t = useLoop(3200, 'pinch');
  const y = 90;
  const gap = (v: number) => { 'worklet'; return interpolate(v, [0, 0.12, 0.5, 0.62, 0.95], [78, 78, 22, 22, 78], 'clamp'); };
  const op = (v: number) => { 'worklet'; return interpolate(v, [0, 0.06, 0.92, 1], [0, 1, 1, 0]); };
  const a = useAnimatedStyle(() => ({ opacity: op(t.value), left: cx - gap(t.value) - FINGER / 2, top: y }));
  const b = useAnimatedStyle(() => ({ opacity: op(t.value), left: cx + gap(t.value) - FINGER / 2, top: y }));
  const bar = useAnimatedStyle(() => ({ opacity: op(t.value) * 0.5, left: cx - gap(t.value), width: gap(t.value) * 2, top: y + FINGER / 2 - 1 }));
  return (
    <View style={styles.demo} pointerEvents="none">
      <Animated.View style={[styles.bar, bar]} />
      <Finger style={a} />
      <Finger style={b} />
    </View>
  );
};

// 0: a finger swipes up the bar at the bottom
const SwipeUpDemo: React.FC<{ cx: number; y: number }> = ({ cx, y }) => {
  const t = useLoop(1900, 'swipeup');
  const finger = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.1, 0.8, 1], [0, 1, 1, 0]),
    transform: [{ translateY: interpolate(t.value, [0.1, 0.75], [0, -86], 'clamp') }, { scale: interpolate(t.value, [0, 0.1], [1.15, 0.9], 'clamp') }],
  }));
  const trail = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0.1, 0.5, 0.9], [0, 0.55, 0]),
    height: interpolate(t.value, [0.1, 0.75], [0, 86], 'clamp'),
    transform: [{ translateY: interpolate(t.value, [0.1, 0.75], [0, -86], 'clamp') + 86 }],
  }));
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, top: y, height: 130 }} pointerEvents="none">
      <Animated.View style={[styles.trail, { left: cx - 1.5, top: 34 }, trail]} />
      <Finger style={[{ left: cx - FINGER / 2, top: 80 }, finger]} />
    </View>
  );
};

// 5: a bouncing arrow under the ⋯ button
const GearArrow: React.FC = () => {
  const t = useLoop(1100, 'gear');
  const s = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(t.value, [0, 0.5, 1], [0, -9, 0]) }] }));
  return (
    <Animated.View pointerEvents="none" style={[styles.gearArrow, s]}>
      <Text style={styles.gearArrowText}>↑</Text>
      <Text style={styles.gearArrowLabel}>Tap here</Text>
    </Animated.View>
  );
};

interface Props {
  step: number;
  onNext: () => void;
  onSkip: () => void;
  /** Step 0 only: where the orange bar is on the screen (its top, in window coordinates), so the swipe is shown on it. */
  anchorY?: number;
}

// Where the animations are drawn (steps 1, 3, 4): the bubble sits just above them, clear of the thumb.
const DEMO_TOP = 290;
const BUBBLE_W = 300;

/** The text bubble: what to do, Next inside it. `arrow` points at the animation. */
const Bubble: React.FC<{ step: number; pos: object; arrow: 'down' | 'up' | 'none'; arrowRight?: boolean; onNext: () => void; onSkip: () => void }> = ({ step, pos, arrow, arrowRight, onNext, onSkip }) => {
  const text = STEP_TEXT[step] ?? STEP_TEXT[0];
  const tip = <View style={[styles.tip, arrow === 'down' ? styles.tipDown : styles.tipUp, arrowRight ? { alignSelf: 'flex-end', marginRight: 22 } : { alignSelf: 'center' }]} />;
  return (
    <Animated.View key={step} entering={FadeIn.duration(220)} style={[styles.bubbleWrap, pos]} testID="tutorial-card">
      {arrow === 'up' && tip}
      <View style={styles.bubble}>
        <View style={styles.cardHead}>
          <Text style={styles.count} testID="tutorial-count">{step + 1} of {TUTORIAL_STEPS}</Text>
          <Pressable onPress={onSkip} hitSlop={10} testID="tutorial-skip" accessibilityRole="button"><Text style={styles.skip}>Skip</Text></Pressable>
        </View>
        <Text style={styles.title} testID="tutorial-title">{text.title}</Text>
        <Text style={styles.body}>{text.body}</Text>
        <Pressable onPress={onNext} hitSlop={8} style={styles.next} testID="tutorial-next" accessibilityRole="button">
          <Text style={styles.nextText}>{step === TUTORIAL_STEPS - 1 ? 'Finish' : 'Next'}</Text>
        </Pressable>
      </View>
      {arrow === 'down' && tip}
    </Animated.View>
  );
};

export const Tutorial: React.FC<Props> = ({ step, onNext, onSkip, anchorY }) => {
  const { width: W, height: H } = useWindowDimensions();
  const cx = Math.min(W, 520) / 2 + Math.max(0, (W - 520) / 2);
  const left = Math.max(12, cx - BUBBLE_W / 2);
  const width = Math.min(BUBBLE_W, W - 24);
  // step 0: above the finger swiping up the orange bar; 1, 3, 4: above the animation; 5: under the arrow at the ⋯ button
  const pos = step === 0 ? { left, width, bottom: H - (anchorY ?? H - 200) + 62 }
    : step === 5 ? { right: 12, width, top: 128 }
    : { left, width, bottom: H - DEMO_TOP - 18 };
  return (
    <View style={[StyleSheet.absoluteFill, styles.root]} pointerEvents="box-none" testID="tutorial">
      {step === 0 && anchorY !== undefined && <SwipeUpDemo cx={cx} y={anchorY - 50} />}
      {step === 1 && <View style={styles.demoPos} pointerEvents="none"><HoldDemo cx={cx} /></View>}
      {step === 3 && <View style={styles.demoPos} pointerEvents="none"><MoveDemo cx={cx} /></View>}
      {step === 4 && <View style={styles.demoPos} pointerEvents="none"><PinchDemo cx={cx} /></View>}
      {step === 5 && <GearArrow />}
      <Bubble step={step} pos={pos} arrow={step === 5 ? 'up' : step === 2 ? 'none' : 'down'} arrowRight={step === 5} onNext={onNext} onSkip={onSkip} />
    </View>
  );
};
const styles = StyleSheet.create({
  root: { zIndex: 30, elevation: 30 },
  demoPos: { position: 'absolute', left: 0, right: 0, top: DEMO_TOP, height: DEMO_H },
  demo: { ...StyleSheet.absoluteFillObject },
  trail: { position: 'absolute', width: 3, borderRadius: 2, backgroundColor: Colors.pop },
  finger: { position: 'absolute', width: FINGER, height: FINGER, borderRadius: FINGER / 2, backgroundColor: T('rgba(255,255,255,0.55)'), borderWidth: 2, borderColor: T('#fff') },
  ring: { position: 'absolute', width: 56, height: 56, borderRadius: 28, borderWidth: 3, borderColor: Colors.pop, backgroundColor: T('rgba(255,106,0,0.14)') },
  square: { position: 'absolute', borderRadius: 12, borderWidth: 2, borderColor: Colors.pop, backgroundColor: T('#292929') },
  demoBlock: { position: 'absolute', borderRadius: 14, borderWidth: 2, backgroundColor: T('#434343'), padding: 10 },
  demoBlockText: { color: T('#fff'), fontSize: 14, fontFamily: Fonts.semibold },
  ghost: { position: 'absolute', borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: T('#555') },
  bar: { position: 'absolute', height: 2, backgroundColor: T('#fff') },
  gearArrow: { position: 'absolute', right: 14, top: 64, alignItems: 'center' },
  gearArrowText: { color: Colors.pop, fontSize: 34, lineHeight: 36, fontFamily: Fonts.bold },
  gearArrowLabel: { color: Colors.pop, fontSize: 12, fontFamily: Fonts.bold },
  bubbleWrap: { position: 'absolute' },
  bubble: { backgroundColor: T('#17171b'), borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, borderWidth: 1.5, borderColor: Colors.pop, shadowColor: T('#000'), shadowOpacity: 0.6, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 20 },
  tip: { width: 0, height: 0, borderLeftWidth: 9, borderRightWidth: 9, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
  tipDown: { borderTopWidth: 10, borderTopColor: Colors.pop },
  tipUp: { borderBottomWidth: 10, borderBottomColor: Colors.pop },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { color: Colors.pop, fontSize: 11, letterSpacing: 1, fontFamily: Fonts.bold },
  title: { color: T('#fff'), fontSize: 16, fontFamily: Fonts.bold, marginTop: 4 },
  body: { color: T('#b4b4be'), fontSize: 13, lineHeight: 18, fontFamily: Fonts.regular, marginTop: 3 },
  skip: { color: T('#8d8d99'), fontSize: 13, fontFamily: Fonts.semibold },
  next: { alignSelf: 'flex-end', backgroundColor: Colors.pop, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 16, marginTop: 10 },
  nextText: { color: T('#000'), fontSize: 14, fontFamily: Fonts.bold },
});
