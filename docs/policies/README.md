# Operating policies (roadmap S-8)

Draft policies for the product team and each school that installs the system. Items marked **TO CONFIRM** need a
decision from the product owner (and, where noted, legal advice) before the first school goes live.

| Policy | Covers |
|---|---|
| [Incident response](incident-response.md) | What happens when something goes wrong: outages, data loss, suspected breaches |
| [Vulnerability disclosure](vulnerability-disclosure.md) | How to report a security problem and what the product team does with it |
| [Release](release.md) | How releases are versioned, signed, tested and shipped, and what changes they may contain |
| [End of support](end-of-support.md) | How long a release is supported and what happens when a school leaves |

Responsibilities are split the same way as the product: **each school owns its installation and its data** (ADR 0001).
The product team owns the code, releases and signing key. A support grant (ADR 0007) is the only way the product team
reaches a school's installation.
