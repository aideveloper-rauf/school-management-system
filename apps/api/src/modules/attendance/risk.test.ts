import { describe, expect, it } from 'vitest';
import { assessRisk } from './risk.js';

describe('assessRisk (X-2)', () => {
  it('needs enough marked days before flagging anything', () => {
    expect(assessRisk(['absent', 'absent', 'absent', 'absent']).reasons).toEqual([]);
    expect(assessRisk([]).rate).toBeNull();
  });

  it('flags a low rate, counting late as attended', () => {
    const r = assessRisk(['present', 'absent', 'late', 'absent', 'present', 'absent', 'present']);
    expect(r.rate).toBe(57.1);
    expect(r.reasons).toEqual(['low_rate']);
  });

  it('flags trailing absences, skipping excused days but stopping at attendance', () => {
    const run = assessRisk([
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'present',
      'absent',
      'excused',
      'absent',
      'absent',
    ]);
    expect(run.consecutiveAbsences).toBe(3);
    expect(run.rate).toBe(70);
    expect(run.reasons).toEqual(['low_rate', 'consecutive_absences']);
    const broken = assessRisk(['present', 'present', 'present', 'present', 'absent', 'absent', 'present']);
    expect(broken.consecutiveAbsences).toBe(0);
  });

  it('does not count excused days against the rate', () => {
    const r = assessRisk(['present', 'excused', 'excused', 'excused', 'present', 'present']);
    expect(r.rate).toBe(100);
    expect(r.reasons).toEqual([]);
  });
});
