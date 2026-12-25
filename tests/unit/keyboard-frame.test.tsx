/**
 * The phone field and the keyboard (Kirby, 2026-12-21). A real iPhone
 * keyboard can't be opened from a test, so these fake the browser's side of
 * it: a visual viewport that shrinks when "the keyboard" is up, and the focus
 * events a tap on the field sends. Each test is one behaviour Kirby asked for.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, cleanup } from '@testing-library/react';
import { useKeyboardFrame, KEYBOARD_WAIT_MS, KEYBOARD_RECHECK_MS, FIELD_SETTLE_MS, DODGE_PX, DODGE_KEY, type KeyboardFrame } from '@/hooks/use-keyboard-frame';

const SCREEN = 844;
const KEYBOARD = 336;

class FakeViewport extends EventTarget {
  height = SCREEN;
  scale = 1;
  offsetTop = 0;
}

let vv: FakeViewport;
/** What the hook last answered, read off the probe's marks. */
function now(): KeyboardFrame {
  const el = document.querySelector<HTMLElement>('[data-testid="probe"]')!;
  const h = el.dataset.height;
  return { height: h ? Number(h) : null, keyboard: el.dataset.keyboard === 'true' };
}
let scrollTo: ReturnType<typeof vi.fn>;

function Probe() {
  const f = useKeyboardFrame();
  return (
    <div data-testid="probe" data-height={f.height ?? ''} data-keyboard={String(f.keyboard)}>
      <input data-testid="field" />
      <input data-testid="other" />
      <button data-testid="key">key</button>
    </div>
  );
}

/** The keyboard finishes rising (or falling): the viewport says so. */
function keyboard(up: boolean, height = KEYBOARD) {
  act(() => {
    vv.height = up ? SCREEN - height : SCREEN;
    vv.dispatchEvent(new Event('resize'));
  });
}

function field(id = 'field') {
  return document.querySelector<HTMLInputElement>(`[data-testid="${id}"]`)!;
}

