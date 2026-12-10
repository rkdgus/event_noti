import type { Weekday } from './types';

const KST_OFFSET_MS = 9 * 3600 * 1000;
const DAY_MS = 86400000;

function toUtc(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
function fromUtc(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  return `${y}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function todayKst(now: Date = new Date()): string {
  return fromUtc(now.getTime() + KST_OFFSET_MS);
}
export function addDays(date: string, n: number): string {
  return fromUtc(toUtc(date) + n * DAY_MS);
}
export function weekdayOf(date: string): Weekday {
  return new Date(toUtc(date)).getUTCDay() as Weekday;
}

export function parseWeekdays(s: string | null): Weekday[] | null {
  if (!s) return null;
  const set = new Set<Weekday>();
  for (const p of s.split(',')) {
    const n = Number(p.trim());
    if (p.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 6) set.add(n as Weekday);
  }
  return set.size ? [...set].sort((a, b) => a - b) : null;
}
export function formatWeekdays(w: Weekday[] | null): string | null {
  if (!w || w.length === 0) return null;
  return [...new Set(w)].sort((a, b) => a - b).join(',');
}

export type Occ = { start_date: string; end_date: string; weekdays: Weekday[] | null };

export function occursOn(e: Occ, date: string): boolean {
  if (date < e.start_date || date > e.end_date) return false;
  return !e.weekdays || e.weekdays.includes(weekdayOf(date));
}

export function nextOccurrence(e: Occ, from: string): string | null {
  const first = from > e.start_date ? from : e.start_date;
  if (first > e.end_date) return null;
  if (!e.weekdays) return first;
  for (let i = 0; i < 7; i++) {
    const d = addDays(first, i);
    if (d > e.end_date) return null;
    if (e.weekdays.includes(weekdayOf(d))) return d;
  }
  return null;
}

export function occursInRange(e: Occ, from: string, to: string): boolean {
  const n = nextOccurrence(e, from);
  return n !== null && n <= to;
}

export type Preset = 'today' | 'weekend' | 'month' | 'all';

export function presetRange(p: Preset, today: string): { from: string; to: string } {
  switch (p) {
    case 'today':
      return { from: today, to: today };
    case 'weekend': {
      const wd = weekdayOf(today);
      if (wd === 0) return { from: today, to: today };
      if (wd === 6) return { from: today, to: addDays(today, 1) };
      const sat = addDays(today, 6 - wd);
      return { from: sat, to: addDays(sat, 1) };
    }
    case 'month': {
      const [y, m] = today.split('-').map(Number);
      return { from: today, to: fromUtc(Date.UTC(y, m, 0)) };
    }
    case 'all':
      return { from: today, to: '9999-12-31' };
  }
}
