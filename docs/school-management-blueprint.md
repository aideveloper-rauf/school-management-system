# School Management Platform — Product and Architecture Blueprint v2

**Status:** Draft for approval · **Version:** 2.0 · **Date:** 29 November 2026
**Replaces:** Blueprint v1 (23 November 2026, in git history). v1 described a single-school system; v2 describes a
complete, premium platform. Everything built under v1 is kept and becomes part of v2 (§14).
**Audience:** product owner, engineering, school leadership, partners.

> **Decided 29 November 2026** (§17): "SDF" is the **School Development Society (SDS)**. All three school types
> (government, private, international) from the start. **Build the complete feature set, with complete fields and
> advanced forms, before the first commercial release.** Mobile apps are built by the same team (React Native/Expo).
> "Single click" means fully automatic for platform-hosted schools and partner hosting, and a guided installer
> elsewhere.

---

## 1. Vision

One platform that runs a whole school, every day, for everyone in it, built for Sri Lanka and fit for international
schools anywhere.

- **Complete.** Admissions to alumni: academics, exams, attendance, finance, HR, transport, library, health, events,
  the School Development Society and Committee, suppliers. A school should not need a second system.
- **Sri Lanka first, international standard.** Sinhala, Tamil and English throughout. The national curriculum,
  terms, O/L and A/L, the Grade 5 Scholarship, school-based assessment, the Ministry's census returns, SDS/SDC
  governance and the Personal Data Protection Act are built in, not bolted on. Cambridge, Edexcel and IB schools are
  supported as well.
- **Premium to use.** Every role gets its own portal and mobile app that is fast, clear, works on a cheap phone and
  slow connection, and is accessible (WCAG 2.2 AA).
- **The school owns its data.** Each school has its own isolated installation and database, hosted in Sri Lanka by
  default. The platform operator never sees student records in normal operation.
- **One-click start.** A school registers, is verified, chooses a plan, and its system is live on its own subdomain
  in minutes. It can also take the system to its own hosting.

## 2. The platform at a glance

```mermaid
flowchart TB
  subgraph Platform["Platform (operated by us)"]
    WEB[Public website<br/>pricing, demo, registration]
    SA[Super Admin Panel]
    PROV[Provisioning engine<br/>one-click deploy]
    BILL[Plans, billing, licences]
    REL[Release and update service]
    MON[Fleet health and support desk]
    DIR[School directory<br/>for the mobile apps]
    PUSH[Push notification relay<br/>no message content]
  end

  subgraph SchoolA["School installation (one per school)"]
    API[School API]
    DB[(School database)]
    FS[Private files]
    JOBS[Jobs and schedules]
  end

  subgraph Clients["Apps"]
    PWA[Web portals<br/>installable PWA]
    MOB[Native apps<br/>iOS and Android]
  end

  WEB --> SA
  SA --> PROV -->|creates and updates| SchoolA
  SA --> BILL
  REL -->|signed releases| SchoolA
  SchoolA -.opt-in health.-> MON
  PWA --> API
  MOB -->|school code lookup| DIR
  MOB --> API
  API --> DB
  API --> FS
  API --> JOBS
  JOBS --> PUSH
  JOBS --> GW[SMS, WhatsApp, email,<br/>payment gateways]
```

**Two tiers, kept apart:**

1. **The platform** (ours): runs the business. It registers, verifies, provisions, bills, updates and supports
   schools. It holds school contacts and contracts, never student records.
