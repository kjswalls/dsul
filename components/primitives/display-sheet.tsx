'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Menu } from 'lucide-react';

import { GrowMenu, type GrowMenuHandle } from '@/components/mobile/grow-menu';
import { IconTrack, type IconTrackOption } from '@/components/mobile/icon-track';
import { SheetBar, SheetBody } from '@/components/mobile/sheet-parts';
import { roleOf, type Entry, type RowSpec, type Section } from '@/components/primitives/display-rows';
import { Drawer, DrawerContent, DrawerDescription, DrawerTrigger } from '@/components/ui/drawer';
import { useViewStore, type PhoneDensity } from '@/lib/view-store';
import { cn } from '@/lib/utils';

/**
 * The phone's Display: the settings as a sentence, over chips for the
 * switches (Kirby's pick, 2026-12-27; mock sheet-sentence-r2, "Full rows").
 * It is short on purpose. The day shows behind it and changes as you choose,
 * so nothing here closes the sheet but the ways out of it.
 *
 * What each setting is, and what it writes, comes from the same rows the
 * dropdown draws (display-rows.ts, built in display-menu.tsx).
 */

/** How long a pick shows its check before the menu folds away. */
const PICKED_MS = 130;

/** What leads into each word. */
const LEADS: Record<string, string> = { priority: 'with ', container: 'from ', goal: 'for ' };

