import React, { useEffect, useState, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, KeyboardAvoidingView, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Colors, Spacing, BorderRadius, Fonts, TAB_BAR_CLEARANCE, T, STATUS_BAR_STYLE } from '../constants/theme';
import { LeaderboardEntry, LeaderboardPeriod, minsForPeriod, splitLockedIn } from '../data/leaderboard';
import { LeaderboardCard } from '../components/LeaderboardCard';
import { LeaderboardPodium } from '../components/LeaderboardPodium';
import { FriendsPanel } from '../components/FriendsPanel';
import { useLockInRunning } from '../hooks/useLockInRunning';
import { AppState, computeLifetimeConsistency } from '../utils/storage';
import { loadLeaderboard, loadFriendsLeaderboard, CloudLeaderboardRow, isFocusSyncPending } from '../utils/supabaseStorage';
import { loadFocusLog, computeFocusStats, subscribeFocusLog } from '../utils/focusLog';
import { withLockInCredit } from '../utils/lockInCredit';
import { EXAM_TYPES } from '../data/examPresets';

interface Props { appState: AppState; userId?: string }

// 'local' is the internal id (matches the existing friends-scoped query) —
// only the displayed label changed to "Squad", since testers found "Local"
// unclear as a name for "just my friends."
type Scope = 'local' | 'global';
const EXAM_ALL = 'all';

const PERIOD_TABS: { id: LeaderboardPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'overall', label: 'Hall of Fame' },
];

