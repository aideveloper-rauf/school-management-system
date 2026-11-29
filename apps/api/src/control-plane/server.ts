/**
 * Product team's health-report receiver (roadmap S-6, ADR 0009). Runs on the product team's own server, never on a
 * school's installation:
 *
 *   CONTROL_DATA_DIR=/srv/sms-control CONTROL_INGEST_TOKEN=… CONTROL_ADMIN_USER=… CONTROL_ADMIN_PASSWORD=… \
 *     npm run control-plane            (listens on CONTROL_HOST:CONTROL_PORT, default 127.0.0.1:4100)
 *
 * Put it behind HTTPS (a reverse proxy). Give schools the HTTPS URL of /v1/health-reports as HEALTH_REPORT_URL and the
 * ingest token as HEALTH_REPORT_TOKEN.
 */
import { buildControlPlane } from './app.js';

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is required.`);
    process.exit(1);
  }
  return v;
};

const app = await buildControlPlane({
  dataDir: need('CONTROL_DATA_DIR'),
  ingestToken: need('CONTROL_INGEST_TOKEN'),
  adminUser: need('CONTROL_ADMIN_USER'),
  adminPassword: need('CONTROL_ADMIN_PASSWORD'),
  logger: true,
});
await app.listen({ host: process.env.CONTROL_HOST ?? '127.0.0.1', port: Number(process.env.CONTROL_PORT ?? 4100) });
