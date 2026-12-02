// How the stopwatch writes a time (plain logic, tested in stopwatchFormat.test.ts): "11:42.16", or "1:02:03.50" from an hour up.
export function formatStopwatch(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 10));      // hundredths
  const cs = total % 100;
  const secs = Math.floor(total / 100) % 60;
  const mins = Math.floor(total / 6000) % 60;
  const hours = Math.floor(total / 360000);
  const two = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(mins)}:${two(secs)}.${two(cs)}` : `${two(mins)}:${two(secs)}.${two(cs)}`;
}

/** Lap times from the moments each lap was pressed (elapsed ms at the press): each lap's own length, newest first. */
export function lapSplits(marks: number[]): { n: number; lapMs: number; totalMs: number }[] {
  return marks.map((t, i) => ({ n: i + 1, lapMs: Math.max(0, t - (i > 0 ? marks[i - 1] : 0)), totalMs: t })).reverse();
}
