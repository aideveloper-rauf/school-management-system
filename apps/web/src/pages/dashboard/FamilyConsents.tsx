import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import type { StudentConsents } from '@sms/shared';
import { api } from '../../lib/api';
import { query, useResource, useSubmit } from '../../lib/data';
import { formatDateTime } from '../../lib/format';
import { Alert, Button, Card, ConfirmDialog, useToast } from '../../components/ui';
import { ConsentBadge } from '../students/ConsentsPanel';

/**
 * Family portal consents (ADR 0013; PDPA s.14: consent can be withdrawn at any time). A parent or guardian decides for
 * a child under 16; a student aged 16 or over decides for themself. Withdrawing asks for confirmation.
 */
export function FamilyConsents({ studentId, isSelf }: { studentId: string; isSelf: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const res = useResource<StudentConsents>(`/me/consents${query({ studentId })}`);
  const act = useSubmit();
  const [confirm, setConfirm] = useState<{ purposeId: number; name: string } | null>(null);
  const c = res.data;
  if (res.error || !c || c.purposes.length === 0) return null;
  const canDecide = !isSelf || !c.isChild;

  const decide = async (purposeId: number, status: 'given' | 'withdrawn') => {
    const ok = await act.run(() => api('/me/consents', { method: 'POST', body: { studentId: Number(studentId), purposeId, status } }));
    if (ok) {
      toast.success(status === 'given' ? t('consents.givenToast') : t('consents.withdrawnToast'));
      setConfirm(null);
      res.reload();
    }
  };

  return (
    <Card title={t('consents.familyTitle')} actions={<ShieldCheck className="size-4 text-fg-faint" />}>
      <div className="space-y-3">
        <p className="text-[0.8125rem] text-fg-muted">{canDecide ? t('consents.familyHelp') : t('consents.familyChildOnly')}</p>
        {act.error && <Alert>{act.error}</Alert>}
        <ul className="divide-y divide-line">
          {c.purposes.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium">{p.name}</p>
                {p.description && <p className="text-xs text-fg-muted">{p.description}</p>}
                {p.current && <p className="text-xs text-fg-faint">{formatDateTime(p.current.recordedAt, i18n.language)}</p>}
              </div>
              <div className="flex items-center gap-2">
                <ConsentBadge entry={p.current} />
                {canDecide &&
                  (p.current?.status === 'given' ? (
                    <Button size="sm" onClick={() => setConfirm({ purposeId: p.id, name: p.name })} disabled={act.busy}>
                      {t('consents.withdraw')}
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" onClick={() => void decide(p.id, 'given')} disabled={act.busy}>
                      {t('consents.give')}
                    </Button>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <ConfirmDialog
        open={confirm !== null}
        title={t('consents.withdrawTitle')}
        body={t('consents.withdrawBody', { purpose: confirm?.name ?? '' })}
        confirmLabel={t('consents.withdraw')}
        busy={act.busy}
        error={act.error}
        onConfirm={() => confirm && void decide(confirm.purposeId, 'withdrawn')}
        onClose={() => setConfirm(null)}
      />
    </Card>
  );
}
