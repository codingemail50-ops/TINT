// The time each Work block was really worked, as the phone's blocking service counts it. Plain logic, tested in ticks.test.ts.
//
// Owner's call (2 Dec): a Work block's time counts as focus time while the block runs (no "did you do it?" tick). The
// service counts only the minutes the person is in the session (not after leaving it, not during a 5 minute unblock,
// not while a focus timer runs, which counts the same minutes itself).

export interface BlockFocus {
  /** Time counted in the block so far. */
  ms: number;
  /** When the block ends (0 = not known). */
  endMs: number;
  title: string;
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

/** {key: ms} for every block (what goes into the focus log). */
export function blocksMs(blocks: Record<string, BlockFocus>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, b] of Object.entries(blocks)) if (b.ms > 0) out[key] = b.ms;
  return out;
}
