import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, Platform, ScrollView, Keyboard, KeyboardEvent, useWindowDimensions, Switch } from 'react-native';
import { Colors, Fonts, T } from '../../constants/theme';
import { BLOCK_COLORS, MEANING_MAX } from '../../schedule/layout.ts';
import { Portal, useBackClose } from '../../utils/overlayPortal';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isNativeBlockingAvailable, missingBlockingPermissions, openBatterySettings, openPermissionSettings, type BlockingPermission,
} from '../../utils/appBlocking';
import { usePermissionConsentGate } from '../PermissionDisclosure';
import { BLOCKABLE_APPS, BLOCKED_APPS_STORAGE_KEY, DEFAULT_BLOCKED_APPS } from '../../data/blockableApps';
import { syncScheduleBlocking } from '../../utils/scheduleBlocking';
import { readScheduleSession } from '../../utils/scheduleNow';
import { healthText } from '../../schedule/nowSession';

// Schedule settings: opened from the small round button at the top right of the Day view.
//   Online backup: whether the schedule is saved on the account
//   Blocking: whether the phone's blocking service is running, and the battery step that keeps it running
//   Sleep: when you sleep (or turn the sleep block off)
//   Colours: what each block colour is for (orange = Fitness, grey = Study ...), your choice
// Drawn by the overlay host. The card sits in the space ABOVE the keyboard and scrolls, so the keyboard never
// covers the colour you are typing next to.

export type SyncInfo = { state: 'local' | 'saving' | 'saved' | 'offline' | 'missing' | 'error'; at: number };

const PERMISSION_LABEL: Record<BlockingPermission, string> = { usageAccess: 'Usage access', overlay: 'Display over other apps' };

