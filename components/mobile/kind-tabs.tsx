'use client';

import { useLayoutEffect, useRef } from 'react';
import { DRAG_JUMP_EVENT } from '@/lib/mobile-gestures';
import { cn } from '@/lib/utils';

export interface KindTabOption<T extends string> {
  value: T;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  /** Where it is now (a part of the day): a short lime rule under it, chosen or not. */
  now?: boolean;
}

/**
 * Organize's kind tabs (Kirby's B, 2026-12-31) and Today's parts of the day
 * (Kirby, 2027-01-01: "match the bucket switcher"): bare icons across the page,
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
  dragJump = false,
}: {
  label: string;
  options: readonly KindTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  testIdPrefix: string;
  /**
   * Each tab is a drag-jump target (`data-drag-jump={value}`): a row dragged
   * by a finger and rested on it picks it, as a tap would
   * (hooks/use-drag-jump.ts, through DRAG_JUMP_EVENT).
   */
  dragJump?: boolean;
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
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(row);
    return () => ro.disconnect();
  }, [value, options.length]);

  return (
    <div ref={rowRef} role="group" aria-label={label} className="pointer-events-auto relative flex h-[38px] justify-between">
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
            data-now={o.now ? 'true' : undefined}
            data-drag-jump={dragJump ? o.value : undefined}
            ref={
              dragJump
                ? (el) => {
                    if (!el) return;
                    const jump = () => onChange(o.value);
                    el.addEventListener(DRAG_JUMP_EVENT, jump);
                    return () => el.removeEventListener(DRAG_JUMP_EVENT, jump);
                  }
                : undefined
            }
            aria-pressed={on}
            aria-label={o.now ? `${o.label}, now` : o.label}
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
            <Icon className="size-[18px] flex-none" strokeWidth={1.75} />
            {on && <span>{o.label}</span>}
            {o.now && (
              <span
                aria-hidden
                className="absolute bottom-[3px] left-1/2 h-[2px] w-[14px] -translate-x-1/2 rounded-full bg-primary"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
