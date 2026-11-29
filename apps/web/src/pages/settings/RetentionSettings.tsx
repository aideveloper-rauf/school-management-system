import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useResource, useSubmit } from '../../lib/data';
import { Alert, Button, Card, Field, Input, useToast } from '../../components/ui';

interface Periods {
  studentYears: number | null;
  staffYears: number | null;
}

/** How long the school keeps records of people who have left (PDPA s.9; ADR 0014). Empty = no review list. */
export function RetentionSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const res = useResource<Periods>('/school/retention');
  const save = useSubmit();
  const [f, setF] = useState({ studentYears: '', staffYears: '' });
  useEffect(() => {
    if (res.data) setF({ studentYears: String(res.data.studentYears ?? ''), staffYears: String(res.data.staffYears ?? '') });
  }, [res.data]);
  if (!res.data) return null;
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const submit = async () => {
    const body = { studentYears: num(f.studentYears), staffYears: num(f.staffYears) };
    if (await save.run(() => api('/school/retention', { method: 'PUT', body }))) {
      toast.success(t('common.saved'));
      res.reload();
    }
  };
  return (
    <div className="mt-6">
      <Card title={t('retention.settingsTitle')} description={t('retention.settingsHelp')}>
        <div className="space-y-4">
          {save.error && <Alert>{save.error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('retention.studentYears')} hint={t('retention.yearsHint')} error={save.fieldErrors.studentYears}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  type="number"
                  min={1}
                  max={100}
                  value={f.studentYears}
                  onChange={(e) => setF({ ...f, studentYears: e.target.value })}
                />
              )}
            </Field>
            <Field label={t('retention.staffYears')} error={save.fieldErrors.staffYears}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  type="number"
                  min={1}
                  max={100}
                  value={f.staffYears}
                  onChange={(e) => setF({ ...f, staffYears: e.target.value })}
                />
              )}
            </Field>
          </div>
          <Button variant="primary" busy={save.busy} onClick={() => void submit()}>
            {t('common.saveChanges')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
