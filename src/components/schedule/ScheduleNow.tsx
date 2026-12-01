import React, { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, Text, StyleSheet, TouchableOpacity, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Fonts } from '../../constants/theme';
import { Portal, useBackClose } from '../../utils/overlayPortal';
import { tintAlert } from '../../utils/dialog';
import { isNativeBlockingAvailable, missingBlockingPermissions, openBatterySettings } from '../../utils/appBlocking';
import { getSchedule, isScheduleReady } from '../../schedule/store';
import { blockingGap, gapMessage } from '../../schedule/gap';
import type { PendingTick } from '../../schedule/ticks';
import { skipBlock, tickBlock, usePendingTicks } from '../../utils/scheduleFocus';
import { formatClock } from '../../schedule/alertPlan';
import {
  countdownText, emergencyLeftText, focusText, progress, type ScheduleSession,
} from '../../schedule/nowSession';
import {
  leaveScheduleSession, resumeScheduleSession, scheduleEmergencyUnblock, skipBreakNow, useNowMs, useScheduleSession,
} from '../../utils/scheduleNow';
import { HoldButton } from '../HoldButton';
import { VOICE } from '../../constants/voice';
import { pickLine } from '../../schedule/alertCopy';

// While the schedule is running: a bar above the tab bar (black in a Work block, white in a Break) and, when it is
// tapped, the Now screen: the same big timer as a focus session, named after the block, with no pause button.
// The only ways out of a Work block are the emergency unblock (5 minutes, 2 a day) and "Leave session"
// (unlimited); time spent out of the session is not counted as focus.
//
// Also here: the "Did you do it?" bar that appears once a Work block is over (the tick unlocks at the end; only a ticked
// block's blocked time counts as focus time), and the one-time message when the phone had stopped TINT's blocking.

const ORANGE = '#FF6A00';
const palette = (work: boolean) => (work
  ? { bg: '#000000', text: '#FFFFFF', sub: '#BDBDBD', line: '#2A2A2A', btn: '#1A1A1A' }
  : { bg: '#FFFFFF', text: '#000000', sub: '#595959', line: '#E0E0E0', btn: '#F2F2F2' });

const blockName = (s: ScheduleSession) => s.title.trim() || (s.phase === 'break' ? 'Break' : 'Work');

const GAP_SHOWN_KEY = 'tint_gap_shown_v1';

export const ScheduleNowBar: React.FC<{ bottomOffset: number; hidden?: boolean }> = ({ bottomOffset, hidden }) => {
  const { session, refresh, justOpened, clearJustOpened } = useScheduleSession();
  const { pending } = usePendingTicks();
  const [open, setOpen] = useState(false);
  const live = session.phase === 'work' || session.phase === 'break';
  const now = useNowMs(live);

  // Coming back to TINT (for example from the "you left your session" notification) while out of a Work block
  // puts the person straight on the Now screen, where Resume is one tap.
  useEffect(() => {
    if (!justOpened) return;
    if (session.on) {
      if (session.phase === 'work' && session.left) setOpen(true);
      clearJustOpened();
    }
  }, [justOpened, session, clearJustOpened]);

  // The block ended while the screen was open: nothing to show any more.
  useEffect(() => { if (open && !live) setOpen(false); }, [open, live]);

  // The phone stopped TINT's blocking and it had to be started again (some phones do this when TINT is swiped away).
  // Said once per gap, and only when a Work block fell inside it. The person only has to have opened TINT, which started it again.
  useEffect(() => {
    if (!session.on || !(session.gapFromMs > 0)) return;
    let cancelled = false;
    let tries = 0;
    const attempt = async () => {
      if (cancelled) return;
      if (!isScheduleReady() && tries++ < 10) { setTimeout(attempt, 3000); return; }   // wait until the schedule has loaded
      const shown = await AsyncStorage.getItem(GAP_SHOWN_KEY).catch(() => null);
      if (cancelled || shown === String(session.gapFromMs)) return;
      await AsyncStorage.setItem(GAP_SHOWN_KEY, String(session.gapFromMs)).catch(() => {});
      const sched = getSchedule();
      const gap = blockingGap(sched.blocks, sched.holidays, session.gapFromMs, session.gapToMs, Date.now());
      if (!gap) return;
      const m = gapMessage(gap);
      tintAlert(m.title, m.message, [{ text: 'OK' }, { text: 'Battery settings', onPress: () => { void openBatterySettings(); } }]);
    };
    void attempt();
    return () => { cancelled = true; };
  }, [session.on, session.gapFromMs, session.gapToMs]);

  const tickBar = !hidden && pending.length > 0 && !open
    ? <TickBar tick={pending[0]} more={pending.length - 1} bottomOffset={bottomOffset + (live ? 68 : 0)} />
    : null;
  if (!live) return tickBar;
  const work = session.phase === 'work';
  const p = palette(work);
  const remaining = session.endMs - (session.left && work ? session.leftAtMs : now);   // stopped where it was when you left
  const unblocked = work && session.emergencyUntilMs > now;
  const label = session.left && work ? 'You left your session' : unblocked ? 'Unblocked' : work ? 'WORK' : 'BREAK';
  const sub = session.left && work ? 'Tap to resume' : blockName(session);
  const time = unblocked ? countdownText(session.emergencyUntilMs - now) : countdownText(remaining);
  const warn = work && (session.left || unblocked);

  return (
    <>
      {!hidden && !open && (
        <TouchableOpacity
          testID="schedule-now-bar"
          activeOpacity={0.85}
          onPress={() => setOpen(true)}
          style={[styles.bar, { bottom: bottomOffset, backgroundColor: p.bg, borderColor: warn ? ORANGE : p.line }]}
        >
          <View style={[styles.dot, { backgroundColor: warn ? ORANGE : p.text }]} />
          <View style={styles.textWrap}>
            <Text style={[styles.barLabel, { color: warn ? ORANGE : p.sub }]} numberOfLines={1}>{label}</Text>
            <Text style={[styles.barTitle, { color: p.text }]} numberOfLines={1}>{sub}</Text>
          </View>
          <Text style={[styles.barTime, { color: p.text }]}>{time}</Text>
          <Ionicons name="chevron-up" size={16} color={p.sub} />
        </TouchableOpacity>
      )}
      {tickBar}
      {open && <NowScreen session={session} now={now} onClose={() => setOpen(false)} onChanged={refresh} />}
    </>
  );
};

