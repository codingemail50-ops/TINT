// Exam days for the month view: the dates the app already knows for the exams a person picked
// (src/data/examDates.ts), plus their own exam if they added one. Plain logic, tested in exams.test.ts.

import { eventsFor } from '../data/examDates.ts';

export interface ExamMark {
  /** Short word shown on the month cell ("UCEED", "JEE", "NEET"). */
  tag: string;
  /** Full name for screen readers and the day's subtitle ("JEE Main (Session 1)"). */
  name: string;
  /** The exam starts here, ends here, or is a single day. */
  part: 'start' | 'end' | 'single';
}

const IST_MS = 5.5 * 3600_000;
/** The calendar day of an exam time in India (the dates are written in IST). */
export const istDay = (d: Date): string => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);

const tagOf = (name: string): string => (name.trim().split(/\s+/)[0] || name).slice(0, 6).toUpperCase();

/** Exam marks by date (YYYY-MM-DD). Exams with no date yet are left out. */
export function examMarks(
  examTypes: string[] | undefined,
  customExam?: { name: string; date: string } | null,
  now = Date.now(),
): Record<string, ExamMark[]> {
  const out: Record<string, ExamMark[]> = {};
  const add = (day: string, m: ExamMark) => { (out[day] ??= []).push(m); };
  for (const e of eventsFor(examTypes, now)) {
    if (!e.start) continue;
    const a = istDay(e.start);
    const b = e.end ? istDay(e.end) : a;
    if (a === b) add(a, { tag: tagOf(e.short), name: e.short, part: 'single' });
    else { add(a, { tag: tagOf(e.short), name: e.short, part: 'start' }); add(b, { tag: tagOf(e.short), name: e.short, part: 'end' }); }
  }
  if (customExam?.name && /^\d{4}-\d{2}-\d{2}$/.test(customExam.date ?? '')) {
    add(customExam.date, { tag: tagOf(customExam.name), name: customExam.name, part: 'single' });
  }
  return out;
}
