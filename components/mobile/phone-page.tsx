'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

import { hasPageBehind } from '@/lib/phone-pages';
import { useKeyboardFrame } from '@/hooks/use-keyboard-frame';
import { useSafariBarLift } from '@/hooks/use-safari-bar-lift';
import { useShellVar } from '@/hooks/use-shell-var';
import { useEdgeSwipeBack } from '@/hooks/use-edge-swipe-back';
import { useIsMobile } from '@/hooks/use-mobile';
import { useHydrated } from '@/hooks/use-hydrated';
import { PhoneTabs } from '@/components/mobile/mobile-bottom-dock';
import { useUndoToast } from '@/hooks/use-undo-toast';
import { TabTitle } from '@/components/mobile/tab-title';
import { cn } from '@/lib/utils';

/**
 * The phone's page frame (mobile overhaul phase 4, spec "Item and container
 * pages"): what an item, routine, goal, project or season opens as on the
 * phone, in place of the old item drawer and container sheet. The shell's own
 * numbers (.mobile-ground, app/globals.css): content starts 118pt from the
 * screen top, and the top line floats over it with Today's fade under it
 * (Kirby's P1, 2026-12-29): a bare ‹, the kind's icon, the kind and the
 * page's name in grey ("Project · Move to Denver", the same shape as
 * Braindump's and Ask's line), and a bare ⋯ on the right. Rows scroll under
 * it.
 *
 * Back is the browser's Back when one of our pages is behind this one, so the
 * key and Safari's edge swipe walk the same stack (routine -> habit -> back);
 * a page reached from outside goes home (lib/phone-pages.ts).
 *
 * `foot` floats at the bottom (the item page's field and moves,
 * components/mobile/item-foot.tsx) on the same frosted tray as the tab bar, and
 * at the same height off the screen's edge; the page scrolls under it and keeps
 * room at its end so the last row clears it. It draws its own FootSlot, on its
 * field's top edge. A field in it rises with the keyboard as the shell's does
 * (hooks/use-keyboard-frame.ts); a field in the page is left to the browser.
 */
