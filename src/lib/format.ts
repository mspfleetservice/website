/**
 * How the private pages write dates and file sizes (section 6 of the portal
 * specification). The receipt dates come from the API as YYYY-MM-DD calendar
 * dates with no time zone, so they are read and written in UTC: the day the
 * page shows is the day that was stored, wherever the browser is.
 */

/** A receipt date, YYYY-MM-DD, in the en-US short form: the month abbreviated, then the day and the year. */
export function formatDate(date: string): string {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * A file size in bytes. Below a megabyte it is written in whole kilobytes of
 * 1,000 bytes, at least 1, so a small receipt never reads "0 MB"; from there
 * in megabytes of 1,000,000 bytes with at most one decimal place. kB and MB
 * are the SI symbols (https://www.bipm.org/en/measurement-units/si-prefixes).
 */
export function formatSize(bytes: number): string {
  const kilobytes = Math.round(bytes / 1_000);
  if (kilobytes < 1_000) return `${Math.max(1, kilobytes)} kB`;
  return `${(bytes / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 1 })} MB`;
}

/**
 * The calendar date of a moment in the time zone the browser runs in, as a
 * date input's value, YYYY-MM-DD
 * (https://html.spec.whatwg.org/multipage/input.html#date-state-(type=date)).
 * The upload form's receipt date starts at today's date in that zone.
 */
export function dateInputValue(moment: Date): string {
  const pad = (value: number, width: number): string => String(value).padStart(width, '0');
  return `${pad(moment.getFullYear(), 4)}-${pad(moment.getMonth() + 1, 2)}-${pad(moment.getDate(), 2)}`;
}
