import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, Keyboard, Platform, useWindowDimensions, KeyboardEvent } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS, Easing, interpolate } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Portal, useBackClose } from '../../utils/overlayPortal';
import { Colors, Fonts } from '../../constants/theme';
import { BLOCK_COLORS, textOn, shortRange, meaningOf } from '../../schedule/layout.ts';
import type { WindowRect } from './Calendar';

// Edit mode. Opens right after a block is drawn, or when a block is held for a second and let go.
//   the background dims, the block sits in the middle of the space above the keyboard
//   inside the block: the time (small, top left), the colour dots (top right), the name you type, and a
//   "Repeat daily" toggle; swipe the block sideways to change its colour
//   Delete (top left) and Done (top right, orange). Done puts the block back in its place.

export interface EditState {
  key: string;              // changes every time edit mode opens
  blockId: string | null;   // null = a new block that is not saved yet
  date: string;
  startMin: number;
  endMin: number;
  title: string;
  color: string;
  repeat: boolean;
  kind?: 'work' | 'break';   // a break is time off: nothing is blocked during it
  from: WindowRect;         // where the block is on screen (the card grows from and returns to it)
}

interface Props {
  state: EditState | null;
  /** What each colour is for (shown in the card, and the name when none is typed). */
  colorNames?: Record<string, string>;
  /** The tutorial's tip, shown above the card with an arrow pointing at it. */
  hint?: string | null;
  onDone: (s: EditState) => void;
  onDelete: (s: EditState) => void;
}

const TOP_BAR = 64;
const CARD_H = 156;
const COLOR_ORDER = BLOCK_COLORS.map(c => c.bg);

/** Edit mode. Drawn by the overlay host (not a pop-up window), so it opens on the very first frame. */
export const EditBlock: React.FC<Props> = props => {
  if (!props.state) return null;
  return <Portal id="edit"><EditCard key={props.state.key} {...props} state={props.state} /></Portal>;
};

const GROW_MS = 480;
const SHRINK_MS = 320;
const GROW = Easing.bezier(0.2, 0.8, 0.2, 1);

