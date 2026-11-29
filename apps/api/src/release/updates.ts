import { verify } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { z } from 'zod';
import type { AppConfig } from '../config/env.js';
import type { Db } from '../db/client.js';
import { APP_VERSION } from '../version.js';
import { ReleaseError, keyIdOf, verifyArchive, verifyManifest, type ReleaseManifest } from './release.js';
import { TRUSTED_RELEASE_KEYS, type TrustedKey } from './trusted-keys.js';

/**
 * Release channels and the in-app update check (roadmap S-3, S-4; ADR 0008).
 *
 * The product team publishes a folder of static files on any HTTPS host:
 *   channel-<stable|beta>.json(.sig)                  signed list of releases on that channel
 *   sms-<v>.manifest.json(.sig), sms-<v>.tar.gz       the signed release packages (npm run release)
 *
 * An installation with UPDATE_FEED_URL set checks the channel (daily from cron, or on request), and on request
 * downloads one release into STORAGE_DIR/updates, verifying the channel signature, the manifest signature and the
 * archive checksum. Nothing is extracted or installed: the administrator upgrades with cli/upgrade.js (upgrade.md).
 * Requests carry no school data.
 */

export const CHANNELS = ['stable', 'beta'] as const;
export type Channel = (typeof CHANNELS)[number];

export const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const MANIFEST_FILE_RE = /^sms-[0-9A-Za-z.-]+\.manifest\.json$/;
const ARCHIVE_FILE_RE = /^sms-[0-9A-Za-z.-]+\.tar\.gz$/;

const channelReleaseSchema = z.object({
  version: z.string().regex(VERSION_RE),
  publishedAt: z.string().datetime(),
  manifest: z.string().regex(MANIFEST_FILE_RE),
  security: z.boolean(),
  notes: z.string().max(240),
});
const channelSchema = z.object({
  format: z.literal(1),
  product: z.literal('school-management-system'),
  channel: z.enum(CHANNELS),
  publishedAt: z.string().datetime(),
  keyId: z.string().min(1),
  releases: z.array(channelReleaseSchema).max(500),
});
export type ReleaseChannel = z.infer<typeof channelSchema>;
export type ChannelRelease = z.infer<typeof channelReleaseSchema>;