/** "Did you do it?" for a Work block that is over. Yes: its blocked time counts as focus time. No: it does not, and is not asked again. */
const TickBar: React.FC<{ tick: PendingTick; more: number; bottomOffset: number }> = ({ tick, more, bottomOffset }) => {
  const [busy, setBusy] = useState(false);
  const name = tick.title.trim() || 'Work block';
  const answer = async (yes: boolean) => {
    if (busy) return;
    setBusy(true);
    try { await (yes ? tickBlock(tick.key) : skipBlock(tick.key)); } finally { setBusy(false); }
  };
  return (
    <View testID="schedule-tick-bar" style={[styles.tick, { bottom: bottomOffset }]}>
      <View style={styles.textWrap}>
        <Text style={styles.tickLabel}>{VOICE.tick.title.toUpperCase()}{more > 0 ? `  ·  +${more} more` : ''}</Text>
        <Text style={styles.tickTitle} numberOfLines={1}>{name} · {focusText(tick.ms)} blocked</Text>
      </View>
      <Pressable testID="tick-no" onPress={() => void answer(false)} style={styles.tickNo} accessibilityRole="button" accessibilityLabel="No">
        <Text style={styles.tickNoText}>{VOICE.tick.no}</Text>
      </Pressable>
      <Pressable testID="tick-yes" onPress={() => void answer(true)} style={styles.tickYes} accessibilityRole="button" accessibilityLabel="Yes, I did it">
        <Ionicons name="checkmark" size={18} color="#000" />
        <Text style={styles.tickYesText}>{VOICE.tick.yes}</Text>
      </Pressable>
    </View>
  );
};

