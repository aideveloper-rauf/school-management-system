# ADR 0007 — Support access is a school-approved, time-limited, audited grant

**Status:** accepted · **Date:** 29 November 2026

## Context

The blueprint (§11) requires that product support reaches a school's installation only through "time-limited,
school-approved support sessions; log all access" (roadmap S-7). Each school owns its installation and data (ADR 0001),
so the vendor must not hold a standing account or a back door, and support must not see student records to fix
configuration, sign-in or job problems.

## Decision

- A new role, `support`, which must be the account's **only** role (enforced by the shared roles schema). Its
  permissions are read-only and operational: school settings, the user list, the audit log, system status and the
  academic structure. It has no student, attendance, learning, marks, results or certificate permissions and cannot
  change anything.
- The school creates the support account itself (Users & roles), so the vendor never has an account the school did not
  make.
- A support account can sign in **and** act only while a **support grant** is active: approved by a holder of
  `support.manage` (school administrator, principal), for 1–72 hours, with a reason. One active grant per account.
  The check runs at sign-in and on every request, so expiry and revocation take effect at once. Revoking also deletes
  the account's sessions.
- Every API request made by a support account is audited (`support.request`: method, route pattern, status code). Grant
  approval and revocation are audited too. The reason is free text and stays in `support_grants`, never in audit metadata
  or logs.
- Two-step sign-in is strongly recommended for support accounts and shown on the Support access page, but not enforced:
  the account has to be signed in once to turn it on. Whether to require it is part of the P0-6 policy decision.

## Consequences

- A data-level support case (for example a wrong mark) still needs a school user to look at the record together with
  support. If the pilot school wants broader support access, add a per-grant scope rather than widening the role.
- An audit event per request adds a row per request during support sessions, which is acceptable for short sessions.
- Elevating access (a grant with write permissions) would need a new ADR.
