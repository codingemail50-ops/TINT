// What the "Now" screen and bar show while the schedule is running (plain logic, tested in nowSession.test.ts).
// The phone's blocking service keeps the truth (modules/tint-app-blocker, ScheduleSessionStore.kt) and hands the
// screen a JSON snapshot; this reads it safely and turns it into words.

export type NowPhase = 'off' | 'free' | 'work' | 'break';

export interface ScheduleSession {
  /** A schedule is saved and the blocking service has it. */
  on: boolean;
  phase: NowPhase;
  /** Name of the block that is on (what the person typed), '' when none. */
  title: string;
  startMs: number;
  endMs: number;
  /** One occurrence of a block, "id@startMs". */
  key: string;
  /** The person left this Work block and has not come back. */
  left: boolean;
  leftAtMs: number;
  /** While an emergency unblock runs: when it ends, else 0. */
  emergencyUntilMs: number;
  emergencyUsed: number;
  emergencyLimit: number;
  emergencyMs: number;
  /** Apps were picked, so a Work block really blocks something. */
  hasApps: boolean;
  /** The picked apps are being blocked right now. */
  blocking: boolean;
  focusMsToday: number;
  /** Last time the blocking service said it was alive (0 = never). */
  beatMs: number;
  /** The phone stopped the blocking service from here to here (0 = never): it had to be started again. */
  gapFromMs: number;
  gapToMs: number;
  next: { title: string; startMs: number; isBreak: boolean } | null;
}

export const NO_SESSION: ScheduleSession = {
  on: false, phase: 'off', title: '', startMs: 0, endMs: 0, key: '', left: false, leftAtMs: 0, emergencyUntilMs: 0,
  emergencyUsed: 0, emergencyLimit: 2, emergencyMs: 300_000, hasApps: false, blocking: false, focusMsToday: 0, beatMs: 0, gapFromMs: 0, gapToMs: 0, next: null,
};

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Reads the phone's snapshot; anything missing or damaged gives "no schedule", never an error. */
export function parseSession(json: string | null | undefined): ScheduleSession {
  if (!json) return NO_SESSION;
  let o: Record<string, unknown>;
  try {
    const raw = JSON.parse(json);
    if (!raw || typeof raw !== 'object') return NO_SESSION;
    o = raw as Record<string, unknown>;
  } catch {
    return NO_SESSION;
  }
  // sleep (apps blocked at night) has no Now bar or screen: to the app it is free time
  const phase: NowPhase = o.phase === 'work' || o.phase === 'break' || o.phase === 'free' ? o.phase : o.phase === 'sleep' ? 'free' : 'off';
  const hasNext = typeof o.nextStartMs === 'number' && Number.isFinite(o.nextStartMs);
  return {
    ...NO_SESSION,
    on: o.on === true,
    phase: o.on === true ? phase : 'off',
    title: str(o.title),
    startMs: num(o.startMs),
    endMs: num(o.endMs),
    key: str(o.key),
    left: o.left === true,
    leftAtMs: num(o.leftAtMs),
    emergencyUntilMs: num(o.emergencyUntilMs),
    emergencyUsed: Math.max(0, num(o.emergencyUsed)),
    emergencyLimit: Math.max(0, num(o.emergencyLimit, 2)),
    emergencyMs: Math.max(0, num(o.emergencyMs, 300_000)),
    hasApps: o.hasApps === true,
    blocking: o.blocking === true,
    focusMsToday: Math.max(0, num(o.focusMsToday)),
    beatMs: num(o.beatMs),
    gapFromMs: num(o.gapFromMs),
    gapToMs: num(o.gapToMs),
    next: hasNext ? { title: str(o.nextTitle), startMs: num(o.nextStartMs), isBreak: o.nextIsBreak === true } : null,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The big countdown: "42:07", or "1:42:07" from an hour up. Rounds up, so it never shows 0:00 while time is left. */
export function countdownText(remainingMs: number): string {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** "42 min left", "1h 05m left", "under 1 min left" (the same words as the phone's notification). */
export function leftText(remainingMs: number): string {
  const ms = Math.max(0, remainingMs);
  if (ms < 60_000) return 'under 1 min left';
  const mins = Math.ceil(ms / 60_000);
  return mins < 60 ? `${mins} min left` : `${Math.floor(mins / 60)}h ${pad(mins % 60)}m left`;
}

/** How far through the block it is, 0..1. */
export function progress(startMs: number, endMs: number, nowMs: number): number {
  if (!(endMs > startMs)) return 0;
  return Math.min(1, Math.max(0, (nowMs - startMs) / (endMs - startMs)));
}

/** "2 left today" / "None left today". */
export function emergencyLeftText(s: Pick<ScheduleSession, 'emergencyUsed' | 'emergencyLimit'>): string {
  const left = Math.max(0, s.emergencyLimit - s.emergencyUsed);
  return left === 0 ? 'None left today' : `${left} left today`;
}

/** Focus time counted today: "0 min", "42 min", "1h 20m". */
export function focusText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 60) return `${m} min`;
  return m % 60 === 0 ? `${m / 60}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** The health line in Settings. The service reports in every minute; a few minutes of silence means it is down. */
export const BEAT_FRESH_MS = 3 * 60_000;
export function healthText(s: Pick<ScheduleSession, 'on' | 'beatMs'>, nowMs: number): { ok: boolean; text: string } {
  if (!s.on) return { ok: true, text: 'No schedule to run yet' };
  if (s.beatMs <= 0) return { ok: false, text: 'Not running yet. Open TINT once with the schedule on.' };
  const ago = nowMs - s.beatMs;
  if (ago <= BEAT_FRESH_MS) return { ok: true, text: ago < 90_000 ? 'Running. Checked just now' : `Running. Checked ${Math.round(ago / 60_000)} min ago` };
  const mins = Math.round(ago / 60_000);
  const when = mins < 120 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  return { ok: false, text: `Stopped. Last checked ${when}. Open TINT to turn it back on.` };
}
