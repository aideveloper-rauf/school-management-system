import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useResource } from '../lib/data';
import { formatDate } from '../lib/format';
import { Alert, Loading } from '../components/ui';

export interface SchoolPrivacy {
  schoolName: string;
  dpo: { name: string | null; email: string | null; phone: string | null } | null;
  notice: string | null;
  updatedAt: string | null;
}

/**
 * Public privacy notice (Personal Data Protection Act No. 9 of 2022, s.11 and Schedule V) with the school's Data
 * Protection Officer contact (s.20(4)). Readable without signing in, so families can see it before they do.
 */
export default function PrivacyPage() {
  const { t, i18n } = useTranslation();
  const res = useResource<SchoolPrivacy>('/school/privacy');
  const p = res.data;
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-12">
      {res.error ? (
        <Alert>{t(res.error.message)}</Alert>
      ) : !p ? (
        <Loading />
      ) : (
        <>
          <div>
            <h1 className="text-2xl font-semibold">{t('privacy.title', { school: p.schoolName })}</h1>
            {p.updatedAt && (
              <p className="mt-1 text-sm text-fg-muted">
                {t('privacy.updated', { date: formatDate(p.updatedAt.slice(0, 10), i18n.language) })}
              </p>
            )}
          </div>
          {p.notice ? (
            <div className="text-[0.9375rem] leading-relaxed whitespace-pre-line">{p.notice}</div>
          ) : (
            <Alert tone="info">{t('privacy.none')}</Alert>
          )}
          <section className="rounded-lg border border-line p-4">
            <h2 className="font-semibold">{t('privacy.dpoTitle')}</h2>
            {p.dpo ? (
              <ul className="mt-2 space-y-1 text-sm">
                {p.dpo.name && <li>{p.dpo.name}</li>}
                {p.dpo.email && (
                  <li>
                    <a className="text-brand-700 underline" href={`mailto:${p.dpo.email}`}>
                      {p.dpo.email}
                    </a>
                  </li>
                )}
                {p.dpo.phone && <li>{p.dpo.phone}</li>}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-fg-muted">{t('privacy.noDpo')}</p>
            )}
            <p className="mt-3 text-xs text-fg-muted">{t('privacy.rightsHint')}</p>
          </section>
          <p className="text-sm">
            <Link className="text-brand-700 underline" to="/login">
              {t('privacy.backToSignIn')}
            </Link>
          </p>
        </>
      )}
    </main>
  );
}
