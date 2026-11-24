import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import type { MfaStatus } from '@sms/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useResource, useSubmit } from '../../lib/data';
import { formatDateTime } from '../../lib/format';
import { Alert, Badge, Button, Field, FormSection, Input, Loading, PasswordInput, useToast } from '../../components/ui';

type Stage = { kind: 'idle' } | { kind: 'scan'; secret: string; uri: string } | { kind: 'codes'; codes: string[] };

/** Two-step sign-in with an authenticator app (roadmap U-8). */
export function TwoStepSection() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const toast = useToast();
  const status = useResource<MfaStatus>('/auth/mfa');
  const act = useSubmit();
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const recommended = session?.user.roles.some((r) => r === 'school_admin' || r === 'principal');

  const start = async (e: FormEvent) => {
    e.preventDefault();
    const res = await act.run(() => api<{ secret: string; otpauthUri: string }>('/auth/mfa/setup', { method: 'POST', body: { password } }));
    if (res) {
      setPassword('');
      setStage({ kind: 'scan', secret: res.secret, uri: res.otpauthUri });
    }
  };
  const enable = async (e: FormEvent) => {
    e.preventDefault();
    const res = await act.run(() => api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code: code.trim() } }));
    if (res) {
      setCode('');
      setStage({ kind: 'codes', codes: res.recoveryCodes });
      status.reload();
    }
  };
  const disable = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await act.run(async () => (await api('/auth/mfa/disable', { method: 'POST', body: { password } })) ?? true);
    if (ok) {
      setPassword('');
      toast.success(t('account.mfa.turnedOff'));
      status.reload();
    }
  };

  const passwordField = (
    <Field label={t('account.mfa.password')}>
      {(id) => (
        <PasswordInput
          id={id}
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          showLabel={t('common.showPassword')}
          hideLabel={t('common.hidePassword')}
        />
      )}
    </Field>
  );

  return (
    <FormSection title={t('account.mfa.title')} description={recommended ? t('account.mfa.introRecommended') : t('account.mfa.intro')}>
      <div className="max-w-md space-y-4">
        {act.error && <Alert>{act.error}</Alert>}
        {status.error ? (
          <Alert>{t(status.error.message)}</Alert>
        ) : !status.data ? (
          <Loading />
        ) : stage.kind === 'codes' ? (
          <div className="space-y-3">
            <Alert tone="warning">{t('account.mfa.saveCodes')}</Alert>
            <ul className="tabular grid grid-cols-2 gap-2 rounded-md border border-line bg-subtle p-3 font-mono text-sm">
              {stage.codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void navigator.clipboard?.writeText(stage.codes.join('\n'))}>{t('account.mfa.copyCodes')}</Button>
              <Button variant="primary" onClick={() => setStage({ kind: 'idle' })}>
                {t('account.mfa.savedThem')}
              </Button>
            </div>
          </div>
        ) : status.data.enabled ? (
          <form onSubmit={disable} className="space-y-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="ok" dot>
                <ShieldCheck className="mr-1 inline size-3.5" />
                {t('account.mfa.on')}
              </Badge>
              {status.data.enabledAt && (
                <span className="text-fg-muted">
                  {t('account.mfa.since', { when: formatDateTime(status.data.enabledAt, i18n.language) })}
                </span>
              )}
            </p>
            <p className="text-[0.8125rem] text-fg-muted">{t('account.mfa.codesLeft', { count: status.data.recoveryCodesLeft })}</p>
            {passwordField}
            <Button type="submit" variant="danger" busy={act.busy} disabled={!password}>
              {t('account.mfa.turnOff')}
            </Button>
          </form>
        ) : stage.kind === 'scan' ? (
          <form onSubmit={enable} className="space-y-3">
            <ol className="list-decimal space-y-1.5 pl-5 text-sm">
              <li>{t('account.mfa.step1')}</li>
              <li>
                {t('account.mfa.step2')}
                <code className="mt-1 block rounded bg-subtle px-2 py-1.5 font-mono text-sm tracking-wider break-all select-all">
                  {stage.secret.replace(/(.{4})/g, '$1 ').trim()}
                </code>
                <a href={stage.uri} className="mt-1 inline-block text-[0.8125rem] font-medium text-brand-600 hover:underline">
                  {t('account.mfa.openInApp')}
                </a>
              </li>
              <li>{t('account.mfa.step3')}</li>
            </ol>
            <Field label={t('auth.mfaCode')}>
              {(id) => (
                <Input
                  id={id}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              )}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" busy={act.busy} disabled={!/^\d{6}$/.test(code.trim())}>
                {t('account.mfa.turnOn')}
              </Button>
              <Button onClick={() => setStage({ kind: 'idle' })}>{t('common.cancel')}</Button>
            </div>
          </form>
        ) : (
          <form onSubmit={start} className="space-y-3">
            <p className="text-sm">
              <Badge>{t('account.mfa.off')}</Badge>
            </p>
            {passwordField}
            <Button type="submit" variant="primary" busy={act.busy} disabled={!password}>
              {t('account.mfa.setUp')}
            </Button>
          </form>
        )}
      </div>
    </FormSection>
  );
}
