# ADR 0009 — Health reporting is double opt-in, fixed-shape and carries no school data

**Status:** accepted · **Date:** 29 November 2026

## Context

Roadmap S-6 asks for opt-in version/health reporting to a control plane, with no school data. The blueprint (§11)
allows central telemetry only "disabled by default or limited to operational metrics with school opt-in". The product
team needs to notice installations that stopped backing up, have a broken cron job or run an old or insecure release.

## Decision

- **Double opt-in**, like AI (ADR 0006): the installation sets `HEALTH_REPORT_URL` (+ `HEALTH_REPORT_TOKEN` from the
  product team), **and** the school turns it on in School settings (`schools.health_reporting_enabled`, migration
  0018, `school.settings.manage`). Either one off = nothing is sent.
- **Fixed, strict report** (`healthReportSchema`, zod `.strict()` on both ends): release, schema version, Node.js
  version, environment, update channel and newest available release, security update pending, hours since the last
  backup, job counts (pending/failed/overdue), failed deliveries in 24 h, maintenance on/off. No school name, people,
  records, free text, configuration values or error messages. The receiver rejects any report with extra fields.
- **Identity is a random installation id** (`app_meta.installation_id`), not derived from the school. The school sees
  it on System status and decides whether to tell the product team which school it is. The team keeps that mapping in
  the receiver's `labels.json`.
- **Transparency:** System status shows the exact report (the same function builds the preview and what is sent).
- **Sent once a day from cron**, at most once an hour after a failure. Outcome (time or error) shown on System status.
- **Reference receiver** (`apps/api/src/control-plane/`, `npm run control-plane`) for the product team: token-checked
  ingest, latest report per installation as JSON files, a basic-auth dashboard that lists what needs attention. It
  stores no IP addresses. It is not part of a school installation and is not bundled into releases.

## Consequences

- The product team runs and secures the receiver (HTTPS reverse proxy, strong token and password, server backups).
- A single shared ingest token means any installation could post as another id. Reports are operational only, so
  spoofing has low impact; per-installation tokens can be added later without changing the report shape.
- Adding a field to the report is a schema change on both ends and must keep the "no school data" rule; review it like
  a privacy change.