export function DisplaySheet({
  trigger,
  structure,
  filterSections,
  showEntries,
  activeCount,
  reset,
  rows = false,
  onOpening,
  onCloseAutoFocus,
}: {
  trigger: ReactNode;
  /** Draw the phone's Rows track (see DisplayMenu's `rows`). */
  rows?: boolean;
  structure: Section[];
  filterSections: Section[];
  showEntries: Entry[];
  activeCount: number;
  reset: () => void;
  /** Called on the opening edge; every opening passes it. */
  onOpening?: () => void;
  /** Where focus goes as the sheet closes; handed through the drawer to Radix's Dialog. */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<GrowMenuHandle>(null);
  const picked = useRef(0);
  useEffect(() => () => window.clearTimeout(picked.current), []);

  const sections = [...structure, ...filterSections];
  const menu = sections.find((s) => s.id === menuId) ?? null;
  const wordOf = (id: string) => bodyRef.current?.querySelector<HTMLElement>(`[data-testid="display-section-${id}"]`) ?? null;

  // A menu that folds hands focus back to its word, once the sentence is live again.
  const lastMenu = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastMenu.current;
    lastMenu.current = menuId;
    if (open && previous && !menuId) wordOf(previous)?.focus({ preventScroll: true });
  }, [menuId, open]);

  /** One pick is the whole choice: let the check show, then fold. */
  const settle = () => {
    window.clearTimeout(picked.current);
    picked.current = window.setTimeout(() => menuRef.current?.close(), PICKED_MS);
  };

  /** Escape, or a tap off the sheet, puts away the menu before the sheet. */
  const menuFirst = (e: Event) => {
    if (!menuId) return;
    e.preventDefault();
    menuRef.current?.close();
  };

  const word = (section: Section, after = '') => (
    // The comma or full stop is held to its word, so no line starts with one.
    <span className="inline-flex max-w-full whitespace-nowrap align-bottom">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={menuId === section.id}
        aria-label={`${section.label}: ${section.phrase}`}
        data-testid={`display-section-${section.id}`}
        data-set={section.set || undefined}
        onClick={() => {
          window.clearTimeout(picked.current);
          setMenuId(section.id);
        }}
        className={cn(
          // 44px to press on a 40px line: the 2px each side falls between lines.
          '-my-0.5 min-h-11 truncate rounded-md font-semibold text-foreground underline underline-offset-[6px] active:bg-accent',
          section.set ? 'decoration-primary decoration-[3px]' : 'decoration-foreground/25 decoration-[1.5px]'
        )}
      >
        {section.phrase}
      </button>
      {after}
    </span>
  );

  const [grouping, ordering] = structure;
  const type = filterSections.find((s) => s.id === 'type');
  const narrows = filterSections.filter((s) => s.id !== 'type');
  const notes = sections.filter((s) => s.note);

  const chips = showEntries.flatMap((e) => (e.kind === 'row' && e.chip ? [{ ...e, chip: e.chip }] : []));
  const under = (heading: 'show' | 'fold' | 'apart') => chips.filter((c) => c.chip.under === heading);
  const shows = under('show');
  const folds = under('fold');
  const apart = under('apart');

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        window.clearTimeout(picked.current);
        // On the opening edge, not the closing one: a menu dismissed along
        // with its sheet slides away with it.
        if (next) {
          setMenuId(null);
          lastMenu.current = null;
          onOpening?.();
        }
      }}
      autoFocus
    >
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>

      <DrawerContent
        data-testid="display-menu"
        data-display-variant="sheet"
        grouped
        sheer
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={menuFirst}
        onInteractOutside={menuFirst}
      >
        <div inert={!!menu} className="flex min-h-0 flex-1 flex-col">
          <SheetBar
            title="Display"
            action={
              <button
                type="button"
                data-testid="display-reset"
                disabled={activeCount === 0}
                onClick={() => {
                  reset();
                  // It goes as it is pressed, so focus moves to the sentence.
                  wordOf('grouping')?.focus({ preventScroll: true });
                }}
                className="min-h-11 rounded-md px-2 text-[15px] font-medium text-foreground transition-opacity active:opacity-60 disabled:opacity-0 motion-reduce:transition-none"
              >
                Reset
              </button>
            }
          />
          <DrawerDescription className="sr-only">Grouping, ordering and filters for this surface.</DrawerDescription>

          <SheetBody
            ref={bodyRef}
            role="group"
            aria-label="Display"
            data-testid="display-sheet-pane"
            data-menu={menu?.id ?? 'none'}
            className="gap-0"
          >
            <p className="shrink-0 text-pretty px-1.5 text-[23px] font-medium leading-10 tracking-[-0.015em] text-muted-foreground">
              Group by {word(grouping)} in {word(ordering)} order. Show {type ? word(type, narrows.length ? ',' : '.') : 'items'}
              {narrows.map((s, i) => (
                <span key={s.id}>
                  {' '}
                  {LEADS[s.id]}
                  {word(s, i === narrows.length - 1 ? '.' : ',')}
                </span>
              ))}
            </p>
            {notes.map((s) => (
              <p key={s.id} className="shrink-0 px-1.5 pt-1 text-[13px] text-muted-foreground">
                {s.label}: {s.note}
              </p>
            ))}

            {apart.length > 0 ? (
              // The Braindump has one switch of each kind, so they share a line.
              <div className="grid shrink-0 grid-cols-2 gap-x-2">
                <Heading>Also show</Heading>
                <Heading>Under a heading</Heading>
                {[...shows, ...apart].map((c) => (
                  <Chip key={c.key} spec={c} />
                ))}
              </div>
            ) : (
              <>
                <Heading>Also show</Heading>
                <div className="grid shrink-0 grid-cols-6 gap-2">
                  {shows.map((c, i) => (
                    <Chip key={c.key} spec={c} className={spanOf(i, shows.length)} />
                  ))}
                </div>
              </>
            )}

            {folds.length > 0 && (
              <div className={cn('grid shrink-0 gap-x-2', rows ? 'grid-cols-3' : 'grid-cols-2')}>
                <Heading className="col-span-2">Fold into one row</Heading>
                {rows && <Heading>Rows</Heading>}
                {folds.map((c) => (
                  <Chip key={c.key} spec={c} />
                ))}
                {rows && <RowsTrack />}
              </div>
            )}
          </SheetBody>
        </div>

        {menu && (
          <GrowMenu
            key={menu.id}
            ref={menuRef}
            from={() => wordOf(menu.id)}
            title={menu.label}
            value={/^\d+$/.test(menu.rail) ? `${menu.rail} picked` : menu.rail}
            testId="display-sheet-menu"
            onClose={() => setMenuId(null)}
          >
            <SheetEntries entries={menu.entries} onPicked={settle} />
          </GrowMenu>
        )}
      </DrawerContent>
    </Drawer>
  );
}

function Heading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('shrink-0 truncate px-1.5 pb-2 pt-4 text-[13px] font-medium text-muted-foreground', className)}>{children}</div>
  );
}

/** Rows of a six-column grid that always fill: threes, then twos for what is left. */
function spanOf(i: number, count: number): string {
  if (count === 1) return 'col-span-6';
  // Two pairs, or a last row of two; four would otherwise leave one alone.
  const inThrees = count % 3 === 0 ? count : count % 3 === 2 ? count - 2 : count - 4;
  return i < inThrees ? 'col-span-2' : 'col-span-3';
}

