# Build backlog

## v2 (current) — see `docs/roadmap.md` for tasks, sizes and blockers

Decided 29 November 2026: complete feature set with complete fields and advanced forms before the first commercial
release; government, private and international schools; same team for mobile.

- [ ] Phase 0 — Field catalogue, form engine, design system, portal shells, custom roles, E2E/a11y harness, translation pipeline
- [ ] Phase 1 — Platform and one-click Cloud (local Docker runtime first)
- [ ] Phase 2 — Premium portals (rebuild on the design system; principal, teacher, student, parent; communication hub)
- [ ] Phase 3 — Core operations (admissions, fees and payments, HR and payroll, timetable generator, report cards, exams office, SMS/WhatsApp, returns)
- [ ] Phase 4 — School App and Staff App
- [ ] Phase 5 — Learning (curricula, lesson plans, LMS, quizzes, SBA, portfolio)
- [ ] Phase 6 — SDS, SDC, Vendor and Alumni portals
- [ ] Phase 7 — Campus operations (transport, library, hostel, inventory, health, counselling, behaviour, events, gate)
- [ ] Phase 8 — Analytics and AI (opt-in)
- [ ] Phase 9 — Scale (partners, white-label, regions, security certification work)

## v1 (done) — kept as history

Ordered per `instruction.md` → *Product delivery order*. Tick items only when they meet the Definition of Done.
Detailed tasks, IDs, dependencies and exit gates for each item: [`roadmap.md`](roadmap.md).

## Phase 0 — Discovery (needs the pilot school; not code)
- [ ] Confirm school type/size, languages, grading scales, report-sheet samples, term calendar
- [ ] Confirm cPanel provider & plan; run the compatibility gate (Node LTS, Passenger, MySQL version, cron, limits) — candidates and the Sri Lanka data-residency rule: `docs/hosting.md`
- [ ] Permission matrix sign-off (does `packages/shared/src/roles.ts` match reality?)
- [ ] Data retention, guardian verification and consent policy — legal framework researched: `docs/policies/data-protection.md` (PDPA in force 1 Jan 2027; child = under 16; host in Sri Lanka). The school still sets retention periods and its consent basis

## Phase 1 — Foundation
- [x] Monorepo, shared contracts, API skeleton, error format, config validation
- [x] Migration 0001: school, users, roles, sessions, login attempts, audit, academic years, terms, jobs, app_meta
- [x] Login / session / logout, CSRF + origin checks, throttling, scrypt hashing
- [x] Role → permission model, `requirePermission`, audit helper, ops status, DB job queue + cron CLI
- [x] Web shell: login, role-aware navigation, i18n (en + si/ta fallback), language switcher
- [x] MySQL integration test suite (CI service container) incl. migration up on empty DB and login flow
- [x] Lint/format, route-authorization startup check, shared pagination/id/date schemas (roadmap F-6, F-7)
- [x] User management API: invite/create users, assign/revoke roles (audited), disable/enable, temporary passwords (roadmap U-1…U-3)
- [x] Password change & reset, invitations (time-limited single-use tokens, queued email adapter: file + SMTP) (U-4…U-6)
- [x] Users & account UI: users page, change password, reset/accept-invite pages, forced password change screen (U-7)
- [x] Two-step sign-in (authenticator app, TOTP) with recovery codes and administrator reset — optional per account, recommended for administrators and principals (U-8; whether to make it mandatory is a P0-6 decision)
- [x] Terms CRUD; grades, class sections, subjects, rooms, periods, calendar (API; UI is the item below) — roadmap A-1…A-4
- [x] Foreign keys actually enforced on MySQL (migration 0003) + guard tests
- [x] Year rollover helper (roadmap A-5; class sections only — student promotion comes with enrolment)
- [x] School settings UI; academic structure UI (A-6, A-7)
- [x] Audit log viewer UI; ops status UI (O-1, O-2)
- [x] Backup/export CLI (DB dump + storage archive, encrypted) and restore runbook; record last backup in app_meta (O-3, O-4; O-5 full data export: `npm run export -- --out <dir>`)
- [x] Release packaging: versioned artifact + checksum + signature; manual install/upgrade guide (O-6; upgrade-check preflight; product signing key generated 2026-11-23; maintenance mode O-8 done: `maintenance on|off`; upgrade CLI O-7 done: `upgrade start|finish|status` with release history)
- [ ] Validate deployment on the target cPanel plan; update deployment.md with measured limits (tooling ready: `host-check` CLI runs the H-1 gate — needs the real plan)
- [ ] Supply Sinhala and Tamil translations (owner: pilot school / translator)

