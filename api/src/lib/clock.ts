/**
 * The one source of the current time. Every module that needs "now" takes a
 * Clock instead of calling Date.now() itself, so the tests can set the time
 * exactly: the session timeouts, the login-state expiry and the receipt date
 * window are all checked at their edges with a manual clock.
 */

/** Milliseconds in one day. */
export const DAY_MS = 86_400_000;

export interface Clock {
  /** The current time in epoch milliseconds. */
  now(): number;
}

/** A clock whose time only moves when a test sets or advances it. */
export interface ManualClock extends Clock {
  set(epochMs: number): void;
  advance(ms: number): void;
}

/** The real time. */
export const systemClock: Clock = Object.freeze({ now: (): number => Date.now() });

function assertEpochMs(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('A clock time must be a whole, non-negative number of epoch milliseconds.');
  }
}

/** A clock that starts at `startMs` and changes only through set and advance. */
export function manualClock(startMs: number): ManualClock {
  assertEpochMs(startMs);
  let current = startMs;
  return {
    now: () => current,
    set(epochMs: number) {
      assertEpochMs(epochMs);
      current = epochMs;
    },
    advance(ms: number) {
      assertEpochMs(current + ms);
      current += ms;
    },
  };
}

/** Whole epoch seconds, as DynamoDB TTL and the session expiry store them. */
export function epochSeconds(epochMs: number): number {
  return Math.floor(epochMs / 1000);
}

/** An ISO 8601 UTC timestamp, such as `createdAt` and `uploadedAt`. */
export function isoUtc(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

/** The UTC calendar date of a moment, `YYYY-MM-DD`. */
export function utcDate(epochMs: number): string {
  return isoUtc(epochMs).slice(0, 10);
}
