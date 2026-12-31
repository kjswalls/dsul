'use client';

import { X } from 'lucide-react';

/** Every key here is pressed beside the caret, never instead of it. */
const keep = {
  onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
  onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
};

/**
 * The `/` at the end of an empty omnibar field (Kirby's B, 2026-12-31): says
 * commands exist, and opens them. It types the `/` for you, which on a phone is
 * otherwise behind the 123 keyboard. On the phone it is a key like the +, and
 * the open field shows CommandsChip in its place (app/globals.css,
 * [data-m-slash]).
 */
export function SlashKey({ phone, onPress }: { phone: boolean; onPress: () => void }) {
  return phone ? (
    <button
      type="button"
      data-testid="omnibar-slash-key"
      data-m-slash=""
      aria-label="Commands"
      {...keep}
      onClick={onPress}
      className="flex size-[var(--m-field-key,36px)] flex-none items-center justify-center rounded-[var(--m-field-key-radius,9px)] bg-surface-3 text-[16px] font-medium text-foreground"
    >
      <span aria-hidden>/</span>
    </button>
  ) : (
    <button
      type="button"
      data-testid="omnibar-slash-key"
      aria-label="Commands"
      {...keep}
      onClick={onPress}
      className="-mr-2 flex flex-none items-center gap-1.5 self-stretch pl-2 text-xs text-muted-foreground/70 hover:text-foreground"
    >
      <span aria-hidden className="grid size-[18px] place-items-center rounded-[5px] bg-surface-3 text-2xs font-medium text-foreground">
        /
      </span>
      {/* The narrowest sidebar keeps the placeholder whole and drops the word. */}
      <span aria-hidden className="hidden @min-[300px]:inline">commands</span>
    </button>
  );
}

/**
 * The open phone field's Commands chip (Kirby's C, 2026-12-31), beside the
 * chip that says where an add lands and moving as it does: the glyph spins in
 * with a small overshoot, the word fades, the width eases. `on` while the field
 * holds a command (the / turns into a ×, and a tap clears it), `away` while it
 * holds ordinary words, which a / in front would turn into something else.
 */
export function CommandsChip({ state, onPress }: { state: 'idle' | 'on' | 'away'; onPress: () => void }) {
  const on = state === 'on';
  return (
    <span className="m-cmd-fold" data-away={state === 'away' ? '' : undefined} inert={state === 'away'}>
      <button
        type="button"
        data-testid="omnibar-commands-chip"
        className="m-field-chip m-cmd-chip"
        aria-label={on ? 'Close commands' : 'Commands'}
        aria-pressed={on}
        {...keep}
        onClick={onPress}
      >
        {/* Keyed, so each change replays the spin; opening the field does too. */}
        <span key={on ? 'x' : 'slash'} data-chip-in="glyph" className="inline-grid size-[14px] flex-none place-items-center">
          {on ? <X className="size-[14px]" aria-hidden /> : <span aria-hidden className="text-[15px] leading-none">/</span>}
        </span>
        <span data-chip-in="word" className="m-cmd-word">
          <span>Commands</span>
        </span>
      </button>
    </span>
  );
}
