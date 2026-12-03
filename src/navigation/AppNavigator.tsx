import React, { useState, useRef, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated, AppState as RNAppState } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Typography, BorderRadius, T } from '../constants/theme';
import { WalkthroughScreen } from '../screens/WalkthroughScreen';
import { AvatarExamScreen } from '../screens/AvatarExamScreen';
import { FocusGoalScreen } from '../screens/FocusGoalScreen';
import { AvatarPrompt } from '../components/AvatarPrompt';
import { CreateAccountScreen } from '../screens/CreateAccountScreen';
import { TodoScreen, RunningTask } from '../screens/TodoScreen';
import { FocusScreen } from '../screens/FocusScreen';
import { ProductivityScreen } from '../screens/ProductivityScreen';
import { LeaderboardScreen } from '../screens/LeaderboardScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { ChallengeIntroScreen } from '../screens/ChallengeIntroScreen';
import { ChallengeSetupScreen } from '../screens/ChallengeSetupScreen';
import { ChallengeHomeScreen } from '../screens/ChallengeHomeScreen';
import { clearLocalChallenge, cancelChallengeNotifications, loadLocalChallenge, armChallengeBlocking } from '../utils/challenge';
import { clearLeftoversOnLogout } from '../utils/accountDeletion';
import { flushScheduleSync } from '../schedule/store';
import { StorageService, AppState, UserProfile, FutureGoal } from '../utils/storage';
import { ExamType, CustomExam, ClassTwelveStream } from '../data/examPresets';
import { supabase } from '../lib/supabase';
import { FocusSessionProvider, useFocusSessionStatus } from '../context/FocusSessionContext';
import { FocusMiniPlayer } from '../components/FocusMiniPlayer';
import { ScheduleNowBar } from '../components/schedule/ScheduleNow';
import { importScheduleFocus } from '../utils/scheduleFocus';
import { requestTutorial } from '../utils/tutorialRequest';
import { SettingsScreen } from '../screens/SettingsScreen';
import { StopwatchScreen } from '../components/StopwatchScreen';
import { loadDevOffset, subscribeDevClock } from '../utils/devClock';
import { saveFocusLog, loadFocusLog, saveBestFlameMins } from '../utils/focusLog';
import { clearActiveSession, loadActiveSession } from '../utils/activeFocusSession';
import { stopAppBlocking, syncExamCountdowns, missingBlockingPermissions } from '../utils/appBlocking';
import { PermissionGate, readGrants, allGranted } from '../components/PermissionGate';
import { AppTour, TOUR_TAB } from '../components/AppTour';
import { startTour, resumeTour, nextTour, endTour, clearTour, subscribeTour, getTourStep } from '../utils/appTour';
import { examCountdownItems } from '../data/examDates';
import { updateLockInCredit } from '../utils/lockInCredit';
import { buildYesterdayRecap, hasShownRecapFor, markRecapShown, DailyRecapData } from '../utils/dailyRecap';
import { DailyRecapCard } from '../components/DailyRecapCard';
import { getTodaysMotivationalMessage } from '../utils/motivation';
import { MotivationalMessage } from '../data/motivationalMessages';
import { MotivationalPostcard } from '../components/MotivationalPostcard';
import { SplashAnimation } from '../components/SplashAnimation';
import {
  loadUserOutcome,
  syncAppStateToSupabase,
  saveNewUserToSupabase,
  createProfileIfMissing,
  clampName,
  syncFocusLog,
  syncTimezone,
  retryPendingFocusSync,
  type LoadUserOutcome,
} from '../utils/supabaseStorage';
import { tintAlert } from '../utils/dialog';
import * as Notifications from 'expo-notifications';
import { setupAlerts, targetFromResponse, syncProgressAlerts, useLastAlertResponse } from '../utils/alerts';
import { useTabSwipeLocked } from '../utils/uiLocks';
import { currentProgress } from '../utils/dailyProgress';

// Supabase auth is fully wired up — returning users go straight back into
// the app instead of onboarding. (This used to force onboarding on every
// launch during early development, before real accounts existed.)
const FORCE_ONBOARDING_ON_LAUNCH = false;

// Bounds any promise to at most `ms` — used below so a slow/flaky network
// on boot degrades to the local-storage fallback path within a bounded time
// instead of leaving the app on a blank screen indefinitely. Supabase's
// client has no built-in request timeout, and a stalled mobile connection
// can leave a bare `await` hanging for minutes with nothing on screen.
//
// This does NOT cancel the underlying request (no AbortController hook
// available here) — it just stops waiting on it. This project is hosted in
// Seoul; testing from much further away can genuinely take this long per
// request on a real mobile connection, so too short a bound here doesn't
// make things safer, it just makes the app give up on requests that were
// actually going to succeed a few seconds later. 20s (was 6-8s) is a
// deliberately generous bound for exactly that reason.
const REMOTE_TIMEOUT_MS = 20000;

// The one place startup really has to wait on the network: a phone with no
// saved account. The splash used to sit on its last frame for up to 40
// seconds there (two 20-second waits). Now the whole wait shares one short
// budget, and running out of it shows "Try again" instead of a frozen screen.
// A phone that already has a saved account never waits at all (it goes
// straight in and checks the server in the background, with the generous
// bound above).
const BOOT_NETWORK_BUDGET_MS = 6000;
const TIMED_OUT = Symbol('timed-out');
function raceTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null | typeof TIMED_OUT> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(TIMED_OUT), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

// Loads this account's profile and returns one of three answers (see
// LoadUserOutcome). Running out of time is an ERROR, never "no profile" --
// treating a slow answer as "this person is new" is what sent returning users
// back to the avatar screen.
async function loadProfile(userId: string, resetLocalLogs: boolean, ms: number): Promise<LoadUserOutcome> {
  const result = await raceTimeout(loadUserOutcome(userId, resetLocalLogs), ms);
  if (result === TIMED_OUT || result === null) {
    return { kind: 'error', message: 'The server took too long to answer.' };
  }
  return result;
}

// This project has "Allow anonymous sign-ins" turned off in Supabase, so
// signInAnonymously() would always fail — every device relies entirely on
// an explicit signup/login to get a session; there's no silent fallback
// session before that. This just reads whatever's already persisted
// locally, if anything.
async function ensureSession(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user.id ?? null;
  } catch (err) {
    console.error('[AppNavigator] getSession() threw:', err);
    return null;
  }
}

type Screen =
  | 'boot' | 'walkthrough' | 'avatarExam' | 'focusGoal' | 'createAccount'
  | 'todo' | 'focus' | 'accessories' | 'settings' | 'leaderboard' | 'profile'
  | 'challengeIntro' | 'challengeSetup' | 'challengeHome';

const TAB_CONFIG = [
  // Left to right (owner, 3 Dec): Today, Accessories, Rank, Settings. Swiping follows this order.
  { id: 'todo' as Screen, label: 'Today', icon: 'checkbox' as const },
  { id: 'accessories' as Screen, label: 'Accessories', icon: 'apps' as const },
  { id: 'leaderboard' as Screen, label: 'Rank', icon: 'trophy' as const },
  { id: 'settings' as Screen, label: 'Settings', icon: 'settings' as const },
];

