/** src/lib/address.ts: the address on one line, as the page reads it out and a map searches it. */
import { describe, expect, it } from 'vitest';
import { business } from '../src/data/business';
import { addressText } from '../src/lib/address';

describe('addressText', () => {
  it('writes the street, the city, then the state and the ZIP code', () => {
    expect(addressText({ street: '100 Test Way', locality: 'Sampleton', region: 'ST', postalCode: '00000' })).toBe(
      '100 Test Way, Sampleton, ST 00000',
    );
  });

  it("writes the shop's address", () => {
    expect(addressText(business.address)).toBe('7837 12th Ave S, Bloomington, MN 55425');
  });
});
