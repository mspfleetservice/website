import { week, type DayOfWeek } from '../data/business';
import { listText } from './text';

/** A time of day as HH:MM on the 24-hour clock, for example "13:05". */
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parts(time: string): [number, number] {
  const match = TIME.exec(time);
  if (!match) throw new Error(`Not an HH:MM time: ${time}`);
  return [Number(match[1]), Number(match[2])];
}

const format = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

/**
 * The time as the page shows it, en-US on the 12-hour clock: "13:05" is
 * "1:05 PM". The space before AM or PM is a no-break space, so the two stay on
 * one line; newer ICU data writes a narrow no-break space there, and this
 * makes the output the same on every Node version.
 */
export function timeText(time: string): string {
  const [hour, minute] = parts(time);
  return format.format(new Date(Date.UTC(2000, 0, 1, hour, minute))).replace(/\s/gu, ' ');
}

/**
 * The time with seconds, as Google's LocalBusiness documentation describes
 * opens and closes ("hh:mm:ss"): "13:05" is "13:05:00".
 */
export function timeWithSeconds(time: string): string {
  parts(time);
  return `${time}:00`;
}

/**
 * The open days in running text. The whole week is "seven days a week"; a
 * run of three or more days in a row names the first and the last, joined
 * by "to"; any other set is a list (listText). The days must be distinct
 * and in week order. A sentence starts with capitalized() from text.ts.
 */
export function daysText(days: readonly DayOfWeek[]): string {
  const places = days.map((day) => week.indexOf(day));
  if (places.length === 0 || places.some((place, index) => index > 0 && place <= places[index - 1]!)) {
    throw new Error('List each open day once, in week order');
  }
  if (days.length === week.length) return 'seven days a week';
  const inARow = places.every((place, index) => place === places[0]! + index);
  return inARow && days.length >= 3 ? `${days[0]} to ${days.at(-1)}` : listText(days);
}
