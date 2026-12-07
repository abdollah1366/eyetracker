import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Headphones, Monitor, Play } from 'lucide-react';
import { apiErrorMessage, cptApi } from '../../lib/api';
import { assessmentScores, formatNumber } from '../../lib/format';
import type { Assessment, CptProtocol, CptTrial, CptTrialResult } from '../../lib/types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Spinner } from '../ui/Spinner';
import { CptResults } from './CptResults';
import { createCptAudio } from './cptAudio';

type Phase = 'intro' | 'preparing' | 'practice' | 'practiceDone' | 'countdown' | 'running' | 'saving' | 'result';
const practiceTrials: CptTrial[] = [
  { index: 0, modality: 'visual', digit: 1 },
  { index: 1, modality: 'visual', digit: 2 },
  { index: 2, modality: 'auditory', digit: 2 },
  { index: 3, modality: 'auditory', digit: 1 },
  { index: 4, modality: 'visual', digit: 2 },
  { index: 5, modality: 'visual', digit: 1 },
  { index: 6, modality: 'auditory', digit: 1 },
  { index: 7, modality: 'auditory', digit: 2 },
];
const PRACTICE_DURATION_MS = 30_000;
const PRACTICE_SLOT_MS = PRACTICE_DURATION_MS / practiceTrials.length;
const PRACTICE_FEEDBACK_MS = 1_250;
type Run = { protocol: CptProtocol; results: CptTrialResult[]; assessedAt: string };
const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export function IvaCptTest({ open, participantId, participantLabel, onClose, onSaved }: {
  open: boolean;
  participantId: number | string;
  participantLabel: string;
  onClose: () => void;
  onSaved: (assessment: Assessment) => void;
}) {
  const [phase, setPhase] = useState<Phase>('intro');
  const [countdown, setCountdown] = useState(3);
  const [trial, setTrial] = useState<CptTrial | null>(null);
  const [showing, setShowing] = useState(false);
  const [total, setTotal] = useState(0);
  const [saved, setSaved] = useState<Assessment | null>(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ correct: boolean; message: string } | null>(null);
  const [practiceScore, setPracticeScore] = useState(0);
  const [practiceStartedAt, setPracticeStartedAt] = useState(0);
  const [practiceSeconds, setPracticeSeconds] = useState(30);

  const runId = useRef(0);
  const runPending = useRef(false);
  const completed = useRef<Run | null>(null);
  const active = useRef<{ result: CptTrialResult; started: number; duration: number } | null>(null);
  const audio = useRef<ReturnType<typeof createCptAudio> | null>(null);
  const practiced = useRef(false);

  const closeAudio = useCallback(() => {
    audio.current?.dispose();
    audio.current = null;
  }, []);

  useEffect(() => {
    if (!open) return;
    setPhase('intro');
    setSaved(null);
    setError('');
    setFeedback(null);
    practiced.current = false;
    return () => {
      runId.current += 1;
      runPending.current = false;
      active.current = null;
      completed.current = null;
      closeAudio();
    };
  }, [open, participantId, closeAudio]);

  const recordResponse = useCallback(() => {
    const window = active.current;
    if (!window) return;
    const elapsed = performance.now() - window.started;
    if (elapsed < 0 || elapsed >= window.duration) return;
    window.result.reaction_ms ??= Math.round(elapsed);
    window.result.response_count = Math.min(window.result.response_count + 1, 50);
  }, []);

  useEffect(() => {
    if (phase !== 'running' && phase !== 'practice') return;
    const handler = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      event.preventDefault();
      if (!event.repeat) recordResponse();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [phase, recordResponse]);

  useEffect(() => {
    if (phase !== 'preparing' && phase !== 'practice' && phase !== 'countdown' && phase !== 'running') return;
    const visibility = () => {
      if (!document.hidden) return;
      runId.current += 1;
      runPending.current = false;
      active.current = null;
      closeAudio();
      setFeedback(null);
      setError('صفحه پنهان شد و اجرا متوقف شد. این مرحله را دوباره شروع کنید.');
      setPhase(practiced.current ? 'practiceDone' : 'intro');
    };
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [phase, closeAudio]);

  useEffect(() => {
    if (phase !== 'practice') return;
    const update = () => {
      const remaining = PRACTICE_DURATION_MS - (performance.now() - practiceStartedAt);
      setPracticeSeconds(Math.max(0, Math.ceil(remaining / 1000)));
    };
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [phase, practiceStartedAt]);

  const submit = async (run: Run, id: number) => {
    setError('');
    setPhase('saving');
    try {
      const assessment = await cptApi.submit(participantId, {
        protocol_version: run.protocol.protocol_version,
        seed: run.protocol.seed,
        results: run.results,
        assessed_at: run.assessedAt,
      });
      if (runId.current !== id) return;
      setSaved(assessment);
      onSaved(assessment);
    } catch (err) {
      if (runId.current === id) setError(apiErrorMessage(err));
    } finally {
      if (runId.current === id) setPhase('result');
    }
  };

  const start = async (practice: boolean) => {
    if (runPending.current || (!practice && !practiced.current)) return;
    runPending.current = true;
    const id = ++runId.current;
    const alive = () => runId.current === id;
    setError('');
    setSaved(null);
    setTrial(null);
    setShowing(false);
    setFeedback(null);
    setPhase('preparing');
    completed.current = null;
    closeAudio();
    const player = createCptAudio();
    audio.current = player;

    try {
      const play = await player.prepare().catch(() => {
        throw new Error('آماده‌سازی صدا موفق نشد. خروجی صدا را بررسی کنید و دوباره روی دکمهٔ شروع بزنید.');
      });
      if (!alive()) return;

      // Training runs locally. Only the main test requests and saves a server protocol.
      const protocol = practice ? null : await cptApi.protocol();
      if (!alive()) return;
      if (protocol && protocol.protocol_version !== 'IVA-CPT-3') {
        throw new Error('بک‌اند را به نسخهٔ آزمون ۱۲ دقیقه‌ای به‌روزرسانی و دوباره اجرا کنید.');
      }
      const trials = protocol?.trials ?? practiceTrials;
      const stimulusDuration = protocol?.stimulus_duration_ms ?? 1000;
      const mainResponseWindow = stimulusDuration + (protocol?.inter_trial_interval_ms ?? 0);
      setTotal(trials.length);
      if (protocol) {
        setPhase('countdown');
        for (let remaining = 3; remaining >= 1; remaining -= 1) {
          setCountdown(remaining);
          await delay(1000);
          if (!alive()) return;
        }
      }
      const runStart = performance.now();
      if (practice) {
        setPracticeStartedAt(runStart);
        setPracticeSeconds(PRACTICE_DURATION_MS / 1000);
      }
      setPhase(practice ? 'practice' : 'running');

      const results: CptTrialResult[] = [];
      let correctCount = 0;
      for (const stimulus of trials) {
        const result = { trial_index: stimulus.index, reaction_ms: null, response_count: 0 };
        results.push(result);
        setTrial(stimulus);
        setShowing(true);
        await nextFrame();
        if (!alive()) return;
        if (stimulus.modality === 'auditory') {
          await play(stimulus.digit).catch(() => {
            throw new Error('پخش محرک شنیداری متوقف شد. خروجی صدا را بررسی کنید و این مرحله را دوباره اجرا کنید.');
          });
        }
        if (!alive()) return;
        const started = performance.now();
        const practiceSlotEnd = runStart + (stimulus.index + 1) * PRACTICE_SLOT_MS;
        const responseEnd = practice ? practiceSlotEnd - PRACTICE_FEEDBACK_MS : runStart + (stimulus.index + 1) * mainResponseWindow;
        active.current = { result, started, duration: Math.max(0, responseEnd - started) };
        await delay(Math.min(stimulusDuration, Math.max(0, responseEnd - started)));
        if (!alive()) return;
        setShowing(false);
        await delay(Math.max(0, responseEnd - performance.now()));
        if (!alive()) return;
        active.current = null;

        if (practice) {
          const correct = (result.response_count > 0) === (stimulus.digit === 1);
          correctCount += Number(correct);
          setFeedback({
            correct,
            message: correct
              ? (stimulus.digit === 1 ? 'درست است. برای یک پاسخ می‌دهیم.' : 'درست است. برای دو صبر می‌کنیم.')
              : (stimulus.digit === 1 ? 'این محرک یک بود. کلید Space را بزنید.' : 'این محرک دو بود. نباید Space را بزنید.'),
          });
          await delay(Math.max(0, practiceSlotEnd - performance.now()));
          if (!alive()) return;
          setFeedback(null);
        }
      }

      if (!protocol) {
        practiced.current = true;
        setPracticeScore(correctCount);
        setPhase('practiceDone');
        return;
      }
      const run = { protocol, results, assessedAt: new Date().toISOString() };
      completed.current = run;
      await submit(run, id);
    } catch (err) {
      if (alive()) {
        active.current = null;
        setError(err instanceof Error && !('response' in err) ? err.message : apiErrorMessage(err));
        setPhase(practiced.current ? 'practiceDone' : 'intro');
      }
    } finally {
      if (alive()) {
        closeAudio();
        runPending.current = false;
      }
    }
  };

  const close = () => {
    if (phase !== 'saving') onClose();
  };

  return (
    <Modal open={open} onClose={close} title="آزمون عملکرد پیوستهٔ دیداری و شنیداری" description={participantLabel} size="lg">
      {error && <p role="alert" className="mb-4 rounded-lg bg-error-soft p-3 text-error">{error}</p>}
      {phase === 'intro' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-primary/25 bg-primary-soft/40 p-4">
            <p className="font-bold">اگر ۱ را دیدید یا «یک» را شنیدید، کلید Space را بزنید.</p>
            <p className="mt-2">اگر ۲ را دیدید یا «دو» را شنیدید، صبر کنید.</p>
            <p className="mt-2 text-sm text-ink-muted">اول ۳۰ ثانیه تمرین می‌کنید. سپس آزمون ۱۲ دقیقه‌ای با ترکیب محرک‌های دیداری و شنیداری شروع می‌شود.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border p-4"><Monitor className="mb-2 text-primary" size={20} /><p>دیداری: رقم روی صفحه ظاهر می‌شود.</p></div>
            <div className="rounded-xl border border-border p-4"><Headphones className="mb-2 text-accent" size={20} /><p>شنیداری: واژهٔ «یک» یا «دو» پخش می‌شود.</p></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button leftIcon={<Play size={16} />} onClick={() => void start(true)}>شروع تمرین ۳۰ ثانیه‌ای</Button>
          </div>
        </div>
      )}
      {(phase === 'preparing' || phase === 'saving') && (
        <div className="grid min-h-64 place-items-center">
          <Spinner label={phase === 'preparing' ? 'در حال آماده‌سازی صدا و محرک‌ها…' : 'در حال ذخیرهٔ نتیجه…'} />
        </div>
      )}
      {phase === 'countdown' && (
        <div className="grid min-h-64 place-items-center">
          <p>آماده باشید</p>
          <strong className="text-6xl text-primary">{formatNumber(countdown)}</strong>
        </div>
      )}
      {(phase === 'practice' || phase === 'running') && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-sm text-ink-muted">
            <span>{phase === 'practice' ? 'تمرین · ' : ''}{trial?.modality === 'auditory' ? 'بخش شنیداری' : 'بخش دیداری'}</span>
            <span>{phase === 'practice'
              ? `${formatNumber(practiceSeconds)} ثانیه باقی‌مانده`
              : `${formatNumber((trial?.index ?? -1) + 1)} از ${formatNumber(total)}`}</span>
          </div>
          <div data-testid="cpt-stimulus" className="grid min-h-64 select-none place-items-center rounded-xl border border-border bg-surface-2/30">
            {feedback ? (
              <p role="status" className={`p-4 text-center text-lg font-bold ${feedback.correct ? 'text-success' : 'text-error'}`}>{feedback.message}</p>
            ) : showing && trial?.modality === 'visual' ? (
              <span className="text-9xl font-bold text-ink">{formatNumber(trial.digit)}</span>
            ) : trial?.modality === 'auditory' ? (
              <Headphones className="text-ink-subtle" size={48} aria-label="بخش شنیداری" />
            ) : <span className="text-4xl text-ink-subtle">+</span>}
          </div>
          <p className="text-center text-sm text-ink-muted">
            برای ۱ <kbd className="rounded border border-border px-2 py-1 font-semibold">Space</kbd> را بزنید. برای ۲ صبر کنید.
          </p>
        </div>
      )}
      {phase === 'practiceDone' && (
        <div className="space-y-4">
          <p>تمرین تمام شد. {formatNumber(practiceScore)} از {formatNumber(practiceTrials.length)} پاسخ درست بود.</p>
          <p className="text-sm text-ink-muted">پاسخ‌های تمرین در پرونده ثبت نمی‌شوند.</p>
          <div className="flex flex-wrap gap-2">
            <Button leftIcon={<Play size={16} />} onClick={() => void start(false)}>شروع آزمون اصلی</Button>
            <Button variant="secondary" onClick={() => void start(true)}>تکرار تمرین</Button>
          </div>
        </div>
      )}
      {phase === 'result' && (
        <div className="space-y-4">
          {saved && (
            <>
              <p role="status" className="text-success">نتیجه در پروندهٔ مراجع ذخیره شد.</p>
              <CptResults scores={assessmentScores(saved)} />
              <Link className="text-primary underline" to={`/assessment-reports/${saved.id}`}>مشاهده و چاپ گزارش</Link>
            </>
          )}
          {!saved && completed.current && (
            <Button onClick={() => completed.current && void submit(completed.current, runId.current)}>تلاش دوباره برای ذخیره</Button>
          )}
          {saved && <Button variant="secondary" onClick={() => { practiced.current = false; setPhase('intro'); }}>اجرای آزمون جدید</Button>}
        </div>
      )}
    </Modal>
  );
}
