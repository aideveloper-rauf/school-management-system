import { describe, expect, it } from 'vitest';
import { ageOn } from './consents.js';

describe('age for consent (PDPA s.56: a child is under 16)', () => {
  const on = new Date('2027-03-10T00:00:00Z');
  it('counts whole years, birthday inclusive', () => {
    expect(ageOn('2011-03-10', on)).toBe(16);
    expect(ageOn('2011-03-11', on)).toBe(15);
    expect(ageOn('2011-02-28', on)).toBe(16);
    expect(ageOn('2012-12-31', on)).toBe(14);
  });
  it('is unknown without a date of birth', () => {
    expect(ageOn(null, on)).toBeNull();
  });
});
