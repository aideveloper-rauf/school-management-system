# Delivery roadmap v2

**Date:** 29 November 2026 · **Blueprint:** [school-management-blueprint.md](school-management-blueprint.md) v2
**Replaces:** roadmap v1 (git history). Everything v1 delivered is listed in blueprint §14 and kept.

**Decided:**

- Build the complete feature set, with complete fields and advanced forms, before the first commercial release.
- All three school types from the start: government, private and international.
- The same team builds web and mobile.

Pilot schools use each phase as it lands.

**Order rule:** work first on what no open decision blocks. Anything that depends on a provider (Cloud host, payment
gateway, SMS/WhatsApp, app stores) is built behind an adapter with a sandbox/fake, so the provider choice plugs in
later without rework.

Sizes: **S** ≤ 1 day · **M** 2–4 days · **L** 1–2 weeks · **XL** 3–4 weeks (one developer). Estimates, not promises.

Every task meets the Definition of Done in `instruction.md`:

- Authorization and record scope enforced.
- Validation with zod.
- Audit where sensitive.
- Migrations follow expand-and-contract.
- All three languages via i18n keys.
- Tests at unit and integration level, plus end-to-end for each portal flow.
- Accessible (WCAG 2.2 AA) and responsive.

---

## Phase 0 — Foundations for "everything" (start now)

| ID | Task | Size | Blocked by |
|---|---|---|---|
| D-1 | **Field catalogue** `docs/data-dictionary.md`: every field of every record, per school type, with type, validation, privacy class (normal / personal / special category / child), who sees and edits it, and which form shows it. Starts with students, guardians, staff, school, admissions | L | — |
| D-2 | **Form engine**: forms generated from shared schemas (sections, conditional fields per school type, repeating groups, file fields, drafts and autosave, validation messages in three languages, field-level permissions) | L | D-1 |
| D-3 | **Design system** `packages/ui`: tokens, components, data grid (sort, filter, column chooser, export, bulk actions), date and calendar widgets, Sinhala/Tamil typography, dark mode, density settings | XL | — |
| D-4 | **Portal shells**: role-based home dashboards, navigation per portal, global search, notifications centre, command palette, PWA install | L | D-3 |
| D-5 | **Custom roles**: roles built from permissions per school (keeps server-side record scope) | M | — |
| D-6 | End-to-end test harness (headless browser) per portal, and accessibility checks in CI | M | — |
| D-7 | Translation pipeline: keys, translator workflow, native-speaker review, missing-key reports for si/ta | M | — |

## Phase 1 — Platform and one-click Cloud

| ID | Task | Size | Blocked by |
|---|---|---|---|
| P-1 | `apps/platform`: platform API and Super Admin Panel (grows from the control plane): school registry, staff accounts with two-step sign-in, platform audit | L | — |
| P-2 | Registration and verification (extend onboarding, ADR 0011), terms and data processing agreement acceptance | M | P-1 |
| P-3 | Provisioning engine with a pluggable runtime: **local Docker runtime first** (works on any VPS), then the chosen Sri Lankan Cloud provider | XL | P-1; provider choice for production |
| P-4 | Subdomain DNS and TLS automation; custom domains | M | domain decision |
| P-5 | Plans, feature flags and licences per school; licence check in installations (fails open for core school work) | L | pricing decision for values |
| P-6 | Subscription billing with a payment adapter (sandbox first) | L | gateway decision for production |
| P-7 | Release rollout to Cloud schools (stages, windows, rollback), building on channels (ADR 0008) | M | P-3 |
| P-8 | Fleet dashboard, alerts, support desk with tickets and SLAs | L | P-1 |
| P-9 | School directory for mobile apps (school code → installation URL) | S | P-1 |
| P-10 | Partner hosting provisioning (cPanel/WHM API) | L | partner choice |

## Phase 2 — Experience upgrade (premium portals)

| ID | Task | Size | Blocked by |
|---|---|---|---|
| X-1 | Rebuild existing screens on the design system and form engine (students, staff, guardians, academic, attendance, timetable, exams, learning, certificates, settings) with complete fields from D-1 | XL | D-1…D-4 |
| X-2 | Principal command dashboard and approvals inbox | L | D-4 |
| X-3 | Teacher "my day", class teacher tools | L | D-4 |
| X-4 | Student and parent portals redesigned (multi-child, multi-school) | L | D-4 |
| X-5 | Communication hub: notices, messages with school policy controls, templates in three languages, scheduling, read receipts, emergency broadcast | L | — |
| X-6 | Sinhala and Tamil translations of all screens (translator) | L | D-7, translator |

## Phase 3 — Core school operations

