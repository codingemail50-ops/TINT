import { useEffect, useState } from 'react';
import { lockInCreditTotalMins } from '../utils/lockInCredit';

/** Lock In credit earned so far (minutes), refreshed when `dep` changes and
 *  once a minute (it keeps growing while a 7 Day Lock In runs). Used so the
 *  lifetime totals match the leaderboard's Hall of Fame. */
export function useLockInCreditMins(dep?: unknown): number {
  const [mins, setMins] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => { void lockInCreditTotalMins().then(m => { if (alive) setMins(m); }); };
    load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [dep]);
  return mins;
}
