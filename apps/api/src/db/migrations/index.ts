import type { Migration, MigrationProvider } from 'kysely/migration';
import * as m0001 from './0001_foundation.js';
import * as m0002 from './0002_academic_structure.js';
import * as m0003 from './0003_foundation_foreign_keys.js';
import * as m0004 from './0004_user_lifecycle.js';
import * as m0005 from './0005_people.js';
import * as m0006 from './0006_attendance.js';
import * as m0007 from './0007_timetable_announcements.js';
import * as m0008 from './0008_learning.js';
import * as m0009 from './0009_question_bank.js';
import * as m0010 from './0010_exams_results.js';
import * as m0011 from './0011_certificates.js';
import * as m0012 from './0012_notifications.js';
import * as m0013 from './0013_ai_opt_in.js';
import * as m0014 from './0014_release_records.js';
import * as m0015 from './0015_attendance_interventions.js';
import * as m0016 from './0016_two_step_sign_in.js';
import * as m0017 from './0017_support_access.js';
import * as m0018 from './0018_health_reporting_opt_in.js';
import * as m0019 from './0019_privacy_notice.js';
import * as m0020 from './0020_consents.js';
import * as m0021 from './0021_retention.js';
import * as m0022 from './0022_consent_decider.js';

/**
 * Static registry so migrations work identically from tsx and compiled dist/.
 * Add new migrations here in order. Never rename or edit a released migration.
 */
const migrations: Record<string, Migration> = {
  '0001_foundation': m0001,
  '0002_academic_structure': m0002,
  '0003_foundation_foreign_keys': m0003,
  '0004_user_lifecycle': m0004,
  '0005_people': m0005,
  '0006_attendance': m0006,
  '0007_timetable_announcements': m0007,
  '0008_learning': m0008,
  '0009_question_bank': m0009,
  '0010_exams_results': m0010,
  '0011_certificates': m0011,
  '0012_notifications': m0012,
  '0013_ai_opt_in': m0013,
  '0014_release_records': m0014,
  '0015_attendance_interventions': m0015,
  '0016_two_step_sign_in': m0016,
  '0017_support_access': m0017,
  '0018_health_reporting_opt_in': m0018,
  '0019_privacy_notice': m0019,
  '0020_consents': m0020,
  '0021_retention': m0021,
  '0022_consent_decider': m0022,
};

export const migrationProvider: MigrationProvider = {
  getMigrations: async () => migrations,
};
