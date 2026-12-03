// The words of every TINT alert, in the owner's voice: "Come on, we've got this." Plain logic, no phone code, tested in
// alertCopy.test.ts. An alert is a normal Android notification, like any other app's: a bold TITLE with the facts
// (what, when, how long) and under it the BODY, one of several lines picked so the same alert always gets the same line.
// No timers, colours or pictures: only the always-on schedule card has those.

/** The colour of the card: the app's palette. black = work and progress, white = a break, grey = night, orange = something
 *  to come back to or to celebrate. (The phone's notification code, AlertCards.kt, knows what each looks like.) */
export type AlertLook = 'black' | 'white' | 'orange' | 'grey' | 'graphite' | 'stone';

/** The card colour that matches a schedule block's colour (layout.ts BLOCK_COLORS), so a "starts soon" alert looks like
 *  the block it is about. Unknown colours give undefined (the alert keeps its usual look). */
export function lookOfBlockColor(hex: string | undefined): AlertLook | undefined {
  switch ((hex ?? '').toUpperCase()) {
    case '#000000': return 'black';
    case '#292929': return 'grey';
    case '#434343': return 'graphite';
    case '#767676': return 'stone';
    case '#F5F5F5': return 'white';
    case '#FF6A00': return 'orange';
    default: return undefined;
  }
}

export interface AlertCard {
  /** Bold: what this is, with the facts ("Deep work starts at 9:00 AM"). */
  title: string;
  /** Under it: the line in TINT's voice. */
  body: string;
  look: AlertLook;
}

/** A small stable number from text (so the same alert id always picks the same line). */
export function hashSeed(seed: string): number {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h * 33) ^ seed.charCodeAt(i)) >>> 0;
  return h;
}
export function pickLine<T>(pool: readonly T[], seed: string): T {
  return pool[hashSeed(seed) % pool.length];
}

// The small face that ends many lines (":)", ":D", ";)", ":O", ":P", ":|", ":("). It is always the LAST thing in a message,
// so when a line is joined with facts ("... Nice work. 45 minutes of focus.") the face moves to the very end.
const FACE_END = /\s(:\)|:D|;\)|:O|:P|:\||:\()$/;
export function splitFace(line: string): { text: string; face: string } {
  const m = FACE_END.exec(line);
  if (!m) return { text: line, face: '' };
  const text = line.slice(0, m.index);
  return { text: /[.!?]$/.test(text) ? text : `${text}.`, face: ` ${m[1]}` };
}

// ── 1. Work starts in 5 minutes ──
export const WORK_SOON_LINES = [
  'Work starts in 5. You got this :)',
  'Almost time. Get ready to lock in.',
  '5 minutes to go. Let’s get into it.',
  'Your next session starts in 5.',
  'Almost time. Your next task is waiting.',
  '5 minutes. Then we’re locked in ;)',
  'Get ready. It’s almost time to focus.',
  'Your next block starts soon. Let’s make it count :D',
  'Heads up: work starts in 5. Phone down, brain on.',
  'Five minutes and we begin. Water? Snack? Go.',
] as const;

// ── 2. Break approaching ──
export const BREAK_SOON_LINES = [
  'Break in 5. Finish strong :)',
  '5 minutes left. Start wrapping things up.',
  'Almost break time. Keep going.',
  '5 minutes to go. You’re almost there.',
  'Your break is coming up. Finish this bit.',
  'Almost time to reset.',
  'Break in 5. One last push ;)',
  'Break in 5. Finish the thought, then breathe.',
  'Nearly there. Your break is almost yours :D',
] as const;

// ── 3. Left the session ──
export const LEFT_2MIN_LINES = [
  'Hey, you stepped away. Your session is still running :O',
  'Your session is still going. Come back when you’re ready.',
  'Still with us? Your focus block is waiting.',
  'Looks like you stepped away. Let’s get back to it.',
  'Psst. Your session is still going. No pressure.',
  'Quick break? Your focus block is still here :)',
] as const;
export const LEFT_10MIN_LINES = [
  'You’ve been away for 10 minutes. Ready to jump back in?',
  'Your session is still running. Let’s get back to it :(',
  '10 minutes away. No worries. Let’s keep going.',
  'Ready when you are. Your session is still here.',
  'Ten minutes already. Whenever you’re ready, we’re here :|',
  'Still away? No guilt. Let’s ease back in.',
] as const;

