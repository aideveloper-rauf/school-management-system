import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CONSENT_METHODS, type ConsentEntry, type StudentConsents } from '@sms/shared';
import { api } from '../../lib/api';
import { useResource, useSubmit } from '../../lib/data';
import { formatDateTime } from '../../lib/format';
import { Alert, Badge, Button, Field, Loading, Select, useToast } from '../../components/ui';
import type { StudentDetail } from './types';

const OFFICE_METHODS = CONSENT_METHODS.filter((m) => m !== 'portal');

export function ConsentBadge({ entry }: { entry: ConsentEntry | null }) {
  const { t } = useTranslation();
  if (!entry) return <Badge>{t('consents.notAsked')}</Badge>;
  return (
    <Badge tone={entry.status === 'given' ? 'ok' : 'danger'} dot>
      {t(`consents.statuses.${entry.status}`)}
    </Badge>
  );
}

/**
 * Consents for one student (ADR 0013): current status per purpose, full history, and recording a decision the school
 * received on paper, in person, by email or by phone. For a child (under 16) a linked parent or guardian must be named.
 */
export function ConsentsPanel({ student, canManage }: { student: StudentDetail; canManage: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const res = useResource<StudentConsents>(`/students/${student.id}/consents`);
  const act = useSubmit();
  const [form, setForm] = useState({ purposeId: '', status: 'given', method: 'form', by: '' });
  const c = res.data;
  if (res.error) return <Alert>{t(res.error.message)}</Alert>;
  if (!c) return <Loading />;
  const active = c.purposes;
  const recordable = active.filter((p) => p.isActive);
  const who = (e: ConsentEntry) => e.givenBy ?? t('consents.formerGuardian');
  const purposeName = (id: number) => active.find((p) => p.id === id)?.name ?? `#${id}`;

  const save = async () => {
    const ok = await act.run(() =>
      api(`/students/${student.id}/consents`, {
        method: 'POST',
        body: {
          purposeId: Number(form.purposeId),
          status: form.status,
          method: form.method,
          guardianId: form.by === '' || form.by === 'self' ? null : Number(form.by),
        },
      }),
    );
    if (ok) {
      toast.success(t('consents.recorded'));
      res.reload();
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-[0.8125rem] text-fg-muted">{c.isChild ? t('consents.childNote') : t('consents.adultNote')}</p>
      {active.length === 0 ? (
        <Alert tone="info">{t('consents.noPurposes')}</Alert>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line">
          {active.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium">{p.name}</p>
                {p.current && (
                  <p className="text-xs text-fg-faint">
                    {t('consents.by', { name: who(p.current), when: formatDateTime(p.current.recordedAt, i18n.language) })}
                  </p>
                )}
              </div>
              <ConsentBadge entry={p.current} />
            </li>
          ))}
        </ul>
      )}

      {canManage && recordable.length > 0 && (
        <section className="space-y-3 rounded-md border border-line p-3">
          <h3 className="text-sm font-semibold">{t('consents.record')}</h3>
          {act.error && <Alert>{act.error}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('consents.purpose')} error={act.fieldErrors.purposeId}>
              {(id) => (
                <Select id={id} value={form.purposeId} onChange={(e) => setForm({ ...form, purposeId: e.target.value })}>
                  <option value="">{t('consents.choosePurpose')}</option>
                  {recordable.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('consents.decision')}>
              {(id) => (
                <Select id={id} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  <option value="given">{t('consents.statuses.given')}</option>
                  <option value="withdrawn">{t('consents.statuses.withdrawn')}</option>
                </Select>
              )}
            </Field>
            <Field label={t('consents.givenBy')} error={act.fieldErrors.guardianId}>
              {(id) => (
                <Select id={id} value={form.by} onChange={(e) => setForm({ ...form, by: e.target.value })}>
                  <option value="">{t('consents.chooseWho')}</option>
                  {(student.guardians ?? [])
                    .filter((g) => g.verificationStatus === 'verified')
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.fullName} ({t(`guardians.relationships.${g.relationship}`)})
                      </option>
                    ))}
                  {!c.isChild && <option value="self">{t('consents.theStudent')}</option>}
                </Select>
              )}
            </Field>
            <Field label={t('consents.method')}>
              {(id) => (
                <Select id={id} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                  {OFFICE_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(`consents.methods.${m}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Button variant="primary" onClick={() => void save()} disabled={act.busy || !form.purposeId || form.by === ''}>
            {t('consents.save')}
          </Button>
        </section>
      )}

      {c.history.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t('consents.history')}</h3>
          <ul className="space-y-1 text-[0.8125rem]">
            {c.history.map((h) => (
              <li key={h.id} className="text-fg-muted">
                {formatDateTime(h.recordedAt, i18n.language)}: {purposeName(h.purposeId)}, {t(`consents.statuses.${h.status}`)}, {who(h)} (
                {t(`consents.methods.${h.method}`)}){h.recordedBy ? `, ${t('consents.recordedBy', { name: h.recordedBy })}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
