import React, { useRef, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import Svg, { Path, Circle, G } from 'react-native-svg';
import { scallopPath } from '../utils/scallopPath';
import { Colors, Fonts } from '../constants/theme';
import { useHaptics } from '../hooks/useHaptics';

interface Props {
  size?: number;
  minValue: number;
  maxValue: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  unitLabel?: string;
  /** Scales the hint arrow (its distance from the dial, thickness and head). 1 is the default look. */
  arrowScale?: number;
}

// Physical rotation needed per detent, and how much a raw finger-angle delta
// counts toward that — same tuning approach as KnurledDial (slower/heavier
// than a 1:1 mapping so small flicks don't jump several steps at once).
const DEGREES_PER_STEP = 9;
const ROTATION_SENSITIVITY = 0.45;

// A static curved hint arrow floating clear above the dial (not hugging its
// rim), showing which way to drag to increase the value — the spinning blob
// alone gives no visual cue for that, and testing found people don't
// intuit it's a rotary control at all. Deliberately plain: an arc plus a
// two-line caret at its end, both drawn with the same stroke — not a filled
// shape or anything fancier.
const HINT_START_DEG = -48;
const HINT_END_DEG = 48;
const HINT_OPACITY = 1;

function pointOnCircle(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
}

// The Focus timer's squiggly-circle shape, repurposed as a rotary drag
// control — the whole shape spins under your finger 1:1 with the real
// angle dragged (an orange dot marks the current position on the rim so
// the spin is easy to track), while an internal, more heavily-damped
// accumulator decides when that motion has covered enough ground to
// actually bump the value by one step and fire a haptic tick.
export const BlobDial: React.FC<Props> = ({
  size = 240, minValue, maxValue, step, value, onChange, formatValue, unitLabel, arrowScale = 1,
}) => {
  const blobPath = useRef(scallopPath(size / 2, size / 2, size * 0.36, 15, size * 0.02).d).current;
  // Matches the scallop's peak radius (rBase + amp) at its topmost point,
  // so the dot sits right on the rim rather than floating inside/outside it.
  const dotRadius = size * 0.36 + size * 0.02;
  const valueRef = useRef(value);
  valueRef.current = value;
  const { dialTick } = useHaptics();

  const lastAngle = useSharedValue<number | null>(null);
  const accum = useSharedValue(0);
  const rotation = useSharedValue(0);
  // Mirrors `value` on the UI thread so the worklet below can tell it's
  // already at the cap — without this, dragging past min/max kept spinning
  // the dot with your finger even though the number had stopped changing,
  // leaving the dot's position meaning nothing once you reversed direction.
  const currentValueSV = useSharedValue(value);
  useEffect(() => { currentValueSV.value = value; }, [value, currentValueSV]);

  const angleOfTouch = (x: number, y: number): number => {
    'worklet';
    const dx = x - size / 2;
    const dy = y - size / 2;
    return (Math.atan2(dx, -dy) * 180) / Math.PI;
  };

  const bumpValue = (direction: 1 | -1) => {
    const next = Math.min(maxValue, Math.max(minValue, valueRef.current + direction * step));
    if (next !== valueRef.current) {
      valueRef.current = next;
      onChange(next);
    }
    void dialTick();
  };

  const pan = Gesture.Pan()
    .onStart(e => {
      'worklet';
      lastAngle.value = angleOfTouch(e.x, e.y);
      accum.value = 0;
    })
    .onUpdate(e => {
      'worklet';
      const angle = angleOfTouch(e.x, e.y);
      if (lastAngle.value !== null) {
        let delta = angle - lastAngle.value;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        const atMax = currentValueSV.value >= maxValue;
        const atMin = currentValueSV.value <= minValue;
        // Discard overshoot past either end identically for both the
        // visual spin and the step accumulator. Previously only `rotation`
        // froze here while `accum` kept absorbing the extra drag (fully
        // consumed by repeated no-op bumpValue calls at the cap) -- that
        // desynced the two, so the next time you dragged back to the same
        // value, the leftover in `accum` no longer lined up with the
        // rotation angle it lined up with the first time, and the dot
        // landed somewhere else. Freezing both together keeps the
        // value<->angle mapping exact no matter how far a drag overshoots
        // the ends.
        if (!((atMax && delta > 0) || (atMin && delta < 0))) {
          rotation.value += delta;
          accum.value += delta * ROTATION_SENSITIVITY;
          while (accum.value >= DEGREES_PER_STEP) {
            accum.value -= DEGREES_PER_STEP;
            runOnJS(bumpValue)(1);
          }
          while (accum.value <= -DEGREES_PER_STEP) {
            accum.value += DEGREES_PER_STEP;
            runOnJS(bumpValue)(-1);
          }
        }
      }
      lastAngle.value = angle;
    })
    .onEnd(() => {
      'worklet';
      lastAngle.value = null;
    });

  const rotatingStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  // Fixed (non-rotating) hint arc, floating above the dial with a clear gap
  // (not tucked against its rim) so it reads as its own arrow pointing at
  // the dial rather than another ring on it.
  const center = size / 2;
  const hintRadius = dotRadius + size * 0.16 * arrowScale;
  const hintStrokeWidth = Math.max(3.5, size * 0.028 * arrowScale * (arrowScale < 1 ? 0.85 : 1));
  const arrowSize = size * 0.075 * arrowScale;
  // The arc sits at hintRadius from center, deliberately outside the dial's
  // own rim (dotRadius) — but hintRadius is already bigger than size/2, and
  // the arrowhead's diagonal tips (up to arrowSize*sqrt(2) further out
  // still) reach further yet. Both were being clipped by the size x size
  // box below, which only has size/2 of room from center. This overlay
  // gets its own bigger, still-centered box sized to actually contain them.
  const hintBoxSize = (hintRadius + arrowSize * 2) * 2;
  const hintCenter = hintBoxSize / 2;
  const hintBoxOffset = (size - hintBoxSize) / 2;
  const hintStart = pointOnCircle(hintCenter, hintCenter, hintRadius, HINT_START_DEG);
  const hintEnd = pointOnCircle(hintCenter, hintCenter, hintRadius, HINT_END_DEG);
  const hintArcPath = `M ${hintStart.x} ${hintStart.y} A ${hintRadius} ${hintRadius} 0 0 1 ${hintEnd.x} ${hintEnd.y}`;
  // Tangent direction of the arc at its end point (the derivative of
  // pointOnCircle's parametric circle is (cos, sin) of the same angle) —
  // rotating a caret whose tip points along local +x by this angle makes
  // it continue the arc's own curve instead of pointing some other way.
  const arrowTangentDeg = HINT_END_DEG;
  // Just a caret: two straight strokes meeting at the tip, same stroke as
  // the arc itself — not a filled triangle.
  const arrowPath = `M ${-arrowSize} ${-arrowSize} L 0 0 L ${-arrowSize} ${arrowSize}`;

  return (
    <GestureDetector gesture={pan}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[StyleSheet.absoluteFillObject, rotatingStyle]}>
          <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Path d={blobPath} fill={DIAL_FILL} stroke={DIAL_STROKE} strokeWidth={2} />
            <Circle cx={size / 2} cy={size / 2 - dotRadius} r={size * 0.035} fill={Colors.pop} />
          </Svg>
        </Animated.View>
        <Svg
          width={hintBoxSize}
          height={hintBoxSize}
          viewBox={`0 0 ${hintBoxSize} ${hintBoxSize}`}
          style={{ position: 'absolute', left: hintBoxOffset, top: hintBoxOffset }}
          pointerEvents="none"
        >
          <G opacity={HINT_OPACITY}>
            <Path d={hintArcPath} stroke={Colors.pop} strokeWidth={hintStrokeWidth} fill="none" strokeLinecap="round" />
            <Path
              d={arrowPath}
              stroke={Colors.pop}
              strokeWidth={hintStrokeWidth}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              transform={`translate(${hintEnd.x}, ${hintEnd.y}) rotate(${arrowTangentDeg})`}
            />
          </G>
        </Svg>
        <Text style={[styles.value, { fontSize: size * 0.16 }]}>{formatValue ? formatValue(value) : String(value)}</Text>
        {!!unitLabel && <Text style={styles.label}>{unitLabel}</Text>}
      </View>
    </GestureDetector>
  );
};

// The dial stays the same dark grey in light mode too (owner's call, 2 Dec): fixed colours, not the theme's.
const DIAL_FILL = '#292929';
const DIAL_STROKE = '#575757';
const DIAL_TEXT = '#F5F5F5';
const DIAL_LABEL = '#A5A5A5';

const styles = StyleSheet.create({
  value: { fontFamily: Fonts.pixel, color: DIAL_TEXT, letterSpacing: 0 },
  label: { fontSize: 12, color: DIAL_LABEL, fontFamily: Fonts.regular, marginTop: -4, textTransform: 'uppercase', letterSpacing: 1 },
});
