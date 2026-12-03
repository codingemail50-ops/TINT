import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { notificationsAllowed, askForNotifications } from '../utils/notificationAccess';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, BorderRadius, Fonts, Typography, TAB_BAR_CLEARANCE, STATUS_BAR_STYLE } from '../constants/theme';
import { BLOCKABLE_APPS } from '../data/blockableApps';
import {
  isNativeBlockingAvailable, checkPermission, openBatterySettings, openPermissionSettings, type BlockingPermission,
} from '../utils/appBlocking';
import { usePermissionConsentGate } from '../components/PermissionDisclosure';
import { BlockedAppsScreen, loadBlockedAppIds } from '../components/BlockedAppsScreen';
import { readScheduleSession } from '../utils/scheduleNow';
import { healthText } from '../schedule/nowSession';
import { syncSoon, useSchedule } from '../schedule/store';
import { askSwitchTheme, currentTheme } from '../utils/appearance';
import { openPrivacyPolicy } from '../utils/accountDeletion';
import { StatusBarShield } from '../components/StatusBarShield';

// Settings: one tab, a few colour blocks so you can see where to go.
//   orange  Blocked apps (the main one; it opens its own screen)
//   black   Allow blocking: Usage access, Display over other apps (Google Play wants these as plain separate buttons), keep TINT running
//   grey    Show the tutorial again
//   white   Backup and sync
// then Appearance and Privacy policy.

const PERMS: { id: BlockingPermission; label: string; why: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'usageAccess', label: 'Usage access', why: 'Lets TINT see which app is open.', icon: 'bar-chart-outline' },
  { id: 'overlay', label: 'Display over other apps', why: 'Lets TINT show the block screen.', icon: 'layers-outline' },
];

