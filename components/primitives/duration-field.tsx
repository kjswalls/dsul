'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import { Timer } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MAX_DURATION_MINUTES, isDurationInRange, parseDurationInput } from '@/lib/item-edit';
import { formatDurationLong } from '@/components/primitives/pills';

/** ↑ ↓ move a length by this much; Shift moves it by NUDGE_BIG. */
const NUDGE = 5;
const NUDGE_BIG = 15;

/** What the field shows for a length when an arrow key writes it back: "50", "1h 20". */
function typedForm(minutes: number): string {
  if (minutes < 60) return String(minutes);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}` : `${h}h`;
}

/**
 * Type any length: the boxed field at the top of a Duration picker (the Time
 * chip's, the project time block's). Reads "50", "1h 20", "1.5h", "1:40"
 * (`parseDurationInput`), and sets it on Enter through `onSet`, which is the
 * caller's write and close. Nothing is written while typing, so a half-typed
 * "6" on the way to "60" never reaches the grid.
 *
 * Under it, one quiet line: the current length at rest, what the typed words
 * read as once they parse, else how to write one. The ↵ at the end of the box
 * is faint until Enter would work, so it doubles as "understood".
 *
 * ↑ and ↓ nudge by 5 minutes, Shift by 15, from what is typed or else the
 * current length. Enter belongs to this field: the popover it sits in already
 * stops keys from reaching the dialog's own Enter-to-save.
 */
export function DurationField({
  current,
  onSet,
  testId,
  autoFocus,
  className,
}: {
  /** The length set now, in minutes, for the resting hint. */
  current?: number;
  onSet: (minutes: number) => void;
  testId?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const [text, setText] = useState('');
  const hintId = useId();
  const parsed = parseDurationInput(text);
  const ready = isDurationInRange(parsed);

  let hint: string;
  let bad = false;
  if (!text.trim()) {
    hint = current ? `Now ${formatDurationLong(current)}` : 'Minutes, or hours and minutes';
  } else if (parsed === null) {
    hint = 'Try 50, 1h 20 or 1:40';
    bad = true;
  } else if (!ready) {
    hint = parsed < 1 ? 'At least 1 minute' : 'Up to 24 hours';
    bad = true;
  } else {
    hint = `${formatDurationLong(parsed)} · Enter to set`;
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (ready) {
        onSet(parsed);
        setText('');
      }
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = e.shiftKey ? NUDGE_BIG : NUDGE;
      const from = ready ? parsed : (current ?? 0);
      const next = e.key === 'ArrowUp' ? from + step : from - step;
      setText(typedForm(Math.min(MAX_DURATION_MINUTES, Math.max(1, next))));
    }
  };

  return (
    <div className={cn('px-2 pt-0.5', className)}>
      <label
        className={cn(
          'field bg-surface-3 flex h-[38px] cursor-text items-center gap-2 border pr-2 pl-[11px]',
          bad && 'border-destructive/60'
        )}
      >
        <Timer className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus={autoFocus}
          placeholder="Type a length, like 1h 20"
          aria-label="Duration"
          aria-describedby={hintId}
          aria-invalid={bad || undefined}
          autoComplete="off"
          spellCheck={false}
          data-testid={testId}
          data-sub-input
          className="placeholder:text-muted-foreground/70 -mx-1 min-w-0 flex-1 bg-transparent px-1 text-sm outline-none"
        />
        <kbd
          aria-hidden
          data-ready={ready || undefined}
          className={cn(
            'border-border shrink-0 rounded border px-1 font-sans text-(length:--text-2xs) leading-4 transition-opacity',
            ready ? 'text-foreground opacity-100' : 'text-muted-foreground opacity-45'
          )}
        >
          ↵
        </kbd>
      </label>
      <p
        id={hintId}
        aria-live="polite"
        data-testid={testId ? `${testId}-hint` : undefined}
        className={cn('px-1 pt-[7px] pb-3 text-[11.5px] leading-4', bad ? 'text-destructive' : 'text-muted-foreground')}
      >
        {hint}
      </p>
    </div>
  );
}
