// Light or dark, as the person last chose it. Read ONCE, when the app starts (the colours of every screen are fixed when it is
// built), so switching restarts the app: see src/utils/appearance.ts.
//   phone  : saved by the blocking module (read at once)
//   browser: localStorage
//   anywhere else (Expo Go, an older build): dark

import * as TintAppBlocker from 'tint-app-blocker';

export type ThemeMode = 'dark' | 'light';
const KEY = 'tint_theme';

function readMode(): ThemeMode {
  try { if (TintAppBlocker.getThemeMode() === 'light') return 'light'; } catch {}
  try {
    const ls = (globalThis as { localStorage?: { getItem(k: string): string | null } }).localStorage;
    if (ls && ls.getItem(KEY) === 'light') return 'light';
  } catch {}
  return 'dark';
}

export const THEME_MODE: ThemeMode = readMode();
export const IS_LIGHT = THEME_MODE === 'light';

/** Remembers the choice for the next start. */
export function saveThemeMode(mode: ThemeMode): void {
  try { TintAppBlocker.setThemeMode(mode); } catch {}
  try {
    const ls = (globalThis as { localStorage?: { setItem(k: string, v: string): void } }).localStorage;
    ls?.setItem(KEY, mode);
  } catch {}
}
