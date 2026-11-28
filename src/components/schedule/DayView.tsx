import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TextInput, Pressable, Platform, KeyboardAvoidingView, NativeScrollEvent, NativeSyntheticEvent, LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Colors, Fonts, Spacing } from '../../constants/theme';
import type { DateRange } from '../../schedule/engine.ts';
import { occurrencesOverlapping } from '../../schedule/engine.ts';
import type { UiBlock } from '../../schedule/store.ts';
import type { EditScope } from '../../schedule/edits.ts';
import {
  HOUR_PX, DAY_HEIGHT, minToY, spanFromDrag, movedSpan, layoutDay, BLOCK_COLORS, DEFAULT_BLOCK_COLOR, textOn,
  rangeLabel, durationLabel, startOfDayMs, endOfDayMs, clockLabel, ymd, type MinuteSpan,
} from '../../schedule/layout.ts';
import { applyEdit, createBlock, deleteBlock, isDaily, isRepeating, toggleDaily } from '../../schedule/apply.ts';

// The day: an hour grid with the blocks on it, and every gesture of the schedule.
//   press a time (about half a second) and drag  -> a block grows; lift -> name it above the keyboard
//   double-tap a block                            -> repeats every day (again: back to one day)
//   hold a block for 1.5 s                        -> it shrinks 25% and follows your finger up and down
//   lift your finger after carrying it            -> edit card in the middle: text, colour, This day / Every day, Done

export const CREATE_HOLD_MS = 350;
export const LIFT_HOLD_MS = 1500;
const GUTTER = 58;
const EDGE = 64;          // finger this close to the top/bottom of the day scrolls it
const LIFT_SCALE = 0.75;

interface Props {
  date: string;
  blocks: UiBlock[];
  holidays: DateRange[];
  setBlocks: (next: (current: UiBlock[]) => UiBlock[]) => void;
  /** false = the peek on the home screen: shown, not touchable. */
  interactive: boolean;
  /** Height of the visible day area. */
  height: number;
  bottomInset?: number;
  onPullDown?: () => void;
}

interface Item { block: UiBlock; startMin: number; endMin: number }

const haptic = async () => {
  if (Platform.OS === 'web') return;
  try { const H = await import('expo-haptics'); await H.impactAsync(H.ImpactFeedbackStyle.Medium); } catch {}
};

