'use client';

import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { PhoneOrDesktopFrame } from '@/components/mobile/phone-page';
import { StuckNotice } from '@/components/primitives/stuck-notice';
import { cn } from '@/lib/utils';
import { useRemembered, type Remembered, type RememberedKind } from '@/lib/remembered-entity';

/**
 * What a detail page (item, routine, season, project, goal, chat) shows until
 * its entity can be found: the page's own outline in quiet bars.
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
 * spacing class here). After five seconds the stuck card (stuck-notice.tsx)
 * floats over it.
 *
 * When this device has a copy of the planner (lib/remembered-entity.ts),
 * the page's name, colour and kind are drawn for real from the first frame
 * (Kirby's pick, first-load round 2, 2026-12-19); only what the copy can't be
 * trusted for stays grey. Look-only: nothing here edits.
 *
 * Motion (`.detail-skeleton` in globals.css): a 250ms-delayed fade-in so a
 * quick load never flashes anything, then a slow light sweep across the bars,
 * both off under reduced motion. Bars are `bg-surface-3`, never lime.
 */

export type DetailShape = 'item' | 'container' | 'chat';

const WIDTH: Record<DetailShape, string> = {
  item: 'md:max-w-4xl',
  container: 'md:max-w-5xl',
  chat: 'md:max-w-3xl',
};

function Bar({ className }: { className: string }) {
  return <div className={cn('detail-bar bg-surface-3 rounded-md', className)} />;
}

/** The title's place: a bar inside the breathing bars, unless the page's name
 *  is remembered, in which case the name is drawn above them instead and this
 *  keeps only the bar's height, so the rows below do not move. */
function TitleSlot({ className, title }: { className: string; title?: string }) {
  if (!title) return <Bar className={className} />;
  return (
    <h2 data-testid="detail-page-remembered-title" className="text-foreground text-xl leading-7 font-semibold break-words">
      {title}
    </h2>
  );
}

function Rows({ widths }: { widths: string[] }) {
  return (
    <div className="flex flex-col">
      {widths.map((w, i) => (
        <div key={i} className="flex h-9 items-center gap-3">
          <div className="detail-bar bg-surface-3 size-4 flex-shrink-0 rounded-full" />
          <div className="detail-bar bg-surface-3 h-3 rounded-md" style={{ width: w }} />
        </div>
      ))}
    </div>
  );
}

/** The title and the chips under it, as the item editor and the container
 *  titles draw them. */
function Head({ chips, title }: { chips: string[]; title?: string }) {
  return (
    <div className="flex flex-col gap-4">
      <TitleSlot className="h-7 w-[min(18rem,70%)]" title={title} />
      <div className="flex flex-wrap gap-2">
        {chips.map((w, i) => (
          <Bar key={i} className={cn('h-7', w)} />
        ))}
      </div>
    </div>
  );
}

function Bars({ shape, title }: { shape: DetailShape; title?: string }) {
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
            <TitleSlot className="h-7 w-[min(16rem,70%)]" title={title} />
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
      <Head chips={['w-20', 'w-24', 'w-16', 'w-28']} title={title} />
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
  entity,
  userId,
  signInHref,
  testId,
  phoneFrame = true,
}: {
  shape: DetailShape;
  /** The page's entity, to name it from this device's copy of the planner. */
  entity?: { kind: RememberedKind; id: string | undefined };
  /** The chat page has no phone frame of its own, so its loading has none. */
  phoneFrame?: boolean;
  /** Whether an account is known (the stuck card offers Sign in without one). */
  userId: string | null;
  signInHref: string;
  testId?: string;
}) {
  const remembered = useRemembered(entity?.kind ?? 'item', entity?.id);
  const known: Remembered | null = entity ? remembered : null;
  const main = (
    <main
      data-testid="detail-page-loading"
      data-detail-shape={shape}
      data-remembered={known ? 'true' : undefined}
      aria-busy="true"
      className={cn(
        'mx-auto flex w-full flex-col gap-8 md:px-6 md:py-8 md:pt-[max(2rem,env(titlebar-area-height,0px))]',
        !phoneFrame && 'px-4 py-6',
        WIDTH[shape],
      )}
    >
      <h1 className="sr-only">{known ? `Loading ${known.title}…` : 'Loading…'}</h1>
      {/* The crumb home is real from the first paint: the one way out that
          needs nothing loaded. The phone has its back key instead. */}
      <nav className="text-muted-foreground hidden min-w-0 items-center gap-1.5 text-xs md:flex">
        <Link href="/" className="hover:text-foreground inline-flex items-center gap-1 transition-colors">
          <ChevronLeft className="size-3.5" aria-hidden />
          dsul
        </Link>
        {known && (
          <>
            <span aria-hidden>/</span>
            <span className="text-foreground inline-flex min-w-0 items-center gap-1.5 font-medium">
              <span aria-hidden className="size-2.5 flex-none rounded-[3px]" style={{ backgroundColor: known.color }} />
              <span className="truncate">{known.label}</span>
            </span>
          </>
        )}
      </nav>
      <div className="detail-skeleton" aria-hidden="true">
        <Bars shape={shape} title={known?.title} />
      </div>
      <StuckNotice userId={userId} signInHref={signInHref} testId="detail-page-stuck" />
    </main>
  );
  return phoneFrame ? <PhoneOrDesktopFrame testId={testId}>{main}</PhoneOrDesktopFrame> : main;
}