| ID | Task | Size | Blocked by |
|---|---|---|---|
| C-1 | Admissions: applications, Grade 1 (configurable criteria and marks per circular), other grades, A/L entry, tests and interviews, waiting lists, offers, enrolment | XL | D-1, D-2 |
| C-2 | Fees and finance: structures, invoices, concessions, scholarships, receipts, arrears, cash book, bank reconciliation, budgets, expenditure, facility fees and SDS funds separated, reports, accounting export | XL | D-1 |
| C-3 | Online payments for parents via the payment adapter (sandbox first), LankaQR/cards/bank transfer | L | gateway for production |
| C-4 | HR: contracts, appointments, transfers, staff attendance (biometric adapter), leave types and balances, appraisals, training | XL | D-1 |
| C-5 | Payroll for private and international schools: EPF/ETF/APIT as configurable rules, payslips, bank file | L | rules confirmed by an accountant |
| C-6 | Timetable generator with constraints, substitutions and duty rosters | XL | — |
| C-7 | Report cards: Sri Lankan and international templates, server-side PDF (ADR to reverse K-4), bulk printing | L | — |
| C-8 | Exams office: national exam candidates and index numbers, results import, exam timetables, invigilation, seating plans | L | — |
| C-9 | SMS and WhatsApp adapters (aggregator sandbox first), cost tracking | M | provider for production |
| C-10 | Ministry returns and school census exports | M | formats from pilot school |

## Phase 4 — Mobile apps (same team)

| ID | Task | Size | Blocked by |
|---|---|---|---|
| M-1 | `apps/mobile` Expo monorepo setup, shared types/validation/i18n, design tokens | M | D-3 |
| M-2 | School App (parents, students): join school by code/QR, home, attendance, homework, results, fees and payment, messages, consents, transport | XL | M-1, P-9 |
| M-3 | Staff App: my day, offline attendance with sync, QR scanning, approvals, messages, leave | XL | M-1 |
| M-4 | Push relay in the platform (no personal content in pushes) | M | P-1 |
| M-5 | Biometric sign-in, secure storage, remote sign-out | M | M-1 |
| M-6 | Store publishing pipeline (EAS), white-label build option | M | developer accounts |

## Phase 5 — Learning

| ID | Task | Size |
|---|---|---|
| L-1 | Curriculum framework: national (incl. 2026 modular/credit structure), Cambridge, Edexcel, IB templates; learning outcomes | L |
| L-2 | Schemes of work and lesson plans with approval | L |
| L-3 | Course spaces, materials, video links | L |
| L-4 | Online quizzes with auto-marking, question bank integration (built), rubrics | XL |
| L-5 | School-based assessment records and reports | L |
| L-6 | Student digital portfolio | M |

## Phase 6 — Community portals

| ID | Task | Size |
|---|---|---|
| G-1 | SDS portal: membership and fees, meetings and minutes, office-bearers and elections, projects and donations, accounts and reports | XL |
| G-2 | SDC portal: committee, School Development Plan (5-year and annual), meetings and decisions with follow-up, budget and procurement oversight | XL |
| G-3 | Vendor portal: registration and documents, RFQs and tenders, quotations and award, purchase orders, delivery, invoices and payments, contracts and expiry alerts, canteen | XL |
| G-4 | Alumni portal: past pupils, events, donations, mentoring | L |

## Phase 7 — Campus operations

| ID | Task | Size |
|---|---|---|
| O-1 | Transport: routes, stops, vehicles, drivers, assignment, live GPS (driver app / tracker), boarding scans, fees | XL |
| O-2 | Library: catalogue, barcode loans, reservations, fines, e-books, stock-take | L |
| O-3 | Hostel: rooms, allocation, attendance, leave-outs, visitors, meals | L |
| O-4 | Inventory and assets, labs, maintenance | L |
| O-5 | Health room: medical information (special category, consent), visits, medicines, vaccinations, alerts | L |
| O-6 | Counselling and SEN plans (strictly limited access) | L |
| O-7 | Discipline and behaviour, merits, houses, co-curricular and sports meets | L |
| O-8 | Events: calendar, venues, permission slips, tickets, volunteers | M |
| O-9 | Gate and visitors, late arrival and early leave with guardian verification | M |

## Phase 8 — Intelligence

| ID | Task | Size |
|---|---|---|
| I-1 | Cross-module analytics and scheduled reports | L |
| I-2 | Human-reviewed risk flags (attendance, performance, wellbeing) | L |
| I-3 | AI assistants (opt-in, de-identified): lesson plans, comments, translation help, curriculum tutor with sources | L |

## Phase 9 — Scale

| ID | Task | Size |
|---|---|---|
| S-1 | Partner and reseller tools | L |
| S-2 | White-label apps and custom domains at scale | M |
| S-3 | International regions and currencies | M |
| S-4 | Load and failover tests; external penetration test; ISO 27001-aligned operations | L |

---

## Start of development

1. **D-1 field catalogue** (students, guardians, staff, school, admissions first).
2. **D-3 design system** in parallel.
3. Then **D-2 form engine** and **D-4 portal shells**.
4. **P-1/P-3 platform** with the local Docker runtime, while the Cloud provider is chosen.
