import { describe, expect, it } from 'vitest';
import { business, week } from '../src/data/business';
import { daysText, timeText, timeWithSeconds } from '../src/lib/hours';

const NBSP = ' ';

describe('timeText', () => {
  it('writes a time en-US on the 12-hour clock, with a no-break space before AM or PM', () => {
    expect(timeText('00:00')).toBe(`12:00${NBSP}AM`);
    expect(timeText('12:00')).toBe(`12:00${NBSP}PM`);
    expect(timeText('13:05')).toBe(`1:05${NBSP}PM`);
    expect(timeText('23:59')).toBe(`11:59${NBSP}PM`);
  });

  it.each(['6:00', '24:00', '12:60', 'noon'])('refuses %s, which is not an HH:MM time', (time) => {
    expect(() => timeText(time)).toThrow();
  });
});

describe('timeWithSeconds', () => {
  it('adds the seconds', () => {
    expect(timeWithSeconds('13:05')).toBe('13:05:00');
  });

  it('refuses a time that is not HH:MM', () => {
    expect(() => timeWithSeconds('24:00')).toThrow();
  });
});

describe('daysText', () => {
  it('names the whole week as seven days a week', () => {
    expect(daysText(week)).toBe('seven days a week');
  });

  it('names a run of three or more days by its first and last day', () => {
    expect(daysText(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'])).toBe('Monday to Saturday');
    expect(daysText(['Tuesday', 'Wednesday', 'Thursday'])).toBe('Tuesday to Thursday');
  });

  it('lists any other set of days', () => {
    expect(daysText(['Monday', 'Wednesday', 'Friday'])).toBe('Monday, Wednesday and Friday');
    expect(daysText(['Saturday', 'Sunday'])).toBe('Saturday and Sunday');
    expect(daysText(['Sunday'])).toBe('Sunday');
  });

  it('refuses no days, days out of week order and a repeated day', () => {
    expect(() => daysText([])).toThrow();
    expect(() => daysText(['Wednesday', 'Monday'])).toThrow();
    expect(() => daysText(['Monday', 'Monday'])).toThrow();
  });
});

describe('business.hours', () => {
  const { hours } = business;

  it('lists distinct open days in week order', () => {
    const places = hours.days.map((day) => week.indexOf(day));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places.every((place, index) => index === 0 || place > places[index - 1]!)).toBe(true);
    expect(() => daysText(hours.days)).not.toThrow();
  });

  it('opens before it closes, at valid times', () => {
    expect(() => timeText(hours.opens)).not.toThrow();
    expect(() => timeText(hours.closes)).not.toThrow();
    expect(hours.opens < hours.closes).toBe(true);
  });

  it('opens at 6:00 AM and closes at 9:00 PM', () => {
    expect(timeText(hours.opens)).toBe(`6:00${NBSP}AM`);
    expect(timeText(hours.closes)).toBe(`9:00${NBSP}PM`);
  });
});