export const LeaderboardScreen: React.FC<Props> = ({ appState, userId }) => {
  const [scope, setScope] = useState<Scope>('global');
  const [period, setPeriod] = useState<LeaderboardPeriod>('today');
  const [rows, setRows] = useState<CloudLeaderboardRow[]>([]);
  const [myFocus, setMyFocus] = useState({ today: 0, week: 0, allTime: 0 });
  const [examFilter, setExamFilter] = useState<string>(EXAM_ALL);

  // Global is the top 100 for the tab being looked at (and the chosen exam),
  // sorted on the server, so a high-hours player is never cut off by a low streak.
  useEffect(() => {
    let current = true;
    const request = scope === 'local'
      ? loadFriendsLeaderboard()
      : loadLeaderboard(period, examFilter === EXAM_ALL ? undefined : examFilter);
    request.then(r => { if (current) setRows(r); });
    return () => { current = false; };
  }, [scope, period, examFilter]);

  // True while the last attempt to send this phone's focus time failed: others
  // are still seeing the older number until the automatic retry succeeds.
  const [syncPending, setSyncPending] = useState(false);
  useEffect(() => { void isFocusSyncPending().then(setSyncPending); }, [rows]);

  useEffect(() => {
    const load = () => { void loadFocusLog().then(async log => setMyFocus(computeFocusStats(await withLockInCredit(log)))); };
    load();
    return subscribeFocusLog(load);        // a session or a tick that lands while this screen is open shows up at once
  }, []);

  // In a 7 Day Lock In right now (this phone knows first; the database agrees a moment later).
  const myLockIn = useLockInRunning();
  const iAmLockedIn = !!myLockIn || rows.some(r => !!userId && r.id === userId && r.lockinActive);

  const user = appState.user;
  const userConsistency = appState.history.length > 0
    ? Math.round(appState.history.reduce((s, h) => s + h.consistency, 0) / appState.history.length)
    : 0;

  // Competing purely on raw focus time doesn't make sense across different
  // exams — this is the current user's own enrolled exam list, used both to
  // decide whether to even show the toggle (no point with just one) and as
  // the set of tabs offered.
  const myExams = (user?.examTypes ?? []) as string[];

  const userEntry: LeaderboardEntry = {
    id: userId ?? 'me',
    name: user?.name ?? 'You',
    streak: appState.streak,
    consistency: userConsistency,
    tasksCompleted: appState.totalTasksCompleted,
    avatar: user?.avatar ?? 'star',
    focusTodayMins: myFocus.today,
    focusWeekMins: myFocus.week,
    focusAllTimeMins: myFocus.allTime,
    isCurrentUser: true,
    exams: myExams,
    lockedIn: iAmLockedIn,
  };

  const entries: LeaderboardEntry[] = useMemo(() => {
    const filteredRows = examFilter === EXAM_ALL ? rows : rows.filter(r => r.exams.includes(examFilter));
    const cloud: LeaderboardEntry[] = filteredRows.map(r => {
      const isMe = !!userId && r.id === userId;
      return {
        id: r.id,
        name: r.name,
        streak: r.streak,
        consistency: r.consistency,
        tasksCompleted: r.tasksCompleted,
        avatar: r.avatar,
        exams: r.exams,
        // For my own row, the local log (just recomputed above) is always
        // at least as fresh as whatever synced to Supabase — syncFocusLog
        // is fire-and-forget with no retry, so the cloud copy can lag
        // behind a session that just finished. Never show myself a stale
        // number when the real one is sitting right here on-device.
        focusTodayMins: isMe ? myFocus.today : r.focusTodayMins,
        focusWeekMins: isMe ? myFocus.week : r.focusWeekMins,
        focusAllTimeMins: isMe ? myFocus.allTime : r.focusAllTimeMins,
        isCurrentUser: isMe,
        lockedIn: isMe ? iAmLockedIn : r.lockinActive,
      };
    });
    const hasUser = cloud.some(e => e.isCurrentUser);
    const withMe = hasUser ? cloud : [...cloud, userEntry];
    // Applies even when the exam filter already scoped the query, so "me"
    // never shows up under a tab I'm not actually enrolled in.
    const all = examFilter === EXAM_ALL ? withMe : withMe.filter(e => !e.isCurrentUser || myExams.includes(examFilter));
    return [...all].sort((a, b) => minsForPeriod(b, period) - minsForPeriod(a, period));
  }, [rows, period, userId, myFocus, examFilter, myExams, iAmLockedIn]);

  // People in a running 7 Day Lock In are listed apart, in the Hall of Fame only.
  const { ranked, lockedIn } = useMemo(() => splitLockedIn(entries, period), [entries, period]);
  const top3 = ranked.slice(0, 3);
  const meIndex = ranked.findIndex(e => e.isCurrentUser);
  const meEntry = meIndex >= 0 ? ranked[meIndex] : null;

  const rest = ranked.slice(3).map((entry, i) => ({ entry, rank: i + 4 })).filter(x => !x.entry.isCurrentUser);

  return (
    <View style={styles.container}>
      <StatusBar style={STATUS_BAR_STYLE} />
      {/* Wraps the whole scroll so the "Add a friend" search box (moved
          right below the scope toggle, close to the top, for the same
          reason) shrinks the visible area instead of just sitting wherever
          the keyboard happens to land on top of it. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Locked In</Text>
        {syncPending && (
          <Text style={styles.syncNote}>
            Your latest focus time has not synced yet. Others still see an older number. TINT will retry on its own.
          </Text>
        )}

        <View style={styles.periodRow}>
          {PERIOD_TABS.map(tab => (
            <TouchableOpacity key={tab.id} onPress={() => setPeriod(tab.id)} activeOpacity={0.7}>
              <Text
                style={[
                  styles.periodTab,
                  tab.id === 'overall' && styles.periodTabHallOfFame,
                  period === tab.id && (tab.id === 'overall' ? styles.periodTabHallOfFameActive : styles.periodTabActive),
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.scopeRow}>
          <TouchableOpacity
            style={[styles.scopeBtn, scope === 'local' && styles.scopeBtnActive]}
            onPress={() => setScope('local')}
            activeOpacity={0.8}
          >
            <Text style={[styles.scopeText, scope === 'local' && styles.scopeTextActive]}>Squad</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.scopeBtn, scope === 'global' && styles.scopeBtnActive]}
            onPress={() => setScope('global')}
            activeOpacity={0.8}
          >
            <Text style={[styles.scopeText, scope === 'global' && styles.scopeTextActive]}>Global</Text>
          </TouchableOpacity>
        </View>

        {/* Friend requests are the app's main USP but used to live only in
            Profile, a screen people rarely open — surfaced here too, right
            where someone looking at their Squad would want to grow it. Kept
            high up (right under the scope toggle) rather than at the
            bottom of the list, so the "Add a friend" field is never far
            enough down the scroll to end up hidden behind the keyboard. */}
        {scope === 'local' && (
          <View style={styles.friendsSection}>
            <FriendsPanel userId={userId} />
          </View>
        )}

        {/* Only worth showing when there's an actual choice to make —
            enrolled in one exam, "compare within my exam" is the whole
            leaderboard already. */}
        {myExams.length > 1 && (
          <View style={styles.examRow}>
            <TouchableOpacity onPress={() => setExamFilter(EXAM_ALL)} activeOpacity={0.7}>
              <Text style={[styles.examTab, examFilter === EXAM_ALL && styles.examTabActive]}>All</Text>
            </TouchableOpacity>
            {myExams.map(exam => (
              <TouchableOpacity key={exam} onPress={() => setExamFilter(exam)} activeOpacity={0.7}>
                <Text style={[styles.examTab, examFilter === exam && styles.examTabActive]}>
                  {EXAM_TYPES.find(e => e.id === exam)?.label ?? exam}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {top3.length > 0 && <LeaderboardPodium top3={top3} period={period} />}

        <View style={styles.listCard}>
          <View style={styles.listHeaderRow}>
            <Text style={styles.listHeaderRank}>#</Text>
            <Text style={styles.listHeaderName}>Player</Text>
            <Text style={styles.listHeaderValue}>Time</Text>
          </View>

          {meEntry && meIndex >= 3 && (
            <LeaderboardCard entry={meEntry} rank={meIndex + 1} period={period} />
          )}

          {rest.map(({ entry, rank }) => (
            <LeaderboardCard key={entry.id} entry={entry} rank={rank} period={period} />
          ))}

          {lockedIn.length > 0 && (
            <View style={styles.lockedHeader}>
              <Text style={styles.lockedHeaderText}>7 Day Lock In</Text>
            </View>
          )}
          {lockedIn.map(entry => (
            <LeaderboardCard key={entry.id} entry={entry} rank={0} period={period} />
          ))}
        </View>

        <View style={{ height: 100 }} />
      </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: Spacing.xl, paddingTop: 56, paddingBottom: TAB_BAR_CLEARANCE },

  title: { fontSize: 32, fontFamily: Fonts.pixel, color: Colors.textPrimary, letterSpacing: 0.5, marginBottom: Spacing.md },

  syncNote: { fontSize: 12, fontFamily: Fonts.regular, color: Colors.textSecondary, marginBottom: Spacing.md },

  periodRow: { flexDirection: 'row', gap: Spacing.lg, marginBottom: Spacing.md },
  periodTab: { fontSize: 12, fontFamily: Fonts.semibold, color: Colors.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' },
  periodTabActive: { color: Colors.textPrimary },
  // "Hall of Fame" (the lifetime/overall tab) reads as a distinct, special
  // caption rather than a third plain tab -- orange in both states, just
  // muted when not selected instead of grey like the other two.
  periodTabHallOfFame: { color: T('rgba(255,106,0,0.55)') },
  periodTabHallOfFameActive: { color: Colors.pop },

  scopeRow: {
    flexDirection: 'row', backgroundColor: Colors.surfaceElevated,
    borderRadius: BorderRadius.full, padding: 4, marginBottom: Spacing.md,
  },
  scopeBtn: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: BorderRadius.full },
  scopeBtnActive: { backgroundColor: Colors.primary },
  scopeText: { fontSize: 13, fontFamily: Fonts.semibold, color: Colors.textSecondary },
  scopeTextActive: { color: Colors.background },

  examRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: Spacing.xl, flexWrap: 'wrap', gap: Spacing.sm },
  examTab: {
    fontSize: 12, fontFamily: Fonts.semibold, color: Colors.textMuted,
    textTransform: 'uppercase', letterSpacing: 0.4,
    paddingVertical: 6, paddingHorizontal: 12, borderRadius: BorderRadius.full,
    borderWidth: 1, borderColor: Colors.border, overflow: 'hidden',
  },
  examTabActive: { color: Colors.pop, borderColor: Colors.pop },

  friendsSection: {
    marginTop: Spacing.md, paddingTop: Spacing.lg, marginBottom: Spacing.lg,
    borderTopWidth: 1, borderTopColor: Colors.border,
  },

  listCard: { marginTop: Spacing.xl },
  listHeaderRow: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    paddingHorizontal: Spacing.md, paddingBottom: Spacing.sm,
    borderBottomWidth: 1, borderBottomColor: Colors.border, marginBottom: Spacing.xs,
  },
  listHeaderRank: { width: 24, fontSize: 11, fontFamily: Fonts.semibold, color: Colors.textMuted, textTransform: 'uppercase' },
  listHeaderName: { flex: 1, fontSize: 11, fontFamily: Fonts.semibold, color: Colors.textMuted, textTransform: 'uppercase' },
  lockedHeader: {
    marginTop: Spacing.lg, paddingTop: Spacing.md, paddingHorizontal: Spacing.md,
    borderTopWidth: 1, borderTopColor: Colors.border, marginBottom: Spacing.xs,
  },
  lockedHeaderText: { fontSize: 11, fontFamily: Fonts.semibold, color: Colors.pop, textTransform: 'uppercase', letterSpacing: 1 },
  listHeaderValue: { fontSize: 11, fontFamily: Fonts.semibold, color: Colors.textMuted, textTransform: 'uppercase' },
});
