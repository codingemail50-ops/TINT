import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Colors, Fonts, Spacing, BorderRadius, Typography } from '../constants/theme';
import { Portal, useBackClose } from '../utils/overlayPortal';
import { BLOCKABLE_APPS, BLOCKED_APPS_STORAGE_KEY, DEFAULT_BLOCKED_APPS } from '../data/blockableApps';
import { syncScheduleBlocking } from '../utils/scheduleBlocking';

/** The ids of the apps picked for blocking (the one list Work blocks and the timer share). */
export async function loadBlockedAppIds(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(BLOCKED_APPS_STORAGE_KEY);
    const v = raw ? JSON.parse(raw) : DEFAULT_BLOCKED_APPS;
    return Array.isArray(v) ? v.filter((x: unknown): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

// Pick the apps to block: its own full screen, opened from Settings. The list is saved at once and sent to the phone's blocking.
export const BlockedAppsScreen: React.FC<{ onClose: () => void; onChanged?: (ids: string[]) => void }> = ({ onClose, onChanged }) => {
  const [ids, setIds] = useState<string[]>([]);
  useBackClose(onClose);
  useEffect(() => { void loadBlockedAppIds().then(setIds); }, []);
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
    setIds(next);
    onChanged?.(next);
    AsyncStorage.setItem(BLOCKED_APPS_STORAGE_KEY, JSON.stringify(next)).then(() => syncScheduleBlocking()).catch(() => {});
  };
  return (
    <Portal id="blocked-apps">
      <View style={styles.screen} testID="blocked-apps-screen">
        <View style={styles.head}>
          <Pressable onPress={onClose} hitSlop={14} style={styles.back} testID="blocked-apps-close" accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={26} color={Colors.textPrimary} />
          </Pressable>
          <Text style={styles.title}>Blocked apps</Text>
        </View>
        <Text style={styles.sub}>These are blocked in your Work blocks, while you sleep (if that is on) and during the timer.</Text>
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          {BLOCKABLE_APPS.map(a => {
            const on = ids.includes(a.id);
            return (
              <Pressable key={a.id} style={styles.row} onPress={() => toggle(a.id)} testID={`app-${a.id}`} accessibilityRole="switch" accessibilityState={{ checked: on }}>
                <Ionicons name={a.icon} size={22} color={Colors.textPrimary} />
                <Text style={styles.rowText}>{a.label}</Text>
                <Switch value={on} onValueChange={() => toggle(a.id)} trackColor={{ true: Colors.pop, false: Colors.gray[600] }} thumbColor="#ffffff" />
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFillObject, backgroundColor: Colors.background, paddingTop: 54 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, height: 56 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...Typography.displayMedium, fontSize: 30, color: Colors.pop, marginLeft: 4 },
  sub: { ...Typography.bodyMedium, color: Colors.textSecondary, paddingHorizontal: Spacing.xl, marginTop: 6, marginBottom: Spacing.md },
  list: { paddingHorizontal: Spacing.xl, paddingBottom: 60, gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, backgroundColor: Colors.surfaceElevated, borderRadius: BorderRadius.lg, borderWidth: 1, borderColor: Colors.border, paddingVertical: 12, paddingHorizontal: Spacing.md },
  rowText: { flex: 1, fontSize: 16, fontFamily: Fonts.semibold, color: Colors.textPrimary },
});
