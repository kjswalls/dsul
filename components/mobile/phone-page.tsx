'use client';

import { useRef, type ReactNode, type Ref } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

import { hasPageBehind } from '@/lib/phone-pages';
import { useSafariBarLift } from '@/hooks/use-safari-bar-lift';
import { useIsMobile } from '@/hooks/use-mobile';
import { useHydrated } from '@/hooks/use-hydrated';
import { PhoneTabs } from '@/components/mobile/mobile-bottom-dock';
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
 * `foot` floats at the bottom (the item page's V2 keys); the page scrolls
 * under it and keeps room at its end so the last row clears it. In a Safari
 * tab it sits 16pt above Safari's floating bar (--m-foot-bottom, phase 7);
 * installed, 16pt above the screen's edge.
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
  // In a Safari tab the foot keys sit above Safari's floating bar (phase 7).
  const groundRef = useRef<HTMLDivElement>(null);
  useSafariBarLift(groundRef);
  return (
    <div
      ref={groundRef}
      data-testid={testId}
      data-phone-page=""
      className="mobile-ground fixed inset-0 z-10 flex flex-col bg-background"
      style={{ ['--canvas' as string]: 'var(--background)' }}
    >
      <div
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
        {children}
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
        <div data-phone-foot="" className="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-[var(--m-inset)] pb-[var(--m-foot-bottom)]">
          <div className="pointer-events-auto">{foot}</div>
        </div>
      )}
    </div>
  );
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
 * V2 foot keys: frosted K5 keys in a row, icon over word, 16pt in from the
 * screen's sides and bottom. The outer keys' bottom corners follow the
 * device's (--m-device-corner, the screen radius less the inset), so the
 * curves run parallel to the glass.
 */
export function PhoneFootKeys({ keys, label }: { keys: FootKey[]; label: string }) {
  const last = keys.length - 1;
  return (
    <div role="toolbar" aria-label={label} data-testid="phone-foot-keys" className="flex gap-2">
      {keys.map((k, i) => (
        <button
          key={k.id}
          type="button"
          data-testid={`phone-foot-${k.id}`}
          disabled={k.disabled}
          onClick={k.onPress}
          className="m-frost-key flex h-[58px] min-w-0 flex-1 flex-col items-center justify-center gap-1 text-foreground disabled:pointer-events-none disabled:text-muted-foreground/50"
          style={{
            borderBottomLeftRadius: i === 0 ? 'var(--m-device-corner)' : undefined,
            borderBottomRightRadius: i === last ? 'var(--m-device-corner)' : undefined,
          }}
        >
          {k.icon}
          <span className="max-w-full truncate px-1 text-[11px] leading-[13px] font-medium">{k.label}</span>
        </button>
      ))}
    </div>
  );
}
