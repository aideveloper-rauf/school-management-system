# Release policy

**Status:** draft · **Owner:** product team

## Versions

Releases use `MAJOR.MINOR.PATCH`:

- **PATCH**: bug and security fixes. No new features. Database changes only when a fix needs them.
- **MINOR**: new features and backward-compatible database changes (expand-and-contract, see `instruction.md`).
- **MAJOR**: removes something schools rely on, or needs a new Node.js or database version. It is announced at least
  **(TO CONFIRM: 3 months)** ahead.

## What every release must have

1. All checks green: typecheck, lint, unit tests, MySQL integration tests, build, bundle budget.
2. Database changes only as new migration files. A released migration is never edited.
3. A signed package built by `npm run release` from a clean, tagged commit. Unsigned packages are never shipped, and
   the upgrade tool refuses them.
4. Release notes in plain language for school administrators: what changed, whether it has database changes, and any
   action they must take. Security fixes are marked, without exploit details until the disclosure date.
5. For releases with database changes: an upgrade from the previous release and a backup restore tested on a staging
   copy (H-2).

## How schools receive releases

The product team publishes the package, manifest and signature **(TO CONFIRM: download location)** and tells each
school's administrator. The school installs it with the upgrade tool ([upgrade.md](../upgrade.md)), which checks the
signature, requires a fresh backup and turns on maintenance mode while it works. Releases are never installed
automatically.

Security fixes rated critical are released as a PATCH for every supported release (see
[end of support](end-of-support.md)) and announced to every school directly.

## Rolling back

Database changes are backward compatible, so the previous release normally runs against the upgraded database. Switch
back as described in [upgrade.md](../upgrade.md) §6 and report the problem. Data is restored from the pre-upgrade backup
only if it was damaged.
