/**
 * src/lib/format.ts: the dates and sizes of the private pages (section 6 of
 * the portal specification), and the upload form's default date. The tests
 * run in a time zone west of UTC, where a date read as local time would fall
 * on the day before, so a lost timeZone option shows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dateInputValue, formatDate, formatSize } from '../src/lib/format';

const zone = process.env['TZ'];

beforeAll(() => {
  process.env['TZ'] = 'America/Chicago';
});

afterAll(() => {
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
});

describe('formatDate', () => {
  it('runs west of UTC', () => {
    expect(new Date('2026-01-01T00:00:00Z').getDate()).toBe(31);
  });

  it('writes the en-US short form of the stored day', () => {
    expect(formatDate('2026-03-03')).toBe('Mar 3, 2026');
    expect(formatDate('2026-01-01')).toBe('Jan 1, 2026');
    expect(formatDate('2025-12-31')).toBe('Dec 31, 2025');
    expect(formatDate('2024-02-29')).toBe('Feb 29, 2024');
  });
});

describe('formatSize', () => {
  it('writes megabytes of 1,000,000 bytes with at most one decimal place', () => {
    expect(formatSize(1_000_000)).toBe('1 MB');
    expect(formatSize(1_234_567)).toBe('1.2 MB');
    expect(formatSize(1_250_000)).toBe('1.3 MB');
    expect(formatSize(3_960_000)).toBe('4 MB');
    expect(formatSize(4_000_000)).toBe('4 MB');
    expect(formatSize(12_345_678)).toBe('12.3 MB');
  });

  it('writes whole kilobytes of 1,000 bytes below a megabyte, and never zero', () => {
    expect(formatSize(1)).toBe('1 kB');
    expect(formatSize(499)).toBe('1 kB');
    expect(formatSize(1_500)).toBe('2 kB');
    expect(formatSize(30_400)).toBe('30 kB');
    expect(formatSize(213_000)).toBe('213 kB');
    expect(formatSize(940_000)).toBe('940 kB');
    expect(formatSize(999_499)).toBe('999 kB');
  });

  it('moves to megabytes where the kilobytes would round to 1,000', () => {
    expect(formatSize(999_500)).toBe('1 MB');
    expect(formatSize(999_999)).toBe('1 MB');
  });

  it('groups thousands as en-US does', () => {
    expect(formatSize(1_234_000_000)).toBe('1,234 MB');
  });
});

describe('dateInputValue', () => {
  it("gives the browser's own calendar date, not the UTC one", () => {
    // Late in the evening in Chicago it is already the next day in UTC.
    const evening = new Date(2026, 0, 5, 23, 30);
    expect(evening.toISOString().slice(0, 10)).toBe('2026-01-06');
    expect(dateInputValue(evening)).toBe('2026-01-05');
  });

  it('pads the month and the day to two digits', () => {
    expect(dateInputValue(new Date(2026, 8, 9, 8, 0))).toBe('2026-09-09');
    expect(dateInputValue(new Date(2026, 11, 31, 12, 0))).toBe('2026-12-31');
  });
});
