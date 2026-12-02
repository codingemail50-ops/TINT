import React, { useEffect, useState, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, KeyboardAvoidingView, Platform, Modal, Pressable } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Colors, Spacing, BorderRadius, Fonts, TAB_BAR_CLEARANCE, STATUS_BAR_STYLE } from '../constants/theme';
import { LeaderboardEntry, LeaderboardPeriod, minsForPeriod, splitLockedIn } from '../data/leaderboard';
import { LeaderboardCard } from '../components/LeaderboardCard';
import { LeaderboardPodium } from '../components/LeaderboardPodium';
import { FriendsPanel } from '../components/FriendsPanel';
import { StatusBarShield } from '../components/StatusBarShield';
import { useLockInRunning } from '../hooks/useLockInRunning';
import { AppState } from '../utils/storage';
import { loadLeaderboard, loadFriendsLeaderboard, CloudLeaderboardRow, isFocusSyncPending } from '../utils/supabaseStorage';
import { loadFocusLog, computeFocusStats, subscribeFocusLog } from '../utils/focusLog';
import { withLockInCredit } from '../utils/lockInCredit';
import { EXAM_TYPES } from '../data/examPresets';

interface Props { appState: AppState; userId?: string }

// 'local' is the internal id of the friends-only list (the screen calls it "Friends"), 'global' is "Everyone".
type Scope = 'local' | 'global';
const EXAM_ALL = 'all';
// Fewer people than this studying your exam: the list starts on everyone, so it never looks empty.
const MIN_EXAM_PEOPLE = 10;

const PERIOD_TABS: { id: LeaderboardPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'overall', label: 'All-time' },
];

