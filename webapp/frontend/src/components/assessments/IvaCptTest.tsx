import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Headphones, Monitor, Play, Volume2 } from 'lucide-react';
import { apiErrorMessage, cptApi } from '../../lib/api';
import { assessmentScores, formatNumber } from '../../lib/format';
import type { Assessment, CptProtocol, CptTrial, CptTrialResult } from '../../lib/types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Spinner } from '../ui/Spinner';
import { CptResults } from './CptResults';

type Phase = 'intro' | 'preparing' | 'countdown' | 'running' | 'saving' | 'result';
type Digit = CptTrial['digit'];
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
  const [checkingAudio, setCheckingAudio] = useState(false);

  const runId = useRef(0);
  const runPending = useRef(false);
  const completed = useRef<Run | null>(null);
  const active = useRef<{ result: CptTrialResult; started: number; duration: number } | null>(null);
  const context = useRef<AudioContext | null>(null);
  const clips = useRef<Promise<Record<Digit, AudioBuffer>> | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);

  const stopSound = useCallback(() => {
    source.current?.stop();
    source.current = null;
  }, []);

  useEffect(() => {
    if (!open) return;
    setPhase('intro');
    setSaved(null);
    setError('');
    setCheckingAudio(false);
    return () => {
      runId.current += 1;
      runPending.current = false;
      active.current = null;
      completed.current = null;
      stopSound();
      void context.current?.close();
      context.current = null;
      clips.current = null;
    };
  }, [open, participantId, stopSound]);

  const prepareAudio = async () => {
    if (!context.current) context.current = new AudioContext();
    const audio = context.current;
    await audio.resume();
    clips.current ??= Promise.all(
      ([1, 2] as const).map(async (digit) => {
        const response = await fetch(`${import.meta.env.BASE_URL}audio/cpt/${digit}.wav`);
        if (!response.ok) throw new Error('فایل صوتی دریافت نشد.');
        return audio.decodeAudioData(await response.arrayBuffer());
      }),
    ).then(([one, two]) => ({ 1: one, 2: two })).catch((err) => {
      if (context.current === audio) clips.current = null;
      throw err;
    });
    return { audio, buffers: await clips.current };
  };

  const play = (audio: AudioContext, buffer: AudioBuffer) => {
    stopSound();
    const node = audio.createBufferSource();
    node.buffer = buffer;
    node.connect(audio.destination);
    node.onended = () => {
      if (source.current === node) source.current = null;
      node.disconnect();
    };
    node.start();
    source.current = node;
  };

  const preview = async (digit: Digit) => {
    const id = runId.current;
    setCheckingAudio(true);
    setError('');
    try {
      const { audio, buffers } = await prepareAudio();
      if (runId.current === id) play(audio, buffers[digit]);
    } catch {
      if (runId.current === id) setError('صدا در دسترس نیست. خروجی صدا و دسترسی مرورگر را بررسی کنید.');
    } finally {
      if (runId.current === id) setCheckingAudio(false);
    }
  };

  const recordResponse = useCallback(() => {
    const window = active.current;
    if (!window) return;
    const elapsed = performance.now() - window.started;
    if (elapsed < 0 || elapsed >= window.duration) return;
    window.result.reaction_ms ??= Math.round(elapsed);
    window.result.response_count = Math.min(window.result.response_count + 1, 50);
  }, []);

  useEffect(() => {
    if (phase !== 'running') return;
    const handler = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      event.preventDefault();
      if (!event.repeat) recordResponse();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [phase, recordResponse]);

  useEffect(() => {
    if (phase !== 'countdown' && phase !== 'running') return;
    const visibility = () => {
      if (!document.hidden) return;
      runId.current += 1;
      runPending.current = false;
      active.current = null;
      stopSound();
      setError('صفحه هنگام آزمون پنهان شد. برای ثبت نتیجه، آزمون را از ابتدا اجرا کنید.');
      setPhase('intro');
    };
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [phase, stopSound]);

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

  const start = async () => {
    if (runPending.current) return;
    runPending.current = true;
    const id = ++runId.current;
    const alive = () => runId.current === id;
    setError('');
    setSaved(null);
    setTrial(null);
    setShowing(false);
    setPhase('preparing');
    completed.current = null;
    let sound: Awaited<ReturnType<typeof prepareAudio>>;
    try {
      sound = await prepareAudio();
    } catch {
      if (alive()) {
        runPending.current = false;
        setError('آزمون بدون فایل‌های صوتی آغاز نمی‌شود. ابتدا صدای یک و دو را آزمایش کنید.');
        setPhase('intro');
      }
      return;
    }
    if (!alive()) return;
    try {
      const protocol = await cptApi.protocol();
      if (!alive()) return;
      setTotal(protocol.total_trials);
      setPhase('countdown');
      for (let remaining = 3; remaining >= 1; remaining -= 1) {
        setCountdown(remaining);
        await delay(1000);
        if (!alive()) return;
      }
      setPhase('running');

      const results: CptTrialResult[] = [];
      const duration = protocol.stimulus_duration_ms + protocol.inter_trial_interval_ms;
      for (const stimulus of protocol.trials) {
        const result = { trial_index: stimulus.index, reaction_ms: null, response_count: 0 };
        results.push(result);
        setTrial(stimulus);
        setShowing(true);
        await nextFrame();
        if (!alive()) return;
        const started = performance.now();
        if (stimulus.modality === 'auditory') play(sound.audio, sound.buffers[stimulus.digit]);
        active.current = { result, started, duration };
        await delay(protocol.stimulus_duration_ms);
        if (!alive()) return;
        setShowing(false);
        await delay(Math.max(0, duration - (performance.now() - started)));
        if (!alive()) return;
        active.current = null;
      }
      const run = { protocol, results, assessedAt: new Date().toISOString() };
      completed.current = run;
      await submit(run, id);
    } catch (err) {
      if (alive()) {
        active.current = null;
        stopSound();
        setError(apiErrorMessage(err));
        setPhase('intro');
      }
    } finally {
      if (alive()) runPending.current = false;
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
            <p className="font-bold">اگر ۱ را دیدید یا «یک» را شنیدید، کلیک کنید.</p>
            <p className="mt-2">اگر ۲ را دیدید یا «دو» را شنیدید، صبر کنید.</p>
            <p className="mt-2 text-sm text-ink-muted">برای پاسخ روی دکمهٔ «پاسخ» کلیک کنید یا کلید فاصله را بزنید.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border p-4"><Monitor className="mb-2 text-primary" size={20} /><p>دیداری: رقم روی صفحه ظاهر می‌شود.</p></div>
            <div className="rounded-xl border border-border p-4"><Headphones className="mb-2 text-accent" size={20} /><p>شنیداری: واژهٔ «یک» یا «دو» پخش می‌شود.</p></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={checkingAudio} leftIcon={<Volume2 size={16} />} onClick={() => void preview(1)}>پخش نمونهٔ «یک»</Button>
            <Button variant="secondary" disabled={checkingAudio} leftIcon={<Volume2 size={16} />} onClick={() => void preview(2)}>پخش نمونهٔ «دو»</Button>
            <Button disabled={checkingAudio} leftIcon={<Play size={16} />} onClick={() => void start()}>شروع آزمون</Button>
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
      {phase === 'running' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-sm text-ink-muted">
            <span>{trial?.modality === 'auditory' ? 'بخش شنیداری' : 'بخش دیداری'}</span>
            <span>{formatNumber((trial?.index ?? -1) + 1)} از {formatNumber(total)}</span>
          </div>
          <div data-testid="cpt-stimulus" className="grid min-h-64 select-none place-items-center rounded-xl border border-border bg-surface-2/30">
            {showing && trial?.modality === 'visual' ? (
              <span className="text-9xl font-bold text-ink">{formatNumber(trial.digit)}</span>
            ) : trial?.modality === 'auditory' ? (
              <Headphones className="text-ink-subtle" size={48} aria-label="بخش شنیداری" />
            ) : <span className="text-4xl text-ink-subtle">+</span>}
          </div>
          <button type="button" className="mx-auto block h-16 w-full max-w-sm rounded-xl bg-primary text-lg font-bold text-white"
            onPointerDown={(event) => {
              if (event.button !== 0 || !event.isPrimary) return;
              event.preventDefault();
              recordResponse();
            }}
            onClick={(event) => { if (event.detail === 0) recordResponse(); }}>
            پاسخ
          </button>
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
          {saved && <Button variant="secondary" onClick={() => setPhase('intro')}>اجرای آزمون جدید</Button>}
        </div>
      )}
    </Modal>
  );
}
