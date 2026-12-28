'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

import { hasPageBehind } from '@/lib/phone-pages';
import { useSafariBarLift } from '@/hooks/use-safari-bar-lift';
import { useEdgeSwipeBack } from '@/hooks/use-edge-swipe-back';
import { useIsMobile } from '@/hooks/use-mobile';
import { useHydrated } from '@/hooks/use-hydrated';
import { PhoneTabs } from '@/components/mobile/mobile-bottom-dock';
import { FootSlot } from '@/components/notices/tucked-notice';
import { useUndoToast } from '@/hooks/use-undo-toast';
import { cn } from '@/lib/utils';

/**
 * The phone's page frame (mobile overhaul phase 4, spec "Item and container
 * pages"): what an item, routine, goal, project or season opens as on the
 * phone, in place of the old item drawer and container sheet. The shell's own
 * numbers (.mobile-ground, app/globals.css): content starts 118pt from the
 * screen top, the K5 back key sits top-left and the ⋯ key top-right over the
 * paper top fade, and rows scroll under both and blur through.
 *
 * Back is the browser's Back when one of our pages is behind this one, so the
 * key and Safari's edge swipe walk the same stack (routine -> habit -> back);
 * a page reached from outside goes home (lib/phone-pages.ts).
 *
 * `foot` floats at the bottom (the item page's moves) on the same frosted
 * tray as the tab bar; the page scrolls under it and keeps room at its end so
 * the last row clears it. Scrolling down folds it (`data-folded`, Kirby's F2,
 * 2026-12-19) and scrolling up, or reaching either end, opens it again. In a
 * Safari tab it sits 16pt above Safari's floating bar (--m-foot-bottom, phase
 * 7); installed, 16pt above the screen's edge.
 */
