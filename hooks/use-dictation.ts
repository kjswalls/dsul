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
 * words arrive, so what was already typed stays in front. It stops on its own
 * after a pause, on `stop()`, or when the component goes away.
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

const noSubscribe = () => () => {};

export function useDictation(onText: (text: string) => void) {
  // False on the server and the first client render, so they agree.
  const supported = useSyncExternalStore(
    noSubscribe,
    () => recognitionCtor() !== null,
    () => false,
  );
  const [listening, setListening] = useState(false);
  const recRef = useRef<RecognitionLike | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  });

  const stop = useCallback(() => {
    recRef.current?.stop();
  }, []);

  /** Stops and drops whatever is still on its way (a send took the text). */
  const cancel = useCallback(() => {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    rec.abort();
    setListening(false);
  }, []);

  const start = useCallback((base: string) => {
    const Ctor = recognitionCtor();
    if (!Ctor || recRef.current) return;
    const rec = new Ctor();
    rec.lang = typeof navigator !== 'undefined' ? navigator.language : 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    let finalText = '';
    rec.onresult = (e) => {
      if (recRef.current !== rec) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      onTextRef.current(joinDictation(base, finalText + interim));
    };
    const done = () => {
      if (recRef.current === rec) recRef.current = null;
      setListening(false);
    };
    rec.onend = done;
    rec.onerror = done;
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      done();
    }
  }, []);

  useEffect(
    () => () => {
      recRef.current?.abort();
      recRef.current = null;
    },
    [],
  );

  return { supported, listening, start, stop, cancel };
}
