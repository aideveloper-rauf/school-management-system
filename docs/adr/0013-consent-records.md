# ADR 0013 — Consent records: school-defined purposes, append-only history, family withdrawal

**Status:** accepted · **Date:** 29 November 2026

## Context

When a school relies on consent (Personal Data Protection Act No. 9 of 2022, Schedule I(a) / II(a)), it must be able to
show that consent was given, and it must honour withdrawal at any time (s.14). For a **child** (under 16, s.56) consent
means the parent's or legal guardian's. Which purposes rely on consent is each school's decision (P0-6). Everyday school
records are usually kept under legal duties or a public task, not consent.

## Decision

- **Purposes are data, not code:** the school administrator defines them (`consent_purposes`, migration 0020), for
  example "Photos on the school website", and can retire them. A retired purpose can be withdrawn but not given.
- **Append-only records** (`consent_records`): each decision is a new row with status, method (signed form, in person,
  email, phone, portal), the guardian who decided (or none, meaning the student), who recorded it and when. The newest
  row is the current status. History is never edited.
- **Who decides:** for a student under 16, or with no date of birth recorded, a parent or guardian linked to the
  student. A student aged 16 or over decides for themself.
- **Where:**
  - The office (registrar) records decisions received outside the system.
  - Verified guardians, and students aged 16+, give or withdraw consent in the family portal. Withdrawing asks for
    confirmation.
  - Registrar and principal see per-purpose lists (Students → Consent lists).
  - The administrator sees counts only, keeping the rule that the administrator does not see student data.
- Every decision is audited (`consent.recorded`, ids and status only). Consent records appear in the per-person data
  export (ADR 0012) automatically through their foreign key.

## Consequences

- The system records consent; it does not enforce it inside other features. For example, it does not hide a student
  from a photo gallery, because the system has none. Staff check the list before using data for a consent-based purpose.
- "Not recorded" is shown as such and should be treated as not given.

## Update — 29 November 2026 (code review)

- Who decided is stored explicitly (`decider`, migration 0022), so a guardian's decision is never shown as the child's
  if the guardian's record is later deleted or anonymised.
- The office can name only a guardian whose link the school has **verified**, the same rule as the family portal.
- A student's age is worked out on the school's local date (time zone), so a 16th birthday counts from local
  midnight.
- The office form offers only active purposes.
