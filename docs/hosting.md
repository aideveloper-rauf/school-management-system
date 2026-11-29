# Choosing hosting for a school

**Researched:** 29 November 2026. Provider details change. Confirm each point with the provider, then run
`host-check` (deployment.md → Compatibility gate) before promising anything to a school.

## 1. Where: in Sri Lanka

Sri Lanka's Personal Data Protection Act, s.26, says a **public authority** must process personal data **only in Sri
Lanka** (unless the Data Protection Authority permits otherwise). A public authority includes a Ministry, Department or
Provincial Council and any institution established by law or by a Provincial Council. That covers **government
schools**. Private schools may use a server abroad only in a country with an adequacy decision, or with safeguards
the Authority specifies. Nearly all student data is a child's data, a special category.

**Default for every school: a server physically in Sri Lanka.** Get the data-centre location from the provider in
writing, and put it in the school's privacy notice. See [policies/data-protection.md](policies/data-protection.md).

## 2. What the system needs

From `deployment.md`. `host-check` measures each item:

- cPanel **Setup Node.js App** (CloudLinux Node.js Selector with Passenger) offering **Node.js 22.12+ or 24**. The
  server administrator has to enable the selector, so ask before buying.
- **MySQL 8.0+ or MariaDB 10.6+**, InnoDB, utf8mb4, privileges to create and alter tables.
- HTTPS certificate, cron every 5 minutes, SSH or terminal access (to run `cli/*.js`), storage outside `public_html`.
- One Node.js process with 256 MB or more of memory; room for uploads and backups.

## 3. Candidates to check

| Provider | Why it is on the list | Check before choosing |
|---|---|---|
| [Host-myweb](https://hostmyweb.lk/) | States a **Colombo Tier-3 data centre**; cPanel plans with Node.js on higher tiers and MySQL | Which plan includes Node.js; Node.js version list; MySQL/MariaDB version; memory per process; that the plan runs in Colombo, not its US option |
| [Kandyan Host](https://kandyanhost.com/node-js-hosting/) | cPanel **Setup Node.js App**, SSL, optional SSH | Server location (not stated) |
| [LankaHost](https://www.whtop.com/review/lankahost.lk) | CloudLinux, cPanel, Node.js support | Server location (not stated) |
| [Provider.lk](https://www.provider.lk/hosting/application-hosting/node-js-hosting/) | cPanel Node.js selector | Its Linux hosting lists **US/EU servers**: confirm a Sri Lankan option |
| Dialog Enterprise Cloud / SLT-Mobitel Enterprise Cloud | Local data centres (Dialog Malabe, Uptime Tier III) | Virtual servers rather than cPanel: use the VPS path for larger schools |

Not suitable where data must stay in Sri Lanka: providers whose servers are abroad (for example US-based "Sri Lankan"
resellers), unless the school is private and a lawyer confirms the transfer route.

## 4. How to qualify a plan

1. Ask the provider in writing: data-centre location, Node.js versions in Setup Node.js App, MySQL/MariaDB version,
   memory per process, cron frequency, SSH, backups and restore.
2. Take the smallest suitable plan for a trial month. Install a release and run `node --env-file=.env cli/host-check.js
   --markdown`.
3. Do the manual checks it lists (cron, 10 MB upload, restart time, clean URLs).
4. Record the provider, plan, date and table in `deployment.md → Measured limits`, and tick H-1/H-2 in the backlog.

## Sources

- Personal Data Protection Act No. 9 of 2022, s.26 and s.56 (certified text): [icta.lk](https://www.icta.lk/icta-assets/uploads/2022/03/09-2022_E.pdf)
- Providers: [hostmyweb.lk](https://hostmyweb.lk/), [kandyanhost.com](https://kandyanhost.com/node-js-hosting/), [provider.lk](https://www.provider.lk/hosting/linux-hosting/), [whtop LankaHost](https://www.whtop.com/review/lankahost.lk)
- Local data centres: [Dialog data centres](https://dialog.lk/global/products/data-centers-colocations), [SLT-Mobitel Enterprise Cloud](https://www.dailymirror.lk/business-news/SLT-Mobitel-unveils-Nutanix-powered-Enterprise-Premium-Cloud/273-351010)
- Node.js on cPanel requires the CloudLinux selector enabled by the host: [Namecheap](https://namecheap.com/support/knowledgebase/article.aspx/10047/2182/how-to-work-with-nodejs-app), [Kualo](https://www.kualo.com/knowledgebase/dev-languages/enabling-nodejs-in-cpanel)
