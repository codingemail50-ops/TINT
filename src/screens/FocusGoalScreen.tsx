import React, { useState, useRef, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated, Easing, AppState as RNAppState, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Colors, Spacing, BorderRadius, Fonts, T, STATUS_BAR_STYLE } from '../constants/theme';
import { BlobDial } from '../components/BlobDial';
import { BLOCKABLE_APPS, DEFAULT_BLOCKED_APPS, BLOCKED_APPS_STORAGE_KEY } from '../data/blockableApps';
import { syncScheduleBlocking } from '../utils/scheduleBlocking';
import { openPermissionSettings, checkPermission, isNativeBlockingAvailable, BlockingPermission } from '../utils/appBlocking';
import { AppPicker } from '../components/ChallengeParts';
import { useHaptics } from '../hooks/useHaptics';
import { usePermissionConsentGate } from '../components/PermissionDisclosure';
import { tintAlert } from '../utils/dialog';

const MIN_MINS = 15;
const MAX_MINS = 1080;
const STEP_MINS = 5;
const DEFAULT_MINS = 60;
const LOCK_IN_MS = 2000;

function formatGoal(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

interface Props {
  initialMins?: number;
  onComplete: (dailyFocusGoalMins: number) => void;
  onBack?: () => void;
  /** Only set during onboarding (not when reused from Profile to change an
   *  existing goal) — an escape hatch for someone who started a fresh
   *  signup but actually already has an account. */
  onLogin?: () => void;
}

// Screen 3 of onboarding (also reused from the Profile screen to change the
// goal later) — the same squiggly-blob shape as the Focus timer, grey,
// dragged to set the daily goal, plus the two blocking permissions and the
// apps to block during focus sessions.
//
// During sign-up (no onBack) "Lock This In" stays off until both permissions
// are on, and the apps are a scrolling list the person edits right here (saved
// the same place the Focus screen reads them). When reused from the Profile
// screen (onBack set) it only changes the goal: no gate, and the apps stay a
// read-only preview, because the Focus tab is already open and would not see
// a change made here.
export const FocusGoalScreen: React.FC<Props> = ({ initialMins = DEFAULT_MINS, onComplete, onBack, onLogin }) => {
  const [mins, setMins] = useState(initialMins);
  const [blockedApps, setBlockedApps] = useState<string[]>(DEFAULT_BLOCKED_APPS);
  const [locking, setLocking] = useState(false);
  // null = native module not linked (Expo Go/web) — no real answer to show,
  // so the row still opens the "not available" alert instead of claiming
  // granted/not-granted either way.
  const [overlayGranted, setOverlayGranted] = useState<boolean | null>(null);
  const [usageGranted, setUsageGranted] = useState<boolean | null>(null);
  const { buttonPress } = useHaptics();
  const { requestWithConsent, disclosureModal } = usePermissionConsentGate();
  const { height: screenH, width: screenW } = useWindowDimensions();
  // Both title words look the same height. The pixel font is shorter than the
  // plain one at the same number, so it gets a bigger number (29 vs 22). Both
  // shrink a little on a narrow phone so they always fit on one line.
  const titleScale = Math.min(1.1, Math.max(0.8, (screenW - 80) / 280));
  const whiteSize = Math.round(22 * titleScale);
  const pixelSize = Math.round(29 * titleScale);
  // Smaller phones get a smaller dial, so the app list below it keeps room.
  const dialSize = screenH >= 780 ? 220 : screenH >= 700 ? 195 : 150;
  const signUp = !onBack;
  // Sign-up no longer asks for the two blocking permissions: that moved to the
  // first time a focus session is started (FocusScreen), where the explanation
  // screen is still shown before Android Settings opens. Nothing here gates
  // "Lock This In" any more.
  const needsPermissions = false;
  const permissionsDone = overlayGranted === true && usageGranted === true;
  const canLockIn = !needsPermissions || permissionsDone;

  const dialScale = useRef(new Animated.Value(1)).current;
  const glowOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(BLOCKED_APPS_STORAGE_KEY);
        if (raw) setBlockedApps(JSON.parse(raw));
      } catch {}
    })();
  }, []);

  // Settings opens as a separate activity on top of this one — the app
  // itself never unmounts, so there's no navigation to redo once the user
  // backs out of it. All that's actually missing is noticing they came
  // back: re-checking both permissions the moment the app becomes active
  // again picks up whatever they just granted immediately, with no extra
  // tap needed on this screen.
  const refreshPermissions = () => {
    setOverlayGranted(checkPermission('overlay'));
    setUsageGranted(checkPermission('usageAccess'));
  };

  useEffect(() => {
    refreshPermissions();
    const sub = RNAppState.addEventListener('change', (state) => {
      if (state === 'active') refreshPermissions();
    });
    return () => sub.remove();
  }, []);

  const changeBlockedApps = (ids: string[]) => {
    setBlockedApps(ids);
    AsyncStorage.setItem(BLOCKED_APPS_STORAGE_KEY, JSON.stringify(ids)).then(() => syncScheduleBlocking()).catch(() => {});
  };

  const handlePermissionPress = async (permission: BlockingPermission) => {
    await buttonPress();
    // First time only: explain why before Android Settings opens.
    await requestWithConsent(permission, async () => {
      try {
        await openPermissionSettings(permission);
      } catch {
        tintAlert('Not available', 'App blocking can only be set up on an Android build outside Expo Go.');
      }
    });
  };

  const handleLockIn = () => {
    if (locking || !canLockIn) return;
    setLocking(true);
    buttonPress();
    // Glows + zooms in, holds, then snaps back with a spring overshoot —
    // reads as the goal getting "etched" into place rather than a plain fade.
    Animated.sequence([
      Animated.parallel([
        Animated.timing(dialScale, { toValue: 1.14, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(glowOpacity, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      ]),
      Animated.delay(500),
      Animated.parallel([
        Animated.spring(dialScale, { toValue: 1, friction: 5, tension: 160, useNativeDriver: true }),
        Animated.timing(glowOpacity, { toValue: 0, duration: 350, useNativeDriver: true }),
      ]),
    ]).start(() => {
      buttonPress();
      onComplete(mins);
    });
  };

  return (
    <View style={styles.container}>
      <StatusBar style={STATUS_BAR_STYLE} />
      {onBack && (
        <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.7}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
      )}

      <View style={styles.header}>
        <Text style={[styles.titleRegular, { fontSize: whiteSize }]} allowFontScaling={false}>What's your</Text>
        {/* Shrinks a little on a narrow phone rather than wrapping or crowding the white words. */}
        <Text style={[styles.titlePixel, { fontSize: pixelSize }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} allowFontScaling={false}>Focus Goal?</Text>
      </View>

      <View style={styles.dialWrap}>
        <Animated.View style={[styles.glow, { width: dialSize * 1.25, height: dialSize * 1.25, borderRadius: dialSize, opacity: glowOpacity, transform: [{ scale: dialScale }] }]} />
        <Animated.View style={{ transform: [{ scale: dialScale }] }}>
          <BlobDial
            size={dialSize}
            minValue={MIN_MINS}
            maxValue={MAX_MINS}
            step={STEP_MINS}
            value={mins}
            onChange={setMins}
            formatValue={formatGoal}
            unitLabel="per day"
            arrowScale={0.78}
          />
        </Animated.View>
      </View>

      <View style={styles.divider} />

      <View style={styles.blockSection}>
        {signUp ? (
          <Text style={styles.gateHint}>
            The first time you start a focus session, TINT explains and asks for the two permissions it needs to block apps.
          </Text>
        ) : null}
        {!signUp ? <Text style={styles.permissionsHeading}>Needed to block distracting apps</Text> : null}
        {!signUp ? (<>
        <TouchableOpacity
          style={styles.permissionRow}
          onPress={() => handlePermissionPress('overlay')}
          activeOpacity={0.8}
          disabled={overlayGranted === true}
        >
          <Ionicons name="layers-outline" size={16} color={Colors.textPrimary} />
          <Text style={styles.permissionText}>Display over other apps</Text>
          {overlayGranted === true ? (
            <Ionicons name="checkmark-circle" size={18} color={Colors.pop} />
          ) : (
            <Text style={styles.permissionAction}>Allow</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.permissionRow}
          onPress={() => handlePermissionPress('usageAccess')}
          activeOpacity={0.8}
          disabled={usageGranted === true}
        >
          <Ionicons name="shield-outline" size={16} color={Colors.textPrimary} />
          <Text style={styles.permissionText}>Usage access</Text>
          {usageGranted === true ? (
            <Ionicons name="checkmark-circle" size={18} color={Colors.pop} />
          ) : (
            <Text style={styles.permissionAction}>Allow</Text>
          )}
        </TouchableOpacity>
        </>) : null}
        {!signUp ? (
          <View style={styles.appIconsRow}>
            {blockedApps.map(id => {
              const app = BLOCKABLE_APPS.find(a => a.id === id);
              if (!app) return null;
              return (
                <View key={id} style={[styles.appChip, { backgroundColor: app.color }]}>
                  <Ionicons name={app.icon} size={18} color={T('#fff')} />
                </View>
              );
            })}
          </View>
        ) : null}
      </View>

      {signUp ? (
        <View style={styles.pickerSection}>
          <Text style={styles.permissionsHeading}>Apps to block in focus sessions</Text>
          <AppPicker selected={blockedApps} onChange={changeBlockedApps} fill />
        </View>
      ) : (
        <View style={{ flex: 1 }} />
      )}

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.lockBtn, !canLockIn && styles.lockBtnOff]}
          onPress={handleLockIn}
          activeOpacity={0.85}
          disabled={locking || !canLockIn}
        >
          <View style={styles.lockGradient}>
            <Text style={styles.lockText}>Lock This In</Text>
          </View>
        </TouchableOpacity>
        {onLogin && (
          <TouchableOpacity onPress={onLogin} activeOpacity={0.7}>
            <Text style={styles.loginLink}>Already have an account? <Text style={styles.loginLinkStrong}>Log in</Text></Text>
          </TouchableOpacity>
        )}
      </View>
      {disclosureModal}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  backBtn: { position: 'absolute', top: 58, left: Spacing.xl, zIndex: 2 },
  backText: { fontSize: 15, color: Colors.textSecondary, fontFamily: Fonts.medium },
  header: {
    paddingTop: 68, paddingHorizontal: Spacing.xl, paddingBottom: Spacing.md,
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'flex-start', gap: Spacing.sm,
  },
  titleRegular: { fontSize: 18, fontFamily: Fonts.bold, color: Colors.textPrimary, letterSpacing: -0.3 },
  titlePixel: { flexShrink: 1, fontFamily: Fonts.pixel, fontSize: 34, color: Colors.pop, letterSpacing: 0.5 },
  dialWrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: Spacing.md },
  glow: {
    position: 'absolute', width: 230 * 1.25, height: 230 * 1.25, borderRadius: 230,
    backgroundColor: Colors.pop, shadowColor: Colors.pop, shadowOpacity: 0.9, shadowRadius: 40, elevation: 20,
  },
  divider: { height: 1, backgroundColor: Colors.border, marginHorizontal: Spacing.xl, marginBottom: Spacing.md },
  blockSection: { paddingHorizontal: Spacing.xl, paddingBottom: Spacing.sm, gap: Spacing.sm },
  pickerSection: { flex: 1, paddingHorizontal: Spacing.xl, paddingBottom: Spacing.sm, gap: Spacing.sm },
  gateHint: { fontSize: 12, fontFamily: Fonts.medium, color: Colors.pop, textAlign: 'center' },
  permissionsHeading: {
    fontSize: 12, fontFamily: Fonts.semibold, color: Colors.textMuted,
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2,
  },
  permissionRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.surfaceElevated, borderRadius: BorderRadius.full,
    borderWidth: 2, borderColor: Colors.border, paddingVertical: 10, paddingHorizontal: 16,
  },
  permissionText: { flex: 1, fontSize: 15, fontFamily: Fonts.bold, color: Colors.textPrimary },
  permissionAction: { fontSize: 13, fontFamily: Fonts.semibold, color: Colors.pop },
  appIconsRow: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  appChip: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: Spacing.xl, paddingBottom: Spacing.lg, paddingTop: Spacing.sm, gap: Spacing.sm },
  lockBtn: { borderRadius: BorderRadius.md, overflow: 'hidden' },
  lockBtnOff: { opacity: 0.35 },
  lockGradient: { paddingVertical: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.pop },
  lockText: { fontSize: 17, fontFamily: Fonts.bold, color: T('#000'), letterSpacing: 0.2 },
  loginLink: { textAlign: 'center', fontSize: 13, color: Colors.textSecondary, fontFamily: Fonts.regular },
  loginLinkStrong: { color: Colors.pop, fontFamily: Fonts.semibold },
});
