'use client';

import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { PhoneOrDesktopFrame } from '@/components/mobile/phone-page';
import { StuckNotice } from '@/components/primitives/stuck-notice';
import { cn } from '@/lib/utils';

/**
 * What a detail page (item, routine, season, project, goal, chat) shows until
 * its entity can be found: the page's own outline in quiet bars, and after
 * five seconds the stuck notice (stuck-notice.tsx) with Back to planner and
 * Reload.
 *
 * It replaced a message ("Loading…", "If nothing loads, you may need to sign
 * in.", Open dsul) that greeted every cold open of a page, the same screen
 * Settings had already traded for a skeleton. The heading stays, sr-only, so
 * the outline and a screen reader still say what is happening.
 *
 * The desktop arm sits in the loaded page's own container (its max width and
 * its padding, the "‹ dsul" crumb as a real link), so the page lands where the
 * bars stood; on the phone PhoneOrDesktopFrame gives it PhonePage's frame and
 * its back key, whose scroll area brings its own padding (hence `md:` on every
 * spacing class here).
 *
 * Motion and colour are the planner skeleton's (`.planner-skeleton` in
 * globals.css): a 250ms-delayed fade-in so a quick load never flashes bars,
 * then a slow neutral breathe, both off under reduced motion. Bars are
 * `bg-surface-3`, never lime.
 */

export type DetailShape = 'item' | 'container' | 'chat';

const WIDTH: Record<DetailShape, string> = {
  item: 'md:max-w-4xl',
  container: 'md:max-w-5xl',
  chat: 'md:max-w-3xl',
};

function Bar({ className }: { className: string }) {
  return <div className={cn('bg-surface-3 rounded-md', className)} />;
}

function Rows({ widths }: { widths: string[] }) {
  return (
    <div className="flex flex-col">
      {widths.map((w, i) => (
        <div key={i} className="flex h-9 items-center gap-3">
          <div className="bg-surface-3 size-4 flex-shrink-0 rounded-full" />
          <div className="bg-surface-3 h-3 rounded-md" style={{ width: w }} />
        </div>
      ))}
    </div>
  );
}

/** The title and the chips under it, as the item editor and the container
 *  titles draw them. */
function Head({ chips }: { chips: string[] }) {
  return (
    <div className="flex flex-col gap-4">
      <Bar className="h-7 w-[min(18rem,70%)]" />
      <div className="flex flex-wrap gap-2">
        {chips.map((w, i) => (
          <Bar key={i} className={cn('h-7', w)} />
        ))}
      </div>
    </div>
  );
}

function Bars({ shape }: { shape: DetailShape }) {
  if (shape === 'chat') {
    // A conversation: the asker's short lines on the right, longer answers left.
    return (
      <div className="flex flex-col gap-5">
        <Bar className="h-5 w-40" />
        <Bar className="ml-auto h-9 w-[55%] rounded-2xl" />
        <div className="flex flex-col gap-2">
          <Bar className="h-3 w-[88%]" />
          <Bar className="h-3 w-[80%]" />
          <Bar className="h-3 w-[64%]" />
        </div>
        <Bar className="ml-auto h-9 w-[40%] rounded-2xl" />
        <div className="flex flex-col gap-2">
          <Bar className="h-3 w-[84%]" />
          <Bar className="h-3 w-[52%]" />
        </div>
      </div>
    );
  }
  if (shape === 'container') {
    // The container pages' two columns: title, notes and members, then the
    // 240px properties column (desktop only, as on the loaded page).
    return (
      <div className="grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,1fr)_240px]">
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <Bar className="h-7 w-[min(16rem,70%)]" />
            <Bar className="h-3 w-[60%]" />
          </div>
          <div className="flex flex-col gap-1">
            <Bar className="mb-2 h-3.5 w-24" />
            <Rows widths={['62%', '48%', '71%', '39%', '55%']} />
          </div>
        </div>
        <div className="hidden flex-col gap-4 md:flex">
          {['w-28', 'w-20', 'w-32', 'w-24'].map((w, i) => (
            <div key={i} className="flex items-center justify-between gap-4">
              <Bar className="h-3 w-16" />
              <Bar className={cn('h-6', w)} />
            </div>
          ))}
        </div>
      </div>
    );
  }
  // The item page: the editor's title and chips, a few lines of notes, then
  // the subtasks.
  return (
    <div className="flex flex-col gap-8">
      <Head chips={['w-20', 'w-24', 'w-16', 'w-28']} />
      <div className="flex max-w-prose flex-col gap-2">
        <Bar className="h-3 w-[86%]" />
        <Bar className="h-3 w-[72%]" />
      </div>
      <div className="flex flex-col gap-1">
        <Bar className="mb-2 h-3.5 w-20" />
        <Rows widths={['58%', '44%', '66%']} />
      </div>
    </div>
  );
}

export function DetailPageLoading({
  shape,
  userId,
  signInHref,
  line,
  testId,
  phoneFrame = true,
}: {
  shape: DetailShape;
  /** The chat page has no phone frame of its own, so its loading has none. */
  phoneFrame?: boolean;
  /** Whether an account is known (the stuck notice offers Sign in without one). */
  userId: string | null;
  signInHref: string;
  /** The stuck notice's line for a signed-in user. */
  line: string;
  testId?: string;
}) {
  const main = (
    <main
      data-testid="detail-page-loading"
      data-detail-shape={shape}
      aria-busy="true"
      className={cn(
        'mx-auto flex w-full flex-col gap-8 md:px-6 md:py-8 md:pt-[max(2rem,env(titlebar-area-height,0px))]',
        !phoneFrame && 'px-4 py-6',
        WIDTH[shape],
      )}
    >
      <h1 className="sr-only">Loading…</h1>
      {/* The crumb home is real from the first paint: the one way out that
            needs nothing loaded. The phone has its back key instead. */}
      <nav className="text-muted-foreground hidden items-center gap-1.5 text-xs md:flex">
        <Link href="/" className="hover:text-foreground inline-flex items-center gap-1 transition-colors">
          <ChevronLeft className="size-3.5" aria-hidden />
          dsul
        </Link>
      </nav>
      <div className="planner-skeleton">
        <div data-skeleton-bars aria-hidden="true">
          <Bars shape={shape} />
        </div>
      </div>
      <StuckNotice userId={userId} line={line} signInHref={signInHref} testId="detail-page-stuck" />
    </main>
  );
  return phoneFrame ? <PhoneOrDesktopFrame testId={testId}>{main}</PhoneOrDesktopFrame> : main;
}
