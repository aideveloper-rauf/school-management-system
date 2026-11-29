import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConsentPurposeItem } from '@sms/shared';
import { useResource } from '../../lib/data';
import { formatDateTime } from '../../lib/format';
import { Alert, Badge, Button, Drawer, Field, Loading, Select } from '../../components/ui';

interface Row {
  student: { id: number; fullName: string; admissionNo: string };
  status: 'given' | 'withdrawn';
  since: string;
}

/** Who may (and may not) be included for one purpose, e.g. before publishing photos (ADR 0013). */
export function ConsentListsDrawer({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const purposes = useResource<{ items: ConsentPurposeItem[] }>('/consent-purposes');
  const [purposeId, setPurposeId] = useState('');
  const [show, setShow] = useState<'given' | 'withdrawn'>('given');
  const list = useResource<{ items: Row[] }>(purposeId ? `/consent-purposes/${purposeId}/students` : null);
  const rows = (list.data?.items ?? []).filter((r) => r.status === show);

  return (
    <Drawer
      open
      title={t('consents.listsTitle')}
      description={t('consents.listsHelp')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('consents.purpose')}>
            {(id) => (
              <Select id={id} value={purposeId} onChange={(e) => setPurposeId(e.target.value)}>
                <option value="">{t('consents.choosePurpose')}</option>
                {(purposes.data?.items ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('consents.decision')}>
            {(id) => (
              <Select id={id} value={show} onChange={(e) => setShow(e.target.value as 'given' | 'withdrawn')}>
                <option value="given">{t('consents.statuses.given')}</option>
                <option value="withdrawn">{t('consents.statuses.withdrawn')}</option>
              </Select>
            )}
          </Field>
        </div>
        {purposeId &&
          (list.error ? (
            <Alert>{t(list.error.message)}</Alert>
          ) : !list.data ? (
            <Loading />
          ) : rows.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('consents.listEmpty')}</p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line">
              {rows.map((r) => (
                <li key={r.student.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span>
                    {r.student.fullName} <span className="text-fg-muted">{r.student.admissionNo}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-fg-faint">
                    {formatDateTime(r.since, i18n.language)}
                    <Badge tone={r.status === 'given' ? 'ok' : 'danger'}>{t(`consents.statuses.${r.status}`)}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          ))}
        <p className="text-xs text-fg-muted">{t('consents.listNote')}</p>
      </div>
    </Drawer>
  );
}
