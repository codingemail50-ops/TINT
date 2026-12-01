// Switching between the dark and the light theme. The colours of every screen are fixed when the app starts (see
// src/constants/themeMode.ts), so a switch saves the choice and restarts the app: about a second.

import * as Updates from 'expo-updates';
import { THEME_MODE, saveThemeMode, type ThemeMode } from '../constants/themeMode';
import { tintAlert } from './dialog';

export const currentTheme = (): ThemeMode => THEME_MODE;

async function applyTheme(mode: ThemeMode): Promise<void> {
  saveThemeMode(mode);
  try {
    await Updates.reloadAsync();
  } catch {
    // Not possible here (a development build, Expo Go, the browser): the choice is saved and shows the next time TINT starts.
    tintAlert('One more step', `Close TINT and open it again to see ${mode} mode.`);
  }
}

/** Asks, then switches to the other theme. */
export function askSwitchTheme(): void {
  const next: ThemeMode = THEME_MODE === 'dark' ? 'light' : 'dark';
  tintAlert(
    next === 'light' ? 'Going light?' : 'Back to the dark side?',
    'TINT restarts for a second to change its colours. Your things stay exactly as they are.',
    [
      { text: 'Not now', style: 'cancel' },
      { text: next === 'light' ? 'Go light' : 'Go dark', onPress: () => { void applyTheme(next); } },
    ],
  );
}
