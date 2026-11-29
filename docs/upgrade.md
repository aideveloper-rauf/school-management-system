# Installing and upgrading from a signed release

Releases are a signed package: `sms-<version>.tar.gz` plus `sms-<version>.manifest.json` and its signature
`sms-<version>.manifest.json.sig`. **Never install a package whose signature does not verify.** Nothing here needs
internet access on the server: the package contains everything (no `npm install`).

## What is in a package

```
sms-<version>/
  api/       server.js (Passenger startup file), cli/*.js, chunks/, package.json, .env.example
  web/       the website for public_html (includes .htaccess)
  docs/      deployment.md, upgrade.md (this file), backup-restore.md
  release.json   version, database changes and Node.js requirement
```

## Getting the package

Either the product team sends you the three files, or, if the installation has `UPDATE_FEED_URL` set, open
*System status → Updates*. It shows the newest release on your channel (checked once a day, or with *Check now*) and
marks security fixes. *Download and verify* makes the next background run fetch the package, check the channel
signature, the manifest signature and the package checksum, and keep the three files in `STORAGE_DIR/updates/`.
Nothing is extracted or installed. Continue below with those files. Verifying them again in step 1 costs nothing.

## 1. Verify the package

Verification uses the release keys built into the installation you already have:

```
cd ~/apps/sms/current/api
node cli/verify-release.js ~/uploads/sms-1.2.0.manifest.json --archive ~/uploads/sms-1.2.0.tar.gz
```

It must print `Signature OK` and `Package OK`. After extracting (step 3) you can also check every file:
`--dir ~/apps/sms/sms-1.2.0`.

**First install only** (no installation yet to verify with): on any computer with Node.js 22+, extract the package and
run `node sms-1.2.0/api/cli/verify-release.js sms-1.2.0.manifest.json --public-key product-team.pub.pem`. It prints the
key's fingerprint: compare it **by phone or letter** with the fingerprint the product team gives you. Do not continue
if it differs.

Current product release key (since 23 November 2026), key id `64084c14f13c73d8`:

```
6408 4c14 f13c 73d8 d267 959b 0866 edaf 8d1f b775 c17e 4189 ffc5 595e 3061 0900
```

Do not trust this page alone for a first install — a changed copy of this document could show a different key. Confirm
the fingerprint with the product team through a separate channel.

## 2. Back up (upgrades only)

With the **current** release: `node --env-file=.env cli/backup.js`, then copy the new backup off the server
(see [backup-restore.md](backup-restore.md)).

## 3. Put the new release next to the old one

Keep releases side by side so going back is just switching folders:

```
~/apps/sms/sms-1.1.0/      current
~/apps/sms/sms-1.2.0/      new (extracted from the verified package)
~/apps/sms/storage/        private files (STORAGE_DIR) — shared, outside any release folder
~/apps/sms/backups/        backups (BACKUP_DIR) — shared
```

Copy your `.env` from the old `api/` folder to the new one (never from the package — it ships only `.env.example`).
Use absolute paths for `STORAGE_DIR` and `BACKUP_DIR` so they do not depend on the release folder.

## 4. Pre-flight check

From the **new** release:

```
cd ~/apps/sms/sms-1.2.0/api
node --env-file=.env cli/upgrade-check.js
```

It must end with `Result: ready to upgrade.` It stops you if the database is newer than this release, if there is
no backup from the last 24 hours, or if the Node.js version is not supported. It lists the database changes that will
be applied. It writes nothing.

## 5. Switch over (short downtime)

1. From the **new** release, start the upgrade. It verifies this folder against the signed manifest, repeats the
   pre-flight checks, switches **maintenance mode on** (users see "being updated"; administrators can still sign in and
   see *System status*) and applies the database changes:

   ```
   node --env-file=.env cli/upgrade.js start --manifest ~/uploads/sms-1.2.0.manifest.json
   ```

   If a database change fails, maintenance mode stays on and `cli/upgrade.js status` shows what failed. Fix the cause
   and run `start` again, or restore the backup from step 2 (see section 6).
2. Change the app's *Application root* to `apps/sms/sms-1.2.0/api` (startup file `server.js`), set the same environment
   variables, restart the app. Update the cron jobs to the new folder (`run-jobs.js`, `backup.js`).
3. Replace the contents of `public_html` with `sms-1.2.0/web/` (keep a copy of the old files).
4. Finish. It checks that `https://<school domain>/api/v1/health` answers `ok`, records the release in the installed-release
   history and switches maintenance mode off:

   ```
   node --env-file=.env cli/upgrade.js finish --url https://<school domain>
   ```

5. Sign in as an administrator; *System status* shows the new version and "Everything is working".
   `node --env-file=.env cli/upgrade.js status` lists the installed-release history.

The manual route still works (`cli/maintenance.js on`, `cli/migrate.js`, switch folders, `cli/maintenance.js off`), but
it does not record the release.

## 6. If something goes wrong

- **The app does not start or misbehaves, database unchanged** (the release had no database changes): point Setup
  Node.js App and `public_html` back to the old release folder and restart.
- **Database changes were applied**: database changes are designed to be backward compatible (expand, then contract in
  a later release), so the previous release usually still runs — switch back and report the problem. A code rollback
  does **not** undo database changes. If data is wrong, restore the backup from step 2 into a new database
  ([backup-restore.md](backup-restore.md)) and point the old release at it.

## For the product team: building and signing

```
npm run release:keygen -- --out ~/keys/sms-release.key     # once; add the printed public key to trusted-keys.ts
npm run release -- --key ~/keys/sms-release.key            # from a clean, committed checkout
```

The build refuses uncommitted changes, a private key inside the repository, and mismatched version numbers. Output is in
`release/`. `npm run release -- --unsigned` makes a test package that verification rejects. It refuses to run while `release/` holds a signed package of the same version (move that somewhere safe first: `release/` is not in git).

### Publishing to a release channel

```
npm run release:publish -- --key ~/keys/sms-release.key --notes "Faster imports; fixes class list printing" [--security] [--channel beta]
```

This checks the built release against the key, adds it to `release/channel/channel-<channel>.json`, signs that file and
copies the package next to it. Upload the whole `release/channel/` folder unchanged to the static HTTPS location that
installations use as `UPDATE_FEED_URL` (any host works: it is plain files). Keep the previous channel file. Publishing
adds to it, and installations refuse a channel file older than one they have already seen. Notes are at most 240
characters and appear on System status. Mark security fixes with `--security`. Pre-release versions (`1.2.0-beta.1`)
go on the beta channel only.
