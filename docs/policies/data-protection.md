# Data protection: Personal Data Protection Act, No. 9 of 2022

**Status:** researched 29 November 2026 · **Not legal advice.** Have a Sri Lankan lawyer review the school's notice,
retention periods and processor agreement before go-live.

## When it applies

- The core of the Act (sections 2 and 3, Part I *processing*, Part III *controllers and processors*) comes into force on
  **1 January 2027** by Extraordinary Gazette No. 2498/16 of 22 July 2026. Several independent summaries report this.
  We did not read the gazette itself; confirm on [documents.gov.lk](https://www.documents.gov.lk).
- Part II (*rights of data subjects*) and the penalty provisions start on a later date set by another gazette order.
  Build for them now: they are the next step.
- The Data Protection Authority already exists (Part V has been in force since 2023): [dpa.gov.lk](https://www.dpa.gov.lk).

## Who is who

| Role in the Act | Who | Why |
|---|---|---|
| **Controller** | The school | It decides why and how student, parent and staff data is used. |
| **Processor** | The product team, when it hosts an installation or uses support access | It handles the data only for the school. |
| Data subjects | Students, parents and guardians, staff | |

Each school has its own installation (ADR 0001), so there is no shared database that would make the product team a
controller of school data.

## What the Act requires, and what the system provides

Section numbers are from the certified text of the Act.

| Requirement | Section | In the system | What the school must still do |
|---|---|---|---|
| A **child** is under 16. A child's data is a **special category**. Consent for a child means the parent's or legal guardian's consent. | s.56 definitions; Schedule II(a) | Student records are guarded by class/subject scope and guardian links; parents see only their own children. | Decide the legal basis for each purpose: legal duty, public task (Schedule I(c), (e)) or a parent's consent. Where you rely on consent, record it in the system (consent records). |
| Lawful, fair and transparent processing; **tell people** what you collect, why, the legal basis, recipients, transfers, retention, their rights, the right to complain, and any automated decisions | s.5, s.11, Schedule V | **Privacy notice** page with a template that covers every Schedule V item, published at `/#/privacy` and linked from sign-in. System status warns if it is missing. | Complete every `[School to complete]` part and publish it. Give it to families at admission. |
| Collect only what is needed; keep it accurate | s.6–8 | Minimal record fields; corrections are audited (attendance corrections need a reason). | Do not add fields "just in case". |
| **Keep data only as long as needed** | s.9 | **Retention review** (ADR 0014): periods set in School settings; records past them are listed for a person to anonymise (backup and typed confirmation required). Released results and certificates are kept as permanent records. Backups rotate (`BACKUP_KEEP`). | Choose the periods, enter them, run the review each term, and state them in the notice. |
| **Security**: integrity and confidentiality, e.g. encryption, access control | s.10 | Role permissions with record scope, two-step sign-in, encrypted backups, audit log, private file storage, signed updates. | Turn on two-step sign-in for administrators. Use HTTPS. Keep the backup passphrase safe. |
| **Data Protection Management Programme**: records, policies, complaints handling, breach detection | s.12 | Audit log of changes and exports; System status. | Keep a short record of what data you hold and why (the notice is a good start). |
| **Right of access** (and to be told what is processed) | s.13 | **Download personal data** on each student, guardian and staff record: everything that refers to the person, found from the database's own links. The download is audited. | Answer written requests in writing. |
| **Withdraw consent / object** | s.14 | **Consent records** (ADR 0013): the school's own purposes, every decision kept with who/how/when; parents (or students 16+) give or withdraw in the family portal; per-purpose lists for staff. | Decide which purposes rely on consent and add them in School settings. Check the list before using data for them. |
| **Rectification / completion** | s.15 | Records are editable by the responsible role, and every change is audited. | |
| **Erasure** (when processing breaks the Act, consent is withdrawn, or a law/court requires it) | s.16 | Records can be removed where no law requires keeping them. Published results are kept as versions by design. | Decide case by case; many school records must be kept under education rules. |
| **Reply within 21 working days**, in writing, saying whether the request is granted | s.17 | | Track requests and dates. |
| **Data Protection Officer**: required for ministries, government departments and public corporations, and for large-scale processing of special categories; **publish the DPO's contact** and tell the Authority | s.20 | DPO name, email and phone in School settings, shown on the public privacy page. System status warns if missing. | Appoint one (government schools: required; private schools: very likely, since nearly all student data is a child's). Register the contact with the Authority. |
| **Processor duties**: act only on the controller's written instructions; staff bound to confidentiality; allow audits; return or erase data at the end; same rules for sub-processors | s.22 | Support access only by school approval, time-limited, with every request audited (ADR 0007). Offboarding export (`cli/export.js`). | Sign a processor agreement with the product team: [data-processing-agreement.md](data-processing-agreement.md). |
| **Breach notification** to the Authority in the form and time the rules set | s.23 | Audit log and logs for investigation; maintenance mode to contain. | Follow [incident-response.md](incident-response.md). The draft rules say **72 hours**. |
| **Cross-border data flow.** A **public authority** (a Ministry, Department, Provincial Council, local authority, statutory body, or an institution established by law or by a Provincial Council, which includes **government schools**) must process personal data **only in Sri Lanka**, unless the Authority permits categories for a country with an adequacy decision. Others may process abroad only in an adequacy country, or with binding safeguards the Authority specifies. | s.26, s.56 | Nothing is sent abroad by the system itself. Health reports carry no school data (ADR 0009). AI drafting is off by default and never sends student data (ADR 0006). | **Host the installation on a server in Sri Lanka** (required for government schools; the safe default for all). Check the email and SMS providers too, and say where data is kept in the notice. See [docs/hosting.md](../hosting.md). |

## Breach notification rules (draft)

The Authority's draft Data Breach Notification Rules (version 1.0) say a controller notifies the Authority, as far as
feasible, **within 72 hours** of becoming aware of a breach, gives reasons if later, and notifies affected people when
the risk to them is high, in the same time. They are a draft. Check [dpa.gov.lk](https://www.dpa.gov.lk) for the final
rules.

## Sources

- Personal Data Protection Act, No. 9 of 2022, certified text: [icta.lk copy](https://www.icta.lk/icta-assets/uploads/2022/03/09-2022_E.pdf)
- Draft Data Breach Notification Rules v1.0: [dpa.gov.lk](https://dpa.gov.lk/guid/DPA%20-%20%20PC%20Draft_Data%20Breach%20Notification%20Rules%20-%20V%201.0.pdf)
- Commencement on 1 January 2027 (Gazette 2498/16), secondary summaries: [bizadvisor.lk](https://bizadvisor.lk/blog/personal-data-protection-act-sri-lanka-2027), [concentric.ai](https://concentric.ai/sri-lankas-pdpa-takes-effect-january-1-2027-what-global-enterprises-need-to-know/), [Wikipedia](https://en.wikipedia.org/wiki/Personal_Data_Protection_Act_(Sri_Lanka))
- Age threshold lowered from 18 to 16 during the bill's passage: [DataGuidance](https://www.dataguidance.com/news/sri-lanka-parliament-publishes-personal-data)
