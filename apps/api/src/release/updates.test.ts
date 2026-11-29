import { describe, expect, it } from 'vitest';
import { generateSigningKeyPair, signBytes } from './release.js';
import { compareVersions, pickUpdate, verifyChannel, type ReleaseChannel } from './updates.js';

const key = generateSigningKeyPair();
const other = generateSigningKeyPair();
const trusted = [{ keyId: key.keyId, label: 'test', publicKeyPem: key.publicKeyPem }];

const rel = (version: string, security = false) => ({
  version,
  publishedAt: '2026-11-29T00:00:00.000Z',
  manifest: `sms-${version}.manifest.json`,
  security,
  notes: '',
});
const channel = (releases: ReturnType<typeof rel>[], keyId = key.keyId): ReleaseChannel => ({
  format: 1,
  product: 'school-management-system',
  channel: 'stable',
  publishedAt: '2026-11-29T00:00:00.000Z',
  keyId,
  releases,
});
const signed = (c: ReleaseChannel, pem = key.privateKeyPem) => {
  const bytes = Buffer.from(JSON.stringify(c));
  return { bytes, sig: signBytes(bytes, pem) };
};

describe('release channel (S-3/S-4)', () => {
  it('compares versions, pre-releases first', () => {
    expect(compareVersions('0.2.0', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBeLessThan(0);
    expect(compareVersions('1.0.0-alpha', '1.0.0-beta')).toBeLessThan(0);
    expect(() => compareVersions('1.0', '1.0.0')).toThrow();
  });

  it('accepts only a channel signed by a trusted key', () => {
    const ok = signed(channel([rel('0.2.0')]));
    expect(verifyChannel(ok.bytes, ok.sig, trusted).releases).toHaveLength(1);

    const tampered = Buffer.from(ok.bytes.toString().replace('0.2.0', '9.9.9'));
    expect(() => verifyChannel(tampered, ok.sig, trusted)).toThrow(/signature does not match/);

    const wrongKey = signed(channel([rel('0.2.0')], other.keyId), other.privateKeyPem);
    expect(() => verifyChannel(wrongKey.bytes, wrongKey.sig, trusted)).toThrow(/unknown key/);

    // Claims the trusted key id but is signed by another key.
    const forged = signed(channel([rel('0.2.0')]), other.privateKeyPem);
    expect(() => verifyChannel(forged.bytes, forged.sig, trusted)).toThrow(/signature does not match/);

    const bad = Buffer.from('{"format":1}');
    expect(() => verifyChannel(bad, signBytes(bad, key.privateKeyPem), trusted)).toThrow(/not valid/);
  });

  it('picks the newest newer release and flags security fixes in between', () => {
    const c = channel([rel('0.1.0'), rel('0.2.0', true), rel('0.3.0')]);
    expect(pickUpdate(c, '0.1.0')).toMatchObject({ latest: { version: '0.3.0' }, security: true });
    expect(pickUpdate(c, '0.2.0')).toMatchObject({ latest: { version: '0.3.0' }, security: false });
    expect(pickUpdate(c, '0.3.0')).toBeNull();
  });
});