/** The apps a Work block blocks: the same list the focus timer and the 7 Day Lock In use. */
const AppPicker: React.FC = () => {
  const [ids, setIds] = useState<string[]>(DEFAULT_BLOCKED_APPS);
  useEffect(() => {
    AsyncStorage.getItem(BLOCKED_APPS_STORAGE_KEY).then(raw => {
      try { const v = raw ? JSON.parse(raw) : []; if (Array.isArray(v)) setIds(v.filter((x: unknown): x is string => typeof x === 'string')); } catch {}
    }).catch(() => {});
  }, []);
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    setIds(next);
    AsyncStorage.setItem(BLOCKED_APPS_STORAGE_KEY, JSON.stringify(next)).then(() => syncScheduleBlocking()).catch(() => {});
  };
  return (
    <>
      <Text style={styles.hint}>Apps a Work block blocks (the same list as the focus timer):</Text>
      <View style={styles.chips} testID="settings-apps">
        {BLOCKABLE_APPS.map(a => {
          const on = ids.includes(a.id);
          return (
            <Pressable key={a.id} onPress={() => toggle(a.id)} style={[styles.chip, on && styles.chipOn]} testID={`settings-app-${a.id}`} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{on ? '✓ ' : ''}{a.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
};

/** "Blocking: Running. Checked 2 min ago", the permissions it needs, the apps it blocks, and the one step that keeps phones from stopping TINT. */
const BlockingHealth: React.FC = () => {
  const [now, setNow] = useState(Date.now());
  const [session, setSession] = useState(readScheduleSession);
  const [missing, setMissing] = useState<BlockingPermission[]>(() => missingBlockingPermissions());
  const { requestWithConsent, disclosureModal } = usePermissionConsentGate();
  useEffect(() => {
    const id = setInterval(() => { setNow(Date.now()); setSession(readScheduleSession()); setMissing(missingBlockingPermissions()); }, 2500);
    return () => clearInterval(id);
  }, []);
  const h = healthText(session, now);
  const allow = (p: BlockingPermission) => { void requestWithConsent(p, () => openPermissionSettings(p).catch(() => {})); };
  return (
    <>
      <Text style={styles.section}>BLOCKING</Text>
      <View style={styles.syncRow} testID="settings-blocking">
        <View style={[styles.syncDot, { backgroundColor: h.ok && missing.length === 0 ? '#3ddc84' : Colors.pop }]} />
        <View style={{ flex: 1 }}>
          <Text style={styles.syncTitle} testID="settings-blocking-title">{missing.length > 0 ? 'Needs permission to block' : h.text}</Text>
          <Text style={styles.syncDetail}>{missing.length > 0 ? 'Without it a Work block cannot cover your apps.' : 'Blocks your chosen apps in Work blocks, even when TINT is closed.'}</Text>
        </View>
      </View>
      {missing.map(p => (
        <Pressable key={p} onPress={() => allow(p)} style={[styles.row, { marginTop: 6 }]} testID={`settings-allow-${p}`} accessibilityRole="button">
          <Text style={styles.rowLabel}>{PERMISSION_LABEL[p]}</Text>
          <Text style={[styles.rowValue, { color: Colors.pop }]}>Allow  ›</Text>
        </Pressable>
      ))}
      <View style={{ height: 8 }} />
      <AppPicker />
      <Pressable onPress={() => { void openBatterySettings(); }} style={[styles.row, { marginTop: 6 }]} testID="settings-battery" accessibilityRole="button">
        <Text style={styles.rowLabel}>Keep TINT running</Text>
        <Text style={styles.rowValue}>Set TINT to "Unrestricted"  ›</Text>
      </Pressable>
      {disclosureModal}
    </>
  );
};

/** What the "Online backup" row says. */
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

interface Props {
  open: boolean;
  onClose: () => void;
  sleepText: string;
  onSleep: () => void;
  onSleepOff?: () => void;
  /** "Block apps while I sleep": shown when there is a sleep block. */
  sleepBlocks?: boolean;
  onSleepBlocks?: (on: boolean) => void;
  onTutorial?: () => void;
  colorNames: Record<string, string>;
  onColorNames: (names: Record<string, string>) => void;
  sync?: SyncInfo;
  onSyncNow?: () => void;
}

export const ScheduleSettings: React.FC<Props> = props => {
  if (!props.open) return null;
  return <Portal id="schedule-settings"><SettingsCard {...props} /></Portal>;
};

const SettingsCard: React.FC<Props> = ({ onClose, sleepText, onSleep, onSleepOff, sleepBlocks, onSleepBlocks, onTutorial, colorNames, onColorNames, sync, onSyncNow }) => {
  const { height: H } = useWindowDimensions();
  const [names, setNames] = useState<Record<string, string>>(colorNames);
  const [view, setView] = useState<'main' | 'colours'>('main');   // the colours open as their own small page, not inline
  const [kbTop, setKbTop] = useState(H);
  const scroll = useRef<ScrollView>(null);
  const rowY = useRef<Record<string, number>>({});

  useEffect(() => {
    const show = (e: KeyboardEvent) => setKbTop(Math.min(H, e.endCoordinates.screenY || H - e.endCoordinates.height));
    const hide = () => setKbTop(H);
    const a = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', show);
    const b = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', hide);
    return () => { a.remove(); b.remove(); };
  }, [H]);

  const close = () => { onColorNames(names); onClose(); };
  const leave = (next: () => void) => () => { onColorNames(names); next(); };
  const backToMain = () => { onColorNames(names); setView('main'); };
  useBackClose(() => { if (view === 'colours') backToMain(); else close(); });
  const named = BLOCK_COLORS.filter(c => (names[c.id] ?? '').trim()).length;

  // the row you tapped scrolls into view once the keyboard is up
  const reveal = (id: string) => {
    setTimeout(() => scroll.current?.scrollTo({ y: Math.max(0, (rowY.current[id] ?? 0) - 70), animated: true }), 260);
  };
  const keyboardRoom = Math.max(0, H - kbTop);
  const st = syncText(sync ?? { state: 'local', at: 0 });

  return (
    <View style={StyleSheet.absoluteFill} testID="settings-overlay">
      <Pressable style={[StyleSheet.absoluteFill, styles.dim]} onPress={close} testID="settings-backdrop" />
      <View style={[styles.area, { paddingBottom: keyboardRoom + 14 }]} pointerEvents="box-none">
        <View style={styles.card} testID="schedule-settings-card">
          <View style={styles.head}>
            <Text style={styles.title}>{view === 'colours' ? 'Colours' : 'Schedule'}</Text>
            <Pressable onPress={view === 'colours' ? backToMain : close} hitSlop={12} testID="settings-done" accessibilityRole="button"><Text style={styles.done}>Done</Text></Pressable>
          </View>

          <ScrollView ref={scroll} style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {view === 'main' ? (
              <>
            <Text style={styles.section}>ONLINE BACKUP</Text>
            <Pressable onPress={onSyncNow} style={styles.syncRow} testID="settings-sync" accessibilityRole="button">
              <View style={[styles.syncDot, { backgroundColor: st.ok ? '#3ddc84' : Colors.pop }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.syncTitle} testID="settings-sync-title">{st.title}</Text>
                <Text style={styles.syncDetail}>{st.detail}</Text>
              </View>
            </Pressable>

            {isNativeBlockingAvailable() && <BlockingHealth />}

            <Text style={styles.section}>SLEEP</Text>
            <Pressable onPress={leave(onSleep)} style={styles.row} testID="settings-sleep" accessibilityRole="button">
              <Text style={styles.rowLabel}>☾ Sleep</Text>
              <Text style={styles.rowValue} numberOfLines={2}>{sleepText}  ›</Text>
            </Pressable>
            {sleepBlocks !== undefined && onSleepBlocks && (
              <View style={[styles.row, { marginTop: 8 }]} testID="settings-sleep-blocks">
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowLabel}>Block apps while I sleep</Text>
                  <Text style={styles.hint2}>Your picked apps stay blocked at night. It never counts as focus time.</Text>
                </View>
                <Switch value={sleepBlocks} onValueChange={onSleepBlocks} trackColor={{ true: Colors.pop, false: T('#3a3a44') }} thumbColor="#ffffff" accessibilityLabel="Block apps while I sleep" />
              </View>
            )}
            {onSleepOff && (
              <Pressable onPress={leave(onSleepOff)} hitSlop={8} testID="settings-sleep-off" accessibilityRole="button">
                <Text style={styles.off}>Turn off the sleep block</Text>
              </Pressable>
            )}

            <Text style={styles.section}>COLOURS</Text>
            <Pressable onPress={() => setView('colours')} style={styles.row} testID="settings-colours" accessibilityRole="button">
              <Text style={styles.rowLabel}>What each colour is for</Text>
              <Text style={styles.rowValue}>{named > 0 ? `${named} named  ›` : '›'}</Text>
            </Pressable>

            {onTutorial && (
              <>
                <Text style={styles.section}>HELP</Text>
                <Pressable onPress={leave(onTutorial)} style={styles.row} testID="settings-tutorial" accessibilityRole="button">
                  <Text style={styles.rowLabel}>Show the tutorial again</Text>
                  <Text style={styles.rowValue}>›</Text>
                </Pressable>
              </>
            )}
              </>
            ) : (
              <>
            <Text style={styles.hint}>What is each colour for? A block with no name takes its colour's.</Text>
            {BLOCK_COLORS.map(c => (
              <View key={c.id} style={styles.colorRow} onLayout={e => { rowY.current[c.id] = e.nativeEvent.layout.y; }}>
                <View style={[styles.swatch, { backgroundColor: c.bg }, c.id === 'black' && styles.swatchEdge]} />
                <TextInput
                  value={names[c.id] ?? ''}
                  onChangeText={t => setNames(n => ({ ...n, [c.id]: t.slice(0, MEANING_MAX) }))}
                  onFocus={() => reveal(c.id)}
                  placeholder={`${c.label} is for…`}
                  placeholderTextColor={T('#5d5d68')}
                  returnKeyType="done"
                  style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  testID={`meaning-${c.id}`}
                  accessibilityLabel={`What ${c.label} is for`}
                />
              </View>
            ))}

              </>
            )}
            <View style={{ height: 6 }} />
          </ScrollView>
        </View>
      </View>
    </View>
  );
};

/** The small round button that opens the settings (three dots). */
export const SettingsButton: React.FC<{ onPress: () => void }> = ({ onPress }) => (
  <Pressable onPress={onPress} hitSlop={10} style={styles.btn} testID="schedule-settings" accessibilityRole="button" accessibilityLabel="Schedule settings">
    <View style={styles.dot} /><View style={styles.dot} /><View style={styles.dot} />
  </Pressable>
);

const styles = StyleSheet.create({
  dim: { backgroundColor: T('rgba(0,0,0,0.82)') },
  // the area above the keyboard: the card is centred in it and never taller than it
  area: { ...StyleSheet.absoluteFillObject, paddingTop: 54, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxWidth: 400, maxHeight: '100%', backgroundColor: T('#17171b'), borderRadius: 20, paddingTop: 18, paddingHorizontal: 18, paddingBottom: 6, borderWidth: 1, borderColor: T('#2c2c33') },
  scroll: { flexShrink: 1 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 2 },
  title: { color: Colors.textPrimary, fontSize: 19, fontFamily: Fonts.bold },
  done: { color: Colors.pop, fontSize: 15, fontFamily: Fonts.bold },
  section: { color: T('#7b7b86'), fontSize: 11, letterSpacing: 1.2, fontFamily: Fonts.semibold, marginTop: 18, marginBottom: 6 },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: T('#202026'), borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14 },
  syncDot: { width: 10, height: 10, borderRadius: 5 },
  syncTitle: { color: Colors.textPrimary, fontSize: 14.5, fontFamily: Fonts.semibold },
  syncDetail: { color: T('#9a9aa6'), fontSize: 12, lineHeight: 16, fontFamily: Fonts.regular, marginTop: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, backgroundColor: T('#202026'), borderRadius: 12, paddingVertical: 13, paddingHorizontal: 14 },
  rowLabel: { color: Colors.textPrimary, fontSize: 15, fontFamily: Fonts.semibold, flexShrink: 0 },
  rowValue: { color: T('#b4b4be'), fontSize: 14, fontFamily: Fonts.semibold, flexShrink: 1, textAlign: 'right' },
  off: { color: T('#8d8d99'), fontSize: 13, fontFamily: Fonts.semibold, marginTop: 10, marginLeft: 2 },
  hint: { color: T('#8d8d99'), fontSize: 12, fontFamily: Fonts.regular, marginBottom: 8 },
  hint2: { color: T('#8d8d99'), fontSize: 12, lineHeight: 16, fontFamily: Fonts.regular, marginTop: 3 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: 999, borderWidth: 1, borderColor: T('#3a3a44'), paddingVertical: 8, paddingHorizontal: 12, backgroundColor: T('#202026') },
  chipOn: { borderColor: Colors.pop, backgroundColor: T('rgba(255,106,0,0.16)') },
  chipText: { color: T('#b4b4be'), fontSize: 13, fontFamily: Fonts.semibold },
  chipTextOn: { color: Colors.textPrimary },
  colorRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: T('#202026'), borderRadius: 12, paddingHorizontal: 12, marginBottom: 6 },
  swatch: { width: 22, height: 22, borderRadius: 11 },
  swatchEdge: { borderWidth: 1, borderColor: T('#55555f') },
  input: { flex: 1, color: Colors.textPrimary, fontSize: 15, fontFamily: Fonts.semibold, paddingVertical: 11 },
  btn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: T('#34343c'), flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: Colors.textPrimary },
});
