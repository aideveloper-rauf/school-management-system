# End of support and offboarding

**Status:** draft · **Owner:** product team

## Support window

- The **latest MINOR release** gets all fixes.
- The **previous MINOR release** gets security fixes for **(TO CONFIRM: 6 months)** after the next one ships.
- Older releases get no fixes. A school on an unsupported release is asked to upgrade before support can help.
- A release stops being supported when the Node.js or database version it needs reaches its own end of life. Schools
  are told at least **(TO CONFIRM: 3 months)** ahead.

*System status* shows the installed version, so a school can check which release it runs.

## When a school leaves

The school owns its data. To leave:

1. The administrator takes a full export (`node cli/export.js --out <folder>`). It contains every school record as
   files, plus uploaded files, but not passwords, sessions or sign-in tokens. The export is audited. Hand it over
   securely, then delete it from the server.
2. The administrator also takes a final encrypted backup and keeps it as long as the school's retention policy requires
   (P0-6).
3. Revoke any active support access, then remove support accounts.
4. The school deletes the installation, database and storage folders from its hosting account. If the product team
   hosts it (managed provisioning, S-5), the product team deletes them within **(TO CONFIRM: 30 days)** and confirms it
   in writing.

## When the product ends

If the product is discontinued, schools are told at least **(TO CONFIRM: 12 months)** ahead. The last release stays
installable. Each school keeps its installation, data and export tools, and the code remains available under its
licence.