## Phase 2 — Core operations
- [x] Staff and student records (minimal fields), enrollment history, CSV import (idempotent ImportJob) — fields provisional until P0-6
- [x] Guardian profiles and verified `student_guardians` links; scope helpers (`assertCanAccessStudent`)
- [x] Teacher class/subject assignments
- [x] Attendance sessions/records, correction workflow with reasons, guardian notification jobs (per-day registers, email; per-period and SMS later)
- [x] Timetable with teacher/class/room collision checks
- [x] Announcements with audience targeting (read receipts)

## Phase 3 — Learning & exams
- [x] Tutorials/assignments/submissions with private file storage and authorized downloads
- [x] Question bank with versioning; exam paper versions
- [x] Exam series, assessment components, grading scales (versioned), mark entry (DECIMAL), moderation, approval (calculation rules provisional until P0-3 fixtures)
- [x] Result publication as immutable versioned snapshots; correction = new version + reason

## Phase 4 — Family & certificates
- [x] Student and guardian portals (released results only) + guardian/student sign-in onboarding (G-3)
- [x] Certificates: templates, unique serials, issue/revoke log, minimal public verification (print-to-PDF; no server PDF yet)
- [x] Notifications (email/SMS adapters via queue) — delivery log, guardian preferences; SMS gateway adapter to confirm with the chosen provider (P0-9)

## Deferred until the pilot school confirms scope (P0-9) — decided 24 November 2026

Not built on purpose; revisit with the pilot school:
- Activity records — clubs, sports, commendations/incidents (C-13): needs a visibility and retention policy (P0-6).
- Teacher ↔ guardian messaging (N-2): needs school policy on who may message whom, hours and moderation.
- Server-side certificate PDFs (K-4): browser print-to-PDF already produces the document. A PDF engine adds a large
  dependency for cPanel hosting, so build it only if the school needs bulk PDFs or emailed certificates.

## Phase 5 — Analytics & optional AI (only after core is stable)
- [x] Dashboards from approved aggregates (small-group suppression)
- [x] Attendance-risk indicators (computed, never stored) and staff-recorded interventions — Attendance → Follow-up (X-2; thresholds provisional until P0-3/P0-6)
- [x] AI provider adapter behind `FEATURE_AI`, school opt-in, de-identified prompts, human review — Claude provider via `@anthropic-ai/sdk` (ADR 0006). Off by default; the pilot school must still approve the data flow (P0-9) before an installation turns it on.

## Phase 6 — Scale and support
- [x] Time-limited, school-approved support access, every request audited (S-7, ADR 0007) — Administration → Support access
- [ ] Incident response, vulnerability disclosure, release and end-of-support policies (S-8) — drafted in `docs/policies/`; the product owner must fill in the TO CONFIRM items (contacts, response times, support window) and get legal advice on breach notification
- [x] Release channels as signed static files (`npm run release:publish`) and in-app update check → download → verify → stage, no auto-apply — System status → Updates (S-3, S-4, ADR 0008). Hosting: any static HTTPS location; set `UPDATE_FEED_URL` per installation
- [x] Opt-in version/health reporting, no school data (S-6, ADR 0009): installation `HEALTH_REPORT_URL` + school opt-in in School settings; exact report on System status; reference receiver `npm run control-plane` for the product team
- [x] Public website, static HTML/CSS (S-1, ADR 0010): `apps/site`, `npm run site:build`. Before going live: set the product name and email addresses in `apps/site/site.config.json`; prices are "ask for a quote" until set
- [x] Registration and onboarding status workflow (S-2, ADR 0011): control plane → School onboarding; ordered steps with who/when/how, automatic DNS TXT domain check, private status link for the school. The team still decides its contact-verification policy
- [ ] Managed provisioning via authorized hosting APIs (S-5) — needs the chosen provider and H-2

## Data protection (Personal Data Protection Act No. 9 of 2022) — ADR 0012
- [x] Privacy notice (Schedule V template) and Data Protection Officer contact, public page, System status warning
- [x] Per-person data export for access requests (s.13), audited, separation of duties kept
- [x] Obligations map, processor agreement template, breach notification (draft rules: 72 h) in docs/policies
- [x] Consent records per purpose (ADR 0013): school-defined purposes, append-only history, family portal withdrawal, under-16 rule
- [x] Retention periods and reviewed anonymisation (ADR 0014): periods in School settings, review lists, backup + typed confirmation; released results and certificates kept. The school still chooses its periods (P0-6)