// ── 4. Focus session over ──
export const SESSION_OVER_LINES = [
  'Session complete. Nice work :D',
  'You did it. That block is done.',
  'Focus session complete. Take a breather.',
  'That’s one done. Nice job showing up.',
  'You’re done here. Time to reset.',
  'Session complete. Keep the momentum going ;)',
  'Block done. You showed up, and it counts.',
  'Another one down. Proud of you :)',
] as const;

// ── 5. 7 Day Lock In complete ──
export const LOCK_IN_DONE_LINES = [
  'You did it. 7 days locked in :D',
  '7 days complete. Look at you go.',
  'One whole week. You showed up every day.',
  '7 Day Lock In complete. Keep that momentum.',
  'Seven days down. That’s what consistency looks like.',
  'You made it through 7 days. Nice work :)',
  'A full week, no reels. Take a bow.',
] as const;

// ── 6. Morning ──
export const MORNING_LINES = [
  'Your plan is ready. Let’s make today count :)',
  'Morning. Your day is already planned. Let’s go.',
  'New day. New chance to move closer.',
  'Your plan is set. Time to get started.',
  'Today’s ready for you. Let’s lock in ;)',
  'You know what needs to get done. Let’s do it.',
  'Good morning. One day closer.',
  'Your goals aren’t going anywhere. Let’s get after them :P',
  'Rise and focus. Your plan is waiting.',
  'Fresh day, fresh page. Let’s fill it.',
] as const;

// ── 7. Night / tomorrow ──
export const NIGHT_LINES = [
  'Tomorrow starts tonight. Got a plan? ;)',
  'Before you sleep, let’s set tomorrow up.',
  'Today’s done. What are we getting done tomorrow?',
  'Set tomorrow up now. Future you will thank you :)',
  'One last thing: plan tomorrow.',
  'Tomorrow is another chance to show up.',
  'Give tomorrow a head start. Make your plan.',
  'Ready for tomorrow? Let’s set it up.',
  'Two minutes now saves a messy morning :P',
  'Nothing on tomorrow yet. Want a head start?',
] as const;

// ── 8. Daily progress (partway to the goal). {done} {goal} {left} are like "1h 20m", {pct} like "67%" ──
export const PROGRESS_LINES = [
  '{done} of {goal} today. You’re getting there :)',
  '{done} done. {left} to go.',
  'You’ve locked in for {done} today. Nice.',
  '{done} down. Keep the momentum.',
  'Today: {done} / {goal}. Almost there.',
  '{left} left. You’ve got this ;)',
  'You’re {pct} there today. Keep going.',
  'Nice work today. {done} locked in :D',
  '{done} in the bank. {left} more and you’re there.',
  'Steady does it. {done} so far, {left} to go.',
] as const;

// ── 8b. Daily goal reached / day still open ──
export const GOAL_REACHED_LINES = [
  '{done} of focus today. Nice work :D',
  'Goal done. {done} locked in today.',
  'You hit your goal with {done}. Go enjoy it.',
  '{done} today. That’s the goal. Well played :)',
] as const;
export const DAY_OPEN_LINES = [
  'Your day is still open. One focus session gets you going :)',
  'Nothing logged yet. One block and you’re off.',
  'A fresh day. Start with one small block.',
] as const;

// ── 9. TINT stopped (clear, not motivational) ──
export const STOPPED_LINES = [
  'TINT stopped. Tap to turn blocking back on :(',
  'Blocking is off. Tap to turn it back on.',
  'TINT stopped blocking. Tap to resume.',
  'Your blocking is paused. Tap to turn it back on.',
  'Uh oh, blocking stopped. Tap to switch it back on :O',
  'TINT took a nap. Tap to wake it up.',
] as const;

// ── helpers for the facts ──

/** 80 -> "1h 20m", 40 -> "40m", 120 -> "2h". */
export function shortMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