/** Semantic-version comparison: <0 when a is older. A pre-release (1.2.0-beta.1) is older than 1.2.0. */
export function compareVersions(a: string, b: string): number {
  const pa = VERSION_RE.exec(a);
  const pb = VERSION_RE.exec(b);
  if (!pa || !pb) throw new ReleaseError(`Not a release version: ${pa ? b : a}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  if (pa[4] === pb[4]) return 0;
  if (!pa[4]) return 1;
  if (!pb[4]) return -1;
  const xa = pa[4].split('.');
  const xb = pb[4].split('.');
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/.test(xa[i]!) ? Number(xa[i]) : NaN;
    const nb = /^\d+$/.test(xb[i]!) ? Number(xb[i]) : NaN;
    if (!Number.isNaN(na) && !Number.isNaN(nb)) {
      if (na !== nb) return na - nb;
    } else if (xa[i] !== xb[i]) return xa[i]! < xb[i]! ? -1 : 1;
  }
  return 0;
}

/** Check a channel file's signature against trusted keys and return it. */
export function verifyChannel(bytes: Buffer, signatureB64: string, trusted: TrustedKey[]): ReleaseChannel {
  let parsed: ReleaseChannel;
  try {
    parsed = channelSchema.parse(JSON.parse(bytes.toString('utf8')));
  } catch {
    throw new ReleaseError('The release channel file is not valid.');
  }
  const key = trusted.find((k) => k.keyId === parsed.keyId);
  if (!key || keyIdOf(key.publicKeyPem) !== key.keyId)
    throw new ReleaseError(`The release channel is signed with an unknown key (${parsed.keyId}). Do not trust it.`);
  let ok: boolean;
  try {
    ok = verify(null, bytes, key.publicKeyPem, Buffer.from(signatureB64.trim(), 'base64'));
  } catch {
    ok = false;
  }
  if (!ok) throw new ReleaseError('The release channel signature does not match. It was changed or not signed by the product team.');
  return parsed;
}

/** Newest release above `current`, and whether any release in between is a security fix. */
export function pickUpdate(channel: ReleaseChannel, current: string): { latest: ChannelRelease; security: boolean } | null {
  const newer = channel.releases.filter((r) => compareVersions(r.version, current) > 0);
  if (newer.length === 0) return null;
  newer.sort((a, b) => compareVersions(b.version, a.version));
  return { latest: newer[0]!, security: newer.some((r) => r.security) };
}

// ---------------------------------------------------------------------------------------------------------------
// State in app_meta (values are at most 255 characters).

const META = {
  checkedAt: 'update_checked_at',
  latest: 'update_latest_version',
  security: 'update_latest_security',
  notes: 'update_latest_notes',
  error: 'update_error',
  feedPublishedAt: 'update_feed_published_at',
  downloadState: 'update_download_state',
  downloadVersion: 'update_download_version',
  downloadError: 'update_download_error',
  downloadAt: 'update_download_at',
} as const;

async function setMeta(db: Db, values: Partial<Record<keyof typeof META, string | null>>): Promise<void> {
  for (const [k, v] of Object.entries(values)) {
    const key = META[k as keyof typeof META];
    if (v === null) await db.deleteFrom('app_meta').where('meta_key', '=', key).execute();
    else {
      const value = v.slice(0, 255);
      await db.insertInto('app_meta').values({ meta_key: key, meta_value: value }).onDuplicateKeyUpdate({ meta_value: value }).execute();
    }
  }
}

export interface UpdateState {
  enabled: boolean;
  channel: Channel;
  currentVersion: string;
  checkedAt: string | null;
  latest: { version: string; security: boolean; notes: string } | null;
  error: string | null;
  download: { state: 'queued' | 'done' | 'failed'; version: string; error: string | null; at: string | null } | null;
}

export async function readUpdateState(db: Db, cfg: AppConfig): Promise<UpdateState> {
  const rows = await db.selectFrom('app_meta').select(['meta_key', 'meta_value']).where('meta_key', 'in', Object.values(META)).execute();
  const m = Object.fromEntries(rows.map((r) => [r.meta_key, r.meta_value])) as Record<string, string | undefined>;
  const latest = m[META.latest];
  // A release that is now installed (or older) is no longer an update.
  const stillNewer = latest ? compareVersions(latest, APP_VERSION) > 0 : false;
  const dState = m[META.downloadState] as 'queued' | 'done' | 'failed' | undefined;
  const dVersion = m[META.downloadVersion];
  return {
    enabled: Boolean(cfg.UPDATE_FEED_URL),
    channel: cfg.UPDATE_CHANNEL,
    currentVersion: APP_VERSION,
    checkedAt: m[META.checkedAt] ?? null,
    latest: latest && stillNewer ? { version: latest, security: m[META.security] === '1', notes: m[META.notes] ?? '' } : null,
    error: m[META.error] ?? null,
    download:
      dState && dVersion && compareVersions(dVersion, APP_VERSION) > 0
        ? { state: dState, version: dVersion, error: m[META.downloadError] ?? null, at: m[META.downloadAt] ?? null }
        : null,
  };
}

/** Message to show an administrator: our own checks verbatim, network failures with their cause. */
function describe(err: unknown): string {
  if (err instanceof ReleaseError) return err.message;
  const e = err as Error & { cause?: { code?: string; message?: string } };
  const cause = e.cause?.code ?? e.cause?.message ?? e.message;
  return `Could not reach the release channel (${e.name === 'TimeoutError' ? 'timed out' : cause}).`;
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP (no cookies, no school data, bounded sizes and time).

const TIMEOUT_MS = 30_000;
const HEADERS = { 'user-agent': 'sms-update-check', accept: '*/*' };

function fileUrl(cfg: AppConfig, name: string): string {
  return new URL(name, cfg.UPDATE_FEED_URL.endsWith('/') ? cfg.UPDATE_FEED_URL : `${cfg.UPDATE_FEED_URL}/`).toString();
}

async function fetchSmall(url: string, maxBytes: number): Promise<Buffer> {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok || !res.body) throw new ReleaseError(`Download failed (${res.status}): ${path.basename(new URL(url).pathname)}`);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of Readable.fromWeb(res.body as WebReadableStream<Uint8Array>)) {
    total += (chunk as Buffer).length;
    if (total > maxBytes) throw new ReleaseError(`${path.basename(new URL(url).pathname)} is larger than expected.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function fetchChannel(cfg: AppConfig, trusted: TrustedKey[]): Promise<ReleaseChannel> {
  const name = `channel-${cfg.UPDATE_CHANNEL}.json`;
  const [bytes, sig] = await Promise.all([fetchSmall(fileUrl(cfg, name), 256 * 1024), fetchSmall(fileUrl(cfg, `${name}.sig`), 1024)]);
  const channel = verifyChannel(bytes, sig.toString('utf8'), trusted);
  if (channel.channel !== cfg.UPDATE_CHANNEL) throw new ReleaseError(`Expected the ${cfg.UPDATE_CHANNEL} channel, got ${channel.channel}.`);
  return channel;
}

export interface UpdateOptions {
  trusted?: TrustedKey[];
  currentVersion?: string;
}

/** Fetch and verify the channel, then record what is available. Errors are recorded too, and rethrown. */
export async function checkForUpdates(db: Db, cfg: AppConfig, opts: UpdateOptions = {}): Promise<UpdateState> {
  if (!cfg.UPDATE_FEED_URL) throw new ReleaseError('The update check is not configured (UPDATE_FEED_URL).');
  const now = new Date().toISOString();
  try {
    const channel = await fetchChannel(cfg, opts.trusted ?? TRUSTED_RELEASE_KEYS);
    // Freeze/rollback protection: never accept a channel file older than one already seen.
    const seen = (await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', META.feedPublishedAt).executeTakeFirst())
      ?.meta_value;
    if (seen && new Date(channel.publishedAt).getTime() < new Date(seen).getTime())
      throw new ReleaseError('The release channel is older than one this installation has already seen. It may have been replaced.');
    const pick = pickUpdate(channel, opts.currentVersion ?? APP_VERSION);
    await setMeta(db, {
      checkedAt: now,
      feedPublishedAt: channel.publishedAt,
      error: null,
      latest: pick?.latest.version ?? null,
      security: pick ? (pick.security ? '1' : '0') : null,
      notes: pick?.latest.notes ?? null,
    });
  } catch (err) {
    await setMeta(db, { checkedAt: now, error: describe(err) });
    throw err;
  }
  return readUpdateState(db, cfg);
}

/** Daily check from cron; quiet when not configured or checked recently. Never throws. */
export async function checkForUpdatesIfDue(db: Db, cfg: AppConfig, everyHours = 24): Promise<void> {
  if (!cfg.UPDATE_FEED_URL) return;
  const last = (await db.selectFrom('app_meta').select('meta_value').where('meta_key', '=', META.checkedAt).executeTakeFirst())?.meta_value;
  if (last && Date.now() - new Date(last).getTime() < everyHours * 3600_000) return;
  await checkForUpdates(db, cfg).catch(() => undefined);
}

export function updatesDir(cfg: AppConfig): string {
  return path.resolve(cfg.STORAGE_DIR, 'updates');
}

/**
 * Download one release from the channel into STORAGE_DIR/updates and verify it. Only one staged release is kept.
 * Returns the manifest. Throws (leaving no partial files) if anything does not verify.
 */
export async function stageUpdate(db: Db, cfg: AppConfig, version: string, opts: UpdateOptions = {}): Promise<ReleaseManifest> {
  if (!cfg.UPDATE_FEED_URL) throw new ReleaseError('The update check is not configured (UPDATE_FEED_URL).');
  const trusted = opts.trusted ?? TRUSTED_RELEASE_KEYS;
  const channel = await fetchChannel(cfg, trusted);
  const entry = channel.releases.find((r) => r.version === version);
  if (!entry) throw new ReleaseError(`Release ${version} is not on the ${cfg.UPDATE_CHANNEL} channel.`);

  const [manifestBytes, sig] = await Promise.all([
    fetchSmall(fileUrl(cfg, entry.manifest), 8 * 1024 * 1024),
    fetchSmall(fileUrl(cfg, `${entry.manifest}.sig`), 1024),
  ]);
  const manifest = verifyManifest(manifestBytes, sig.toString('utf8'), trusted);
  if (manifest.version !== version) throw new ReleaseError(`The manifest is for ${manifest.version}, not ${version}.`);
  if (!ARCHIVE_FILE_RE.test(manifest.archive.file)) throw new ReleaseError('The manifest names an unexpected package file.');
  if (manifest.archive.bytes > 300 * 1024 * 1024) throw new ReleaseError('The package is larger than allowed.');

  const dir = updatesDir(cfg);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const part = path.join(dir, `${manifest.archive.file}.part`);
  const archive = path.join(dir, manifest.archive.file);
  try {
    const res = await fetch(fileUrl(cfg, manifest.archive.file), {
      headers: HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (!res.ok || !res.body) throw new ReleaseError(`Download failed (${res.status}): ${manifest.archive.file}`);
    let total = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        total += chunk.length;
        if (total > manifest.archive.bytes) return cb(new ReleaseError('The package is larger than the signed manifest says.'));
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), limit, createWriteStream(part, { mode: 0o600 }));
    await verifyArchive(manifest, part);

    // Keep only this release in the folder.
    for (const f of await readdir(dir)) if (f !== path.basename(part)) await rm(path.join(dir, f), { force: true });
    await rename(part, archive);
    await writeFile(path.join(dir, entry.manifest), manifestBytes, { mode: 0o600 });
    await writeFile(path.join(dir, `${entry.manifest}.sig`), sig, { mode: 0o600 });
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
  return manifest;
}

// ---------------------------------------------------------------------------------------------------------------
// Download job (queued from the System status page, run by cron).

export const UPDATE_DOWNLOAD_JOB = 'updates.download';
const downloadPayload = z.object({ version: z.string().regex(VERSION_RE) });

export async function queueDownloadState(db: Db, version: string): Promise<void> {
  await setMeta(db, { downloadState: 'queued', downloadVersion: version, downloadError: null, downloadAt: new Date().toISOString() });
}

export function updateDownloadHandler(deps: { config: AppConfig; trusted?: TrustedKey[] }) {
  return async (payload: unknown, { db }: { db: Db }): Promise<void> => {
    const { version } = downloadPayload.parse(payload);
    try {
      await stageUpdate(db, deps.config, version, { trusted: deps.trusted });
      await setMeta(db, { downloadState: 'done', downloadVersion: version, downloadError: null, downloadAt: new Date().toISOString() });
    } catch (err) {
      // Not retried: a release that does not verify will not start verifying; the administrator can try again.
      await setMeta(db, { downloadState: 'failed', downloadVersion: version, downloadError: describe(err) });
    }
  };
}
