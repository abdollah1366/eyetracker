import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiErrorMessage, clinicalReportsApi, connersApi, type ClinicalReportRow } from '../../lib/api';
import { codeLabel, formatDateTime, formatNumber } from '../../lib/format';
import { Button } from '../ui/Button';
import { Card, CardHeader } from '../ui/Card';
import { Input } from '../ui/Input';

const pageSize = 25;
const initialFilters = { kind: '', research_id: '', since: '', before: '' };

export function ClinicalReportsPanel() {
  const [fields, setFields] = useState(initialFilters);
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<ClinicalReportRow[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [registration, setRegistration] = useState<{ error: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const end = filters.before ? new Date(`${filters.before}T00:00:00`) : null;
    if (end) end.setDate(end.getDate() + 1);
    clinicalReportsApi.list({
      kind: filters.kind || undefined,
      research_id: filters.research_id.trim() || undefined,
      since: filters.since ? new Date(`${filters.since}T00:00:00`).toISOString() : undefined,
      before: end?.toISOString(),
      limit: pageSize,
      skip: page * pageSize,
    }).then((result) => {
      if (active) { setRows(result.items); setTotal(result.total); }
    }).catch((err) => { if (active) setError(apiErrorMessage(err)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters, page]);

  const register = async () => {
    if (!file) return;
    setSaving(true);
    setRegistration(null);
    try {
      const form = await connersApi.register(JSON.parse(await file.text()));
      setRegistration({ error: false, message: `فرم «${form.version}» ثبت شد.` });
    } catch (err) {
      setRegistration({ error: true, message: err instanceof SyntaxError ? 'ساختار فایل JSON معتبر نیست.' : apiErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="گزارش‌های پیشرفته" />
        <form className="grid items-end gap-3 md:grid-cols-5" onSubmit={(event) => {
          event.preventDefault();
          setPage(0);
          setFilters({ ...fields });
        }}>
          <label>
            نوع گزارش
            <select className="mt-1 block w-full rounded-lg border border-border bg-surface px-2 py-2"
              value={fields.kind} onChange={(event) => setFields({ ...fields, kind: event.target.value })}>
              <option value="">همه</option>
              <option value="CONNERS">کانرز</option>
              <option value="IVA2">IVA-2 و IVA-CPT</option>
              <option value="EYE_TRACKING">ردیابی چشم</option>
            </select>
          </label>
          <Input label="شناسهٔ مراجع" value={fields.research_id} onChange={(event) => setFields({ ...fields, research_id: event.target.value })} />
          <Input label="از تاریخ" type="date" value={fields.since} onChange={(event) => setFields({ ...fields, since: event.target.value })} />
          <Input label="تا تاریخ" type="date" min={fields.since || undefined} value={fields.before} onChange={(event) => setFields({ ...fields, before: event.target.value })} />
          <Button type="submit">جست‌وجو</Button>
        </form>
        {error ? <p role="alert" className="mt-4 text-error">{error}</p> : loading ? (
          <p className="mt-4">در حال بارگذاری گزارش‌ها…</p>
        ) : (
          <>
            <div className="mt-4 overflow-auto">
              <table className="w-full text-right">
                <thead><tr className="border-b border-border"><th>شناسهٔ مراجع</th><th>نوع</th><th>تاریخ</th><th>نسخه / وضعیت</th><th>گزارش</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr className="border-b border-border" key={`${row.kind}-${row.id}`}>
                      <td className="py-2" dir="auto">{row.research_id}</td>
                      <td>{row.kind === 'EYE_TRACKING' ? 'ردیابی چشم' : codeLabel(row.kind)}</td>
                      <td>{formatDateTime(row.recorded_at)}</td>
                      <td>{codeLabel(row.detail)}</td>
                      <td><Link className="text-primary underline" to={row.kind === 'EYE_TRACKING' ? `/sessions/${row.id}` : `/assessment-reports/${row.id}`}>مشاهده</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <span>{formatNumber(total)} رکورد</span>
              <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>قبلی</Button>
              <Button variant="ghost" disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>بعدی</Button>
            </div>
          </>
        )}
      </Card>
      <Card>
        <CardHeader title="ثبت نسخهٔ مجاز فرم کانرز" subtitle="فایل JSON فرم شامل متن ۲۶ یا ۲۸ سؤال، چهار گزینه به‌ترتیب نمرهٔ ۰ تا ۳ و کلید چهار حیطه است." />
        <input aria-label="فایل فرم کانرز" type="file" accept=".json,application/json" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <Button disabled={!file} loading={saving} onClick={register}>ثبت فرم</Button>
        {registration && <p role={registration.error ? 'alert' : 'status'} className="mt-3">{registration.message}</p>}
      </Card>
    </div>
  );
}
