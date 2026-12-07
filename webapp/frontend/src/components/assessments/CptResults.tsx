import { formatNumber, formatPercent } from '../../lib/format';

const metrics = [
  { title: 'پاسخ درست به ۱', key: 'hits' },
  { title: 'پاسخ‌های جاافتاده به ۱', key: 'misses' },
  { title: 'پاسخ اشتباه به ۲', key: 'false_alarms' },
  { title: 'خودداری درست از پاسخ به ۲', key: 'correct_rejections' },
  { title: 'دقت کل (پاسخ درست به ۱ و خودداری درست برای ۲)', key: 'accuracy', percent: true },
  { title: 'درصد بازداری درست برای ۲', key: 'inhibition_rate', percent: true },
  { title: 'تمایز هدف از غیرهدف (d′)', key: 'd_prime' },
  { title: 'میانهٔ زمان واکنش درست (میلی‌ثانیه)', key: 'median_hit_rt_ms', minHits: 1 },
  { title: 'ضریب تغییرات زمان واکنش', key: 'rt_cv', percent: true, minHits: 2 },
  { title: 'تغییر میانگین زمان واکنش از ابتدا تا انتها (میلی‌ثانیه)', key: 'mean_rt_change_ms' },
  { title: 'نسبت پاسخ درست به ۱', key: 'hit_rate', percent: true },
  { title: 'نسبت پاسخ اشتباه به ۲', key: 'false_alarm_rate', percent: true },
  { title: 'میانگین زمان واکنش درست (میلی‌ثانیه)', key: 'mean_hit_rt_ms', minHits: 1 },
  { title: 'پراکندگی زمان واکنش درست (میلی‌ثانیه)', key: 'rt_sd_ms', minHits: 2 },
  { title: 'محرک‌هایی با بیش از یک پاسخ', key: 'multiple_responses' },
] as const;

export function CptResults({ scores }: { scores: Record<string, unknown> }) {
  type Measures = Record<string, number>;
  const modalities = scores.per_modality as Record<string, Measures> | undefined;
  const overall = scores.overall as Measures | undefined;
  const periods = scores.periods as { overall: Measures; per_modality: Record<string, Measures> }[] | undefined;
  return (
    <div className="space-y-3">
      <table className="w-full border-collapse text-right text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-2">شاخص خام عملکرد</th>
            <th scope="col">شنیداری</th>
            <th scope="col">دیداری</th>
            <th scope="col">ترکیبی</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.key} className="border-b border-border">
              <th scope="row" className="py-2 pl-4 font-normal">{metric.title}</th>
              {(['auditory', 'visual', 'overall'] as const).map((modality) => {
                const group = modality === 'overall' ? overall : modalities?.[modality];
                const value = 'minHits' in metric && (group?.hits ?? 0) < metric.minHits
                  ? undefined
                  : group?.[metric.key];
                return <td key={modality}>{'percent' in metric ? formatPercent(value) : formatNumber(value)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {Boolean(periods?.length) && (
        <div>
          <h3 className="my-3 font-semibold">توجه پایدار و ثبات عملکرد در بازه‌های دو دقیقه‌ای</h3>
          <table className="w-full border-collapse text-right text-sm">
            <thead><tr className="border-b border-border">
              <th scope="col">دقیقه</th><th scope="col">دقت شنیداری</th><th scope="col">دقت دیداری</th>
              <th scope="col">دقت کل</th><th scope="col">میانگین واکنش کل (ms)</th><th scope="col">پراکندگی واکنش کل (ms)</th>
            </tr></thead>
            <tbody>{periods?.map((period, index) => (
              <tr className="border-b border-border" key={index}>
                <th scope="row" className="py-2">{formatNumber(index * 2)} تا {formatNumber((index + 1) * 2)}</th>
                <td>{formatPercent(period.per_modality.auditory.accuracy)}</td>
                <td>{formatPercent(period.per_modality.visual.accuracy)}</td>
                <td>{formatPercent(period.overall.accuracy)}</td>
                <td>{period.overall.hits ? formatNumber(period.overall.mean_hit_rt_ms) : '—'}</td>
                <td>{period.overall.hits > 1 ? formatNumber(period.overall.rt_sd_ms) : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-ink-muted">نتایج به‌صورت خام گزارش می‌شوند. تفسیر عملکرد بر عهدهٔ درمانگر است.</p>
    </div>
  );
}
