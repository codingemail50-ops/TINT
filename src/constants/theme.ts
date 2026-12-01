import { IS_LIGHT } from './themeMode';
import { invertNeutral } from './colorMath';

// Minimal OLED-dark, fully monochrome theme: black→white/grey tonal scale
// for everything, including what used to be the blue accent — "primary"
// and "accent" below are grey/white now, not blue. A separate green scale
// stays reserved ONLY for "done"/completed states, and danger stays red,
// since those are functional status signals, not decorative theme color.
// One typeface throughout (Inter — the closest license-safe equivalent to
// SF Pro; Apple's actual SF Pro font may only ship in software for Apple
// platforms, and this app targets Google Play) at a few consistent
// weights, and a tight 12-18px corner-radius scale used everywhere
// instead of one-off values per screen.
// Reserved for completed/done states only — never used for structure or accents.
const green = {
  light: '#4BBC87',
  deep: '#156747',
  glow: 'rgba(75, 188, 135, 0.14)',
};

// Black/grey/white tonal scale — the only palette in the app now. Blue
// used to be layered on top as an accent; it isn't anymore.
const gray = {
  50: '#FAFAFA',
  100: '#F5F5F5',
  200: '#E6E6E6',
  300: '#D6D6D6',
  400: '#A5A5A5',
  500: '#767676',
  600: '#575757',
  700: '#434343',
  800: '#292929',
  900: '#1A1A1A',
  950: '#000000',
};

// The one deliberate pop of color against the black/white base — used
// sparingly (CTAs, active states, brand accents), not as the base palette.
const orange = {
  light: '#FFA352',
  DEFAULT: '#FF6A00',
  deep: '#C84E00',
  glow: 'rgba(255, 106, 0, 0.16)',
};

// Light mode: whatever is black becomes white and the other way round (see colorMath.ts). The orange, green and red stay.
// The grey scale is turned over (gray[100] is the near-white of the dark theme and the near-black of the light one).
const grayLight = {
  50: gray[950], 100: gray[900], 200: gray[800], 300: gray[700], 400: gray[600], 500: gray[500],
  600: gray[400], 700: gray[300], 800: gray[200], 900: gray[100], 950: gray[50],
};
const G = IS_LIGHT ? grayLight : gray;
const BG = IS_LIGHT ? '#F6F6F8' : '#060608';

export const Colors = {
  background: BG,
  surface: IS_LIGHT ? '#FFFFFF' : gray[900],
  surfaceElevated: IS_LIGHT ? '#EDEDF0' : gray[800],
  border: IS_LIGHT ? '#D3D3D8' : gray[700],

  primary: G[100],
  primaryLight: G[300],
  primaryGlow: G[700],

  accent: G[100],
  accentLight: G[300],
  accentGlow: G[700],

  pop: orange.DEFAULT,
  popLight: orange.light,
  popDeep: orange.deep,
  popGlow: orange.glow,

  success: IS_LIGHT ? '#2E9E6B' : green.light,
  successGlow: green.glow,
  danger: IS_LIGHT ? '#D6453B' : '#F87171',
  dangerGlow: IS_LIGHT ? '#FBE3E1' : '#3D1A18',

  textPrimary: IS_LIGHT ? '#0B0B0D' : '#FFFFFF',
  textSecondary: IS_LIGHT ? '#5A5A63' : gray[400],
  textMuted: IS_LIGHT ? '#8A8A93' : gray[600],
  ink: gray[900],

  water: G[400],
  waterSurface: IS_LIGHT ? 'rgba(90, 90, 99, 0.45)' : 'rgba(165, 165, 165, 0.55)',

  gradientPurple: [G[800], BG] as string[],
  gradientFire: [G[300], G[600]] as string[],
  gradientDark: [G[800], BG] as string[],
  gradientSuccess: [green.light, green.deep] as string[],
  gradientBlue: [G[300], G[600]] as string[],
  gradientScreenTime: IS_LIGHT ? ['#000000', '#646464'] : ['#FFFFFF', '#9B9B9B'] as string[],

  streakColors: {
    cold: G[600],
    warm: G[400],
    hot: G[300],
    blazing: G[100],
  },

  green,
  gray: G,
  orange,
};

/** For a colour written straight into a style (a hex like '#0b0b0d' or an rgba): itself in dark mode, its light-mode partner in
 *  light mode (greys turned over, orange, green and red kept). Use it for every grey that is not one of Colors.* . */
export function T(color: string): string {
  'worklet';
  return IS_LIGHT ? invertNeutral(color) : color;
}

/** For <StatusBar style=...>: light icons on the dark theme, dark icons on the light one. */
export const STATUS_BAR_STYLE: 'light' | 'dark' = IS_LIGHT ? 'dark' : 'light';

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
};

// 12-18px is the working range for every card/sheet/button in the app —
// sm/full sit outside it deliberately for small chips and fully-round pills.
export const BorderRadius = {
  sm: 12,
  md: 14,
  lg: 16,
  xl: 18,
  full: 9999,
};

export const Fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',

  // The gamified pixel font — reserved for the brand wordmark and timer
  // digits only. Everything else on screen stays Inter; this is a
  // deliberate accent, not the base UI font.
  pixel: 'VT323_400Regular',

  // Legacy aliases — kept so existing call sites (Fonts.display / Fonts.retro)
  // don't need touching; both resolve to Inter weights, not the pixel font.
  display: 'Inter_600SemiBold',
  retro: 'Inter_500Medium',
};

export const Typography = {
  displayLarge: { fontFamily: Fonts.semibold, fontSize: 40, letterSpacing: -1 },
  displayMedium: { fontFamily: Fonts.semibold, fontSize: 30, letterSpacing: -0.5 },
  headlineLarge: { fontFamily: Fonts.semibold, fontSize: 24, letterSpacing: -0.3 },
  headlineMedium: { fontFamily: Fonts.semibold, fontSize: 20 },
  headlineSmall: { fontFamily: Fonts.semibold, fontSize: 18 },
  bodyLarge: { fontFamily: Fonts.regular, fontSize: 16, lineHeight: 24 },
  bodyMedium: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 20 },
  bodySmall: { fontFamily: Fonts.regular, fontSize: 12, lineHeight: 18 },
  labelLarge: { fontFamily: Fonts.medium, fontSize: 14, letterSpacing: 0.5 },
  labelSmall: { fontFamily: Fonts.medium, fontSize: 11, letterSpacing: 1 },
  numeric: { fontFamily: Fonts.medium, fontSize: 32, letterSpacing: -1 },

  // Large numeric displays (timer digits, stat totals) — tight tracking,
  // same typeface as everything else, just a heavier numeric-only role.
  retroLarge: { fontFamily: Fonts.medium, fontSize: 40, letterSpacing: -1 },
  retroMedium: { fontFamily: Fonts.medium, fontSize: 22, letterSpacing: -0.5 },
  retroSmall: { fontFamily: Fonts.medium, fontSize: 15, letterSpacing: -0.3 },

  displayHeavy: { fontFamily: Fonts.semibold, fontSize: 28, letterSpacing: -0.3 },
};

/** Height the floating tab bar covers at the bottom of the tab screens: scrolling
 *  content ends this far above the screen edge so its last line is never hidden. */
export const TAB_BAR_CLEARANCE = 100;