beforeEach(() => {
  vi.useFakeTimers();
  vv = new FakeViewport();
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: SCREEN });
  Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 });
  Object.defineProperty(window, 'scrollX', { configurable: true, writable: true, value: 0 });
  scrollTo = vi.fn(() => {
    (window as { scrollY: number }).scrollY = 0;
  });
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  window.matchMedia = vi.fn((q: string) => ({
    matches: q.includes('coarse'),
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  render(<Probe />);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the phone field and the keyboard', () => {
  it('fills the screen with no keyboard', () => {
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it('sits on top of the keyboard once it is up', () => {
    act(() => field().focus());
    keyboard(true);
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it('rises with the keyboard on the next focus, not after it', () => {
    act(() => field().focus());
    keyboard(true);
    act(() => field().blur());
    keyboard(false);
    expect(now().height).toBeNull();
    // The next tap: the frame takes the last keyboard's height at once,
    // before the viewport has reported anything.
    act(() => field().focus());
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it("corrects a guess to the keyboard that actually came up", () => {
    act(() => field().focus());
    keyboard(true);
    act(() => field().blur());
    keyboard(false);
    act(() => field().focus());
    keyboard(true, KEYBOARD + 44); // a taller keyboard this time (emoji, a bar)
    expect(now().height).toBe(SCREEN - KEYBOARD - 44);
  });

  it('lets a guess go when no keyboard follows (a hardware keyboard)', () => {
    act(() => field().focus());
    keyboard(true);
    act(() => field().blur());
    keyboard(false);
    act(() => field().focus());
    expect(now().keyboard).toBe(true);
    act(() => {
      vi.advanceTimersByTime(KEYBOARD_WAIT_MS + 10);
    });
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it('lets a guess go when focus leaves before any keyboard came', () => {
    act(() => field().focus());
    keyboard(true);
    act(() => field().blur());
    keyboard(false);
    act(() => field().focus());
    expect(now().keyboard).toBe(true);
    act(() => field('key').focus());
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it("ends typing when the keyboard's own dismiss key drops it", () => {
    act(() => field().focus());
    keyboard(true);
    expect(document.activeElement).toBe(field());
    // The blue dismiss key: the keyboard goes, no blur is sent.
    keyboard(false);
    expect(document.activeElement).not.toBe(field());
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it('comes back up after a dismiss, with a fresh focus to follow', () => {
    act(() => field().focus());
    keyboard(true);
    keyboard(false);
    const focusins: Event[] = [];
    document.addEventListener('focusin', (e) => focusins.push(e));
    act(() => field().focus());
    expect(focusins).toHaveLength(1);
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it('keeps the keyboard frame moving between two fields', () => {
    act(() => field().focus());
    keyboard(true);
    act(() => field('other').focus());
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it('goes back down with the field when typing ends', () => {
    act(() => field().focus());
    keyboard(true);
    act(() => field('key').focus());
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it('never leaves the window scrolled', () => {
    act(() => field().focus());
    act(() => {
      (window as { scrollY: number }).scrollY = 120; // iOS scrolls the field into view
      window.dispatchEvent(new Event('scroll'));
    });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    expect(window.scrollY).toBe(0);
    act(() => {
      (window as { scrollY: number }).scrollY = 80;
      vv.dispatchEvent(new Event('scroll'));
    });
    expect(window.scrollY).toBe(0);
  });

  it("takes Safari's bar for a bar, not a keyboard", () => {
    keyboard(true, 90);
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it('takes a pinch for a pinch, not a keyboard', () => {
    act(() => {
      vv.scale = 1.25;
      vv.height = SCREEN / 1.25;
      vv.dispatchEvent(new Event('resize'));
    });
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  // Kirby, 2026-12-22 (Edge): "sometimes the input is hidden when you focus it".
  it('finds a keyboard when the browser shrinks its layout viewport with it', () => {
    act(() => field().focus());
    act(() => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: SCREEN - KEYBOARD + 40 });
      vv.height = SCREEN - KEYBOARD;
      vv.dispatchEvent(new Event('resize'));
    });
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it('finds a keyboard whose viewport resize never came, by asking again', () => {
    act(() => field().focus());
    // The viewport shrank, but said nothing.
    vv.height = SCREEN - KEYBOARD;
    act(() => vi.advanceTimersByTime(KEYBOARD_RECHECK_MS[0]));
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it('still finds a keyboard that comes after the guess was let go', () => {
    act(() => field().focus());
    keyboard(true);
    keyboard(false);
    // Blurred by the dismiss; tap the field again.
    act(() => field().focus());
    act(() => vi.advanceTimersByTime(KEYBOARD_WAIT_MS + 1));
    expect(now()).toEqual({ height: null, keyboard: false });
    vv.height = SCREEN - KEYBOARD;
    act(() => vi.advanceTimersByTime(KEYBOARD_RECHECK_MS[3]));
    expect(now()).toEqual({ height: SCREEN - KEYBOARD, keyboard: true });
  });

  it('takes no browser bar unfolding at rest for a keyboard', () => {
    // The page had the whole screen (Edge's bar folded), then the bar came
    // back: the layout viewport shrinks with it, below the tallest seen.
    act(() => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: SCREEN - 140 });
      vv.height = SCREEN - 140;
      vv.dispatchEvent(new Event('resize'));
    });
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  // Kirby, 2026-12-24: the dismiss looked jerky. The field settles as the
  // keyboard starts down, not after it has gone.
  it('settles as soon as the keyboard is on its way down, and stays down', () => {
    act(() => field().focus());
    keyboard(true);
    keyboard(true, 150);
    expect(now()).toEqual({ height: null, keyboard: false });
    expect(document.activeElement).not.toBe(field());
    keyboard(true, 130);
    expect(now()).toEqual({ height: null, keyboard: false });
    keyboard(false);
    expect(now()).toEqual({ height: null, keyboard: false });
  });

  it('keeps the frame for a keyboard that only changes a little (a suggestion bar)', () => {
    act(() => field().focus());
    keyboard(true);
    keyboard(true, KEYBOARD - 44);
    expect(now()).toEqual({ height: SCREEN - KEYBOARD + 44, keyboard: true });
  });

  it('marks the growing field as settling when it loses the caret, briefly', () => {
    const grow = document.createElement('div');
    grow.setAttribute('data-m-grow', 'fixed');
    const input = document.createElement('input');
    grow.appendChild(input);
    document.body.appendChild(grow);
    act(() => input.focus());
    act(() => input.blur());
    expect(grow.hasAttribute('data-m-settle')).toBe(true);
    act(() => vi.advanceTimersByTime(FIELD_SETTLE_MS));
    expect(grow.hasAttribute('data-m-settle')).toBe(false);
    grow.remove();
  });
});

describe('no frame held without a caret (Kirby, 2026-12-25)', () => {
  it('lets the frame go when the field loses the caret, whatever the viewport still says', () => {
    act(() => field().focus());
    keyboard(true);
    expect(now().keyboard).toBe(true);
    act(() => field().blur());
    // The viewport never reports the keyboard going (or lags): a viewport
    // event of any kind must not raise the frame again.
    act(() => vv.dispatchEvent(new Event('resize')));
    expect(now()).toEqual({ height: null, keyboard: false });
  });
});

describe('the page never drops as the keyboard opens (Kirby, 2026-12-25)', () => {
  beforeEach(() => localStorage.setItem(DODGE_KEY, '1'));
  afterEach(() => localStorage.removeItem(DODGE_KEY));
  it('stays off in a browser that never asked for it', () => {
    localStorage.removeItem(DODGE_KEY);
    const ground = document.createElement('div');
    ground.className = 'mobile-ground';
    const ta = document.createElement('textarea');
    ground.append(ta);
    document.body.append(ground);
    const ev = new Event('touchend', { bubbles: true, cancelable: true });
    act(() => {
      ta.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
    act(() => ta.focus());
    expect(ta.style.transform).toBe('');
    ground.remove();
  });
  function shellField() {
    const ground = document.createElement('div');
    ground.className = 'mobile-ground';
    const ta = document.createElement('textarea');
    ground.append(ta);
    document.body.append(ground);
    return { ground, ta };
  }
  function tap(el: HTMLElement) {
    const ev = new Event('touchend', { bubbles: true, cancelable: true });
    act(() => {
      el.dispatchEvent(ev);
    });
    return ev;
  }

  it('focuses a tapped field itself, lifted out of view for the frame WebKit decides in', () => {
    const { ground, ta } = shellField();
    let liftedAtFocus = '';
    ta.addEventListener('focus', () => (liftedAtFocus = ta.style.transform));
    const ev = tap(ta);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(ta);
    expect(liftedAtFocus).toBe(`translateY(-${DODGE_PX}px)`);
    act(() => vi.advanceTimersByTime(32));
    expect(ta.style.transform).toBe('');
    ground.remove();
  });

  it('lifts a field focused some other way too (the keyboard’s next key)', () => {
    const { ground, ta } = shellField();
    act(() => ta.focus());
    expect(ta.style.transform).toBe(`translateY(-${DODGE_PX}px)`);
    act(() => vi.advanceTimersByTime(32));
    expect(ta.style.transform).toBe('');
    ground.remove();
  });

  it("in mode 2 leaves the tap to the browser and lifts only in the focus event", () => {
    localStorage.setItem(DODGE_KEY, '2');
    const { ground, ta } = shellField();
    expect(tap(ta).defaultPrevented).toBe(false);
    act(() => ta.focus());
    expect(ta.style.transform).toBe(`translateY(-${DODGE_PX}px)`);
    act(() => vi.advanceTimersByTime(32));
    expect(ta.style.transform).toBe('');
    ground.remove();
  });

  it('leaves alone a field outside the phone shell, one already focused, and a checkbox', () => {
    const outside = document.createElement('textarea');
    document.body.append(outside);
    expect(tap(outside).defaultPrevented).toBe(false);
    const { ground, ta } = shellField();
    act(() => ta.focus());
    act(() => vi.advanceTimersByTime(32));
    expect(tap(ta).defaultPrevented).toBe(false);
    const box = document.createElement('input');
    box.type = 'checkbox';
    ground.append(box);
    expect(tap(box).defaultPrevented).toBe(false);
    outside.remove();
    ground.remove();
  });
});