export function PhonePage({
  children,
  more,
  moreRef,
  foot,
  tabs = false,
  bar,
  testId,
  title,
  titleInBody = false,
  kind,
  icon,
}: {
  children: ReactNode;
  /**
   * The page's name on the top line, grey after the kind when there is one.
   * Its h1: a page that passes none names itself in its body.
   */
  title?: string;
  /**
   * The page's body opens with its own name ([data-page-title]): the line's
   * copy fades in only once that has scrolled under it.
   */
  titleInBody?: boolean;
  /** What kind of page this is ("Task", "Project"), the line's first word. */
  kind?: ReactNode;
  /** The kind's icon, before the words (18px, as the tabs' titles). */
  icon?: ReactNode;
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
  /**
   * A row pinned under the top line (Organize's kind tabs). The line and the
   * row then sit on the tab bar's frosted tray, turned over, instead of the
   * page-coloured fade (Kirby, 2027-01-01).
   */
  bar?: ReactNode;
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
  const nameShown = usePassedTitle(scrollRef, titleInBody);
  const footRef = useRef<HTMLDivElement>(null);
  const { height, keyboard } = useKeyboardFrame(footRef);
  useShellVar(footRef, '--m-dock-h');
  return (
    <div
      ref={groundRef}
      data-testid={testId}
      data-phone-page=""
      className="mobile-ground fixed inset-0 z-10 flex flex-col bg-background"
      data-keyboard={keyboard ? '' : undefined}
      style={{
        // The shell's own two heights, so a foot's field rides the keyboard on
        // one curve (app/globals.css). A page with none is just the screen.
        height: foot ? (height ? `${height}px` : '100dvh') : undefined,
        ['--canvas' as string]: 'var(--background)',
        // The fade ends where the line does, so it never sits on the page's
        // first row (or its title's lime box) at rest.
        ['--m-page-head-h' as string]: 'calc(var(--m-keys-top) + var(--m-key))',
      }}
    >
      <div
        ref={scrollRef}
        data-phone-page-scroll=""
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5',
          bar ? 'pt-[calc(var(--m-keys-top)+var(--m-key)+72px)]' : 'pt-[var(--m-content-top)]',
          tabs
            ? 'pb-[calc(var(--m-bar-bottom)+env(safe-area-inset-bottom,0px)+88px)]'
            : foot
              ? 'pb-[calc(var(--m-dock-h,150px)+28px)]'
              : 'pb-[calc(env(safe-area-inset-bottom,0px)+32px)]'
        )}
      >
        {/* The page bounces however short it is, as an iOS list does
            (data-m-bounce-fill, globals.css). */}
        <div data-m-bounce-fill="">{children}</div>
      </div>

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20">
        <span aria-hidden className={cn('pointer-events-none', bar ? 'm-page-tray' : 'm-page-fade')} />
        <div className="relative flex items-center gap-1 px-[var(--m-key-gutter)] pt-[var(--m-keys-top)]">
          <div className="-mr-1.5 -ml-2.5 flex flex-none">
            <PhoneBackKey />
          </div>
          <div className="flex min-h-[var(--m-key)] min-w-0 flex-1 items-center text-[15px] leading-5 text-foreground">
            {(kind || title) &&
              (title ? (
                <h1
                  data-testid="phone-page-title"
                  data-name-shown={nameShown ? '' : undefined}
                  className={cn(
                    'min-w-0 [&_[data-testid=tab-title-place]]:transition-opacity [&_[data-testid=tab-title-place]]:duration-200',
                    !nameShown && '[&_[data-testid=tab-title-place]]:opacity-0'
                  )}
                >
                  <TabTitle icon={icon} name={kind ?? title} place={kind ? title : undefined} />
                </h1>
              ) : (
                <TabTitle icon={icon} name={kind} />
              ))}
          </div>
          <div ref={moreRef} className="pointer-events-auto flex flex-none">
            {more}
          </div>
        </div>
        {bar && <div className="pointer-events-auto relative mt-1.5 px-5">{bar}</div>}
      </header>

      {tabs && <PhoneTabs floating />}

      {foot && (
        <div
          ref={footRef}
          data-phone-foot=""
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 isolate px-[var(--m-inset)] pt-2 pb-[var(--m-bar-bottom)]"
        >
          <span aria-hidden className="m-tray pointer-events-none absolute inset-x-0 bottom-0 z-0" />
          <div className="pointer-events-auto relative z-10">{foot}</div>
        </div>
      )}
    </div>
  );
}

/**
 * Whether the page's own title has gone under the top line, read as it
 * scrolls. Always true where the body has none (`enabled` false).
 */
function usePassedTitle(scrollRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!enabled || !el) return;
    const read = () => {
      const title = el.querySelector('[data-page-title]');
      const line = el.parentElement?.querySelector('header');
      setPassed(!!title && !!line && title.getBoundingClientRect().bottom <= line.getBoundingClientRect().bottom);
    };
    el.addEventListener('scroll', read, { passive: true });
    return () => el.removeEventListener('scroll', read);
  }, [enabled, scrollRef]);
  return !enabled || passed;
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

/** The top line's Back, a bare icon (P1). */
export function PhoneBackKey() {
  const router = useRouter();
  return (
    <button
      type="button"
      data-testid="phone-page-back"
      aria-label="Back"
      onClick={() => (hasPageBehind() ? router.back() : router.push('/'))}
      className="m-bar-key pointer-events-auto flex flex-none items-center justify-center text-foreground"
    >
      <ChevronLeft className="size-[21px]" strokeWidth={1.9} aria-hidden />
    </button>
  );
}

/** The top line's ⋯, a bare icon (P1), as a plain trigger for a page's own menu. */
export const PHONE_MORE_KEY =
  'm-bar-key pointer-events-auto flex flex-none items-center justify-center text-foreground';
