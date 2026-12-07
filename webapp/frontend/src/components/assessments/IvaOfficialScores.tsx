import { useState } from 'react';
import { assessmentsApi, apiErrorMessage } from '../../lib/api';
import { formatNumber, fromPersianDigits } from '../../lib/format';
import { Button } from '../ui/Button';

const channels = [['auditory', 'شنیداری'], ['visual', 'دیداری'], ['overall', 'ترکیبی']] as const;
const standardized = [
  'Attention Quotient – توجه کلی', 'Response Control Quotient – کنترل پاسخ',
  'Sustained Attention – توجه پایدار', 'Vigilance – گوش‌به‌زنگی',
  'Focus – تمرکز', 'Speed – سرعت پردازش', 'Prudence – بازداری پاسخ',
  'Consistency – ثبات پاسخ', 'Stamina – استقامت', 'Comprehension – درک دستورالعمل',
  'Persistence – پشتکار', 'Sensory/Motor – حسی‌حرکتی', 'Acuity – دقت توجه',
  'Dependability – قابلیت اتکا', 'Elasticity – انعطاف‌پذیری', 'Reliability – قابلیت اطمینان',
  'Steadiness – پایداری', 'Swiftness – سرعت پاسخ‌دهی',
  'Fine Motor Hyperactivity – بیش‌فعالی حرکتی ظریف', 'Hyperactive Events – رخدادهای بیش‌فعالی',
];
const raw = [
  'Vigilance (%)', 'Focus (%)', 'Speed (ms)', 'Prudence (%)', 'Consistency (%)',
  'Stamina (%)', 'Comprehension (%)', 'Persistence (%)', 'Sensory/Motor (ms)',
];
type Values = Record<string, Record<string, number>>;
const sections = [
  { key: 'standard_scores', title: 'نمرات استاندارد و شاخص‌های گزارش', metrics: standardized, columns: channels },
  { key: 'raw_scores', title: 'مقادیر خام گزارش رسمی', metrics: raw, columns: channels.slice(0, 2) },
] as const;

export function IvaOfficialEditor({ participantId, onSaved }: { participantId: string; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const scores: Record<string, string | Values> = { instrument: 'IVA2_EXTERNAL' };
    let entered = 0;
    setSaved(false);
    setError('');
    for (const section of sections) {
      const group: Values = {};
      for (const label of section.metrics) {
        for (const [channel] of section.columns) {
          const value = values[`${section.key}:${label}:${channel}`]?.trim();
          if (!value) continue;
          const number = Number(fromPersianDigits(value).replace('٫', '.'));
          if (!Number.isFinite(number) || number < 0) {
            setError('برای هر شاخص، نمرهٔ عددی و نامنفی وارد کنید.');
            return;
          }
          (group[label] ??= {})[channel] = number;
          entered += 1;
        }
      }
      scores[section.key] = group;
    }
    if (!entered) {
      setError('حداقل یک نمره از گزارش رسمی وارد کنید.');
      return;
    }
    setSaving(true);
    try {
      await assessmentsApi.create(participantId, {
        kind: 'IVA2', version: 'IVA-2 · External report', scores,
        assessed_at: new Date().toISOString(),
      });
      setValues({});
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return <details className="mt-5 rounded-xl border border-border p-4">
    <summary className="cursor-pointer font-semibold">ثبت نمره‌های گزارش رسمی IVA‑2</summary>
    <p className="my-3 text-sm">فقط نمره‌های درج‌شده در گزارش رسمی را وارد کنید. خانه‌های بدون نمره را خالی بگذارید.</p>
    <fieldset disabled={saving}>
      {sections.map((section) => <div key={section.key} className="overflow-auto">
        <h3 className="my-2 font-semibold">{section.title}</h3>
        <table className="w-full text-right text-sm">
          <thead><tr><th>شاخص</th>{section.columns.map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead>
          <tbody>{section.metrics.map((label) => <tr key={label}>
            <th scope="row" className="font-normal">{label}</th>
            {section.columns.map(([key, title]) => {
              const id = `${section.key}:${label}:${key}`;
              return <td key={key}><input aria-label={`${section.title} ${label} ${title}`}
                className="m-1 w-20 rounded border border-border bg-surface p-1" inputMode="decimal" dir="ltr"
                value={values[id] ?? ''} onChange={(event) => setValues({ ...values, [id]: event.target.value })} /></td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>)}
      <Button className="mt-3" loading={saving} onClick={() => void save()}>ذخیرهٔ گزارش رسمی</Button>
      {error && <p role="alert" className="mt-2 text-error">{error}</p>}
      {saved && <p role="status" className="mt-2 text-success">گزارش رسمی ذخیره شد.</p>}
    </fieldset>
  </details>;
}

export function IvaOfficialReport({ scores }: { scores: Record<string, unknown> }) {
  return <div className="space-y-4">
    <p>منبع نمرات، گزارش رسمی واردشده توسط درمانگر است.</p>
    {sections.map((section) => {
      const group = scores[section.key] as Values | undefined;
      const labels = section.metrics.filter((label) => group?.[label]);
      return labels.length > 0 && <div key={section.key}>
        <h3 className="my-2 font-semibold">{section.title}</h3>
        <table className="w-full border-collapse text-right">
          <thead><tr className="border-b border-border"><th>شاخص</th>{section.columns.map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead>
          <tbody>{labels.map((label) => <tr key={label} className="border-b border-border">
            <th scope="row" className="py-2 font-normal">{label}</th>
            {section.columns.map(([key]) => <td key={key}>{formatNumber(group?.[label]?.[key])}</td>)}
          </tr>)}</tbody>
        </table>
      </div>;
    })}
  </div>;
}
