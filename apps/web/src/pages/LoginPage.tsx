import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { PublicLayout } from '../components/PublicLayout';
import { Alert, Button, Field, Input, PasswordInput } from '../components/ui';

export function LoginPage() {
  const { t } = useTranslation();
  const { session, login } = useAuth();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  // Two-step sign-in (U-8): shown after the server says the password was right and a code is needed.
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState('');
  const codeRef = useRef<HTMLInputElement>(null);
  // Move focus to the new code field when it appears (screen readers announce it).
  useEffect(() => {
    if (needCode) codeRef.current?.focus();
  }, [needCode]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Only same-app paths are accepted as a return target.
  const from = (location.state as { from?: unknown } | null)?.from;
  const target = typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && from !== '/login' ? from : '/';
  if (session) return <Navigate to={target} replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login({ identifier, password, ...(needCode && code.trim() ? { code: code.trim() } : {}) });
    } catch (err) {
      const key = err instanceof ApiError ? err.message : 'errors.network';
      if (key === 'errors.mfaRequired') {
        setNeedCode(true);
        setError(null);
      } else if (key === 'errors.mfaWrongCode') {
        setError(key);
        setCode('');
      } else {
        setError(key);
        setPassword('');
        setNeedCode(false);
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicLayout title={t('auth.title')} intro={t('auth.intro')}>
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        {error && <Alert>{t(error)}</Alert>}
        <Field label={t('auth.identifier')}>
          {(id) => (
            <Input
              id={id}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />
          )}
        </Field>
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="login-password" className="text-[0.8125rem] font-medium">
              {t('auth.password')}
            </label>
            <Link to="/reset-password" className="text-[0.8125rem] font-medium text-brand-600 hover:text-brand-700 hover:underline">
              {t('auth.forgotPassword')}
            </Link>
          </div>
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            showLabel={t('common.showPassword')}
            hideLabel={t('common.hidePassword')}
          />
        </div>
        {needCode && (
          <Field label={t('auth.mfaCode')} hint={t('auth.mfaCodeHint')}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={20}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                ref={codeRef}
              />
            )}
          </Field>
        )}
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={!identifier || !password || (needCode && code.trim().length < 6)}
          className="w-full"
        >
          {busy ? t('auth.signingIn') : t('auth.submit')}
        </Button>
      </form>
      <p className="mt-8 text-[0.8125rem] text-fg-muted">{t('auth.helpText')}</p>
    </PublicLayout>
  );
}
