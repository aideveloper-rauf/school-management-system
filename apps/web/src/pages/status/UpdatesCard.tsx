import { useTranslation } from 'react-i18next';
import { DownloadCloud, ShieldAlert } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useResource, useSubmit } from '../../lib/data';
import { formatDateTime, formatRelative } from '../../lib/format';
import { Alert, Badge, Button, Card, DescriptionList, Loading, useToast } from '../../components/ui';

interface UpdateState {
  enabled: boolean;
  channel: 'stable' | 'beta';
  currentVersion: string;
  checkedAt: string | null;
  latest: { version: string; security: boolean; notes: string } | null;
  error: string | null;
  download: { state: 'queued' | 'done' | 'failed'; version: string; error: string | null; at: string | null } | null;
}

/**
 * Updates (roadmap S-4, ADR 0008): what the signed release channel offers, and a verified download into private
 * storage. Installing stays a deliberate step with the upgrade tool (docs/upgrade.md).
 */
export function UpdatesCard() {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const res = useResource<UpdateState>('/ops/updates');
  const act = useSubmit();
  const s = res.data;
  const manage = can('ops.updates.manage');

  const check = async () => {
    const r = await act.run(() => api<UpdateState>('/ops/updates/check', { method: 'POST' }));
    if (r) {
      toast.success(
        r.error ? t('updates.checkFailed') : r.latest ? t('updates.found', { version: r.latest.version }) : t('updates.upToDate'),
      );
      res.reload();
    }
  };
  const download = async (version: string) => {
    const r = await act.run(() => api<UpdateState>('/ops/updates/download', { method: 'POST', body: { version } }));
    if (r) {
      toast.success(t('updates.queued'));
      res.reload();
    }
  };

  const badge = !s ? null : !s.enabled ? (
    <Badge>{t('updates.off')}</Badge>
  ) : s.latest ? (
    <Badge tone={s.latest.security ? 'danger' : 'warn'} dot>
      {s.latest.security ? t('updates.securityAvailable') : t('updates.available')}
    </Badge>
  ) : s.error ? (
    <Badge tone="warn" dot>
      {t('updates.checkFailed')}
    </Badge>
  ) : (
    <Badge tone="ok" dot>
      {t('updates.upToDate')}
    </Badge>
  );

  const downloadText = (d: NonNullable<UpdateState['download']>) =>
    d.state === 'done'
      ? t('updates.downloaded', { version: d.version, when: formatDateTime(d.at, i18n.language) })
      : d.state === 'queued'
        ? t('updates.downloading', { version: d.version })
        : t('updates.downloadFailed', { version: d.version, error: d.error ?? '' });
  const canDownload = s?.latest && !(s.download && s.download.version === s.latest.version && s.download.state !== 'failed');

  return (
    <Card title={t('updates.title')} actions={badge} className="lg:col-span-2">
      {res.error ? (
        <Alert>{t(res.error.message)}</Alert>
      ) : !s ? (
        <Loading />
      ) : !s.enabled ? (
        <p className="text-sm text-fg-muted">{t('updates.offHelp')}</p>
      ) : (
        <div className="flex gap-3">
          <DownloadCloud aria-hidden className="mt-0.5 size-5 shrink-0 text-fg-faint" />
          <div className="min-w-0 flex-1 space-y-3">
            {act.error && <Alert>{act.error}</Alert>}
            {s.error && (
              <Alert tone="warning" title={t('updates.checkFailed')}>
                {t('updates.detail', { detail: s.error })}
              </Alert>
            )}
            {s.latest?.security && (
              <Alert tone="error" title={t('updates.securityTitle')}>
                {t('updates.securityHelp')}
              </Alert>
            )}
            <DescriptionList
              items={[
                { label: t('updates.installed'), value: s.currentVersion },
                {
                  label: t('updates.latest'),
                  value: s.latest ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{s.latest.version}</span>
                      {s.latest.security && <ShieldAlert aria-label={t('updates.securityTitle')} className="size-4 text-danger" />}
                      {s.latest.notes && <span className="text-fg-muted">{s.latest.notes}</span>}
                    </span>
                  ) : (
                    t('updates.none')
                  ),
                },
                { label: t('updates.channel'), value: t(`updates.channels.${s.channel}`) },
                { label: t('updates.lastChecked'), value: s.checkedAt ? formatRelative(s.checkedAt, i18n.language) : t('status.never') },
                ...(s.download ? [{ label: t('updates.download'), value: downloadText(s.download) }] : []),
              ]}
            />
            {s.download?.state === 'done' && <Alert tone="info">{t('updates.nextStep')}</Alert>}
            {manage && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void check()} disabled={act.busy}>
                  {t('updates.checkNow')}
                </Button>
                {canDownload && (
                  <Button variant="primary" onClick={() => void download(s.latest!.version)} disabled={act.busy}>
                    {t('updates.downloadVerify', { version: s.latest!.version })}
                  </Button>
                )}
              </div>
            )}
            <p className="text-xs text-fg-muted">{t('updates.help')}</p>
          </div>
        </div>
      )}
    </Card>
  );
}