// showTabs stays true for the rest of the session once a profile exists, but
// the bottom tab bar must not paint over onboarding screens — every launch
// goes through onboarding now (see FORCE_ONBOARDING_ON_LAUNCH below), so
// this fires on ordinary use, not just first installs.
const ONBOARDING_SCREENS = new Set<Screen>([
  'walkthrough', 'avatarExam', 'focusGoal', 'createAccount',
  // The 7 Day Lock In is its own small app inside TINT: no tab bar, and the
  // Today/Focus screens stay unmounted while it's on screen.
  'challengeIntro', 'challengeSetup', 'challengeHome',
]);

// People who came in through the 7 Day Lock In button never picked an exam.
function isChallengeOnly(user: UserProfile | null | undefined): boolean {
  return !!user && (user.examTypes?.length ?? 0) === 0 && !user.customExam;
}

interface OnboardingDraft {
  avatar: string;
  examTypes: ExamType[];
  customExam?: CustomExam;
  classTwelveStream?: ClassTwelveStream;
  dailyFocusGoalMins: number;
  name: string;
  email: string;
  futureGoal?: FutureGoal;
  /** Came in through the 7 Day Lock In button. */
  challengePath?: boolean;
}

export const AppNavigator: React.FC = () => (
  <FocusSessionProvider>
    <AppNavigatorInner />
  </FocusSessionProvider>
);