const NowScreen: React.FC<{ session: ScheduleSession; now: number; onClose: () => void; onChanged: () => void }> = ({ session, now, onClose, onChanged }) => {
  const [confirm, setConfirm] = useState<null | 'leave' | 'break'>(null);
  useBackClose(() => { if (confirm) setConfirm(null); else onClose(); });
  const work = session.phase === 'work';
  const isBreak = session.phase === 'break';
  const p = palette(work);
  const unblocked = work && session.emergencyUntilMs > now;
  const left = work && session.left;
  const noneLeft = session.emergencyUsed >= session.emergencyLimit;
  const clock = (ms: number) => formatClock(ms);
  // Out of the session the timer STOPS where it was when the person left; it does not run down without them.
  const shownEnd = left ? session.leftAtMs : now;
  const remaining = session.endMs - shownEnd;
  const away = left ? now - session.leftAtMs : 0;
  const seed = session.key || 'x';

  const missing = isNativeBlockingAvailable() ? missingBlockingPermissions() : [];
  const status = isBreak
    ? pickLine(VOICE.breakLines, seed)
    : left ? pickLine(VOICE.outLines, seed + Math.floor(away / 120_000))
    : unblocked ? `Unblocked for ${countdownText(session.emergencyUntilMs - now)}. This time doesn't count.`
    : missing.length > 0 ? 'Blocking needs permission. Open Schedule settings (the ⋯ button on the Today tab) and tap Allow.'
    : !session.hasApps ? 'No apps picked, so nothing is blocked. Choose them in Schedule settings (the ⋯ button).'
    : pickLine(VOICE.workLines, seed);
  const nextLine = isBreak && session.next ? `Next: ${session.next.title.trim() || (session.next.isBreak ? 'Break' : 'Work')} at ${clock(session.next.startMs)}` : '';

  const emergency = () => {
    if (noneLeft) return;
    tintAlert('Unblock for 5 minutes?', `${emergencyLeftText(session)}. Blocking comes back by itself, and these 5 minutes don't count as focus.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unblock', onPress: () => { scheduleEmergencyUnblock(); onChanged(); } },
    ]);
  };
  const leaveNow = () => { leaveScheduleSession(); setConfirm(null); onChanged(); };
  const resume = () => { resumeScheduleSession(); onChanged(); };
  const backToWork = () => { skipBreakNow(); setConfirm(null); onChanged(); };

  return (
    <Portal id="schedule-now">
      <View testID="schedule-now-screen" style={[styles.screen, { backgroundColor: p.bg }]}>
        <TouchableOpacity testID="now-close" onPress={onClose} style={styles.close} hitSlop={12}>
          <Ionicons name="chevron-down" size={28} color={p.text} />
        </TouchableOpacity>

        <View style={styles.center}>
          <Text style={[styles.kicker, { color: left || unblocked ? ORANGE : p.sub }]}>
            {left ? 'OUT OF SESSION' : unblocked ? 'UNBLOCKED' : work ? 'WORK' : 'BREAK'}
          </Text>
          <Text style={[styles.title, { color: p.text }]} numberOfLines={2}>{blockName(session)}</Text>
          <Text testID="now-countdown" style={[styles.timer, { color: p.text, opacity: left ? 0.35 : 1 }]}>{countdownText(remaining)}</Text>
          {left && <Text testID="now-away" style={styles.away}>Away {countdownText(away)}</Text>}
          <View style={[styles.track, { backgroundColor: p.line }]}>
            <View style={[styles.fill, { width: `${Math.round(progress(session.startMs, session.endMs, shownEnd) * 100)}%` }]} />
          </View>
          <View style={styles.ends}>
            <Text style={[styles.endText, { color: p.sub }]}>{clock(session.startMs)}</Text>
            <Text style={[styles.endText, { color: p.sub }]}>{clock(session.endMs)}</Text>
          </View>
          <Text testID="now-status" style={[styles.status, { color: left ? ORANGE : p.sub }]}>{status}</Text>
          {!!nextLine && <Text style={[styles.status, { color: p.sub, marginTop: 6 }]}>{nextLine}</Text>}
          {work && <Text style={[styles.status, { color: p.sub, marginTop: 6 }]}>Focus counted today: {focusText(session.focusMsToday)}</Text>}
        </View>

        {work && (
          <View style={styles.actions}>
            {(left || unblocked) ? (
              <Pressable testID="now-resume" onPress={resume} style={[styles.primary, { backgroundColor: ORANGE }]}>
                <Text style={styles.primaryText}>{left ? VOICE.resume : 'Block again'}</Text>
              </Pressable>
            ) : (
              <>
                <Pressable testID="now-emergency" onPress={emergency} disabled={noneLeft} style={[styles.secondary, { backgroundColor: p.btn, borderColor: p.line, opacity: noneLeft ? 0.45 : 1 }]}>
                  <Text style={[styles.secondaryText, { color: p.text }]}>Emergency unblock</Text>
                  <Text style={[styles.secondarySub, { color: p.sub }]}>{emergencyLeftText(session)} · 5 min</Text>
                </Pressable>
                <Pressable testID="now-leave" onPress={() => setConfirm('leave')} style={styles.linkBtn}>
                  <Text style={[styles.linkText, { color: p.sub }]}>{VOICE.leave.button}</Text>
                </Pressable>
              </>
            )}
          </View>
        )}
        {isBreak && (
          <View style={styles.actions}>
            <Pressable testID="now-back-to-work" onPress={() => setConfirm('break')} style={[styles.primary, { backgroundColor: ORANGE }]}>
              <Text style={styles.primaryText}>{VOICE.getBackToWork}</Text>
            </Pressable>
          </View>
        )}

        {/* Step 2 of 3 for leaving (Leave session, then this, then HOLD for 3 seconds), and the "give up your break?" question. */}
        {confirm !== null && (
          <Pressable testID="now-confirm" style={[StyleSheet.absoluteFill, styles.confirmWrap, { backgroundColor: work ? 'rgba(0,0,0,0.88)' : 'rgba(255,255,255,0.92)' }]} onPress={() => setConfirm(null)}>
            <View style={[styles.confirmCard, { backgroundColor: p.btn, borderColor: p.line }]}>
              {confirm === 'leave' ? (
                <>
                  <Text style={[styles.confirmTitle, { color: p.text }]}>{VOICE.leave.title}</Text>
                  <Text style={[styles.confirmBody, { color: p.sub }]}>{VOICE.leave.body}</Text>
                  <HoldButton testID="now-hold-leave" ms={3000} label={VOICE.leave.hold} doneLabel={VOICE.leave.held} onDone={leaveNow} />
                  <Text style={[styles.confirmHint, { color: p.sub }]}>{VOICE.leave.keepGoing}</Text>
                </>
              ) : (
                <>
                  <Text style={[styles.confirmTitle, { color: p.text }]}>{VOICE.skipBreak.title}</Text>
                  <Text style={[styles.confirmBody, { color: p.sub }]}>{VOICE.skipBreak.body}</Text>
                  <Pressable testID="now-skip-yes" onPress={backToWork} style={[styles.primary, { backgroundColor: ORANGE }]}>
                    <Text style={styles.primaryText}>{VOICE.skipBreak.yes}</Text>
                  </Pressable>
                  <Pressable testID="now-skip-no" onPress={() => setConfirm(null)} style={styles.linkBtn}>
                    <Text style={[styles.linkText, { color: p.sub }]}>{VOICE.skipBreak.no}</Text>
                  </Pressable>
                </>
              )}
            </View>
          </Pressable>
        )}
      </View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  bar: {
    position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 16, borderWidth: 1, paddingVertical: 10, paddingHorizontal: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 12, elevation: 8,
  },
  tick: {
    position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E0E0E0',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 12, elevation: 8,
  },
  tickLabel: { fontSize: 10.5, fontFamily: Fonts.bold, letterSpacing: 1, color: '#595959' },
  tickTitle: { fontSize: 13.5, fontFamily: Fonts.semibold, color: '#000', marginTop: 1 },
  tickNo: { paddingVertical: 8, paddingHorizontal: 10 },
  tickNoText: { fontSize: 14, fontFamily: Fonts.semibold, color: '#595959' },
  tickYes: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: ORANGE, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 14 },
  tickYesText: { fontSize: 14, fontFamily: Fonts.bold, color: '#000' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  textWrap: { flex: 1 },
  barLabel: { fontSize: 10.5, fontFamily: Fonts.bold, letterSpacing: 1 },
  barTitle: { fontSize: 13.5, fontFamily: Fonts.semibold, marginTop: 1 },
  barTime: { fontFamily: Fonts.pixel, fontSize: 20, marginRight: 2 },
  screen: { ...StyleSheet.absoluteFillObject, paddingTop: 54, paddingBottom: 36, paddingHorizontal: 24 },
  away: { fontFamily: Fonts.pixel, fontSize: 26, color: ORANGE, textAlign: 'center', marginTop: 2 },
  confirmWrap: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 },
  confirmCard: { width: '100%', maxWidth: 420, borderRadius: 22, borderWidth: 1, padding: 20, gap: 12 },
  confirmTitle: { fontSize: 22, fontFamily: Fonts.bold },
  confirmBody: { fontSize: 14, lineHeight: 20, fontFamily: Fonts.regular, marginBottom: 6 },
  confirmHint: { fontSize: 12.5, fontFamily: Fonts.regular, textAlign: 'center', marginTop: 2 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -10 },
  center: { flex: 1, justifyContent: 'center' },
  kicker: { fontSize: 12, fontFamily: Fonts.bold, letterSpacing: 2.5, textAlign: 'center' },
  title: { fontSize: 26, fontFamily: Fonts.semibold, textAlign: 'center', marginTop: 10 },
  timer: { fontFamily: Fonts.pixel, fontSize: 96, lineHeight: 104, textAlign: 'center', marginTop: 18 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 22 },
  fill: { height: '100%', backgroundColor: ORANGE },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  endText: { fontSize: 11.5, fontFamily: Fonts.regular },
  status: { fontSize: 13.5, fontFamily: Fonts.regular, textAlign: 'center', marginTop: 16, lineHeight: 19 },
  actions: { gap: 10 },
  primary: { borderRadius: 16, paddingVertical: 16, alignItems: 'center' },
  primaryText: { color: '#000', fontSize: 16, fontFamily: Fonts.bold },
  secondary: { borderRadius: 16, borderWidth: 1, paddingVertical: 13, alignItems: 'center' },
  secondaryText: { fontSize: 15, fontFamily: Fonts.semibold },
  secondarySub: { fontSize: 11.5, fontFamily: Fonts.regular, marginTop: 2 },
  linkBtn: { alignItems: 'center', paddingVertical: 10 },
  linkText: { fontSize: 14, fontFamily: Fonts.semibold, textDecorationLine: 'underline' },
});
