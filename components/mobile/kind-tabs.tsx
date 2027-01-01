'use client';

import { useLayoutEffect, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface KindTabOption<T extends string> {
  value: T;
  label: string;
  icon: LucideIcon;
}

/**
 * Organize's kind tabs (Kirby's B, 2026-12-31): bare icons across the page,
 * the one you are on named on the tab bar's soft plate, which slides to the
 * next. The plate is one element placed from the chosen button's own box, so
 * it lands right whatever the name's length. A pick starts its list at the top.
 */
export function KindTabs<T extends string>({
  label,
  options,
  value,
  onChange,
  testIdPrefix,
}: {
  label: string;
  options: readonly KindTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testIdPrefix: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const plateRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const plate = plateRef.current;
    if (!row || !plate) return;
    const place = () => {
      const on = row.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!on) return;
      plate.style.width = `${on.offsetWidth}px`;
      plate.style.transform = `translateX(${on.offsetLeft}px)`;
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(row);
    return () => ro.disconnect();
  }, [value, options.length]);

  return (
    <div ref={rowRef} role="group" aria-label={label} className="relative flex h-[38px] justify-between">
      <span
        ref={plateRef}
        aria-hidden
        className="absolute inset-y-0 left-0 rounded-[12px] bg-[color-mix(in_oklab,var(--foreground)_7%,transparent)] transition-[transform,width] duration-[280ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none"
      />
      {options.map((o) => {
        const on = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            data-testid={`${testIdPrefix}${o.value}`}
            aria-pressed={on}
            aria-label={o.label}
            onClick={(e) => {
              onChange(o.value);
              e.currentTarget
                .closest('[data-phone-page]')
                ?.querySelector('[data-phone-page-scroll]')
                ?.scrollTo({ top: 0 });
            }}
            className={cn(
              // 38px drawn, 46px to a finger.
              "relative flex min-w-11 items-center justify-center gap-1.5 px-[13px] text-sm whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
              on ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <Icon className="size-[18px] flex-none" strokeWidth={1.75} aria-hidden />
            {on && <span>{o.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
