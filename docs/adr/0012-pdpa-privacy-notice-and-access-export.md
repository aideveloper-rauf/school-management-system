# ADR 0012 — Built-in support for Sri Lanka's Personal Data Protection Act

**Status:** accepted · **Date:** 29 November 2026

## Context

The Personal Data Protection Act, No. 9 of 2022, comes into force for processing and for controllers and processors on
1 January 2027 (Gazette 2498/16). Data subject rights follow on a later date. Schools are controllers of student,
parent and staff data. Students under 16 are children, and their data is a special category (s.56, Schedule II).
Research and the obligations map are in [docs/policies/data-protection.md](../policies/data-protection.md).

## Decision

- **Privacy notice and DPO contact** (s.11 with Schedule V, s.20(4)): stored per school (migration 0019), edited in
  School settings by `school.settings.manage`, published on a public page (`/#/privacy`) linked from every sign-in
  screen and the account menu. A template covers each Schedule V item and states only what the system really does.
  Facts only the school knows are marked `[School to complete]`. System status warns until both the notice and a DPO
  contact are published. The audit log records that the notice changed, never its text.
- **Per-person data export** for access requests (s.13; reply within 21 working days, s.17): `GET
  /{students|guardians|staff}/:id/personal-data` returns every row that refers to the person. Tables are found from the
  database's foreign keys (information_schema), so new tables are included automatically. The linked account
  (without secrets), its roles and audit trail are included. Uploaded files are listed, not embedded. Who may export
  follows existing duties: students by registrar or principal, guardians by registrar, staff by administrator. Every
  export is audited (`privacy.personal_data_exported`).
- **Data residency** (s.26): recommend servers in Sri Lanka for every installation (required for public authorities
  such as government schools). See docs/hosting.md.
- **Processor agreement** template for the product team (s.22): docs/policies/data-processing-agreement.md.

Not built, because each needs the school's policy (P0-6): automatic deletion after a retention period, and consent
records per purpose. The notice template asks the school to state both.

## Consequences

- A request for erasure is decided by the school case by case. Published results stay versioned by design, and
  education rules often require keeping records.
- If a future table stores personal data without a foreign key to the person, the export will not find it. Declare
  foreign keys (already a project rule).
