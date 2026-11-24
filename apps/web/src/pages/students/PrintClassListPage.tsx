import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useResource } from '../../lib/data';
import { formatDate, todayIso } from '../../lib/format';
import { Alert, Button, Loading } from '../../components/ui';

interface ClassList {
  classSection: {
    id: number;
    name: string;
    medium: string | null;
    gradeName: string;
    yearLabel: string;
    classTeacher: string | null;
  };
  items: { id: number; admissionNo: string; fullName: string; nameWithInitials: string | null; rollNo: number | null }[];
}

/** Printable class list (roadmap C-15): current roster with blank columns for ticking. Outside the app shell. */
export default function PrintClassListPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const list = useResource<ClassList>(`/class-sections/${Number(id)}/students`);
  const school = useResource<{ name: string | null }>('/school/branding');
  useEffect(() => {
    if (list.data && school.data) setTimeout(() => window.print(), 300);
  }, [list.data, school.data]);

  return (
    <main className="min-h-screen bg-surface p-6 print:p-0">
      <div className="mb-4 flex justify-end gap-2 print:hidden">
        <Button onClick={() => window.print()}>{t('attendance.print')}</Button>
        <Button onClick={() => window.close()}>{t('common.close')}</Button>
      </div>
      {list.error ? (
        <Alert>{t(list.error.message)}</Alert>
      ) : !list.data ? (
        <Loading />
      ) : (
        <article className="mx-auto max-w-4xl text-fg">
          <header className="mb-4 border-b border-border pb-3">
            {school.data?.name && <p className="text-sm text-fg-muted">{school.data.name}</p>}
            <h1 className="text-xl font-semibold">
              {t('students.classList.title', {
                cls: `${list.data.classSection.gradeName} / ${list.data.classSection.name}`,
                year: list.data.classSection.yearLabel,
              })}
            </h1>
            <p className="mt-1 text-sm text-fg-muted">
              {list.data.classSection.classTeacher &&
                `${t('students.classList.classTeacher', { name: list.data.classSection.classTeacher })} · `}
              {t('students.classList.count', { count: list.data.items.length })} ·{' '}
              {t('students.classList.printedOn', { date: formatDate(todayIso(), i18n.language) })}
            </p>
          </header>
          {list.data.items.length === 0 ? (
            <p className="text-fg-muted">{t('students.promote.emptyClass')}</p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-left">
                  <th className="border border-border px-2 py-1.5 w-12">{t('students.classList.roll')}</th>
                  <th className="border border-border px-2 py-1.5 w-32">{t('students.admissionNo')}</th>
                  <th className="border border-border px-2 py-1.5">{t('students.student')}</th>
                  {[0, 1, 2, 3, 4].map((i) => (
                    <th key={i} className="border border-border px-2 py-1.5 w-12" aria-label={t('students.classList.blank')} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((s, i) => (
                  <tr key={s.id} className="break-inside-avoid">
                    <td className="tabular border border-border px-2 py-1.5">{s.rollNo ?? i + 1}</td>
                    <td className="tabular border border-border px-2 py-1.5">{s.admissionNo}</td>
                    <td className="border border-border px-2 py-1.5">{s.nameWithInitials ?? s.fullName}</td>
                    {[0, 1, 2, 3, 4].map((k) => (
                      <td key={k} className="border border-border px-2 py-1.5" />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>
      )}
    </main>
  );
}
