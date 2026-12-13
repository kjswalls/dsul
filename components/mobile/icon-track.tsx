'use client';

import { cn } from '@/lib/utils';

export interface IconTrackOption<T extends string> {
  value: T;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  /** N3: this option is where it is NOW (a part of the day), drawn as a thin lime skirt. */
  now?: boolean;
}

/**
 * The phone's one way of choosing between a few things (mobile overhaul
 * phase 2, S1, mock #d-r8, and the E2 title menu's layouts, #d-r11): a glass
 * track of icons. The one you are on sits on a paper plate and widens to show
 * its name; the others are icons alone. No counts.
 *
 * N3 (#d-r9): an option marked `now` wears a thin lime skirt, the keycap
 * language. On the plate it is the plate's own bottom edge; off the plate a
 * short rule under the icon alone. The plate and the skirt are two different
 * marks on purpose: you can be looking at Evening while it is still morning.
 * The lime is its own element (or the plate's own inset shadow), never faded
 * through a parent.
 */
export function IconTrack<T extends string>({
  label,
  options,
  value,
  onChange,
  testIdPrefix,
  className,
}: {
  label: string;
  options: readonly IconTrackOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testIdPrefix: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'pointer-events-auto flex h-[38px] gap-0.5 rounded-[12px] p-[3px]',
        'bg-[color-mix(in_oklab,var(--surface-3)_86%,transparent)] backdrop-blur-[14px]',
        'shadow-[inset_0_0_0_0.5px_var(--m-key-hair)]',
        className
      )}
    >
      {options.map((o) => {
        const Icon = o.icon;
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            data-testid={`${testIdPrefix}${o.value}`}
            data-now={o.now ? 'true' : undefined}
            aria-pressed={on}
            aria-label={o.now ? `${o.label}, now` : o.label}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative flex min-w-0 items-center justify-center gap-1.5 rounded-[9px] text-[13px] transition-[flex-grow,background-color,color] duration-200 ease-[var(--ease-out-soft)] motion-reduce:transition-none',
              on
                ? 'flex-[2.6] bg-[var(--m-key-face)] font-semibold text-foreground shadow-[0_1px_2px_rgb(0_0_0/8%)]'
                : 'flex-1 text-muted-foreground',
              on && o.now && 'shadow-[0_1px_2px_rgb(0_0_0/8%),inset_0_-2px_0_var(--primary)]'
            )}
          >
            <Icon className="size-[15px] flex-none" strokeWidth={1.75} />
            {on && <span className="truncate">{o.label}</span>}
            {o.now && !on && (
              <span
                aria-hidden
                className="absolute bottom-[4px] left-1/2 h-[2px] w-[14px] -translate-x-1/2 rounded-full bg-primary"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
