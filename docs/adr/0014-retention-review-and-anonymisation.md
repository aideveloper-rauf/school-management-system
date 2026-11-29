# ADR 0014 — Retention is a reviewed anonymisation, never an automatic deletion

**Status:** accepted · **Date:** 29 November 2026

## Context

The Personal Data Protection Act, No. 9 of 2022, s.9, says personal data is kept in a form that identifies people
only as long as needed. How long is each school's policy (P0-6). Deleting school records is irreversible, and two
project rules constrain it: released results are immutable versioned snapshots, and audit trails must remain.

## Decision

- The school administrator sets **retention periods** in School settings: years after a student or staff member
  leaves (migration 0021). While unset, nothing is listed.
- A **review list** per kind (students, staff, parents/guardians) shows records past the period. Guardians are listed
  when no child of theirs remains on record and they have been on file longer than the student period. The same roles
  that manage the records review them: registrar for students and guardians, administrator for staff.
- **A person decides**, record by record, and must type `ANONYMISE`. The API refuses without a backup from the last 24
  hours, re-checks that each record is actually due, and skips any that are not.
- **Anonymise, not delete:**
  - Names and identifiers are replaced. Date of birth, gender and contact details are cleared.
  - Guardian links, consent records, pastoral notes, typed answers and uploaded work (files removed from disk after
    the commit) are removed.
  - A linked account is disabled, renamed, given an unusable password and stripped of its second step, sessions,
    links and roles.
  - Attendance, marks and scores remain on the anonymous record, so school statistics stay right.
- **Not changed:** released result snapshots and issued certificates, which are the school's permanent record and
  immutable by design. The privacy notice template tells families this.
- Each anonymisation is audited (`privacy.anonymised`, id only).

## Consequences

- A school that must also remove names from old result sheets needs a separate, deliberate decision. It would mean
  changing immutable snapshots, so it would need its own ADR.
- Older backups still contain the data until they rotate out (`BACKUP_KEEP`). The notice template asks the school to
  state the backup retention.

## Update — 29 November 2026 (code review)

- **Shared accounts:** if the sign-in account of an anonymised record still serves another current profile (for
  example a teacher who is also a parent), the account is kept and only the roles that came with the anonymised
  record are removed. Otherwise it is stripped as before.
- Also cleared for students: status-change notes, enrolment end reasons and attendance-correction reasons. Coded
  reasons, statuses and dates stay.
