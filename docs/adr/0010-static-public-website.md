# ADR 0010 — The public website is plain static HTML and CSS

**Status:** accepted · **Date:** 29 November 2026

## Context

Roadmap S-1 asks for a public website (product, pricing, demo request, registration), static unless a framework is
justified by an ADR (instruction.md allows Next.js only for a clearly justified public-website need). Product name,
contact addresses and prices are not decided yet.

## Decision

- **Plain HTML and CSS** in `apps/site/src`: two pages (home, security reporting). No framework, no JavaScript, no web
  fonts, no analytics, no cookies, no third-party requests. Any static host works, including the same kind of cPanel
  account the schools use. `.htaccess` sets a strict Content-Security-Policy (`default-src 'none'`).
- **Demo requests by email** (a `mailto:` link with a short template). There is no form backend to secure, spam-filter or
  keep personal data in. School registration with verification (S-2) is a separate, later workflow.
- **Unconfirmed facts are configuration**, not copy: product name and email addresses live in
  `apps/site/site.config.json`. `npm run site:build` fills them in and refuses to build while any value says
  "TO CONFIRM" (`--draft` builds a preview anyway). Pricing says "ask for a quote" until prices are set.
- **Claims match the product.** Every feature and promise on the page is something the system does today (checked
  against the code when written); Sinhala and Tamil screens are described as in preparation.
- English only for now; Sinhala and Tamil pages follow the app translations (H-4).

## Consequences

- Changing copy is editing HTML. If the site grows (many pages, a school directory, a blog), revisit with a static site
  generator rather than a server framework.
- When a feature claim changes in the product, update `apps/site/src/index.html` in the same change.