const AppNavigatorInner: React.FC = () => {
  const [screen, setScreen] = useState<Screen>('boot');
  const [appState, setAppState] = useState<AppState>({
    user: null,
    streak: 0,
    longestStreak: 0,
    lastActiveDate: null,
    history: [],
    totalTasksCompleted: 0,
  });
  const [showTabs, setShowTabs] = useState(false);
  // The boot screen's splash animation and the async session/data resolution
  // below run in parallel — the actual transition away from 'boot' waits for
  // BOTH (see the effect further down), so the animation always gets to play
  // its full length even when the network is fast, and a slow network just
  // holds on the animation's final frame instead of an extra loading state.
  const [bootTargetScreen, setBootTargetScreen] = useState<Screen | null>(null);
  const [splashAnimDone, setSplashAnimDone] = useState(false);
  // The splash's flame is out and only its zoom is left: the next screen may
  // start loading now, underneath the splash (see the effects below).
  const [splashReveal, setSplashReveal] = useState(false);
  // The splash has faded out and is gone.
  const [splashGone, setSplashGone] = useState(false);
  const splashFade = useRef(new Animated.Value(1)).current;
  // True when startup could not reach the server in time (see
  // BOOT_NETWORK_BUDGET_MS). bootAttempt re-runs the startup check.
  const [bootSlow, setBootSlow] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  // The "Already have an account? Log in" shortcut on step 1 skips straight
  // to createAccount in login mode, without collecting avatar/exam/goal —
  // this flag is what tells createAccount which mode to open in.
  const [loginShortcut, setLoginShortcut] = useState(false);
  const [recapData, setRecapData] = useState<DailyRecapData | null>(null);
  const recapCheckedRef = useRef(false);
  const [motivationMessage, setMotivationMessage] = useState<MotivationalMessage | null>(null);
  const motivationCheckedRef = useRef(false);
  const tabFadeAnim = useRef(new Animated.Value(0)).current;
  const userIdRef = useRef<string | null>(null);
  const { status: focusStatus } = useFocusSessionStatus();
  // The task whose focus timer is running on the Focus tab (started by tapping
  // it on Today), and a bump that tells Today its timer ran out so it can mark
  // the task done.
  const [taskSession, setTaskSession] = useState<RunningTask | null>(null);
  const [taskDone, setTaskDone] = useState<{ id: string; n: number } | null>(null);
  const taskSessionRef = useRef<RunningTask | null>(null);
  taskSessionRef.current = taskSession;
  const draftRef = useRef<OnboardingDraft>({ avatar: 'star', examTypes: [], dailyFocusGoalMins: 60, name: '', email: '' });
  // A challenge user, already signed in, picking exams to use regular TINT.
  const upgradingFromChallengeRef = useRef(false);
  // A signed-in account that has no profile yet: it only needs avatar + exam
  // (no second sign-up form) before the rest of onboarding.
  const finishingSetupRef = useRef(false);
  // The optional "Choose your avatar" pop-up, shown once after moving from the Lock In to studying.
  const [avatarPromptOpen, setAvatarPromptOpen] = useState(false);
  const [stopwatchOpen, setStopwatchOpen] = useState(false);
  // Waiting for the app's own daily pop-ups (today's message, the recap) to be
  // closed first, so two pop-ups never sit on top of each other.
  const [avatarPending, setAvatarPending] = useState(false);

  // The block screen counts down to the person's exams ("UCEED in 83 days").
  // It runs in the blocking service, so the dates are saved on the phone
  // whenever the person's exams change (and cleared on log out).
  useEffect(() => {
    const u = appState.user;
    syncExamCountdowns(u ? examCountdownItems(u.examTypes, u.customExam) : []);
  }, [appState.user?.examTypes, appState.user?.customExam]);

  // Once per app-open (guarded by the ref, same pattern as the recap check
  // below), pops today's motivational postcard if it hasn't been shown yet.
  // Deliberately run AFTER the recap check resolves (either nothing to show,
  // or once the recap card is dismissed) so the two never stack.
  const checkMotivation = async () => {
    if (motivationCheckedRef.current || !appState.user) return;
    motivationCheckedRef.current = true;
    const message = await getTodaysMotivationalMessage();
    if (message) setMotivationMessage(message);
  };

  // The three permissions TINT needs (Usage access, Display over other apps, Notifications). Checked when the app
  // opens and every time it comes back: if one is off (a new phone, or switched off later) a full-screen page asks for
  // them before anything else, exactly like the 7 Day Lock In does. Not inside sign-up or the Lock In (they ask
  // themselves) and never on web / Expo Go (readGrants says all on there).
  const [permGateOpen, setPermGateOpen] = useState(false);
  const inMainApp = showTabs && splashGone && !!appState.user && !ONBOARDING_SCREENS.has(screen);
  useEffect(() => {
    if (!inMainApp) return;
    let alive = true;
    const check = () => { void readGrants().then(g => { if (alive && !allGranted(g)) setPermGateOpen(true); }).catch(() => {}); };
    check();
    const sub = RNAppState.addEventListener('change', st => { if (st === 'active') check(); });
    return () => { alive = false; sub.remove(); };
  }, [inMainApp]);

  // The first-time tour of the tabs (only after a brand-new sign-up; see utils/appTour.ts). Opening the tab a step
  // points at moves it on; opening Today on the last step ends it, and the schedule tutorial starts after it.
  const [tourStep, setTourStep] = useState<number | null>(getTourStep());
  useEffect(() => { const off = subscribeTour(setTourStep); void resumeTour(); return off; }, []);
  useEffect(() => {
    if (tourStep === null || tourStep === 0) return;
    if (screen === TAB_CONFIG[TOUR_TAB[tourStep]]?.id) nextTour(tourStep);
  }, [screen, tourStep]);

  // Checks once per app-open (guarded by the ref, not just `showTabs`,
  // since appState updates constantly from ordinary task toggles) whether
  // yesterday's recap hasn't been shown yet, and pops it if so.
  useEffect(() => {
    if (!showTabs || !splashGone || permGateOpen || recapCheckedRef.current || !appState.user) return;
    recapCheckedRef.current = true;
    void (async () => {
      const focusLog = await loadFocusLog();
      const recap = buildYesterdayRecap(appState, focusLog);
      if (recap && !(await hasShownRecapFor(recap.dateKey))) {
        setRecapData(recap);
      } else {
        void checkMotivation();
      }
    })();
  }, [showTabs, splashGone, permGateOpen, appState]);

  // Resolves session/local state while the boot screen's splash animation
  // plays — sets bootTargetScreen (not screen directly) so the gating
  // effect below can hold off actually navigating until the animation has
  // ALSO finished playing (see that effect for why).
  //
  // Local-first, network-second: this used to always await the cloud
  // fetch before deciding bootTargetScreen at all, so the splash's fixed
  // 2.5s animation was only ever the *minimum* wait, not the actual one —
  // on a slow connection the screen sat there well past it, reported as
  // the splash "still getting stuck" even after it was made to keep
  // breathing instead of freezing solid. AsyncStorage reads below are
  // local disk, not network — they resolve in a handful of milliseconds,
  // so checking local storage FIRST and deciding the target screen from
  // that means the overwhelming majority of real launches (this device,
  // same account, same key across every test build so local storage
  // survives an APK update) land on 'todo' well within the animation's own
  // 2.5s, every time. The cloud fetch still happens — just afterward, in
  // the background, correcting appState in place if the account has
  // newer data (e.g. synced from another device) without ever blocking
  // the transition on it. Only a device with truly no local user at all
  // (first launch, or a fresh install with no local cache but a real
  // cloud account) still has to wait on the network, since there's
  // nothing local to show either way.
  useEffect(() => {
    void (async () => {
      // Must resolve before anything below reads "today" — otherwise a
      // saved dev day-skip offset wouldn't apply until the next reload.
      await loadDevOffset();
      setBootSlow(false);

      if (!FORCE_ONBOARDING_ON_LAUNCH) {
        const localState = await StorageService.getAppState();
        const localUser = await StorageService.getUser();
        if (localUser) {
          setAppState(localState);
          if (isChallengeOnly(localUser)) {
            setBootTargetScreen('challengeHome');
          } else {
            setShowTabs(true);
            setBootTargetScreen('todo');
          }
          void (async () => {
            const userId = await withTimeout(ensureSession(), REMOTE_TIMEOUT_MS, null);
            userIdRef.current = userId;
            if (!userId) return;
            const outcome = await loadProfile(userId, false, REMOTE_TIMEOUT_MS);
            if (outcome.kind === 'found') {
              setAppState(outcome.state);
            } else if (outcome.kind === 'none') {
              // The cloud definitely has no row for this account (e.g. it was offline
              // at signup). Create it, keeping the phone's streak, history and email,
              // and never overwriting a row that exists.
              void createProfileIfMissing(userId, localUser, localState);
            }
            // outcome 'error': say nothing and write nothing. The phone's own copy
            // keeps working, and the next launch asks again.
          })();
          return;
        }

        // No local user on this device — genuinely nothing to show without
        // asking the network first.
        const deadline = Date.now() + BOOT_NETWORK_BUDGET_MS;
        const timeLeft = () => Math.max(500, deadline - Date.now());
        const sessionResult = await raceTimeout(ensureSession(), timeLeft());
        if (sessionResult === TIMED_OUT) {
          setBootSlow(true);
          return;
        }
        const userId = sessionResult;
        userIdRef.current = userId;
        if (userId) {
          // Was a separate checkUserExists() + loadUserFromSupabase() pair —
          // an extra network round trip for no benefit, since a "yes" answer
          // was always immediately followed by loading the full row anyway.
          // It also silently conflated "definitely no such user" with "the
          // check itself failed" (any non-not-found error returned false
          // too), which could send a genuine returning user down the
          // brand-new-user path over a transient network hiccup.
          // loadUserFromSupabase already returns null for both cases and
          // is the one path actually exercised/trusted elsewhere.
          const outcome = await loadProfile(userId, false, timeLeft());
          if (outcome.kind === 'error') {
            // Could not read the account. Never send a returning person to the
            // avatar screen for that: show "Try again" instead.
            setBootSlow(true);
            return;
          }
          if (outcome.kind === 'found') {
            const loaded = outcome.state;
            setAppState(loaded);
            if (isChallengeOnly(loaded.user)) {
              setBootTargetScreen('challengeHome');
            } else {
              setShowTabs(true);
              setBootTargetScreen('todo');
            }
            return;
          }
          // 'none': signed in, but this account has no profile. Finish its setup
          // (avatar + exam) instead of asking for a second sign-up.
          await prepareFinishSetup();
        }
      }

      // The one genuinely "first launch" branch — no cloud profile, no local
      // user either. Onboarding now starts with avatar/exam, then account
      // creation, then the walkthrough right before landing in the app.
      setBootTargetScreen('avatarExam');
    })();
    // bootAttempt: "Try again" on the slow-connection notice re-runs this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootAttempt]);

  // Starts loading the first real screen once BOTH the async resolution above
  // and the splash's flame sequence have finished (whichever takes longer
  // wins). The splash does not leave yet: it stays on top, finishing its zoom
  // and breathing on the animation layer, while the new screen loads under it.
  // Loading it can freeze the app for a moment; hidden behind the splash, that
  // reads as the splash still playing, not as a pause.
  useEffect(() => {
    if (!bootTargetScreen || !splashReveal) return;
    setScreen(bootTargetScreen);
    if (bootTargetScreen === 'todo') {
      Animated.timing(tabFadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
    }
  }, [bootTargetScreen, splashReveal, tabFadeAnim]);

  // Once the new screen is in place and the splash has finished its full
  // 2.5 seconds, wait for the app to settle, then fade the splash out.
  const splashLeavingRef = useRef(false);
  const bootDone = screen !== 'boot';
  useEffect(() => {
    if (!bootDone || !splashAnimDone || splashLeavingRef.current) return;
    splashLeavingRef.current = true;
    // A short beat for the new screen's first draw, then the fade. (Not
    // InteractionManager: the splash's endless breathing would keep it waiting
    // for ever.)
    setTimeout(() => {
      requestAnimationFrame(() => {
        Animated.timing(splashFade, { toValue: 0, duration: 250, useNativeDriver: true }).start(() => setSplashGone(true));
      });
    }, 120);
  }, [bootDone, splashAnimDone, splashFade]);

  // Keep a running 7 Day Lock In armed whenever TINT opens or comes back to
  // the front, for every kind of account. Only challenge-only accounts open on
  // the Lock In screen (which re-arms it); everyone else lands on the tabs, so
  // a challenge that Android's battery rules had stopped stayed off until the
  // Lock In screen happened to be opened. Safe to repeat: re-arming the same
  // challenge changes nothing, and the phone's own copy is used, so it works
  // offline. Does nothing when no challenge is saved on this phone.
  useEffect(() => {
    const rearm = async () => {
      try {
        const local = await loadLocalChallenge();
        if (local && local.status === 'active') armChallengeBlocking(local);
      } catch {
        // Never let this affect startup.
      }
    };
    void rearm();
    const sub = RNAppState.addEventListener('change', s => {
      if (s === 'active') void rearm();
    });
    return () => sub.remove();
  }, []);

  // Tab screens stay mounted now, so the dev-mode day-skip tool needs an
  // explicit nudge to refresh appState (streak/history are date-dependent) —
  // nothing else would trigger a refetch once past the initial boot.
  useEffect(() => subscribeDevClock(() => {
    void StorageService.getAppState().then(setAppState);
  }), []);

  const navigateTo = (s: Screen) => setScreen(s);

  // Tapping a task on Today starts its timer on the Focus tab, the same place
  // a session started from the dial runs, so Today stays an ordinary tab with
  // the other tasks still reachable. One session at a time, and (on a phone
  // build) only once Usage access and Display over other apps are allowed.
  const startTaskSession = (task: RunningTask) => {
    if (focusStatus.active) {
      tintAlert('A focus session is already running', 'Finish or end it first, then start this task.');
      navigateTo('focus');
      return;
    }
    if (missingBlockingPermissions().length > 0) {
      tintAlert(
        'Allow access first',
        'TINT needs Usage access and Display over other apps to block distracting apps during a focus session. Allow them in Settings, then tap your task again.',
      );
      navigateTo('settings');
      return;
    }
    setTaskSession(task);
    navigateTo('focus');
  };
  // The app reopened mid-task-session: bring its timer back, no navigation.
  const resumeTaskSession = useCallback((task: RunningTask) => {
    setTaskSession(prev => (prev?.id === task.id ? prev : task));
  }, []);
  const handleTaskFinish = useCallback(() => {
    const t = taskSessionRef.current;
    if (t) setTaskDone({ id: t.id, n: Date.now() });
  }, []);
  // Left the task's timer: ended early, or dismissed "Session Complete!"
  // (which goes back to Today).
  const handleTaskExit = useCallback((_seconds: number, wasNaturalCompletion: boolean) => {
    setTaskSession(null);
    if (wasNaturalCompletion) setScreen('todo');
  }, []);

  // Someone with a regular TINT account (not one made through the 7 Day Lock
  // In button) trying the Lock In from the Focus tab. Same screens as the
  // Lock In accounts, but with a way back to TINT instead of log out.
  const regularAccount = !!appState.user && !isChallengeOnly(appState.user);
  const openLockIn = async () => {
    const local = await loadLocalChallenge().catch(() => null);
    // One blocker at a time: a Lock In cannot start while a focus session is running.
    if (!(local && local.status !== 'lobby') && (await loadActiveSession().catch(() => null))) {
      tintAlert('A focus session is running', 'Finish or end it first, then start your 7 Day Lock In.');
      return;
    }
    if (local && local.status !== 'lobby') setScreen('challengeHome');   // running, finished or left
    else if (local) setScreen('challengeSetup');                          // an unfinished squad lobby
    else setScreen('challengeIntro');                                     // first time: intro slides, then permissions
  };
  const leaveLockIn = () => setScreen('accessories');

  // Alerts: channels and the "show while the app is open" handler are set up as soon as
  // the app starts (the Android channel has to exist before the first alert is posted).
  useEffect(() => { void setupAlerts(); }, []);

  // Tapping an alert opens the right place: the Focus tab for timer and progress alerts,
  // Today for schedule reminders, and the 7 Day Lock In screen for its alerts. Also works
  // when the tap is what opened the app. Each tap is handled once.
  const lastResponse = useLastAlertResponse();
  const handledAlertRef = useRef<string | null>(null);
  useEffect(() => {
    if (!lastResponse || screen === 'boot' || !appState.user) return;
    const key = `${lastResponse.notification.request.identifier}:${lastResponse.notification.date}`;
    if (handledAlertRef.current === key) return;
    handledAlertRef.current = key;
    const target = targetFromResponse(lastResponse);
    if (target === 'lockin') void openLockIn();
    else if (target === 'focus' && regularAccount) navigateTo('focus');
    else if ((target === 'today' || target === 'schedule') && regularAccount) navigateTo('todo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastResponse, screen, appState.user]);

  // Evening progress check-in (8 pm): "1h 20m of 2h today, 40 min to go". Rescheduled with
  // today's real numbers whenever the app opens or comes back (and after each session).
  useEffect(() => {
    if (!regularAccount) return;
    const refresh = async () => {
      const progress = await currentProgress();
      if (progress) await syncProgressAlerts(progress.doneMin, progress.goalMin);
    };
    void refresh();
    const sub = RNAppState.addEventListener('change', s => { if (s === 'active') void refresh(); });
    return () => sub.remove();
  }, [regularAccount, appState.user?.dailyFocusGoalMins]);

  // A 7 Day Lock In earns leaderboard focus time (12 hours a day, see
  // utils/lockInCredit.ts). Worked out when the app opens or comes back, when
  // the screen changes (e.g. right after a Lock In starts) and every two
  // minutes, for every signed-in account and kept on the phone. Only a regular
  // account is on the leaderboard, so only it sends the time, whenever it
  // grows. An account made through the Lock In button only has nothing to send
  // yet: the time it earned is held back (creditSyncPendingRef) and sent once
  // the account becomes a regular TINT one, so the Lock In days done before
  // signing up for tasks (or before leaving the Lock In) are not lost.
  const signedIn = !!appState.user;
  const creditSyncPendingRef = useRef(false);
  useEffect(() => {
    if (!signedIn) return;
    const run = async () => {
      // Time in a Work block counts as focus time too, while the block runs (one session per block, raised every check).
      const scheduleGrew = await importScheduleFocus().catch(() => false);
      const grew = (await updateLockInCredit().catch(() => false)) || scheduleGrew;
      if (!regularAccount) {
        if (grew) creditSyncPendingRef.current = true;
        return;
      }
      const uid = userIdRef.current;
      if (uid && (grew || creditSyncPendingRef.current)) {
        creditSyncPendingRef.current = false;
        void syncFocusLog(uid, await loadFocusLog());
      } else if (uid) {
        // A sync that failed earlier is tried again here (every two minutes and
        // whenever the app comes back), so the leaderboard does not stay stale.
        void retryPendingFocusSync(uid);
      }
      if (uid) void syncTimezone(uid);
    };
    void run();
    const timer = setInterval(() => void run(), 120_000);
    const sub = RNAppState.addEventListener('change', s => { if (s === 'active') void run(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, [signedIn, regularAccount, screen]);

  // Best-effort, quiet save of onboarding progress so far — called after
  // every remaining onboarding step (not just the last one). Before this,
  // the profile was only ever written anywhere — locally or to Supabase —
  // after the very last screen (the focus-goal dial's "Lock This In"). If a
  // signup got interrupted before that exact tap for any reason (closed the
  // app, backed out, anything), the account was fully authenticated but had
  // nothing saved anywhere — logging into it afterward correctly found
  // nothing, with no error to show, since nothing had actually failed. That
  // looked identical to "login is broken" from the outside. Saving
  // progressively means an account is loggable-into from the moment signup
  // succeeds, with sensible defaults for whatever hasn't been set yet.
  const saveOnboardingProgress = async (user: UserProfile) => {
    await StorageService.saveUser(user);
    const state = await StorageService.getAppState();
    await StorageService.saveAppState({ ...state, user });
    if (!userIdRef.current) {
      userIdRef.current = await withTimeout(ensureSession(), REMOTE_TIMEOUT_MS, null);
    }
    if (userIdRef.current) {
      void saveNewUserToSupabase(userIdRef.current, user.email, user);
    }
  };

  // Walkthrough's own final screen collects the one thing onboarding itself
  // never asked for — what they're actually using TINT to get to. Runs
  // right after signup, before the daily-focus-goal dial.
  const handleWalkthroughDone = (futureGoal?: FutureGoal) => {
    draftRef.current.futureGoal = futureGoal;
    setScreen('focusGoal');
    const { avatar, examTypes, customExam, classTwelveStream, name, email, dailyFocusGoalMins } = draftRef.current;
    void saveOnboardingProgress({
      name, email, examTypes, customExam, classTwelveStream, avatar, futureGoal: futureGoal ?? null,
      createdAt: new Date().toISOString(), dailyFocusGoalMins,
    });
  };

  // ── Self-heal: signed in, but no profile row ──
  // Name and email come from the sign-in itself, so nothing is asked twice.
  const readSessionIdentity = async (): Promise<{ email: string; name: string }> => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const u = session?.user;
      const meta = (u?.user_metadata ?? {}) as Record<string, unknown>;
      const email = u?.email ?? '';
      const metaName = typeof meta.full_name === 'string' ? meta.full_name
        : typeof meta.name === 'string' ? meta.name : '';
      return { email, name: clampName(metaName || email.split('@')[0] || 'Friend') };
    } catch {
      return { email: '', name: 'Friend' };
    }
  };

  const prepareFinishSetup = async (knownEmail?: string) => {
    const identity = await readSessionIdentity();
    draftRef.current.email = knownEmail || identity.email;
    draftRef.current.name = identity.name || clampName((knownEmail ?? '').split('@')[0]) || 'Friend';
    draftRef.current.challengePath = false;
    finishingSetupRef.current = true;
  };

  // ── Onboarding flow: avatarExam -> createAccount -> walkthrough -> focusGoal ──
  const handleAvatarExamComplete = (data: { avatar: string; examTypes: ExamType[]; customExam?: CustomExam; classTwelveStream?: ClassTwelveStream }) => {
    draftRef.current.avatar = data.avatar;
    draftRef.current.examTypes = data.examTypes;
    draftRef.current.customExam = data.customExam;
    draftRef.current.classTwelveStream = data.classTwelveStream;
    draftRef.current.challengePath = false;
    // Already signed in (finished a challenge, now wants regular TINT):
    // skip account creation and go straight to the walkthrough.
    setScreen(upgradingFromChallengeRef.current || finishingSetupRef.current ? 'walkthrough' : 'createAccount');
  };

  // ── 7 Day Lock In: avatarExam -> createAccount -> challengeIntro -> challengeSetup -> challengeHome ──
  const handleChallengeChosen = (avatar: string) => {
    draftRef.current.avatar = avatar;
    draftRef.current.examTypes = [];
    draftRef.current.customExam = undefined;
    draftRef.current.classTwelveStream = undefined;
    draftRef.current.challengePath = true;
    setScreen('createAccount');
  };

  // "Use TINT for studying" after leaving or finishing a Lock In. The account
  // already exists, so there is no avatar/exam step: it goes straight into the
  // same walkthrough and focus-goal screens as a new signup. The avatar they
  // already have is kept (the default star unless they picked another), and a
  // pop-up in the app offers to change it. With no exam picked they get the
  // hidden 'General' exam, which marks this as a studying account so it does
  // not reopen on the Lock In screen (see isChallengeOnly).
  const handleUpgradeFromChallenge = () => {
    const user = appState.user;
    if (!user) {
      setScreen('avatarExam');
      return;
    }
    const d = draftRef.current;
    d.name = user.name;
    d.email = user.email;
    d.avatar = user.avatar || 'star';
    d.dailyFocusGoalMins = user.dailyFocusGoalMins ?? 60;
    d.examTypes = (user.examTypes?.length ?? 0) > 0 ? (user.examTypes as ExamType[]) : ['GENERAL'];
    d.customExam = user.customExam;
    d.classTwelveStream = user.classTwelveStream;
    d.challengePath = false;
    upgradingFromChallengeRef.current = true;
    setScreen('walkthrough');
  };

  // Same clean-up as the Profile screen's log out, plus the challenge's own
  // local copy and scheduled notifications.
  const handleChallengeLogout = async () => {
    await flushScheduleSync();
    supabase.auth.signOut().catch(() => {});
    await Promise.all([
      StorageService.clearAllUserData(),
      saveFocusLog([]),
      saveBestFlameMins(0),
      clearActiveSession(),
      clearLocalChallenge(),
      cancelChallengeNotifications(),
      clearLeftoversOnLogout(),
    ]);
    handleLogout();
  };

  const handleLoginShortcut = () => {
    setLoginShortcut(true);
    setScreen('createAccount');
  };

  // ProfileScreen already signed out of Supabase and wiped local device
  // data before calling this — this just resets in-memory navigation state
  // and kicks off a fresh anonymous session, the same state a brand-new
  // install would boot into.
  const handleLogout = () => {
    clearTour();
    // Belt-and-braces alongside the native service's own endAtMs self-stop
    // (see BlockingForegroundService) — a stray leftover session (app
    // killed mid-session, timer that never fired) shouldn't keep blocking
    // apps after the account that started it has logged out.
    stopAppBlocking();
    userIdRef.current = null;
    setTaskSession(null);
    setTaskDone(null);
    setShowTabs(false);
    setLoginShortcut(false);
    upgradingFromChallengeRef.current = false;
    finishingSetupRef.current = false;
    draftRef.current.challengePath = false;
    setRecapData(null);
    recapCheckedRef.current = false;
    setMotivationMessage(null);
    motivationCheckedRef.current = false;
    setAppState({ user: null, streak: 0, longestStreak: 0, lastActiveDate: null, history: [], totalTasksCompleted: 0 });
    tabFadeAnim.setValue(0);
    setScreen('avatarExam');
    // No anonymous-session fallback to re-establish here (this project has
    // it disabled) — userIdRef just stays null until the next explicit
    // signup/login.
  };

  // Tail of onboarding — persists the full profile (avatar/exams from step 1,
  // name/email from signup, the future goal from the walkthrough, and the
  // daily-focus-goal minutes just set here), then lands in the app.
  const handleFocusGoalComplete = (mins: number) => {
    const { avatar, examTypes, customExam, classTwelveStream, name, email, futureGoal } = draftRef.current;
    finishOnboarding({
      name, email, examTypes, customExam, classTwelveStream, avatar, futureGoal: futureGoal ?? null,
      createdAt: new Date().toISOString(), dailyFocusGoalMins: mins,
    });
  };

  const finishOnboarding = (user: UserProfile) => {
    const cameFromChallenge = upgradingFromChallengeRef.current;
    // Only a brand-new sign-up gets the tour (not an account finishing its setup, not one coming from a Lock In).
    const brandNew = !cameFromChallenge && !finishingSetupRef.current;
    upgradingFromChallengeRef.current = false;
    finishingSetupRef.current = false;
    // The Lock In time earned before this account became a regular one goes to
    // the leaderboard as soon as it is one (see the credit effect above).
    if (cameFromChallenge) creditSyncPendingRef.current = true;
    // Defensive, same as logout's clearing — local storage isn't namespaced
    // per-account, so without this a brand-new signup on a device someone
    // else (or a previous test account) used could silently inherit a
    // leftover in-progress focus session and have it "auto-complete" the
    // moment the app opens, logging time the new account never spent focusing.
    void clearActiveSession();
    void saveFocusLog([]);
    void saveBestFlameMins(0);

    StorageService.saveUser(user)
      .then(() => StorageService.getAppState())
      .then(state => StorageService.saveAppState({ ...state, user }))
      .then(() => StorageService.getAppState())
      .then(async state => {
        setAppState(state);
        setShowTabs(true);
        setScreen('todo');
        if (brandNew) startTour();
        if (cameFromChallenge) setAvatarPending(true);
        Animated.timing(tabFadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();

        if (!userIdRef.current) {
          userIdRef.current = await withTimeout(ensureSession(), REMOTE_TIMEOUT_MS, null);
        }
        if (userIdRef.current && state.user) {
          // The email is already sitting on state.user — it was set from
          // the signup form itself (or is '' for a guest). Re-fetching it
          // via getUser() was a pointless extra network call (no timeout
          // on it either) standing between a successful signup and this
          // profile actually reaching Supabase.
          const result = await saveNewUserToSupabase(userIdRef.current, state.user.email, state.user);
          // This write silently failing (network, RLS, anything) is exactly
          // what's been making login look broken after a seemingly-successful
          // signup — the account authenticates fine but has no profile row,
          // so every later login finds "nothing to load" and bounces back to
          // onboarding. Surfacing it here means the *next* failure shows its
          // real cause instead of vanishing into a console no one can see on
          // a release build.
          if (!result.success) {
            tintAlert(
              'Your account needs one more step',
              `Signed up, but your profile couldn't be saved yet: ${result.error ?? 'unknown error'}. Check your connection. TINT will try again the next time you open it.`
            );
          }
        } else if (!userIdRef.current) {
          tintAlert(
            'Your account needs one more step',
            'Signed up, but no account id was available to save your profile against — please check your connection and try signing up again.'
          );
        }
      });
  };

  const handleSignedUp = ({ name, email, userId }: { name: string; email: string; userId?: string }) => {
    draftRef.current.name = name;
    draftRef.current.email = email;
    // Trust the id the signup call itself returned over whatever boot's
    // ensureSession() came up with — if that ran into the same slow/flaky
    // network this whole flow has been fighting, userIdRef could still be
    // null here, and finishOnboarding's own fallback re-fetch is one more
    // thing that could independently fail and leave the account with no
    // profile row at all.
    if (userId) userIdRef.current = userId;
    setScreen(draftRef.current.challengePath ? 'challengeIntro' : 'walkthrough');
    const { avatar, examTypes, customExam, classTwelveStream, dailyFocusGoalMins } = draftRef.current;
    const user: UserProfile = {
      name, email, examTypes, customExam, classTwelveStream, avatar, futureGoal: null,
      createdAt: new Date().toISOString(), dailyFocusGoalMins,
    };
    // The challenge path never reaches finishOnboarding, so the in-memory
    // profile is set here (the walkthrough path sets it at the end).
    if (draftRef.current.challengePath) setAppState(prev => ({ ...prev, user }));
    void saveOnboardingProgress(user);
  };

  const handleLoggedIn = async (hasProfile: boolean, userId?: string, googleEmail?: string) => {
    // signInWithPassword's own response already carries the user id — a
    // separate getUser() call here was a fully redundant network round
    // trip on every login, adding to the perceived delay for no reason.
    if (userId) {
      userIdRef.current = userId;
    } else {
      const TIMED_OUT = Symbol('timed-out');
      const result = await Promise.race([
        supabase.auth.getUser(),
        new Promise<typeof TIMED_OUT>(resolve => setTimeout(() => resolve(TIMED_OUT), REMOTE_TIMEOUT_MS)),
      ]);
      const user = result === TIMED_OUT ? null : result.data.user;
      userIdRef.current = user?.id ?? userIdRef.current;
    }

    if (hasProfile && userIdRef.current) {
      // Bounded the same way as the boot-time load — without this, a
      // slow/cold connection left the screen stuck on whatever it was
      // showing (createAccount, mid Google sign-in) with no error and no
      // way forward, since nothing here ever timed out on its own.
      // resetLocalLogs=true: same cross-account leak finishOnboarding
      // already guards against (local storage isn't namespaced per-account)
      // — but that only covered the fresh-signup path. Logging into an
      // *existing* account (this path, including Google) skipped it
      // entirely: whatever focus/distraction log a previous account left in
      // AsyncStorage on this device would silently blend into this
      // account's numbers the moment its next session completed (the
      // leaderboard's "3 hours showing as 7" bug — someone else's leftover
      // local minutes getting added on top of a real new session and pushed
      // straight to this account's own Supabase row). This makes
      // loadUserFromSupabase overwrite local focus/distraction logs with
      // this account's own synced history instead of leaving the stale
      // ones in place.
      finishingSetupRef.current = false;
      const outcome = await loadProfile(userIdRef.current, true, REMOTE_TIMEOUT_MS);
      if (outcome.kind === 'found') {
        const loaded = outcome.state;
        // Same reasoning, for the active-session descriptor: if a previous
        // account on this device left a focus session running when the app
        // got killed, its stale descriptor would still be sitting in
        // AsyncStorage, and the next time this newly-logged-in account
        // opened the Focus tab, FocusScreen would find that leftover
        // session past its planned end time and log its *full* duration as
        // a session this account never ran.
        void clearActiveSession();
        setAppState(loaded);
        if (isChallengeOnly(loaded.user)) {
          setScreen('challengeHome');
          return;
        }
        setShowTabs(true);
        setScreen('todo');
        Animated.timing(tabFadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
        return;
      }
      // Distinguishes "this account genuinely has no profile row" (send them
      // through onboarding, the existing behavior below) from "the read
      // itself failed" (network, RLS, a timeout) — the two used to look
      // identical from here, which is exactly why login bouncing back to
      // onboarding was impossible to diagnose without device logs.
      if (outcome.kind === 'error') {
        tintAlert('Couldn\'t log in', `You are signed in, but loading your data failed: ${outcome.message} Check your connection and try again.`);
        return;
      }
    }
    // Signed in (Google or email + password) but this account has no profile
    // row: a brand-new Google user, or an account whose signup was cut off.
    // Either way the login itself is valid, so finish the setup for it. It
    // never asks them to sign up a second time (that failed with "already
    // registered", which is what trapped people in the avatar-screen loop).
    if (!userIdRef.current) {
      tintAlert('Couldn\'t log in', 'We could not confirm your sign-in. Check your connection and try again.');
      return;
    }
    const identity = await readSessionIdentity();
    const email = googleEmail || identity.email;
    // Came in through the 7 Day Lock In button: it already picked an avatar,
    // so treat this like finishing signup.
    if (draftRef.current.challengePath) {
      handleSignedUp({
        name: identity.name,
        email,
        userId: userIdRef.current ?? undefined,
      });
      return;
    }
    await prepareFinishSetup(email);
    setLoginShortcut(false);
    setScreen('avatarExam');
  };

  // Show the avatar pop-up a moment after the app is on screen, but only once
  // the daily message and recap are not showing (if one appears, this waits).
  useEffect(() => {
    if (!avatarPending || !showTabs || motivationMessage || recapData) return;
    const t = setTimeout(() => { setAvatarPending(false); setAvatarPromptOpen(true); }, 1500);
    return () => clearTimeout(t);
  }, [avatarPending, showTabs, motivationMessage, recapData]);

  const handleStateChange = (newState: AppState) => {
    StorageService.saveAppState(newState);
    setAppState(newState);
    if (userIdRef.current) {
      void syncAppStateToSupabase(userIdRef.current, newState);
    }
  };

  // Swipe left/right between tabs. activeOffsetX/failOffsetY mean the pan
  // only "wins" once the drag is clearly horizontal, so nested horizontal
  // scrollers (date strip, category chips) keep working normally.
  const tabSwipeLocked = useTabSwipeLocked();
  const screenRef = useRef(screen);
  screenRef.current = screen;

  const goRelative = (direction: 1 | -1) => {
    const currentIndex = TAB_CONFIG.findIndex(t => t.id === screenRef.current);
    if (currentIndex === -1) return;
    const nextIndex = currentIndex + direction;
    if (nextIndex >= 0 && nextIndex < TAB_CONFIG.length) {
      navigateTo(TAB_CONFIG[nextIndex].id);
    }
  };

  // NOTE: this used to also compose with Gesture.Native() to try to stop it
  // competing with buttons for the touch responder — that broke vertical
  // scrolling on every screen instead (Gesture.Native() isn't meant to be
  // attached blanket-style over an arbitrary subtree with its own nested
  // ScrollViews; it's for pairing with one specific native-backed
  // component). Reverted to plain Pan with wide activation thresholds,
  // which is what actually keeps it from claiming ordinary taps/scrolls —
  // it only starts tracking once movement is clearly a deliberate
  // horizontal swipe.
  const swipeGesture = Gesture.Pan()
    .enabled(showTabs && !tabSwipeLocked)
    .activeOffsetX([-35, 35])
    .failOffsetY([-20, 20])
    .onEnd(event => {
      'worklet';
      if (Math.abs(event.translationX) < 60) return;
      runOnJS(goRelative)(event.translationX < 0 ? 1 : -1);
    });

  // Mini-player shows whenever a session is actively running and the Focus
  // tab, where every session (from the dial or from a Today task) runs, isn't
  // the screen showing.
  const miniPlayerVisible = focusStatus.active && screen !== 'focus';

  const handleMiniPlayerPress = () => navigateTo('focus');

  return (
    <View style={styles.root}>
      <GestureDetector gesture={swipeGesture}>
        <View style={styles.swipeArea}>
          {screen === 'walkthrough' && (
            <WalkthroughScreen onDone={handleWalkthroughDone} />
          )}
          {screen === 'avatarExam' && (
            <AvatarExamScreen
              onComplete={handleAvatarExamComplete}
              onLogin={handleLoginShortcut}
              onChallenge={upgradingFromChallengeRef.current || finishingSetupRef.current ? undefined : handleChallengeChosen}
              showLogin={!upgradingFromChallengeRef.current}
            />
          )}
          {screen === 'challengeIntro' && (
            <ChallengeIntroScreen
              avatar={appState.user?.avatar ?? draftRef.current.avatar}
              onDone={() => setScreen('challengeSetup')}
              onClose={regularAccount ? leaveLockIn : undefined}
            />
          )}
          {screen === 'challengeSetup' && (
            <ChallengeSetupScreen
              onStarted={() => setScreen('challengeHome')}
              onLogout={() => void handleChallengeLogout()}
              onAccountDeleted={handleLogout}
              onExit={regularAccount ? leaveLockIn : undefined}
            />
          )}
          {screen === 'challengeHome' && (
            <ChallengeHomeScreen
              onRestart={() => setScreen('challengeSetup')}
              onUpgrade={handleUpgradeFromChallenge}
              onAccountDeleted={handleLogout}
              onExit={regularAccount ? leaveLockIn : undefined}
            />
          )}
          {screen === 'createAccount' && (
            <CreateAccountScreen
              onSignedUp={handleSignedUp}
              onLoggedIn={handleLoggedIn}
              onBack={loginShortcut ? undefined : () => setScreen('avatarExam')}
              initialMode={loginShortcut ? 'login' : 'signup'}
              avatar={draftRef.current.avatar}
            />
          )}
          {screen === 'focusGoal' && (
            <FocusGoalScreen onComplete={handleFocusGoalComplete} />
          )}
          {/* Today and Focus stay mounted (visibility toggled via
              display:none) instead of being swapped in and out of the tree —
              otherwise navigating away destroys their state, which is
              exactly what was happening to a running Focus session the
              moment you switched tabs. Progress and Rank don't hold any
              timer/session state worth preserving, so they stay simple
              mount-on-visit — keeping four heavy screens (charts, podium,
              animations) alive simultaneously all the time was the likely
              cause of the app feeling sluggish.

              Onboarding screens are the one exception: they fully unmount
              these two instead of just hiding them. Stacking a third heavy
              animated screen (the avatar wall) on top of two already-mounted
              ones was crashing on-device — this is a dev-only preview
              flow, so losing an in-progress session for the rare case where
              one happens to be running when it's opened is an acceptable
              trade for not crashing. */}
          {showTabs && splashReveal && !ONBOARDING_SCREENS.has(screen) && (
            <View style={[styles.tabScreenSlot, screen !== 'todo' && styles.hidden]}>
              <TodoScreen
                appState={appState}
                onStateChange={handleStateChange}
                userId={userIdRef.current ?? undefined}
                onNavigateProfile={() => navigateTo('profile')}
                visible={screen === 'todo'}
                runningTaskId={taskSession?.id ?? null}
                onStartTask={startTaskSession}
                onResumeTask={resumeTaskSession}
                taskDone={taskDone}
              />
            </View>
          )}
          {/* Mounted only once the splash is gone: the Focus tab is not what
              opens first, and mounting it together with Today under the splash
              was a second heavy screen competing with the animation. */}
          {showTabs && splashGone && !ONBOARDING_SCREENS.has(screen) && (
            <View style={[styles.tabScreenSlot, screen !== 'focus' && styles.hidden]}>
              {/* While a Today task's timer runs, its own instance (one per
                  task, so each starts fresh) takes the tab and the dial
                  instance stays mounted but hidden. */}
              <FocusScreen
                userId={userIdRef.current ?? undefined}
                visible={screen === 'focus' && !taskSession}
                sessionSource="tab"
                onMinimize={() => navigateTo('todo')}
                onBack={() => navigateTo('accessories')}
                onOpenSettings={() => navigateTo('settings')}
              />
              {taskSession && (
                <FocusScreen
                  key={taskSession.id}
                  userId={userIdRef.current ?? undefined}
                  externalTask={taskSession}
                  visible={screen === 'focus'}
                  sessionSource="task"
                  onMinimize={() => navigateTo('todo')}
                  onExternalFinish={handleTaskFinish}
                  onExternalExit={handleTaskExit}
                />
              )}
            </View>
          )}
          {screen === 'accessories' && (
            <ProductivityScreen
              appState={appState}
              onOpenTimer={() => navigateTo('focus')}
              onOpenStopwatch={() => setStopwatchOpen(true)}
              onOpenLockIn={() => void openLockIn()}
            />
          )}
          {screen === 'settings' && <SettingsScreen onShowTutorial={() => { requestTutorial(); navigateTo('todo'); }} />}
          {screen === 'leaderboard' && <LeaderboardScreen appState={appState} userId={userIdRef.current ?? undefined} />}
          {screen === 'profile' && (
            <ProfileScreen
              appState={appState}
              onStateChange={handleStateChange}
              onBack={() => navigateTo('todo')}
              onLogout={handleLogout}
            />
          )}
        </View>
      </GestureDetector>

      {miniPlayerVisible && !ONBOARDING_SCREENS.has(screen) && screen !== 'profile' && (
        <FocusMiniPlayer
          title={focusStatus.title}
          timeLeft={focusStatus.timeLeft}
          paused={focusStatus.paused}
          onPress={handleMiniPlayerPress}
          bottomOffset={showTabs ? 100 : 24}
        />
      )}

      {/* The schedule's live bar (Work black, Break white). It gives way to a running focus session's bar, and
          to the Focus tab, which has its own full-screen timer. */}
      {!ONBOARDING_SCREENS.has(screen) && screen !== 'profile' && (
        <ScheduleNowBar bottomOffset={showTabs ? 100 : 24} hidden={miniPlayerVisible || screen === 'focus'} />
      )}

      {showTabs && !ONBOARDING_SCREENS.has(screen) && (
        <Animated.View style={[styles.tabBar, { opacity: tabFadeAnim }]}>
          {TAB_CONFIG.map(tab => {
            // the timer is opened from Accessories, so that tab stays lit while it is on screen
            const isActive = screen === tab.id || (tab.id === 'accessories' && screen === 'focus');
            return (
              <TouchableOpacity
                key={tab.id}
                style={styles.tabItem}
                onPress={() => navigateTo(tab.id)}
                activeOpacity={0.7}
              >
                <View style={[styles.tabIconContainer, isActive && styles.tabIconActive]}>
                  <Ionicons
                    name={isActive ? tab.icon : (`${tab.icon}-outline` as any)}
                    size={20}
                    color={isActive ? Colors.primary : Colors.textSecondary}
                  />
                </View>
                <Text style={[styles.tabLabel, isActive && styles.tabLabelActive]}>
                  {tab.label}
                </Text>
                {isActive && <View style={styles.tabDot} />}
              </TouchableOpacity>
            );
          })}
        </Animated.View>
      )}

      {stopwatchOpen && <StopwatchScreen onClose={() => setStopwatchOpen(false)} />}

      {tourStep !== null && inMainApp && !permGateOpen && (
        <AppTour step={tourStep} onNext={() => nextTour(tourStep)} onSkip={endTour} />
      )}

      {permGateOpen && inMainApp && (
        <View style={StyleSheet.absoluteFill}>
          <PermissionGate onDone={() => setPermGateOpen(false)} onLogout={() => { setPermGateOpen(false); handleLogout(); }} />
        </View>
      )}

      {recapData && (
        <DailyRecapCard
          visible
          data={recapData}
          onClose={() => {
            void markRecapShown(recapData.dateKey);
            setRecapData(null);
            void checkMotivation();
          }}
        />
      )}

      <MotivationalPostcard
        visible={!!motivationMessage}
        message={motivationMessage}
        goalText={appState.user?.futureGoal?.text ?? null}
        onClose={() => setMotivationMessage(null)}
      />
      {!splashGone && (
        <Animated.View
          pointerEvents={screen === 'boot' ? 'auto' : 'none'}
          style={[styles.splashOverlay, { opacity: splashFade }]}
        >
          <View style={styles.bootScreen}>
            <SplashAnimation onReveal={() => setSplashReveal(true)} onFinish={() => setSplashAnimDone(true)} />
            {bootSlow && screen === 'boot' && (
              <View style={styles.bootSlowBox}>
                <Text style={styles.bootSlowTitle}>Taking longer than usual</Text>
                <Text style={styles.bootSlowBody}>
                  We could not reach the server. Check your internet connection.
                </Text>
                <TouchableOpacity
                  style={styles.bootSlowButton}
                  onPress={() => setBootAttempt(n => n + 1)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.bootSlowButtonText}>Try again</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </Animated.View>
      )}
      <AvatarPrompt
        visible={avatarPromptOpen && showTabs}
        current={appState.user?.avatar ?? 'star'}
        onSave={avatar => {
          setAvatarPromptOpen(false);
          if (appState.user) handleStateChange({ ...appState, user: { ...appState.user, avatar } });
        }}
        onSkip={() => setAvatarPromptOpen(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  swipeArea: {
    flex: 1,
  },
  // Boot resolves within a few seconds even on a bad connection (see the
  // timeouts above), but rendering literally nothing here for that whole
  // stretch reads as the app being frozen rather than loading.
  bootScreen: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
  },
  // The splash sits on top of everything until the first screen is ready.
  splashOverlay: {
    ...StyleSheet.absoluteFillObject, zIndex: 100, elevation: 100, backgroundColor: T('#080808'),
  },
  // "Taking longer than usual" notice, drawn over the bottom of the splash.
  bootSlowBox: {
    position: 'absolute', left: 24, right: 24, bottom: 64, alignItems: 'center',
  },
  bootSlowTitle: {
    color: Colors.textPrimary, fontSize: 16, fontWeight: '600', textAlign: 'center',
  },
  bootSlowBody: {
    color: Colors.textSecondary, fontSize: 14, textAlign: 'center', marginTop: 6, lineHeight: 20,
  },
  bootSlowButton: {
    marginTop: 16, paddingHorizontal: 28, paddingVertical: 12,
    borderRadius: BorderRadius.full, backgroundColor: Colors.pop,
  },
  bootSlowButtonText: {
    color: T('#000'), fontSize: 15, fontWeight: '700',
  },
  tabScreenSlot: {
    ...StyleSheet.absoluteFillObject,
  },
  hidden: {
    display: 'none',
  },
  tabBar: {
    position: 'absolute',
    bottom: 24,
    left: 16,
    right: 16,
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.xl,
    paddingBottom: 12,
    paddingTop: 12,
    paddingHorizontal: 16,
    shadowColor: T('#000'),
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  tabIconContainer: {
    width: 40,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BorderRadius.sm,
  },
  tabIconActive: {
    backgroundColor: Colors.primaryGlow,
  },
  tabLabel: {
    ...Typography.labelSmall,
    color: Colors.textMuted,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  tabLabelActive: {
    color: Colors.primaryLight,
  },
  tabDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.primary,
  },
});