/** Local clock time as "9:00 AM". */
export function clockText(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const nameOf = (title: string, fallback: string) => title.trim() || fallback;
const isGenericBreak = (title: string) => !title.trim() || title.trim().toLowerCase() === 'break';

/** 1. Work starts soon. */
export function workSoonCard(seed: string, title: string, startMs: number): AlertCard {
  return { title: `${nameOf(title, 'Work')} starts at ${clockText(startMs)}`, body: pickLine(WORK_SOON_LINES, seed), look: 'black' };
}

/** 2. A break is about to start. */
export function breakSoonCard(seed: string, title: string, startMs: number): AlertCard {
  return { title: `${isGenericBreak(title) ? 'Break' : title.trim()} at ${clockText(startMs)}`, body: pickLine(BREAK_SOON_LINES, seed), look: 'white' };
}

/** 3. Left the session. `stage` 1 = after 2 minutes, 2 = after 10. */
export function leftSessionCard(seed: string, stage: 1 | 2, leftText: string): AlertCard {
  return { title: `Out of session · ${leftText}`, body: pickLine(stage === 1 ? LEFT_2MIN_LINES : LEFT_10MIN_LINES, seed), look: 'orange' };
}

/** 4. A focus session ended. `progress` is what today's total is now. */
export function sessionOverCard(seed: string, durationMins: number, progress?: { doneMin: number; goalMin: number } | null): AlertCard {
  const mins = Math.max(1, Math.round(durationMins));
  let facts = `${mins} minute${mins === 1 ? '' : 's'} of focus.`;
  if (progress && progress.goalMin > 0) {
    facts += progress.doneMin >= progress.goalMin
      ? ` Daily goal reached: ${shortMinutes(progress.doneMin)} today.`
      : ` Today: ${shortMinutes(progress.doneMin)} of ${shortMinutes(progress.goalMin)}.`;
  }
  const { text, face } = splitFace(pickLine(SESSION_OVER_LINES, seed));
  return { title: 'Focus session over', body: `${text} ${facts}${face}`, look: 'black' };
}

/** 5. The 7 Day Lock In is complete. */
export function lockInDoneCard(seed: string): AlertCard {
  return { title: '7 Day Lock In complete', body: pickLine(LOCK_IN_DONE_LINES, seed), look: 'orange' };
}

/** 6. Good morning, with a plan for today. `first` is the first Work block of the day. */
export function morningCard(seed: string, blockCount: number, first: { title: string; startMs: number } | null): AlertCard {
  const line = pickLine(MORNING_LINES, seed);
  const { text, face } = splitFace(line);
  return {
    title: `Good morning · ${blockCount} block${blockCount === 1 ? '' : 's'} today`,
    body: first ? `${text} First: ${nameOf(first.title, 'Work')} at ${clockText(first.startMs)}.${face}` : line,
    look: 'white',
  };
}

/** 7. Night: nothing planned for tomorrow yet. */
export function nightCard(seed: string): AlertCard {
  return { title: 'Nothing planned for tomorrow', body: pickLine(NIGHT_LINES, seed), look: 'grey' };
}

/** 8. Daily progress when partway to the goal; other states keep their own plain words. */
export function progressCard(seed: string, doneMin: number, goalMin: number): AlertCard | null {
  if (!(goalMin > 0)) return null;
  const done = Math.max(0, doneMin);
  if (done >= goalMin) return { title: 'Daily goal reached', body: pickLine(GOAL_REACHED_LINES, seed).replaceAll('{done}', shortMinutes(done)), look: 'black' };
  if (done <= 0) return { title: `Today’s goal: ${shortMinutes(goalMin)}`, body: pickLine(DAY_OPEN_LINES, seed), look: 'black' };
  const left = goalMin - done;
  const body = pickLine(PROGRESS_LINES, seed)
    .replaceAll('{done}', shortMinutes(done))
    .replaceAll('{goal}', shortMinutes(goalMin))
    .replaceAll('{left}', shortMinutes(left))
    .replaceAll('{pct}', `${Math.min(99, Math.round((done / goalMin) * 100))}%`);
  return { title: 'Today’s progress', body, look: 'black' };
}

/** 9. TINT stopped blocking. */
export function stoppedCard(seed: string): AlertCard {
  return { title: 'TINT stopped', body: pickLine(STOPPED_LINES, seed), look: 'orange' };
}
