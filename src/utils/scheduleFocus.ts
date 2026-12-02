// The time a Work block was worked, added to the focus log while the block runs.
//
// The phone's blocking service counts, per Work block, the minutes the person is in the session. Each block becomes ONE
// focus session in the focus log (raised as the block goes on, never doubled), so it counts everywhere a focus session
// does: Today, the flame, Insights and the leaderboard (the log is what is sent there).
// Owner's call (2 Dec): no "did you do it?" tick any more. Rules: src/schedule/ticks.ts and src/schedule/focusImport.ts.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TintAppBlocker from 'tint-app-blocker';
import { isNativeBlockingAvailable } from './appBlocking';
import { updateFocusLog } from './focusLog';
import { mergeScheduleFocus } from '../schedule/focusImport';
import { blocksMs, parseBlocks } from '../schedule/ticks';

const OLD_TICKS_KEY = 'tint_sched_ticks_v1';   // answers from the old "did you do it?" bar, no longer used

function readBlocks() {
  return isNativeBlockingAvailable() ? parseBlocks(TintAppBlocker.getScheduleFocusBlocks()) : {};
}

/** Adds every Work block's counted time to the focus log (one session per block; importing again never doubles it).
 *  Returns true if the log grew. Never throws. */
export async function importScheduleFocus(): Promise<boolean> {
  if (!isNativeBlockingAvailable()) return false;
  try {
    const blocks = blocksMs(readBlocks());
    if (Object.keys(blocks).length === 0) return false;
    return await updateFocusLog(cur => {
      const { log, changed } = mergeScheduleFocus(cur, blocks);
      return changed ? log : null;
    });
  } catch {
    return false;
  }
}

/** Signing out or deleting the account: counted time belongs to the account that earned it. */
export function discardScheduleFocus(): void {
  if (isNativeBlockingAvailable()) TintAppBlocker.clearScheduleFocus();
  AsyncStorage.removeItem(OLD_TICKS_KEY).catch(() => {});
}
