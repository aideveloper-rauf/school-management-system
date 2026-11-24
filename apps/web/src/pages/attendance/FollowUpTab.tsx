import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HeartHandshake, Lock } from 'lucide-react';
import { INTERVENTION_ACTIONS, type InterventionAction } from '@sms/shared';
import { api } from '../../lib/api';
import { query, useResource, useSubmit } from '../../lib/data';
import { formatDateTime } from '../../lib/format';
import { Alert, Badge, Button, Drawer, EmptyState, Field, Loading, Select, useToast } from '../../components/ui';

interface RiskItem {
  student: { id: number; fullName: string; admissionNo: string };
  classSection: { id: number; name: string; gradeName: string };
  marked: number;
  absent: number;
  rate: number | null;
  consecutiveAbsences: number;
  reasons: Array<'low_rate' | 'consecutive_absences'>;
  openInterventions: number;
}
interface RiskList {
  from: string;
  to: string;
  rules: { rate: number; consecutiveAbsences: number; minMarkedDays: number };
  items: RiskItem[];
}
interface Intervention {
  id: number;
  action: InterventionAction;
  note: string | null;
  status: 'open' | 'closed';
  outcome: string | null;
  openedBy: string | null;
  openedAt: string;
  closedBy: string | null;
  closedAt: string | null;
}

const TEXTAREA =
  'block w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus:border-brand-500 focus:ring-3 focus:ring-brand-100 focus:outline-none';

/**
 * Attendance follow-up (roadmap X-2): students the registers flag, for a human to look at. The flag is a prompt, not a
 * judgement; staff record what they did. Teachers see their own classes; the principal sees every class.
 */
