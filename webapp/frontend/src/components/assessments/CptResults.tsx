import { formatNumber, formatPercent } from '../../lib/format';

const metrics = [
  { title: 'پاسخ درست به ۱', key: 'hits' },
  { title: 'پاسخ‌های جاافتاده به ۱', key: 'misses' },
  { title: 'پاسخ اشتباه به ۲', key: 'false_alarms' },
  { title: 'خودداری درست از پاسخ به ۲', key: 'correct_rejections' },
  { title: 'نسبت پاسخ درست به ۱', key: 'hit_rate', percent: true },
  { title: 'نسبت پاسخ اشتباه به ۲', key: 'false_alarm_rate', percent: true },
  { title: 'میانگین زمان واکنش درست (میلی‌ثانیه)', key: 'mean_hit_rt_ms', minHits: 1 },
  { title: 'پراکندگی زمان واکنش درست (میلی‌ثانیه)', key: 'rt_sd_ms', minHits: 2 },
  { title: 'دفعات محرک با بیش از یک کلیک', key: 'multiple_responses' },
] as const;

export function CptResults({ scores }: { scores: Record<string, unknown> }) {
  const modalities = scores.per_modality as Record<string, Record<string, number>> | undefined;
  return (
    <div className="space-y-3">
      <table className="w-full border-collapse text-right text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="py-2">شاخص خام عملکرد</th>
            <th scope="col">شنیداری</th>
            <th scope="col">دیداری</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.key} className="border-b border-border">
              <th scope="row" className="py-2 pl-4 font-normal">{metric.title}</th>
              {(['auditory', 'visual'] as const).map((modality) => {
                const group = modalities?.[modality];
                const value = 'minHits' in metric && (group?.hits ?? 0) < metric.minHits
                  ? undefined
                  : group?.[metric.key];
                return <td key={modality}>{'percent' in metric ? formatPercent(value) : formatNumber(value)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm text-ink-muted">نتایج به‌صورت خام گزارش می‌شوند. تفسیر عملکرد بر عهدهٔ درمانگر است.</p>
    </div>
  );
}
