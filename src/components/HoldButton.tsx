import React, { useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text } from 'react-native';
import { Fonts } from '../constants/theme';

// A button you have to HOLD to confirm (the last step of leaving a session, like the focus timer's "Hold to end session"):
// a fill grows across it while you hold; let go early and it drains back; hold it all the way and onDone runs once.

interface Props {
  label: string;
  doneLabel: string;
  onDone: () => void;
  /** How long to hold, in milliseconds. */
  ms?: number;
  /** Colours of the button and of the fill. */
  base?: string;
  fill?: string;
  text?: string;
  testID?: string;
}

export const HoldButton: React.FC<Props> = ({ label, doneLabel, onDone, ms = 3000, base = '#2b1417', fill = '#c2362b', text = '#FFFFFF', testID }) => {
  const anim = useRef(new Animated.Value(0)).current;
  const doneRef = useRef(false);
  const [shown, setShown] = useState(label);

  const start = () => {
    if (doneRef.current) return;
    setShown(label);
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: ms, useNativeDriver: false }).start(({ finished }) => {
      if (finished && !doneRef.current) {
        doneRef.current = true;
        setShown(doneLabel);
        onDone();
      }
    });
  };
  const cancel = () => {
    if (doneRef.current) return;
    anim.stopAnimation();
    Animated.timing(anim, { toValue: 0, duration: 150, useNativeDriver: false }).start();
  };

  return (
    <Pressable onPressIn={start} onPressOut={cancel} testID={testID} accessibilityRole="button" accessibilityLabel={label} style={[styles.btn, { backgroundColor: base }]}>
      <Animated.View pointerEvents="none" style={[styles.fill, { backgroundColor: fill, width: anim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
      <Text style={[styles.label, { color: text }]}>{shown}</Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  btn: { height: 54, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  label: { fontFamily: Fonts.bold, fontSize: 16, letterSpacing: 0.4 },
});
