'use client';

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, X, type LucideIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/**
 * The add dialog's deck lays every common property out at rest, and there is
 * room for that only if an UNSET chip is its icon alone (Kirby's pick "C",
 * 2026-11-06, mock at /mnt/project-files/add-dialog-props/). Inside this
 * provider an unset chip with an icon drops its noun and caret, keeping the
 * noun as its accessible name and tooltip; it grows its words once it holds a
 * value. Everywhere else the rule below stands.
 */
const CompactUnset = createContext(false);
export const PropertyChipCompact = CompactUnset.Provider;

/**
 * One property of an item, as a chip that opens its own picker.
 *
 * The rule the whole dialog is built on: an UNSET chip shows the noun
 * ("Priority"), a SET chip shows the value ("High"). That is what lets the form
 * drop its labels without hiding anything — an empty control is literally the
 * word for what it does — and what keeps an untouched field from costing a full
 * labelled row of vertical space.
 *
 * `children` is a render prop so a picker can dismiss itself on choose without
 * every call site wiring up its own open state.
 */
export function PropertyChip({
  icon: Icon,
  id,
  ariaLabel,
  ariaDescribedBy,
  label,
  value,
  display,
  swatch,
  swatchShape = 'dot',
  glyph,
  align = 'start',
  className,
  contentClassName,
  disabled,
  alwaysChevron,
  children,
  testId,
  defaultOpen = false,
  onCloseAutoFocus,
  onClear,
  clearLabel,
  clearIcon: ClearIcon = X,
  compactIcon,
  atRest = false,
}: {
  icon?: LucideIcon;
  /** Lets a <label htmlFor> point at the trigger. Without it the association is
   *  silently dropped and the chip's only accessible name is its own value. */
  id?: string;
  /** An explicit accessible name, for a chip whose visible text is just a value. */
  ariaLabel?: string;
  /** Points the trigger at a description that lives outside the chip. */
  ariaDescribedBy?: string;
  /** Shown when `value` is empty — the noun for this property. */
  label: string;
  /** The set value. Empty/undefined renders the unset (dashed) state. */
  value?: string;
  /** Rich rendering of a SET value (a date range with its arrow glyph). `value`
   *  still decides set vs unset and stays the plain-text form. */
  display?: ReactNode;
  /** Small colour dot, for properties whose value carries a colour. */
  swatch?: string;
  /** Swatch form — 'square' marks identity (type, project), 'dot' a value (priority). */
  swatchShape?: 'dot' | 'square';
  /** Leading glyph node (a project/group icon), replacing `icon`. */
  glyph?: ReactNode;
  align?: 'start' | 'center' | 'end';
  className?: string;
  contentClassName?: string;
  disabled?: boolean;
  /** Keep the caret on a chip that is always set — a switcher, not a value. */
  alwaysChevron?: boolean;
  children: (close: () => void) => ReactNode;
  /** Stable e2e handle. Chips are otherwise addressed by their value copy,
   *  which is registry-driven and differs per item type. */
  testId?: string;
  /** Mount with the picker already open. Read once, at mount — a chip the user
   *  just summoned from a menu opens itself instead of costing a second click. */
  defaultOpen?: boolean;
  /** Radix's close-time focus return, for a picker whose close should not pull
   *  focus back to its own trigger. */
  onCloseAutoFocus?: (e: Event) => void;
  /** A SET chip grows an × on its right edge that takes the value off in one
   *  click, without opening the picker. Omit for a property that cannot be
   *  unset (a habit's project, a status). */
  onClear?: () => void;
  /** The ×'s accessible name — "Remove from Chores". Defaults to "Clear <label>". */
  clearLabel?: string;
  /** The glyph on that button: × unless the action is not a clearing (the
   *  Paused chip's play, which resumes). */
  clearIcon?: LucideIcon;
  /** The icon an unset chip shows inside PropertyChipCompact, when `icon`
   *  only makes sense beside its noun (a container's "+ Project"). */
  compactIcon?: LucideIcon;
  /** Inside PropertyChipCompact, a SET value that is only the default (a
   *  status still Active, a goal that just starts today) rests as its icon or
   *  dot alone, like an unset chip, with the value in its name and tooltip. */
  atRest?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const isSet = !!value;
  const compact = useContext(CompactUnset);
  const resting = !isSet || atRest;
  const ShownIcon = resting && compact && compactIcon ? compactIcon : Icon;
  const iconOnly =
    compact &&
    resting &&
    !glyph &&
    // An unset chip's swatch would claim a value; a resting one's dot IS it.
    (isSet ? !!swatch || !!ShownIcon : !swatch && !!ShownIcon);
  // What an icon-only chip is called: its noun, plus the value when it holds one.
  const iconName = isSet && value ? `${label}: ${value}` : label;
  const clearable = isSet && !iconOnly && !!onClear;

  // These pickers are portalled outside the Dialog, so the modal's scroll lock
  // (react-remove-scroll) preventDefaults wheel/touchmove over them and a long
  // list — a dozen projects — cannot be scrolled by wheel at all. Drive it
  // ourselves, same as IconPicker does for the identical reason. Ref CALLBACK,
  // not an effect: an effect races the portal mount.
  const wheelCleanup = useRef<(() => void) | null>(null);
  const contentEl = useRef<HTMLDivElement | null>(null);
  const scrollRef = useCallback((el: HTMLDivElement | null) => {
    wheelCleanup.current?.();
    wheelCleanup.current = null;
    contentEl.current = el;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const box = el.querySelector<HTMLElement>('[data-chip-scroll]') ?? el;
      if (box.scrollHeight <= box.clientHeight) return;
      e.preventDefault();
      box.scrollTop += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    wheelCleanup.current = () => el.removeEventListener('wheel', onWheel);
  }, []);

  const popover = (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // A buffered field inside commits on BLUR — and closing (Escape, a
        // click outside) unmounts it before any blur fires, so a typed start
        // time vanished. Blur it first, then close, and the edit lands.
        const active = document.activeElement as HTMLElement | null;
        if (!next && active && contentEl.current?.contains(active)) active.blur();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel ?? (iconOnly ? iconName : undefined)}
          title={iconOnly ? iconName : undefined}
          aria-describedby={ariaDescribedBy}
          disabled={disabled}
          data-testid={testId}
          data-slot="property-chip"
          data-set={(isSet && !iconOnly) || undefined}
          data-icon-only={iconOnly || undefined}
          className={cn(
            'inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-sm border px-2.5',
            'text-xs transition-colors disabled:pointer-events-none disabled:opacity-50',
            // No ring-offset: --tw-ring-offset-color defaults to #fff and would
            // paint a white hairline over the lime ring in dark mode. Matches
            // ChipOption below.
            'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
            isSet && !iconOnly
              ? 'border-transparent bg-secondary text-foreground hover-wash'
              : 'border-input border-dashed text-muted-foreground hover-wash',
            // The × sits flush against the right edge, so the pair reads as
            // one pill: square the join, and trim the padding before it.
            clearable && 'rounded-r-none pr-1.5',
            iconOnly && 'w-7 justify-center px-0',
            className
          )}
        >
          {swatch ? (
            <span
              className={cn(
                'shrink-0',
                swatchShape === 'square' ? 'size-[9px] rounded-[3px]' : 'size-2 rounded-full'
              )}
              style={{ background: swatch }}
              aria-hidden
            />
          ) : glyph ? (
            <span className="flex shrink-0 items-center">{glyph}</span>
          ) : ShownIcon ? (
            <ShownIcon className="size-3 shrink-0" aria-hidden />
          ) : null}
          {!iconOnly && <span className="truncate">{(isSet && display) || value || label}</span>}
          {!iconOnly && (!isSet || alwaysChevron) ? (
            <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={scrollRef}
        align={align}
        className={cn('w-60 p-1', contentClassName)}
        // The dialog submits on Enter; a picker's own keystrokes are its
        // business. (Radix portals this outside the dialog, so this is belt
        // and braces for the focus-return case.)
        onKeyDown={(e) => e.stopPropagation()}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );

  if (!clearable) return popover;
  // A sibling of the trigger, never inside it — a button in a button is
  // invalid, and the click must not open the picker it sits beside.
  return (
    <span className="inline-flex min-w-0 max-w-full items-center" data-chip-group>
      {popover}
      <button
        type="button"
        aria-label={clearLabel ?? `Clear ${label.toLowerCase()}`}
        title={clearLabel ?? `Clear ${label.toLowerCase()}`}
        data-testid={testId ? `${testId}-clear` : undefined}
        disabled={disabled}
        onClick={onClear}
        className={cn(
          'bg-secondary text-muted-foreground hover:text-foreground hover-wash inline-flex h-7 shrink-0 items-center rounded-r-sm pr-2 pl-1',
          'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50'
        )}
      >
        <ClearIcon className="size-3" aria-hidden />
      </button>
    </span>
  );
}

/** A row inside a chip's picker. `selected` renders the check. */
export function ChipOption({
  selected,
  onSelect,
  children,
  className,
  tone = 'default',
  testId,
  value,
  ariaLabel,
}: {
  selected?: boolean;
  onSelect: () => void;
  children: ReactNode;
  className?: string;
  tone?: 'default' | 'muted' | 'primary';
  testId?: string;
  /** Machine-readable option value, so a test never matches on label copy. */
  value?: string;
  /** For an option whose visible words are not the whole story ("Reset"). */
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={ariaLabel}
      data-testid={testId}
      data-value={value}
      data-selected={selected || undefined}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover-wash',
        'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
        selected && 'font-medium',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'primary' && 'text-primary',
        className
      )}
    >
      {children}
    </button>
  );
}

/** Section label inside a picker — "Day of month", "Specific days". */
export function ChipSectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground px-2 pt-2 pb-1 text-(length:--text-2xs) font-medium tracking-wider uppercase">
      {children}
    </p>
  );
}
