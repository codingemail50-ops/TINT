// Moves the time the schedule really blocked from the phone's blocking service into the focus log, where it counts
// like a focus session everywhere: Today, the flame, Insights and the leaderboard (the log is what is sent there).
// See src/schedule/focusImport.ts for the rules.

import * as TintAppBlocker from 'tint-app-blocker';
import { isNativeBlockingAvailable } from './appBlocking';
import { loadFocusLog, saveFocusLog } from './focusLog';
import { mergeScheduleFocus } from '../schedule/focusImport';

/** Adds (or raises) one focus session per Work block. Returns true if the log grew. Never throws. */
export async function importScheduleFocus(): Promise<boolean> {
  if (!isNativeBlockingAvailable()) return false;
  try {
    const blocks = TintAppBlocker.getScheduleFocusBlocks();
    if (Object.keys(blocks).length === 0) return false;
    const { log, changed } = mergeScheduleFocus(await loadFocusLog(), blocks);
    if (changed) await saveFocusLog(log);
    return changed;
  } catch {
    return false;
  }
}

/** Signing out or deleting the account: counted time belongs to the account that earned it. */
export function discardScheduleFocus(): void {
  if (isNativeBlockingAvailable()) TintAppBlocker.clearScheduleFocus();
}
