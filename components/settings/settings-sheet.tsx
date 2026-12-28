'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

import { SheetPage } from '@/components/mobile/sheet-pages';
import { SheetBar } from '@/components/mobile/sheet-parts';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { hasPageBehind, pageIndex, pagesSince } from '@/lib/phone-pages';
import { paneById, paneHref, type PaneId } from '@/lib/settings/manifest';
import { showSettings } from './settings-link';

/** Long enough for the sheet to have left before the route under it goes. */
export const SHEET_LEAVE_MS = 360;

/**
 * Settings on the phone: a full sheet over the planner (Kirby's pick,
 * 2026-12-25), as the Claude app's account sheet is. Still a route, so every
 * /settings address, Back and a reload keep working; PlannerKeeper leaves the
 * planner showing under it.
 *
 * ✕, a pull down and Escape slide it away and then step back over every pane
 * visited in it, to the page it was opened from. On a pane the key is Back:
 * the browser's own, or the first page of Settings when the pane was opened
 * straight.
 */
export function SettingsSheet({
  pane,
  title,
  backdrop,
  children,
}: {
  /** The pane showing, null on the phone's short first page. */
  pane: PaneId | null;
  /** The bar's name, where the phone's page for a pane has its own. */
  title?: string;
  /** Drawn on the sheet's ground, behind its bar and rows. */
  backdrop?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  // Opened from inside dsul it rises; a fresh load is just there. On the way in
  // Next moves the address only once this has rendered, so an address that isn't
  // Settings yet is a step from inside, and the page count doesn't know it yet.
  const [instant] = useState(
    () => typeof window === 'undefined' || (/^\/settings(\/|$)/.test(window.location.pathname) && !hasPageBehind())
  );
  // Where it was opened: how far back leaving has to go.
  const start = useRef<{ index: number | null; href: string } | null>(null);
  useEffect(() => {
    start.current ??= { index: pageIndex(), href: window.location.pathname };
  }, []);

  const leaving = useRef(0);
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  const close = useCallback(() => {
    if (leaving.current) return;
    setOpen(false);
    leaving.current = window.setTimeout(() => {
      const from = start.current;
      // Without the browser's own count, only the pane it was opened on is
      // known to be one step in.
      const back = pagesSince(from?.index ?? null) ?? (from?.href === window.location.pathname ? 1 : null);
      if (back !== null && hasPageBehind(back)) window.history.go(-back);
      else router.push('/');
    }, SHEET_LEAVE_MS);
  }, [router]);

  const parent = pane && paneById(pane)?.parent;
  const goBack = () => {
    const visited = pagesSince(start.current?.index ?? null);
    if (visited !== null ? visited > 1 : start.current?.href !== window.location.pathname) window.history.back();
    else showSettings(parent ? paneHref(parent) : '/settings', { replace: true });
  };

  const page = `${pane ?? ''}:${title ?? ''}`;
  const depth = !pane ? 0 : parent ? 2 : 1;
  return (
    <Drawer open={open} onOpenChange={(next) => !next && close()}>
      <DrawerContent
        data-testid="settings-sheet"
        aria-describedby={undefined}
        instant={instant}
        full
        grouped
        className="isolate"
      >
        {/* It belongs to the page it is behind, and leaves with it. */}
        <SheetPage page={backdrop ? 'drawn' : 'bare'} depth={depth} className="pointer-events-none absolute inset-0 -z-10">
          {backdrop}
        </SheetPage>
        <SheetBar
          title={title ?? (pane ? (paneById(pane)?.name ?? 'Settings') : 'Settings')}
          onBack={pane ? goBack : undefined}
          backTestId="settings-sheet-back"
          page={page}
          depth={depth}
        />
        {/* Per page, so each one starts at its top. */}
        <SheetPage page={page} depth={depth} data-testid="settings-sheet-scroll" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </SheetPage>
      </DrawerContent>
    </Drawer>
  );
}
