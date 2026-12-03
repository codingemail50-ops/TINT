import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Animated, Modal, KeyboardAvoidingView,
  Platform, TouchableWithoutFeedback, Keyboard,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, BorderRadius, Typography, Fonts, TAB_BAR_CLEARANCE, T, STATUS_BAR_STYLE } from '../constants/theme';
import { Task, getCombinedPreset, ExamType } from '../data/examPresets';
import { StorageService, AppState } from '../utils/storage';
import { TaskItem } from '../components/TaskItem';
import { DurationSlider } from '../components/DurationSlider';
import { FlameBadge } from '../components/FlameBadge';
import { Bonfire } from '../components/Bonfire';
import { Confetti } from '../components/Confetti';
import { ExamCountdowns } from '../components/ExamCountdowns';
import { useHaptics } from '../hooks/useHaptics';
import { countIncomingRequests } from '../utils/supabaseStorage';
import { FocusLogEntry, loadFocusLog, computeFocusStats, subscribeFocusLog, loadBestFlameMins, saveBestFlameMins } from '../utils/focusLog';
import { loadActiveSession } from '../utils/activeFocusSession';
import { isLockInRunning, loadLocalChallenge, LOCK_IN_ON_MESSAGE } from '../utils/challenge';
import { tintAlert } from '../utils/dialog';
import { SchedulePanel, PEEK_HEIGHT } from '../components/schedule/SchedulePanel';
import { examMarks } from '../schedule/exams.ts';
import { now as devNow, subscribeDevClock } from '../utils/devClock';
import { focusStreakDays } from '../schedule/focusStreak';
import { importScheduleFocus } from '../utils/scheduleFocus';

const CATEGORIES = [
  'Study', 'Practice', 'Revision', 'Reading', 'Writing',
  'Drawing', 'Design', 'Mathematics', 'Physics', 'Chemistry', 'Other',
];

