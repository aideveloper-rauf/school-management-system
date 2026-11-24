import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  hotp,
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  totpStep,
  verifyTotp,
} from './totp.js';

// RFC 6238 Appendix B, SHA-1 seed "12345678901234567890"; 6-digit codes are the last six digits of the 8-digit vectors.
const SEED = Buffer.from('12345678901234567890');
const VECTORS: Array<[number, string]> = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
];

describe('TOTP (U-8)', () => {
  it('matches the RFC 6238 test vectors', () => {
    for (const [t, code] of VECTORS) expect(hotp(SEED, Math.floor(t / 30))).toBe(code);
  });

  it('round-trips base32', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
    expect(base32Encode(SEED)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('accepts the current and adjacent steps, refuses replays and junk', () => {
    const secret = base32Encode(SEED);
    const now = new Date(1111111111 * 1000);
    const step = totpStep(now);
    expect(verifyTotp(secret, '050471', { now })).toBe(step);
    expect(verifyTotp(secret, hotp(SEED, step - 1), { now })).toBe(step - 1); // slow phone clock
    expect(verifyTotp(secret, hotp(SEED, step - 2), { now })).toBeNull(); // too old
    expect(verifyTotp(secret, '050471', { now, lastUsedStep: step })).toBeNull(); // replay
    expect(verifyTotp(secret, '05047a', { now })).toBeNull();
    expect(verifyTotp(secret, '12345', { now })).toBeNull();
  });

  it('builds an otpauth link and recovery codes', () => {
    expect(otpauthUri('ABC', 'admin@school.lk', 'My School')).toBe(
      'otpauth://totp/My%20School%3Aadmin%40school.lk?secret=ABC&issuer=My+School&algorithm=SHA1&digits=6&period=30',
    );
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}$/);
    expect(normalizeRecoveryCode(' 4F9A-21C7 ')).toBe('4f9a21c7');
  });
});
