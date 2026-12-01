// "Did you do it?": a Work block's blocked time counts as focus time (Today, the flame, the leaderboard) only after the
// person ticks it. The tick unlocks when the block ends. Plain logic, tested in ticks.test.ts.
//
// Someone can still tick it the next morning after sleeping through it: nothing can stop that, and a timer has the
// same weakness. The tick is there so hours are claimed on purpose, not collected by just having a schedule.

export interface BlockFocus {
  /** Time the chosen apps were really being blocked. */
  ms: number;
  /** When the block ended (0 = not known). */
  endMs: number;
  title: string;
}

/** Less than this is not worth asking about. */
export const TICK_MIN_MS = 60_000;
/** After this long the block can no longer be ticked (it just drops off). */
export const TICK_WINDOW_MS = 48 * 3_600_000;

export interface PendingTick {
  key: string;
  title: string;
  ms: number;
  endMs: number;
}

/** Reads what the phone sent; anything damaged is left out. */
export function parseBlocks(raw: unknown): Record<string, BlockFocus> {
  const out: Record<string, BlockFocus> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.includes('@') || !v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const ms = typeof o.ms === 'number' && Number.isFinite(o.ms) ? o.ms : 0;
    const endMs = typeof o.endMs === 'number' && Number.isFinite(o.endMs) ? o.endMs : 0;
    if (ms <= 0) continue;
    out[key] = { ms, endMs, title: typeof o.title === 'string' ? o.title : '' };
  }
  return out;
}

/** The tick can be pressed only once the block is over. */
export const canTick = (endMs: number, nowMs: number): boolean => endMs > 0 && nowMs >= endMs;

/** Blocks waiting for a tick: over, worth asking about, recent, not ticked or skipped yet. Oldest first. */
export function pendingTicks(blocks: Record<string, BlockFocus>, ticked: ReadonlySet<string>, skipped: ReadonlySet<string>, nowMs: number): PendingTick[] {
  return Object.entries(blocks)
    .filter(([key, b]) => b.ms >= TICK_MIN_MS && canTick(b.endMs, nowMs) && b.endMs > nowMs - TICK_WINDOW_MS && !ticked.has(key) && !skipped.has(key))
    .map(([key, b]) => ({ key, title: b.title, ms: b.ms, endMs: b.endMs }))
    .sort((a, b) => a.endMs - b.endMs || (a.key < b.key ? -1 : 1));
}

/** {key: ms} for the blocks that have been ticked (what goes into the focus log). */
export function tickedMs(blocks: Record<string, BlockFocus>, ticked: ReadonlySet<string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, b] of Object.entries(blocks)) if (ticked.has(key) && b.ms > 0) out[key] = b.ms;
  return out;
}

/** Keep the lists from growing for ever: drop entries whose block started more than 60 days ago. */
export function pruneKeys(keys: Iterable<string>, nowMs: number): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const start = Number(key.slice(key.lastIndexOf('@') + 1));
    if (Number.isFinite(start) && start > nowMs - 60 * 86_400_000) out.push(key);
  }
  return out;
}