/** A switch. Lit always means you see it, whichever way the setting is stored. */
function Chip({ spec, className }: { spec: RowSpec & { chip: NonNullable<RowSpec['chip']> }; className?: string }) {
  const on = spec.chip.flip ? !spec.checked : spec.checked;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid={`display-chip-${spec.key}`}
      onClick={spec.onToggle}
      className={cn(
        'flex min-h-11 min-w-0 items-center justify-center rounded-[15px] px-1.5 text-[15px] transition-colors duration-150 motion-reduce:transition-none',
        on
          ? 'bg-[var(--paper-3)] font-medium text-foreground active:bg-accent'
          : 'text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] active:bg-accent',
        className
      )}
    >
      <Check
        aria-hidden
        strokeWidth={2.6}
        className={cn('h-3.5 shrink-0 transition-[width,margin] duration-200 motion-reduce:transition-none', on ? 'mr-1.5 w-3.5' : 'mr-0 w-0')}
      />
      <span className="truncate">{spec.chip.label}</span>
    </button>
  );
}

/** Four lines to Menu's three: beside it, on the same height, rows packed closer. */
function CloseLines({ className, strokeWidth }: { className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={strokeWidth} className={className} aria-hidden>
      <path d="M4 4.5h16M4 9.5h16M4 14.5h16M4 19.5h16" />
    </svg>
  );
}

/** The phone's two row heights. */
const DENSITIES: IconTrackOption<PhoneDensity>[] = [
  { value: 'comfortable', label: 'Snug', icon: Menu },
  { value: 'compact', label: 'Compact', icon: CloseLines },
];

function RowsTrack() {
  const density = useViewStore((s) => s.phoneDensity);
  const setDensity = useViewStore((s) => s.setPhoneDensity);
  return (
    <IconTrack
      label="Rows"
      testIdPrefix="mobile-density-"
      labels="none"
      value={density}
      onChange={setDensity}
      options={DENSITIES}
      className="h-11 rounded-[15px] [&>button]:w-auto [&>button]:flex-1 [&>button]:rounded-[12px] [&>button[aria-pressed=true]]:bg-[var(--paper-3)]"
    />
  );
}

/* ── inside a word's menu ───────────────────────────────────────────────────*/

function SheetEntries({ entries, onPicked }: { entries: Entry[]; onPicked: () => void }) {
  return (
    <>
      {entries.map((e) => {
        if (e.kind === 'row') return <SheetRow key={e.key} spec={e} onPicked={onPicked} />;
        if (e.kind === 'sep') return <div key={e.key} className="mx-3.5 my-1 border-t-[0.5px] border-border" />;
        return (
          <div key={e.key} className="px-3.5 pb-2 pt-1.5 text-xs leading-snug text-muted-foreground">
            {e.kind === 'note' ? e.text : e.label}
          </div>
        );
      })}
    </>
  );
}

function SheetRow({ spec, onPicked }: { spec: RowSpec; onPicked: () => void }) {
  const Icon = spec.icon;
  const role = roleOf(spec);
  // A note on the right ("Untimed rows only") needs the line more than examples do.
  const hint = spec.rail ? undefined : spec.hint;
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitem' ? undefined : spec.checked}
      disabled={spec.disabled}
      // Mirrors what Radix stamps on a disabled menu item, so one assertion
      // vocabulary reads both shells.
      data-disabled={spec.disabled ? '' : undefined}
      onClick={() => {
        spec.onToggle();
        if (!spec.keepOpen) onPicked();
      }}
      className={cn(
        'flex min-h-11 w-full items-center gap-3 px-3.5 py-1 text-left text-[15px] text-foreground',
        spec.checked && 'font-medium',
        spec.disabled ? 'opacity-50' : 'active:bg-accent'
      )}
    >
      {spec.leading}
      {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" />}
      {/* One line, a dot between the name and its examples (Kirby's pick, 2026-12-28). */}
      <span className="flex min-w-0 flex-1 items-center">
        <span className={cn('truncate', hint && 'max-w-full shrink-0')}>{spec.label}</span>
        {hint && (
          <>
            <span aria-hidden data-hint-dot="" className="mx-[9px] size-[3px] shrink-0 rounded-[1px] bg-muted-foreground/75" />
            <span className="min-w-0 truncate text-[13px] font-normal text-muted-foreground">{hint}</span>
          </>
        )}
      </span>
      {spec.rail && <span className="shrink-0 text-xs text-muted-foreground">{spec.rail}</span>}
      {spec.checked && <Check className="size-4 shrink-0" aria-hidden />}
    </button>
  );
}
