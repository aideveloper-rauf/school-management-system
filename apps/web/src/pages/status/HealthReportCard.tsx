import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Radio } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useResource, useSubmit } from '../../lib/data';
import { formatDateTime } from '../../lib/format';
import { Alert, Badge, Button, Card, DescriptionList, Loading, useToast } from '../../components/ui';

export interface HealthReportView {
  available: boolean;
  schoolEnabled: boolean;
  installationId: string;
  lastSentAt: string | null;
  error: string | null;
  report: Record<string, unknown>;
}

/**
 * Health reporting (roadmap S-6, ADR 0009): whether this installation reports to the product team, and the exact report
 * it sends, so the school can see that it carries no school data.
 */
export function HealthReportCard() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const res = useResource<HealthReportView>('/ops/health-report');
  const send = useSubmit();
  const [show, setShow] = useState(false);
  const s = res.data;
  if (res.error) return null;

  const on = s?.available && s.schoolEnabled;
  const sendNow = async () => {
    const r = await send.run(() => api<HealthReportView>('/ops/health-report/send', { method: 'POST' }));
    if (r) {
      if (r.error) toast.error(t('healthReport.failed'));
      else toast.success(t('healthReport.sent'));
      res.reload();
    }
  };

  return (
    <Card
      title={t('healthReport.title')}
      className="lg:col-span-2"
      actions={
        s ? (
          <Badge tone={on ? (s.error ? 'warn' : 'ok') : 'neutral'} dot={Boolean(on)}>
            {on ? t('healthReport.on') : t('healthReport.off')}
          </Badge>
        ) : null
      }
    >
      {!s ? (
        <Loading />
      ) : (
        <div className="flex gap-3">
          <Radio aria-hidden className="mt-0.5 size-5 shrink-0 text-fg-faint" />
          <div className="min-w-0 flex-1 space-y-3">
            {send.error && <Alert>{send.error}</Alert>}
            {on && s.error && (
              <Alert tone="warning" title={t('healthReport.failed')}>
                {t('updates.detail', { detail: s.error })}
              </Alert>
            )}
            <p className="text-sm text-fg-muted">
              {!s.available ? t('healthReport.notAvailable') : s.schoolEnabled ? t('healthReport.onHelp') : t('healthReport.offHelp')}
            </p>
            <DescriptionList
              items={[
                { label: t('healthReport.installationId'), value: <code className="text-xs break-all">{s.installationId}</code> },
                ...(on
                  ? [
                      {
                        label: t('healthReport.lastSent'),
                        value: s.lastSentAt ? formatDateTime(s.lastSentAt, i18n.language) : t('status.never'),
                      },
                    ]
                  : []),
              ]}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setShow((v) => !v)} aria-expanded={show}>
                {show ? t('healthReport.hide') : t('healthReport.show')}
              </Button>
              {on && can('school.settings.manage') && (
                <Button size="sm" onClick={() => void sendNow()} disabled={send.busy}>
                  {t('healthReport.sendNow')}
                </Button>
              )}
            </div>
            {show && (
              <pre className="max-h-80 overflow-auto rounded-md border border-line bg-subtle p-3 text-xs">
                {JSON.stringify(s.report, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
