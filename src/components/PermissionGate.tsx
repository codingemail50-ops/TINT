// The three permissions TINT cannot work without, in ONE place, so sign-up, the check on every app open and the
// 7 Day Lock In ask the same way and cannot drift apart:
//   Usage access            sees which app is open
//   Display over other apps shows the block screen
//   Notifications           the Work / Break card and the reminders (Android 13+ asks; older phones have it on)
//
// Each "Allow" first shows the "why TINT needs this" pop-up (usePermissionConsentGate, needed for Google Play), then
// opens the right Android page. Coming back to the app re-checks by itself. Where nothing can be granted (web, Expo Go)
// everything counts as allowed, so nobody is ever stuck there.

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, AppState as RNAppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Spacing, BorderRadius, Fonts, T, STATUS_BAR_STYLE } from '../constants/theme';
import { Eyebrow, PrimaryButton, challengeStyles as cs } from './ChallengeParts';
import { usePermissionConsentGate, DisclosureContext } from './PermissionDisclosure';
import { checkPermission, openPermissionSettings, isNativeBlockingAvailable, openBatterySettings, BlockingPermission } from '../utils/appBlocking';
import { notificationsAllowed, askForNotifications } from '../utils/notificationAccess';
import { openPrivacyPolicy } from '../utils/accountDeletion';
import { tintAlert } from '../utils/dialog';

export interface Grants { usageAccess: boolean; overlay: boolean; notifications: boolean }

const ALL_ON: Grants = { usageAccess: true, overlay: true, notifications: true };

/** Asks Android right now. Everything is "on" where nothing can be granted (web, Expo Go). */
export async function readGrants(): Promise<Grants> {
  if (!isNativeBlockingAvailable()) return ALL_ON;
  return {
    usageAccess: checkPermission('usageAccess') === true,
    overlay: checkPermission('overlay') === true,
    notifications: await notificationsAllowed(),
  };
}

export const allGranted = (g: Grants): boolean => g.usageAccess && g.overlay && g.notifications;
export const grantedCount = (g: Grants): number => [g.usageAccess, g.overlay, g.notifications].filter(Boolean).length;

/** The three switches, kept fresh: read on mount and every time the app comes back (from Android Settings). */
export function useGrants(): { grants: Grants | null; refresh: () => void } {
  const [grants, setGrants] = useState<Grants | null>(null);
  const refresh = useCallback(() => { void readGrants().then(setGrants).catch(() => setGrants(ALL_ON)); }, []);
  useEffect(() => {
    refresh();
    const sub = RNAppState.addEventListener('change', s => { if (s === 'active') refresh(); });
    return () => sub.remove();
  }, [refresh]);
  return { grants, refresh };
}

/** "Allow" for one permission: the why pop-up first, then Android's page. Returns the pop-up to render. */
export function usePermissionActions(context: DisclosureContext, refresh: () => void) {
  const { requestWithConsent, disclosureModal } = usePermissionConsentGate(context);
  const grant = useCallback(async (permission: BlockingPermission) => {
    await requestWithConsent(permission, async () => {
      try {
        await openPermissionSettings(permission);
      } catch {
        tintAlert('Not available', 'This permission can only be granted on the Android app.');
      }
    });
  }, [requestWithConsent]);
  // Android's own question while it can still be shown, TINT's page in Android settings after two refusals.
  const allowNotifications = useCallback(async () => {
    await askForNotifications();
    refresh();
  }, [refresh]);
  return { grant, allowNotifications, disclosureModal };
}

export const PermissionRow: React.FC<{ title: string; body: string; granted: boolean; optional?: boolean; onPress: () => void; testID?: string }> = ({ title, body, granted, optional, onPress, testID }) => (
  <View style={[cs.card, styles.permRow]}>
    <View style={styles.rowText}>
      <Text style={styles.rowTitle}>{title}</Text>
      <Text style={cs.sub}>{body}</Text>
    </View>
    {granted ? (
      <Ionicons name="checkmark-circle" size={26} color={Colors.success} />
    ) : (
      <TouchableOpacity style={[styles.grantBtn, optional && styles.grantBtnOptional]} onPress={onPress} activeOpacity={0.8} testID={testID}>
        <Text style={[styles.grantText, optional && styles.grantTextOptional]}>{optional ? 'Open' : 'Allow'}</Text>
      </TouchableOpacity>
    )}
  </View>
);

