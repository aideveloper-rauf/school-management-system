# ADR 0008 — Release channels are signed static files; the app downloads and verifies but never installs

**Status:** accepted · **Date:** 29 November 2026

## Context

Roadmap S-3 asks for a release service with channels and S-4 for an in-app update check → download → verify → stage,
with no automatic install. Releases are already signed packages (O-6) installed with the upgrade tool (O-7). The product
team has not chosen where releases are hosted, and many school servers on shared hosting can only make plain outbound
HTTPS requests.

## Decision

- **No release server.** A channel is a static file, `channel-<stable|beta>.json`, signed with the release key
  (`.sig`, Ed25519), listing releases (version, manifest file, security flag, short notes). Packages sit next to it.
  `npm run release:publish` updates and signs the channel. The folder can be uploaded to any HTTPS host.
- **Signed channel, not just signed packages.** Without it, whoever controls the host could hide a security release or
  fake a "security" notice. Installations also refuse a channel whose `publishedAt` is older than one already seen
  (freeze/rollback protection).
- **Opt-in per installation.** `UPDATE_FEED_URL` (https only in production) and `UPDATE_CHANNEL`. Empty = no requests
  at all. Requests are anonymous GETs of static files: no cookies, no query strings, no school data, generic
  user agent. S-6 (health reporting) remains a separate, opt-in decision.
- **Check daily from cron, or on request** (`ops.updates.manage`, school administrator). Results are on System status.
- **Download is a queued job** (cron), not a web request, so slow links do not hit proxy timeouts. It verifies the
  channel signature, the manifest signature, the size limit and the archive checksum, writes only to
  `STORAGE_DIR/updates/` (private, one release kept), and leaves no partial files. It never extracts, migrates or
  switches folders. Installing stays the documented upgrade with backup and maintenance mode.

## Consequences

- Key rotation follows the existing rule in `trusted-keys.ts`: the channel is signed with a key the installed release
  trusts.
- Losing the newest channel file and re-publishing an older one is refused by installations that saw the newer file.
  Always publish on top of the latest `channel-*.json`.
- If the product team later wants telemetry or staged rollouts, that is a control-plane decision (S-6), not part of this
  feed.