type SyncInfo = ReturnType<typeof useSchedule>['sync'];
/** What the backup block says. */
export function syncText(s: SyncInfo): { title: string; detail: string; ok: boolean } {
  const clock = s.at ? new Date(s.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  switch (s.state) {
    case 'saved': return { title: 'Saved to your account', detail: clock ? `Last saved ${clock}. It follows you to any phone or laptop you sign in on.` : 'It follows you to any phone or laptop you sign in on.', ok: true };
    case 'saving': return { title: 'Saving…', detail: 'Sending your latest changes.', ok: true };
    case 'offline': return { title: 'Waiting for a connection', detail: 'Everything is safe on this phone and will be saved when you are back online.', ok: false };
    case 'missing': return { title: 'Online saving is not switched on yet', detail: 'Everything is safe on this phone. It will start saving to your account once the database step is done.', ok: false };
    case 'error': return { title: 'Could not save online', detail: 'Everything is safe on this phone. It will try again.', ok: false };
    default: return { title: 'Saved on this device only', detail: 'Sign in to keep your schedule on your account.', ok: false };
  }
}

interface Props { onShowTutorial: () => void }

export const SettingsScreen: React.FC<Props> = ({ onShowTutorial }) => {
  const { sync } = useSchedule();
  const [appsOpen, setAppsOpen] = useState(false);
  const [appIds, setAppIds] = useState<string[]>([]);
  const [granted, setGranted] = useState<Record<BlockingPermission, boolean | null>>({ usageAccess: null, overlay: null });
  const [notifOn, setNotifOn] = useState<boolean | null>(null);
  const [session, setSession] = useState(readScheduleSession);
  const [now, setNow] = useState(Date.now());
  const { requestWithConsent, disclosureModal } = usePermissionConsentGate();
  const native = isNativeBlockingAvailable();

  useEffect(() => { void loadBlockedAppIds().then(setAppIds); }, [appsOpen]);
  // what Android says right now, again when you come back from its Settings
  useEffect(() => {
    const read = () => {
      setGranted({ usageAccess: checkPermission('usageAccess'), overlay: checkPermission('overlay') });
      void notificationsAllowed().then(setNotifOn);
      setSession(readScheduleSession());
      setNow(Date.now());
    };
    read();
    const id = setInterval(read, 2500);
    const sub = AppState.addEventListener('change', s => { if (s === 'active') read(); });
    return () => { clearInterval(id); sub.remove(); };
  }, []);

  const allow = (p: BlockingPermission) => { void requestWithConsent(p, () => openPermissionSettings(p).catch(() => {})); };
  const picked = appIds.filter(id => BLOCKABLE_APPS.some(a => a.id === id)).length;
  const health = healthText(session, now);
  const missing = PERMS.some(p => granted[p.id] === false) || notifOn === false;
  const st = syncText(sync);

  return (
    <View style={styles.container}>
      <StatusBar style={STATUS_BAR_STYLE} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Settings</Text>

        {/* orange: the main one */}
        <TouchableOpacity style={[styles.block, styles.orange]} onPress={() => setAppsOpen(true)} activeOpacity={0.85} testID="settings-blocked-apps" accessibilityRole="button">
          <View style={{ flex: 1 }}>
            <Text style={[styles.blockTitle, { color: '#000' }]}>Blocked apps</Text>
            <Text style={[styles.blockSub, { color: '#000', opacity: 0.7 }]}>{picked > 0 ? `${picked} app${picked === 1 ? '' : 's'} blocked in Work blocks and the timer` : 'Pick the apps TINT keeps you away from'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color="#000" />
        </TouchableOpacity>

        {/* black: permissions */}
        <View style={[styles.block, styles.black, { flexDirection: 'column', alignItems: 'stretch' }]} testID="settings-permissions">
          <View style={styles.blockHead}>
            <Text style={[styles.blockTitle, { color: '#fff' }]}>Allow blocking</Text>
            {native && <View style={[styles.dot, { backgroundColor: !missing && health.ok ? '#3ddc84' : Colors.pop }]} />}
          </View>
          {PERMS.map(p => {
            const ok = granted[p.id];
            return (
              <TouchableOpacity key={p.id} style={styles.permRow} onPress={() => allow(p.id)} activeOpacity={0.75} disabled={!native || ok === true} testID={`settings-allow-${p.id}`} accessibilityRole="button">
                <Ionicons name={p.icon} size={20} color="#fff" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.permLabel}>{p.label}</Text>
                  <Text style={styles.permWhy}>{p.why}</Text>
                </View>
                <Text style={[styles.permState, ok === true ? { color: '#3ddc84' } : { color: Colors.pop }]}>{!native ? 'Phone only' : ok === true ? 'On' : 'Allow ›'}</Text>
              </TouchableOpacity>
            );
          })}
          {/* Notifications: the Work / Break card and the reminders (Android 13+ hides them all until allowed) */}
          <TouchableOpacity style={styles.permRow} onPress={() => { void askForNotifications().then(() => notificationsAllowed()).then(setNotifOn); }} activeOpacity={0.75} disabled={!native || notifOn === true} testID="settings-allow-notifications" accessibilityRole="button">
            <Ionicons name="notifications-outline" size={20} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={styles.permLabel}>Notifications</Text>
              <Text style={styles.permWhy}>Shows your Work or Break and the time left, and a few reminders.</Text>
            </View>
            <Text style={[styles.permState, notifOn === true ? { color: '#3ddc84' } : { color: Colors.pop }]}>{!native ? 'Phone only' : notifOn === true ? 'On' : 'Allow ›'}</Text>
          </TouchableOpacity>
          {native && (
            <>
              <Text style={styles.health} testID="settings-blocking-title">{missing ? 'Without these, blocking cannot cover your apps.' : health.text}</Text>
              <TouchableOpacity style={styles.permRow} onPress={() => { void openBatterySettings(); }} activeOpacity={0.75} testID="settings-battery" accessibilityRole="button">
                <Ionicons name="battery-charging-outline" size={20} color="#fff" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.permLabel}>Keep TINT running</Text>
                  <Text style={styles.permWhy}>Set TINT to "Unrestricted" so the phone does not stop it.</Text>
                </View>
                <Text style={[styles.permState, { color: Colors.pop }]}>Open ›</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {/* grey: tutorial */}
        <TouchableOpacity style={[styles.block, styles.grey]} onPress={onShowTutorial} activeOpacity={0.85} testID="settings-tutorial" accessibilityRole="button">
          <Ionicons name="school-outline" size={22} color="#fff" />
          <Text style={[styles.blockTitle, { color: '#fff', fontSize: 17, flex: 1 }]}>Show the tutorial again</Text>
          <Ionicons name="chevron-forward" size={20} color="#fff" />
        </TouchableOpacity>

        {/* white: backup */}
        <TouchableOpacity style={[styles.block, styles.white]} onPress={syncSoon} activeOpacity={0.85} testID="settings-sync" accessibilityRole="button">
          <View style={[styles.dot, { backgroundColor: st.ok ? '#1fa95b' : Colors.pop, marginTop: 5 }]} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.blockTitle, { color: '#000', fontSize: 17 }]} testID="settings-sync-title">Backup and sync · {st.title}</Text>
            <Text style={[styles.blockSub, { color: '#595959' }]}>{st.detail}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.plainRow} onPress={askSwitchTheme} activeOpacity={0.75} testID="settings-appearance" accessibilityRole="button">
          <Ionicons name={currentTheme() === 'light' ? 'sunny-outline' : 'moon-outline'} size={20} color={Colors.textPrimary} />
          <Text style={styles.plainText}>Appearance</Text>
          <Text style={styles.plainValue}>{currentTheme() === 'light' ? 'Light mode' : 'Dark mode'}  ›</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.plainRow} onPress={openPrivacyPolicy} activeOpacity={0.75} testID="settings-privacy" accessibilityRole="button">
          <Ionicons name="shield-checkmark-outline" size={20} color={Colors.textPrimary} />
          <Text style={styles.plainText}>Privacy policy</Text>
          <Text style={styles.plainValue}>›</Text>
        </TouchableOpacity>
        <View style={{ height: 40 }} />
      </ScrollView>
      <StatusBarShield />
      {appsOpen && <BlockedAppsScreen onClose={() => setAppsOpen(false)} onChanged={setAppIds} />}
      {disclosureModal}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: Spacing.xl, paddingTop: 56, paddingBottom: TAB_BAR_CLEARANCE },
  title: { ...Typography.displayMedium, color: Colors.pop, marginBottom: Spacing.lg },
  // the coloured blocks look the same in light and dark mode (like the notification cards)
  block: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: BorderRadius.lg, padding: Spacing.lg, marginBottom: Spacing.md },
  orange: { backgroundColor: '#FF6A00', paddingVertical: 26 },
  black: { backgroundColor: '#000000', borderWidth: 1, borderColor: '#2A2A2A' },
  grey: { backgroundColor: '#292929' },
  white: { backgroundColor: '#F5F5F5', alignItems: 'flex-start', borderWidth: 1, borderColor: '#E0E0E0' },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  blockTitle: { fontSize: 22, fontFamily: Fonts.bold },
  blockSub: { fontSize: 13.5, fontFamily: Fonts.regular, marginTop: 3, lineHeight: 19 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  permRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#262626' },
  permLabel: { fontSize: 15.5, fontFamily: Fonts.semibold, color: '#fff' },
  permWhy: { fontSize: 12, fontFamily: Fonts.regular, color: '#A5A5A5', marginTop: 2 },
  permState: { fontSize: 14, fontFamily: Fonts.bold },
  health: { fontSize: 12.5, fontFamily: Fonts.regular, color: '#A5A5A5', paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#262626' },
  plainRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: Colors.surfaceElevated, borderRadius: BorderRadius.lg, borderWidth: 1, borderColor: Colors.border, padding: Spacing.md, marginBottom: Spacing.sm },
  plainText: { flex: 1, fontSize: 16, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  plainValue: { fontSize: 14, fontFamily: Fonts.semibold, color: Colors.textSecondary },
});
