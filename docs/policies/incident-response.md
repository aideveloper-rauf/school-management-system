# Incident response

**Status:** draft · **Owner:** product team, with each school's administrator

## What counts as an incident

| Severity | Examples | First response |
|---|---|---|
| **S1 — critical** | Suspected or confirmed exposure of student, guardian or staff data; signing-key compromise; someone else controls an installation | Same day, any day **(TO CONFIRM)** |
| **S2 — major** | A school cannot sign in, take attendance or publish results; backups failing; data damaged but not exposed | Next working day **(TO CONFIRM)** |
| **S3 — minor** | One feature broken with a workaround; cosmetic or translation errors | Next release |

When in doubt, treat it as the higher severity.

## Roles

- **School incident lead**: the school administrator, or the principal if the administrator is unavailable. They decide
  what happens to the school's data and who at the school is told.
- **Product incident lead**: a named person on the product team **(TO CONFIRM: name and phone or messaging channel)**.
  They coordinate the technical response and keep the timeline.

## Steps

1. **Report.** Anyone who notices a problem tells the school administrator. The administrator reports it to the product
   team **(TO CONFIRM: support address or channel)**, with the time it started and what they saw. Do not send student
   details in the report. Use the audit log's request reference and record ids instead.
2. **Contain.** Choose what fits:
   - Turn on maintenance mode (`node cli/maintenance.js on`). Users see a notice and nothing can change.
   - Disable affected accounts on *Users & roles*. Disabling signs them out.
   - Revoke any active support access (*Support access* → *Revoke access*).
   - If the account password or database password may be known to someone else, change them in the hosting panel.
   - If the release signing key may be compromised, stop all releases and see "Signing key" below.
3. **Preserve evidence.** Before changing anything else, take a backup (`node cli/backup.js`) and keep a copy of the
   server logs. The audit log already records who did what, with IP address and request reference.
4. **Investigate.** Use the audit log (filter by person, record or category) and *System status*. If the product team
   needs to look, the school approves support access for a stated time. Every request support makes is recorded.
5. **Recover.** Fix the cause, apply a patched release if needed (see the [release policy](release.md)), and restore
   data from backup into a new database if records were damaged ([backup-restore.md](../backup-restore.md)). Turn off
   maintenance mode.
6. **Notify.** If personal data may have been exposed, the school, as the controller of its data, decides with legal
   advice whether to notify affected families and the regulator. Sri Lanka's Personal Data Protection Act No. 9 of 2022
   sets out the obligations **(TO CONFIRM with a legal advisor: deadlines and the form of notice)**. The product team
   provides the facts: what happened, which data, when and how it was contained.
7. **Review.** Within two weeks of an S1 or S2, write a short, blame-free review: timeline, cause, what worked, and the
   changes that prevent it from happening again. Add follow-up tasks to the backlog.

## Signing key

The release signing key's location is known only to the product owner. If it may be compromised:
generate a new key (`npm run release:keygen`), ship a release that trusts **only** the new public key
(`apps/api/src/release/trusted-keys.ts`), and tell every school not to install any package signed with the old key
id. That release must be installed by hand, after its checksum is confirmed with the product team through a second
channel.

## Records

Keep incident records (report, timeline, review) for at least **(TO CONFIRM)** years. Do not copy personal data into
them.