function formatHrsMins(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

// ── Main Screen ───────────────────────────────────────────────────────────────
interface Props {
  appState: AppState;
  onStateChange: (s: AppState) => void;
  userId?: string;
  onNavigateProfile: () => void;
  /** Whether Today is the tab on screen. It stays mounted when hidden, so
   *  this is how it knows when to play a celebration it was owed. */
  visible?: boolean;
  /** The task whose focus timer is running on the Focus tab: kept out of the
   *  lists and locked while it runs. */
  runningTaskId?: string | null;
  /** Tapping an unfinished task: AppNavigator starts its timer on the Focus tab. */
  onStartTask: (task: RunningTask) => void;
  /** The app was reopened while a task's timer was still running: put that
   *  task's timer back on the Focus tab (no navigation). */
  onResumeTask: (task: RunningTask) => void;
  /** Set by AppNavigator when a task's timer ran to the end: mark it done. */
  taskDone?: { id: string; n: number } | null;
}

export interface RunningTask { id: string; title: string; durationMins: number }

// The Today tab shows the schedule instead of the task list (see SchedulePanel).
const SCHEDULE_REPLACES_TASKS = true;

export const TodoScreen: React.FC<Props> = ({
  appState, onStateChange, userId, onNavigateProfile,
  visible = true, runningTaskId = null, onStartTask, onResumeTask, taskDone = null,
}) => {
  const [containerH, setContainerH] = useState(0);
  const [tasks, setTasks]           = useState<Task[]>([]);
  const [todayStr, setTodayStr]     = useState(() => devNow().toDateString());
  const [selectedDate, setSelectedDate] = useState(() => devNow().toDateString());
  const [focusLog, setFocusLog] = useState<FocusLogEntry[]>([]);
  // Highest single-day focus total ever reached — the home flame's
  // carry-over floor (see Bonfire.tsx). Bumped up (and persisted) whenever
  // today's total sets a new record, never lowered.
  const [bestFlameMins, setBestFlameMins] = useState(0);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);

  // Polled rather than pushed — there's no realtime subscription for
  // friend_requests, so this is what makes a request sent from another
  // device show up as a badge on the avatar without having to already be
  // on the Profile screen to notice it.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const poll = () => { void countIncomingRequests(userId).then(n => { if (!cancelled) setPendingRequestCount(n); }); };
    poll();
    const interval = setInterval(poll, 45000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [userId]);

  // Tapping an incomplete task starts its timer on the Focus tab (the same
  // squiggly-circle UI, pre-loaded with that task), while this list stays here
  // as an ordinary tab. AppNavigator owns that session; this screen only gets
  // told which task is running (runningTaskId) and when it finished (taskDone).
  const timerTaskId = runningTaskId;

  // Add task modal
  const [showAddModal, setShowAddModal]     = useState(false);
  const [newTaskTitle, setNewTaskTitle]     = useState('');
  const [newTaskDuration, setNewTaskDuration] = useState(60);
  const [newTaskCategory, setNewTaskCategory] = useState('Study');
  const [newTaskRepeat, setNewTaskRepeat]   = useState(false);
  const [newTaskPriority, setNewTaskPriority] = useState(false);

  // Edit task modal (opened from the pencil icon, see revealedTaskId below)
  // — title, duration, repeat daily (your own tasks), priority
  const [editingTask, setEditingTask]     = useState<Task | null>(null);
  const [editTitle, setEditTitle]         = useState('');
  const [editDuration, setEditDuration]   = useState(60);
  const [editRepeat, setEditRepeat]       = useState(false);
  const [editPriority, setEditPriority]   = useState(false);
  // Which task's pencil/cross action icons are showing right now (long
  // press reveals them; at most one task at a time).
  const [revealedTaskId, setRevealedTaskId] = useState<string | null>(null);

  // Celebration
  const [confettiVisible, setConfettiVisible] = useState(false);
  const [trophyVisible, setTrophyVisible]   = useState(false);
  const trophyAnim = useRef(new Animated.Value(0)).current;
  // A finished task's celebration that is waiting for this tab to be on screen.
  const [owedCelebration, setOwedCelebration] = useState<{ allDone: boolean } | null>(null);

  const { taskComplete, allComplete, buttonPress } = useHaptics();

  const user        = appState.user;
  const examTypes   = (user?.examTypes ?? []) as ExamType[];
  // exam days for the schedule's month view (the exams picked at sign-up, and the person's own exam)
  const scheduleExams = useMemo(() => examMarks(user?.examTypes, user?.customExam), [user?.examTypes, user?.customExam]);

  // Load today's tasks — a custom exam (from "Other") seeds the day the same
  // way a preset does, just from user-typed tasks instead of BASE_TASKS.
  // Pulled out to a named function so it can also re-run when the dev-mode
  // day-skip tool advances the clock (see devClock.ts) — screens stay
  // mounted across tab switches now, so nothing else would trigger a refetch.
  const refreshDay = useCallback(async () => {
    let loadedTasks: Task[];
    const saved = await StorageService.getTodayTasks();
    if (saved) {
      loadedTasks = saved;
    } else {
      // seedTasks reapplies what the user set on these tasks before (high
      // priority) and adds back their repeating custom ones — without it a
      // new calendar day hands them a pristine preset and silently throws
      // both away.
      loadedTasks = await StorageService.seedTasks(
        user?.customExam
          ? user.customExam.tasks.map((t, i) => ({
              id: `custom-${i}`, title: t.title, duration: t.duration,
              category: user.customExam!.name, completed: false,
            }))
          : getCombinedPreset(examTypes, user?.classTwelveStream).map(t => ({ ...t, completed: false })),
      );
      await StorageService.saveTodayTasks(loadedTasks);
    }
    setTasks(loadedTasks);

    // A task-linked session was still running when the app process got
    // killed — hand it back to AppNavigator so the Focus tab gets its timer
    // again and FocusScreen's own boot-resume logic (see
    // activeFocusSession.ts) can pick the timing back up.
    const active = await loadActiveSession();
    if (active?.source === 'task' && active.taskId) {
      const stillPending = loadedTasks.find(t => t.id === active.taskId && !t.completed);
      if (stillPending) onResumeTask({ id: stillPending.id, title: stillPending.title, durationMins: stillPending.duration });
    }

    setFocusLog(await loadFocusLog());
  }, [user, examTypes]);

  useEffect(() => { void refreshDay(); }, []);

  // Exam type changed in Profile/settings — regenerate the preset-derived
  // portion of today's tasks right away instead of leaving today's list
  // stale until the next calendar day (refreshDay above only ever seeds an
  // empty day, it doesn't react to an exam changing mid-day). Custom
  // (user-typed) tasks are untouched — only the exam-generated ones get
  // swapped for a fresh set matching the new exam(s). Sorted for the
  // signature comparison only, so re-toggling the same exams in a
  // different order isn't mistaken for a real change. Stream is included
  // too — switching from Science to Commerce with Class 12 still the only
  // exam selected is a real change even though examTypes itself doesn't move.
  const examSignature = [...examTypes].sort().join(',') + '|' + (user?.customExam?.name ?? '') + '|' + (user?.classTwelveStream ?? '');
  const prevExamSignatureRef = useRef(examSignature);
  useEffect(() => {
    if (prevExamSignatureRef.current === examSignature) return;
    prevExamSignatureRef.current = examSignature;
    void (async () => {
      const base = user?.customExam
        ? user.customExam.tasks.map((t, i) => ({
            id: `custom-${i}`, title: t.title, duration: t.duration,
            category: user.customExam!.name, completed: false,
          }))
        : getCombinedPreset(examTypes, user?.classTwelveStream).map(t => ({ ...t, completed: false }));
      // Same reapplication as a fresh day: swapping exams shouldn't quietly
      // clear the priorities they set on whatever carries over.
      const freshPreset = await StorageService.seedTasks(base);
      setTasks(prev => {
        const seen = new Set(freshPreset.map(t => t.id));
        const keepCustom = prev.filter(t => t.isCustom && !seen.has(t.id));
        const updated = [...freshPreset, ...keepCustom];
        void StorageService.saveTodayTasks(updated);
        return updated;
      });
    })();
  }, [examSignature]);

  useEffect(() => subscribeDevClock(() => {
    const newToday = devNow().toDateString();
    setSelectedDate(prev => (prev === todayStr ? newToday : prev));
    setTodayStr(newToday);
    void refreshDay();
  }), [todayStr, refreshDay]);

  // The Focus tab stays mounted alongside Today now, and logs sessions of
  // its own — without this, a standalone (non-task-linked) session
  // completed there would show up in Insights (which reloads every visit)
  // but never update Today's flame or total.
  useEffect(() => subscribeFocusLog(() => { loadFocusLog().then(setFocusLog); }), []);
  useEffect(() => { loadBestFlameMins().then(setBestFlameMins); }, []);

  const viewingPast = selectedDate !== todayStr;
  const pastRecord  = viewingPast
    ? appState.history.find(h => h.date === selectedDate)
    : null;
  const displayTasks = viewingPast ? (pastRecord?.tasks ?? []) : tasks;
  const priorityGroup = displayTasks.filter(t => !t.completed && t.id !== timerTaskId && t.priority === 'high');
  const todoGroup = displayTasks.filter(t => !t.completed && t.id !== timerTaskId && t.priority !== 'high');
  const doneGroup = displayTasks.filter(t => t.completed);
  // "Keep updating": while this screen is on view, Work block time is added to the log every 20 seconds (the log tells the
  // number below, the flame and the leaderboard), and a running timer already writes its own minutes as it goes.
  useEffect(() => {
    if (!visible) return;
    const tickNow = () => { void importScheduleFocus(); };
    tickNow();
    const id = setInterval(tickNow, 20_000);
    return () => clearInterval(id);
  }, [visible]);

  const focusTodayExact = computeFocusStats(focusLog).today;
  const flameStreak = focusStreakDays(focusLog, devNow());          // days in a row with 30+ minutes; only the flame uses it
  const focusAllMins = Math.round(computeFocusStats(focusLog).allTime);     // everything focused with TINT, from your own log

  // Today setting a new personal-best total is what pushes the flame's
  // carry-over floor up for good — this only ever raises bestFlameMins,
  // never lowers it.
  useEffect(() => {
    if (focusTodayExact > bestFlameMins) {
      setBestFlameMins(focusTodayExact);
      void saveBestFlameMins(focusTodayExact);
    }
  }, [focusTodayExact, bestFlameMins]);

  const completedCount = displayTasks.filter(t => t.completed).length;
  const totalCount     = displayTasks.length;

  // ── Task completion (shared by instant un-toggle and timer completion) ───────
  // `celebrateLater`: the task was finished while this tab was hidden (its
  // timer ran out on the Focus tab), so the confetti and the "Day Complete!"
  // trophy wait until the person is back here instead of playing unseen.
  const applyCompletion = useCallback(async (id: string, completed: boolean, celebrateLater = false) => {
    const updated = tasks.map(t =>
      t.id === id ? { ...t, completed, completedAt: completed ? devNow().toISOString() : undefined } : t
    );
    setTasks(updated);
    await StorageService.saveTodayTasks(updated);

    if (completed) {
      await taskComplete();
      const allDone = updated.length > 0 && updated.filter(t => t.completed).length === updated.length;
      if (celebrateLater) {
        setOwedCelebration({ allDone });
      } else {
        setConfettiVisible(true);
        if (allDone) setTimeout(() => triggerTrophy(), 1200);
      }
    }

    const newState = await StorageService.recordDayCompletion(updated);
    onStateChange(newState);
  }, [tasks]);

  // ── Per-task countdown timer ──────────────────────────────────────────────────
  // Natural completion of a task-linked Focus session (AppNavigator bumps
  // `taskDone`) — mark the task done. The focus minutes themselves are NOT
  // logged here: FocusScreen's own finishSession() already appended this exact
  // session to the focus log and synced it before reporting the finish —
  // logging it again here was double-counting every task-linked session's time
  // on the leaderboard (a session that ran twice as long as it should've).
  // The "Session Complete!" screen stays on the Focus tab until the person
  // leaves it; the task shows as done here straight away.
  useEffect(() => {
    if (taskDone) void applyCompletion(taskDone.id, true, !visible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskDone]);

  const handleTaskPress = useCallback((id: string) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return;

    if (task.completed) {
      void applyCompletion(id, false);
      return;
    }
    buttonPress();
    // One blocker at a time: no task timer while a 7 Day Lock In is running.
    // (AppNavigator does the other checks: one focus session at a time, and
    // the blocking permissions.)
    void (async () => {
      const local = await loadLocalChallenge().catch(() => null);
      if (isLockInRunning(local)) { tintAlert('7 Day Lock In is on', LOCK_IN_ON_MESSAGE); return; }
      onStartTask({ id: task.id, title: task.title, durationMins: task.duration });
    })();
  }, [tasks, applyCompletion, onStartTask]);

  const triggerTrophy = async () => {
    await allComplete();
    setTrophyVisible(true);
    Animated.sequence([
      Animated.spring(trophyAnim, { toValue: 1, tension: 70, friction: 8, useNativeDriver: true }),
      Animated.delay(3000),
      Animated.timing(trophyAnim, { toValue: 0, duration: 400, useNativeDriver: true }),
    ]).start(() => setTrophyVisible(false));
  };

  // A task finished while this tab was hidden: celebrate now that it is back.
  useEffect(() => {
    if (!owedCelebration || !visible) return;
    setOwedCelebration(null);
    setConfettiVisible(true);
    if (owedCelebration.allDone) setTimeout(() => triggerTrophy(), 1200);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owedCelebration, visible]);

  // ── Delete task ──────────────────────────────────────────────────────────────
  const handleDelete = useCallback(async (id: string) => {
    const updated = tasks.filter(t => t.id !== id);
    setTasks(updated);
    await StorageService.saveTodayTasks(updated);
    setRevealedTaskId(prev => (prev === id ? null : prev));
    buttonPress();
  }, [tasks]);

  // ── Toggle High Priority (double-tap on the task itself) ────────────────
  const handleTogglePriority = useCallback(async (id: string) => {
    const updated = tasks.map(t => (t.id === id ? { ...t, priority: t.priority === 'high' ? undefined : 'high' as const } : t));
    setTasks(updated);
    await StorageService.saveTodayTasks(updated);
    buttonPress();
  }, [tasks]);

  // ── Add task ─────────────────────────────────────────────────────────────────
  const handleAddTask = async () => {
    if (!newTaskTitle.trim()) return;
    const newTask: Task = {
      id: `custom-${Date.now()}`,
      title: newTaskTitle.trim(),
      duration: newTaskDuration,
      category: newTaskCategory,
      isCustom: true,
      completed: false,
      repeat: newTaskRepeat,
      priority: newTaskPriority ? 'high' : undefined,
    };
    const updated = [...tasks, newTask];
    setTasks(updated);
    await StorageService.saveTodayTasks(updated);
    setNewTaskTitle('');
    setNewTaskDuration(60);
    setNewTaskCategory('Study');
    setNewTaskRepeat(false);
    setNewTaskPriority(false);
    setShowAddModal(false);
    buttonPress();
  };

  // ── Long press reveals pencil/cross icons on the task itself ──────────────────
  const handleLongPress = (id: string) => {
    if (id === timerTaskId) return; // locked in once a timer is running
    setRevealedTaskId(id);
    buttonPress();
  };

  // Pencil icon — opens the actual edit modal (title/duration/repeat/priority),
  // now one step removed from long-press itself rather than triggered
  // directly by it.
  const handleEditTask = (id: string) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return;
    setRevealedTaskId(null);
    setEditingTask(task);
    setEditTitle(task.title);
    setEditDuration(task.duration);
    setEditRepeat(!!task.repeat);
    setEditPriority(task.priority === 'high');
    buttonPress();
  };

  const handleSaveTaskEdit = async () => {
    if (!editingTask || !editTitle.trim()) return;
    const updated = tasks.map(t =>
      t.id === editingTask.id
        ? {
            ...t, title: editTitle.trim(), duration: editDuration,
            // Only a task the user added can repeat; the exam's own tasks come back every day anyway.
            repeat: t.isCustom ? editRepeat : t.repeat,
            priority: editPriority ? ('high' as const) : undefined,
          }
        : t
    );
    setTasks(updated);
    await StorageService.saveTodayTasks(updated);
    setEditingTask(null);
    buttonPress();
  };

  // Long-press's edit modal is the one reliably-discoverable place to remove
  // a task — the swipe-to-delete gesture only ever worked for custom tasks,
  // leaving no way at all to remove a preset one. This works for any task.
  const handleDeleteEditingTask = async () => {
    if (!editingTask) return;
    await handleDelete(editingTask.id);
    setEditingTask(null);
  };


  return (
    <View style={styles.container} onLayout={e => setContainerH(e.nativeEvent.layout.height)}>
      <StatusBar style={STATUS_BAR_STYLE} />

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.tagline}>THERE IS</Text>
            <Text style={styles.tagline}>NO TOMORROW</Text>
          </View>
          <FlameBadge
            size={58}
            onPress={onNavigateProfile}
            avatar={appState.user?.avatar}
            showNotificationDot={pendingRequestCount > 0}
          />
        </View>
      </View>

      {/* ── Task list ──────────────────────────────────────────────────────── */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {!viewingPast && (
          <>
            {/* Fire — the hero, like Opal's crystal. Grows through discrete
                stages with today's focus progress; color tier escalates
                with streak. */}
            <TouchableOpacity style={styles.heroFlame} onPress={onNavigateProfile} activeOpacity={0.85}>
              <Bonfire
                todayMins={focusTodayExact}
                bestMins={bestFlameMins}
                streak={flameStreak}
                maxHeight={160}
              />
            </TouchableOpacity>

            {/* Everything focused with TINT, so every visit shows how much the app has done for you; today's number
                sits under it. (This replaced the Focused / Distracted pills: too much analytics on one screen.) */}
            <TouchableOpacity style={styles.totalBlock} onPress={onNavigateProfile} activeOpacity={0.85} testID="total-focus" accessibilityRole="button" accessibilityLabel={`Focused with TINT, ${formatHrsMins(focusAllMins)}`}>
              <Text style={styles.totalLabel}>{'FOCUSED\nWITH TINT'}</Text>
              <Text style={styles.totalValue} testID="total-focus-value">{formatHrsMins(focusAllMins)}</Text>
            </TouchableOpacity>

            {/* Exam countdown, right under it */}
            {examTypes.length > 0 && (
              <TouchableOpacity style={styles.countdownStack} onPress={onNavigateProfile} activeOpacity={0.85}>
                <ExamCountdowns examTypes={examTypes} />
              </TouchableOpacity>
            )}
          </>
        )}

        {/* The task list is replaced by the schedule (SchedulePanel, below). The task code stays so the streak keeps
            working and so this can be switched back: set SCHEDULE_REPLACES_TASKS to false. */}
        {!SCHEDULE_REPLACES_TASKS && (
          <>
        <View style={styles.listHeader}>
          {viewingPast && (
            <Text style={styles.listTitle} numberOfLines={1}>Past tasks</Text>
          )}
          {viewingPast ? (
            <TouchableOpacity
              style={styles.backTodayBtn}
              onPress={() => setSelectedDate(todayStr)}
            >
              <Text style={styles.backTodayText}>← Today</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.addBtn}
              onPress={() => { setShowAddModal(true); buttonPress(); }}
              activeOpacity={0.7}
            >
              <View style={styles.addBtnGradient}>
                <Text style={styles.addBtnText}>+ Add Task</Text>
              </View>
            </TouchableOpacity>
          )}
        </View>

        {viewingPast ? (
          displayTasks.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No tasks recorded</Text>
              <Text style={styles.emptyDesc}>No study session was recorded for this day.</Text>
            </View>
          ) : (
            displayTasks.map((task, index) => (
              <TaskItem key={task.id} task={task} readOnly index={index} />
            ))
          )
        ) : displayTasks.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>No tasks yet</Text>
            <Text style={styles.emptyDesc}>Tap "+ Add Task" to build your study plan.</Text>
          </View>
        ) : (
          <>
            <View style={[styles.blob, styles.blobPriority]}>
              <Text style={[styles.blobLabel, styles.blobLabelPriority]}>High priority</Text>
              {priorityGroup.length === 0 ? (
                <Text style={[styles.blobEmpty, styles.blobEmptyPriority]}>
                  Double-tap a task to make it high priority.
                </Text>
              ) : (
                priorityGroup.map((task, index) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    onToggle={handleTaskPress}
                    onDelete={handleDelete}
                    onLongPress={handleLongPress}
                    onEdit={handleEditTask}
                    actionsVisible={revealedTaskId === task.id}
                    onDismissActions={() => setRevealedTaskId(null)}
                    onTogglePriority={handleTogglePriority}
                    index={index}
                    variant="priority"
                  />
                ))
              )}
            </View>

            <View style={[styles.blob, styles.blobTodo]}>
              <Text style={[styles.blobLabel, styles.blobLabelTodo]}>To do</Text>
              {todoGroup.length === 0 && !timerTaskId ? (
                <Text style={styles.blobEmpty}>All caught up.</Text>
              ) : (
                todoGroup.map((task, index) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    onToggle={handleTaskPress}
                    onDelete={handleDelete}
                    onLongPress={handleLongPress}
                    onEdit={handleEditTask}
                    actionsVisible={revealedTaskId === task.id}
                    onDismissActions={() => setRevealedTaskId(null)}
                    onTogglePriority={handleTogglePriority}
                    index={index}
                  />
                ))
              )}
            </View>

            {doneGroup.length > 0 && (
              <View style={[styles.blob, styles.blobDone]}>
                <Text style={[styles.blobLabel, styles.blobLabelDone]}>Done</Text>
                {doneGroup.map((task, index) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    onToggle={handleTaskPress}
                    onDelete={handleDelete}
                    onLongPress={handleLongPress}
                    onEdit={handleEditTask}
                    actionsVisible={revealedTaskId === task.id}
                    onDismissActions={() => setRevealedTaskId(null)}
                    index={index}
                    variant="done"
                  />
                ))}
              </View>
            )}
          </>
        )}

        {!viewingPast && completedCount > 0 && completedCount < totalCount && (
          <View style={styles.nudge}>
            <View style={styles.nudgeLine} />
            <Text style={styles.nudgeText}>
              {totalCount - completedCount} left — finish strong.
            </Text>
          </View>
        )}

          </>
        )}

        {SCHEDULE_REPLACES_TASKS && <View style={{ height: PEEK_HEIGHT + 24 }} />}

        <View style={{ height: 110 }} />
      </ScrollView>

      {SCHEDULE_REPLACES_TASKS && (
        <SchedulePanel containerHeight={containerH} bottomInset={TAB_BAR_CLEARANCE} exams={scheduleExams} visible={visible} />
      )}

      {/* ── Confetti (per task)─────────────────────────────────────────────── */}
      <Confetti visible={confettiVisible} onComplete={() => setConfettiVisible(false)} />

      {/* ── Trophy popup ────────────────────────────────────────────────────── */}
      {trophyVisible && (
        <Animated.View
          style={[styles.trophyOverlay, {
            opacity:   trophyAnim,
            transform: [{ scale: trophyAnim.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }) }],
          }]}
          pointerEvents="none"
        >
          <View style={styles.trophyGradient}>
            <Ionicons name="trophy" size={52} color={Colors.primary} style={styles.trophyIcon} />
            <Text style={styles.trophyTitle}>Day Complete!</Text>
            <Text style={styles.trophySub}>
              All {totalCount} tasks done. Day {appState.streak + 1} locked in.
            </Text>
            <Text style={styles.trophyMotivation}>There is no tomorrow — you owned today.</Text>
          </View>
        </Animated.View>
      )}

      {/* ── Add Task Modal ───────────────────────────────────────────────────── */}
      <Modal
        visible={showAddModal}
        animationType="slide"
        transparent
        presentationStyle="overFullScreen"
        onRequestClose={() => setShowAddModal(false)}
      >
        <TouchableWithoutFeedback onPress={() => { Keyboard.dismiss(); setShowAddModal(false); }}>
          <View style={styles.modalOverlay} />
        </TouchableWithoutFeedback>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalKAV}
          pointerEvents="box-none"
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>New Task</Text>

            <Text style={styles.fieldLabel}>Task Name</Text>
            <TextInput
              style={styles.modalInput}
              value={newTaskTitle}
              onChangeText={setNewTaskTitle}
              placeholder="What are you studying?"
              placeholderTextColor={Colors.textMuted}
              maxLength={100}
              returnKeyType="done"
              onSubmitEditing={() => Keyboard.dismiss()}
            />

            <DurationSlider value={newTaskDuration} onChange={setNewTaskDuration} />

            <Text style={styles.fieldLabel}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: Spacing.md }}>
              <View style={styles.categoryRow}>
                {CATEGORIES.map(cat => (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.catChip, newTaskCategory === cat && styles.catChipSelected]}
                    onPress={() => { setNewTaskCategory(cat); buttonPress(); }}
                  >
                    <Text style={[styles.catChipText, newTaskCategory === cat && { color: Colors.primary }]}>
                      {cat}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            {/* Repeat toggle */}
            <TouchableOpacity
              style={styles.repeatRow}
              onPress={() => { setNewTaskRepeat(r => !r); buttonPress(); }}
              activeOpacity={0.7}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.repeatLabel}>Repeat daily</Text>
                <Text style={styles.repeatSub}>Add this task every day automatically</Text>
              </View>
              <View style={[styles.toggle, newTaskRepeat && styles.toggleOn]}>
                <View style={[styles.toggleThumb, newTaskRepeat && styles.toggleThumbOn]} />
              </View>
            </TouchableOpacity>

            {/* High priority toggle */}
            <TouchableOpacity
              style={styles.repeatRow}
              onPress={() => { setNewTaskPriority(p => !p); buttonPress(); }}
              activeOpacity={0.7}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.repeatLabel}>High priority</Text>
                <Text style={styles.repeatSub}>Pin it above the rest of today's list</Text>
              </View>
              <View style={[styles.toggle, newTaskPriority && styles.togglePriorityOn]}>
                <View style={[styles.toggleThumb, newTaskPriority && styles.toggleThumbOn]} />
              </View>
            </TouchableOpacity>

            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => { setShowAddModal(false); Keyboard.dismiss(); }}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.createBtn, !newTaskTitle.trim() && styles.createBtnDisabled]}
                onPress={handleAddTask}
                disabled={!newTaskTitle.trim()}
              >
                <View style={styles.createBtnGradient}>
                  <Text style={styles.createText}>Add Task</Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Edit Task Modal ──────────────────────────────────────────────────── */}
      <Modal
        visible={!!editingTask}
        animationType="slide"
        transparent
        presentationStyle="overFullScreen"
        onRequestClose={() => setEditingTask(null)}
      >
        <TouchableWithoutFeedback onPress={() => setEditingTask(null)}>
          <View style={styles.modalOverlay} />
        </TouchableWithoutFeedback>
        <View style={styles.modalKAV} pointerEvents="box-none">
          <View style={styles.modalSheetSmall}>
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>Edit Task</Text>
            <TextInput
              style={styles.modalInput}
              value={editTitle}
              onChangeText={setEditTitle}
              placeholder="Task title"
              placeholderTextColor={Colors.textMuted}
              maxLength={100}
            />
            <DurationSlider value={editDuration} onChange={setEditDuration} />
            {editingTask?.isCustom ? (
              <TouchableOpacity
                style={styles.repeatRow}
                onPress={() => { setEditRepeat(r => !r); buttonPress(); }}
                activeOpacity={0.75}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.repeatLabel}>Repeat daily</Text>
                  <Text style={styles.repeatSub}>Add this task every day automatically</Text>
                </View>
                <View style={[styles.toggle, editRepeat && styles.toggleOn]}>
                  <View style={[styles.toggleThumb, editRepeat && styles.toggleThumbOn]} />
                </View>
              </TouchableOpacity>
            ) : (
              <View style={styles.repeatRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.repeatLabel}>Repeats daily</Text>
                  <Text style={styles.repeatSub}>This task comes back every day with your exam plan</Text>
                </View>
              </View>
            )}
            <TouchableOpacity
              style={styles.repeatRow}
              onPress={() => setEditPriority(p => !p)}
              activeOpacity={0.75}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.repeatLabel}>High priority</Text>
                <Text style={styles.repeatSub}>Pin it above the rest of today's list</Text>
              </View>
              <View style={[styles.toggle, editPriority && styles.togglePriorityOn]}>
                <View style={[styles.toggleThumb, editPriority && styles.toggleThumbOn]} />
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.deleteTaskRow} onPress={handleDeleteEditingTask} activeOpacity={0.75}>
              <Ionicons name="trash-outline" size={16} color={Colors.danger} />
              <Text style={styles.deleteTaskText}>Remove task</Text>
            </TouchableOpacity>
            <View style={styles.modalButtons}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditingTask(null)}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.createBtn, !editTitle.trim() && styles.createBtnDisabled]}
                onPress={handleSaveTaskEdit}
                disabled={!editTitle.trim()}
              >
                <View style={styles.createBtnGradient}>
                  <Text style={styles.createText}>Save</Text>
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },

  // Header
  // No line under the header (it looked cheap): the title and the avatar sit on the plain background, and stay put
  // while the page scrolls.
  header: {
    paddingTop: 56,
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.md,
    backgroundColor: Colors.background,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tagline: {
    fontFamily: Fonts.pixel, fontSize: 28, color: Colors.pop,
    letterSpacing: 0.5, textTransform: 'uppercase', lineHeight: 28,
  },

  // One centred rounded box: "FOCUSED WITH TINT" and, beside it, the hours (kept up to date while you focus)
  totalBlock: {
    // As long as the exam cards below it (same left and right edges), same height as before.
    // Black with white text (owner, 3 Dec), laid out like an exam card: label on the left at the card's own padding,
    // the hours on the right. Same rounded corners and edge as the exam cards; black in light mode too.
    alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 40, marginBottom: 16,
    // About half an exam card tall; a tiny dotted "pixel" edge around it (owner, 3 Dec).
    paddingVertical: 16, paddingHorizontal: Spacing.md, minHeight: 72, borderRadius: BorderRadius.md,
    backgroundColor: '#000000', borderWidth: 2, borderStyle: 'dotted', borderColor: '#8A8A8A',
  },
  // the same type as "TODAY'S SCHEDULE" (bold, wide letter spacing), in white
  totalLabel: { fontSize: 16, lineHeight: 20, fontFamily: Fonts.bold, color: '#FFFFFF', textTransform: 'uppercase', letterSpacing: 1.2 },
  totalValue: { fontFamily: Fonts.pixel, fontSize: 32, lineHeight: 34, color: '#FFFFFF', letterSpacing: 0 },

  // Scroll / list
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, paddingBottom: TAB_BAR_CLEARANCE },
  // Space under the title bar, so the flame does not sit right under it (owner's sketch, 3 Dec).
  heroFlame: { alignItems: 'center', justifyContent: 'center', paddingTop: 56, paddingBottom: 0 },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginBottom: 24,
  },
  listTitle: { ...Typography.headlineSmall, color: Colors.textPrimary, flex: 1, marginRight: Spacing.sm },
  countdownStack: { gap: Spacing.sm, marginBottom: 12 },
  blob: { borderRadius: BorderRadius.xl, padding: Spacing.lg, marginBottom: Spacing.lg },
  blobPriority: { backgroundColor: Colors.pop },
  blobTodo: { backgroundColor: Colors.gray[800], borderWidth: 1, borderColor: Colors.gray[700] },
  blobDone: { backgroundColor: Colors.primary },
  blobLabel: { fontSize: 20, fontFamily: Fonts.pixel, textTransform: 'uppercase', letterSpacing: 1, marginBottom: Spacing.md, paddingLeft: 2 },
  blobLabelPriority: { color: Colors.background },
  blobLabelTodo: { color: Colors.gray[300] },
  blobLabelDone: { color: Colors.background },
  blobEmpty: { ...Typography.bodySmall, color: Colors.textMuted, paddingVertical: Spacing.sm },
  blobEmptyPriority: { color: Colors.background, opacity: 0.75 },

  addBtn: { borderRadius: BorderRadius.sm, overflow: 'hidden' },
  addBtnGradient: { paddingHorizontal: Spacing.sm, paddingVertical: 5, backgroundColor: Colors.textPrimary },
  addBtnText: { fontFamily: Fonts.retro, fontSize: 13, color: Colors.background, letterSpacing: 0.5 },
  backTodayBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.sm,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  backTodayText: { ...Typography.labelSmall, color: Colors.textSecondary },

  emptyState: { alignItems: 'center', paddingVertical: Spacing.xxxl, gap: Spacing.sm },
  emptyTitle: { ...Typography.headlineMedium, color: Colors.textPrimary },
  emptyDesc:  { ...Typography.bodyMedium, color: Colors.textSecondary, textAlign: 'center' },

  nudge: { alignItems: 'center', marginVertical: Spacing.md, gap: Spacing.sm },
  nudgeLine: { width: 40, height: 1, backgroundColor: Colors.accent + '55' },
  nudgeText: { ...Typography.bodySmall, color: Colors.accent, textAlign: 'center', fontStyle: 'italic' },

  // Trophy
  trophyOverlay: {
    position: 'absolute',
    bottom: 110,
    left: Spacing.xl,
    right: Spacing.xl,
    borderRadius: BorderRadius.xl,
    overflow: 'hidden',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 28,
    elevation: 14,
  },
  trophyGradient: {
    padding: Spacing.xl,
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.xl,
    backgroundColor: Colors.surfaceElevated,
  },
  trophyIcon:       { marginBottom: 4 },
  trophyTitle:      { fontSize: 26, fontFamily: Fonts.bold, color: Colors.textPrimary, letterSpacing: -0.5 },
  trophySub:        { ...Typography.bodyMedium, color: Colors.textSecondary, textAlign: 'center' },
  trophyMotivation: { ...Typography.labelSmall, color: Colors.accent, textAlign: 'center', marginTop: 4, letterSpacing: 0.5 },

  // Modal
  modalOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: T('rgba(0,0,0,0.65)'),
  },
  modalKAV: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  modalSheet: {
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    padding: Spacing.xl,
    paddingBottom: 44,
    overflow: 'hidden',
    backgroundColor: Colors.surfaceElevated,
  },
  modalSheetSmall: {
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    padding: Spacing.xl,
    paddingBottom: 44,
    overflow: 'hidden',
    backgroundColor: Colors.surfaceElevated,
  },
  modalHandle: {
    width: 36, height: 4,
    backgroundColor: Colors.border,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: Spacing.lg,
  },
  modalTitle: { ...Typography.headlineLarge, color: Colors.textPrimary, marginBottom: Spacing.md },
  fieldLabel: { ...Typography.labelSmall, color: Colors.textSecondary, marginBottom: 6 },
  modalInput: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 14,
    color: Colors.textPrimary,
    fontSize: 16,
    fontFamily: Fonts.regular,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md,
  },
  categoryRow: { flexDirection: 'row', gap: Spacing.sm, paddingRight: Spacing.xl },
  catChip: {
    paddingHorizontal: Spacing.md, paddingVertical: 7,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.full,
    borderWidth: 1, borderColor: Colors.border,
  },
  catChipSelected: { borderColor: Colors.primary, backgroundColor: Colors.primaryGlow },
  catChipText: { ...Typography.labelSmall, color: Colors.textSecondary },

  // Repeat toggle
  repeatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    marginBottom: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  repeatLabel: { ...Typography.labelLarge, color: Colors.textPrimary },
  repeatSub:   { ...Typography.bodySmall, color: Colors.textMuted, marginTop: 2 },
  deleteTaskRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: Spacing.sm, marginBottom: Spacing.sm,
  },
  deleteTaskText: { ...Typography.labelLarge, color: Colors.danger },
  toggle: {
    width: 44, height: 26,
    borderRadius: 13,
    backgroundColor: Colors.border,
    padding: 3,
    justifyContent: 'center',
  },
  toggleOn: { backgroundColor: Colors.primary },
  togglePriorityOn: { backgroundColor: Colors.pop },
  toggleThumb: {
    width: 20, height: 20,
    borderRadius: 10,
    backgroundColor: T('#fff'),
    shadowColor: T('#000'),
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
    elevation: 2,
  },
  // Repeat daily's "on" track color (Colors.primary) is a near-white grey,
  // so a white thumb on it was nearly invisible -- toggling it correctly
  // updated state and style (verified), it just didn't look like anything
  // happened. Darkening the thumb on both toggles when "on" fixes that and
  // matches the dark-thumb-on-bright-track pattern already used for the
  // Focus screen's blocked-apps toggles.
  toggleThumbOn: { alignSelf: 'flex-end', backgroundColor: Colors.background },

  // Modal buttons
  modalButtons: { flexDirection: 'row', gap: Spacing.sm },
  cancelBtn: {
    flex: 1, paddingVertical: Spacing.md,
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md, alignItems: 'center',
    borderWidth: 1, borderColor: Colors.border,
  },
  cancelText:   { ...Typography.headlineSmall, color: Colors.textSecondary, fontSize: 15 },
  createBtn:    { flex: 1, borderRadius: BorderRadius.md, overflow: 'hidden' },
  createBtnDisabled: { opacity: 0.4 },
  createBtnGradient: { paddingVertical: Spacing.md, alignItems: 'center', backgroundColor: Colors.primary },
  createText:   { ...Typography.headlineSmall, color: T('#000'), fontSize: 15 },
});
