import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive } from 'lucide-react';
import { api } from '../lib/api';
import { query, useResource, useSubmit } from '../lib/data';
import { formatDate } from '../lib/format';
import { Alert, Button, Checkbox, Drawer, Field, Input, Loading, useToast } from './ui';

type Kind = 'students' | 'staff' | 'guardians';
interface Due {
  periods: { studentYears: number | null; staffYears: number | null };
  backupOk: boolean;
  items: Array<{ id: number; name: string; ref: string | null; status: string; since: string | null }>;
}

/** Header button that opens the retention review for one kind of record (ADR 0014). */
export function RetentionReviewButton({ kind }: { kind: Kind }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={<Archive className="size-4" />} onClick={() => setOpen(true)}>
        {t('retention.action')}
      </Button>
      {open && <RetentionReviewDrawer kind={kind} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Records past the school's retention period (PDPA s.9). A person chooses which to anonymise, types a confirmation,
 * and the system refuses without a backup from the last 24 hours. Released results and certificates are not changed.
 */
function RetentionReviewDrawer({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const res = useResource<Due>(`/retention/due${query({ kind })}`);
  const act = useSubmit();
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [confirm, setConfirm] = useState('');
  const d = res.data;
  const years = d ? (kind === 'staff' ? d.periods.staffYears : d.periods.studentYears) : null;

  const toggle = (id: number) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const run = async () => {
    const r = await act.run(() =>
      api<{ anonymised: number[]; skipped: number[] }>('/retention/anonymise', {
        method: 'POST',
        body: { kind, ids: [...picked], confirm },
      }),
    );
    if (r) {
      toast.success(t('retention.done', { count: r.anonymised.length }));
      setPicked(new Set());
      setConfirm('');
      res.reload();
    }
  };

  return (
    <Drawer
      open
      wide
      title={t(`retention.title.${kind}`)}
      description={t('retention.intro')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      {res.error ? (
        <Alert>{t(res.error.message)}</Alert>
      ) : !d ? (
        <Loading />
      ) : !years ? (
        <Alert tone="info">{t('retention.noPeriod')}</Alert>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-fg-muted">{t(`retention.rule.${kind}`, { count: years })}</p>
          {!d.backupOk && <Alert tone="warning">{t('retention.needBackup')}</Alert>}
          {act.error && <Alert>{act.error}</Alert>}
          {d.items.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('retention.none')}</p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line">
              {d.items.map((r) => (
                <li key={r.id} className="px-3 py-1">
                  <Checkbox
                    checked={picked.has(r.id)}
                    onChange={() => toggle(r.id)}
                    label={r.name}
                    description={[r.ref, r.since ? t('retention.since', { date: formatDate(r.since, i18n.language) }) : null]
                      .filter(Boolean)
                      .join(', ')}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-2 rounded-md border border-line p-3 text-[0.8125rem] text-fg-muted">
            <p>{t('retention.whatHappens')}</p>
            <p>{t('retention.whatStays')}</p>
          </div>
          {d.items.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field label={t('retention.confirmLabel')} hint={t('retention.confirmHint')}>
                {(id, hint) => <Input id={id} aria-describedby={hint} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
              </Field>
              <Button
                variant="danger"
                busy={act.busy}
                disabled={picked.size === 0 || confirm !== 'ANONYMISE' || !d.backupOk}
                onClick={() => void run()}
              >
                {t('retention.run', { count: picked.size })}
              </Button>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
