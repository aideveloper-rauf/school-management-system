/**
 * Publish a built, signed release to a release channel (roadmap S-3, ADR 0008).
 *
 *   npm run release:publish -- --key <private key file> [--version 0.2.0] [--channel stable|beta]
 *       [--notes "Short plain-language summary"] [--security] [--out release/channel]
 *
 * Reads release/sms-<v>.manifest.json(.sig) and the package from `npm run release`, checks the manifest signature
 * with the same key, adds the release to <out>/channel-<channel>.json, re-signs the channel and copies the package
 * files next to it. Upload the whole <out> folder, unchanged, to the static HTTPS location that installations use as
 * UPDATE_FEED_URL. Nothing is uploaded by this script.
 */
import { createPublicKey } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { keyIdOf, signBytes, verifyArchive, verifyManifest, type ReleaseManifest } from '../../apps/api/src/release/release.js';
import { CHANNELS, compareVersions, type ChannelRelease, type ReleaseChannel } from '../../apps/api/src/release/updates.js';

const root = path.resolve(import.meta.dirname, '..', '..');
const { values } = parseArgs({
  options: {
    key: { type: 'string' },
    version: { type: 'string' },
    channel: { type: 'string', default: 'stable' },
    notes: { type: 'string', default: '' },
    security: { type: 'boolean', default: false },
    out: { type: 'string', default: path.join(root, 'release', 'channel') },
  },
});
const fail = (msg: string): never => {
  console.error(`Publish FAILED: ${msg}`);
  process.exit(1);
};

const channelName = values.channel as ReleaseChannel['channel'];
if (!(CHANNELS as readonly string[]).includes(channelName)) fail(`--channel must be one of ${CHANNELS.join(', ')}.`);
const keyFile = values.key ?? process.env.RELEASE_SIGNING_KEY_FILE ?? fail('Pass --key <private key file> (or RELEASE_SIGNING_KEY_FILE).');
if (path.resolve(keyFile).startsWith(root + path.sep)) fail('The private key must not live inside the repository folder.');
if (values.notes.length > 240) fail('--notes must be 240 characters or fewer (details belong in the release notes).');

const privateKeyPem = await readFile(keyFile, 'utf8');
const publicKeyPem = createPublicKey(privateKeyPem).export({ type: 'spki', format: 'pem' }).toString();
const keyId = keyIdOf(publicKeyPem);
const version = values.version ?? (JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version: string }).version;
if (channelName === 'stable' && version.includes('-')) fail('Pre-release versions belong on the beta channel.');

// The release must be the one `npm run release` signed with this key.
const releaseDir = path.join(root, 'release');
const manifestName = `sms-${version}.manifest.json`;
const manifestFile = path.join(releaseDir, manifestName);
if (!existsSync(manifestFile)) fail(`${path.relative(root, manifestFile)} not found. Run npm run release -- --key <file> first.`);
const manifestBytes = await readFile(manifestFile);
const sig = await readFile(`${manifestFile}.sig`, 'utf8').catch(() =>
  fail(`${manifestName}.sig is missing; unsigned builds cannot be published.`),
);
let manifest: ReleaseManifest;
try {
  manifest = verifyManifest(manifestBytes, sig, [{ keyId, label: 'publishing key', publicKeyPem }]);
} catch {
  fail(`${manifestName} was not signed with the key ${keyId}. Publish with the key the release was built with.`);
}
await verifyArchive(manifest, path.join(releaseDir, manifest.archive.file)).catch(() =>
  fail(`${manifest.archive.file} does not match its manifest. Rebuild the release.`),
);

// Update the channel.
const out = path.resolve(values.out);
await mkdir(out, { recursive: true });
const channelFile = path.join(out, `channel-${channelName}.json`);
const previous: ReleaseChannel | null = existsSync(channelFile)
  ? (JSON.parse(await readFile(channelFile, 'utf8')) as ReleaseChannel)
  : null;
const now = new Date().toISOString();
const entry: ChannelRelease = { version, publishedAt: now, manifest: manifestName, security: values.security, notes: values.notes };
const releases = [...(previous?.releases ?? []).filter((r) => r.version !== version), entry].sort((a, b) =>
  compareVersions(b.version, a.version),
);
const channel: ReleaseChannel = { format: 1, product: 'school-management-system', channel: channelName, publishedAt: now, keyId, releases };
const channelBytes = Buffer.from(`${JSON.stringify(channel, null, 2)}\n`);

for (const f of [manifestName, `${manifestName}.sig`, manifest.archive.file]) await copyFile(path.join(releaseDir, f), path.join(out, f));
await writeFile(channelFile, channelBytes);
await writeFile(`${channelFile}.sig`, `${signBytes(channelBytes, privateKeyPem)}\n`);

console.log(`Published ${version} to the ${channelName} channel${values.security ? ' (security fix)' : ''}, signed with key ${keyId}.`);
console.log(
  `Upload everything in ${path.relative(root, out) || out} to the release location, replacing channel-${channelName}.json(.sig).`,
);
