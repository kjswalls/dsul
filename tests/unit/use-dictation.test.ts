import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIET_LIMIT_MS, joinDictation, useDictation } from '@/hooks/use-dictation';
import { voiceLevel } from '@/components/ai/voice-field';

describe('joinDictation', () => {
  it('puts what was heard after what was typed, one space between', () => {
    expect(joinDictation('', ' hello ')).toBe('hello');
    expect(joinDictation('move', 'gym')).toBe('move gym');
    expect(joinDictation('move ', 'gym')).toBe('move gym');
    expect(joinDictation('move', '  ')).toBe('move');
  });
});

class FakeRecognition {
  static all: FakeRecognition[] = [];
  static get last() {
    return FakeRecognition.all[FakeRecognition.all.length - 1];
  }
  onresult: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  aborted = false;
  constructor() {
    FakeRecognition.all.push(this);
  }
  start() {}
  /** Real ones answer later: the test calls `onend` itself. */
  stop() {}
  abort() {
    this.aborted = true;
  }
  say(...phrases: string[]) {
    act(() => this.onresult!({ results: phrases.map((p) => ({ isFinal: true, 0: { transcript: p } })) }));
  }
  end() {
    act(() => this.onend!());
  }
}

describe('useDictation', () => {
  const w = window as unknown as { webkitSpeechRecognition?: unknown };
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecognition.all = [];
    w.webkitSpeechRecognition = FakeRecognition;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete w.webkitSpeechRecognition;
  });
  const setup = (base = '') => {
    const onText = vi.fn();
    const onFail = vi.fn();
    const hook = renderHook(() => useDictation(onText, onFail));
    act(() => hook.result.current.start(base));
    return { onText, onFail, result: hook.result };
  };

  it('listens on through a pause: a session that ends unasked is started again, its words kept', () => {
    const { onText, result } = setup('note:');
    FakeRecognition.last.say('move gym');
    FakeRecognition.last.end();
    expect(FakeRecognition.all).toHaveLength(2);
    expect(result.current.listening).toBe(true);
    FakeRecognition.last.say('to Friday');
    expect(onText).toHaveBeenLastCalledWith('note: move gym to Friday');
    expect(result.current.heard).toEqual({ base: 'note:', text: 'move gym to Friday' });
  });

  it('counts every phrase of a session once', () => {
    const { onText } = setup();
    FakeRecognition.last.say('move gym');
    FakeRecognition.last.say('move gym', 'and call Mom');
    expect(onText).toHaveBeenLastCalledWith('move gym and call Mom');
  });

  it('stop shows at once, and the last words still land', () => {
    const { onText, result } = setup();
    FakeRecognition.last.say('call');
    act(() => result.current.stop());
    expect(result.current.listening).toBe(false);
    FakeRecognition.last.say('call Mom.');
    expect(onText).toHaveBeenLastCalledWith('call Mom.');
    FakeRecognition.last.end();
    expect(FakeRecognition.all).toHaveLength(1);
  });

  it('discard puts back what was typed, and nothing late lands', () => {
    const { onText, result } = setup('typed');
    FakeRecognition.last.say('spoken');
    act(() => result.current.discard());
    expect(onText).toHaveBeenLastCalledWith('typed');
    expect(FakeRecognition.last.aborted).toBe(true);
    onText.mockClear();
    FakeRecognition.last.say('spoken late');
    expect(onText).not.toHaveBeenCalled();
  });

  it('gives up on a refused microphone, and says so', () => {
    const { onFail, result } = setup();
    act(() => FakeRecognition.last.onerror!({ error: 'not-allowed' }));
    FakeRecognition.last.end();
    expect(onFail).toHaveBeenCalledWith('not-allowed');
    expect(result.current.listening).toBe(false);
    expect(FakeRecognition.all).toHaveLength(1);
  });

  it('does not spin on a browser that ends every session at once', () => {
    const { result } = setup();
    for (let i = 0; i < 3; i++) FakeRecognition.last.end();
    expect(FakeRecognition.all).toHaveLength(3);
    expect(result.current.listening).toBe(false);
  });

  it('closes the microphone after a minute of nothing', () => {
    const { result } = setup();
    act(() => vi.advanceTimersByTime(QUIET_LIMIT_MS));
    expect(result.current.listening).toBe(false);
  });
});

describe('voiceLevel', () => {
  it('rests as dots when nothing was heard lately, and swells while words arrive', () => {
    expect(voiceLevel(3, Infinity)).toBeLessThan(0.1);
    expect(voiceLevel(3, 1)).toBeLessThan(0.1);
    for (let t = 0; t < 5; t += 0.1) {
      expect(voiceLevel(t, 0)).toBeGreaterThan(0.04);
      expect(voiceLevel(t, 0)).toBeLessThanOrEqual(1);
    }
  });
});
