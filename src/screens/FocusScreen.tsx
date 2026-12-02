import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Pressable, Animated, AppState as RNAppState, AppStateStatus } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Colors, Spacing, BorderRadius, Typography, Fonts, T, STATUS_BAR_STYLE } from '../constants/theme';
import { useHaptics } from '../hooks/useHaptics';
import { syncFocusLog, markFocusSyncPending } from '../utils/supabaseStorage';
import { useLockInCreditMins } from '../hooks/useLockInCreditMins';
import { progressAfterSession, currentProgress } from '../utils/dailyProgress';
import { syncProgressAlerts } from '../utils/alerts';
import { FocusLogEntry, loadFocusLog, computeFocusStats, subscribeFocusLog, upsertFocusLogEntry } from '../utils/focusLog';
import { loadDistractionLog, saveDistractionLog } from '../utils/distractionLog';
import { saveActiveSession, loadActiveSession, clearActiveSession } from '../utils/activeFocusSession';
import { useFocusSessionStatus } from '../context/FocusSessionContext';
import { now as devNow } from '../utils/devClock';
import { PixelFlame } from '../components/PixelFlame';
import { BlobDial } from '../components/BlobDial';
import { IS_LIGHT } from '../constants/themeMode';
import { scallopPath } from '../utils/scallopPath';
import {
  openPermissionSettings, getSelfReportedGrants, setSelfReportedGrant, checkPermission,
  isNativeBlockingAvailable, missingBlockingPermissions, startAppBlocking, stopSessionBlocking, setBlockingPaused,
  subscribeFocusNotificationAction, BlockingPermission,
} from '../utils/appBlocking';
import { BLOCKABLE_APPS, DEFAULT_BLOCKED_APPS, BLOCKED_APPS_STORAGE_KEY, packageNamesFor } from '../data/blockableApps';
import { syncScheduleBlocking } from '../utils/scheduleBlocking';
import {
  ensureNotificationPermission, notifySessionComplete, scheduleSessionEndNotification, cancelSessionEndNotification,
} from '../utils/sessionNotifications';
import { usePermissionConsentGate } from '../components/PermissionDisclosure';
import { lockInDay, LOCK_IN_ON_MESSAGE } from '../utils/challenge';
import { useLockInRunning } from '../hooks/useLockInRunning';
import { tintAlert } from '../utils/dialog';

const DEFAULT_DURATION = 25;
const HOLD_MS = 2000;

function formatDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h${m}m`;
}

const FOCUS_APPS = BLOCKABLE_APPS;

const PERMISSIONS: { id: BlockingPermission; label: string; description: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'usageAccess', label: 'Usage Access', description: 'Lets TINT see which app is open right now.', icon: 'bar-chart-outline' },
  { id: 'overlay', label: 'Display over other apps', description: 'Lets TINT show a block screen over the app.', icon: 'layers-outline' },
];

const KEYS = {
  BLOCKED_APPS: BLOCKED_APPS_STORAGE_KEY,
};

// Bigger than it used to be — the running timer is the whole point of this
// screen and should read as the dominant thing on it, not compete with
// anything else for attention.
const BLOB_SIZE = 300;
const BLOB_WRAP = BLOB_SIZE + 24;
const BLOB_R = 108;
const BLOB_AMP = 6;
const BLOB_PATH = scallopPath(BLOB_SIZE / 2, BLOB_SIZE / 2, BLOB_R, 15, BLOB_AMP).d;
const TRACE_SCALLOP = scallopPath(BLOB_SIZE / 2, BLOB_SIZE / 2, BLOB_R + 5, 15, BLOB_AMP);
const TRACE_PATH = TRACE_SCALLOP.d;
const TRACE_LENGTH = TRACE_SCALLOP.length;

// AppNavigator's bottom tab bar is always painted on top of whatever screen
// is showing (it's a sibling rendered after the screen content, not part of
// it), and FocusScreen is never shown without it — a Focus tab session and a
// session started from a Today task both live in the Focus tab. Anything
// anchored to the bottom of this screen needs this much extra clearance or
// the tab bar paints over it.
const TAB_BAR_CLEARANCE = 100;

function formatMMSS(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const HOLD_BG_RANGE = ['hsl(350, 20%, 25%)', 'hsl(350, 80%, 17%)'];
const HOLD_BORDER_RANGE = ['hsl(350, 40%, 45%)', 'hsl(350, 80%, 35%)'];

interface ExternalTask {
  title: string;
  durationMins: number;
  /** Task id, so an app-kill-and-relaunch mid-session can be routed back
   *  to the right task's overlay on Today. */
  id?: string;
}

interface Props {
  userId?: string;
  /** When set, the screen skips the setup phase entirely and auto-starts a
   *  session for this task (used by the Today screen's "tap a task" flow —
   *  the same squiggly-circle Focus UI, just pre-loaded and running; read once
   *  when the screen mounts, so AppNavigator gives each task its own instance). */
  externalTask?: ExternalTask;
  /** Natural completion of an externalTask session — parent marks the task done. */
  onExternalFinish?: (actualSeconds: number) => void;
  /** Leaving an externalTask session — early exit (actualSeconds > 0, not
   *  yet logged by the caller, wasNaturalCompletion=false) or dismissing
   *  the "session complete" screen after a natural finish (already logged,
   *  wasNaturalCompletion=true). */
  onExternalExit?: (actualSeconds: number, wasNaturalCompletion: boolean) => void;
  /** Whether this instance is the on-screen UI right now. When false the
   *  screen stays mounted — so its timer keeps running — but is hidden;
   *  AppNavigator shows the mini-player instead. Defaults to true so
   *  existing single-instance usage is unaffected. */
  visible?: boolean;
  /** Which shared-status slot this instance reports to: 'tab' for a session
   *  started from the Focus tab's own dial, 'task' for one started by tapping
   *  a task on Today. */
  sessionSource?: 'tab' | 'task';
  /** Renders the white minimize chevron in the active topBar next to the
   *  close button (and enables swipe-down), which takes the person back to
   *  the Today list while the session keeps running underneath. */
  onMinimize?: () => void;
  /** Focus tab only: opens the 7 Day Lock In (intro, permissions, solo or
   *  squad) for someone who already has a regular account. The white button
   *  under the stats. Left out for the task-linked instance. */
  onOpenLockIn?: () => void;
}

type Phase = 'setup' | 'active' | 'done';

export const FocusScreen: React.FC<Props> = ({
  userId, externalTask, onExternalFinish, onExternalExit, visible = true, sessionSource = 'tab', onMinimize, onOpenLockIn,
}) => {
  // Is a 7 Day Lock In running on this phone? While it is, the dial and Start
  // button are switched off (one blocker at a time), and the Lock In button
  // changes its wording.
  const runningLockIn = useLockInRunning(!!onOpenLockIn && visible);
  const lockInRunning = !!runningLockIn;
  const lockInDayNo = runningLockIn ? lockInDay(runningLockIn) : null;
  const [phase, setPhase] = useState<Phase>(externalTask ? 'active' : 'setup');
  const [duration, setDuration] = useState(externalTask?.durationMins ?? DEFAULT_DURATION);
  const [timeLeft, setTimeLeft] = useState((externalTask?.durationMins ?? DEFAULT_DURATION) * 60);
  const [paused, setPaused] = useState(false);

  const [blockedApps, setBlockedApps] = useState<string[]>(DEFAULT_BLOCKED_APPS);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [focusLog, setFocusLog] = useState<FocusLogEntry[]>([]);

  const endTimeRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // The id of the signed-in account RIGHT NOW. Several things below (the start-up resume of a session that ended while the app
  // was closed, the timer's tick) run from a copy of the screen made earlier, with the `userId` it had back then: usually still
  // empty on a cold start. A session finished from there was never sent to the leaderboard, and nothing noticed.
  const userIdLive = useRef(userId);
  userIdLive.current = userId;
  /** Sends the focus log to the leaderboard; if there is no account yet, remembers to do it as soon as there is one. */
  const sendToLeaderboard = (log: Parameters<typeof syncFocusLog>[1]) => {
    const id = userIdLive.current;
    if (id) void syncFocusLog(id, log);
    else void markFocusSyncPending();
  };
  const sendToLeaderboardRef = useRef(sendToLeaderboard);
  sendToLeaderboardRef.current = sendToLeaderboard;
  const wasPausedBeforeConfirm = useRef(false);
  // Time the app spent backgrounded while a session was actively running —
  // the one "distracted" signal we can measure honestly without a native
  // module (see distractionLog.ts).
  const distractedSecondsRef = useRef(0);
  const backgroundedAtRef = useRef<number | null>(null);
  // Identifies the log entry belonging to THIS run of the timer — set once
  // whenever a session actually begins (fresh start, external-task
  // auto-start, or resuming one found in storage after the app was killed)
  // and left untouched by pause/resume in between. Lets periodic checkpoints
  // and the session's eventual finish/exit both upsert the SAME entry
  // instead of one appending a duplicate next to the other's.
  const sessionIdRef = useRef('');
  const phaseRef = useRef<Phase>(phase);
  const pausedRef = useRef(paused);
  phaseRef.current = phase;
  pausedRef.current = paused;

  const dialFadeAnim = useRef(new Animated.Value(1)).current;
  const blobEnterAnim = useRef(new Animated.Value(1)).current;
  const { taskComplete, buttonPress } = useHaptics();
  const { requestWithConsent, disclosureModal } = usePermissionConsentGate();
  const { setStatus } = useFocusSessionStatus();
  const bootstrappedRef = useRef(false);

  const holdAnim = useRef(new Animated.Value(0)).current;
  const [holdLabel, setHoldLabel] = useState('Hold to end session');

  const [grants, setGrants] = useState<Record<BlockingPermission, boolean>>({
    usageAccess: false, overlay: false,
  });

  // Prefers the real OS-reported grant state (native Android builds); falls
  // back to the self-reported flag only where the native module isn't
  // linked (web preview, Expo Go, iOS) so that path keeps working unchanged.
  const refreshGrants = useCallback(async () => {
    const selfReported = await getSelfReportedGrants();
    const next = { ...selfReported };
    (['usageAccess', 'overlay'] as BlockingPermission[]).forEach(id => {
      const real = checkPermission(id);
      if (real !== null) next[id] = real;
    });
    setGrants(next);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEYS.BLOCKED_APPS);
        if (raw) setBlockedApps(JSON.parse(raw));
        else await AsyncStorage.setItem(KEYS.BLOCKED_APPS, JSON.stringify(DEFAULT_BLOCKED_APPS));
      } catch {}
      setFocusLog(await loadFocusLog());
      await refreshGrants();
    })();
  }, [refreshGrants]);

  // Today stays mounted alongside this tab now — a task-linked session
  // completed there should update this screen's Today/Week/All-Time stat
  // cards too, even though this instance never wrote that data itself.
  useEffect(() => subscribeFocusLog(() => { loadFocusLog().then(setFocusLog); }), []);

  // Takes the completed duration explicitly rather than reading `duration`
  // from closure — needed because the boot-time resume path (below) may
  // call this before a `setDuration` from the same tick has actually
  // committed, and a stale closure there would silently log the wrong
  // amount of time.
  const finishSession = useCallback(async (completedDurationMins: number) => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    endTimeRef.current = 0;
    setTimeLeft(0);
    setDuration(completedDurationMins);
    setPhase('done');
    await clearActiveSession();
    // Session over. Never ends a running 7 Day Lock In (see appBlocking.ts).
    stopSessionBlocking();

    // Upsert (not append) — this session may already have a real-time
    // checkpoint entry sitting in the log from before it reached this point
    // (see the periodic checkpoint in tick()); this replaces it with the
    // final true value instead of leaving both.
    const updatedLog = await upsertFocusLogEntry(sessionIdRef.current, {
      date: devNow().toDateString(), mins: completedDurationMins, timestamp: devNow().toISOString(),
    });
    setFocusLog(updatedLog);

    // Only worth a notification if the user isn't already looking at the
    // in-app "Session Complete" screen this same call is about to show.
    // The alert is loud and shown even while the app is open. It also says how close
    // today's goal is, and the evening check-in is refreshed with the new total.
    void (async () => {
      const progress = await currentProgress(updatedLog);
      await notifySessionComplete(completedDurationMins, progress);
      if (progress) await syncProgressAlerts(progress.doneMin, progress.goalMin);
    })();

    const distractedMins = distractedSecondsRef.current / 60;
    distractedSecondsRef.current = 0;
    backgroundedAtRef.current = null;
    if (distractedMins > 0) {
      const distractionLog = await loadDistractionLog();
      await saveDistractionLog([...distractionLog, { date: devNow().toDateString(), mins: distractedMins, timestamp: devNow().toISOString() }]);
    }

    await taskComplete();

    sendToLeaderboardRef.current(updatedLog);

    onExternalFinish?.(completedDurationMins * 60);
  }, [userId, taskComplete, onExternalFinish]);

  const tick = useCallback(() => {
    if (endTimeRef.current <= 0) return;
    const remaining = Math.max(0, Math.round((endTimeRef.current - Date.now()) / 1000));
    setTimeLeft(remaining);
    if (remaining <= 0) {
      finishSession(duration);
      return;
    }
    // Real-time safety net: a session that's killed mid-way (process
    // killed, phone dies, force-stopped) and never resumed used to lose
    // 100% of its progress — nothing ever ran finishSession/exitSession to
    // log it. Checkpointing the running total every 30s means at most the
    // last <30s of an unresumed session goes uncredited instead of all of
    // it. Upserts by sessionId, so this just keeps replacing its own entry
    // rather than piling up one every 30 seconds.
    const elapsedSeconds = duration * 60 - remaining;
    if (elapsedSeconds > 0 && elapsedSeconds % 30 === 0) {
      void upsertFocusLogEntry(sessionIdRef.current, {
        date: devNow().toDateString(), mins: elapsedSeconds / 60, timestamp: devNow().toISOString(),
      });
    }
  }, [finishSession, duration]);

  // Runs once on mount: resume a session that was still running when the
  // app got killed (matching this instance's source — 'tab' for the Focus
  // tab's own dial, 'task' for a session started from a Today task), fall
  // back to starting a fresh externalTask session, or do nothing (plain
  // setup screen).
  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    (async () => {
      // Read directly from storage rather than the `blockedApps` state,
      // which loads in a separate effect and may not have committed yet —
      // this runs on the same mount tick.
      let blockedIds: string[] = DEFAULT_BLOCKED_APPS;
      try {
        const raw = await AsyncStorage.getItem(KEYS.BLOCKED_APPS);
        if (raw) blockedIds = JSON.parse(raw);
      } catch {}

      const saved = await loadActiveSession();
      const matches = !!saved && saved.source === sessionSource
        && (sessionSource === 'tab' || saved.taskId === externalTask?.id);

      if (matches && saved) {
        // Same id this session was already checkpointing under before
        // whatever killed the app — so both branches below correct that
        // same log entry instead of leaving it alongside a new one.
        sessionIdRef.current = String(saved.startedAtMs);
        const plannedEnd = saved.startedAtMs + saved.durationMins * 60 * 1000;
        const remaining = Math.max(0, Math.round((plannedEnd - Date.now()) / 1000));
        if (remaining <= 0) {
          endTimeRef.current = 0;
          await finishSession(saved.durationMins);
        } else {
          endTimeRef.current = plannedEnd;
          setDuration(saved.durationMins);
          setTimeLeft(remaining);
          setPaused(false);
          setPhase('active');
          // The native blocker doesn't survive a process kill — re-arm it
          // for whatever's left of this session (e.g. app was force-closed
          // and reopened mid-session).
          startAppBlocking(packageNamesFor(blockedIds), plannedEnd, saved.title, saved.durationMins);
          void progressAfterSession(saved.durationMins, sessionIdRef.current).then(p => scheduleSessionEndNotification(plannedEnd, saved.durationMins, p));
        }
        return;
      }

      if (externalTask) {
        const startedAtMs = Date.now();
        sessionIdRef.current = String(startedAtMs);
        endTimeRef.current = startedAtMs + externalTask.durationMins * 60 * 1000;
        setTimeLeft(externalTask.durationMins * 60);
        setPhase('active');
        void saveActiveSession({
          source: sessionSource, startedAtMs, durationMins: externalTask.durationMins,
          title: externalTask.title, taskId: externalTask.id,
        });
        startAppBlocking(packageNamesFor(blockedIds), endTimeRef.current, externalTask.title, externalTask.durationMins);
        void ensureNotificationPermission();
        void progressAfterSession(externalTask.durationMins, sessionIdRef.current).then(p => scheduleSessionEndNotification(endTimeRef.current, externalTask.durationMins, p));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const next = {
      active: phase === 'active',
      paused,
      timeLeft,
      title: externalTask?.title ?? 'Focus Session',
      source: phase === 'active' ? sessionSource : null,
    };
    setStatus(prev => {
      // Both FocusScreen instances (tab + task) can be mounted at the same
      // time and each runs this effect independently. The tab instance's
      // `visible` prop flips on every ordinary screen switch, which re-fires
      // ITS OWN copy of this effect even while it has no active session --
      // without this guard, that idle instance's "I'm not active" update was
      // unconditionally overwriting the OTHER instance's genuinely active
      // session in the shared context the moment the user changed screens,
      // hiding the mini-player, until the real active instance's own next
      // tick (up to ~1s later) reported itself active again and it flashed
      // back in. Only let an "inactive" update through when it's coming from
      // whichever source currently owns the reported status (or nothing does
      // yet).
      if (!next.active && prev.source !== null && prev.source !== sessionSource) return prev;
      return next;
    });
  }, [phase, paused, timeLeft, externalTask?.title, sessionSource, visible, setStatus]);

  // Separate effect, empty deps, so this only fires on true unmount — not on
  // every tick alongside the effect above. This instance can now actually
  // unmount mid-session (AppNavigator unmounts rather than hides it while
  // the onboarding preview is open), so without this the mini-player could
  // keep showing a frozen, stale "active" status for a screen that's gone.
  // Same ownership guard as above: only actually clear the shared status if
  // this instance was the one that owned it -- an idle instance unmounting
  // must not wipe out the OTHER instance's genuinely active session.
  useEffect(() => () => setStatus(prev => (
    prev.source === sessionSource
      ? { active: false, paused: false, timeLeft: 0, title: '', source: null }
      : prev
  )), [setStatus, sessionSource]);

  useEffect(() => {
    const onChange = (state: AppStateStatus) => {
      if (state === 'active') {
        if (backgroundedAtRef.current !== null) {
          distractedSecondsRef.current += (Date.now() - backgroundedAtRef.current) / 1000;
          backgroundedAtRef.current = null;
        }
        if (endTimeRef.current > 0 && !paused) tick();
        // Coming back from Settings (e.g. after granting Usage Access) —
        // refresh the real permission pills rather than leaving them stale
        // until the next full remount.
        if (phaseRef.current === 'setup') void refreshGrants();
        // Re-arm the native blocker on every return to foreground during a
        // live, unpaused session — not just once on mount. This tab
        // instance never unmounts (see AppNavigator), so the boot-time
        // resume effect above only ever runs once per JS process lifetime;
        // it can't help if only the native BlockingForegroundService gets
        // killed (some OEMs kill background services well before touching
        // the host process) while the app itself, and this screen, survive
        // a quick swipe-away. That left a real gap: reopening TINT right
        // after was a warm resume with nothing left to trigger a re-arm, so
        // the JS timer kept counting down (backed by storage, unaffected)
        // while nothing was actually blocking for the rest of the session —
        // exactly the "close and reopen, blocking gets overridden" report.
        // startBlocking is safe/cheap to call even when the service never
        // stopped, so doing this unconditionally on every foreground return
        // closes the gap regardless of why the service went down.
        if (phaseRef.current === 'active' && !pausedRef.current) {
          void (async () => {
            const saved = await loadActiveSession();
            if (!saved || saved.source !== sessionSource) return;
            const plannedEnd = saved.startedAtMs + saved.durationMins * 60 * 1000;
            if (plannedEnd <= Date.now()) return;
            let blockedIds: string[] = DEFAULT_BLOCKED_APPS;
            try {
              const raw = await AsyncStorage.getItem(KEYS.BLOCKED_APPS);
              if (raw) blockedIds = JSON.parse(raw);
            } catch {}
            startAppBlocking(packageNamesFor(blockedIds), plannedEnd, saved.title, saved.durationMins);
          })();
        }
      } else if (phaseRef.current === 'active' && !pausedRef.current && backgroundedAtRef.current === null) {
        backgroundedAtRef.current = Date.now();
      }
    };
    const sub = RNAppState.addEventListener('change', onChange);
    return () => sub.remove();
  }, [tick, paused, refreshGrants, sessionSource]);

  useEffect(() => {
    if (phase === 'active' && !paused) {
      // Polls 4x/sec rather than exactly once a second. tick() always
      // recomputes the true remaining time from endTimeRef vs Date.now()
      // (never just decrements), so this was never about drift -- it's
      // about a busy JS thread occasionally delaying a callback scheduled
      // for exactly 1000ms past an entire second boundary, which reads as
      // the displayed number skipping straight over it. Polling more often
      // makes that far less likely to happen, with no extra render cost:
      // setTimeLeft bails out on an unchanged value, so this is a no-op
      // render on the 3 out of 4 polls that land within the same second.
      intervalRef.current = setInterval(tick, 250);
      return () => {
        if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
      };
    }
  }, [phase, paused, tick]);

  // mode 'early': hold-to-end mid-session — banks whatever time actually
  // ran as a partial focus-log entry instead of discarding it.
  // mode 'afterDone': just dismissing the "session complete" screen —
  // finishSession() already logged everything, nothing more to save.
  const exitSession = useCallback(async (mode: 'early' | 'afterDone') => {
    if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
    const elapsedSeconds = mode === 'early' ? Math.max(0, duration * 60 - timeLeft) : 0;

    endTimeRef.current = 0;
    setPaused(false);
    setConfirmOpen(false);
    await clearActiveSession();
    // Session left or ended early. Never ends a running 7 Day Lock In.
    stopSessionBlocking();
    void cancelSessionEndNotification();

    if (mode === 'early') {
      const distractedMins = distractedSecondsRef.current / 60;
      if (distractedMins > 0) {
        const distractionLog = await loadDistractionLog();
        await saveDistractionLog([...distractionLog, { date: devNow().toDateString(), mins: distractedMins, timestamp: devNow().toISOString() }]);
      }
      if (elapsedSeconds > 0) {
        // Upsert, same as finishSession — replaces this session's own
        // periodic checkpoint (see tick()) with the final true value.
        const updatedLog = await upsertFocusLogEntry(sessionIdRef.current, {
          date: devNow().toDateString(), mins: elapsedSeconds / 60, timestamp: devNow().toISOString(),
        });
        setFocusLog(updatedLog);
        sendToLeaderboardRef.current(updatedLog);
      }
    }
    distractedSecondsRef.current = 0;
    backgroundedAtRef.current = null;

    if (externalTask) {
      onExternalExit?.(elapsedSeconds, mode === 'afterDone');
      return;
    }
    setTimeLeft(duration * 60);
    setPhase('setup');
    dialFadeAnim.setValue(1);
  }, [duration, timeLeft, userId, externalTask, onExternalExit, dialFadeAnim]);

  // A quick pixel-flicker on the dial, then a cut to the timer, which
  // materializes in with a small scale/fade — reads as the dial
  // "transforming" into the timer rather than a plain screen swap.
  const handleStart = async () => {
    if (lockInRunning) { tintAlert('7 Day Lock In is on', LOCK_IN_ON_MESSAGE); return; }
    // No session without the two blocking permissions. Someone who logged in
    // on a new phone never saw the sign-up screen that asks for them, so the
    // check lives here: Start takes them through the missing one instead.
    const missing = missingBlockingPermissions();
    if (missing.length > 0) {
      await refreshGrants();
      await handleGrantPermission(missing[0]);
      return;
    }
    await buttonPress();
    dialFadeAnim.setValue(1);
    Animated.sequence([
      Animated.timing(dialFadeAnim, { toValue: 0.15, duration: 45, useNativeDriver: true }),
      Animated.timing(dialFadeAnim, { toValue: 1, duration: 45, useNativeDriver: true }),
      Animated.timing(dialFadeAnim, { toValue: 0.15, duration: 45, useNativeDriver: true }),
      Animated.timing(dialFadeAnim, { toValue: 1, duration: 45, useNativeDriver: true }),
      Animated.timing(dialFadeAnim, { toValue: 0.15, duration: 45, useNativeDriver: true }),
      Animated.timing(dialFadeAnim, { toValue: 0, duration: 160, useNativeDriver: true }),
    ]).start(() => {
      const startedAtMs = Date.now();
      sessionIdRef.current = String(startedAtMs);
      endTimeRef.current = startedAtMs + duration * 60 * 1000;
      distractedSecondsRef.current = 0;
      backgroundedAtRef.current = null;
      setTimeLeft(duration * 60);
      setPaused(false);
      setPhase('active');
      void saveActiveSession({ source: sessionSource, startedAtMs, durationMins: duration, title: 'Focus Session' });
      startAppBlocking(packageNamesFor(blockedApps), endTimeRef.current, 'Focus Session', duration);
      void ensureNotificationPermission();
      void progressAfterSession(duration, sessionIdRef.current).then(p => scheduleSessionEndNotification(endTimeRef.current, duration, p));
      blobEnterAnim.setValue(0);
      Animated.timing(blobEnterAnim, { toValue: 1, duration: 320, useNativeDriver: true }).start();
    });
  };

  const handleStartAnother = async () => {
    await buttonPress();
    setTimeLeft(duration * 60);
    setPhase('setup');
    dialFadeAnim.setValue(1);
  };

  const togglePause = () => {
    // Not awaited: buttonPress() dynamically imports expo-haptics and
    // round-trips a native call, and awaiting it here meant the actual
    // pause/resume logic (and the icon flipping between play/pause) waited
    // on that to finish first -- on a thread already busy with the
    // per-second timer re-render, that queued delay is exactly what read
    // as the button being sticky/laggy. Fire the haptic in parallel and
    // apply the state change immediately.
    void buttonPress();
    if (paused) {
      endTimeRef.current = Date.now() + timeLeft * 1000;
      setPaused(false);
      void saveActiveSession({
        source: sessionSource,
        startedAtMs: Date.now() - (duration * 60 - timeLeft) * 1000,
        durationMins: duration,
        title: externalTask?.title ?? 'Focus Session',
        taskId: externalTask?.id,
      });
      setBlockingPaused(false, endTimeRef.current);
      void progressAfterSession(duration, sessionIdRef.current).then(p => scheduleSessionEndNotification(endTimeRef.current, duration, p));
    } else {
      const remaining = Math.max(0, Math.round((endTimeRef.current - Date.now()) / 1000));
      setTimeLeft(remaining);
      setPaused(true);
      // While paused there's no wall-clock end time to resume from — clear
      // the descriptor so an app-kill mid-pause doesn't auto-complete or
      // auto-resume a session that was deliberately paused.
      void clearActiveSession();
      setBlockingPaused(true, endTimeRef.current);
      void cancelSessionEndNotification();
      // Checkpoint right at the pause instant rather than waiting for the
      // next 30s tick — otherwise closing the app during a pause (which
      // clears the resumable descriptor above, by design) could shave up to
      // 30s off what's actually credited. Also sent to the leaderboard right
      // away: the checkpoint alone only lives on this phone, so a paused
      // session whose app was then closed showed nothing for the time already
      // done until some later session finished.
      const elapsedSeconds = duration * 60 - remaining;
      if (elapsedSeconds > 0) {
        void upsertFocusLogEntry(sessionIdRef.current, {
          date: devNow().toDateString(), mins: elapsedSeconds / 60, timestamp: devNow().toISOString(),
        }).then(updatedLog => {
          setFocusLog(updatedLog);
          sendToLeaderboardRef.current(updatedLog);
        });
      }
    }
  };

  const openConfirm = async () => {
    await buttonPress();
    wasPausedBeforeConfirm.current = paused;
    setPaused(true);
    setConfirmOpen(true);
  };

  const closeConfirm = async () => {
    await buttonPress();
    setConfirmOpen(false);
    setPaused(wasPausedBeforeConfirm.current);
  };

  // Refs so the mount-only subscription below always calls the *current*
  // render's togglePause/exitSession (neither is stable across renders —
  // togglePause reads paused/duration/timeLeft directly, and re-subscribing
  // the native event listener on every render would be wasteful).
  const togglePauseRef = useRef(togglePause);
  togglePauseRef.current = togglePause;
  const exitSessionRef = useRef(exitSession);
  exitSessionRef.current = exitSession;

  // Pause/Resume/End tapped on the persistent notification. Both 'pause' and
  // 'resume' just mean "the toggle button was tapped" — togglePause() itself
  // already reads the true current `paused` state and flips it, so there's
  // no need to branch on which label native sent.
  useEffect(() => {
    return subscribeFocusNotificationAction((action) => {
      // Two instances can be mounted (the dial's and a Today task's): only the
      // one actually running a session reacts, so the idle one never pauses,
      // ends or clears anything.
      if (phaseRef.current !== 'active') return;
      if (action === 'end') {
        void exitSessionRef.current('early');
      } else {
        void togglePauseRef.current();
      }
    });
  }, []);

  // Driven by Animated (not per-frame setState) so the color build-up runs
  // on its own timing loop instead of forcing a full component re-render
  // ~60x/second — that churn was resetting the native touch responder
  // mid-hold on-device, cutting the gesture short before HOLD_MS completed.
  const startHold = () => {
    setHoldLabel('Hold to end session');
    holdAnim.setValue(0);
    Animated.timing(holdAnim, {
      toValue: 1,
      duration: HOLD_MS,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) {
        setHoldLabel('Session ended');
        void exitSession('early');
      }
    });
  };

  const cancelHold = () => {
    holdAnim.stopAnimation();
    Animated.timing(holdAnim, { toValue: 0, duration: 150, useNativeDriver: false }).start();
  };

  const toggleBlockedApp = async (id: string) => {
    await buttonPress();
    const updated = blockedApps.includes(id)
      ? blockedApps.filter(a => a !== id)
      : [...blockedApps, id];
    setBlockedApps(updated);
    try { await AsyncStorage.setItem(KEYS.BLOCKED_APPS, JSON.stringify(updated)); } catch {}
    void syncScheduleBlocking();   // the schedule blocks the same apps
  };

  const handleGrantPermission = async (permission: BlockingPermission) => {
    await buttonPress();
    // First time only: explain why before Android Settings opens.
    await requestWithConsent(permission, async () => {
      try {
        await openPermissionSettings(permission);
      } catch {
        tintAlert('Not available', 'This permission can only be granted on an Android build outside Expo Go.');
      }
    });
  };

  const handleToggleGrant = async (permission: BlockingPermission) => {
    await buttonPress();
    // On a real Android build this reflects the OS's actual answer, not
    // something the user can fake by tapping — route the tap to the same
    // "open Settings" action as Grant instead of leaving it a dead tap.
    if (isNativeBlockingAvailable()) {
      await handleGrantPermission(permission);
      return;
    }
    // Expo Go / web preview: there is no real permission to read back, so the
    // toggle is self-reported. Turning it OFF needs no explanation. Turning it
    // ON follows the same steps as the real thing: the toggle stays OFF, the
    // popup explains why, "Enable" opens Android Settings, and only when the
    // user comes back does it flip ON. "Not now" leaves it OFF.
    if (grants[permission]) {
      setGrants(prev => ({ ...prev, [permission]: false }));
      await setSelfReportedGrant(permission, false);
      return;
    }
    await requestWithConsent(permission, async () => {
      try {
        await openPermissionSettings(permission);
      } catch {
        // Not on an Android phone (web preview): nothing to open.
      }
      setGrants(prev => ({ ...prev, [permission]: true }));
      await setSelfReportedGrant(permission, true);
    });
  };

  const stats = computeFocusStats(focusLog);
  // The All-Time card includes 7 Day Lock In credit, like the Hall of Fame.
  const lockInCreditMins = useLockInCreditMins(focusLog);

  // Swipe down (Spotify's full-player-to-mini-player gesture) to jump back
  // to Today while the session keeps running underneath — works for both
  // the Focus tab's own session and a task-linked one, wherever onMinimize
  // is wired up. failOffsetX lets a mostly-horizontal drag fall through to
  // AppNavigator's own tab-swipe gesture instead of being claimed here.
  // activeOffsetY(15) = start only after a 15 point drag DOWN. It was written
  // as [15, 999], but an array is a "dead zone" that must contain 0 (first
  // value 0 or less, second 0 or more): with 15 first, the gesture started on
  // the tiniest finger movement and cancelled every button on this screen
  // (pause, close, minimise) on a real phone. A mouse in a browser never moves
  // between press and release, so a browser test cannot show it.
  const swipeMinimizeGesture = Gesture.Pan()
    .enabled(phase === 'active' && !!onMinimize)
    .activeOffsetY(15)
    .failOffsetX([-30, 30])
    .onEnd(e => {
      'worklet';
      if (e.translationY > 70 && onMinimize) runOnJS(onMinimize)();
    });

  // Read from Android on every render of the setup screen (cheap, and
  // refreshGrants re-renders it when the person comes back from Settings).
  const accessNeeded = phase === 'setup' && !lockInRunning && missingBlockingPermissions().length > 0;

  const totalSeconds = duration * 60;
  const pct = totalSeconds > 0 ? (totalSeconds - timeLeft) / totalSeconds : 0;
  const traceDashoffset = TRACE_LENGTH * (1 - pct);

  return (
    <View style={[styles.container, !visible && styles.hidden]} pointerEvents={visible ? 'auto' : 'none'}>
      <StatusBar style={STATUS_BAR_STYLE} />
      {disclosureModal}

      {phase !== 'active' && (
        <Animated.ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.title}>Focus</Text>
          <Text style={styles.subtitle}>Deep work, distraction-free.</Text>

          {phase === 'setup' && (
            <>
              {/* While a 7 Day Lock In is running the dial and Start button are
                  switched off, with a note saying why. */}
              <View>
                <View pointerEvents={lockInRunning ? 'none' : 'auto'} style={lockInRunning ? styles.dialOff : undefined}>
              <Animated.View style={[styles.dialSection, { opacity: dialFadeAnim }]}>
                  <BlobDial
                    size={BLOB_WRAP}
                    minValue={5}
                    maxValue={1080}
                    step={5}
                    value={duration}
                    onChange={d => { setDuration(d); setTimeLeft(d * 60); }}
                    formatValue={formatDuration}
                    unitLabel="focus"
                  />
                </Animated.View>
                </View>
                {lockInRunning && (
                  <View style={styles.dialOffNote} pointerEvents="none">
                    <Text style={styles.dialOffTitle}>7 Day Lock In is on</Text>
                    <Text style={styles.dialOffBody}>
                      Focus sessions are off until it ends{lockInDayNo ? ` (day ${lockInDayNo} of ${runningLockIn!.days})` : ''}.
                    </Text>
                  </View>
                )}
              </View>

              <TouchableOpacity
                style={[styles.startBtn, lockInRunning && styles.startBtnOff]}
                onPress={handleStart}
                activeOpacity={0.8}
                disabled={lockInRunning}
              >
                <Text style={[styles.startBtnText, lockInRunning && styles.startBtnTextOff]}>
                  {lockInRunning ? 'Off during your 7 Day Lock In' : accessNeeded ? 'Allow access to start' : 'Start Focus Session'}
                </Text>
              </TouchableOpacity>
              {accessNeeded && (
                <Text style={styles.accessHint}>
                  TINT needs Usage access and Display over other apps to block distracting apps. Allow both, then start.
                </Text>
              )}

              <View style={styles.statsRow}>
                <View style={styles.statCard}>
                  <Text style={styles.statValue}>{Math.round(stats.today)}</Text>
                  <Text style={styles.statLabel}>Today</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statValue}>{Math.round(stats.week)}</Text>
                  <Text style={styles.statLabel}>This Week</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statValue}>{Math.round(stats.allTime + lockInCreditMins)}</Text>
                  <Text style={styles.statLabel}>All-Time</Text>
                </View>
              </View>

              {onOpenLockIn && (
                <TouchableOpacity style={styles.lockInBtn} onPress={onOpenLockIn} activeOpacity={0.85}>
                  <Text style={styles.lockInBtnText}>
                    {lockInRunning ? 'Your 7 Day Lock In is running' : 'Try the 7 Day Lock In challenge'}
                  </Text>
                  <Text style={styles.lockInBtnSub}>
                    {lockInRunning ? 'Tap to see how it is going.' : 'No reels. No shorts. 7 days.'}
                  </Text>
                </TouchableOpacity>
              )}

              {/* Managed here, before a session starts, instead of a
                  swipe-up sheet mid-session — deciding what to block is a
                  setup decision, not something to fumble with while
                  already trying to focus. */}
              <View style={styles.appsSection}>
                <Text style={styles.appsTitle}>Blocked Apps</Text>
                <Text style={styles.appsSub}>Stay away from these while a session runs.</Text>

                <Text style={styles.permTitle}>Permissions</Text>
                <Text style={styles.permSub}>Grant these once so blocking can actually work on your phone.</Text>
                {PERMISSIONS.map(perm => (
                  <View key={perm.id} style={styles.permRow}>
                    <Ionicons name={perm.icon} size={20} color={Colors.textPrimary} />
                    <View style={styles.permTextWrap}>
                      <Text style={styles.appName}>{perm.label}</Text>
                      <Text style={styles.permDescription}>{perm.description}</Text>
                    </View>
                    <TouchableOpacity onPress={() => handleGrantPermission(perm.id)} activeOpacity={0.7}>
                      <Text style={styles.permGrantText}>Grant</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => handleToggleGrant(perm.id)} activeOpacity={0.7}>
                      <View style={[styles.appToggle, grants[perm.id] && styles.appToggleOn]}>
                        <View style={[styles.appToggleDot, grants[perm.id] && styles.appToggleDotOn]} />
                      </View>
                    </TouchableOpacity>
                  </View>
                ))}

                <Text style={[styles.permTitle, styles.appsListTitle]}>Apps</Text>
                {FOCUS_APPS.map(app => {
                  const on = blockedApps.includes(app.id);
                  return (
                    <TouchableOpacity
                      key={app.id}
                      style={styles.appRow}
                      onPress={() => toggleBlockedApp(app.id)}
                      activeOpacity={0.7}
                    >
                      <Ionicons name={app.icon} size={20} color={Colors.textPrimary} />
                      <Text style={styles.appName}>{app.label}</Text>
                      <View style={[styles.appToggle, on && styles.appToggleOn]}>
                        <View style={[styles.appToggleDot, on && styles.appToggleDotOn]} />
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}

          {phase === 'done' && (
            <View style={styles.doneWrapper}>
              <PixelFlame size={64} state="static" style={styles.doneIcon} />
              <Text style={styles.doneTitle}>Session Complete!</Text>
              <Text style={styles.doneSub}>{duration} minutes of pure focus.</Text>
              <TouchableOpacity
                style={styles.startBtn}
                onPress={externalTask ? () => void exitSession('afterDone') : handleStartAnother}
                activeOpacity={0.8}
              >
                <Text style={styles.startBtnText}>{externalTask ? 'Back to Today' : 'Start Another'}</Text>
              </TouchableOpacity>
            </View>
          )}
        </Animated.ScrollView>
      )}

      {phase === 'active' && (
        <GestureDetector gesture={swipeMinimizeGesture}>
        <View style={styles.activeScreen}>
          <View style={styles.topBar}>
            <Text style={styles.wordmark}>There is no tomorrow</Text>
            <View style={styles.topBarActions}>
              {onMinimize && (
                <TouchableOpacity style={[styles.closeBtn, styles.minimizeBtn]} onPress={onMinimize} activeOpacity={0.8}>
                  <Ionicons name="chevron-down" size={18} color={FIXED_INK} />
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.closeBtn} onPress={openConfirm} activeOpacity={0.7}>
                <Ionicons name="close" size={16} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Subtle on purpose — the timer itself is what this screen is
              for, this is just context for which task it's tied to. */}
          <Text style={styles.activeTaskLabel} numberOfLines={1}>
            {externalTask?.title ?? 'Focus Session'}
          </Text>

          <View style={styles.hero}>
            <Animated.View style={[
              styles.blobWrap,
              { opacity: blobEnterAnim, transform: [{ scale: blobEnterAnim.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] },
            ]}>
              <Svg width={BLOB_WRAP} height={BLOB_WRAP} viewBox={`0 0 ${BLOB_SIZE} ${BLOB_SIZE}`}>
                <Path d={BLOB_PATH} fill={FIXED_LIGHT} />
                <Path
                  d={TRACE_PATH}
                  fill="none"
                  stroke={Colors.orange.DEFAULT}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeDasharray={TRACE_LENGTH}
                  strokeDashoffset={traceDashoffset}
                />
              </Svg>
              <View style={styles.blobContent}>
                <Text style={styles.blobTime}>{formatMMSS(timeLeft)}</Text>
                <TouchableOpacity style={styles.pauseCircle} onPress={togglePause} activeOpacity={0.75}>
                  <Ionicons name={paused ? 'play' : 'pause'} size={20} color={FIXED_LIGHT} />
                </TouchableOpacity>
              </View>
            </Animated.View>
          </View>
        </View>
        </GestureDetector>
      )}

      {confirmOpen && (
        <Pressable style={StyleSheet.absoluteFillObject} onPress={closeConfirm}>
          <LinearGradient
            colors={[T('rgba(6,6,8,0.2)'), T('rgba(20,4,8,0.55)'), T('rgba(30,4,10,0.92)')]}
            locations={[0, 0.45, 1]}
            style={styles.confirmOverlay}
          >
            <Text style={styles.confirmTimer}>{formatMMSS(timeLeft)}</Text>

            {/* Plain View, not a Pressable — a tap anywhere on this card
                (other than the hold button, which owns its own press
                gesture and wins the touch responder) still bubbles up to
                the full-screen Pressable above and continues the timer. */}
            <View style={styles.confirmSheet}>
              <View style={styles.confirmIcon}>
                <Ionicons name="exit-outline" size={20} color={Colors.danger} />
              </View>
              <Text style={styles.confirmTitle}>Leave early?</Text>
              <Text style={styles.confirmSub}>Don't give up — there's a reason you started this.</Text>

              <AnimatedPressable
                style={[styles.holdBtn, {
                  backgroundColor: holdAnim.interpolate({ inputRange: [0, 1], outputRange: HOLD_BG_RANGE }),
                  borderColor: holdAnim.interpolate({ inputRange: [0, 1], outputRange: HOLD_BORDER_RANGE }),
                }]}
                onPressIn={startHold}
                onPressOut={cancelHold}
              >
                <Text style={styles.holdLabel}>{holdLabel}</Text>
              </AnimatedPressable>

              <Text style={styles.neverMind}>Tap anywhere to continue focusing</Text>
            </View>
          </LinearGradient>
        </Pressable>
      )}

    </View>
  );
};

// The 7 Day Lock In button, the running timer's shape and the minimise button are near-white with dark text in dark mode
// and dark grey with light text in light mode (like the dial). Fixed pairs, not the theme's greys, which flipped on one
// side only and left the text unreadable (2 Dec).
const FIXED_LIGHT = IS_LIGHT ? '#292929' : '#F5F5F5';     // the surface
const FIXED_INK = IS_LIGHT ? '#F5F5F5' : '#1A1A1A';       // what is drawn on it
const FIXED_SUB = IS_LIGHT ? '#A5A5A5' : '#767676';

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  hidden: { display: 'none' },
  // Bottom padding needs to clear the persistent tab bar (see
  // TAB_BAR_CLEARANCE) — the blocked-apps list sits at the very bottom of
  // this scroll content, and Spacing.xxxl alone left its last rows hidden
  // behind the tab bar on a real device.
  scrollContent: { paddingHorizontal: Spacing.xl, paddingTop: 56, paddingBottom: Spacing.xxxl + TAB_BAR_CLEARANCE },

  title: { ...Typography.displayMedium, color: Colors.textPrimary },
  subtitle: { ...Typography.bodyMedium, color: Colors.textSecondary, marginTop: 4, marginBottom: Spacing.xl },

  dialSection: { alignItems: 'center', marginBottom: Spacing.lg },
  dialOff: { opacity: 0.2 },
  dialOffNote: { position: 'absolute', top: 0, bottom: Spacing.lg, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.xl, gap: 6 },
  dialOffTitle: { ...Typography.headlineSmall, color: Colors.textPrimary, fontSize: 20, textAlign: 'center' },
  dialOffBody: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.textSecondary, textAlign: 'center' },
  startBtnOff: { backgroundColor: Colors.surfaceElevated },
  startBtnTextOff: { color: Colors.textMuted },

  startBtn: {
    backgroundColor: Colors.pop,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    marginBottom: Spacing.xl,
  },
  startBtnText: { ...Typography.headlineSmall, color: Colors.background, fontSize: 16 },
  // Sits just under the Start button: pulled up into the gap that button's own
  // bottom margin leaves, then given the same gap below.
  accessHint: {
    fontFamily: Fonts.medium, fontSize: 12.5, color: Colors.pop, textAlign: 'center',
    marginTop: -Spacing.lg, marginBottom: Spacing.xl,
  },

  // The one white block in the app, so it stands out from the orange start
  // button and the grey stats above it.
  lockInBtn: {
    backgroundColor: FIXED_LIGHT,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.lg,
    alignItems: 'center',
    gap: 2,
    marginTop: Spacing.md,
  },
  lockInBtnText: { ...Typography.headlineSmall, color: FIXED_INK, fontSize: 16, textAlign: 'center' },
  lockInBtnSub: { fontFamily: Fonts.medium, fontSize: 12, color: FIXED_SUB, textAlign: 'center' },

  statsRow: { flexDirection: 'row', gap: Spacing.sm },
  statCard: {
    flex: 1,
    backgroundColor: Colors.surfaceElevated,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    gap: 4,
  },
  statValue: { ...Typography.headlineLarge, color: Colors.primary },
  statLabel: { ...Typography.labelSmall, color: Colors.textSecondary },

  // ── Active phase ──────────────────────────────────────────────────────────
  activeScreen: { flex: 1, paddingTop: 56, paddingHorizontal: Spacing.lg },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  topBarActions: { flexDirection: 'row', gap: Spacing.sm },
  wordmark: {
    fontFamily: Fonts.pixel, fontSize: 19, color: Colors.gray[400],
    letterSpacing: 0.5, textTransform: 'uppercase',
  },
  closeBtn: {
    width: 34, height: 34, borderRadius: BorderRadius.sm,
    borderWidth: 1, borderColor: Colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  // The minimise (down arrow) button is solid white so it reads as the way
  // back to the task list; the close (X) next to it stays grey.
  minimizeBtn: { backgroundColor: FIXED_LIGHT, borderColor: FIXED_LIGHT },

  // Deliberately quiet — the timer below is the focal point, this is just
  // context for which task it's tied to.
  activeTaskLabel: {
    fontSize: 12.5, fontFamily: Fonts.medium, color: Colors.textMuted,
    textAlign: 'center', marginTop: Spacing.md, textTransform: 'uppercase', letterSpacing: 0.5,
  },

  hero: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  blobWrap: { width: BLOB_WRAP, height: BLOB_WRAP, alignItems: 'center', justifyContent: 'center' },
  blobContent: { position: 'absolute', alignItems: 'center', justifyContent: 'center', gap: 4 },
  blobTime: { fontFamily: Fonts.pixel, fontSize: 64, color: FIXED_INK, letterSpacing: 0, marginBottom: 14 },
  pauseCircle: {
    width: 50, height: 50, borderRadius: 25,
    backgroundColor: FIXED_INK, alignItems: 'center', justifyContent: 'center',
  },

  // ── Hold-to-end confirm overlay ──────────────────────────────────────────
  confirmOverlay: { flex: 1, justifyContent: 'flex-end' },
  confirmTimer: {
    position: 'absolute', top: 130, left: 0, right: 0, textAlign: 'center',
    fontFamily: Fonts.pixel, fontSize: 58, color: T('rgba(255,255,255,0.5)'),
  },
  confirmSheet: {
    backgroundColor: T('rgba(20,6,10,0.75)'),
    borderTopLeftRadius: BorderRadius.xl, borderTopRightRadius: BorderRadius.xl,
    borderTopWidth: 1, borderTopColor: T('rgba(240,89,107,0.3)'),
    paddingHorizontal: 26, paddingTop: 28, paddingBottom: 34 + TAB_BAR_CLEARANCE,
    alignItems: 'center',
  },
  confirmIcon: {
    width: 46, height: 46, borderRadius: 23,
    borderWidth: 1.5, borderColor: Colors.danger,
    alignItems: 'center', justifyContent: 'center', marginBottom: 16,
  },
  confirmTitle: { fontSize: 18, fontFamily: Fonts.bold, color: Colors.textPrimary, marginBottom: 6 },
  confirmSub: { fontSize: 13, color: Colors.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 22, fontFamily: Fonts.regular },
  holdBtn: {
    width: '100%', paddingVertical: 15, borderRadius: BorderRadius.full,
    borderWidth: 1.5, alignItems: 'center',
  },
  holdLabel: { fontFamily: Fonts.retro, fontSize: 16, letterSpacing: 0.5, color: Colors.textPrimary },
  neverMind: { fontSize: 13, color: Colors.textSecondary, marginTop: 14, fontFamily: Fonts.regular },

  // ── Done phase ────────────────────────────────────────────────────────────
  doneWrapper: { alignItems: 'center', paddingVertical: Spacing.xxl, gap: Spacing.sm },
  doneIcon: { marginBottom: Spacing.sm },
  doneTitle: { ...Typography.headlineLarge, color: Colors.textPrimary },
  doneSub: { ...Typography.bodyMedium, color: Colors.textSecondary, marginBottom: Spacing.lg },

  // ── Blocked apps (setup phase, not a mid-session sheet anymore) ──────────
  appsSection: {
    backgroundColor: Colors.surfaceElevated,
    borderRadius: BorderRadius.lg,
    borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6,
    marginTop: Spacing.xl,
  },
  appsTitle: { fontSize: 17, fontFamily: Fonts.bold, color: Colors.textPrimary, marginBottom: 4 },
  appsSub: { fontSize: 12.5, color: Colors.textSecondary, marginBottom: 18, fontFamily: Fonts.regular },
  permTitle: { fontSize: 12.5, fontFamily: Fonts.bold, color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  appsListTitle: { marginTop: 16 },
  permSub: { fontSize: 12, color: Colors.textSecondary, marginBottom: 10, fontFamily: Fonts.regular },
  permRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  permTextWrap: { flex: 1 },
  permDescription: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 2, fontFamily: Fonts.regular },
  permGrantText: { color: Colors.primary, fontSize: 13.5, fontFamily: Fonts.semibold, marginRight: 2 },
  appRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  appName: { flex: 1, fontSize: 14.5, color: Colors.textPrimary, fontFamily: Fonts.regular },
  appToggle: { width: 40, height: 24, borderRadius: 12, backgroundColor: Colors.border, justifyContent: 'center' },
  appToggleOn: { backgroundColor: Colors.pop },
  appToggleDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: Colors.textPrimary, marginLeft: 3 },
  appToggleDotOn: { marginLeft: 19, backgroundColor: Colors.background },
});
