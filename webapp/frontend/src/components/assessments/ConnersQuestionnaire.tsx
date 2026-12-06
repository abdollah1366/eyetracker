import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiErrorMessage, connersApi, type ConnersForm } from '../../lib/api';
import { assessmentScores, formatDate, formatNumber, isConnersQuestionnaire } from '../../lib/format';
import type { Assessment } from '../../lib/types';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';

export function ConnersQuestionnaire({ participantId, assessments, onSaved }: {
  participantId: string;
  assessments: Assessment[];
  onSaved: (assessment: Assessment) => void;
}) {
  const [forms, setForms] = useState<ConnersForm[] | null>(null);
  const [version, setVersion] = useState('');
  const [round, setRound] = useState('');
  const [caregiver, setCaregiver] = useState<'father' | 'mother'>('father');
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<number | string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    connersApi.forms().then((items) => {
      if (!active) return;
      setForms(items);
      setVersion(items[0]?.version ?? '');
    }).catch((err) => { if (active) setError(apiErrorMessage(err)); });
    return () => { active = false; };
  }, []);

  const attempts = assessments.filter((entry) => isConnersQuestionnaire(assessmentScores(entry)));
  const existing = attempts.find((entry) => String(entry.id) === round);
  const form = forms?.find((item) => item.version === (existing?.version ?? version));
  const responses = existing ? assessmentScores(existing).responses : null;
  const alreadySubmitted = typeof responses === 'object' && responses !== null && caregiver in responses;
  const selectClass = 'mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2';

  const submit = async () => {
    if (!form || Object.keys(answers).length !== form.questions.length || alreadySubmitted) return;
    setSaving(true);
    setError('');
    try {
      const result = await connersApi.submit(participantId, {
        version: form.version,
        caregiver,
        assessment_id: existing ? Number(existing.id) : undefined,
        answers: form.questions.map((_, index) => answers[index]),
      });
      setSaved(result.id);
      setRound(String(result.id));
      setCaregiver(caregiver === 'father' ? 'mother' : 'father');
      setAnswers({});
      onSaved(result);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader title={form ? `کانرز والدین، فرم ${formatNumber(form.questions.length)} سؤالی` : "کانرز والدین"} subtitle="برای افزودن پاسخ مراقب دوم، همان نوبت ارزیابی را انتخاب کنید." />
      {error && <p role="alert" className="mb-3 text-error">{error}</p>}
      {forms?.length === 0 && <p>مدیر سامانه باید فرم مجاز و کلید نمره‌گذاری را در بخش مدیریت ثبت کند.</p>}
      {saved !== null && (
        <p role="status" className="mb-4">
          پاسخ‌ها ذخیره شد. <Link className="text-primary underline" to={`/assessment-reports/${saved}`}>مشاهده و چاپ گزارش</Link>
        </p>
      )}
      {form && (
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <fieldset disabled={saving}>
            <div className="grid gap-3 md:grid-cols-3">
              <label>
                نوبت ارزیابی
                <select className={selectClass} value={round} onChange={(event) => { setRound(event.target.value); setAnswers({}); setSaved(null); }}>
                  <option value="">نوبت جدید</option>
                  {attempts.map((entry) => <option key={entry.id} value={entry.id}>{formatDate(entry.assessed_at)} · {entry.version} · {formatNumber(Number(entry.id))}</option>)}
                </select>
              </label>
              <label>
                نسخهٔ فرم
                <select className={selectClass} value={form.version} disabled={Boolean(existing)} onChange={(event) => { setVersion(event.target.value); setAnswers({}); }}>
                  {forms?.map((item) => <option key={item.version}>{item.version}</option>)}
                </select>
              </label>
              <label>
                پاسخ‌دهنده
                <select className={selectClass} value={caregiver} onChange={(event) => { setCaregiver(event.target.value === 'mother' ? 'mother' : 'father'); setAnswers({}); }}>
                  <option value="father">پدر</option>
                  <option value="mother">مادر</option>
                </select>
              </label>
            </div>
            {alreadySubmitted ? <p className="mt-4">پاسخ این مراقب برای این نوبت ثبت شده است.</p> : (
              <>
                {form.instructions && <p className="mt-4 text-sm">{form.instructions}</p>}
                <div className="my-4 space-y-3">
                  {form.questions.map((question, index) => (
                    <fieldset key={index} className="rounded-lg border border-border p-3">
                      <legend className="px-1 font-semibold">{formatNumber(index + 1)}. {question}</legend>
                      <div className="flex flex-wrap gap-x-5 gap-y-2">
                        {form.options.map((option, value) => (
                          <label key={option} className="flex items-center gap-2">
                            <input type="radio" name={`conners-${index}`} value={value} required checked={answers[index] === value}
                              onChange={() => setAnswers((previous) => ({ ...previous, [index]: value }))} />
                            {option}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </div>
                <Button type="submit" loading={saving} disabled={Object.keys(answers).length !== form.questions.length}>
                  ثبت پاسخ‌ها ({formatNumber(Object.keys(answers).length)} از {formatNumber(form.questions.length)})
                </Button>
              </>
            )}
          </fieldset>
        </form>
      )}
    </Card>
  );
}
