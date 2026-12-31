'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * Speak into a field (Kirby, 2026-12-16: 'the Ask input on mobile has a mic
 * button'). The browser's own speech recognition, so nothing new leaves the
 * device through dsul: Safari and Chrome do the listening, under their own
 * microphone prompt. A browser without it reports `supported: false` and the
 * key stays hidden (the keyboard's own dictation still works there).
 *
 * `start(base)` listens and calls `onText(base + what was heard so far)` as the
 * words arrive, so what was already typed stays in front. It listens through
 * pauses until it is told to stop (Kirby, 2026-12-31): browsers end a session
 * by themselves after some quiet, so one that ends unasked is started again.
 * `stop()` keeps the words, `discard()` puts back what was typed before, and
 * `cancel()` drops only what is still on its way. It also stops when the page
 * is hidden, after QUIET_LIMIT_MS with nothing heard, or when the component
 * goes away, so the microphone is never left open behind someone's back.
 */

interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface SpeechEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechResultLike>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechEventLike) => void) | null;
  onspeechstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Joins what was typed and what was heard with one space between. */
export function joinDictation(base: string, heard: string): string {
  const said = heard.trim();
  if (!said) return base;
  if (!base.trim()) return said;
  return /\s$/.test(base) ? base + said : `${base} ${said}`;
}

/** Nothing heard for this long: it stops by itself, the words kept. */
export const QUIET_LIMIT_MS = 60_000;
/** Sessions in a row that may end at once with nothing heard before it gives up. */
const MAX_EMPTY_ENDS = 3;
const SHORT_SESSION_MS = 1000;
/** Errors another session would only repeat; the rest (no-speech, aborted) are ordinary. */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported']);

/** What a dictation has so far: the words typed before it, and what it heard. */
export interface Heard {
  base: string;
  text: string;
}

const noSubscribe = () => () => {};

export function useDictation(onText: (text: string) => void, onFail?: (error: string) => void) {
  // False on the server and the first client render, so they agree.
  const supported = useSyncExternalStore(
    noSubscribe,
    () => recognitionCtor() !== null,
    () => false,
  );
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState<Heard>({ base: '', text: '' });
  /** When speech was last heard (performance.now), for the bars (components/ai/voice-field.tsx). */
  const heardAt = useRef(-Infinity);
  const recRef = useRef<RecognitionLike | null>(null);
  const baseRef = useRef('');
  /** Told to stop: the session's last words still land, and it is not started again. */
  const stoppingRef = useRef(false);
  const quietRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbacks = useRef({ onText, onFail });
  useEffect(() => {
    callbacks.current = { onText, onFail };
  });

  const stop = useCallback(() => {
    if (!recRef.current) return;
    stoppingRef.current = true;
    if (quietRef.current) clearTimeout(quietRef.current);
    setListening(false);
    recRef.current.stop();
  }, []);

  const cancel = useCallback(() => {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    if (quietRef.current) clearTimeout(quietRef.current);
    rec.abort();
    setListening(false);
  }, []);

  const discard = useCallback(() => {
    if (!recRef.current) return;
    cancel();
    callbacks.current.onText(baseRef.current);
  }, [cancel]);

  const start = useCallback(
    (base: string) => {
      const Ctor = recognitionCtor();
      if (!Ctor) return;
      // A stopped session still finishing: what it had is already in `base`.
      if (recRef.current) {
        if (!stoppingRef.current) return;
        cancel();
      }
      baseRef.current = base;
      stoppingRef.current = false;
      heardAt.current = -Infinity;
      setHeard({ base, text: '' });
      setListening(true);

      // What earlier sessions of this dictation heard.
      let before = '';
      let emptyEnds = 0;

      const armQuiet = () => {
        if (quietRef.current) clearTimeout(quietRef.current);
        quietRef.current = setTimeout(stop, QUIET_LIMIT_MS);
      };

      const listen = () => {
        const rec = new Ctor();
        rec.lang = navigator.language || 'en-US';
        // Chrome on Android repeats a continuous session's finished words in
        // every later result, so there each phrase is a session of its own.
        rec.continuous = !/Android/i.test(navigator.userAgent);
        rec.interimResults = true;
        const startedAt = performance.now();
        let session = '';
        let fatal = false;
        rec.onspeechstart = () => {
          heardAt.current = performance.now();
        };
        rec.onresult = (e) => {
          if (recRef.current !== rec) return;
          // Rebuilt from every result each time: a finished phrase is still
          // in the list, so nothing is counted twice or lost.
          let now = '';
          for (let i = 0; i < e.results.length; i++) now = joinDictation(now, e.results[i][0].transcript);
          if (now === session) return;
          session = now;
          const text = joinDictation(before, session);
          if (!stoppingRef.current) {
            heardAt.current = performance.now();
            armQuiet();
          }
          setHeard({ base, text });
          callbacks.current.onText(joinDictation(base, text));
        };
        rec.onerror = (e) => {
          if (recRef.current !== rec || !FATAL.has(e.error ?? '')) return;
          fatal = true;
          callbacks.current.onFail?.(e.error ?? '');
        };
        rec.onend = () => {
          if (recRef.current !== rec) return;
          recRef.current = null;
          before = joinDictation(before, session);
          emptyEnds = !session && performance.now() - startedAt < SHORT_SESSION_MS ? emptyEnds + 1 : 0;
          if (!stoppingRef.current && !fatal && emptyEnds < MAX_EMPTY_ENDS) {
            listen();
            return;
          }
          if (quietRef.current) clearTimeout(quietRef.current);
          setListening(false);
        };
        recRef.current = rec;
        try {
          rec.start();
        } catch {
          recRef.current = null;
          if (quietRef.current) clearTimeout(quietRef.current);
          setListening(false);
        }
      };

      armQuiet();
      listen();
    },
    [cancel, stop],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      if (quietRef.current) clearTimeout(quietRef.current);
      const rec = recRef.current;
      recRef.current = null;
      rec?.abort();
    };
  }, [stop]);

  return { supported, listening, heard, heardAt, start, stop, cancel, discard };
}
