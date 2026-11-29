# ADR 0011 — School onboarding is a step checklist in the control plane, with recorded verification

**Status:** accepted · **Date:** 29 November 2026

## Context

Roadmap S-2 asks for a registration and onboarding status workflow that verifies the school and its domain. Blueprint
§2.3 gives the sequence: register → verify school/contact and domain → choose deployment → provision → compatibility
checks → first admin → year/classes → import records → verify backup and mail → ready. Who on the product team verifies
a school, and by what evidence, is not decided yet. The public website is static (ADR 0010) and takes demo requests by
email.

## Decision

- **Where:** in the product team's control plane (ADR 0009), behind the team's password, not on the public website.
  The team registers a school after its first contact. There is no public sign-up form to secure or spam-filter.
- **Steps in a fixed order** (the blueprint sequence). Each completed step records who, when and a note. A step cannot
  be skipped.
- **Contact verification records the method** (required note, for example "phoned the number on the school
  letterhead"). The tool does not prescribe the method. The team's policy decides it, and the record shows what was
  done.
- **Domain verification is automatic:** the school publishes `TXT _sms-verify.<domain> = <token>`. The step completes
  only when DNS returns that token.
- **Status link for the school:** an unguessable link (256-bit token) shows the school name and completed steps only,
  never contact details or notes, with `noindex`.
- **Privacy:** contact details (name, email, phone) are personal data held by the product team. Withdrawing a
  registration erases them and the verification note, keeping the school name and dates. Data lives in
  `CONTROL_DATA_DIR/registrations` (owner-only files).
- **Form safety:** the browser sends basic auth automatically, so every form post also needs a same-origin `Origin`
  (when sent) and a token derived from the admin secret.
- Linking a registration to an installation id ties onboarding to the health dashboard.

## Consequences

- Provisioning itself (S-5) is still manual: the "Installed" step is ticked by the team. S-5 can later complete it
  automatically.
- One shared team login: "who" records the admin user name. Per-person accounts would need a user store; add them when
  the team grows.
- File storage suits tens to a few hundred schools; move to a database if that changes.