export function FollowUpTab() {
  const { t } = useTranslation();
  const [days, setDays] = useState('30');
  const [open, setOpen] = useState<RiskItem | null>(null);
  const risk = useResource<RiskList>(`/attendance/risk${query({ days })}`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-2xl text-[0.8125rem] text-fg-muted">
          {risk.data
            ? t('attendance.risk.help', { rate: risk.data.rules.rate, days: risk.data.rules.consecutiveAbsences })
            : t('attendance.risk.title')}
        </p>
        <Field label={t('attendance.risk.window')}>
          {(id) => (
            <Select id={id} className="w-40" value={days} onChange={(e) => setDays(e.target.value)}>
              {['14', '30', '60', '90'].map((d) => (
                <option key={d} value={d}>
                  {t('attendance.risk.lastDays', { count: Number(d) })}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {risk.error ? (
        <Alert>{t(risk.error.message)}</Alert>
      ) : !risk.data ? (
        <Loading />
      ) : risk.data.items.length === 0 ? (
        <EmptyState icon={<HeartHandshake className="size-5" />} title={t('attendance.risk.none')} />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {risk.data.items.map((r) => (
            <li key={r.student.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 space-y-1">
                <p>
                  <span className="font-medium">{r.student.fullName}</span>{' '}
                  <span className="text-[0.8125rem] text-fg-muted">
                    · {r.classSection.gradeName} / {r.classSection.name} · {r.student.admissionNo}
                  </span>
                </p>
                <p className="flex flex-wrap gap-1.5">
                  {r.reasons.includes('low_rate') && <Badge tone="danger">{t('attendance.risk.lowRate', { rate: r.rate ?? 0 })}</Badge>}
                  {r.reasons.includes('consecutive_absences') && (
                    <Badge tone="warn">{t('attendance.risk.inARow', { count: r.consecutiveAbsences })}</Badge>
                  )}
                  {r.openInterventions > 0 && (
                    <Badge tone="ok" dot>
                      {t('attendance.risk.followUpOpen')}
                    </Badge>
                  )}
                </p>
              </div>
              <Button size="sm" onClick={() => setOpen(r)}>
                {t('attendance.risk.followUp')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-center gap-1.5 text-xs text-fg-faint">
        <Lock className="size-3.5" /> {t('attendance.risk.privacy')}
      </p>
      {open && (
        <InterventionDrawer
          item={open}
          onClose={() => setOpen(null)}
          onChanged={() => {
            risk.reload();
          }}
        />
      )}
    </div>
  );
}

function InterventionDrawer({ item, onClose, onChanged }: { item: RiskItem; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const list = useResource<{ items: Intervention[] }>(`/students/${item.student.id}/interventions`);
  const [action, setAction] = useState<InterventionAction>('guardian_contacted');
  const [note, setNote] = useState('');
  const [outcomes, setOutcomes] = useState<Record<number, string>>({});
  const act = useSubmit();

  const record = async () => {
    const ok = await act.run(async () =>
      api(`/students/${item.student.id}/interventions`, { method: 'POST', body: { action, note: note.trim() || null } }),
    );
    if (ok) {
      toast.success(t('attendance.risk.recorded'));
      setNote('');
      list.reload();
      onChanged();
    }
  };
  const close = async (id: number) => {
    const ok = await act.run(
      async () => (await api(`/interventions/${id}/close`, { method: 'POST', body: { outcome: outcomes[id]?.trim() || null } })) ?? true,
    );
    if (ok) {
      toast.success(t('attendance.risk.closed'));
      list.reload();
      onChanged();
    }
  };

  return (
    <Drawer
      open
      title={item.student.fullName}
      description={`${item.classSection.gradeName} / ${item.classSection.name} · ${t('attendance.risk.summary', {
        absent: item.absent,
        marked: item.marked,
      })}`}
      onClose={onClose}
    >
      <div className="space-y-6">
        {act.error && <Alert>{act.error}</Alert>}
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('attendance.risk.record')}</h3>
          <Field label={t('attendance.risk.action')}>
            {(id) => (
              <Select id={id} value={action} onChange={(e) => setAction(e.target.value as InterventionAction)}>
                {INTERVENTION_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {t(`attendance.risk.actions.${a}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('attendance.risk.note')} hint={t('attendance.risk.noteHint')}>
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={TEXTAREA}
              />
            )}
          </Field>
          <Button variant="primary" onClick={() => void record()} disabled={act.busy}>
            {t('attendance.risk.save')}
          </Button>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('attendance.risk.history')}</h3>
          {list.error ? (
            <Alert>{t(list.error.message)}</Alert>
          ) : !list.data ? (
            <Loading />
          ) : list.data.items.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('attendance.risk.noHistory')}</p>
          ) : (
            <ul className="space-y-3">
              {list.data.items.map((i) => (
                <li key={i.id} className="space-y-1.5 rounded-md border border-line p-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{t(`attendance.risk.actions.${i.action}`)}</span>
                    <Badge tone={i.status === 'open' ? 'warn' : 'ok'} dot>
                      {t(`attendance.risk.statuses.${i.status}`)}
                    </Badge>
                  </div>
                  {i.note && <p className="text-sm">{i.note}</p>}
                  <p className="text-xs text-fg-faint">
                    {t('attendance.risk.openedBy', { name: i.openedBy ?? '—', when: formatDateTime(i.openedAt, i18n.language) })}
                  </p>
                  {i.status === 'closed' ? (
                    <>
                      {i.outcome && <p className="text-sm text-fg-muted">{i.outcome}</p>}
                      <p className="text-xs text-fg-faint">
                        {t('attendance.risk.closedBy', { name: i.closedBy ?? '—', when: formatDateTime(i.closedAt, i18n.language) })}
                      </p>
                    </>
                  ) : (
                    <div className="space-y-2 pt-1">
                      <textarea
                        aria-label={t('attendance.risk.outcome')}
                        placeholder={t('attendance.risk.outcome')}
                        rows={2}
                        maxLength={1000}
                        value={outcomes[i.id] ?? ''}
                        onChange={(e) => setOutcomes((o) => ({ ...o, [i.id]: e.target.value }))}
                        className={TEXTAREA}
                      />
                      <Button size="sm" onClick={() => void close(i.id)} disabled={act.busy}>
                        {t('attendance.risk.close')}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Drawer>
  );
}
