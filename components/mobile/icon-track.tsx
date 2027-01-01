'use client';

import { cn } from '@/lib/utils';

export interface IconTrackOption<T extends string> {
  value: T;
  label: string;
  /** Left out for a track of words (Day | Week). */
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

/**
 * The phone's small switch inside a card or a sheet (the title menu's
 * Day | Week and layouts, Display's Rows): a glass track of equal stops, the
 * one you are on sitting on a paper plate. Tabs across a page's top are
 * KindTabs (components/mobile/kind-tabs.tsx) instead.
 */
export function IconTrack<T extends string>({
  label,
  options,
  value,
  onChange,
  testIdPrefix,
  labels,
  className,
}: {
  label: string;
  options: readonly IconTrackOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testIdPrefix: string;
  /**
   * 'all': every option shows its name (Day | Week). 'none': icons alone, the
   * name only in the accessible label. An option with no icon always shows its
   * name.
   */
  labels: 'all' | 'none';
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
        const named = !Icon || labels === 'all';
        return (
          <button
            key={o.value}
            type="button"
            data-testid={`${testIdPrefix}${o.value}`}
            aria-pressed={on}
            aria-label={o.label}
            onClick={() => onChange(o.value)}
            className={cn(
              'relative flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[9px] text-[13px] transition-[background-color,color] duration-200 ease-[var(--ease-out-soft)] motion-reduce:transition-none',
              // Icons alone share the track, at least 36px each.
              labels === 'none' && 'min-w-9',
              on
                ? 'bg-[var(--m-key-face)] font-semibold text-foreground shadow-[0_1px_2px_rgb(0_0_0/8%)]'
                : 'text-muted-foreground'
            )}
          >
            {Icon && <Icon className="size-[15px] flex-none" strokeWidth={1.75} />}
            {named && <span className="truncate">{o.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