/** The rows themselves (and the optional battery tip), for screens that put them in their own layout. */
export const PermissionRows: React.FC<{
  grants: Grants; grant: (p: BlockingPermission) => void; allowNotifications: () => void; notificationsBody?: string; battery?: boolean;
}> = ({ grants, grant, allowNotifications, notificationsBody, battery = true }) => (
  <>
    <PermissionRow title="Usage access" body="Lets TINT see which app is open." granted={grants.usageAccess} onPress={() => grant('usageAccess')} testID="perm-usage" />
    <PermissionRow title="Display over other apps" body="Lets TINT show the block screen." granted={grants.overlay} onPress={() => grant('overlay')} testID="perm-overlay" />
    <PermissionRow
      title="Notifications"
      body={notificationsBody ?? 'Shows your Work or Break and the time left, plus a few short reminders. No ads.'}
      granted={grants.notifications}
      onPress={allowNotifications}
      testID="perm-notifications"
    />
    {battery && (
      <PermissionRow
        title="Battery: Unrestricted (recommended)"
        body="Find TINT and set it to Unrestricted, so your phone doesn't stop the block."
        granted={false}
        optional
        onPress={() => void openBatterySettings()}
      />
    )}
  </>
);

/** Full screen shown before anything else whenever one of the three is off (a new phone, or switched off later).
 *  It goes away by itself once all three are on. Android's Back button still leaves the app as usual. */
export const PermissionGate: React.FC<{ onDone: () => void; onLogout?: () => void }> = ({ onDone, onLogout }) => {
  const insets = useSafeAreaInsets();
  const { grants, refresh } = useGrants();
  const { grant, allowNotifications, disclosureModal } = usePermissionActions('focus', refresh);
  const done = !!grants && allGranted(grants);
  useEffect(() => { if (done) onDone(); }, [done, onDone]);
  if (!grants) return <View style={cs.screen} />;
  return (
    <View style={cs.screen} testID="permission-gate">
      <StatusBar style={STATUS_BAR_STYLE} />
      <ScrollView contentContainerStyle={[cs.content, { paddingTop: insets.top + Spacing.xl }]}>
        <Eyebrow>Before you go on</Eyebrow>
        <Text style={cs.title}>Let TINT do its job</Text>
        <Text style={cs.sub}>Turn these 3 on so your schedule can block apps and tell you what's on. Tap Allow on each one to see why :)</Text>
        <PermissionRows grants={grants} grant={p => void grant(p)} allowNotifications={() => void allowNotifications()} />
        <TouchableOpacity onPress={openPrivacyPolicy} hitSlop={8}>
          <Text style={cs.link}>Read the privacy policy</Text>
        </TouchableOpacity>
        {onLogout && (
          <TouchableOpacity onPress={onLogout} hitSlop={8}>
            <Text style={cs.link}>Log out</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, Spacing.md) + Spacing.sm }]}>
        <Text style={styles.count}>{grantedCount(grants)} of 3 allowed. Allow all 3 to continue.</Text>
        <PrimaryButton label="Continue" disabled={!done} onPress={onDone} />
      </View>
      {disclosureModal}
    </View>
  );
};

const styles = StyleSheet.create({
  permRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 17, fontFamily: Fonts.bold, color: Colors.textPrimary },
  grantBtn: { backgroundColor: Colors.pop, borderRadius: BorderRadius.full, paddingVertical: 8, paddingHorizontal: 16 },
  grantBtnOptional: { backgroundColor: 'transparent', borderWidth: 2, borderColor: Colors.border },
  grantText: { fontSize: 13, fontFamily: Fonts.bold, color: T('#000') },
  grantTextOptional: { color: Colors.textPrimary },
  footer: {
    paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm, gap: Spacing.sm,
    borderTopWidth: 1, borderTopColor: Colors.border, backgroundColor: Colors.background,
  },
  count: { textAlign: 'center', fontSize: 13, fontFamily: Fonts.medium, color: Colors.textSecondary },
});