const EditCard: React.FC<Props & { state: EditState }> = ({ state, onDone, onDelete, colorNames = {}, hint = null }) => {
  const { width: W, height: H } = useWindowDimensions();
  const [title, setTitle] = useState(state.title);
  const [color, setColor] = useState(state.color);
  const [repeat, setRepeat] = useState(state.repeat);
  const [kind, setKind] = useState<'work' | 'break'>(state.kind ?? 'work');
  const [kbTop, setKbTop] = useState(H);
  const inputRef = useRef<TextInput>(null);
  const closing = useRef(false);
  const swipedAt = useRef(0);          // a colour swipe that crosses the switch or a dot must not also press it
  const p = useSharedValue(0);          // 0 = at the block's place, 1 = in the middle
  const swipe = useSharedValue(0);      // the card follows a sideways swipe a little
  const centerY = useSharedValue(0);

  // grows out of the block it came from; the keyboard comes up by itself once the card is mostly there
  // (autoFocus alone is unreliable on phones)
  useEffect(() => {
    p.value = withTiming(1, { duration: GROW_MS, easing: GROW });
    const t = setTimeout(() => inputRef.current?.focus(), Math.round(GROW_MS * 0.6));
    return () => clearTimeout(t);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  // a new text box appears when the text colour flips (see below): put the cursor straight back in it
  const fgNow = textOn(color);
  const firstFg = useRef(true);
  useEffect(() => {
    if (firstFg.current) { firstFg.current = false; return; }
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [fgNow]);

  // keep the card centred between the top bar and the top of the keyboard
  useEffect(() => {
    const show = (e: KeyboardEvent) => setKbTop(e.endCoordinates.screenY || H - e.endCoordinates.height);
    const hide = () => setKbTop(H);
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', show);
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', hide);
    return () => { a.remove(); b.remove(); };
  }, [H]);
  useEffect(() => { if (kbTop > H) setKbTop(H); }, [H, kbTop]);
  const cardW = Math.min(W - 40, 380);
  const targetY = Math.max(TOP_BAR + 8, (TOP_BAR + Math.min(kbTop, H)) / 2 - CARD_H / 2);
  const firstY = useRef(true);
  useEffect(() => {
    if (firstY.current) { firstY.current = false; centerY.value = targetY; return; }
    centerY.value = withTiming(targetY, { duration: 220 });
  }, [targetY, centerY]);

  const from = state.from;
  const cardStyle = useAnimatedStyle(() => ({
    left: interpolate(p.value, [0, 1], [from.x, (W - cardW) / 2]) + swipe.value * 0.35,
    top: interpolate(p.value, [0, 1], [from.y, centerY.value]),
    width: interpolate(p.value, [0, 1], [Math.max(40, from.w), cardW]),
    height: interpolate(p.value, [0, 1], [Math.max(24, from.h), CARD_H]),
    borderRadius: interpolate(p.value, [0, 1], [14, 20]),
    // the outline of a black card is the card's own border, so it follows the rounded corners (on a square layer inside
    // the card, the corners were cut off)
    borderWidth: color === '#000000' ? 1 : 0,
    borderColor: '#434343',
  }));
  // what is written on the card appears once it has mostly grown (and goes first when it shrinks back)
  const contentStyle = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.55, 1], [0, 0, 1]) }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: p.value * 0.86 }));
  const barStyle = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0.3, 1], [0, 1], 'clamp') }));
  const hintStyle = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0.7, 1], [0, 1], 'clamp'), top: centerY.value - 78 }));

  const fg = textOn(color);
  const finish = (how: 'done' | 'delete') => {
    if (closing.current) return;
    closing.current = true;
    Keyboard.dismiss();
    const s = { ...state, title: title.trim(), color, repeat, kind };
    const after = () => (how === 'done' ? onDone(s) : onDelete(s));
    p.value = withTiming(0, { duration: how === 'delete' ? 220 : SHRINK_MS, easing: Easing.bezier(0.4, 0, 0.2, 1) }, () => runOnJS(after)());
  };
  useBackClose(() => finish('done'));

  const markSwipe = () => { swipedAt.current = Date.now(); };
  const notSwiping = (fn: () => void) => () => { if (Date.now() - swipedAt.current > 350) fn(); };
  const step = (dir: 1 | -1) => {
    const i = COLOR_ORDER.indexOf(color);
    setColor(COLOR_ORDER[(i + dir + COLOR_ORDER.length) % COLOR_ORDER.length]);
  };
  // Swipe sideways to scrub through the colours: one colour for every 48 px the finger travels, so a long swipe goes
  // through several and a short flick goes to the next. It starts after a small sideways move and is not cancelled by a
  // slightly diagonal swipe (it used to need a nearly straight line).
  const stepped = useSharedValue(0);      // how far the finger had gone at the last colour change
  const swipeGesture = Gesture.Pan().activeOffsetX([-8, 8]).failOffsetY([-48, 48])
    .onStart(() => { stepped.value = 0; runOnJS(markSwipe)(); })
    .onUpdate(e => {
      let dx = e.translationX - stepped.value;
      while (dx <= -48) { runOnJS(step)(1); stepped.value -= 48; dx += 48; }
      while (dx >= 48) { runOnJS(step)(-1); stepped.value += 48; dx -= 48; }
      swipe.value = dx;
    })
    .onEnd(e => {
      runOnJS(markSwipe)();
      // a quick flick that did not travel far enough still goes to the next colour
      if (stepped.value === 0 && Math.abs(e.velocityX) > 600 && Math.abs(e.translationX) > 16) runOnJS(step)(e.velocityX < 0 ? 1 : -1);
      swipe.value = withTiming(0, { duration: 160, easing: Easing.out(Easing.cubic) });
    });

  const time = shortRange(state.startMin, state.endMin);
  const meaning = meaningOf(colorNames, color);

  return (
    <View style={StyleSheet.absoluteFill} testID="edit-overlay">
      <Animated.View style={[StyleSheet.absoluteFill, styles.dim, dimStyle]} />
      <Pressable style={StyleSheet.absoluteFill} onPress={() => finish('done')} testID="edit-backdrop" accessibilityLabel="Done" />

      <Animated.View style={[styles.topBar, barStyle]}>
        <Pressable onPress={() => finish('delete')} hitSlop={12} testID="edit-delete" accessibilityRole="button"><Text style={styles.delete}>Delete</Text></Pressable>
        <Pressable onPress={() => finish('done')} hitSlop={12} testID="edit-done" accessibilityRole="button"><Text style={styles.done}>Done</Text></Pressable>
      </Animated.View>

      {!!hint && (
        <Animated.View pointerEvents="none" style={[styles.hint, { left: (W - cardW) / 2, width: cardW }, hintStyle]} testID="edit-hint">
          <Text style={styles.hintText}>{hint}</Text>
          <Text style={styles.hintArrow}>▼</Text>
        </Animated.View>
      )}

      <GestureDetector gesture={swipeGesture}>
        {/* The card itself never changes while you pick colours (only the layer inside it does), and none of its
            views may be merged away: both keep phones from drawing a blank card. */}
        <Animated.View collapsable={false} style={[styles.card, cardStyle]} testID="edit-card">
          <View collapsable={false} pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color }]} testID="edit-card-fill" />
          <Animated.View collapsable={false} style={[styles.cardBody, contentStyle]}>
            <View collapsable={false} style={styles.cardTop}>
              <View style={styles.timeRow}>
                <Text style={[styles.time, { color: fg }]} testID="edit-time">{time}</Text>
                {!!meaning && <Text numberOfLines={1} style={[styles.meaning, { color: fg, borderColor: fg }]} testID="edit-meaning">{meaning}</Text>}
              </View>
              <View style={styles.dots}>
                {BLOCK_COLORS.map(c => (
                  <Pressable key={c.id} onPress={notSwiping(() => setColor(c.bg))} hitSlop={5} accessibilityRole="button" accessibilityLabel={`Colour ${c.label}${colorNames[c.id] ? `, ${colorNames[c.id]}` : ''}`} testID={`swatch-${c.id}`}
                    style={[styles.dot, { backgroundColor: c.bg }, color === c.bg && { borderColor: fg === '#FFFFFF' ? '#FFFFFF' : '#000000', borderWidth: 2 }]} />
                ))}
              </View>
            </View>
            <TextInput
              ref={inputRef}
              // a new text box whenever the text colour flips (light <-> dark): some phones keep painting the old colour
              key={fg}
              value={title}
              onChangeText={t => setTitle(t.slice(0, 60))}
              onSubmitEditing={() => finish('done')}
              returnKeyType="done"
              placeholder={meaning || (kind === 'break' ? 'Break' : 'Name it')}
              placeholderTextColor={fg === '#FFFFFF' ? 'rgba(255,255,255,0.82)' : 'rgba(0,0,0,0.58)'}
              selectionColor={fg === '#FFFFFF' ? Colors.pop : '#000000'}
              cursorColor={fg === '#FFFFFF' ? Colors.pop : '#000000'}
              style={[styles.name, { color: fg }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
              testID="edit-title"
            />
            <View style={styles.bottomRow}>
              <Pressable onPress={notSwiping(() => setRepeat(r => !r))} style={styles.repeatRow} accessibilityRole="switch" accessibilityState={{ checked: repeat }} testID="edit-repeat" hitSlop={8}>
                <View style={[styles.switch, { borderColor: fg }, repeat && { backgroundColor: fg }]}>
                  <View style={[styles.knob, { backgroundColor: repeat ? color : fg }, repeat && { alignSelf: 'flex-end' }]} />
                </View>
                <Text style={[styles.repeatText, { color: fg }]}>Repeat daily</Text>
              </Pressable>
              <View style={styles.kindWrap} testID="edit-kind">
                {(['work', 'break'] as const).map(k => (
                  <Pressable key={k} onPress={notSwiping(() => setKind(k))} hitSlop={4} accessibilityRole="button" accessibilityState={{ selected: kind === k }} testID={`kind-${k}`}
                    style={[styles.kindBtn, kind === k && { backgroundColor: fg }]}>
                    <Text style={[styles.kindText, { color: kind === k ? color : fg }]}>{k === 'work' ? 'Work' : 'Break'}</Text>
                  </Pressable>
                ))}
                {/* the outline is drawn LAST, over the buttons, with its own rounded corners: the filled button under it can no longer cut the corners */}
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.kindOutline, { borderColor: fg }]} />
              </View>
            </View>
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
};

