'use client';

import { useState, useSyncExternalStore } from 'react';
import { Share, X } from 'lucide-react';

import { useIsMobile } from '@/hooks/use-mobile';
import { useOneTimeNudge } from '@/hooks/use-one-time-nudge';
import { useToday } from '@/lib/collections';
import { browserStores, countVisit, homeScreenHintShown, NUDGE_PHONE_HOMESCREEN } from '@/lib/phone-web';
import { isIosBrowserTabHere } from '@/lib/reminders/reach';
import { useTourSettled } from '@/lib/tour-gate-store';
import { cn } from '@/lib/utils';

/** Read once per page load on the client; the server says no. */
const noSubscribe = () => () => {};
const clientIosTab = () => isIosBrowserTabHere();
// Counting is idempotent per browser session (lib/phone-web.ts countVisit), so
// this visit is in the total even when the hint renders before the shell's
// own count has run.
const clientVisits = () => {
  const { local, session } = browserStores();
  return countVisit(local, session);
};
const serverNo = () => false;
const serverZero = () => 0;

/**
 * The home-screen hint (mobile overhaul phase 7, mock #d-r20): one quiet line
 * at the top of Today in an iPhone Safari tab, "Add dsul to your home screen
 * for reminders and full screen". From the third visit on this device, never
 * before the tour is done, never when installed (lib/phone-web.ts
 * homeScreenHintShown). Tapping it shows the two Safari steps; ✕ hides it for
 * good, on every device (user_settings.dismissed_nudges, through
 * useOneTimeNudge).
 *
 * Self-gating, so the Day views mount it beside their leftovers fold with no
 * phone branch of their own: nothing on the desktop, nothing off today.
 */
export function HomeScreenHint({ dateStr, className }: { dateStr: string; className?: string }) {
  const isMobile = useIsMobile();
  const { todayStr } = useToday();
  const nudge = useOneTimeNudge(NUDGE_PHONE_HOMESCREEN);
  const tourDone = useTourSettled(nudge.userId);
  const iosTab = useSyncExternalStore(noSubscribe, clientIosTab, serverNo);
  const visits = useSyncExternalStore(noSubscribe, clientVisits, serverZero);
  const [open, setOpen] = useState(false);

  if (!isMobile || dateStr !== todayStr) return null;
  if (!homeScreenHintShown({ iosTab, visits, tourDone, nudgeActive: nudge.active })) return null;

  return (
    <div
      data-testid="home-screen-hint"
      className={cn(
        'flex items-start gap-2.5 rounded-[14px] bg-[var(--paper-well)] py-2.5 pr-1.5 pl-3.5 text-[13.5px] leading-[18px] text-muted-foreground',
        className
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
      >
        <Share className="mt-px size-4 flex-none" strokeWidth={2} aria-hidden />
        <span className="flex min-w-0 flex-col gap-1">
          <span>
            <b className="font-semibold text-foreground">Add dsul to your home screen</b> for reminders and full
            screen.
          </span>
          {open && <span data-testid="home-screen-hint-steps">Share, then Add to Home Screen.</span>}
        </span>
      </button>
      <button
        type="button"
        aria-label="Hide this for good"
        data-testid="home-screen-hint-close"
        onClick={nudge.dismiss}
        className="-my-1 flex size-7 flex-none items-center justify-center rounded-md text-muted-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
