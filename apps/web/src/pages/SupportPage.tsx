import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LifeBuoy, ShieldAlert, ShieldCheck } from 'lucide-react';
import { SUPPORT_GRANT_MAX_HOURS, type Paginated, type SupportGrantItem, type SupportGrantStatus, type UserItem } from '@sms/shared';
import { api } from '../lib/api';
import { useResource, useSubmit } from '../lib/data';
import { formatDateTime, formatRelative } from '../lib/format';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Loading,
  PageHeader,
  Select,
  useToast,
  type Tone,
} from '../components/ui';

const STATUS_TONE: Record<SupportGrantStatus, Tone> = { active: 'ok', expired: 'neutral', revoked: 'danger' };
const HOURS = [1, 2, 4, 8, 24, 48, SUPPORT_GRANT_MAX_HOURS].filter((h, i, a) => a.indexOf(h) === i);

const TEXTAREA =
  'block w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus:border-brand-500 focus:ring-3 focus:ring-brand-100 focus:outline-none';

/**
 * Support access (roadmap S-7, ADR 0007): the school approves a support account for a limited time and a stated reason,
 * sees how many requests it made, and can end the access at any time. Every request is in the audit log.
 */
export default function SupportPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const list = useResource<{ items: SupportGrantItem[] }>('/support/grants');
  const accounts = useResource<Paginated<UserItem>>('/users?role=support&pageSize=100');
  const [userId, setUserId] = useState('');
  const [hours, setHours] = useState('4');
  const [reason, setReason] = useState('');
  const [revoking, setRevoking] = useState<SupportGrantItem | null>(null);
  const grant = useSubmit();
  const revoke = useSubmit();

  const usable = accounts.data?.items.filter((u) => u.status !== 'disabled') ?? [];
  const selected = usable.find((u) => String(u.id) === userId);

  const submit = async () => {
    const ok = await grant.run(() =>
      api('/support/grants', { method: 'POST', body: { userId: Number(userId), hours: Number(hours), reason: reason.trim() } }),
    );
    if (ok) {
      toast.success(t('support.granted'));
      setReason('');
      list.reload();
    }
  };
  const confirmRevoke = async () => {
    if (!revoking) return;
    const ok = await revoke.run(async () => (await api(`/support/grants/${revoking.id}/revoke`, { method: 'POST' })) ?? true);
    if (ok) {
      toast.success(t('support.revoked'));
      setRevoking(null);
      list.reload();
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('support.title')} description={t('support.description')} />

      <Card title={t('support.grantTitle')} description={t('support.grantHelp')}>
        {accounts.error ? (
          <Alert>{t(accounts.error.message)}</Alert>
        ) : !accounts.data ? (
          <Loading />
        ) : usable.length === 0 ? (
          <Alert tone="info">{t('support.noAccounts')}</Alert>
        ) : (
          <div className="space-y-4">
            {grant.error && <Alert>{grant.error}</Alert>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('support.account')} error={grant.fieldErrors.userId}>
                {(id, d) => (
                  <Select id={id} aria-describedby={d} value={userId} onChange={(e) => setUserId(e.target.value)}>
                    <option value="">{t('support.chooseAccount')}</option>
                    {usable.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName} ({u.identifier})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={t('support.duration')} error={grant.fieldErrors.hours}>
                {(id, d) => (
                  <Select id={id} aria-describedby={d} value={hours} onChange={(e) => setHours(e.target.value)}>
                    {HOURS.map((h) => (
                      <option key={h} value={h}>
                        {t('support.hours', { count: h })}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            {selected && !selected.mfaEnabled && <Alert tone="warning">{t('support.noTwoStep')}</Alert>}
            <Field label={t('support.reason')} hint={t('support.reasonHint')} error={grant.fieldErrors.reason}>
              {(id, d) => (
                <textarea
                  id={id}
                  aria-describedby={d}
                  rows={2}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className={TEXTAREA}
                />
              )}
            </Field>
            <Button variant="primary" onClick={() => void submit()} disabled={grant.busy || !userId || reason.trim().length < 5}>
              {t('support.grant')}
            </Button>
          </div>
        )}
      </Card>

      <Card title={t('support.historyTitle')} description={t('support.historyHelp')} flush>
        {list.error ? (
          <div className="p-4">
            <Alert>{t(list.error.message)}</Alert>
          </div>
        ) : !list.data ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : list.data.items.length === 0 ? (
          <EmptyState icon={<LifeBuoy className="size-5" />} title={t('support.none')} />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.items.map((g) => (
              <li key={g.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{g.user.displayName}</span>
                    <span className="text-[0.8125rem] text-fg-muted">{g.user.identifier}</span>
                    <Badge tone={STATUS_TONE[g.status]} dot>
                      {t(`support.statuses.${g.status}`)}
                    </Badge>
                    {g.user.mfaEnabled ? (
                      <ShieldCheck aria-label={t('support.twoStepOn')} className="size-4 text-ok" />
                    ) : (
                      <ShieldAlert aria-label={t('support.twoStepOff')} className="size-4 text-warn" />
                    )}
                  </p>
                  <p className="text-sm">{g.reason}</p>
                  <p className="text-xs text-fg-faint">
                    {t('support.grantedBy', { name: g.grantedBy ?? '—', when: formatDateTime(g.grantedAt, i18n.language) })}
                    {' · '}
                    {g.status === 'active'
                      ? t('support.endsIn', { when: formatRelative(g.expiresAt, i18n.language) })
                      : g.status === 'revoked'
                        ? t('support.revokedBy', { name: g.revokedBy ?? '—', when: formatDateTime(g.revokedAt, i18n.language) })
                        : t('support.endedAt', { when: formatDateTime(g.expiresAt, i18n.language) })}
                    {' · '}
                    {t('support.requests', { count: g.requests })}
                  </p>
                </div>
                {g.status === 'active' && (
                  <Button size="sm" onClick={() => setRevoking(g)}>
                    {t('support.revoke')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        open={revoking !== null}
        title={t('support.revokeTitle')}
        body={t('support.revokeBody', { name: revoking?.user.displayName ?? '' })}
        confirmLabel={t('support.revoke')}
        busy={revoke.busy}
        error={revoke.error}
        onConfirm={() => void confirmRevoke()}
        onClose={() => setRevoking(null)}
      />
    </div>
  );
}
