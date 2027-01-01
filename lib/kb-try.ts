/**
 * Trial switches for Ask's box on the phone (Kirby, 2026-12-31). With iOS's
 * suggestion bar up, a tap on the box while it holds the caret slides the
 * page up ~12pt and back; Today's field, which has no bar, never moves.
 * Turning autocorrect off fixes it, but Kirby wants autocorrect kept, so these
 * try the attributes that leave it on, one at a time, on a real phone:
 * `?kbtry=1..7` picks one for this browser, `?kbtry=0` turns it off.
 * Temporary: the winner becomes the box's own attribute and this goes.
 */
const KEY = 'dsul.kbtry';

export type KbTry = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function readKbTry(): KbTry {
  if (typeof window === 'undefined') return 0;
  try {
    const q = new URLSearchParams(window.location.search).get('kbtry');
    if (q && /^[1-7]$/.test(q)) localStorage.setItem(KEY, q);
    if (q === '0') localStorage.removeItem(KEY);
    const v = Number(localStorage.getItem(KEY));
    return v >= 1 && v <= 7 ? (v as KbTry) : 0;
  } catch {
    return 0;
  }
}

/** The attributes each trial puts on the box, autocorrect left on in all. */
export function kbTryAttrs(mode: KbTry): Record<string, string> {
  switch (mode) {
    case 1:
      // iOS's grey inline predictions (Safari 18+).
      return { writingsuggestions: 'false' };
    case 2:
      // AutoFill's guess at what the box is for.
      return { autocomplete: 'off' };
    case 3:
      return { spellcheck: 'false' };
    case 4:
      return { writingsuggestions: 'false', autocomplete: 'off', spellcheck: 'false' };
    case 6:
      // The control: autocorrect off, as Today's field has it, to prove the
      // suggestion bar is the cause before anything else is weighed.
      return { autocorrect: 'off', spellcheck: 'false' };
    // 7 is Today's field, not this box: autocorrect ON there
    // (components/sidebar/omnibar.tsx), the control the other way round.
    // 5 is no attribute: the field sits higher over the keyboard instead
    // (app/globals.css, html[data-kbtry='5']).
    default:
      return {};
  }
}

/**
 * Trial 5 (Kirby, 2027-01-01): Ask's open field sits 28pt over the keyboard
 * instead of 8, in case iOS scrolls only a field that close to its suggestion
 * bar. Marked on <html> for the stylesheet.
 */
export function markKbTry(mode: KbTry): void {
  if (typeof document === 'undefined') return;
  if (mode === 5) document.documentElement.dataset.kbtry = '5';
  else delete document.documentElement.dataset.kbtry;
}
