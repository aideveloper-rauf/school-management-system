/**
 * Cron entry point. Example cPanel cron (every 5 minutes):
 *   cd /home/USER/apps/sms/apps/api && /path/to/node dist/cli/run-jobs.js >> ../../logs/jobs.log 2>&1
 */
import { loadConfig } from '../config/env.js';
import { createDb } from '../db/client.js';
import { drainQueue, releaseStaleJobs } from '../jobs/queue.js';
import { buildJobHandlers } from '../jobs/handlers.js';
import { housekeeping } from '../jobs/housekeeping.js';
import { createMailer } from '../mail/mailer.js';
import { createSms } from '../mail/sms.js';
import { sendHealthReportIfDue } from '../release/health-report.js';
import { checkForUpdatesIfDue } from '../release/updates.js';

const config = loadConfig();
const db = createDb(config);
try {
  await releaseStaleJobs(db);
  const n = await drainQueue(db, buildJobHandlers({ config, mailer: createMailer(config), sms: createSms(config) }));
  await housekeeping(db, config.STORAGE_DIR);
  // Once a day when UPDATE_FEED_URL is set (S-4); records errors on System status instead of failing the cron run.
  await checkForUpdatesIfDue(db, config);
  // Opt-in health report (S-6): only when HEALTH_REPORT_URL is set and the school turned it on.
  await sendHealthReportIfDue(db, config);
  console.log(`${new Date().toISOString()} processed=${n}`);
} finally {
  await db.destroy();
}
