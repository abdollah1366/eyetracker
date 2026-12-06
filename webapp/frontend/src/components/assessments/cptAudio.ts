import oneUrl from '../../assets/cpt/yek_farsi.mp3?url';
import twoUrl from '../../assets/cpt/do_farsi.mp3?url';

type Digit = 1 | 2;
const AUDIO_WAIT_MS = 4000;

function within<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener('abort', cancel, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

export function createCptAudio() {
  const urls = { 1: oneUrl, 2: twoUrl };
  const elements = { 1: new Audio(oneUrl), 2: new Audio(twoUrl) };
  let context: AudioContext | null = null;
  let source: AudioBufferSourceNode | null = null;
  let generation = 0;
  let controller: AbortController | null = null;

  const stop = () => {
    source?.stop();
    source = null;
    Object.values(elements).forEach((element) => { element.pause(); });
  };

  const dispose = () => {
    generation += 1;
    controller?.abort();
    stop();
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    context = null;
  };

  const prepare = async (): Promise<(digit: Digit) => Promise<void>> => {
    const revision = ++generation;
    controller?.abort();
    const pending = new AbortController();
    controller = pending;
    const signal = pending.signal;

    // Unlock the media fallback in the initiating click, in parallel with Web Audio.
    const nativeReady = Promise.all(Object.values(elements).map(async (element) => {
      element.muted = true;
      await element.play();
      element.pause();
      element.currentTime = 0;
      element.muted = false;
    })).then(() => true, () => false);
    const timeout = window.setTimeout(() => pending.abort(), AUDIO_WAIT_MS);
    try {
      const Constructor = window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) throw new Error('Web Audio unavailable');
      context = new Constructor();
      const audio = context;
      await within(audio.resume(), signal);
      const load = async (digit: Digit) => {
        const response = await fetch(urls[digit], { signal });
        if (!response.ok) throw new Error('Audio download failed');
        return audio.decodeAudioData(await response.arrayBuffer());
      };
      const [one, two] = await within(Promise.all([load(1), load(2)]), signal);
      const buffers = { 1: one, 2: two };
      return async (digit) => {
        stop();
        if (audio.state !== 'running') throw new Error('Audio context inactive');
        const node = audio.createBufferSource();
        node.buffer = buffers[digit];
        node.connect(audio.destination);
        node.onended = () => {
          node.disconnect();
          if (source === node) source = null;
        };
        node.start();
        source = node;
      };
    } catch {
      if (revision !== generation) throw new Error('Audio preparation cancelled');
      const fallback = new AbortController();
      controller = fallback;
      const fallbackTimeout = window.setTimeout(() => fallback.abort(), AUDIO_WAIT_MS);
      try {
        if (!await within(nativeReady, fallback.signal)) throw new Error('Audio playback unavailable');
      } finally {
        window.clearTimeout(fallbackTimeout);
      }
      return async (digit) => {
        stop();
        const element = elements[digit];
        element.currentTime = 0;
        const playback = new AbortController();
        controller = playback;
        const playbackTimeout = window.setTimeout(() => playback.abort(), AUDIO_WAIT_MS);
        try {
          await within(element.play(), playback.signal);
        } catch (error) {
          element.pause();
          throw error;
        } finally {
          window.clearTimeout(playbackTimeout);
        }
      };
    } finally {
      window.clearTimeout(timeout);
    }
  };

  return { prepare, stop, dispose };
}