2. **School installations** (the school's): run the school. Each has its own API, database, files and backups, on
   its own subdomain (`school.ourplatform.lk`), its own domain, or its own hosting.

The apps talk to one school's installation at a time. A parent with children at two schools adds both.

## 3. Deployment editions

"Single click" is fully true for the first two editions. For the third it is a guided installer, because a website
cannot safely act inside hosting it does not control.

| Edition | Where it runs | How it starts | For |
|---|---|---|---|
| **Cloud** (default) | Our servers in Sri Lanka, subdomain `school.ourplatform.lk` or the school's own domain | **One click** after verification: database, storage, DNS, TLS, release, first administrator, all automatic (target: under 10 minutes) | Most schools; required for full mobile app features with zero setup |
| **Partner hosting** | A hosting partner's servers (cPanel/WHM or VPS), account owned by the school or reseller | **One click** using the partner's API with the school's authorisation token | Schools that want their own hosting account |
| **Self-hosted** | The school's own server (VPS, data centre, cPanel with Node.js) | Signed package + `host-check` + setup wizard (about an hour with help) | Large schools, government requirements, full control |

All three run **the same release**. Features that need more than shared hosting can give (real-time chat, video,
large analytics, heavy PDF batches) are marked per edition in the module catalogue.

**Data residency:** Cloud and the default partner region are in Sri Lanka. That is required for government schools
under the Personal Data Protection Act, s.26 (see `docs/policies/data-protection.md`).

## 4. Portals and who uses them

Every person signs in once and sees the portals their roles allow. Each portal is a web workspace and, where it
makes sense, a screen set in the native apps.

| # | Portal | Users | Web | App |
|---|---|---|---|---|
| 1 | **Super Admin Panel** | Platform operator staff (sales, onboarding, support, finance, engineering) | ✓ | — |
| 2 | **School System Management** | School owner, school administrator, IT officer | ✓ | partial |
| 3 | **Principal Portal** | Principal, deputy principals, sectional heads | ✓ | ✓ |
| 4 | **Teacher Portal** | Teachers, class teachers, subject heads, coordinators | ✓ | ✓ |
| 5 | **Student Portal** | Students (age-appropriate views by grade) | ✓ | ✓ |
| 6 | **Parent Portal** | Parents and guardians | ✓ | ✓ |
| 7 | **SDS Portal** | School Development Society: office-bearers, members (parents, teachers, past pupils) | ✓ | ✓ |
| 8 | **SDC Portal** | School Development Committee members | ✓ | ✓ |
| 9 | **Vendor Portal** | Approved suppliers: canteen, uniforms, books, transport operators, contractors | ✓ | partial |
| 10 | **Office workspaces** | Registrar/admissions, bursar/accountant, HR, librarian, counsellor, nurse, sports coordinator, hostel warden, transport manager, gate/security, store keeper | ✓ | ✓ |
| 11 | **Alumni / Past Pupils** | Past pupils' association | ✓ | ✓ |

Roles are configurable per school (custom roles built from permissions). The rule from v1 stays: **a role alone
never grants access to all students**. Record scope is enforced on the server: class and subject assignment,
guardian–student link, committee membership, vendor contract.

## 5. Portal features

Each list is the full target. §12 orders the delivery.

### 5.1 Super Admin Panel (platform operator)

- **School registry:** every school, its edition, plan, status, installation URL, version and health; search and
  filters.
- **Registration and verification:** online registration, document upload, verification checklist with who and how
  (already built as onboarding, ADR 0011), and domain verification by DNS.
- **One-click provisioning:** create the installation (database, storage, subdomain DNS, TLS), deploy the signed
  release, run migrations, create the first administrator, and send credentials securely. Progress is shown live and
  every step is logged. The same engine handles custom domains, edition moves and decommissioning (export, then
  erase).
- **Plans and licensing:** plans by school size and modules; trials; feature flags per school; licence keys for
  self-hosted.
- **Billing:** subscriptions, invoices in LKR and foreign currency, payment collection (local gateways and bank
  transfer), receipts, dunning, VAT/SSCL as applicable (confirm with an accountant).
- **Releases and updates:** release channels (stable/beta, already built), staged rollout to Cloud schools,
  maintenance windows, rollback, update status of every school.
- **Fleet health:** opt-in health reports (built, ADR 0009); uptime, backup age, job failures and alerts.
- **Support desk:** tickets, SLAs, knowledge base. Support access only by school approval, time-limited and audited
  (built, ADR 0007).
- **Partners and resellers:** partner accounts, commissions, partner-provisioned schools.
- **Content:** website pages, announcements to all schools, release notes, help centre.
- **Platform security:** staff accounts with two-step sign-in, platform audit log, separation of duties
  (sales ≠ provisioning ≠ finance).

### 5.2 School System Management (school administrator)

- **School profile:** names in three languages, crest, colours, census number, type (national, provincial,
  private, international, piriven, special education), medium(s), zone/division/province.
- **Academic structure:** years, terms (with Ministry calendar presets), grades, classes, streams (A/L Science,
  Mathematics, Commerce, Arts, Technology), subjects and baskets, religion subjects, houses, periods, rooms.
- **Curricula:** the national curriculum (including the 2026 reform's modular, credit-based structure as it rolls
  out), Cambridge, Edexcel, IB, the school's own; mapped learning outcomes.
- **People and roles:** users, custom roles, delegation, bulk import, ID cards, sign-in policies (two-step
  sign-in required for staff).
- **Modules:** turn modules on or off; configure each.
- **Communication setup:** SMS gateways, WhatsApp Business, email, push; templates in three languages; quiet hours.
- **Finance setup:** fee structures, payment gateways, bank accounts, receipt formats.
- **Data and privacy:** privacy notice and Data Protection Officer, consent purposes, retention review, personal
  data export (built, ADR 0012–0014); data-sharing settings.
- **Operations:** backups, restore, audit log, system status, updates, support access (built).
- **Integrations:** calendars, accounting export, biometric/RFID devices, Ministry returns, examination imports.

### 5.3 Principal Portal

- **Command dashboard:** today's attendance (students and staff), absent teachers and substitutions, incidents,
  fee collection, upcoming events, pending approvals, all with drill-down.
- **Approvals inbox:** leave, results publication, expenses, purchase requests, events, certificate issue, admissions
  decisions, transfers; mobile one-tap approve with reason.
- **Academic quality:** results analysis by class, subject, teacher and year; syllabus coverage; school-based
  assessment completion; O/L and A/L trends; comparison with past years.
- **Staff oversight:** attendance, leave balances, lesson plan submission, classroom observation records,
  professional development, duty rosters, appraisals.
- **Student welfare:** attendance risk (built), discipline, counselling referrals (summaries only), health alerts.
- **School development:** School Development Plan (5-year and annual), SDC decisions and budgets, project progress.
- **Communication:** circulars to staff, parents, grades or classes; meeting scheduling; emergency broadcast.
- **Returns:** school census, zonal and provincial reports, statistics in the formats required.

### 5.4 Teacher Portal

- **My day:** timetable, substitutions, duties, today's classes with one-tap attendance.
- **Attendance:** class and period attendance, QR or RFID check-in, offline in the app, corrections with reason
  (built).
- **Planning:** scheme of work and lesson plans mapped to curriculum outcomes; resources; plan submission to the
  sectional head.
- **Teaching (LMS):** course spaces, materials, video links, homework and assignments (built), online quizzes with
  auto-marking for objective questions, rubrics, feedback, plagiarism hints.
- **Assessment:** question bank and papers (built), mark entry (built), school-based assessment records, term test
  analysis, report-card comments with a comment bank.
- **Class teacher tools:** class list (built), student profiles in scope, behaviour and merits, parent contact log,
  report-card sign-off, promotion recommendations.
- **Communication:** messages to parents of their classes (school policy controls: hours, moderation, copies),
  class announcements.
- **Me:** leave requests, payslips (private schools), professional development records, documents.

### 5.5 Student Portal

- Timetable, homework and due dates, submissions with photo upload from the phone, online quizzes, learning
  materials.
- Attendance, released results and report cards, progress charts.
- Library (search, loans, reservations, e-books), clubs and societies, sports, events, house points.
- Certificates and achievements: a digital portfolio. Digital student ID with QR.
- Counselling request (private), notices, calendar.
- Age-appropriate views: a simpler interface for primary grades, where the parent account is primary.

### 5.6 Parent Portal

- **All my children** in one account, across schools if needed.
- **Today:** attendance alerts (arrival and absence), homework, timetable, bus location.
- **Learning:** results and report cards, teacher comments, progress over time, SBA status.
- **Fees:** invoices, online payment (card, LankaQR, bank transfer), receipts, payment history, instalments.
- **Communication:** messages with class teachers (within school rules), meeting booking for parent–teacher days,
  notices with read receipts, emergency alerts.
- **Requests:** absence notes, early pickup, leave, document requests (character certificates, letters).
- **Permissions and consents:** event permission slips, consents (built), authorised pickup persons.
- **Transport:** route, stops, live bus location, notifications.
- **SDS:** membership, contributions, meetings (if a member).

### 5.7 SDS Portal (School Development Society)

- **Membership:** members (parents, teachers, past pupils, well-wishers), categories, annual membership fees and
  receipts.
- **Meetings:** annual general meeting and committee meetings; notices, agendas, attendance, minutes, resolutions.
- **Office-bearers and elections:** terms of office, nominations, recorded results.
- **Projects and fundraising:** projects (building, equipment, events), targets, donations and pledges with
  receipts, progress photos.
- **Accounts:** income and expenditure, bank reconciliation, audited statements, transparent reports to members.
- **Communication:** notices to members, mobile app updates.

### 5.8 SDC Portal (School Development Committee)

- **Committee:** members and roles as constituted under Ministry guidelines; terms; declarations of interest.
- **School Development Plan:** 5-year and annual plans, goals, indicators, progress reviews.
- **Meetings and decisions:** agendas, minutes, decisions with owners and deadlines, follow-up tracking.
- **Finance oversight:** budgets, approvals of expenditure above thresholds, procurement oversight, reports from
  the bursar.
- **Projects:** tracking with milestones, documents and photos.
- **Reports:** to the principal, zonal office and school community.

### 5.9 Vendor Portal

- **Registration:** company profile, business registration, VAT number, documents, bank details (verified by the
  school), categories (canteen, uniforms, books and stationery, transport operator, maintenance, IT, events).
- **Procurement:** requests for quotation and tenders, quotation submission, comparison and award (by the
  school's procurement committee), purchase orders.
- **Delivery and invoicing:** delivery notes, goods received by the store keeper, invoices, payment status.
- **Contracts:** canteen and transport contracts, renewals, compliance documents (health certificates, vehicle
  permits, insurance) with expiry alerts.
- **Canteen** (if contracted): menu, prices, pre-orders from parents (optional), food safety records.
- **Performance:** ratings, complaints and their resolution.
- Vendors see only their own contracts, orders and payments, never student data.

### 5.10 Office workspaces

| Workspace | Main features |
|---|---|
| **Admissions / Registrar** | Online applications (Grade 1 per the annual Ministry admission circular: categories and marks configurable; other grades; A/L entry by O/L results), interview and test scheduling, waiting lists, offers, enrolment, transfers in and out, leaving certificates, document checklist, student records (built) |
| **Bursar / Accounts** | Fee structures, invoicing, collections, receipts, concessions and scholarships, arrears, cash book, bank reconciliation, petty cash, budgets, expenditure, payables, facility fees (government schools), SDS funds kept separate, financial reports, accounting export |
| **HR and payroll** | Staff records (built), contracts, appointments and transfers, attendance (biometric), leave types and balances, payroll for private and international schools (EPF/ETF and APIT tax rules configurable, to be confirmed with an accountant), payslips, appraisals, training |
| **Library** | Catalogue (ISBN lookup), barcode/QR loans, reservations, fines, e-books, reading records, stock-taking |
| **Counselling and welfare** | Confidential case notes (strictly limited access), referrals, follow-ups, special educational needs plans |
| **Health / sick room** | Medical information (allergies, conditions; special-category data with consent), sick-room visits, medicines given, vaccination records, parent alerts |
| **Discipline and behaviour** | Incidents, merits and demerits, actions, parent notification, appeals, trends |
| **Co-curricular and sports** | Clubs, societies, houses, sports and teams, inter-house and zonal meets, results, colours and awards, cadets and scouts |
| **Events** | Calendar, venues, bookings, permission slips, tickets, volunteers, photos |
| **Transport** | Routes, stops, vehicles, drivers (vendor-linked), student assignment, GPS live tracking (via the driver app or a tracker), boarding scans, fees |
| **Hostel** | Rooms, allocation, attendance, leave-outs, visitors, meals |
| **Inventory and assets** | Assets register, labs and equipment, stock, issues, maintenance, disposal |
| **Gate and visitors** | Visitor registration, badges, student late arrival and early leave with guardian verification |
| **Exams office** | National exam candidate lists and index numbers, results import, school exam timetables, invigilation duties, seating plans, answer script tracking |

## 6. Cross-cutting features

- **Communication hub:** one place for notices, messages, SMS, WhatsApp, email and push. Templates in three
  languages, scheduling, read receipts, delivery log (built), cost tracking, quiet hours, emergency broadcast.
- **Documents and certificates:** templates and server-side PDF (now justified for bulk report cards and
  certificates; reverses the K-4 deferral by ADR), digital signatures, verification by QR (built), document vault.
- **Report cards:** Sri Lankan term report formats and international formats, ranks optional, comments, attendance,
  co-curricular, versioned release (built).
- **Search:** global search across what the user may see.
- **Notifications:** in-app, push and SMS fallback, per-user preferences.
- **Calendar:** school, class and personal calendars; export to Google and Apple calendars.
- **Analytics:** dashboards per portal from approved aggregates with small-group suppression (built); scheduled
  reports; exports.
- **AI assistance** (optional, off by default; ADR 0006): question drafting (built), lesson-plan drafts, feedback
  wording, report-comment suggestions, translation help, a curriculum-grounded tutor with sources. Never grades,
  never decides, never receives identifying student data by default.
- **Accessibility and languages:** Sinhala, Tamil and English in every screen and document; right fonts; WCAG 2.2
  AA; works with screen readers; large-text mode.
- **Offline and low bandwidth:** the apps cache timetable, class lists and attendance offline and sync later;
  pages stay small (bundle budget, built).

## 7. Native and mobile apps

- **Two store apps, one codebase:**
  - **School App** for parents and students.
  - **Staff App** for teachers, principals and office roles, with QR scanning, offline attendance and approvals.
  - A **Driver App** (transport) as a light third app or a mode of the Staff App.
- **Technology:** React Native with Expo, sharing TypeScript types, validation and API contracts with the web
  (`packages/shared`). One team can build web and mobile.
- **Joining a school:** enter the school code or scan the school's QR. The platform directory returns that school's
  installation URL. From then on the app talks only to the school's installation.
- **Push notifications** go through the platform relay to Apple and Google. They carry no personal content (for
  example "New message from the school"); the app fetches the content from the school's installation.
- **Security:** device sign-in with biometrics, secure token storage, remote sign-out, no screenshots of sensitive
  screens where the platform allows.
- **Web portals are also installable** (PWA) for users who do not install store apps.
- Store publishing needs our Apple and Google developer accounts. Premium schools can get a white-label branded
  app (higher tier).

## 8. Sri Lanka specifics, built in

| Area | Support |
|---|---|
| Languages | Sinhala, Tamil, English UI and documents; per-class medium of instruction |
| School types | National, provincial, private (assisted/fee-levying), international, piriven, special education |
| Calendar | Ministry term calendar presets, holidays, school-specific days |
| Curriculum | National curriculum including the 2026 reform (modular, credit-based, rolling out from Grades 1 and 6), school-based assessment, Grade 5 Scholarship preparation and records, O/L and A/L with streams, religion subjects |
| National exams | O/L and A/L grades (A 75, B 65, C 50, S 35, W; configurable; the planned GPA system ready when announced), candidate lists, results import |
| Admissions | Grade 1 admission per the annual Ministry circular (configurable criteria and marks) |
| Governance | SDS and SDC portals; School Development Plan |
| Finance | Facility fees and SDS funds kept separate; LKR; local payment gateways and LankaQR (to confirm with the chosen payment provider); EPF/ETF/APIT for private-school payroll (to confirm) |
| Reporting | School census and Ministry/zonal returns (formats to collect from the pilot school) |
| Messaging | Local SMS gateways (Dialog, SLT-Mobitel, Hutch via aggregators), WhatsApp Business |
| Law | Personal Data Protection Act No. 9 of 2022: child = under 16, consent, rights, retention, data in Sri Lanka for public authorities (built, ADR 0012–0014) |

Items marked "to confirm" are designed as configuration so that facts can be set after checking with the Ministry,
an accountant or the provider, without code changes.

## 9. International standard

- **Curricula:** Cambridge (IGCSE, AS/A Level), Pearson Edexcel, IB (PYP, MYP, DP) structures, grade scales and
  report formats as configurable templates.
- **Standards and practices:**
  - Accessibility: WCAG 2.2 AA.
  - Security: OWASP ASVS Level 2 as the target, and operations aligned with ISO/IEC 27001 controls.
  - Privacy: Sri Lanka's PDPA, with a GDPR-ready design for schools abroad.
  - Data exchange: open exports (CSV/JSON) and an API for integrations.
- **Multi-currency and time zones** for schools outside Sri Lanka; data residency selectable per region (Cloud).

## 10. Architecture v2

### 10.1 Repositories and apps

```
apps/
  api/        School API (Fastify, TypeScript) — one per school installation   [exists]
  web/        School web portals (React, Vite, PWA)                            [exists]
  mobile/     School App + Staff App (React Native, Expo)                      [new]
  platform/   Super Admin Panel + platform API (registry, provisioning,
              billing, releases, directory, push relay, support)               [grows from control-plane]
  site/       Public website                                                   [exists]
packages/
  shared/     Types, permissions, validation, API contracts                    [exists]
  ui/         Design system shared by web portals                              [new]
  i18n/       Translations shared by web and mobile                            [new]
```

### 10.2 Principles

- **School installation = modular monolith** (as now): domains for identity, structure, people, attendance,
  timetable, learning, exams, finance, HR, communication, community (SDS/SDC/alumni), procurement (vendors),
  operations (transport, library, hostel, inventory, health), reporting, privacy, platform-link. Each domain owns
  its tables, routes and permissions.
- **Platform = separate service** with its own database. It never holds student data; school data stays in school
  installations.
- **Isolation per school** (ADR 0001 stays): a database and file store per school. Cloud runs many school
  installations on shared servers, each in its own container with its own database and credentials.
- **Cloud runtime:** containers (Docker) orchestrated on servers in Sri Lanka; managed MySQL per school (or a
  database per school on a shared cluster); object storage for files; daily encrypted backups to a second location
  in Sri Lanka.
- **Partner and self-hosted:** the same release as a signed package (built). Features needing workers or websockets
  degrade gracefully (polling instead of live updates).
- **Real time:** server-sent events for live dashboards and chat where the host allows; polling fallback.
- **Background work:** the database queue (built) for shared hosting; a proper worker on Cloud.
- **Search, PDFs and reports:** a PDF service and indexed search on Cloud and self-hosted VPS; lighter versions on
  shared hosting.
- **Integrations:** payments, SMS, WhatsApp, email, push, biometric devices, calendar, accounting. Each is an
  adapter, and a failure never blocks core school work.

### 10.3 One-click provisioning flow (Cloud)

```mermaid
sequenceDiagram
  participant S as School
  participant P as Platform
  participant K as Cloud runtime
  S->>P: Register (school, contact, domain, plan)
  P->>S: Verify contact (team) and domain (DNS TXT)
  S->>P: Accept terms and data processing agreement, pay or start trial
  P->>K: Create database, storage, container, DNS record, TLS
  K->>K: Deploy signed release, run migrations
  P->>K: Create school profile and first administrator
  P->>S: Secure link to set the administrator password (two-step sign-in required)
  P->>P: Mark ready, start health reports and backups
```

Every step is idempotent and logged. A failure stops with a clear status, and the operator can retry. Moving a
school from Cloud to self-hosted is a supported export and import.

## 11. Security, privacy and quality (unchanged principles, raised bar)

The v1 principles stay. These are now built:

- server-side scope on every record
- audit trail
- encrypted backups
- signed updates
- support access only by approval
- PDPA features
- strict privacy defaults

v2 adds:

- **Two-step sign-in required** for staff and platform staff; device management for apps.
- **Sensitive modules** (counselling, health, discipline, finance) get field-level permissions, access logging on
  reads, and separate retention.
- **Payments:** card data never touches our servers (the gateway hosts the payment page); signed callbacks;
  idempotent receipts; daily reconciliation.
- **Vendors and SDS/SDC members** are external users with the narrowest scopes, time-bound by contract or term of
  office.
- **Testing:** unit, integration (MySQL), end-to-end browser tests per portal, mobile tests on low-end Android,
  load tests for Cloud, accessibility audits, yearly external penetration test.
- **Service levels (Cloud):** 99.5% monthly availability target, backups every 24 hours (RPO 24 h, moving to 1 h
  for premium), restore within 8 hours (RTO), status page.

## 12. Delivery plan

Each phase ends in something schools can use. Sizes assume a team of **4–6 developers, one designer and one QA**.
They are estimates to plan with, not promises.

| Phase | Deliverable | Main content | Estimate |
|---|---|---|---|
| **0. Decisions** | Signed-off scope | Answers in §17, pilot school(s) agreed, design system direction | 2 weeks |
| **1. Platform foundation** | Super Admin Panel + one-click Cloud | Platform service, school registry, registration and verification (built core), Cloud runtime in Sri Lanka, provisioning engine, plans and licences, release rollout, fleet health (built core) | 8–10 weeks |
| **2. Experience upgrade** | Premium web portals | Design system, portal shells for all roles, dashboards, global search, notifications, PWA, Sinhala and Tamil translations | 6–8 weeks (overlaps 1) |
| **3. Core school ERP** | Run a school day to day | Admissions (incl. Grade 1), fees and payments, HR and leave, auto timetable and substitutions, report cards and PDF, exams office, communication hub with SMS/WhatsApp | 12–14 weeks |
| **4. Mobile apps** | School App + Staff App in stores | Expo apps, school directory, push relay, offline attendance, approvals, payments, QR | 8–10 weeks (overlaps 3) |
| **5. Learning** | Full LMS | Lesson planning, course spaces, online quizzes, rubrics, SBA, curriculum mapping, international curricula templates | 8 weeks |
| **6. Community** | SDS, SDC, Vendor, Alumni portals | Memberships, meetings and minutes, development plan, projects, procurement and contracts, vendor invoices | 8 weeks |
| **7. Operations** | Campus operations | Transport with live tracking, library, hostel, inventory and assets, health room, gate and visitors, canteen | 10 weeks |
| **8. Intelligence** | Analytics and AI | Cross-module analytics, predictive attendance and performance flags (human-reviewed), AI assistants (opt-in) | 6 weeks |
| **9. Scale** | Partner hosting, white-label | Partner provisioning, reseller tools, branded apps, international regions | 6 weeks |

The whole programme runs about **12–15 months** to complete with parallel tracks.

**Decision (29 November 2026):** there is no early cut-down release. All phases are built to the complete feature
set, with complete fields and advanced forms, before the first commercial release. Pilot schools of all three types
use each phase as it lands, to shape it. Phase 0 adds a **complete field catalogue** (`docs/data-dictionary.md`):
every field for every record, per school type, with validation, privacy class and the form it appears on. Every form
is built from it.

## 13. Pricing shape (to decide)

| Tier | For | Includes |
|---|---|---|
| **Essential** | Small schools | Core: people, attendance, timetable, exams and report cards, parent portal, communication (SMS at cost) |
| **Professional** | Most schools | Essential + fees and payments, admissions, LMS, mobile apps, SDS/SDC, library, transport |
| **Premium / International** | Large and international schools | Everything, HR and payroll, vendor portal, hostel, analytics, AI, priority support, white-label app, custom domain |
| **Self-hosted licence** | Schools hosting themselves | Annual licence per tier + support |

Priced per student per year, with a minimum per school. SMS and WhatsApp are passed on at cost.

## 14. What already exists (v1, kept)

These are built, tested and kept:

- **Foundation:** identity, roles, two-step sign-in, academic structure, students, staff and guardians with verified
  links, attendance with corrections, timetable with clash checks, announcements.
- **Learning and exams:** assignments and submissions, question bank and papers, exams with moderation and versioned
  results.
- **Family and certificates:** family portal, certificates with verification, notifications, analytics,
  attendance-risk follow-up, AI question drafting (off by default).
- **Operations:** backups, export, signed releases and upgrades, maintenance mode, host check, update channels,
  health reporting and receiver, support access.
- **Data protection:** privacy notice and DPO, consent records, per-person export, retention review.
- **Business:** onboarding workflow and public website.
- **Quality:** 76 unit tests and 191 MySQL integration tests.

What changes: the public website and control-plane pieces grow into the **Platform**; the web app gets a **design
system and portal shells**; and **mobile apps and the new modules** are added. Nothing built is thrown away.

## 15. Non-goals

- AI never grades, ranks, admits, disciplines or decides promotion.
- No shared database across schools.
- No tracking of students beyond school purposes. No selling or sharing data.
- No promise of "one click" into hosting we cannot control: that is a guided install.

## 16. Risks

| Risk | Mitigation |
|---|---|
| Scope is very large | Phased delivery; each phase sellable; pilot schools shape priorities |
| Hosting cost of Cloud per school | Container density, a database per school on shared clusters, pricing per student |
| Payment, SMS and WhatsApp provider dependencies | Adapters, more than one provider, fallbacks |
| App store review and push reliability | Expo tooling, PWA fallback, SMS fallback for urgent alerts |
| Translation quality in three languages | Professional translators and native-speaker review per release |
| Legal and policy facts (admissions, payroll, PDPA rules) | Configuration, not code; review with lawyers, accountants and the Ministry |
| Data residency in Sri Lanka | Local data centres (see docs/hosting.md); contract terms with the provider |

## 17. Decisions

**Made (29 November 2026):**

- SDF = **School Development Society (SDS)**.
- First customers: **government, private and international schools**.
- Scope before first commercial release: **all features, complete fields, advanced forms** (no cut-down MVP).
- Mobile apps: **same team**, React Native with Expo.

**Still needed before Phase 1 (platform):**

1. **Cloud hosting provider** in Sri Lanka for the platform and school installations (see docs/hosting.md).
2. **Product and company name**, domain (for `school.<domain>.lk` subdomains), and brand.
3. **Payment gateway(s)** for fees and subscriptions.
4. **SMS aggregator** and whether WhatsApp Business is in scope at launch.
5. **Pilot schools:** which schools, of which types (government, private, international), for which phases.
6. **Team:** size and hiring plan (mobile is in-house).
7. **Pricing tiers** (the first sellable scope is now decided: everything).
8. **Apple and Google developer accounts** under the company's name.
9. **Order of the community portals:** SDS/SDC first, or vendor/procurement first.

The roadmap (`docs/roadmap.md`) and backlog are rewritten by these phases. Key choices will be
recorded as ADRs (platform service, Cloud runtime, mobile stack, server PDF, payments).