export function PhonePage({
  children,
  more,
  moreRef,
  foot,
  tabs = false,
  testId,
  title,
}: {
  children: ReactNode;
  /**
   * The page's name, centred between the keys (Organize and its own pages).
   * Its h1: a page that passes none names itself in its body.
   */
  title?: string;
  /** The top-right key's contents, when the page draws its own ⋯. */
  more?: ReactNode;
  /** Or a host for one portalled in (the item editor's own ⋯ menu). */
  moreRef?: Ref<HTMLDivElement>;
  foot?: ReactNode;
  /**
   * Bar D's tabs at the foot, as on Today: a page that IS a tab (Organize,
   * Kirby 2026-12-15) keeps the bar, so the other tabs are one tap away.
   */
  tabs?: boolean;
  testId?: string;
}) {
  // The planner is kept hidden behind this page, its effects torn down, so what
  // is done here (the foot keys' moves) is said here.
  useUndoToast();
  // In a Safari tab the foot keys sit above Safari's floating bar (phase 7).
  const groundRef = useRef<HTMLDivElement>(null);
  useSafariBarLift(groundRef);
  const router = useRouter();
  // Installed, a swipe in from the left edge goes back (in a browser tab the
  // browser's own does).
  useEdgeSwipeBack(groundRef, () => (hasPageBehind() ? router.back() : router.push('/')));
  // Pushed from inside the app, the page slides in from the right as a native
  // page does; a fresh load or a shared link just appears. Stamped before the
  // first paint, so the class never lands a frame late.
  useLayoutEffect(() => {
    if (hasPageBehind()) groundRef.current?.setAttribute('data-arrive', '');
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const footFolded = useFootFold(scrollRef, !!foot);
  return (
    <div
      ref={groundRef}
      data-testid={testId}
      data-phone-page=""
      className="mobile-ground fixed inset-0 z-10 flex flex-col bg-background"
      style={{ ['--canvas' as string]: 'var(--background)' }}
    >
      <div
        ref={scrollRef}
        data-phone-page-scroll=""
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-[var(--m-content-top)]',
          tabs
            ? 'pb-[calc(var(--m-bar-bottom)+env(safe-area-inset-bottom,0px)+88px)]'
            : foot
              ? 'pb-[calc(var(--m-foot-bottom)+env(safe-area-inset-bottom,0px)+96px)]'
              : 'pb-[calc(env(safe-area-inset-bottom,0px)+32px)]'
        )}
      >
        {/* The page bounces however short it is, as an iOS list does
            (data-m-bounce-fill, globals.css). */}
        <div data-m-bounce-fill="">{children}</div>
      </div>

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20">
        <span aria-hidden className="m-top-fade pointer-events-none absolute inset-x-0 top-0" />
        <div className="relative flex items-center justify-between gap-2 px-[var(--m-key-gutter)] pt-[var(--m-keys-top)]">
          <PhoneBackKey />
          {title && (
            <h1
              data-testid="phone-page-title"
              className="pointer-events-none absolute inset-x-[calc(var(--m-key-gutter)+var(--m-key)+8px)] truncate text-center text-base font-semibold text-foreground"
            >
              {title}
            </h1>
          )}
          <div ref={moreRef} className="pointer-events-auto flex">
            {more}
          </div>
        </div>
      </header>

      {tabs && <PhoneTabs floating />}

      {foot && (
        <div
          data-phone-foot=""
          data-folded={footFolded ? '' : undefined}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 isolate px-[var(--m-inset)] pb-[var(--m-foot-bottom)]"
        >
          <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />
          <div className="pointer-events-auto relative z-10">
            <FootSlot />
            {foot}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Whether the page's foot is folded: its own scroller moved down past a few
 * px. Up a little, back near the top, or at the very end (nothing more to read
 * under the keys) opens it. The thresholds the tab bar's scroll fold used
 * before its field rested tucked (2026-12-20).
 */
function useFootFold(scrollRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [on, setOn] = useState(false);
  if (!enabled && on) setOn(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!enabled || !el) return;
    let prev = el.scrollTop;
    const onScroll = () => {
      const y = el.scrollTop;
      const was = prev;
      prev = y;
      if (y === was) return;
      if (y < 12 || y + el.clientHeight >= el.scrollHeight - 4) return setOn(false);
      if (y - was > 4) setOn(true);
      else if (was - y > 8) setOn(false);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [enabled, scrollRef]);
  return on;
}

/**
 * A detail page's message (Loading…, not found, extension off) in the frame
 * its width calls for: the phone's PhonePage, or the desktop's bare `main`.
 *
 * The detail pages are prerendered shells (lib/detail-routes.mjs) with no
 * server read, so the HTML a hard load paints first cannot know the width,
 * and useIsMobile answers "desktop" until hydration is done: a phone used to
 * paint the desktop "Loading…" until then. So until the client has hydrated,
 * both frames are drawn and a media query picks one (`md` is 768px, the same
 * line as useIsMobile): `contents` keeps the desktop's copy box-free, so its
 * first paint is the bare `main` exactly as before. After hydration only the
 * frame the width calls for renders.
 */
export function PhoneOrDesktopFrame({ children, testId }: { children: ReactNode; testId?: string }) {
  const isMobile = useIsMobile();
  const hydrated = useHydrated();
  if (hydrated) return isMobile ? <PhonePage testId={testId}>{children}</PhonePage> : <>{children}</>;
  return (
    <>
      <div className="contents md:hidden" data-frame-until-hydrated="phone">
        <PhonePage testId={testId}>{children}</PhonePage>
      </div>
      <div className="hidden md:contents" data-frame-until-hydrated="desktop">
        {children}
      </div>
    </>
  );
}

/** The top-left K5 key: Back. */
export function PhoneBackKey() {
  const router = useRouter();
  return (
    <button
      type="button"
      data-testid="phone-page-back"
      aria-label="Back"
      onClick={() => (hasPageBehind() ? router.back() : router.push('/'))}
      className="m-frost-key pointer-events-auto flex flex-none items-center justify-center text-foreground"
    >
      <ChevronLeft className="size-[21px]" strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/** The top-right K5 key as a plain trigger, for a page's own ⋯ menu. */
export const PHONE_MORE_KEY =
  'm-frost-key pointer-events-auto flex flex-none items-center justify-center text-foreground';

export interface FootKey {
  id: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onPress: () => void;
}

/**
 * The foot's moves, bare on the frosted tray (Kirby's pick F2, 2026-12-19,
 * replacing the V2 frosted keys): icon over word across the full width, no
 * key faces, a hairline above. Folded (the page scrolled down, `data-folded`
 * on the foot) the words drop and the icons gather into a small row in the
 * middle, like the folded tab row. A press lights the tab bar's plate.
 */
export function PhoneFootKeys({ keys, label }: { keys: FootKey[]; label: string }) {
  return (
    <div role="toolbar" aria-label={label} data-testid="phone-foot-keys" className="m-foot-row">
      <span aria-hidden className="m-foot-rule" />
      {keys.map((k) => (
        <button
          key={k.id}
          type="button"
          data-testid={`phone-foot-${k.id}`}
          aria-label={k.label}
          disabled={k.disabled}
          onClick={k.onPress}
          className="m-foot-key flex min-w-0 flex-1 flex-col items-center justify-center text-foreground disabled:pointer-events-none disabled:text-muted-foreground/50"
        >
          {k.icon}
          <span aria-hidden className="m-foot-word max-w-full truncate px-1 text-[11px] leading-[13px] font-medium">
            {k.label}
          </span>
        </button>
      ))}
    </div>
  );
}
