# Deployment (draft — validate on the real hosting plan)

> Nothing here is a compatibility promise until it has been tested on the pilot school's actual cPanel plan
> (see the compatibility gate in the blueprint §11).

## Requirements to confirm with the host

Which host and where: see [hosting.md](hosting.md). Servers in Sri Lanka are the default (data protection law, s.26).


- cPanel **Application Manager / "Setup Node.js App"** (Passenger) with Node.js 22 or 24 LTS.
- MySQL 8.0+ or MariaDB 10.6+, utf8mb4, InnoDB.
- HTTPS certificate on the school's (sub)domain.
- Cron (5-minute interval or better), outbound HTTPS (for mail/updates — optional), private storage outside `public_html`.
- Memory/process limits sufficient for one Node.js process (~150–250 MB) — to be measured.

## Compatibility gate (roadmap H-1)

After uploading a release and setting the environment variables, run this from the app's virtual-environment shell
(release layout: `node cli/host-check.js`; source checkout: `npm run host-check`):

```
node --env-file=.env cli/host-check.js --markdown [--outbound smtp.example.lk:587]
```

It checks the Node.js version, the memory (V8 heap) limit, production settings (`NODE_ENV`, HTTPS origin, secure
cookies), the database (version, InnoDB, `max_allowed_packet`, CREATE/ALTER/DROP/REFERENCES privileges, Sinhala/Tamil
text round-trip, enforced foreign keys, `SKIP LOCKED`), that `STORAGE_DIR` and `BACKUP_DIR` are writable, outside
`public_html` and have free space, and outbound connections to the configured SMTP host, SMS gateway and (when
`FEATURE_AI=true`) the AI provider, and the release channel when `UPDATE_FEED_URL` is set. It exits non-zero if a required check fails. It writes only a scratch file in each
directory and two `zz_host_check_*` tables, all removed again; it reads no school data.

It also lists the checks that must be done by hand: cron, the panel's upload limit, app restart time and `.htaccess`
rewrites. Paste the `--markdown` table and the manual results below.

### Measured limits

_Not measured yet. Record the provider, plan, date and the host-check table here._

## Layout on the account (example)

```
/home/USER/apps/sms/                 release (apps/api/dist, node_modules, package.json…)
/home/USER/apps/sms/apps/api/.env    secrets — not web-accessible, permissions 600
/home/USER/sms-storage/              private uploads (STORAGE_DIR)
/home/USER/public_html/              contents of apps/web/dist (incl. .htaccess)
```

## Steps

1. Build locally or in CI: `npm ci && npm run build`.
2. Upload the release (excluding `.env`, `node_modules` if the host installs them) to `~/apps/sms`.
3. In **Setup Node.js App**: application root `apps/sms/apps/api`, URL `/api` on the same domain as the web app,
   startup file `dist/server.js`, Node 22/24. Add environment variables from `.env.example`
   (`NODE_ENV=production`, `COOKIE_SECURE=true`, `APP_ORIGIN=https://school.example.lk`, DB settings).
   Run *NPM Install* from the panel.
4. Run migrations from the app's virtual environment shell: `node dist/cli/migrate.js`.
5. First admin: `node dist/cli/create-admin.js --school "…" --email … --name "…"` (prompts for the password).
6. Upload `apps/web/dist/*` (including `.htaccess`) to `public_html`.
7. Cron every 5 minutes: `cd ~/apps/sms/apps/api && <node path from the panel> dist/cli/run-jobs.js >> ~/logs/sms-jobs.log 2>&1`.
   Invitation and reset emails are sent by this cron job, so they arrive up to one interval later.
   Set `MAIL_TRANSPORT=smtp` and the `SMTP_*` variables (the host's mail server or a provider). With `MAIL_TRANSPORT=file`
   messages only land in `STORAGE_DIR/outbox`; schools without email can still use temporary passwords.
   SMS (absence notices, announcements to guardians) is off by default (`SMS_TRANSPORT=none`). `SMS_TRANSPORT=http` posts
   JSON to `SMS_HTTP_URL` (https only) with `SMS_HTTP_TOKEN`; the adapter is generic and must be checked against the chosen
   Sri Lankan gateway's API before go-live (`apps/api/src/mail/sms.ts`). Every attempt is listed on *System status*.
8. Verify: `https://school.example.lk/api/v1/health` returns `{"status":"ok"}`; sign in; check *System status*.

## Local (WAMP) notes

WAMP provides MySQL only; run the API with `npm run dev:api` and the web with `npm run dev:web` (Vite proxies `/api`).
To try the production web build under Apache, copy `apps/web/dist` to a WAMP vhost and reverse-proxy `/api` to `127.0.0.1:4000`
(`mod_proxy`, `ProxyPass /api http://127.0.0.1:4000/api`).

## Backups

Daily cron `node dist/cli/backup.js` with `BACKUP_PASSPHRASE` set; copy backups off the server. Full procedure,
restore and rehearsal: [backup-restore.md](backup-restore.md).

## Installing from a release package

Production installs use a signed package (no `npm install` on the server): verify it, then follow
[upgrade.md](upgrade.md). In that layout the API root is `sms-<version>/api`, the startup file is `server.js`, and the
CLIs are `node cli/<name>.js` (instead of `dist/cli/...`).

## Not yet implemented

An in-app update client: upgrades use the signed package and the `upgrade` CLI ([upgrade.md](upgrade.md)); maintenance
mode is `cli/maintenance.js on|off`.

## Health reporting to the product team (optional, S-6)

Off by default. To turn it on, the product team gives the installation two values: `HEALTH_REPORT_URL` (their
receiver, `https://…/v1/health-reports`) and `HEALTH_REPORT_TOKEN`. Then the school's administrator turns it on in
*School settings*. The cron job sends one small report a day: release, backup age, job counts. *System status → Health
reporting* shows the exact report and the installation id. No school name, people or records are ever sent (ADR 0009).

**For the product team (receiver):** run `npm run control-plane` on your own server, behind an HTTPS reverse proxy,
with `CONTROL_DATA_DIR`, `CONTROL_INGEST_TOKEN` (24+ characters), `CONTROL_ADMIN_USER` and `CONTROL_ADMIN_PASSWORD`
(12+ characters). Optional: `CONTROL_HOST`, `CONTROL_PORT` (default 127.0.0.1:4100). The dashboard at `/` lists
installations and what needs attention. Name an installation by adding `{"<installation id>": "School name"}` to
`CONTROL_DATA_DIR/labels.json` once the school has told you its id. Back up `CONTROL_DATA_DIR`.

The same server runs **school onboarding** at `/onboarding` (ADR 0011): register a school after its first contact, then
complete each step in order. Contact verification asks how it was done. Domain verification checks the school's DNS
record `TXT _sms-verify.<domain>` automatically. Send the school its status link, which shows progress only.
Withdrawing a registration erases its contact details. `CONTROL_DATA_DIR` therefore holds personal data (school
contacts): keep it private and backed up.
