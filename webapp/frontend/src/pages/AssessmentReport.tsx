import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiErrorMessage, clinicalReportsApi, participantsApi } from '../lib/api';
import { assessmentScores, codeLabel, formatDate, formatNumber, isConnersQuestionnaire } from '../lib/format';
import type { Assessment, Participant } from '../lib/types';
import { Button } from '../components/ui/Button';

const cptLabels: Record<string, string> = {
  hits: 'پاسخ‌های درست',
  false_alarms: 'پاسخ‌های اشتباه به محرک غیرهدف',
  hit_rate: 'نسبت پاسخ‌های درست',
  false_alarm_rate: 'نسبت پاسخ‌های اشتباه',
  d_prime: 'شاخص تمایز',
  mean_hit_rt_ms: 'میانگین زمان واکنش درست (میلی‌ثانیه)',
  rt_sd_ms: 'انحراف معیار زمان واکنش (میلی‌ثانیه)',
};

function scoreEntries(value: unknown): [string, string | number][] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value).filter(
    (entry): entry is [string, string | number] => typeof entry[1] === 'number' || typeof entry[1] === 'string',
  );
}

export function AssessmentReport() {
  const { id } = useParams();
  const [data, setData] = useState<{ assessment: Assessment; participant: Participant } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!id) return;
    let active = true;
    setData(null);
    setError('');
    clinicalReportsApi.assessment(id).then(async (assessment) => {
      const participant = await participantsApi.get(assessment.participant_id);
      if (active) setData({ assessment, participant });
    }).catch((err) => { if (active) setError(apiErrorMessage(err)); });
    return () => { active = false; };
  }, [id]);

  if (error) return <p role="alert" className="p-6 text-error">{error}</p>;
  if (!data) return <p className="p-6">در حال بارگذاری گزارش…</p>;
  const { assessment, participant } = data;
  const scores = assessmentScores(assessment);
  const conners = isConnersQuestionnaire(scores);
  const caregiverDomains = conners && scores.caregiver_domains && typeof scores.caregiver_domains === 'object'
    ? Object.entries(scores.caregiver_domains) : [];
  const cpt = scores.instrument === 'IVA-CPT';
  const rows = scoreEntries(conners ? scores.domains : cpt ? scores.overall : scores);
  const caregiverTotals = scoreEntries(scores.caregiver_totals);
  return (
    <main dir="rtl" className="mx-auto max-w-3xl p-6 text-ink print:max-w-none print:p-0 print:text-black">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <Link className="text-primary underline" to={`/assessments?participant=${participant.id}`}>بازگشت به ارزیابی‌ها</Link>
        <Button onClick={() => window.print()}>چاپ گزارش</Button>
      </div>
      <h1 className="text-2xl font-bold">گزارش {cpt ? 'آزمون عملکرد پیوستهٔ پژوهشی (IVA-CPT)' : codeLabel(assessment.kind)}</h1>
      <dl className="my-5 grid gap-2 sm:grid-cols-2">
        <div><dt>شناسهٔ مراجع</dt><dd dir="auto">{participant.research_id}</dd></div>
        <div><dt>تاریخ ارزیابی</dt><dd>{formatDate(assessment.assessed_at ?? assessment.created_at)}</dd></div>
        <div><dt>نسخهٔ فرم یا آزمون</dt><dd dir="auto">{assessment.version ?? '—'}</dd></div>
        {conners && <div><dt>پاسخ‌دهندگان</dt><dd>{caregiverDomains.map(([role]) => role === 'father' ? 'پدر' : 'مادر').join(' و ')}</dd></div>}
      </dl>
      {conners && <p className="mb-3">نمرهٔ خام هر حیطه برای یک مراقب، بر اساس پاسخ همان مراقب است. با دو پاسخ‌دهنده، ستون نتیجه میانگین نمره‌های پدر و مادر را نشان می‌دهد.</p>}
      <table className="w-full border-collapse text-right">
        <thead><tr className="border-b border-border">
          <th className="py-2">{conners ? 'حیطه' : 'شاخص'}</th>
          {caregiverDomains.length === 2 && caregiverDomains.map(([role]) => <th key={role}>{role === 'father' ? 'پدر' : 'مادر'}</th>)}
          <th>نتیجه</th>
        </tr></thead>
        <tbody>
          {rows.map(([name, value]) => <tr key={name} className="border-b border-border">
            <th scope="row" className="py-2 font-normal">{cptLabels[name] ?? name}</th>
            {caregiverDomains.length === 2 && caregiverDomains.map(([role, domain]) => {
              const score = scoreEntries(domain).find(([key]) => key === name)?.[1];
              return <td key={role}>{typeof score === 'number' ? formatNumber(score) : '—'}</td>;
            })}
            <td>{typeof value === 'number' ? formatNumber(value) : value}</td>
          </tr>)}
          {conners && typeof scores.raw_total === 'number' && (
            <tr className="border-b border-border">
              <th scope="row" className="py-2">مجموع نمرهٔ خام</th>
              {caregiverDomains.length === 2 && caregiverDomains.map(([role]) => {
                const total = caregiverTotals.find(([key]) => key === role)?.[1];
                return <td key={role}>{typeof total === 'number' ? formatNumber(total) : '—'}</td>;
              })}
              <td>{formatNumber(scores.raw_total)}</td>
            </tr>
          )}
        </tbody>
      </table>
      {!rows.length && <p className="my-4">نمره‌ای برای نمایش در این گزارش ثبت نشده است.</p>}
      <p className="mt-6">{conners ? 'این گزارش نمره‌های خام را نشان می‌دهد. ' : ''}تفسیر نتیجه بر عهدهٔ درمانگر و با توجه به سایر یافته‌هاست.</p>
    </main>
  );
}
