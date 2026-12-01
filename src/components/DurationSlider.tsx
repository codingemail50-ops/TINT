import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, PanResponder, LayoutChangeEvent } from 'react-native';
import { Colors, Spacing, BorderRadius, Typography, Fonts, T } from '../constants/theme';

// Task length picker (New Task and Edit Task). Drag the thumb, or tap the bar to
// jump there: the value follows the finger one minute at a time. The -1m / +1m
// buttons fine-tune it and the quick picks set the usual lengths in one tap.
export const DURATION_MIN = 5;
export const DURATION_MAX = 180;
const PRESETS = [30, 60, 90, 120];
const THUMB = 20;

function labelFor(mins: number): string {
  return mins >= 60 ? `${Math.floor(mins / 60)}h${mins % 60 > 0 ? ` ${mins % 60}m` : ''}` : `${mins}m`;
}

export const DurationSlider: React.FC<{ value: number; onChange: (v: number) => void }> = ({ value, onChange }) => {
  const [trackWidth, setTrackWidth] = useState(0);
  const widthRef = useRef(0);
  const startXRef = useRef(0);
  // The latest value and callback, read by the gesture handlers below (they are
  // created once, so they cannot close over props).
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const usable = Math.max(0, trackWidth - THUMB);
  const pct = (Math.max(DURATION_MIN, Math.min(DURATION_MAX, value)) - DURATION_MIN) / (DURATION_MAX - DURATION_MIN);

  // The thumb's centre travels from THUMB/2 to width - THUMB/2, so the value is
  // worked out over that same stretch and the thumb sits under the finger.
  const applyX = (x: number) => {
    const span = widthRef.current - THUMB;
    if (span <= 0) return;
    const ratio = Math.max(0, Math.min(1, (x - THUMB / 2) / span));
    const next = Math.round(DURATION_MIN + ratio * (DURATION_MAX - DURATION_MIN));
    if (next !== valueRef.current) {
      valueRef.current = next;
      onChangeRef.current(next);
    }
  };

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    // A scroll view around the sheet must not take the drag away mid-way.
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      startXRef.current = e.nativeEvent.locationX;
      applyX(startXRef.current);
    },
    onPanResponderMove: (_e, g) => applyX(startXRef.current + g.dx),
  })).current;

  const step = (delta: number) =>
    onChange(Math.max(DURATION_MIN, Math.min(DURATION_MAX, value + delta)));

  const onLayout = (e: LayoutChangeEvent) => {
    widthRef.current = e.nativeEvent.layout.width;
    setTrackWidth(e.nativeEvent.layout.width);
  };

  return (
    <View style={sliderSt.wrapper}>
      <View style={sliderSt.header}>
        <Text style={sliderSt.label}>Duration</Text>
        <Text style={sliderSt.valueText}>{labelFor(value)}</Text>
      </View>

      {/* The whole strip takes the touch (the bar and thumb let it through), so
          the position is always measured along the bar itself. */}
      <View
        {...pan.panHandlers}
        onLayout={onLayout}
        style={sliderSt.trackHitArea}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Duration"
        accessibilityValue={{ min: DURATION_MIN, max: DURATION_MAX, now: value, text: labelFor(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={e => step(e.nativeEvent.actionName === 'increment' ? 5 : -5)}
      >
        <View style={sliderSt.track} pointerEvents="none">
          <View style={[sliderSt.fill, { width: trackWidth > 0 ? pct * usable + THUMB / 2 : 0 }]} />
        </View>
        {trackWidth > 0 && (
          <View pointerEvents="none" style={[sliderSt.thumb, { left: pct * usable }]} />
        )}
      </View>

      <View style={sliderSt.controls}>
        <TouchableOpacity style={sliderSt.stepBtn} onPress={() => step(-1)}>
          <Text style={sliderSt.stepBtnText}>− 1m</Text>
        </TouchableOpacity>
        <View style={sliderSt.presets}>
          {PRESETS.map(v => (
            <TouchableOpacity
              key={v}
              style={[sliderSt.preset, value === v && sliderSt.presetActive]}
              onPress={() => onChange(v)}
            >
              <Text style={[sliderSt.presetText, value === v && sliderSt.presetTextActive]}>
                {v >= 60 ? `${v / 60}h` : `${v}m`}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <TouchableOpacity style={sliderSt.stepBtn} onPress={() => step(1)}>
          <Text style={sliderSt.stepBtnText}>+ 1m</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const sliderSt = StyleSheet.create({
  wrapper: { marginBottom: Spacing.md },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  label: { ...Typography.labelSmall, color: Colors.textSecondary },
  valueText: { ...Typography.labelLarge, color: Colors.primary, fontFamily: Fonts.bold },
  trackHitArea: {
    height: 36,
    justifyContent: 'center',
    marginBottom: 6,
  },
  track: {
    height: 5,
    backgroundColor: Colors.border,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    backgroundColor: Colors.primary,
    borderRadius: 3,
  },
  thumb: {
    position: 'absolute',
    top: '50%',
    marginTop: -THUMB / 2,
    width: THUMB, height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: Colors.primary,
    borderWidth: 3, borderColor: T('#fff'),
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6, shadowRadius: 6,
    elevation: 4,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  stepBtn: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 6,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  stepBtnText: { ...Typography.labelSmall, color: Colors.textSecondary },
  presets: { flex: 1, flexDirection: 'row', justifyContent: 'center', gap: Spacing.xs },
  preset: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 6,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  presetActive: { backgroundColor: Colors.primaryGlow, borderColor: Colors.primary },
  presetText: { ...Typography.labelSmall, color: Colors.textSecondary },
  presetTextActive: { color: Colors.primary },
});