// ── "Block deleted · Undo" for a few seconds after a delete (also used for short notes, without the button) ──
export const UndoToast: React.FC<{ visible: boolean; onUndo?: () => void; bottom: number; text?: string; action?: string | null }> = ({ visible, onUndo, bottom, text = 'Block deleted', action = 'Undo' }) => {
  const a = useSharedValue(0);
  useEffect(() => { a.value = withTiming(visible ? 1 : 0, { duration: 180 }); }, [visible, a]);
  const style = useAnimatedStyle(() => ({ opacity: a.value, transform: [{ translateY: (1 - a.value) * 20 }] }));
  return (
    <Animated.View pointerEvents={visible ? 'auto' : 'none'} style={[styles.toast, { bottom }, style]} testID={action ? 'undo-toast' : 'notice-toast'}>
      <Text style={styles.toastText}>{text}</Text>
      {action && onUndo && <Pressable onPress={onUndo} hitSlop={12} testID="undo" accessibilityRole="button"><Text style={styles.undo}>{action}</Text></Pressable>}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  dim: { backgroundColor: '#000' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, height: TOP_BAR + (Platform.OS === 'web' ? 8 : 24), backgroundColor: '#000', paddingTop: Platform.OS === 'web' ? 18 : 30, paddingHorizontal: 22, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  delete: { color: '#ffffff', fontSize: 16, fontFamily: Fonts.semibold },
  done: { color: Colors.pop, fontSize: 16, fontFamily: Fonts.bold },
  card: { position: 'absolute', overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.7, shadowRadius: 24, shadowOffset: { width: 0, height: 14 }, elevation: 14 },
  hint: { position: 'absolute', alignItems: 'center' },
  hintText: { backgroundColor: Colors.pop, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 12, overflow: 'hidden', fontSize: 12.5, lineHeight: 17, fontFamily: Fonts.bold, textAlign: 'center', color: '#000' },
  hintArrow: { color: Colors.pop, fontSize: 16, lineHeight: 16, marginTop: 2 },
  cardBody: { flex: 1, padding: 14 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  time: { fontSize: 11, fontFamily: Fonts.semibold, opacity: 0.8 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  meaning: { fontSize: 10, fontFamily: Fonts.semibold, borderWidth: 1, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1, opacity: 0.85, maxWidth: 110 },
  dots: { flexDirection: 'row', gap: 7 },
  dot: { width: 15, height: 15, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(128,128,128,0.6)' },
  name: { fontSize: 22, fontFamily: Fonts.semibold, marginTop: 14, paddingVertical: 4, paddingHorizontal: 0 },
  bottomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto' },
  repeatRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kindWrap: { flexDirection: 'row', borderRadius: 14, overflow: 'hidden' },
  kindOutline: { borderWidth: 1.5, borderRadius: 14 },
  kindBtn: { paddingVertical: 4, paddingHorizontal: 11 },
  kindText: { fontSize: 12, fontFamily: Fonts.bold },
  switch: { width: 34, height: 20, borderRadius: 10, borderWidth: 1.5, padding: 2, justifyContent: 'center' },
  knob: { width: 13, height: 13, borderRadius: 7 },
  repeatText: { fontSize: 13, fontFamily: Fonts.semibold },
  toast: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#1f1f22', borderRadius: 14, paddingVertical: 13, paddingHorizontal: 16, borderWidth: 1, borderColor: '#34343a', zIndex: 60 },
  toastText: { color: '#fff', fontSize: 14, fontFamily: Fonts.medium, flexShrink: 1 },
  undo: { color: Colors.pop, fontSize: 14, fontFamily: Fonts.bold },
});