export const DayView: React.FC<Props> = ({ date, blocks, holidays, setBlocks, interactive, height, bottomInset = 0, onPullDown }) => {
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const viewTop = useRef(0);
  const topMeasured = useRef(false);
  const wrapRef = useRef<View>(null);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  // what is on this date
  const items: Item[] = useMemo(() => {
    const from = startOfDayMs(date), to = endOfDayMs(date);
    const byId = new Map(blocks.map(b => [b.id, b]));
    return occurrencesOverlapping(blocks, from - 86_400_000, to, holidays).flatMap(o => {
      const block = byId.get(o.blockId);
      if (!block || o.endMs <= from || o.startMs >= to) return [];
      return [{ block, startMin: Math.max(0, Math.round((o.startMs - from) / 60000)), endMin: Math.min(1440, Math.round((o.endMs - from) / 60000)) }];
    });
  }, [blocks, holidays, date]);

  // ── drawing a new block ──
  const [draft, setDraft] = useState<(MinuteSpan & { phase: 'drawing' | 'naming'; title: string }) | null>(null);
  const drawStartY = useRef(0);

  // ── carrying a block ──
  const [lift, setLift] = useState<{ id: string; orig: MinuteSpan; span: MinuteSpan } | null>(null);
  const liftRef = useRef<{ id: string; orig: MinuteSpan; scroll0: number; ty: number } | null>(null);

  // ── the edit card ──
  const [edit, setEdit] = useState<{ id: string; span: MinuteSpan; title: string; color: string; scope: EditScope } | null>(null);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const isToday = date === ymd(new Date(now));
  const nowMin = new Date(now).getHours() * 60 + new Date(now).getMinutes();

  // where to start looking: an hour before now (today) or 7 AM
  const initialY = Math.max(0, minToY(isToday ? Math.max(0, nowMin - 90) : 7 * 60));
  const didInit = useRef<string>('');
  useEffect(() => {
    if (didInit.current === date) return;
    didInit.current = date;
    const t = setTimeout(() => scrollRef.current?.scrollTo({ y: initialY, animated: false }), 0);
    return () => clearTimeout(t);
  }, [date, initialY]);

  // Where the day sits on the screen. Measured again each time a drag starts (the sheet may have moved since it was laid out).
  const measureTop = () => { topMeasured.current = false; wrapRef.current?.measureInWindow?.((_x, y) => { viewTop.current = y; topMeasured.current = true; }); };
  const onLayout = (_e: LayoutChangeEvent) => { measureTop(); };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => { scrollY.current = e.nativeEvent.contentOffset.y; };
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => { if (interactive && e.nativeEvent.contentOffset.y < -48) onPullDown?.(); };

  const maxScroll = Math.max(0, DAY_HEIGHT + bottomInset - height);
  const edgeScroll = (fingerAbsY: number) => {
    if (!topMeasured.current) return;
    const inView = fingerAbsY - viewTop.current;
    if (inView < EDGE) scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current - 12), animated: false });
    else if (inView > height - EDGE) scrollRef.current?.scrollTo({ y: Math.min(maxScroll, scrollY.current + 12), animated: false });
  };

  // ── create: press about half a second, then drag ──
  const create = Gesture.Pan().runOnJS(true).enabled(interactive && !edit && !(draft && draft.phase === 'naming')).activateAfterLongPress(CREATE_HOLD_MS)
    .onStart(e => {
      drawStartY.current = e.y;
      measureTop();
      setScrollEnabled(false);
      void haptic();
      setDraft({ ...spanFromDrag(e.y, e.y), phase: 'drawing', title: '' });
    })
    .onUpdate(e => {
      edgeScroll(e.absoluteY);
      setDraft(d => (d ? { ...d, ...spanFromDrag(drawStartY.current, e.y) } : d));
    })
    .onEnd(() => { setScrollEnabled(true); setDraft(d => (d ? { ...d, phase: 'naming' } : d)); })
    .onFinalize((_e, ok) => { if (!ok) { setScrollEnabled(true); setDraft(d => (d && d.phase === 'drawing' ? null : d)); } });

  const commitDraft = useCallback((title: string) => {
    setDraft(d => {
      if (d) {
        const b = createBlock(date, d.startMin, d.endMin, title, DEFAULT_BLOCK_COLOR);
        setBlocks(cur => [...cur, b]);
      }
      return null;
    });
  }, [date, setBlocks]);

  // ── carry: hold 1.5 s on a block ──
  const liftUpdate = useCallback((ty: number) => {
    const l = liftRef.current;
    if (!l) return;
    l.ty = ty;
    const delta = ty + (scrollY.current - l.scroll0);
    setLift(cur => (cur ? { ...cur, span: movedSpan(l.orig, delta) } : cur));
  }, []);

  const startLift = (item: Item) => {
    const orig = { startMin: item.startMin, endMin: item.endMin };
    liftRef.current = { id: item.block.id, orig, scroll0: scrollY.current, ty: 0 };
    measureTop();
    setScrollEnabled(false);
    void haptic();
    setLift({ id: item.block.id, orig, span: orig });
  };
  const endLift = () => {
    setScrollEnabled(true);
    const l = liftRef.current;
    liftRef.current = null;
    setLift(null);
    if (!l) return;
    const block = blocks.find(b => b.id === l.id);
    if (!block) return;
    const span = movedSpan(l.orig, l.ty + (scrollY.current - l.scroll0));
    setEdit({ id: l.id, span, title: block.title, color: block.color, scope: 'all' });
  };

  const doubleTap = (id: string) => setBlocks(cur => toggleDaily(cur, id, date));

  // ── edit card ──
  const finishEdit = () => {
    const e = edit;
    setEdit(null);
    if (!e) return;
    setBlocks(cur => applyEdit(cur, e.id, date, { startMin: e.span.startMin, endMin: e.span.endMin, title: e.title, color: e.color, scope: e.scope }));
  };
  const removeEdit = () => {
    const e = edit;
    setEdit(null);
    if (e) setBlocks(cur => deleteBlock(cur, e.id, date, e.scope));
  };

  const placed = layoutDay(items.map(i => ({ id: i.block.id + ':' + i.startMin, startMin: i.startMin, endMin: i.endMin })));
  const placedBy = new Map(placed.map(p => [p.id, p]));

  const renderBlock = (item: Item) => {
    const p = placedBy.get(item.block.id + ':' + item.startMin);
    const isLift = lift?.id === item.block.id;
    const hidden = edit?.id === item.block.id;
    const span = isLift && lift ? lift.span : item;
    const top = minToY(span.startMin) + 1;
    const h = Math.max(24, minToY(span.endMin - span.startMin) - 2);
    const cols = p?.cols ?? 1, col = p?.col ?? 0;
    const fg = textOn(item.block.color);
    const colW = 100 / cols;
    const gesture = Gesture.Race(
      Gesture.Pan().runOnJS(true).enabled(interactive).activateAfterLongPress(LIFT_HOLD_MS)
        .onStart(() => startLift(item))
        .onUpdate(e => { liftUpdate(e.translationY); edgeScroll(e.absoluteY); })
        .onEnd(() => endLift())
        .onFinalize((_e, ok) => { if (!ok && liftRef.current) { setScrollEnabled(true); liftRef.current = null; setLift(null); } }),
      Gesture.Tap().runOnJS(true).enabled(interactive).numberOfTaps(2).onEnd((_e, ok) => { if (ok) doubleTap(item.block.id); }),
    );
    return (
      <React.Fragment key={item.block.id + ':' + item.startMin}>
        {isLift && (
          <View pointerEvents="none" style={[styles.ghost, { top: minToY(item.startMin) + 1, height: Math.max(24, minToY(item.endMin - item.startMin) - 2), left: `${col * colW}%`, width: `${colW}%` }]} />
        )}
        <GestureDetector gesture={gesture}>
          <View
            accessibilityLabel={`${item.block.title}, ${rangeLabel(span.startMin, span.endMin)}`}
            testID={`block-${item.block.id}`}
            style={[
              styles.block,
              { top, height: h, left: `${col * colW}%`, width: `${colW}%`, backgroundColor: item.block.color, opacity: hidden ? 0 : 1 },
              item.block.color === '#000000' && styles.blockEdge,
              isLift && styles.blockLift,
            ]}
          >
            <View style={[{ flex: 1, padding: 8, paddingHorizontal: 10 }, isLift && { transform: [{ scale: LIFT_SCALE }] }]}>
              <Text numberOfLines={1} style={[styles.blockTitle, { color: fg }]}>{item.block.title}</Text>
              {h >= 44 && <Text numberOfLines={1} style={[styles.blockTime, { color: fg }]}>{rangeLabel(span.startMin, span.endMin)}</Text>}
              {isRepeating(item.block) && <Text style={[styles.rep, { color: fg }]}>{isDaily(item.block) ? '↻ Every day' : '↻'}</Text>}
            </View>
          </View>
        </GestureDetector>
      </React.Fragment>
    );
  };

  const hours = Array.from({ length: 24 }, (_, h) => h);
  const naming = draft?.phase === 'naming' ? draft : null;

  return (
    <View ref={wrapRef} onLayout={onLayout} style={{ height }} testID="day-view">
      <ScrollView
        ref={scrollRef}
        scrollEnabled={interactive && scrollEnabled && !edit && !naming}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onScrollEndDrag={onScrollEnd}
        bounces
        pointerEvents={interactive ? 'auto' : 'none'}
        contentContainerStyle={{ height: DAY_HEIGHT + bottomInset }}
      >
        <View style={{ height: DAY_HEIGHT }}>
          {hours.map(h => (
            <View key={h} pointerEvents="none" style={[styles.hour, { top: h * HOUR_PX }]}>
              <Text style={styles.hourLabel}>{h === 0 ? '12 AM' : clockLabel(h * 60).replace(':00', '')}</Text>
              <View style={styles.hourLine} />
            </View>
          ))}

          <GestureDetector gesture={create}>
            <View style={[styles.canvas, { height: DAY_HEIGHT }]} testID="day-canvas" />
          </GestureDetector>

          <View pointerEvents="box-none" style={[styles.blocksArea, { height: DAY_HEIGHT }]}>
            {isToday && <View pointerEvents="none" style={[styles.now, { top: minToY(nowMin) }]}><View style={styles.nowDot} /></View>}
            {items.map(renderBlock)}
            {draft && (
              <View
                pointerEvents="none"
                testID="draft-block"
                style={[styles.block, styles.draft, { top: minToY(draft.startMin) + 1, height: Math.max(24, minToY(draft.endMin - draft.startMin) - 2), left: 0, right: 0, width: undefined }]}
              >
                <View style={{ padding: 8, paddingHorizontal: 10 }}>
                  <Text numberOfLines={1} style={[styles.blockTitle, { color: '#FFFFFF' }]}>{draft.title || 'New block'}</Text>
                  <Text numberOfLines={1} style={[styles.blockTime, { color: '#FFFFFF' }]}>{rangeLabel(draft.startMin, draft.endMin)} · {durationLabel(draft.endMin - draft.startMin)}</Text>
                </View>
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      {/* naming box: sits above the keyboard */}
      {naming && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Pressable style={StyleSheet.absoluteFill} onPress={() => commitDraft(naming.title)} testID="naming-dim" />
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.kav} pointerEvents="box-none">
            <View style={[styles.bar, { marginBottom: bottomInset > 0 ? bottomInset - 24 : 0 }]}>
              <View style={[styles.barDot, { backgroundColor: DEFAULT_BLOCK_COLOR }]} />
              <TextInput
                autoFocus
                value={naming.title}
                onChangeText={t => setDraft(d => (d ? { ...d, title: t.slice(0, 60) } : d))}
                onSubmitEditing={() => commitDraft(naming.title)}
                placeholder="Name this block"
                placeholderTextColor={Colors.textMuted}
                returnKeyType="done"
                style={[styles.barInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                testID="naming-input"
              />
              <Text numberOfLines={1} style={styles.barChip}>{clockLabel(naming.startMin).replace(' ', '')}–{clockLabel(naming.endMin % 1440).replace(' ', '')}</Text>
              <Pressable onPress={() => commitDraft(naming.title)} style={styles.barDone} testID="naming-done" accessibilityRole="button" accessibilityLabel="Add block"><Text style={styles.barDoneText}>Add</Text></Pressable>
            </View>
          </KeyboardAvoidingView>
        </View>
      )}

      {/* edit card: the carried block, small, in the middle */}
      {edit && (() => {
        const b = blocks.find(x => x.id === edit.id);
        if (!b) return null;
        const fg = textOn(edit.color);
        return (
          <View style={StyleSheet.absoluteFill} testID="edit-card">
            <Pressable style={styles.dim} onPress={finishEdit} testID="edit-dim" />
            <View style={styles.editWrap} pointerEvents="box-none">
              <View style={[styles.editBlock, { backgroundColor: edit.color }, edit.color === '#000000' && styles.blockEdge]}>
                <TextInput
                  value={edit.title}
                  onChangeText={t => setEdit(e => (e ? { ...e, title: t.slice(0, 60) } : e))}
                  style={[styles.editTitle, { color: fg }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  placeholder="Name"
                  placeholderTextColor={fg === '#FFFFFF' ? '#A5A5A5' : '#5A5A5A'}
                  testID="edit-title"
                />
                <Text style={[styles.blockTime, { color: fg }]}>{rangeLabel(edit.span.startMin, edit.span.endMin)}{isRepeating(b) ? (isDaily(b) ? ' · ↻ Every day' : ' · ↻') : ''}</Text>
              </View>
              <Text style={styles.editLabel}>COLOUR</Text>
              <View style={styles.swatches}>
                {BLOCK_COLORS.map(c => (
                  <Pressable
                    key={c.id}
                    onPress={() => setEdit(e => (e ? { ...e, color: c.bg } : e))}
                    accessibilityRole="button"
                    accessibilityLabel={`Colour ${c.label}`}
                    testID={`swatch-${c.id}`}
                    style={[styles.swatch, { backgroundColor: c.bg }, edit.color === c.bg && styles.swatchOn]}
                  />
                ))}
              </View>
              {isRepeating(b) && (
                <View style={styles.scopeRow}>
                  {(['this', 'all'] as EditScope[]).map(s => (
                    <Pressable key={s} onPress={() => setEdit(e => (e ? { ...e, scope: s } : e))} style={[styles.scopeBtn, edit.scope === s && styles.scopeOn]} testID={`scope-${s}`} accessibilityRole="button">
                      <Text style={[styles.scopeText, edit.scope === s && { color: '#000' }]}>{s === 'this' ? 'This day only' : 'Every day'}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              <Pressable onPress={finishEdit} style={styles.done} testID="edit-done" accessibilityRole="button"><Text style={styles.doneText}>Done</Text></Pressable>
              <Pressable onPress={removeEdit} hitSlop={10} testID="edit-delete" accessibilityRole="button"><Text style={styles.deleteText}>Delete</Text></Pressable>
            </View>
          </View>
        );
      })()}
    </View>
  );
};

const styles = StyleSheet.create({
  hour: { position: 'absolute', left: 0, right: 0, height: HOUR_PX },
  hourLabel: { position: 'absolute', left: 14, top: -7, width: GUTTER - 14, fontSize: 11, fontFamily: Fonts.regular, color: Colors.textMuted },
  hourLine: { position: 'absolute', left: GUTTER, right: 16, top: 0, height: 1, backgroundColor: '#1c1c20' },
  canvas: { position: 'absolute', left: GUTTER, right: 16, top: 0 },
  blocksArea: { position: 'absolute', left: GUTTER, right: 16, top: 0 },
  block: { position: 'absolute', borderRadius: 14, overflow: 'hidden', paddingHorizontal: 0 },
  blockEdge: { borderWidth: 1, borderColor: '#434343' },
  blockLift: { zIndex: 20, borderWidth: 2, borderColor: Colors.pop, shadowColor: '#000', shadowOpacity: 0.7, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 10 },
  ghost: { position: 'absolute', borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: '#555' },
  draft: { backgroundColor: '#292929', borderWidth: 2, borderColor: Colors.pop, zIndex: 15 },
  blockTitle: { fontSize: 14, fontFamily: Fonts.semibold },
  blockTime: { fontSize: 11, fontFamily: Fonts.regular, opacity: 0.75, marginTop: 2 },
  rep: { position: 'absolute', right: 10, top: 8, fontSize: 11, fontFamily: Fonts.semibold, opacity: 0.9 },
  now: { position: 'absolute', left: 0, right: 0, height: 2, backgroundColor: Colors.pop },
  nowDot: { position: 'absolute', left: -5, top: -4, width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.pop },
  kav: { flex: 1, justifyContent: 'flex-end' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: Colors.surface, borderTopWidth: 1, borderTopColor: Colors.border, paddingVertical: 12, paddingHorizontal: 16 },
  barDot: { width: 14, height: 14, borderRadius: 4, borderWidth: 2, borderColor: Colors.pop },
  barInput: { flex: 1, color: Colors.textPrimary, fontSize: 16, fontFamily: Fonts.semibold, paddingVertical: 4 },
  barChip: { flexShrink: 0, fontSize: 12, fontFamily: Fonts.semibold, color: '#ddd', backgroundColor: Colors.surfaceElevated, borderRadius: 12, paddingVertical: 4, paddingHorizontal: 10, overflow: 'hidden' },
  barDone: { backgroundColor: '#f5f5f5', borderRadius: 12, paddingVertical: 8, paddingHorizontal: 14 },
  barDoneText: { color: '#000', fontFamily: Fonts.bold, fontSize: 14 },
  dim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.78)' },
  editWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: Spacing.lg },
  editBlock: { width: 260, minHeight: 92, borderRadius: 14, padding: 14, gap: 4, shadowColor: '#000', shadowOpacity: 0.7, shadowRadius: 20, shadowOffset: { width: 0, height: 12 }, elevation: 12 },
  editTitle: { fontSize: 17, fontFamily: Fonts.semibold, padding: 0 },
  editLabel: { fontSize: 12, letterSpacing: 1, fontFamily: Fonts.semibold, color: '#bbb' },
  swatches: { flexDirection: 'row', gap: 12 },
  swatch: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: '#555' },
  swatchOn: { borderWidth: 3, borderColor: Colors.pop },
  scopeRow: { flexDirection: 'row', gap: 8 },
  scopeBtn: { borderWidth: 1, borderColor: Colors.border, borderRadius: 12, paddingVertical: 7, paddingHorizontal: 12 },
  scopeOn: { backgroundColor: '#f5f5f5', borderColor: '#f5f5f5' },
  scopeText: { fontSize: 13, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  done: { backgroundColor: '#f5f5f5', borderRadius: 14, paddingVertical: 11, paddingHorizontal: 34, shadowColor: Colors.pop, shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 4, height: 4 } },
  doneText: { color: '#000', fontFamily: Fonts.bold, fontSize: 15 },
  deleteText: { color: Colors.danger, fontFamily: Fonts.semibold, fontSize: 13 },
});
