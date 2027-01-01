'use client';

import { useLayoutEffect, type RefObject } from 'react';
import { typedLength, type TypedName } from '@/lib/commands/names';

/**
 * A command's typed name, leading its row in "/" mode (Kirby, 2027-01-01).
 * Ink at rest; once something is typed, only the letters typed so far stay ink.
 */
export function CommandName({ name, query }: { name: string | undefined; query: string }) {
  if (!name) return null;
  const typed = typedLength(name, query);
  const rest = query ? 'text-muted-foreground' : 'text-foreground';
  return (
    <span
      data-testid="omnibar-command-name"
      // A column, so the descriptions line up. A longer name (a custom type's)
      // pushes its own row only.
      className="max-w-[50%] min-w-[5.75rem] shrink-0 truncate font-mono text-[0.9em] leading-tight font-medium"
    >
      <span className={typed ? 'text-foreground' : rest}>/{name.slice(0, typed)}</span>
      <span className={rest}>{name.slice(typed)}</span>
    </span>
  );
}

let canvas: CanvasRenderingContext2D | null | undefined;

/** The width of `text` as `input` draws it. */
function widthIn(input: HTMLInputElement, text: string): number {
  // Asked once, even when the answer is no.
  if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d') ?? null;
  if (!canvas || !text) return 0;
  const style = getComputedStyle(input);
  canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return canvas.measureText(text).width + (parseFloat(style.letterSpacing) || 0) * text.length;
}

/**
 * Underlines the command name in the field: grey on the way to one, ink once it
 * is whole. An input cannot style part of its own text, so this is a strip of
 * its background, measured to the letters; the text, caret and selection stay
 * the browser's own.
 */
export function useNameUnderline(
  ref: RefObject<HTMLInputElement | null>,
  text: string,
  name: TypedName | null,
) {
  const start = name?.start ?? 0;
  const end = name?.end ?? 0;
  const whole = name?.whole ?? false;
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input || !end) return;
    const from = widthIn(input, text.slice(0, start));
    const width = widthIn(input, text.slice(0, end)) - from;
    const color = whole ? 'var(--foreground)' : 'var(--muted-foreground)';
    // A line longer than the field scrolls its text, never its background.
    const place = () => {
      input.style.backgroundPosition = `${from - input.scrollLeft}px calc(50% + 0.72em)`;
    };
    input.dataset.commandName = whole ? 'whole' : 'part';
    input.style.backgroundImage = `linear-gradient(${color}, ${color})`;
    input.style.backgroundSize = `${width}px ${whole ? 2 : 1.5}px`;
    input.style.backgroundRepeat = 'no-repeat';
    input.style.backgroundOrigin = 'content-box';
    place();
    input.addEventListener('scroll', place);
    return () => {
      input.removeEventListener('scroll', place);
      delete input.dataset.commandName;
      for (const prop of ['image', 'size', 'repeat', 'origin', 'position']) {
        input.style.removeProperty(`background-${prop}`);
      }
    };
  }, [ref, text, start, end, whole]);
}
