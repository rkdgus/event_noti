import { describe, it, expect } from 'vitest';
import {
  todayKst, addDays, weekdayOf, parseWeekdays, formatWeekdays,
  occursOn, nextOccurrence, occursInRange, presetRange,
} from '../src/domain/dates';
import { nowOf } from '../src/domain/clock';

const market = { start_date: '2026-01-01', end_date: '2026-12-31', weekdays: [6] as 6[] };
const once = { start_date: '2026-12-01', end_date: '2026-12-20', weekdays: null };

describe('dates', () => {
  it('todayKst crosses midnight KST', () => {
    expect(todayKst(new Date('2026-12-11T15:30:00Z'))).toBe('2026-12-12');
    expect(todayKst(new Date('2026-12-11T14:59:00Z'))).toBe('2026-12-11');
  });
  it('weekdayOf / addDays', () => {
    expect(weekdayOf('2026-12-12')).toBe(6);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('weekly market', () => {
    expect(occursOn(market, '2026-12-15')).toBe(false);
    expect(occursOn(market, '2026-12-12')).toBe(true);
    expect(nextOccurrence(market, '2026-12-14')).toBe('2026-12-19');
    expect(nextOccurrence(market, '2026-12-27')).toBeNull();
    expect(occursInRange(market, '2026-12-14', '2026-12-18')).toBe(false);
    expect(occursInRange(market, '2026-12-14', '2026-12-19')).toBe(true);
  });
  it('non-recurring', () => {
    expect(nextOccurrence(once, '2026-12-10')).toBe('2026-12-10');
    expect(nextOccurrence(once, '2026-11-01')).toBe('2026-12-01');
    expect(occursInRange(once, '2026-12-21', '2026-12-31')).toBe(false);
    expect(occursInRange(once, '2026-12-20', '2026-12-31')).toBe(true);
  });
  it('presetRange', () => {
    expect(presetRange('weekend', '2026-12-10')).toEqual({ from: '2026-12-12', to: '2026-12-13' });
    expect(presetRange('weekend', '2026-12-12')).toEqual({ from: '2026-12-12', to: '2026-12-13' });
    expect(presetRange('weekend', '2026-12-13')).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(presetRange('month', '2026-12-10').to).toBe('2026-12-31');
    expect(presetRange('month', '2026-02-10').to).toBe('2026-02-28');
    expect(presetRange('today', '2026-12-10')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(presetRange('all', '2026-12-10')).toEqual({ from: '2026-12-10', to: '9999-12-31' });
  });
  it('weekday parse/format', () => {
    expect(parseWeekdays('6,0')).toEqual([0, 6]);
    expect(parseWeekdays('')).toBeNull();
    expect(parseWeekdays(null)).toBeNull();
    expect(formatWeekdays([6, 0])).toBe('0,6');
    expect(formatWeekdays(null)).toBeNull();
    expect(formatWeekdays([])).toBeNull();
  });
});

describe('nowOf', () => {
  const ctx = (h: string | undefined, allow?: string) =>
    ({ req: { header: () => h }, env: { ALLOW_TEST_CLOCK: allow } }) as any;
  it('honors header only when allowed and valid', () => {
    expect(nowOf(ctx('2026-12-11T15:30:00Z', '1')).toISOString()).toBe('2026-12-11T15:30:00.000Z');
    const real = Date.now();
    expect(Math.abs(nowOf(ctx('2026-12-11T15:30:00Z')).getTime() - real)).toBeLessThan(5000);
    expect(Math.abs(nowOf(ctx('garbage', '1')).getTime() - real)).toBeLessThan(5000);
    expect(Math.abs(nowOf(ctx(undefined, '1')).getTime() - real)).toBeLessThan(5000);
  });
});
