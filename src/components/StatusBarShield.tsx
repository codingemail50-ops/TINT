import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/theme';

/** A strip the height of the phone's status bar, in the screen's own colour, so a scrolling page slides UNDER the clock and
 *  battery instead of showing through them. Put it as the last child of a screen. */
export const StatusBarShield: React.FC = () => {
  const { top } = useSafeAreaInsets();
  if (top <= 0) return null;
  return <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top, backgroundColor: Colors.background, zIndex: 20 }} />;
};