export const LeaderboardScreen: React.FC<Props> = ({ appState, userId }) => {
  const myExams = (appState.user?.examTypes ?? []) as string[];
  const [scope, setScope] = useState<Scope>('global');
  const [period, setPeriod] = useState<LeaderboardPeriod>('today');
  const [rows, setRows] = useState<CloudLeaderboardRow[]>([]);
  const [myFocus, setMyFocus] = useState({ today: 0, week: 0, allTime: 0 });
  // Everyone starts on YOUR exam (with two or more exams a chip switches between them), because that is who you compete
  // with. With no exam picked, or too few people in it, it is everyone.
  const [examPick, setExamPick] = useState<string>(myExams[0] ?? EXAM_ALL);
  const [fellBack, setFellBack] = useState(false);
  const [examMenu, setExamMenu] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const examFilter = fellBack || scope === 'local' ? EXAM_ALL : examPick;
  // the exams were changed in the profile: follow them
  useEffect(() => { if (examPick !== EXAM_ALL && !myExams.includes(examPick)) setExamPick(myExams[0] ?? EXAM_ALL); }, [myExams.join('|')]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Global is the top 100 for the tab being looked at (and the chosen exam),
  // sorted on the server, so a high-hours player is never cut off by a low streak.
  useEffect(() => {
    let current = true;
    setLoaded(false);
    (async () => {
      let r: CloudLeaderboardRow[];
      let fell = false;
      if (scope === 'local') r = await loadFriendsLeaderboard();
      else {
        r = await loadLeaderboard(period, examPick === EXAM_ALL ? undefined : examPick);
        if (examPick !== EXAM_ALL && r.length < MIN_EXAM_PEOPLE) { r = await loadLeaderboard(period); fell = true; }
      }
      if (!current) return;
      setFellBack(fell);
      setRows(r);
      setLoaded(true);
    })();
    return () => { current = false; };
  }, [scope, period, examPick]);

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
  // In Friends the cloud list is only friends (it never holds me); any row means there is a friend.
  const hasFriends = scope === 'local' && rows.some(r => !userId || r.id !== userId);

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

        {/* The big choice first: your friends, or everyone. */}
        <View style={styles.scopeRow}>
          <TouchableOpacity style={[styles.scopeBtn, scope === 'local' && styles.scopeBtnActive]} onPress={() => setScope('local')} activeOpacity={0.8} testID="scope-friends">
            <Text style={[styles.scopeText, scope === 'local' && styles.scopeTextActive]}>Friends</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.scopeBtn, scope === 'global' && styles.scopeBtnActive]} onPress={() => setScope('global')} activeOpacity={0.8} testID="scope-everyone">
            <Text style={[styles.scopeText, scope === 'global' && styles.scopeTextActive]}>Everyone</Text>
          </TouchableOpacity>
        </View>

        {/* Then the time: one bar, the chosen one lit, the other two dimmed inside it. */}
        <View style={styles.periodBar}>
          {PERIOD_TABS.map(tab => (
            <TouchableOpacity key={tab.id} style={[styles.periodBtn, period === tab.id && styles.periodBtnActive]} onPress={() => setPeriod(tab.id)} activeOpacity={0.8} testID={`period-${tab.id}`}>
              <Text style={[styles.periodText, period === tab.id && styles.periodTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Two or more exams: one small chip to switch between them (Everyone only). */}
        {scope === 'global' && myExams.length > 1 && (
          <TouchableOpacity style={styles.examChip} onPress={() => setExamMenu(true)} activeOpacity={0.8} testID="exam-chip">
            <Text style={styles.examChipText}>Exam: {examFilter === EXAM_ALL ? 'All' : (EXAM_TYPES.find(e => e.id === examFilter)?.label ?? examFilter)}  ▾</Text>
          </TouchableOpacity>
        )}
        {scope === 'global' && fellBack && (
          <Text style={styles.fewNote}>Few {EXAM_TYPES.find(e => e.id === examPick)?.label ?? 'exam'} people here yet. Showing everyone :)</Text>
        )}

        {/* No friends yet: the way to add one is the first thing you see. */}
        {scope === 'local' && loaded && !hasFriends && <View style={styles.addBlock}><FriendsPanel userId={userId} startOpen /></View>}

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

        {scope === 'local' && hasFriends && <View style={styles.addBlock}><FriendsPanel userId={userId} startOpen={false} /></View>}

        <View style={{ height: 100 }} />
      </ScrollView>

      <Modal visible={examMenu} transparent animationType="fade" onRequestClose={() => setExamMenu(false)}>
        <Pressable style={styles.menuDim} onPress={() => setExamMenu(false)}>
          <View style={styles.menuCard}>
            <Text style={styles.menuTitle}>Show people studying</Text>
            {[...myExams, EXAM_ALL].map(id => (
              <TouchableOpacity key={id} style={styles.menuRow} onPress={() => { setExamPick(id); setExamMenu(false); }} testID={`exam-${id}`}>
                <Text style={[styles.menuText, examPick === id && styles.menuTextOn]}>{id === EXAM_ALL ? 'All exams' : (EXAM_TYPES.find(e => e.id === id)?.label ?? id)}</Text>
                {examPick === id && <Text style={styles.menuText}>✓</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>
      </KeyboardAvoidingView>
      <StatusBarShield />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: Spacing.xl, paddingTop: 56, paddingBottom: TAB_BAR_CLEARANCE },

  title: { fontSize: 32, fontFamily: Fonts.pixel, color: Colors.textPrimary, letterSpacing: 0.5, marginBottom: Spacing.md },

  syncNote: { fontSize: 12, fontFamily: Fonts.regular, color: Colors.textSecondary, marginBottom: Spacing.md },

  scopeRow: {
    flexDirection: 'row', backgroundColor: Colors.surfaceElevated,
    borderRadius: BorderRadius.full, padding: 4, marginBottom: Spacing.sm,
  },
  scopeBtn: { flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: BorderRadius.full },
  scopeBtnActive: { backgroundColor: Colors.primary },
  scopeText: { fontSize: 14, fontFamily: Fonts.semibold, color: Colors.textSecondary },
  scopeTextActive: { color: Colors.background },

  // the period bar: one track, the chosen segment lit in orange, the others quiet
  periodBar: {
    flexDirection: 'row', borderRadius: BorderRadius.full, borderWidth: 1, borderColor: Colors.border,
    padding: 3, marginBottom: Spacing.md,
  },
  periodBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: BorderRadius.full },
  periodBtnActive: { backgroundColor: Colors.pop },
  periodText: { fontSize: 12.5, fontFamily: Fonts.semibold, color: Colors.textMuted },
  periodTextActive: { color: '#000000', fontFamily: Fonts.bold },

  examChip: {
    alignSelf: 'flex-start', borderRadius: BorderRadius.full, borderWidth: 1, borderColor: Colors.border,
    paddingVertical: 6, paddingHorizontal: 14, marginBottom: Spacing.md, backgroundColor: Colors.surfaceElevated,
  },
  examChipText: { fontSize: 12.5, fontFamily: Fonts.semibold, color: Colors.textPrimary },
  fewNote: { fontSize: 12, fontFamily: Fonts.regular, color: Colors.textSecondary, marginBottom: Spacing.md },

  menuDim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  menuCard: { width: '100%', maxWidth: 340, backgroundColor: Colors.surface, borderRadius: BorderRadius.lg, borderWidth: 1, borderColor: Colors.border, padding: Spacing.lg },
  menuTitle: { fontSize: 12, fontFamily: Fonts.semibold, color: Colors.textMuted, letterSpacing: 1, textTransform: 'uppercase', marginBottom: Spacing.sm },
  menuRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14 },
  menuText: { fontSize: 16, fontFamily: Fonts.semibold, color: Colors.textSecondary },
  menuTextOn: { color: Colors.pop },

  addBlock: { marginTop: Spacing.lg, marginBottom: Spacing.sm },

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
