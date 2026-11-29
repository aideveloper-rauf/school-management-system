import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useResource, useSubmit } from '../../lib/data';
import { Alert, Button, Card, Field, Input, useToast } from '../../components/ui';
import type { SchoolPrivacy } from '../PrivacyPage';

const TEXTAREA =
  'block w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus:border-brand-500 focus:ring-3 focus:ring-brand-100 focus:outline-none';

/**
 * The school's privacy notice and Data Protection Officer (PDPA s.11, Schedule V, s.20). The template covers what the
 * Act asks a notice to say and what this system actually holds; the school edits it before publishing.
 */
export function PrivacySettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const res = useResource<SchoolPrivacy>('/school/privacy');
  const save = useSubmit();
  const [f, setF] = useState({ dpoName: '', dpoEmail: '', dpoPhone: '', notice: '' });
  useEffect(() => {
    if (res.data)
      setF({
        dpoName: res.data.dpo?.name ?? '',
        dpoEmail: res.data.dpo?.email ?? '',
        dpoPhone: res.data.dpo?.phone ?? '',
        notice: res.data.notice ?? '',
      });
  }, [res.data]);
  if (!res.data) return null;
  const schoolName = res.data.schoolName;

  const submit = async () => {
    if (await save.run(() => api('/school/privacy', { method: 'PUT', body: f }))) {
      toast.success(t('common.saved'));
      res.reload();
    }
  };
  const fillTemplate = () => setF((x) => ({ ...x, notice: t('privacy.template', { school: schoolName }) }));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <div className="mt-6">
      <Card title={t('settings.privacyTitle')} description={t('settings.privacyHelp')}>
        <div className="space-y-4">
          {save.error && <Alert>{save.error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('settings.dpoName')} error={save.fieldErrors.dpoName}>
              {(id) => <Input id={id} value={f.dpoName} maxLength={191} onChange={set('dpoName')} />}
            </Field>
            <Field label={t('settings.dpoEmail')} error={save.fieldErrors.dpoEmail}>
              {(id) => <Input id={id} type="email" value={f.dpoEmail} maxLength={191} onChange={set('dpoEmail')} />}
            </Field>
            <Field label={t('settings.dpoPhone')} error={save.fieldErrors.dpoPhone}>
              {(id) => <Input id={id} value={f.dpoPhone} maxLength={40} onChange={set('dpoPhone')} />}
            </Field>
          </div>
          <Field label={t('settings.privacyNotice')} hint={t('settings.privacyNoticeHint')} error={save.fieldErrors.notice}>
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                rows={14}
                maxLength={20000}
                value={f.notice}
                onChange={set('notice')}
                className={TEXTAREA}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            {!f.notice.trim() && <Button onClick={fillTemplate}>{t('settings.privacyUseTemplate')}</Button>}
            <Button variant="primary" busy={save.busy} onClick={() => void submit()}>
              {t('settings.privacyPublish')}
            </Button>
            <a className="self-center text-sm text-brand-700 underline" href="#/privacy" target="_blank" rel="noreferrer">
              {t('settings.privacyView')}
            </a>
          </div>
        </div>
      </Card>
    </div>
  );
}
