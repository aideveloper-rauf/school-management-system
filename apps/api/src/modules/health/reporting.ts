import type { FastifyPluginAsync } from 'fastify';
import type { AppConfig } from '../../config/env.js';
import type { Db } from '../../db/client.js';
import { recordAudit } from '../../lib/audit.js';
import { AppError } from '../../lib/errors.js';
import { requirePermission } from '../../plugins/auth.js';
import { buildHealthReport, healthReportingState, sendHealthReport } from '../../release/health-report.js';

/**
 * Health reporting (roadmap S-6, ADR 0009). Anyone who can read System status sees whether reporting is on and the
 * exact report that is (or would be) sent. The school turns it on in School settings (school.settings.manage);
 * "send now" is for checking the setup.
 */
export const reportingRoutes: FastifyPluginAsync<{ db: Db; config: AppConfig }> = async (app, { db, config }) => {
  app.get('/ops/health-report', { preHandler: requirePermission('ops.status.read') }, async () => ({
    ...(await healthReportingState(db, config)),
    report: await buildHealthReport(db, config),
  }));

  app.post('/ops/health-report/send', { preHandler: requirePermission('school.settings.manage') }, async (req) => {
    const state = await healthReportingState(db, config);
    if (!state.available || !state.schoolEnabled) throw new AppError('CONFLICT', 'errors.healthReportingOff');
    const sent = await sendHealthReport(db, config).catch(() => false);
    await recordAudit(db, req, { action: 'school.health_report_sent', metadata: { ok: sent } });
    return healthReportingState(db, config);
  });
};
