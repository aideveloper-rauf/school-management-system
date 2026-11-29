import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { API_PREFIX, type Permission } from '@sms/shared';
import { useAuth } from '../lib/auth';

const NEED: Record<'students' | 'guardians' | 'staff', Permission[]> = {
  students: ['students.manage', 'students.read.all'],
  guardians: ['guardians.link.manage'],
  staff: ['staff.manage'],
};

/**
 * Download everything the system holds about one person, for a written access request under the Personal Data
 * Protection Act (s.13; reply within 21 working days). Shown only to roles the API allows; the download is audited.
 */
export function PersonalDataLink({ subject, id }: { subject: 'students' | 'guardians' | 'staff'; id: number }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  if (!NEED[subject].some((p) => can(p))) return null;
  return (
    <a
      href={`${API_PREFIX}/${subject}/${id}/personal-data`}
      download
      title={t('privacy.exportHelp')}
      className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-fg-muted hover:bg-subtle hover:text-fg"
    >
      <Download aria-hidden className="size-4" />
      {t('privacy.export')}
    </a>
  );
}
