import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConsentPurposeItem } from '@sms/shared';
import { api } from '../../lib/api';
import { useResource, useSubmit } from '../../lib/data';
import { Alert, Badge, Button, Card, Field, Input, useToast } from '../../components/ui';

/**
 * What the school asks consent for (ADR 0013). Shows counts only: names of students are for the registrar and principal
 * (Students → Consent lists), not the administrator.
 */
export function ConsentPurposesSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const res = useResource<{ items: ConsentPurposeItem[] }>('/consent-purposes');
  const act = useSubmit();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const add = async () => {
    const ok = await act.run(() =>
      api('/consent-purposes', { method: 'POST', body: { name: name.trim(), description: description.trim() || null } }),
    );
    if (ok) {
      toast.success(t('common.saved'));
      setName('');
      setDescription('');
      res.reload();
    }
  };
  const setActive = async (p: ConsentPurposeItem, isActive: boolean) => {
    const ok = await act.run(async () => (await api(`/consent-purposes/${p.id}`, { method: 'PATCH', body: { isActive } })) ?? true);
    if (ok) res.reload();
  };

  return (
    <div className="mt-6">
      <Card title={t('consents.purposesTitle')} description={t('consents.purposesHelp')}>
        <div className="space-y-4">
          {act.error && <Alert>{act.error}</Alert>}
          {res.data && res.data.items.length > 0 && (
            <ul className="divide-y divide-line rounded-md border border-line">
              {res.data.items.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {p.name} {!p.isActive && <Badge>{t('consents.retired')}</Badge>}
                    </p>
                    {p.description && <p className="text-xs text-fg-muted">{p.description}</p>}
                    <p className="text-xs text-fg-faint">
                      {t('consents.counts', { given: p.counts.given, withdrawn: p.counts.withdrawn })}
                    </p>
                  </div>
                  <Button size="sm" onClick={() => void setActive(p, !p.isActive)} disabled={act.busy}>
                    {p.isActive ? t('consents.retire') : t('consents.restore')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end">
            <Field label={t('consents.purposeName')} error={act.fieldErrors.name}>
              {(id) => (
                <Input
                  id={id}
                  value={name}
                  maxLength={120}
                  placeholder={t('consents.purposeExample')}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('consents.purposeDescription')} optional={t('common.optional')}>
              {(id) => <Input id={id} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />}
            </Field>
            <Button onClick={() => void add()} disabled={act.busy || name.trim().length < 3}>
              {t('consents.addPurpose')}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
