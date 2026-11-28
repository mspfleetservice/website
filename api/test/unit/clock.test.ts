/**
 * The clock: the real one reads the system time, the manual one moves only
 * when a test moves it, and the helpers write epoch seconds, ISO timestamps
 * and UTC dates.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY_MS, epochSeconds, isoUtc, manualClock, systemClock, utcDate } from '../../src/lib/clock.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('systemClock', () => {
  it('reads the system time', () => {
    vi.useFakeTimers({ now: 1_700_000_000_123 });
    expect(systemClock.now()).toBe(1_700_000_000_123);
  });

  it('cannot be replaced', () => {
    expect(Object.isFrozen(systemClock)).toBe(true);
  });
});

describe('manualClock', () => {
  it('starts at the given time and stays there', () => {
    const clock = manualClock(1_000);
    expect(clock.now()).toBe(1_000);
    expect(clock.now()).toBe(1_000);
  });

  it('moves only through set and advance', () => {
    const clock = manualClock(0);
    clock.advance(DAY_MS);
    expect(clock.now()).toBe(86_400_000);
    clock.set(5);
    expect(clock.now()).toBe(5);
    clock.advance(-5);
    expect(clock.now()).toBe(0);
  });

  it.each([
    ['a negative time', -1],
    ['a fraction of a millisecond', 1.5],
    ['NaN', Number.NaN],
    ['an unsafe integer', 2 ** 53],
  ])('refuses %s', (_what, value) => {
    expect(() => manualClock(value)).toThrow(RangeError);
    const clock = manualClock(10);
    expect(() => clock.set(value)).toThrow(RangeError);
    expect(clock.now()).toBe(10);
  });

  it('refuses to move before the epoch, and keeps its time', () => {
    const clock = manualClock(10);
    expect(() => clock.advance(-11)).toThrow(RangeError);
    expect(clock.now()).toBe(10);
  });
});

describe('the time helpers', () => {
  it('gives whole epoch seconds, rounding down', () => {
    expect(epochSeconds(1_700_000_000_999)).toBe(1_700_000_000);
    expect(epochSeconds(0)).toBe(0);
  });

  it('writes an ISO 8601 UTC timestamp', () => {
    expect(isoUtc(Date.UTC(2030, 0, 2, 3, 4, 5, 6))).toBe('2030-01-02T03:04:05.006Z');
  });

  it('gives the UTC calendar date, whatever the local time zone', () => {
    expect(utcDate(Date.UTC(2030, 11, 31, 23, 59, 59, 999))).toBe('2030-12-31');
    expect(utcDate(Date.UTC(2031, 0, 1))).toBe('2031-01-01');
  });

  it('counts a day in milliseconds', () => {
    expect(DAY_MS).toBe(24 * 60 * 60 * 1000);
  });
});
