import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Activity, ArrowRight, CalendarDays, ClipboardList, FileText, Sparkles, User } from 'lucide-react';
import { asItems, participantsApi } from '../lib/api';
import { assessmentScores, codeLabel, formatDate, formatDateTime, formatDecimal, sexLabel } from '../lib/format';
import type { Assessment, Participant, Session } from '../lib/types';
import { PageHeader } from '../components/ui/PageHeader';
import { Card, CardHeader } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Spinner } from '../components/ui/Spinner';
import { useToast } from '../components/ui/Toast';
import { QualityBadge } from '../components/QualityBadge';
import { ParentRatingScale } from '../components/assessments/ParentRatingScale';
import { useAuth } from '../lib/auth';
import { Modal } from '../components/ui/Modal';
import { ConnersQuestionnaire } from '../components/assessments/ConnersQuestionnaire';
import { IvaCptTest } from '../components/assessments/IvaCptTest';

export function ParticipantDetail() {
  const { id } = useParams<{ id: string }>();
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [cptOpen, setCptOpen] = useState(false);
  const [connersOpen, setConnersOpen] = useState(false);
  const { hasRole } = useAuth();
  const toast = useToast();

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    Promise.allSettled([
      participantsApi.get(id),
      participantsApi.sessions(id),
      participantsApi.assessments(id),
    ]).then(([p, s, a]) => {
      if (!active) return;
      if (p.status === 'fulfilled') setParticipant(p.value);
      if (s.status === 'fulfilled') setSessions(asItems(s.value));
      if (a.status === 'fulfilled') setAssessments(asItems(a.value));
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [id]);

  const reloadAssessments = () => {
    if (!id) return;
    participantsApi.assessments(id).then((res) => setAssessments(asItems(res))).catch(() => undefined);
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner label="در حال بارگذاری" />
      </div>
    );
  }

  if (!participant) {
    return <EmptyState title="داده‌ای ثبت نشده است" description="شرکت‌کننده یافت نشد." />;
  }

  return (
    <div>
      <PageHeader
        eyebrow="نمایه شرکت‌کننده"
        title={`شناسه پژوهشی ${participant.research_id}`}
        subtitle="مشخصات، ارزیابی‌ها و زمان‌بندی جلسات ثبت‌شده"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="accent" leftIcon={<Activity size={17} />} onClick={() => setCptOpen(true)}>
              آزمون دیداری و شنیداری
            </Button>
            {hasRole('admin', 'clinician') && (
              <Button leftIcon={<ClipboardList size={17} />} onClick={() => setConnersOpen(true)}>اجرای کانرز</Button>
            )}
            <Button leftIcon={<Sparkles size={17} />} onClick={() => setScaleOpen(true)}>
              تست والدین (SNAP-IV)
            </Button>
            <Link
              to={`/assessments?participant=${participant.id}`}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:bg-surface-2"
            >
              <ClipboardList size={18} className="flip-rtl" /> ثبت ارزیابی
            </Link>
          </div>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        {/* profile */}
        <Card>
          <CardHeader title="مشخصات" action={<User size={18} className="text-ink-subtle" />} />
          <dl className="space-y-3 text-xs">
            {[
              ['شناسه پژوهشی', participant.research_id, true],
              ['سن', `${participant.age} سال`, true],
              ['سال تولد', String(participant.birth_year), true],
              ['جنسیت', sexLabel(participant.sex), false],
              ['تاریخ عضویت', formatDate(participant.created_at), false],
            ].map(([label, value, numeric]) => (
              <div key={String(label)} className="flex items-center justify-between border-b border-border/50 pb-2 last:border-0">
                <dt className="text-ink-muted">{label}</dt>
                <dd className={`font-bold text-ink ${numeric ? 'nums' : ''}`} dir={numeric ? 'ltr' : undefined}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Badge tone={participant.consent_guardian ? 'success' : 'warning'} dot>
              رضایت سرپرست
            </Badge>
            <Badge tone={participant.consent_assent ? 'success' : 'warning'} dot>
              رضایت کودک
            </Badge>
          </div>
        </Card>

        {/* assessments */}
        <Card className="lg:col-span-2">
          <CardHeader
            title="ارزیابی‌ها"
            subtitle="نتایج ثبت‌شده پرسشنامه والدین، کانرز و IVA-2"
            action={<ClipboardList size={18} className="text-ink-subtle" />}
          />
          {assessments.length === 0 ? (
            <EmptyState compact icon={<FileText size={22} />} title="داده‌ای ثبت نشده است" description="هیچ ارزیابی برای این شرکت‌کننده ثبت نشده است." />
          ) : (
            <div className="space-y-3">
              {assessments.map((a) => {
                const scores = assessmentScores(a);
                const subscales = scores.subscales as
                  | Record<string, { mean: number; severity_fa: string; severity_code: string }>
                  | undefined;
                const isParentRating = a.kind === 'PARENT_RATING' && Boolean(subscales);
                const perModality = scores.per_modality as
                  | Record<string, Record<string, number>>
                  | undefined;
                const isIvaCpt = a.kind === 'IVA2' && Boolean(perModality);
                return (
                  <div key={a.id} className="rounded-xl border border-border/70 bg-surface-2/40 px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-soft text-primary">
                          <FileText size={18} />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-ink">{codeLabel(a.kind)} — {a.version}</p>
                          <p className="text-[11px] text-ink-muted">{formatDate(a.assessed_at)}</p>
                        </div>
                      </div>
                      {!isParentRating && !isIvaCpt ? (
                        <Badge tone="info">{Object.keys(scores).length} شاخص</Badge>
                      ) : null}
                    </div>
                    {isParentRating && subscales ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        {[
                          ['inattention', 'عدم توجه'],
                          ['hyperactivity', 'بیشفعالی'],
                          ['odd', 'نافرمانی'],
                          ['adhd_total', 'مجموع ADHD'],
                        ].map(([key, label]) => {
                          const row = subscales[key];
                          if (!row) return null;
                          const tone = row.severity_code === 'elevated' ? 'error' : row.severity_code === 'borderline' ? 'warning' : 'success';
                          return (
                            <div key={key} className="rounded-lg border border-border/60 bg-surface px-3 py-2">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-semibold text-ink-muted">{label}</span>
                                <Badge tone={tone}>{row.severity_fa}</Badge>
                              </div>
                              <p className="nums mt-1 text-lg font-bold text-ink" dir="ltr">{formatDecimal(row.mean, 2)}</p>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                    {isIvaCpt && perModality ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-3">
                        {(['visual', 'auditory'] as const).map((modality) => {
                          const row = perModality[modality];
                          if (!row) return null;
                          return (
                            <div key={modality} className="rounded-lg border border-border/60 bg-surface px-3 py-2">
                              <p className="text-[10px] font-bold text-ink">
                                {modality === 'visual' ? 'دیداری' : 'شنیداری'}
                              </p>
                              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-ink-muted">
                                <span>اصابت <b className="nums text-ink" dir="ltr">{row.hits}</b></span>
                                <span>خطا <b className="nums text-ink" dir="ltr">{row.false_alarms}</b></span>
                                <span>d' <b className="nums text-ink" dir="ltr">{formatDecimal(row.d_prime ?? 0, 2)}</b></span>
                                <span>RT <b className="nums text-ink" dir="ltr">{formatDecimal(row.mean_hit_rt_ms ?? 0, 0)}</b></span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* sessions timeline */}
      <Card className="mt-5">
        <CardHeader title="زمان‌بندی جلسات" subtitle="تمام جلسات ردیابی چشم این شرکت‌کننده" />
        {sessions.length === 0 ? (
          <EmptyState compact icon={<CalendarDays size={22} />} title="داده‌ای ثبت نشده است" description="هیچ جلسه‌ای برای این شرکت‌کننده ثبت نشده است." />
        ) : (
          <ol className="relative space-y-4 pr-6">
            <span className="absolute right-[9px] top-2 h-[calc(100%-16px)] w-px bg-border" />
            {[...sessions]
              .sort((a, b) => (b.started_at ?? '').localeCompare(a.started_at ?? ''))
              .map((s) => (
                <li key={s.id} className="relative">
                  <span className="absolute -right-6 top-1.5 h-4 w-4 rounded-full border-4 border-canvas bg-primary" />
                  <Link
                    to={`/sessions/${s.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-surface-2/40 px-4 py-3 transition-colors hover:border-primary/40 hover:bg-primary-soft/30"
                  >
                    <div>
                      <p className="nums text-xs font-bold text-ink">جلسهٔ شمارهٔ {s.id}</p>
                      <p className="mt-0.5 text-[11px] text-ink-muted">{formatDateTime(s.started_at)}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <QualityBadge status={s.status} quality={s.quality} />
                      <ArrowRight size={16} className="text-ink-subtle flip-rtl" />
                    </div>
                  </Link>
                </li>
              ))}
          </ol>
        )}
      </Card>

      <Modal open={connersOpen} title="اجرای کانرز والدین" size="lg" onClose={() => setConnersOpen(false)}>
        <ConnersQuestionnaire
          key={participant.id}
          participantId={String(participant.id)}
          assessments={assessments.filter((entry) => entry.participant_id === participant.id)}
          onSaved={(saved) => setAssessments((previous) => [saved, ...previous.filter((entry) => entry.id !== saved.id)])}
        />
      </Modal>

      <ParentRatingScale
        open={scaleOpen}
        participantId={participant.id}
        participantLabel={participant.research_id}
        onClose={() => setScaleOpen(false)}
        onSaved={() => {
          reloadAssessments();
          toast.success('نتیجه پرسشنامه والدین در پرونده مراجع ذخیره شد.');
        }}
      />

      <IvaCptTest
        open={cptOpen}
        participantId={participant.id}
        participantLabel={participant.research_id}
        onClose={() => setCptOpen(false)}
        onSaved={() => {
          reloadAssessments();
          toast.success('نتیجهٔ آزمون دیداری و شنیداری در پروندهٔ مراجع ذخیره شد.');
        }}
      />
    </div>
  );
}
