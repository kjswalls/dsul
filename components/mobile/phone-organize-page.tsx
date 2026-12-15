'use client';

import { useCallback, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { PhonePage } from '@/components/mobile/phone-page';
import { OrganizeConsole } from '@/components/planner/organize/organize-console';
import { openConsole, organizeTargetFrom } from '@/lib/console-door';
import { hasPageBehind } from '@/lib/phone-pages';
import { useIsMobile } from '@/hooks/use-mobile';
import { useHydrated } from '@/hooks/use-hydrated';

/**
 * Organize on the phone, as a PAGE (2026-12-15): the Organize tab, and every
 * other Organize door (lib/console-door.ts openConsole), push /organize onto
 * the browser's history like an item's or a container's page, so the K5 back
 * key and Safari's edge swipe leave it, and the planner stays alive behind it
 * (PlannerKeeper hides it, never unmounts it). The body is the console's own
 * (OrganizeConsole `frame="page"`), so a section, a selection or a new form
 * asked for in the URL (?section=, ?focus=, ?new=1) lands as it would in the
 * console. Rows open their own pages from here, and Back comes back.
 *
 * On a desktop-sized window the console is the answer, not a page: the door
 * is asked again with the same target, which arms the console's slot and
 * goes home to it (replacing this entry, so Back does not land here again).
 */
export function PhoneOrganizePage() {
  const params = useSearchParams();
  const key = params.toString();
  // Keyed on the query string: the params object is new on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const target = useMemo(() => organizeTargetFrom(params), [key]);
  const isMobile = useIsMobile();
  const hydrated = useHydrated();
  const router = useRouter();
  const desktop = hydrated && !isMobile;

  useEffect(() => {
    if (desktop) openConsole(target, router.replace);
  }, [desktop, target, router]);

  // Only reached when no section is available at all (console's own guard).
  const leave = useCallback(
    (open: boolean) => {
      if (open) return;
      if (hasPageBehind()) router.back();
      else router.push('/');
    },
    [router]
  );

  if (desktop) return null;
  return (
    <PhonePage testId="organize-page">
      <h1 className="mb-3 font-serif text-[28px] leading-tight font-medium text-foreground">Organize</h1>
      <OrganizeConsole
        frame="page"
        open
        onOpenChange={leave}
        section={target.section}
        focusId={target.focusId}
        focusNew={target.focusNew}
      />
    </PhonePage>
  );
}
